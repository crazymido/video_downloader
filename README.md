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

The auto-installed `yt-dlp.exe`/`ffmpeg.exe` live in the user-data folder
(`%APPDATA%\video-downloader\bin`), so they are not bundled in the installer.

## Notes & limitations

- One download at a time (by design — keeps progress simple and polite to the sites).
- Quality options are per-video: whatever the platform actually serves is what you get.
- Downloaded videos are for personal use — respect copyright and each platform's terms of service.
- Playlists: only the single video of a pasted link is downloaded (`--no-playlist`).

## License

MIT
