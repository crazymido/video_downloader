# Video Downloader

A Windows desktop app for downloading videos from **YouTube, Instagram, Facebook and TikTok**.
Paste a link, pick the quality from the list of formats actually available for that video, and download.

Built with **Electron** and powered by **yt-dlp** (+ **ffmpeg** for merging streams).

## Features

- 📋 **Fetch & choose quality** — the app asks the site which formats exist (2160p / 1440p / 1080p / 720p / …, plus *Best available* and *Audio only*) and lets you pick one
- ⚡ **Best quality per resolution** — prefers separate video+audio streams (higher bitrate) and merges them with ffmpeg when needed; falls back to single-file formats (typical for TikTok/Instagram/Facebook)
- 📥 **Live progress** — percentage, speed, ETA, size, with a Cancel button
- 🛠️ **Zero manual setup** — auto-downloads `yt-dlp.exe` on first run; uses ffmpeg from your `PATH` or installs it automatically when a merge needs it
- 🎞️ **Thumbnail + metadata preview** before downloading
- 📁 **Choose the output folder** (remembered between sessions), then *Open file* / *Open folder* when done
- 🌐 **Proxy support** — set the `HTTPS_PROXY` / `https_proxy` environment variable and everything (including the binary auto-install) goes through it
- 🔒 Sandboxed renderer, no Node integration, strict CSP

## Requirements

- Windows 10 / 11
- Internet connection
- Node.js 18+ (only needed to run from source)

## Run from source

```powershell
npm install
npm start
```

First launch downloads `yt-dlp.exe` (~24 MB) into `%APPDATA%\video-downloader\bin\`.
If no `ffmpeg` is found on your `PATH`, one is downloaded (~120 MB) the first time a
quality needs video/audio merging (YouTube 1080p+). You can also install ffmpeg yourself
(e.g. `winget install Gyan.FFmpeg`) and the app will pick it up.

## Usage

1. Paste a video link → **Fetch**
2. Choose a quality → choose the output folder (optional) → **Download**
3. Watch the progress → **Open file** or **Open folder** when finished

Files are saved as `Title [video-id].ext` (e.g. `Never Gonna Give You Up [dQw4w9WgXcQ].mp4`).

## Private / members-only / region-locked videos

Some posts need your login session. Export cookies from your browser in the
Netscape `cookies.txt` format (e.g. with the *Get cookies.txt LOCALLY* extension)
and save the file as:

```
%APPDATA%\video-downloader\cookies.txt
```

The app picks it up automatically on the next fetch/download.

## Project structure

```
main.js               Electron main process: window, IPC, download orchestration
preload.js            contextBridge API exposed to the renderer
src/
  binaries.js         yt-dlp/ffmpeg discovery + auto-install (with proxy support)
  downloader.js       runs yt-dlp: info fetch, progress parsing, cancel, path resolution
  formats.js          builds the quality list + format selectors from yt-dlp JSON
  settings.js         JSON settings store (output folder, last URL)
renderer/
  index.html|styles.css|app.js   UI
scripts/              dev-only test helpers (see below)
```

## Development & testing

```powershell
npm run smoke                          # end-to-end: launch UI, fetch + real download, exit code 0/1
npm run test:fetch -- <url>            # fetch info + print the quality list
npm run test:download -- <url> [id]    # real download through src/downloader.js
npm run test:cancel                    # verifies cancel kills the process tree
```

## Auto-updates

Packaged installs check [GitHub Releases](https://github.com/crazymido/video_downloader/releases)
for a newer version ~8 seconds after launch:

- If an update exists it **downloads automatically** in the background
- A banner offers **Restart now** (silent install + relaunch); the update also installs
  automatically whenever you quit the app
- The **vX.Y.Z chip** in the header triggers a manual check (shows "You're up to date" too)
- Updates never interrupt an active video download
- *Portable builds* update manually (open the releases page from the banner);
  `npm start` dev mode skips update checks

## Releasing a new version (auto-built & uploaded by CI)

```powershell
# 1. bump the version in package.json (e.g. 1.0.0 -> 1.0.1), then:
git add package.json
git commit -m "v1.0.1"
git tag v1.0.1
git push origin main v1.0.1
```

Pushing the `v*` tag triggers `.github/workflows/release.yml`, which builds the
installer + portable exe on GitHub Actions and uploads them — together with
`latest.yml` (the auto-updater feed) — as assets of the release for that tag.
Binaries are **not** committed to the repo; releases hold them.

## Packaging Windows executables (local)

```powershell
npm run icon     # optional: regenerate build/icon.png from scripts/make-icon.js
npm run dist     # builds into dist/
```

Produces:

- `dist/Video Downloader Setup 1.0.0.exe` — NSIS installer (per-user, Start-menu + desktop shortcuts, uninstaller)
- `dist/Video Downloader Portable.exe` — single portable exe, runs anywhere
- `dist/win-unpacked/` — unpacked app (useful for testing: `Video Downloader.exe --smoke-test`)

The icon is `build/icon.png` (1024×1024, generated by `scripts/make-icon.js`);
electron-builder converts it for the exe and installer. Replace it with your own
512×512+ PNG and re-run `npm run dist` to rebrand.

The auto-installed `yt-dlp.exe`/`ffmpeg.exe` live in the user-data folder
(`%APPDATA%\video-downloader\bin`), so they are not bundled in the installer.

## Notes & limitations

- One download at a time (by design — keeps progress simple and polite to the sites).
- Quality options are per-video: whatever the platform actually serves is what you get.
- Downloaded videos are for personal use — respect copyright and each platform's terms of service.
- Playlists: only the single video of a pasted link is downloaded (`--no-playlist`).

## License

MIT
