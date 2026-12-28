const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const tls = require('tls');
const { execFile, spawn } = require('child_process');
const { EventEmitter } = require('events');

/**
 * Manages the external tools the app needs:
 *   - yt-dlp.exe (video extraction / downloading)
 *   - ffmpeg.exe  (merging separate video+audio streams, e.g. 1080p+ on YouTube)
 *
 * Resolution order for each tool: bundled copy in <userData>/bin -> system PATH
 * -> automatic download from the official release builds.
 *
 * Emits 'status' events: { name: 'ytdlp'|'ffmpeg', state, path, version, percent, message }
 *   state: 'idle' | 'searching' | 'downloading' | 'extracting' | 'ready' | 'error'
 */

const events = new EventEmitter();

const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
const FFMPEG_SOURCES = [
  'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
  'https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip'
];

const status = {
  ytdlp: { state: 'idle', path: null, version: null, percent: null, message: '' },
  ffmpeg: { state: 'idle', path: null, version: null, percent: null, message: '' }
};

function setStatus(name, patch) {
  Object.assign(status[name], patch);
  events.emit('status', { name, ...status[name] });
}

function snapshot() {
  return { ytdlp: { ...status.ytdlp }, ffmpeg: { ...status.ffmpeg } };
}

// ---------------------------------------------------------------------------
// Small process helpers
// ---------------------------------------------------------------------------

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { windowsHide: true, timeout: opts.timeout || 30000, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? err.code : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || '')
        });
      }
    );
  });
}

/** Find an executable on PATH (Windows). Returns an absolute path or null. */
async function whereIs(name) {
  const res = await run('where.exe', [name], { timeout: 10000 });
  if (!res.ok) return null;
  const found = res.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s && /\.exe$/i.test(s) && fs.existsSync(s));
  return found || null;
}

async function ytDlpVersion(exe) {
  const res = await run(exe, ['--version'], { timeout: 20000 });
  if (!res.ok) return null;
  const v = res.stdout.trim().split(/\r?\n/)[0];
  return v || null;
}

async function ffmpegVersion(exe) {
  const res = await run(exe, ['-version'], { timeout: 20000 });
  if (!res.ok) return null;
  const m = res.stdout.match(/ffmpeg version (\S+)/);
  return m ? m[1] : 'available';
}

// ---------------------------------------------------------------------------
// HTTP download with redirects and optional HTTP(S) proxy (CONNECT tunnel)
// ---------------------------------------------------------------------------

function pickProxy(url) {
  if (url.protocol !== 'https:') return null;
  return (
    process.env.https_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.all_proxy ||
    process.env.ALL_PROXY ||
    null
  );
}

function connectViaProxy(proxyUrl, host, port) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(proxyUrl);
    } catch (err) {
      return reject(new Error(`Invalid proxy URL: ${proxyUrl}`));
    }
    const req = http.request({
      host: u.hostname,
      port: u.port || 80,
      method: 'CONNECT',
      path: `${host}:${port}`,
      headers: { Host: `${host}:${port}` },
      timeout: 15000
    });
    if (u.username) {
      const auth = `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password || '')}`;
      req.headers['Proxy-Authorization'] = `Basic ${Buffer.from(auth).toString('base64')}`;
    }
    req.on('connect', (res, socket) => {
      if (res.statusCode === 200) resolve(socket);
      else {
        socket.destroy();
        reject(new Error(`Proxy CONNECT failed (HTTP ${res.statusCode})`));
      }
    });
    req.on('timeout', () => req.destroy(new Error('Proxy connection timed out')));
    req.on('error', reject);
    req.end();
  });
}

