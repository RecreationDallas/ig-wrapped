import { parseExport, mergeExports } from './export.js';
import { listAccounts, fetchYear, friendlyError } from './api.js';
import { readScreenshot, readMacFile, formatDuration } from './screentime.js';
import { buildModel, compact } from './stats.js';
import { buildSlides, drawSlide, loadFonts, loadImages, FORMATS } from './slides.js';
import { demoData } from './demo.js';

const $ = (id) => document.getElementById(id);
const zip = globalThis.zip;
zip?.configure({ useWebWorkers: false });

const now = new Date();
const state = {
  year: now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1,
  exp: null,
  api: null,
  accounts: [],
  time: null, // { perDayMin, basisDays, source }
  shots: [],
  slides: [],
  model: null,
  index: 0,
  format: 'story',
};

// ---- Setup form ----------------------------------------------------------------------------

for (let y = now.getFullYear(); y >= now.getFullYear() - 4; y -= 1) {
  const o = document.createElement('option');
  o.value = y;
  o.textContent = y;
  if (y === state.year) o.selected = true;
  $('year').appendChild(o);
}
$('year').addEventListener('change', () => {
  state.year = Number($('year').value);
  state.api = null; // API data is fetched for one year
  setCard('api', '', state.accounts.length ? 'Connect again for this year' : 'Not connected');
  $('api-result').hidden = true;
  describeExport();
  refresh();
});

function setCard(name, mode, status) {
  const card = $(`card-${name}`);
  card.classList.toggle('done', mode === 'done');
  card.classList.toggle('busy', mode === 'busy');
  $(`${name}-status`).textContent = status;
}

function showError(msg) {
  $('error').textContent = msg || '';
  $('error').hidden = !msg;
}

function refresh() {
  $('build').disabled = !(state.exp?.found || state.api || state.time);
}

// ---- 1. Instagram download -----------------------------------------------------------------

async function filesFrom(file) {
  if (/\.zip$/i.test(file.name) || /zip/.test(file.type)) {
    if (!zip) throw new Error('The ZIP reader did not load. Refresh the page and try again.');
    const reader = new zip.ZipReader(new zip.BlobReader(file));
    const entries = await reader.getEntries();
    return entries.filter((e) => !e.directory).map((e) => ({ path: e.filename, text: () => e.getData(new zip.TextWriter()) }));
  }
  return [{ path: file.webkitRelativePath || file.name, text: () => file.text() }];
}

function inYear(ts) {
  return ts >= new Date(state.year, 0, 1).getTime() && ts < new Date(state.year + 1, 0, 1).getTime();
}

function describeExport() {
  const e = state.exp;
  if (!e?.found) return;
  const n = (list, key) => list.filter((x) => inYear(key ? x[key] : x)).length;
  const posts = n(e.posts, 'ts') + n(e.reels, 'ts');
  const msgs = e.threads.reduce((a, t) => a + t.messages.filter((m) => inYear(m.ts)).length, 0);
  const bits = [
    [posts, 'posts and reels'],
    [n(e.stories, 'ts'), 'stories'],
    [n(e.likesGiven), 'likes'],
    [n(e.commentsGiven), 'comments'],
    [msgs, 'messages'],
    [n(e.followersGained), 'new followers'],
  ].filter(([c]) => c > 0);
  const all = e.posts.length + e.reels.length + e.likesGiven.length + e.threads.length;
  $('export-result').hidden = false;
  $('export-result').innerHTML = bits.length
    ? `Found in ${state.year}: ${bits.map(([c, l]) => `<b>${compact(c)}</b> ${l}`).join(', ')}.`
    : all
      ? `The file was read, but nothing in it is dated ${state.year}. Try another year, or export a wider date range.`
      : 'The file was read, but it has no activity in it.';
  setCard('export', bits.length ? 'done' : '', bits.length ? 'Added' : 'Nothing for this year');
  if (e.username && !$('handle').value) $('handle').value = `@${e.username}`;
}

