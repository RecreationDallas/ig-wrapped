// Time spent in the Instagram app.
// Apple has no API for Screen Time, so this takes one of three inputs:
//   1. a screenshot of the Screen Time (or Instagram "Time spent") screen, read on-device with OCR
//   2. the JSON file written by tools/screentime_export.py on a Mac
//   3. a number the person types in
// Apple keeps about four weeks of history, so a full-year figure is always an estimate.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

/** "1h 23m", "1 hr 23 min", "47m", "2h", "45s" -> minutes. Returns every duration found, in order. */
export function findDurations(text) {
  const out = [];
  const re = /(?:(\d{1,3})\s*(?:h|hr|hrs|hours?)\b\.?\s*)?(?:(\d{1,3})\s*(?:m|min|mins|minutes?)\b\.?)?(?:\s*(\d{1,2})\s*(?:s|sec|secs)\b)?/gi;
  let m;
  while ((m = re.exec(text))) {
    if (m[0].trim() === '') {
      re.lastIndex += 1;
      continue;
    }
    const h = Number(m[1] || 0);
    const min = Number(m[2] || 0);
    const s = Number(m[3] || 0);
    if (!m[1] && !m[2] && !m[3]) continue;
    if (h > 24 * 7 || min > 999) continue;
    out.push({ minutes: h * 60 + min + s / 60, index: m.index, raw: m[0].trim() });
  }
  return out;
}

/** OCR often reads "1h 23m" as "1h23m", "lh 23m" or "1h 23rn". Tidy the common misreads. */
export function cleanOcr(text) {
  return String(text)
    .replace(/ /g, ' ')
    .replace(/(^|[\s(])[lI|\]T](?=\s?h\b)/g, '$11') // a lone "1" before "h" is often read as l, I, | or T
    .replace(/(\d)\s?rn\b/g, '$1m')
    .replace(/(\d)[oO](?=\s?[hm]\b)/g, '$10')
    .replace(/(\d)(h)(\d)/gi, '$1$2 $3');
}

/**
 * Works out a per-day figure from the text of one screenshot.
 * Recognises three screens:
 *   - Screen Time > Instagram (app detail): "Daily Average 1h 12m"
 *   - Screen Time overview with an "Instagram  5h 3m" row (a weekly or daily total)
 *   - Instagram > Your activity > Time spent: "Daily average 58m"
 * @returns {{perDayMin: number, kind: string, raw: string} | null}
 */
export function readScreenText(rawText) {
  const text = cleanOcr(rawText);
  const lower = text.toLowerCase();
  const durations = findDurations(text);
  if (!durations.length) return null;
  const after = (idx) => durations.find((d) => d.index >= idx);

  const overview = /most used|show categories|show apps|show more/.test(lower);
  const igAt = lower.search(/instagram/);
  const avgAt = lower.search(/daily\s+average/);

  if (overview && igAt >= 0) {
    const row = after(igAt);
    if (row && row.index - igAt < 80) {
      const weekly = avgAt >= 0;
      return { perDayMin: weekly ? row.minutes / 7 : row.minutes, kind: weekly ? 'week-total' : 'day-total', raw: row.raw };
    }
  }
  if (avgAt >= 0) {
    const d = after(avgAt);
    if (d) return { perDayMin: d.minutes, kind: 'daily-average', raw: d.raw };
  }
  if (igAt >= 0) {
    const d = after(igAt);
    if (d) return { perDayMin: d.minutes, kind: 'day-total', raw: d.raw };
  }
  // No labels read. The largest duration on screen is nearly always the headline figure.
  const biggest = [...durations].sort((a, b) => b.minutes - a.minutes)[0];
  return { perDayMin: biggest.minutes, kind: 'guess', raw: biggest.raw };
}

/** Reads the file written by tools/screentime_export.py. */
export function readMacFile(json) {
  const days = Array.isArray(json?.days) ? json.days.filter((d) => d && typeof d.seconds === 'number' && /^\d{4}-\d{2}-\d{2}$/.test(d.date)) : [];
  if (!days.length) return null;
  const byDate = new Map();
  for (const d of days) byDate.set(d.date, (byDate.get(d.date) || 0) + d.seconds);
  const dates = [...byDate.keys()].sort();
  const first = new Date(dates[0] + 'T12:00:00');
  const last = new Date(dates[dates.length - 1] + 'T12:00:00');
  const span = Math.round((last - first) / 86400000) + 1;
  const total = [...byDate.values()].reduce((a, b) => a + b, 0);
  return {
    perDayMin: total / 60 / span,
    basisDays: span,
    measuredHours: total / 3600,
    from: dates[0],
    to: dates[dates.length - 1],
    devices: json.devices || [],
  };
}

/** Days of the chosen year that have happened so far. */
export function daysElapsed(year, now = Date.now()) {
  const start = new Date(year, 0, 1).getTime();
  const end = Math.min(new Date(year + 1, 0, 1).getTime(), now);
  return Math.max(0, Math.round((end - start) / 86400000));
}

/**
 * Turns a per-day average into a year figure.
 * @param {{perDayMin: number, basisDays?: number, source: string}} input
 */
export function estimateYear(input, year, now = Date.now()) {
  if (!input || !(input.perDayMin > 0)) return null;
  const days = daysElapsed(year, now);
  const hours = (input.perDayMin * days) / 60;
  return {
    hours,
    perDayMin: input.perDayMin,
    daysCounted: days,
    fullDays: hours / 24,
    basisDays: input.basisDays || 7,
    source: input.source,
  };
}

export function formatDuration(minutes) {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

// ---- Browser-only: OCR -------------------------------------------------------------------

let tesseractLoading;
function loadTesseract() {
  if (globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
  if (!tesseractLoading) {
    tesseractLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = TESSERACT_URL;
      s.onload = () => resolve(globalThis.Tesseract);
      s.onerror = () => {
        tesseractLoading = undefined;
        reject(new Error('Could not load the text reader. Type the number in instead.'));
      };
      document.head.appendChild(s);
    });
  }
  return tesseractLoading;
}

/** Screen Time is usually in dark mode, which OCR reads badly. Convert to dark text on white, 2x size. */
async function prepareImage(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(2, 2600 / Math.max(bmp.width, bmp.height)) || 1;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 16) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const dark = sum / (d.length / 16) < 110;
  for (let i = 0; i < d.length; i += 4) {
    let g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (dark) g = 255 - g;
    g = g > 200 ? 255 : g < 90 ? 0 : g;
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Reads one screenshot. The image never leaves the device. */
export async function readScreenshot(file, onProgress = () => {}) {
  const [T, canvas] = await Promise.all([loadTesseract(), prepareImage(file)]);
  const worker = await T.createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') onProgress(m.progress);
    },
  });
  try {
    const { data } = await worker.recognize(canvas);
    return { text: data.text, result: readScreenText(data.text) };
  } finally {
    await worker.terminate();
  }
}
