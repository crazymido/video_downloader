/* Dev-only helper: verifies that cancelling a download kills the process
 * tree and rejects with a cancelled error.
 * Usage: node scripts/cancel-test.js [video-url]
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const binaries = require('../src/binaries');
const downloader = require('../src/downloader');
const { buildQualityOptions } = require('../src/formats');

const url = process.argv[2] || 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const binDir = path.join(process.env.APPDATA || os.tmpdir(), 'video-downloader', 'bin');
const outDir = path.join(os.tmpdir(), 'video-downloader-cancel-out');

(async () => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const ytdlp = await binaries.ensureYtdlp(binDir);
  const ffmpegPath = binaries.snapshot().ffmpeg.path;
  const info = await downloader.fetchInfo({ ytdlp, url, ffmpegPath });
  const options = buildQualityOptions(info);
  const pick = options.find((o) => o.id === 'best'); // Large download, plenty of time to cancel.

  let progressCount = 0;
  const handle = downloader.start({
    ytdlp,
    ffmpegPath,
    url,
    selector: pick.selector,
    outputDir: outDir,
    cookiesPath: null,
    usePathFile: binaries.snapshot().ytdlp.printToFile === true,
    onProgress: () => {
      progressCount += 1;
    },
    onLog: () => {}
  });

  // Cancel once the download is actually running.
  setTimeout(() => {
    console.log(`Cancelling after ${progressCount} progress events…`);
    handle.cancel();
  }, 3000);

  try {
    await handle.promise;
    console.error('FAILED: download completed instead of being cancelled');
    process.exit(1);
  } catch (err) {
    if (!err.cancelled) {
      console.error(`FAILED: expected cancelled error, got: ${err.message}`);
      process.exit(1);
    }
    // Give taskkill a moment, then confirm no yt-dlp/ffmpeg processes remain.
    setTimeout(() => {
      const { execSync } = require('child_process');
      let remaining = '';
      try {
        remaining = execSync('tasklist /FI "IMAGENAME eq yt-dlp.exe"', { encoding: 'utf8' });
      } catch (_) {
        /* ignore */
      }
      const alive = /yt-dlp\.exe/i.test(remaining) && !/No tasks/i.test(remaining);
      const leftovers = fs.readdirSync(outDir);
      console.log(`cancelled error received ✓ (progress events: ${progressCount})`);
      console.log(`yt-dlp process still alive: ${alive}`);
      console.log(`files in output dir: ${leftovers.length ? leftovers.join(', ') : '(none)'}`);
      process.exit(alive ? 1 : 0);
    }, 2000);
  }
})().catch((err) => {
  console.error('FAILED:', err.message || err);
  process.exit(1);
});
