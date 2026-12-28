/**
 * Turns yt-dlp's JSON metadata into a quality list the user can pick from,
 * plus a format selector string for each entry.
 */

function scoreFormat(c) {
  // Prefer a self-contained (video+audio) format for display purposes,
  // then the highest overall bitrate.
  return (c.hasAudio ? 1e12 : 0) + c.tbr;
}

function detailOf(g) {
  const parts = [];
  if (g.ext) parts.push(g.ext.toUpperCase());
  if (g.size) parts.push(`~${formatBytes(g.size)}`);
  if (g.dynamicRange && g.dynamicRange !== 'SDR') parts.push(g.dynamicRange);
  return parts.join(' · ');
}

function formatBytes(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

/**
 * @param {object} info Parsed JSON from `yt-dlp -J`
 * @returns {Array<{id:string,label:string,detail:string,selector:string,needsMerge:boolean}>}
 */
function buildQualityOptions(info) {
  const groups = new Map();

  for (const f of info.formats || []) {
    if (!f || !f.height) continue;
    const id = String(f.format_id || '');
    if (/^sb/i.test(id)) continue; // YouTube storyboards
    if (f.ext === 'mhtml') continue;
    if (String(f.format_note || '').toLowerCase() === 'premium') continue; // Paid-only streams

    const height = Math.round(Number(f.height));
    const fps = Math.round(Number(f.fps) || 30);
    const hasAudio = !!f.acodec && f.acodec !== 'none';
    const videoOnly = !!f.vcodec && f.vcodec !== 'none' && !hasAudio;
    const realFps = Number.isFinite(Number(f.fps)) && Number(f.fps) > 0;

    const cand = {
      key: `${height}p${fps}`,
      height,
      fps,
      hasAudio,
      realFps,
      tbr: Number(f.tbr) || 0,
      ext: f.ext || '',
      size: Number(f.filesize || f.filesize_approx) || null,
      dynamicRange: String(f.dynamic_range || '').toUpperCase()
    };

    const prev = groups.get(cand.key);
    if (!prev) {
      groups.set(cand.key, { ...cand, anyVideoOnly: videoOnly, hasRealFps: realFps });
    } else {
      prev.anyVideoOnly = prev.anyVideoOnly || videoOnly;
      prev.hasRealFps = prev.hasRealFps || realFps;
      if (scoreFormat(cand) > scoreFormat(prev)) {
        const { anyVideoOnly, hasRealFps } = prev;
        Object.assign(prev, cand, { anyVideoOnly, hasRealFps });
      }
    }
  }

  const list = [...groups.values()].sort((a, b) => b.height - a.height || b.fps - a.fps);

  // A height can appear in several groups (e.g. 144p25 + 144p13); only show
  // the frame rate when it's needed to tell those apart or when it's unusual.
  const heightCounts = {};
  for (const g of list) heightCounts[g.height] = (heightCounts[g.height] || 0) + 1;

  const options = [
    {
      id: 'best',
      label: 'Best available',
      detail: '',
      selector: 'bv[acodec=none]+ba/b',
      needsMerge: list.some((g) => g.anyVideoOnly)
    }
  ];

  for (const g of list) {
    const cond = `[height=${g.height}]`;
    // Only filter by frame rate when the same height exists at several rates
    // (e.g. 1080p30 + 1080p60). Some platforms (TikTok) don't report fps at
    // all, and an fps filter would then match nothing.
    const fpsCond = g.hasRealFps && heightCounts[g.height] > 1 ? `[fps<=${g.fps}]` : '';
    options.push({
      id: g.key,
      label: `${g.height}p${g.fps > 30 || heightCounts[g.height] > 1 ? g.fps : ''}`,
      detail: detailOf(g),
      // Prefer a video-only stream + separate audio (highest quality),
      // fall back to a single self-contained format (typical for
      // Instagram / Facebook / TikTok).
      selector: `bv${cond}${fpsCond}[acodec=none]+ba/b${cond}${fpsCond}`,
      needsMerge: g.anyVideoOnly
    });
  }

  options.push({
    id: 'audio',
    label: 'Audio only',
    detail: 'best available',
    selector: 'ba/b',
    needsMerge: false
  });

  return options;
}

/** Compact video summary for the preview card. */
function summarize(info) {
  return {
    title: info.title || '',
    uploader: info.uploader || info.channel || info.creator || info.author || info.fullname || '',
    duration: Number(info.duration) || 0,
    thumbnail: info.thumbnail || (Array.isArray(info.thumbnails) && info.thumbnails.length ? info.thumbnails[info.thumbnails.length - 1].url : '') || '',
    url: info.webpage_url || info.original_url || '',
    extractor: info.extractor_key || info.extractor || ''
  };
}

module.exports = { buildQualityOptions, summarize };