$('export-file').addEventListener('change', async (ev) => {
  const picked = [...ev.target.files];
  if (!picked.length) return;
  showError('');
  setCard('export', 'busy', 'Reading…');
  try {
    const parsed = [];
    for (const file of picked) {
      const files = await filesFrom(file);
      parsed.push(await parseExport(files, (d, t) => setCard('export', 'busy', `Reading ${d}/${t}`)));
    }
    const merged = mergeExports(parsed);
    if (!merged.found) {
      state.exp = null;
      setCard('export', '', 'Not recognised');
      $('export-result').hidden = false;
      $('export-result').textContent = merged.htmlOnly
        ? 'This export is in HTML format. Request it again and choose JSON as the format.'
        : 'That does not look like an Instagram export. Choose the ZIP that Instagram emailed you.';
    } else {
      state.exp = merged;
      describeExport();
    }
  } catch (err) {
    setCard('export', '', 'Could not read');
    $('export-result').hidden = false;
    $('export-result').textContent = `Could not read that file: ${err.message}`;
  }
  ev.target.value = '';
  refresh();
});

// ---- 2. Views and reach --------------------------------------------------------------------

async function loadAccount() {
  const token = $('token').value.trim();
  const account = state.accounts.find((a) => String(a.id) === $('account').value) || state.accounts[0];
  if (!account) return;
  setCard('api', 'busy', 'Loading posts…');
  $('connect').disabled = true;
  try {
    state.api = await fetchYear({
      token,
      account,
      year: state.year,
      onProgress: (p) => {
        if (p.step === 'posts') setCard('api', 'busy', `${p.done} posts found`);
        if (p.step === 'insights') setCard('api', 'busy', `Insights ${p.done}/${p.total}`);
        if (p.step === 'account') setCard('api', 'busy', `Account totals ${p.done}/${p.total}`);
      },
    });
    const views = state.api.media.reduce((a, x) => a + (x.views || 0), 0);
    setCard('api', 'done', `@${account.username}`);
    $('api-result').hidden = false;
    $('api-result').innerHTML = state.api.media.length
      ? `<b>${compact(state.api.media.length)}</b> posts and reels in ${state.year}, with <b>${compact(Math.max(views, state.api.accountTotals.views))}</b> views.${state.api.warnings.length ? `<br><span class="small">${state.api.warnings.join(' ')}</span>` : ''}`
      : `Connected, but @${account.username} has no posts in ${state.year}.`;
    if (!$('handle').value) $('handle').value = `@${account.username}`;
  } catch (err) {
    state.api = null;
    setCard('api', '', 'Failed');
    $('api-result').hidden = false;
    $('api-result').textContent = friendlyError(err);
  }
  $('connect').disabled = false;
  refresh();
}

$('connect').addEventListener('click', async () => {
  const token = $('token').value.trim();
  showError('');
  if (!token) {
    $('api-result').hidden = false;
    $('api-result').textContent = 'Paste an access token first.';
    return;
  }
  setCard('api', 'busy', 'Connecting…');
  $('connect').disabled = true;
  try {
    state.accounts = await listAccounts(token);
    if (!state.accounts.length) {
      setCard('api', '', 'No account found');
      $('api-result').hidden = false;
      $('api-result').textContent = 'That token works, but it has no Instagram Business or Creator account attached. Personal accounts are not available through the API.';
      $('connect').disabled = false;
      return;
    }
    $('account').innerHTML = '';
    for (const a of state.accounts) {
      const o = document.createElement('option');
      o.value = a.id;
      o.textContent = `@${a.username}`;
      $('account').appendChild(o);
    }
    $('account-pick').hidden = state.accounts.length < 2;
    await loadAccount();
  } catch (err) {
    setCard('api', '', 'Failed');
    $('api-result').hidden = false;
    $('api-result').textContent = friendlyError(err);
    $('connect').disabled = false;
  }
});
$('account').addEventListener('change', loadAccount);

