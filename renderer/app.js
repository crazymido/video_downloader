'use strict';

/* global window, document */

const $ = (id) => document.getElementById(id);

const els = {
  urlInput: $('url-input'),
  clearBtn: $('clear-btn'),
  fetchBtn: $('fetch-btn'),
  message: $('message'),
  preview: $('preview'),
  thumb: $('thumb'),
  badge: $('platform-badge'),
  title: $('video-title'),
  uploader: $('uploader'),
  dotUploader: $('dot-uploader'),
  duration: $('duration'),
  downloadPanel: $('download-panel'),
  quality: $('quality-select'),
  folderPath: $('folder-path'),
  changeFolder: $('change-folder'),
  downloadBtn: $('download-btn'),
  progressPanel: $('progress-panel'),
  progressStatus: $('progress-status'),
  progressPercent: $('progress-percent'),
  progressFill: $('progress-fill'),
  statSpeed: $('stat-speed'),
  statEta: $('stat-eta'),
  statSize: $('stat-size'),
  cancelBtn: $('cancel-btn'),
  doneActions: $('done-actions'),
  openFileBtn: $('open-file-btn'),
  openFolderBtn: $('open-folder-btn'),
  chipYtdlp: $('chip-ytdlp'),
  chipFfmpeg: $('chip-ffmpeg'),
  chipVersion: $('chip-version'),
  updateBanner: $('update-banner'),
  updateText: $('update-text'),
  updateAction: $('update-action'),
  updateDismiss: $('update-dismiss')
};

const state = {
  info: null,
  options: [],
  outputDir: '',
  cookiesPath: '',
  appVersion: '',
  releasesUrl: '',
  downloading: false,
  donePath: null,
  streamIndex: 0,
  lastStreamStatus: null,
  lastTotal: null,
  firstStreamTotal: null
};

const PLATFORMS = [
  { match: /(youtube\.com|youtu\.be)/i, name: 'YouTube' },
  { match: /(instagram\.com|instagr\.am)/i, name: 'Instagram' },
  { match: /(facebook\.com|fb\.watch|fb\.com)/i, name: 'Facebook' },
  { match: /(tiktok\.com)/i, name: 'TikTok' }
];

// ------------------------------------------------------------------ helpers

function platformFor(url) {
  const found = PLATFORMS.find((p) => p.match.test(url || ''));
  return found ? found.name : 'Video';
}

function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

function fmtBytes(bytes) {
  const b = Number(bytes) || 0;
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = b;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

function basename(p) {
  return String(p || '').split(/[\\/]/).pop() || '';
}

function shortPath(p) {
  const parts = String(p || '').split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2 || p.length < 64) return p;
  return `…\\${parts.slice(-2).join('\\')}`;
}

function currentOption() {
  const id = els.quality.value;
  return state.options.find((o) => o.id === id) || null;
}

// ------------------------------------------------------------------ messages

function showError(text) {
  els.message.textContent = text;
  els.message.className = 'message error';
}

function showInfo(text) {
  els.message.textContent = text;
  els.message.className = 'message info';
}

function clearMessage() {
  els.message.className = 'message hidden';
  els.message.textContent = '';
}

// -------------------------------------------------------------------- chips

function updateChip(name, s) {
  const chip = name === 'ytdlp' ? els.chipYtdlp : els.chipFfmpeg;
  const label = name === 'ytdlp' ? 'yt-dlp' : 'ffmpeg';
  chip.classList.remove('ok', 'busy', 'err');

  if (!s) {
    chip.textContent = `${label} …`;
    return;
  }
  if (s.state === 'ready') {
    chip.classList.add('ok');
    chip.textContent = name === 'ytdlp' && s.version ? `yt-dlp ${s.version}` : 'ffmpeg ✓';
    chip.title = s.path || '';
  } else if (s.state === 'error') {
    chip.classList.add('err');
    chip.textContent = `${label} ✗`;
    chip.title = s.message || 'Not available';
  } else if (s.state === 'downloading' || s.state === 'extracting' || s.state === 'searching') {
    chip.classList.add('busy');
    chip.textContent =
      s.state === 'downloading' && s.percent != null ? `${label} ${s.percent}%` : `${label} …`;
    chip.title = s.message || '';
  } else {
    chip.textContent = `${label} …`;
  }
}

// -------------------------------------------------------------- busy states

function setFetchingBusy(busy) {
  els.fetchBtn.disabled = busy;
  els.fetchBtn.textContent = busy ? 'Fetching…' : 'Fetch';
  els.urlInput.disabled = busy || state.downloading;
}

