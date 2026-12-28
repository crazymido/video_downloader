/* Dev-only helper: performs a real download through src/downloader.js.
 * Usage: node scripts/download-test.js <video-url> [quality-id]
 * Defaults to the smallest video quality for speed.
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const binaries = require('../src/binaries');
const downloader = require('../src/downloader');
const { buildQualityOptions } = require('../src/formats');

const url = process.argv[2];
const qualityId = process.argv[3];

if (!url) {
  console.error('Usage: node scripts/download-test.js <video-url> [quality-id]');
  process.exit(1);
}

const binDir = path.join(process.env.APPDATA || os.tmpdir(), 'video-downloader', 'bin');
const outDir = path.join(os.tmpdir(), 'video-downloader-test-out');

(async () => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const ytdlp = await binaries.ensureYtdlp(binDir);
  let ffmpegPath = null;
  try {
    ffmpegPath = await binaries.ensureFfmpeg(binDir);
  } catch (_) {
    /* optional */
  }

  const info = await downloader.fetchInfo({ ytdlp, url, ffmpegPath });
  const options = buildQualityOptions(info);
  const pick =
    options.find((o) => o.id === qualityId) ||
    options.find((o) => /^240p|^144p/.test(o.id)) ||
    options.filter((o) => o.id !== 'best' && o.id !== 'audio').pop();

  console.log(`Title: ${info.title}`);
  console.log(`Picking: ${pick.id} (${pick.label}) selector=${pick.selector} needsMerge=${pick.needsMerge}`);

  let lastStep = -1;
  const handle = downloader.start({
    ytdlp,
    ffmpegPath,
    url,
    selector: pick.selector,
    outputDir: outDir,
    cookiesPath: null,
    usePathFile: binaries.snapshot().ytdlp.printToFile === true,
    onProgress: (p) => {
      if (p.percent != null) {
        const step = Math.floor(p.percent / 10);
        if (step !== lastStep) {
          lastStep = step;
          console.log(
            `  [${p.status}] ${p.percent.toFixed(1)}%  ${p.speed ? Math.round(p.speed / 1024) + ' KB/s' : '?'}  eta=${p.eta ?? '?'}s`
          );
        }
      }
    },
    onLog: (l) => {
      if (l.type !== 'info') console.log(`  [log] ${l.type}: ${l.path || l.message || ''}`);
    }
  });

  const result = await handle.promise;
  const size = result.path && fs.existsSync(result.path) ? fs.statSync(result.path).size : 0;
  console.log(`\nDONE: ${result.path}`);
  console.log(`Size: ${(size / 1024 / 1024).toFixed(2)} MB`);
  if (!result.path || !size) {
    console.error('FAILED: no output file');
    process.exit(1);
  }
})().catch((err) => {
  console.error('FAILED:', err.message || err);
  process.exit(1);
});