/** Open a GET request for urlStr, handling proxy tunneling. */
async function openUrl(urlStr) {
  const url = new URL(urlStr);
  const isHttps = url.protocol === 'https:';
  const proxy = pickProxy(url);

  let tunnel = null;
  if (proxy && isHttps) {
    tunnel = await connectViaProxy(proxy, url.hostname, Number(url.port || 443));
  }

  const options = {
    hostname: url.hostname,
    port: url.port || (isHttps ? 443 : 80),
    path: url.pathname + url.search,
    method: 'GET',
    headers: { 'User-Agent': 'video-downloader/1.0' },
    timeout: 30000
  };

  let agent = null;
  if (tunnel) {
    const servername = url.hostname;
    agent = new https.Agent({ keepAlive: false });
    agent.createConnection = () => tls.connect({ socket: tunnel, servername });
    options.agent = agent;
  }

  const transport = isHttps ? https : http;
  const res = await new Promise((resolve, reject) => {
    const req = transport.request(options, resolve);
    req.on('timeout', () => req.destroy(new Error('Connection timed out')));
    req.on('error', (err) => {
      if (tunnel) tunnel.destroy();
      reject(err);
    });
    req.end();
  });

  return { res, agent, tunnel };
}

function cleanupConnection(conn) {
  try {
    if (conn.res) conn.res.destroy();
    if (conn.agent) conn.agent.destroy();
    if (conn.tunnel) conn.tunnel.destroy();
  } catch (_) {
    /* ignore */
  }
}

async function downloadFile(urlStr, dest, onProgress, redirectsLeft = 8) {
  if (redirectsLeft <= 0) throw new Error('Too many redirects while downloading.');
  const conn = await openUrl(urlStr);

  // Redirects (GitHub releases redirect to a CDN host, possibly a different host).
  if (conn.res.statusCode >= 300 && conn.res.statusCode < 400 && conn.res.headers.location) {
    const next = new URL(conn.res.headers.location, urlStr).toString();
    cleanupConnection(conn);
    return downloadFile(next, dest, onProgress, redirectsLeft - 1);
  }
  if (conn.res.statusCode !== 200) {
    const code = conn.res.statusCode;
    cleanupConnection(conn);
    throw new Error(`Download failed (HTTP ${code}).`);
  }

  const total = Number(conn.res.headers['content-length']) || 0;
  const tmp = `${dest}.download`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  try {
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tmp);
      let received = 0;
      let lastPct = -1;
      conn.res.on('data', (chunk) => {
        received += chunk.length;
        if (onProgress && total > 0) {
          const pct = Math.min(100, Math.floor((received * 100) / total));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress(pct);
          }
        }
      });
      conn.res.on('error', reject);
      conn.res.on('aborted', () => reject(new Error('Download aborted.')));
      out.on('error', reject);
      out.on('finish', () => out.close(() => resolve()));
      conn.res.pipe(out);
    });
    fs.renameSync(tmp, dest);
    if (onProgress) onProgress(100);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch (_) {
      /* ignore */
    }
    throw err;
  } finally {
    cleanupConnection(conn);
  }
}

// ---------------------------------------------------------------------------
// ffmpeg archive extraction
// ---------------------------------------------------------------------------

function findFile(dir, fileName) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, fileName);
      if (found) return found;
    } else if (entry.name.toLowerCase() === fileName.toLowerCase()) {
      return full;
    }
  }
  return null;
}

