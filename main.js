const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const { Settings } = require('./src/settings');
const binaries = require('./src/binaries');
const downloader = require('./src/downloader');
const { buildQualityOptions, summarize } = require('./src/formats');

let mainWindow = null;
let settings = null;
let binDir = '';
let cookiesPath = '';
let activeDownload = null;
let startInProgress = false;
let cancelRequested = false;

// `electron . --smoke-test` verifies the renderer bridge + fetch pipeline,
// prints one JSON result line and exits. Used for automated testing.
const SMOKE_TEST = process.argv.includes('--smoke-test');

const REPO_URL = 'https://github.com/crazymido/video_downloader';

// ---------------------------------------------------------------------------
// Auto-updates (electron-updater against GitHub Releases; packaged builds only)
// ---------------------------------------------------------------------------

let autoUpdater = null;
let updateInfo = { status: 'idle', version: null, percent: null, error: null };

function pushUpdateStatus(patch) {
  Object.assign(updateInfo, patch);
  send('update:status', { ...updateInfo });
}

function initUpdates() {
  if (!app.isPackaged) {
    updateInfo.status = 'dev';
    return;
  }
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    // electron-updater cannot update portable builds in place.
    updateInfo.status = 'portable';
    return;
  }
  try {
    const { autoUpdater: updater } = require('electron-updater');
    autoUpdater = updater;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => pushUpdateStatus({ status: 'checking', error: null }));
    autoUpdater.on('update-available', (info) =>
      pushUpdateStatus({ status: 'available', version: info.version, error: null })
    );
    autoUpdater.on('update-not-available', () =>
      pushUpdateStatus({ status: 'current', version: null, error: null })
    );
    autoUpdater.on('download-progress', (p) =>
      pushUpdateStatus({ status: 'downloading', percent: p.percent })
    );
    autoUpdater.on('update-downloaded', (info) =>
      pushUpdateStatus({ status: 'ready', version: info.version, percent: 100, error: null })
    );
    autoUpdater.on('error', (err) =>
      pushUpdateStatus({ status: 'error', error: (err && err.message) || String(err) })
    );

    // Automatic check a few seconds after launch (skipped while a download runs).
    setTimeout(() => {
      if (!activeDownload) {
        autoUpdater.checkForUpdates().catch(() => {});
      }
    }, 8000);
  } catch (err) {
    updateInfo.status = 'error';
    updateInfo.error = err.message || String(err);
  }
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1060,
    height: 780,
    minWidth: 860,
    minHeight: 620,
    backgroundColor: '#0e1013',
    title: 'Video Downloader',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (SMOKE_TEST) {
    mainWindow.webContents.on('did-finish-load', () => {
      setTimeout(runSmokeTest, 1500);
    });
  }
}