function setDownloadBusy(busy) {
  els.urlInput.disabled = busy;
  els.fetchBtn.disabled = busy;
  els.quality.disabled = busy;
  els.changeFolder.disabled = busy;
  els.downloadBtn.disabled = busy;
}

// ------------------------------------------------------------------ preview

function renderPreview() {
  const info = state.info;
  if (!info) return;

  els.title.textContent = info.title || 'Untitled';
  els.title.title = info.title || '';

  if (info.uploader) {
    els.uploader.textContent = info.uploader;
    els.uploader.classList.remove('hidden');
    els.dotUploader.classList.remove('hidden');
  } else {
    els.uploader.classList.add('hidden');
    els.dotUploader.classList.add('hidden');
  }

  if (info.duration) {
    els.duration.textContent = fmtDuration(info.duration);
    els.duration.classList.remove('hidden');
  } else {
    els.duration.classList.add('hidden');
  }

  els.badge.textContent = platformFor(info.url);

  if (info.thumbnail) {
    els.thumb.src = info.thumbnail;
    els.thumb.style.display = '';
  } else {
    els.thumb.removeAttribute('src');
    els.thumb.style.display = 'none';
  }

  els.preview.classList.remove('hidden');
}

function renderQuality() {
  els.quality.innerHTML = '';
  for (const opt of state.options) {
    const option = document.createElement('option');
    option.value = opt.id;
    option.textContent = opt.label + (opt.detail ? `  —  ${opt.detail}` : '');
    els.quality.appendChild(option);
  }
  const best = state.options.find((o) => o.id === 'best');
  if (best) els.quality.value = 'best';
  els.downloadPanel.classList.remove('hidden');
}

function updateFolderPath() {
  els.folderPath.textContent = shortPath(state.outputDir);
  els.folderPath.title = state.outputDir;
}

// ------------------------------------------------------------------ progress

function resetProgress() {
  els.progressFill.classList.remove('indeterminate');
  els.progressFill.style.width = '0%';
  els.progressPercent.textContent = '0%';
  els.statSpeed.textContent = '—';
  els.statEta.textContent = '—';
  els.statSize.textContent = '—';
}

function onProgress(p) {
  if (!state.downloading || !p) return;

  if (p.status === 'finished') {
    state.lastStreamStatus = 'finished';
    els.progressFill.classList.remove('indeterminate');
    els.progressFill.style.width = '100%';
    els.progressPercent.textContent = '100%';
    els.progressStatus.textContent = 'Processing…';
    return;
  }

  // A new stream started after the previous one finished (video then audio).
  if (state.lastStreamStatus === 'finished') {
    state.streamIndex += 1;
    if (state.streamIndex === 1) state.firstStreamTotal = state.lastTotal;
  }
  state.lastStreamStatus = 'downloading';
  if (p.total) state.lastTotal = p.total;

  const opt = currentOption();
  if (opt && opt.needsMerge) {
    els.progressStatus.textContent =
      state.streamIndex === 0 ? 'Downloading video…' : 'Downloading audio…';
  } else {
    els.progressStatus.textContent = 'Downloading…';
  }

  // Keep the bar monotonic across the two streams (video + audio).
  let percent = p.percent;
  if (percent != null && state.streamIndex > 0 && state.firstStreamTotal && p.total) {
    percent = ((state.firstStreamTotal + p.downloaded) / (state.firstStreamTotal + p.total)) * 100;
  }

  if (percent != null) {
    els.progressFill.classList.remove('indeterminate');
    els.progressFill.style.width = `${Math.min(100, percent)}%`;
    els.progressPercent.textContent = `${percent.toFixed(1)}%`;
  } else {
    els.progressFill.classList.add('indeterminate');
    els.progressPercent.textContent = '…';
  }

  els.statSpeed.textContent = p.speed ? `${fmtBytes(p.speed)}/s` : '—';
  els.statEta.textContent = p.eta != null ? fmtDuration(p.eta) : '—';
  els.statSize.textContent = p.total
    ? `${fmtBytes(p.downloaded || 0)} / ${fmtBytes(p.total)}`
    : p.downloaded
      ? fmtBytes(p.downloaded)
      : '—';
}

function onLog(l) {
  if (!l) return;
  if (l.type === 'status') {
    els.progressStatus.textContent = l.message;
  }
}

function onDone(payload) {
  state.downloading = false;
  state.donePath = (payload && payload.path) || null;
  setDownloadBusy(false);
  els.progressFill.classList.remove('indeterminate');
  els.progressFill.style.width = '100%';
  els.progressPercent.textContent = '100%';
  els.progressStatus.textContent = state.donePath
    ? `Saved: ${basename(state.donePath)}`
    : 'Download finished';
  els.cancelBtn.classList.add('hidden');
  els.doneActions.classList.remove('hidden');
}

