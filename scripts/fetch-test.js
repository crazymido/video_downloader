/* Dev-only helper: exercises the yt-dlp pipeline without the Electron UI.
 * Usage: node scripts/fetch-test.js <video-url> [format-selector]
 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const binaries = require('../src/binaries');
const downloader = require('../src/downloader');
const { buildQualityOptions, summarize } = require('../src/formats');

const url = process.argv[2];
const selectorArg = process.argv[3];

if (!url) {
  console.error('Usage: node scripts/fetch-test.js <video-url> [format-selector]');
  process.exit(1);
}

// Same location the real app uses, so the test doubles as a first-run install.
const binDir = path.join(process.env.APPDATA || os.tmpdir(), 'video-downloader', 'bin');

binaries.events.on('status', (s) => {
  console.log(`[binaries] ${s.name}: ${s.state}${s.percent != null ? ` ${s.percent}%` : ''} ${s.message || ''}`);
});

(async () => {
  const ytdlp = await binaries.ensureYtdlp(binDir);
  let ffmpegPath = null;
  try {
    ffmpegPath = await binaries.ensureFfmpeg(binDir);
  } catch (err) {
    console.warn(`ffmpeg resolution failed: ${err.message}`);
  }
  console.log(`yt-dlp: ${ytdlp} (${binaries.snapshot().ytdlp.version})`);
  console.log(`ffmpeg: ${ffmpegPath || 'not found'}`);

  console.log(`\nFetching info: ${url}`);
  const info = await downloader.fetchInfo({ ytdlp, url, ffmpegPath });
  const summary = summarize(info);
  const options = buildQualityOptions(info);

  console.log(`Title: ${summary.title}`);
  console.log(`Uploader: ${summary.uploader}`);
  console.log(`Duration: ${summary.duration}s`);
  console.log(`Formats: ${(info.formats || []).length}, quality options: ${options.length}\n`);
  for (const o of options) {
    console.log(
      `  ${o.id.padEnd(10)} ${o.label.padEnd(16)} merge=${String(o.needsMerge).padEnd(5)} ${o.selector}`
    );
  }

  if (selectorArg) {
    console.log(`\nResolved formats for selector: ${selectorArg}`);
    const args = ['--ignore-config', '--no-warnings', '--no-playlist', '-f', selectorArg, '--print', '%(id)s|%(format_id)s|%(ext)s|%(height)s|%(fps)s|%(vcodec)s|%(acodec)s', url];
    const { spawnSync } = require('child_process');
    const res = spawnSync(ytdlp, args, { encoding: 'utf8', timeout: 90000, windowsHide: true });
    process.stdout.write(res.stdout || '');
    process.stderr.write(res.stderr || '');
    console.log(`exit: ${res.status}`);
  }
})().catch((err) => {
  console.error('FAILED:', err.message || err);
  process.exit(1);
});
