const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

/**
 * Runs yt-dlp for info fetching and downloading.
 * Only one download runs at a time.
 */

const PROGRESS_PREFIX = '__DL__';
const PROGRESS_TEMPLATE =
  `download:${PROGRESS_PREFIX}|%(progress.status)s|%(progress.downloaded_bytes)s|` +
  '%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s';

const ANSI_RE = /\x1b\[[0-9;]*m/g;

function stripAnsi(s) {
  return String(s || '').replace(ANSI_RE, '');
}

function cleanErrorOutput(text) {
  const lines = stripAnsi(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const errors = lines.filter((l) => /^ERROR:/i.test(l));
  if (errors.length) return errors.map((l) => l.replace(/^ERROR:\s*/i, '')).join('\n');
  // Fall back to the last few lines of output.
  return lines.slice(-4).join('\n');
}

function toNumber(s) {
  if (s == null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// Info fetching
// ---------------------------------------------------------------------------

function fetchInfo({ ytdlp, url, cookiesPath, ffmpegPath, timeoutMs = 90000 }) {
  return new Promise((resolve, reject) => {
    const args = ['--ignore-config', '--no-warnings', '--no-playlist', '-J'];
    if (ffmpegPath) args.push('--ffmpeg-location', ffmpegPath);
    if (cookiesPath) args.push('--cookies', cookiesPath);
    args.push(url);

    const child = spawn(ytdlp, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    // Decode as UTF-8 across chunk boundaries (titles often contain emoji).
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch (_) {
        /* ignore */
      }
      reject(new Error('Timed out while fetching video info. Check the link and try again.'));
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(cleanErrorOutput(stderr) || `yt-dlp failed (exit code ${code}).`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (_) {
        reject(new Error('Could not read video info from yt-dlp.'));
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Downloading
// ---------------------------------------------------------------------------

/**
 * Newest non-temporary file in `dir` (fallback when yt-dlp's reported path
 * is unusable because the title contained non-ASCII characters).
 */
function findNewestFile(dir, maxAgeMs = 30 * 60 * 1000) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
  const now = Date.now();
  let best = null;
  let bestMtime = 0;
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    if (/\.(part|ytdl|download|tmp)$/i.test(entry.name)) continue;
    if (/-Frag\d+$/i.test(entry.name)) continue;
    if (/\.f\d+\.[a-z0-9]+$/i.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    let st;
    try {
      st = fs.statSync(full);
    } catch (_) {
      continue;
    }
    if (st.size <= 0 || now - st.mtimeMs > maxAgeMs) continue;
    if (st.mtimeMs > bestMtime) {
      bestMtime = st.mtimeMs;
      best = full;
    }
  }
  return best;
}

let current = null;

function start(opts) {
  if (current) {
    throw new Error('A download is already in progress.');
  }

  const {
    ytdlp,
    ffmpegPath,
    url,
    selector,
    outputDir,
    cookiesPath,
    usePathFile,
    onProgress,
    onLog
  } = opts;

  fs.mkdirSync(outputDir, { recursive: true });

  const args = [
    '--ignore-config',
    '--no-warnings',
    '--no-playlist',
    '--newline',
    '--progress-template',
    PROGRESS_TEMPLATE,
    '-f',
    selector,
    '-o',
    path.join(outputDir, '%(title).150B [%(id)s].%(ext)s'),
    '--merge-output-format',
    'mp4'
  ];

  // yt-dlp writes screen messages (Destination/merge lines) with the Windows
  // ANSI codepage, which mangles non-ASCII titles. Ask it to write the final
  // path to a UTF-8 file instead; stdout parsing stays as a fallback.
  let pathFile = null;
  if (usePathFile) {
    pathFile = path.join(
      os.tmpdir(),
      `vd-path-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`
    );
    args.push('--print-to-file', 'after_move:filepath', pathFile);
  }

  if (ffmpegPath) args.push('--ffmpeg-location', ffmpegPath);
  if (cookiesPath) args.push('--cookies', cookiesPath);
  args.push('--', url);

  const child = spawn(ytdlp, args, { windowsHide: true, cwd: outputDir });

  // Decode as UTF-8 across chunk boundaries (titles often contain emoji).
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');

  const errors = [];
  let finalPath = null;
  let currentPath = null;
  let buffer = '';
  let cancelled = false;
  const rawLines = [];

  const cleanupPathFile = () => {
    if (pathFile) {
      try {
        fs.rmSync(pathFile, { force: true });
      } catch (_) {
        /* ignore */
      }
    }
  };

  const resolveFinalPath = () => {
    // 1. UTF-8 path file written via --print-to-file (exact, any language).
    if (pathFile) {
      try {
        const p = fs
          .readFileSync(pathFile, 'utf8')
          .split(/\r?\n/)
          .map((s) => s.trim())
          .find(Boolean);
        if (p && fs.existsSync(p)) return p;
      } catch (_) {
        /* fall through */
      }
    }
    // 2. Paths parsed from stdout (only reliable for ASCII titles).
    for (const candidate of [finalPath, currentPath]) {
      if (candidate && fs.existsSync(candidate)) return candidate;
    }
    // 3. Last resort: the most recent file in the output directory.
    return findNewestFile(outputDir);
  };

  const promise = new Promise((resolve, reject) => {
    const handleLine = (rawLine) => {
      const line = stripAnsi(rawLine).replace(/\r$/, '');
      if (!line) return;
      if (!line.startsWith(`${PROGRESS_PREFIX}|`) && rawLines.length < 200) {
        rawLines.push(line);
      }

      if (line.startsWith(`${PROGRESS_PREFIX}|`)) {
        const [, dlStatus, downloaded, total, estimate, speed, eta] = line.split('|');
        const totalBytes = toNumber(total) || toNumber(estimate);
        const doneBytes = toNumber(downloaded);
        if (onProgress) {
          onProgress({
            status: dlStatus || 'downloading',
            downloaded: doneBytes,
            total: totalBytes,
            speed: toNumber(speed),
            eta: toNumber(eta),
            percent:
              totalBytes && doneBytes != null
                ? Math.min(100, (doneBytes * 100) / totalBytes)
                : null
          });
        }
        return;
      }

      const destIdx = line.indexOf('Destination: ');
      if (destIdx !== -1) {
        currentPath = line.slice(destIdx + 'Destination: '.length).trim();
        if (onLog) onLog({ type: 'destination', path: currentPath });
        return;
      }

      const mergeMatch = line.match(/Merging formats into "(.+)"/);
      if (mergeMatch) {
        finalPath = mergeMatch[1];
        if (onLog) onLog({ type: 'merging', path: finalPath });
        return;
      }

      const alreadyMatch = line.match(/^\[download\] (.+) has already been downloaded/);
      if (alreadyMatch) {
        finalPath = alreadyMatch[1];
        if (onLog) onLog({ type: 'exists', path: finalPath });
        return;
      }

      if (/^ERROR:/i.test(line)) {
        errors.push(line.replace(/^ERROR:\s*/i, ''));
        return;
      }

      if (onLog && (/^\[/.test(line) || /^WARNING:/i.test(line))) {
        onLog({ type: 'info', message: line });
      }
    };

    const consume = (chunk) => {
      buffer += chunk;
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop(); // Keep the unfinished line for the next chunk.
      for (const part of parts) handleLine(part);
    };

    child.stdout.on('data', consume);
    child.stderr.on('data', consume);

    child.on('error', (err) => {
      current = null;
      reject(err);
    });

    child.on('close', (code) => {
      if (buffer) handleLine(buffer);
      current = null;
      cleanupPathFile();
      if (cancelled) {
        const err = new Error('Download cancelled.');
        err.cancelled = true;
        reject(err);
        return;
      }
      if (code === 0) {
        resolve({ path: resolveFinalPath() });
      } else {
        const msg = errors.length
          ? errors.join('\n')
          : cleanErrorOutput(rawLines.join('\n')) || `yt-dlp failed (exit code ${code}).`;
        reject(new Error(msg));
      }
    });
  });

  const handle = {
    promise,
    cancel() {
      if (cancelled || child.exitCode !== null) return;
      cancelled = true;
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }).on(
          'error',
          () => {}
        );
      } else {
        child.kill('SIGTERM');
      }
    }
  };

  current = handle;
  return handle;
}

function cancel() {
  if (!current) return false;
  current.cancel();
  return true;
}

function isRunning() {
  return !!current;
}

module.exports = { fetchInfo, start, cancel, isRunning };