// ---- 3. Time spent -------------------------------------------------------------------------

function setTime(perDayMin, basisDays, source, note) {
  state.time = perDayMin > 0 ? { perDayMin, basisDays, source } : null;
  $('time-result').hidden = false;
  $('time-h').value = Math.floor(Math.round(perDayMin) / 60);
  $('time-m').value = Math.round(perDayMin) % 60;
  $('time-note').textContent = note || '';
  setCard('time', state.time ? 'done' : '', state.time ? `${formatDuration(perDayMin)} a day` : 'Not added');
  refresh();
}

function typedTime() {
  const perDay = (Number($('time-h').value) || 0) * 60 + (Number($('time-m').value) || 0);
  const prev = state.time;
  state.time = perDay > 0 ? { perDayMin: perDay, basisDays: prev?.basisDays || 7, source: prev?.source || 'typed' } : null;
  setCard('time', state.time ? 'done' : '', state.time ? `${formatDuration(perDay)} a day` : 'Not added');
  refresh();
}
$('time-h').addEventListener('input', typedTime);
$('time-m').addEventListener('input', typedTime);

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t === tab));
    document.querySelectorAll('.pane').forEach((p) => {
      p.hidden = p.dataset.pane !== tab.dataset.tab;
    });
    if (tab.dataset.tab === 'type') {
      $('time-result').hidden = false;
      if (!state.time) $('time-note').textContent = 'The year total is this number times the days so far this year.';
    }
  });
});

$('shot-file').addEventListener('change', async (ev) => {
  const picked = [...ev.target.files];
  if (!picked.length) return;
  showError('');
  let failed = 0;
  for (let i = 0; i < picked.length; i += 1) {
    setCard('time', 'busy', `Reading ${i + 1}/${picked.length}…`);
    try {
      const { result } = await readScreenshot(picked[i], (p) => setCard('time', 'busy', `Reading ${i + 1}/${picked.length} · ${Math.round(p * 100)}%`));
      if (result) state.shots.push(result);
      else failed += 1;
    } catch (err) {
      failed += 1;
      showError(err.message);
    }
  }
  ev.target.value = '';
  if (!state.shots.length) {
    setCard('time', '', 'Could not read');
    $('time-result').hidden = false;
    $('time-note').textContent = 'No time was found in that screenshot. Type the daily average in above instead.';
    return;
  }
  const avg = state.shots.reduce((a, s) => a + s.perDayMin, 0) / state.shots.length;
  const read = state.shots.map((s) => formatDuration(s.perDayMin)).join(', ');
  const guess = state.shots.some((s) => s.kind === 'guess');
  setTime(
    avg,
    state.shots.length * 7,
    'screenshot',
    `Read ${state.shots.length} ${state.shots.length === 1 ? 'screenshot' : 'screenshots'}: ${read} a day. ${guess ? 'One of them was hard to read, so check the number. ' : ''}Fix it above if it is wrong.${failed ? ` ${failed} could not be read.` : ''}`,
  );
});

$('mac-file').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  try {
    const parsed = readMacFile(JSON.parse(await file.text()));
    if (!parsed) throw new Error('empty');
    setTime(parsed.perDayMin, parsed.basisDays, 'mac', `${parsed.measuredHours.toFixed(1)} hours measured from ${parsed.from} to ${parsed.to} (${parsed.basisDays} days).`);
  } catch {
    setCard('time', '', 'Could not read');
    $('time-result').hidden = false;
    $('time-note').textContent = 'That file has no Instagram time in it. Run the script again, or type the number in.';
  }
  ev.target.value = '';
});

// ---- Viewer --------------------------------------------------------------------------------

function draw() {
  const slide = state.slides[state.index];
  drawSlide($('slide'), slide, state.format);
  $('progress').innerHTML = state.slides.map((_, i) => `<i class="${i <= state.index ? 'on' : ''}"></i>`).join('');
  $('dm-toggle').hidden = slide.key !== 'dms';
}