async function extractFfmpeg(zipPath, binDir) {
  const tmp = path.join(binDir, `.extract-${Date.now()}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    // Fast path: Windows built-in bsdtar can pull specific entries out of a zip.
    const tar = await run(
      'tar.exe',
      ['-xf', zipPath, '-C', tmp, '--wildcards', '*/bin/ffmpeg.exe', '*/bin/ffprobe.exe'],
      { timeout: 180000 }
    );
    if (!tar.ok || !findFile(tmp, 'ffmpeg.exe')) {
      const ps = await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${tmp.replace(/'/g, "''")}' -Force`
        ],
        { timeout: 300000 }
      );
      if (!ps.ok) throw new Error('Could not extract the ffmpeg archive.');
    }
    const ffmpegSrc = findFile(tmp, 'ffmpeg.exe');
    if (!ffmpegSrc) throw new Error('ffmpeg.exe was not found inside the downloaded archive.');
    fs.copyFileSync(ffmpegSrc, path.join(binDir, 'ffmpeg.exe'));
    const ffprobeSrc = findFile(tmp, 'ffprobe.exe');
    if (ffprobeSrc) fs.copyFileSync(ffprobeSrc, path.join(binDir, 'ffprobe.exe'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Resolution / installation
// ---------------------------------------------------------------------------

let ytdlpPromise = null;
let ffmpegPromise = null;

async function resolveYtdlp(binDir) {
  setStatus('ytdlp', { state: 'searching', percent: null, message: 'Looking for yt-dlp…' });

  const bundled = path.join(binDir, 'yt-dlp.exe');
  let exe = fs.existsSync(bundled) ? bundled : null;
  if (!exe) exe = await whereIs('yt-dlp');
  if (exe && !(await ytDlpVersion(exe))) exe = null; // Found but broken: re-download.

  if (!exe) {
    setStatus('ytdlp', { state: 'downloading', percent: 0, message: 'Downloading yt-dlp…' });
    await downloadFile(YTDLP_URL, bundled, (pct) =>
      setStatus('ytdlp', { state: 'downloading', percent: pct, message: 'Downloading yt-dlp…' })
    );
    exe = bundled;
  }

  const version = await ytDlpVersion(exe);
  if (!version) throw new Error('yt-dlp is installed but did not run correctly.');
  // Older builds may not support --print-to-file (used to fetch the exact
  // output path for non-ASCII titles).
  const help = await run(exe, ['--help'], { timeout: 20000 });
  const printToFile = help.ok && /--print-to-file/.test(help.stdout);
  setStatus('ytdlp', { state: 'ready', path: exe, version, printToFile, percent: null, message: '' });
  return exe;
}

async function resolveFfmpeg(binDir) {
  setStatus('ffmpeg', { state: 'searching', percent: null, message: 'Looking for ffmpeg…' });

  const bundled = path.join(binDir, 'ffmpeg.exe');
  let exe = fs.existsSync(bundled) ? bundled : null;
  if (!exe) exe = await whereIs('ffmpeg');
  if (exe && !(await ffmpegVersion(exe))) exe = null;

  if (!exe) {
    let lastError = null;
    for (const source of FFMPEG_SOURCES) {
      const zipPath = path.join(binDir, 'ffmpeg.zip');
      try {
        setStatus('ffmpeg', {
          state: 'downloading',
          percent: 0,
          message: 'Downloading ffmpeg (one-time setup)…'
        });
        await downloadFile(source, zipPath, (pct) =>
          setStatus('ffmpeg', {
            state: 'downloading',
            percent: pct,
            message: 'Downloading ffmpeg (one-time setup)…'
          })
        );
        setStatus('ffmpeg', { state: 'extracting', percent: null, message: 'Extracting ffmpeg…' });
        await extractFfmpeg(zipPath, binDir);
        fs.rmSync(zipPath, { force: true });
        exe = bundled;
        break;
      } catch (err) {
        lastError = err;
        try {
          fs.rmSync(zipPath, { force: true });
        } catch (_) {
          /* ignore */
        }
      }
    }
    if (!exe) throw lastError || new Error('Could not install ffmpeg.');
  }

  const version = await ffmpegVersion(exe);
  if (!version) throw new Error('ffmpeg is installed but did not run correctly.');
  setStatus('ffmpeg', { state: 'ready', path: exe, version, percent: null, message: '' });
  return exe;
}

function ensureYtdlp(binDir) {
  if (!ytdlpPromise) {
    ytdlpPromise = resolveYtdlp(binDir).catch((err) => {
      ytdlpPromise = null; // Allow retry on next attempt.
      setStatus('ytdlp', { state: 'error', path: null, version: null, percent: null, message: err.message });
      throw err;
    });
  }
  return ytdlpPromise;
}

function ensureFfmpeg(binDir) {
  if (!ffmpegPromise) {
    ffmpegPromise = resolveFfmpeg(binDir).catch((err) => {
      ffmpegPromise = null;
      setStatus('ffmpeg', { state: 'error', path: null, version: null, percent: null, message: err.message });
      throw err;
    });
  }
  return ffmpegPromise;
}

/** Resolve both tools in the background (called once at app startup). */
function resolveAll(binDir) {
  ensureYtdlp(binDir).catch(() => {});
  ensureFfmpeg(binDir).catch(() => {});
}

module.exports = {
  events,
  snapshot,
  ensureYtdlp,
  ensureFfmpeg,
  resolveAll
};