function onFailed(payload) {
  state.downloading = false;
  setDownloadBusy(false);
  els.cancelBtn.classList.add('hidden');
  els.cancelBtn.disabled = false;

  if (payload && payload.cancelled) {
    els.progressStatus.textContent = 'Cancelled';
    els.progressFill.classList.remove('indeterminate');
    return;
  }

  els.progressStatus.textContent = 'Failed';
  const error = (payload && payload.error) || 'The download failed.';
  let text = error;
  if (/cookie|log\s?in|sign in|private|permission|not available in your country|age/i.test(error)) {
    text += `\n\nTip: for members-only, private or region-locked videos, put a cookies.txt\n(exported from your browser) at:\n${state.cookiesPath}`;
  }
  showError(text);
}

// ------------------------------------------------------------------ updates

let manualUpdateCheck = false;
let updateHideTimer = null;

function showUpdateBanner(text, actionLabel, onAction) {
  clearTimeout(updateHideTimer);
  els.updateText.textContent = text;
  if (actionLabel) {
    els.updateAction.textContent = actionLabel;
    els.updateAction.classList.remove('hidden');
    els.updateAction.onclick = onAction || null;
  } else {
    els.updateAction.classList.add('hidden');
    els.updateAction.onclick = null;
  }
  els.updateBanner.classList.remove('hidden');
}

function hideUpdateBanner() {
  els.updateBanner.classList.add('hidden');
}

function autoHideUpdateBanner(ms) {
  clearTimeout(updateHideTimer);
  updateHideTimer = setTimeout(() => {
    if (els.updateAction.classList.contains('hidden')) hideUpdateBanner();
  }, ms);
}

function onUpdateStatus(s) {
  if (!s) return;
  switch (s.status) {
    case 'checking':
      if (manualUpdateCheck) showUpdateBanner('Checking for updates…', null, null);
      break;

    case 'current': {
      const wasManual = manualUpdateCheck;
      manualUpdateCheck = false;
      if (wasManual) {
        showUpdateBanner(
          `You're up to date — v${state.appVersion} is the latest version.`,
          null,
          null
        );
        autoHideUpdateBanner(4000);
      } else {
        hideUpdateBanner();
      }
      break;
    }

    case 'available':
      manualUpdateCheck = false;
      showUpdateBanner(`Update v${s.version} is available — downloading…`, null, null);
      break;

    case 'downloading':
      showUpdateBanner(
        `Downloading update${s.version ? ` v${s.version}` : ''}… ${Math.round(s.percent || 0)}%`,
        null,
        null
      );
      break;

    case 'ready':
      manualUpdateCheck = false;
      showUpdateBanner(`Update v${s.version} downloaded — installing on restart.`, 'Restart now', () => {
        els.updateAction.disabled = true;
        window.api.installUpdate().then((r) => {
          els.updateAction.disabled = false;
          if (!r.ok) els.updateText.textContent = r.error;
        });
      });
      break;

    case 'error': {
      const wasManual = manualUpdateCheck;
      manualUpdateCheck = false;
      if (wasManual) {
        showUpdateBanner(`Update check failed: ${s.error || 'unknown error'}`, null, null);
        autoHideUpdateBanner(8000);
      } else {
        hideUpdateBanner(); // Stay quiet for failed automatic checks (e.g. offline).
      }
      break;
    }

    default:
      // 'idle' / 'dev' / 'portable' — informational, handled by the chip click.
      break;
  }
}

async function onVersionChipClick() {
  manualUpdateCheck = true;
  clearTimeout(updateHideTimer);
  let res = null;
  try {
    res = await window.api.checkUpdates();
  } catch (_) {
    res = null;
  }
  if (res && !res.ok) {
    manualUpdateCheck = false;
    if (res.status === 'portable') {
      showUpdateBanner(
        'Portable builds update manually — grab the latest version from the releases page.',
        'Open releases page',
        () => window.api.openExternal(state.releasesUrl)
      );
    } else if (res.status === 'error') {
      // The 'update:status' error event already displayed the message.
    } else {
      showUpdateBanner('Auto-update runs in the installed app.', null, null);
      autoHideUpdateBanner(4000);
    }
  }
  // When ok, the banner is driven by 'update:status' events.
}

// -------------------------------------------------------------------- flows