function rebuildSlides() {
  state.slides = buildSlides(state.model, { showDmNames: $('dm-names').checked });
  state.index = Math.min(state.index, state.slides.length - 1);
}

async function open(input) {
  state.model = buildModel({ year: state.year, handle: $('handle').value.trim(), ...input });
  await loadFonts();
  await loadImages(state.model);
  state.index = 0;
  rebuildSlides();
  $('setup').hidden = true;
  $('viewer').hidden = false;
  const notes = state.model.warnings;
  $('notes').hidden = !notes.length;
  $('notes').textContent = notes.join(' ');
  draw();
}

function go(step) {
  const next = state.index + step;
  if (next < 0 || next >= state.slides.length) return;
  state.index = next;
  draw();
}

$('build').addEventListener('click', () => open({ exp: state.exp, api: state.api, time: state.time }).catch((err) => showError(err.message)));
$('demo').addEventListener('click', () => open(demoData(state.year)).catch((err) => showError(err.message)));
$('prev').addEventListener('click', () => go(-1));
$('next').addEventListener('click', () => go(1));
$('back').addEventListener('click', () => {
  $('viewer').hidden = true;
  $('setup').hidden = false;
});
$('format').addEventListener('click', () => {
  state.format = state.format === 'story' ? 'post' : 'story';
  $('format').textContent = FORMATS[state.format].label;
  draw();
});
$('dm-names').addEventListener('change', () => {
  rebuildSlides();
  draw();
});
document.addEventListener('keydown', (e) => {
  if ($('viewer').hidden) return;
  if (e.key === 'ArrowRight' || e.key === ' ') go(1);
  if (e.key === 'ArrowLeft') go(-1);
});

function slideBlob(slide) {
  const c = document.createElement('canvas');
  drawSlide(c, slide, state.format);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the image.'))), 'image/png'));
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const fileName = (i) => `instagram-wrapped-${state.year}-${String(i + 1).padStart(2, '0')}.png`;

$('share').addEventListener('click', async () => {
  const blob = await slideBlob(state.slides[state.index]);
  const file = new File([blob], fileName(state.index), { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch {
      /* closed the share sheet */
    }
  } else {
    download(blob, file.name);
  }
});

$('save-all').addEventListener('click', async () => {
  const btn = $('save-all');
  btn.disabled = true;
  try {
    const files = [];
    for (let i = 0; i < state.slides.length; i += 1) {
      btn.textContent = `${i + 1}/${state.slides.length}`;
      files.push(new File([await slideBlob(state.slides[i])], fileName(i), { type: 'image/png' }));
    }
    // Phones: hand every image to the share sheet so they can go straight to Photos.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files });
      } catch {
        /* closed the share sheet */
      }
    } else {
      const writer = new zip.ZipWriter(new zip.BlobWriter('application/zip'));
      for (const f of files) await writer.add(f.name, new zip.BlobReader(f));
      download(await writer.close(), `instagram-wrapped-${state.year}.zip`);
    }
  } catch (err) {
    $('notes').hidden = false;
    $('notes').textContent = err.message;
  }
  btn.textContent = 'Save all';
  btn.disabled = false;
});

// ---- Test hooks: ?demo=1&slide=4&format=post&bare=1 -----------------------------------------

const params = new URLSearchParams(location.search);
if (params.has('year')) {
  state.year = Number(params.get('year'));
  $('year').value = state.year;
}
if (params.get('format') === 'post') {
  state.format = 'post';
  $('format').textContent = FORMATS.post.label;
}
if (params.has('bare')) document.body.classList.add('bare');
if (params.has('demo')) {
  open(demoData(state.year)).then(() => {
    state.index = Math.max(0, Math.min(state.slides.length - 1, Number(params.get('slide') || 1) - 1));
    draw();
    document.body.dataset.ready = String(state.slides.length);
  });
}

refresh();