async function runSmokeTest() {
  try {
    const os = require('os');
    const outDir = path.join(os.tmpdir(), 'video-downloader-smoke-out');
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });

    const result = await mainWindow.webContents.executeJavaScript(`(async function () {
      const el = (id) => document.getElementById(id);
      const OUT_DIR = ${JSON.stringify(outDir)};
      const state = {
        title: document.title,
        hasFetchBtn: !!el('fetch-btn'),
        hasQualitySelect: !!el('quality-select'),
        apiOk: typeof window.api === 'object' && typeof window.api.fetchVideo === 'function',
        fetch: null,
        download: null
      };
      try {
        const res = await window.api.fetchVideo('https://www.tiktok.com/@tiktok/video/7722252288667962654');
        state.fetch = res.ok
          ? { ok: true, options: res.options.length, title: res.info.title }
          : { ok: false, error: res.error };

        if (res.ok) {
          // Pick the smallest video quality for a quick test download.
          const opt = res.options.filter((o) => o.id !== 'best' && o.id !== 'audio').pop();
          const outcome = await new Promise((resolve) => {
            const off1 = window.api.on('video:done', (d) => { off1(); off2(); resolve({ done: d }); });
            const off2 = window.api.on('video:failed', (d) => { off1(); off2(); resolve({ failed: d }); });
            window.api
              .startDownload({
                url: res.info.url,
                selector: opt.selector,
                needsMerge: !!opt.needsMerge,
                outputDir: OUT_DIR
              })
              .then((r) => {
                if (!r.ok) { off1(); off2(); resolve({ failed: r }); }
              })
              .catch((e) => { off1(); off2(); resolve({ failed: { error: String(e) } }); });
            setTimeout(() => { off1(); off2(); resolve({ timeout: true }); }, 110000);
          });
          state.download = outcome;
        }
      } catch (e) {
        state.error = String(e);
      }
      // Read status chips after the fetch has settled (binaries resolve by then).
      state.chips = {
        ytdlp: el('chip-ytdlp') ? el('chip-ytdlp').textContent : null,
        ffmpeg: el('chip-ffmpeg') ? el('chip-ffmpeg').textContent : null
      };
      // Exercise the auto-update check (dev builds report status "dev").
      try {
        const check = await window.api.checkUpdates();
        await new Promise((r) => setTimeout(r, 1500));
        const st = await window.api.getState();
        state.update = {
          check,
          status: st.updateStatus && st.updateStatus.status,
          version: st.appVersion,
          updateError: (st.updateStatus && st.updateStatus.error) || null
        };
      } catch (e) {
        state.update = { error: String(e) };
      }
      return state;
    })()`);

    const downloaded =
      result.download &&
      result.download.done &&
      result.download.done.path &&
      fs.existsSync(result.download.done.path) &&
      fs.statSync(result.download.done.path).size > 0;

    const ok =
      result.apiOk &&
      result.hasFetchBtn &&
      result.hasQualitySelect &&
      result.fetch &&
      result.fetch.ok &&
      downloaded &&
      result.update &&
      !result.update.error &&
      /^yt-dlp \d/.test(result.chips.ytdlp || '') &&
      result.chips.ffmpeg === 'ffmpeg ✓';

    console.log(
      `SMOKE_TEST_RESULT ${JSON.stringify({
        ...result,
        downloaded: downloaded
          ? { path: result.download.done.path, size: fs.statSync(result.download.done.path).size }
          : false
      })}`
    );
    app.exit(ok ? 0 : 1);
  } catch (err) {
    console.log(`SMOKE_TEST_FAILED ${err && err.message}`);
    app.exit(1);
  }
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('app:getState', () => ({
    outputDir: settings.get('outputDir'),
    lastUrl: settings.get('lastUrl') || '',
    binaries: binaries.snapshot(),
    cookiesPath,
    appVersion: app.getVersion(),
    releasesUrl: `${REPO_URL}/releases`,
    updateStatus: { ...updateInfo }
  }));

  ipcMain.handle('app:checkUpdates', async () => {
    if (!autoUpdater) return { ok: false, status: updateInfo.status };
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      pushUpdateStatus({ status: 'error', error: (err && err.message) || String(err) });
      return { ok: false, status: 'error' };
    }
  });

  ipcMain.handle('app:installUpdate', () => {
    if (activeDownload) {
      return { ok: false, error: 'A video download is in progress — finish it first, the update also applies automatically on quit.' };
    }
    if (!autoUpdater || updateInfo.status !== 'ready') {
      return { ok: false, error: 'No update is ready yet.' };
    }
    // Silent install + relaunch, as requested ("update automatically").
    setImmediate(() => {
      try {
        autoUpdater.quitAndInstall(true, true);
      } catch (err) {
        pushUpdateStatus({ status: 'error', error: err.message || String(err) });
      }
    });
    return { ok: true };
  });

  ipcMain.handle('app:openExternal', (_e, url) => {
    if (typeof url === 'string' && /^https:\/\//i.test(url)) shell.openExternal(url);
  });

  ipcMain.handle('app:selectDir', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: settings.get('outputDir')
    });
    if (!result.canceled && result.filePaths[0]) {
      settings.set('outputDir', result.filePaths[0]);
      return result.filePaths[0];
    }
    return null;
  });

  ipcMain.handle('app:openPath', (_e, target) => shell.openPath(target));
  ipcMain.handle('app:showInFolder', (_e, target) => {
    shell.showItemInFolder(target);
  });

  ipcMain.handle('video:fetch', async (_e, url) => {
    try {
      const target = String(url || '').trim();
      if (!/^https?:\/\//i.test(target)) {
        return { ok: false, error: 'Please paste a valid video link (https://…).' };
      }
      const ytdlp = await binaries.ensureYtdlp(binDir);
      const info = await downloader.fetchInfo({
        ytdlp,
        url: target,
        cookiesPath: fs.existsSync(cookiesPath) ? cookiesPath : null,
        ffmpegPath: binaries.snapshot().ffmpeg.path
      });
      settings.set('lastUrl', target);
      return {
        ok: true,
        info: summarize(info),
        options: buildQualityOptions(info)
      };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('video:start', async (_e, payload) => {
    if (activeDownload) {
      return { ok: false, error: 'A download is already in progress.' };
    }
    const { url, selector, needsMerge, outputDir } = payload || {};
    if (!url || !selector) return { ok: false, error: 'Nothing to download.' };
    startInProgress = true;
    cancelRequested = false;
    try {
      const ytdlp = await binaries.ensureYtdlp(binDir);
      let ffmpegPath = binaries.snapshot().ffmpeg.path;

      // Merging separate video+audio streams requires ffmpeg. Combined-only
      // sources (most Instagram/Facebook/TikTok videos) don't need it.
      if (needsMerge && !ffmpegPath) {
        send('video:log', { type: 'status', message: 'Preparing ffmpeg (one-time setup)…' });
        ffmpegPath = await binaries.ensureFfmpeg(binDir);
      }

      const handle = downloader.start({
        ytdlp,
        ffmpegPath,
        url,
        selector,
        outputDir: outputDir || settings.get('outputDir'),
        cookiesPath: fs.existsSync(cookiesPath) ? cookiesPath : null,
        usePathFile: binaries.snapshot().ytdlp.printToFile === true,
        onProgress: (p) => send('video:progress', p),
        onLog: (l) => send('video:log', l)
      });

      activeDownload = handle;
      startInProgress = false;
      // A Cancel click that arrived while we were still starting up.
      if (cancelRequested) {
        cancelRequested = false;
        handle.cancel();
      }
      handle.promise
        .then((result) => {
          activeDownload = null;
          send('video:done', { path: result.path });
        })
        .catch((err) => {
          activeDownload = null;
          send('video:failed', {
            error: err.message || String(err),
            cancelled: !!err.cancelled
          });
        });

      return { ok: true };
    } catch (err) {
      startInProgress = false;
      cancelRequested = false;
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('video:cancel', () => {
    if (activeDownload) {
      activeDownload.cancel();
      return true;
    }
    if (startInProgress) {
      // Still resolving binaries / preparing ffmpeg: cancel as soon as the
      // download handle exists.
      cancelRequested = true;
      return true;
    }
    return false;
  });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const userData = app.getPath('userData');
    settings = new Settings(path.join(userData, 'settings.json'));
    if (!settings.get('outputDir')) {
      settings.set('outputDir', path.join(app.getPath('downloads'), 'VideoDownloader'));
    }
    binDir = path.join(userData, 'bin');
    cookiesPath = path.join(userData, 'cookies.txt');

    registerIpc();

    binaries.events.on('status', (status) => send('binaries:status', status));
    binaries.resolveAll(binDir);

    createWindow();
    initUpdates();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    if (activeDownload) activeDownload.cancel();
  });
}