async function doFetch() {
  const url = els.urlInput.value.trim();
  clearMessage();
  if (!/^https?:\/\//i.test(url)) {
    showError('Please paste a valid video link (https://…).');
    return;
  }

  els.preview.classList.add('hidden');
  els.downloadPanel.classList.add('hidden');
  els.progressPanel.classList.add('hidden');
  setFetchingBusy(true);

  try {
    const res = await window.api.fetchVideo(url);
    if (!res.ok) {
      showError(res.error || 'Could not read this link.');
      return;
    }
    state.info = res.info;
    state.options = res.options || [];
    if (!state.options.length) {
      showError('No downloadable formats were found for this link.');
      return;
    }
    renderPreview();
    renderQuality();
  } catch (err) {
    showError(String(err && err.message ? err.message : err));
  } finally {
    setFetchingBusy(false);
  }
}

async function doDownload() {
  const opt = currentOption();
  if (!opt || !state.info || state.downloading) return;

  clearMessage();
  state.downloading = true;
  state.donePath = null;
  state.streamIndex = 0;
  state.lastStreamStatus = null;
  state.lastTotal = null;
  state.firstStreamTotal = null;

  setDownloadBusy(true);
  resetProgress();
  els.progressPanel.classList.remove('hidden');
  els.cancelBtn.classList.remove('hidden');
  els.cancelBtn.disabled = false;
  els.doneActions.classList.add('hidden');
  els.progressStatus.textContent = 'Starting…';

  try {
    const res = await window.api.startDownload({
      url: state.info.url,
      selector: opt.selector,
      needsMerge: !!opt.needsMerge,
      outputDir: state.outputDir
    });
    if (!res.ok) {
      state.downloading = false;
      setDownloadBusy(false);
      els.cancelBtn.classList.add('hidden');
      showError(res.error || 'Could not start the download.');
    }
  } catch (err) {
    state.downloading = false;
    setDownloadBusy(false);
    els.cancelBtn.classList.add('hidden');
    showError(String(err && err.message ? err.message : err));
  }
}

async function onChangeFolder() {
  const dir = await window.api.selectDir();
  if (dir) {
    state.outputDir = dir;
    updateFolderPath();
  }
}

// --------------------------------------------------------------------- init

async function init() {
  window.api.on('binaries:status', (s) => updateChip(s.name, s));
  window.api.on('video:progress', onProgress);
  window.api.on('video:log', onLog);
  window.api.on('video:done', onDone);
  window.api.on('video:failed', onFailed);
  window.api.on('update:status', onUpdateStatus);

  els.fetchBtn.addEventListener('click', doFetch);
  els.urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doFetch();
  });
  els.urlInput.addEventListener('input', () => {
    els.clearBtn.classList.toggle('hidden', !els.urlInput.value);
  });
  els.clearBtn.addEventListener('click', () => {
    els.urlInput.value = '';
    els.clearBtn.classList.add('hidden');
    clearMessage();
    els.urlInput.focus();
  });
  els.downloadBtn.addEventListener('click', doDownload);
  els.cancelBtn.addEventListener('click', () => {
    els.cancelBtn.disabled = true;
    els.progressStatus.textContent = 'Cancelling…';
    window.api.cancelDownload();
  });
  els.changeFolder.addEventListener('click', onChangeFolder);
  els.chipVersion.addEventListener('click', onVersionChipClick);
  els.updateDismiss.addEventListener('click', () => {
    manualUpdateCheck = false;
    hideUpdateBanner();
  });
  els.openFileBtn.addEventListener('click', () => {
    if (state.donePath) window.api.openPath(state.donePath);
  });
  els.openFolderBtn.addEventListener('click', () => {
    if (state.donePath) window.api.showInFolder(state.donePath);
    else if (state.outputDir) window.api.openPath(state.outputDir);
  });

  try {
    const st = await window.api.getState();
    state.outputDir = st.outputDir || '';
    state.cookiesPath = st.cookiesPath || '';
    state.appVersion = st.appVersion || '';
    state.releasesUrl = st.releasesUrl || '';
    updateFolderPath();
    if (state.appVersion) els.chipVersion.textContent = `v${state.appVersion}`;
    if (st.lastUrl) {
      els.urlInput.value = st.lastUrl;
      els.clearBtn.classList.remove('hidden');
    }
    updateChip('ytdlp', st.binaries && st.binaries.ytdlp);
    updateChip('ffmpeg', st.binaries && st.binaries.ffmpeg);
    onUpdateStatus(st.updateStatus);
  } catch (err) {
    showError(`Initialization failed: ${err.message || err}`);
  }

  els.urlInput.focus();
}

document.addEventListener('DOMContentLoaded', init);
