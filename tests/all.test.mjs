import test from 'node:test';
import assert from 'node:assert/strict';
import { parseExport, fixMojibake, mergeExports } from '../js/export.js';
import { findDurations, readScreenText, readMacFile, estimateYear, formatDuration } from '../js/screentime.js';
import { listAccounts, fetchYear, parseIgTime, friendlyError } from '../js/api.js';
import { buildModel, compact, cleanCaption } from '../js/stats.js';
import { buildSlides } from '../js/slides.js';
import { demoData } from '../js/demo.js';
import { sampleFiles } from './sample-export.mjs';

const YEAR = 2026;
const NOW = new Date(2026, 11, 5, 12).getTime();
const asFiles = (obj) => Object.entries(obj).map(([path, json]) => ({ path, text: async () => JSON.stringify(json) }));

test('export: reads every section in the shapes Instagram uses', async () => {
  const e = await parseExport(asFiles(sampleFiles(YEAR)));
  assert.equal(e.found, true);
  assert.equal(e.username, 'sample.handle');
  assert.equal(e.name, 'Zoë Sample');
  assert.equal(e.posts.length, 4);
  assert.deepEqual(e.posts.map((p) => p.kind), ['photo', 'carousel', 'video', 'photo']);
  assert.equal(e.reels.length, 2);
  assert.equal(e.stories.length, 3);
  assert.equal(e.likesGiven.length, 4);
  assert.equal(e.commentsGiven.length, 3);
  assert.equal(e.saved.length, 1);
  assert.equal(e.storyLikes.length, 1);
  assert.equal(e.followersGained.length, 3);
  assert.equal(e.followingAdded.length, 1);
  assert.equal(e.threads.length, 2);
  const sam = e.threads.find((t) => t.title === 'Sam');
  assert.equal(sam.messages.length, 4, 'message_1 and message_2 are one conversation');
  assert.equal(sam.messages.filter((m) => m.fromMe).length, 2);
  assert.equal(e.threads.find((t) => t.title === 'Crew').group, true);
});

test('export: rejects other files and spots HTML-format exports', async () => {
  const none = await parseExport(asFiles({ 'photos/a.json': {} }));
  assert.equal(none.found, false);
  const html = await parseExport([{ path: 'your_instagram_activity/likes/liked_posts.html', text: async () => '<html>' }]);
  assert.equal(html.found, false);
  assert.equal(html.htmlOnly, true);
  assert.equal(mergeExports([html, await parseExport(asFiles(sampleFiles(YEAR)))]).htmlOnly, false);
});

test('export: survives broken JSON', async () => {
  const files = asFiles(sampleFiles(YEAR));
  files.push({ path: 'your_instagram_activity/likes/liked_comments.json', text: async () => '{not json' });
  const e = await parseExport(files);
  assert.equal(e.likesGiven.length, 4);
});

test('mojibake is repaired, plain text left alone', () => {
  assert.equal(fixMojibake(Buffer.from('café 🎉', 'utf8').toString('latin1')), 'café 🎉');
  assert.equal(fixMojibake('plain'), 'plain');
  assert.equal(fixMojibake('señor'), 'señor');
});

test('screen time: durations', () => {
  assert.deepEqual(findDurations('1h 23m').map((d) => d.minutes), [83]);
  assert.deepEqual(findDurations('47m').map((d) => d.minutes), [47]);
  assert.deepEqual(findDurations('2h').map((d) => d.minutes), [120]);
  assert.deepEqual(findDurations('1 hr 5 min').map((d) => d.minutes), [65]);
  assert.deepEqual(findDurations('9:41 and 82% from last week'), []);
  assert.equal(findDurations('3h 2m then 15m').length, 2);
});

test('screen time: reads the three screens', () => {
  const detail = '9:41\nInstagram\nWeek  Day\nDaily Average\n1h 12m\n18% from last week\nS M T W T F S\nNotifications\nDaily Average 14';
  assert.equal(readScreenText(detail).perDayMin, 72);
  assert.equal(readScreenText(detail).kind, 'daily-average');
  const overview = 'Screen Time\nDaily Average\n5h 3m\nMOST USED  SHOW CATEGORIES\nMessages 6h 1m\nInstagram\n3h 30m\nSafari 2h 2m';
  assert.equal(readScreenText(overview).perDayMin, 30);
  assert.equal(readScreenText(overview).kind, 'week-total');
  const insta = 'Time spent\nDaily average\n58m\nAverage time you spent per day using the Instagram app';
  assert.equal(readScreenText(insta).perDayMin, 58);
  assert.equal(readScreenText('Daily Average\nlh 23rn').perDayMin, 83, 'common OCR misreads');
  assert.equal(readScreenText('Daily Average\nTh 12m\n18% from last week').perDayMin, 72, 'a 1 read as T');
  assert.equal(readScreenText('The app\nDaily Average\n2h 5m').perDayMin, 125);
  assert.equal(readScreenText('nothing here'), null);
});

test('screen time: Mac file and year estimate', () => {
  const mac = readMacFile({ days: [{ date: '2026-11-01', seconds: 3600, device: 'iPhone/iPad' }, { date: '2026-11-01', seconds: 600, device: 'This Mac' }, { date: '2026-11-04', seconds: 3000 }] });
  assert.equal(mac.basisDays, 4);
  assert.equal(mac.perDayMin, 30);
  assert.equal(readMacFile({ days: [] }), null);
  const est = estimateYear({ perDayMin: 60, basisDays: 28, source: 'mac' }, YEAR, NOW);
  assert.equal(est.daysCounted, 339);
  assert.equal(est.hours, 339);
  assert.equal(estimateYear({ perDayMin: 60, source: 'typed' }, 2025, NOW).daysCounted, 365);
  assert.equal(estimateYear(null, YEAR, NOW), null);
  assert.equal(formatDuration(72), '1h 12m');
  assert.equal(formatDuration(45), '45m');
});

// A tiny fake of Instagram's API.
function fakeApi({ failInsightsFor = [], failAccount = false } = {}) {
  const calls = [];
  const media = [
    { id: 'm1', caption: 'Reel #tag about things', media_type: 'VIDEO', media_product_type: 'REELS', permalink: 'p1', thumbnail_url: 't1', timestamp: '2026-03-01T15:00:00+0000', like_count: 100, comments_count: 10 },
    { id: 'm2', caption: 'Carousel', media_type: 'CAROUSEL_ALBUM', media_product_type: 'FEED', permalink: 'p2', media_url: 'u2', timestamp: '2026-02-01T15:00:00+0000', like_count: 50, comments_count: 5 },
    { id: 'm3', caption: 'Last year', media_type: 'IMAGE', media_product_type: 'FEED', permalink: 'p3', media_url: 'u3', timestamp: '2025-12-30T15:00:00+0000', like_count: 1, comments_count: 0 },
  ];
  const fetchImpl = async (url) => {
    calls.push(url);
    const u = new URL(url);
    let body;
    if (u.pathname.endsWith('/me')) body = { user_id: '99', username: 'creator', name: 'Creator', followers_count: 5000, media_count: 3 };
    else if (u.pathname.endsWith('/me/accounts')) body = { data: [{ name: 'Page', instagram_business_account: { id: '77', username: 'brand', followers_count: 10 } }, { name: 'No IG' }] };
    else if (u.pathname.endsWith('/media')) body = u.searchParams.get('after') ? { data: [media[2]] } : { data: media.slice(0, 2), paging: { next: `${u.origin}${u.pathname}?after=x&access_token=t` } };
    else if (/\/m\d\/insights$/.test(u.pathname)) {
      const id = u.pathname.split('/').at(-2);
      const metrics = u.searchParams.get('metric').split(',');
      if (failInsightsFor.includes(id) && metrics.length > 1) body = { error: { message: 'Unsupported metric', code: 100 } };
      else body = { data: metrics.map((name) => ({ name, values: [{ value: name === 'views' ? 1000 : name === 'reach' ? 700 : 10 }] })) };
    } else if (u.pathname.endsWith('/insights')) {
      body = failAccount ? { error: { message: 'no data', code: 100 } } : { data: [{ name: 'views', total_value: { value: 500 } }, { name: 'reach', total_value: { value: 300 } }, { name: 'total_interactions', total_value: { value: 20 } }] };
    } else body = { error: { message: `unexpected ${u.pathname}`, code: 1 } };
    return { status: 200, json: async () => body };
  };
  return { fetchImpl, calls };
}

test('api: account lookup for both token types', async () => {
  const a = fakeApi();
  const ig = await listAccounts('IGAAtoken', a.fetchImpl);
  assert.equal(ig[0].username, 'creator');
  assert.ok(a.calls[0].startsWith('https://graph.instagram.com/'));
  const b = fakeApi();
  const fb = await listAccounts('EAAGtoken', b.fetchImpl);
  assert.deepEqual(fb.map((x) => x.username), ['brand']);
  assert.ok(b.calls[0].startsWith('https://graph.facebook.com/'));
});

test('api: fetches a year, pages, stops at last year, sums account windows', async () => {
  const a = fakeApi();
  const out = await fetchYear({ token: 'IGAAtoken', account: { id: '99', username: 'creator' }, year: YEAR, now: NOW, fetchImpl: a.fetchImpl });
  assert.equal(out.media.length, 2, 'the 2025 post is left out');
  assert.equal(out.media[0].views, 1000);
  assert.equal(out.media[0].image, 't1', 'reels use the thumbnail');
  assert.equal(out.media[1].image, 'u2');
  assert.equal(out.accountTotals.windows, 12);
  assert.equal(out.accountTotals.views, 6000);
  assert.equal(out.accountTotals.reachPeak, 300, 'reach is not summed across months');
  assert.deepEqual(out.warnings, []);
});

test('api: falls back to fewer metrics, tolerates missing account data', async () => {
  const a = fakeApi({ failInsightsFor: ['m2'], failAccount: true });
  const out = await fetchYear({ token: 'IGAAtoken', account: { id: '99' }, year: YEAR, now: NOW, fetchImpl: a.fetchImpl });
  assert.equal(out.media[1].reach, 700);
  assert.equal(out.media[1].views, undefined);
  assert.equal(out.accountTotals.windows, 0);
  const model = buildModel({ year: YEAR, api: out, now: NOW });
  assert.equal(model.views.total, 1000);
  assert.equal(model.views.kind, 'posts');
});

test('api: helpers', () => {
  assert.equal(parseIgTime('2026-03-01T15:00:00+0000'), Date.UTC(2026, 2, 1, 15));
  assert.match(friendlyError({ code: 190, message: 'x' }), /expired/);
});

test('stats: export only', async () => {
  const exp = await parseExport(asFiles(sampleFiles(YEAR)));
  const m = buildModel({ year: YEAR, exp, now: NOW });
  assert.equal(m.handle, 'sample.handle');
  assert.equal(m.posts.total, 5, '3 posts + 2 reels this year');
  assert.equal(m.posts.reels, 2);
  assert.equal(m.posts.carousels, 1);
  assert.equal(m.posts.stories, 2);
  assert.equal(m.posts.topMonthName, 'March');
  assert.equal(m.posts.topMonthCount, 3);
  assert.deepEqual(m.gave, { likes: 3, comments: 2, saved: 1, storyLikes: 1 });
  assert.deepEqual([m.dms.sent, m.dms.received, m.dms.chats], [3, 2, 2]);
  assert.equal(m.followersGained, 2);
  assert.equal(m.views, undefined);
  assert.equal(m.time, undefined);
  const keys = buildSlidesKeys(m);
  assert.ok(keys.includes('posts') && keys.includes('gave') && keys.includes('dms') && keys.includes('followers'));
  assert.ok(!keys.includes('views') && !keys.includes('time'));
});

test('stats: time only still makes a recap', () => {
  const m = buildModel({ year: YEAR, time: { perDayMin: 45, basisDays: 7, source: 'typed' }, now: NOW });
  assert.equal(Math.round(m.time.hours), 254);
  assert.deepEqual(buildSlidesKeys(m), ['cover', 'time', 'persona']);
});

test('stats: demo data fills every slide', () => {
  const m = buildModel({ year: YEAR, ...demoData(YEAR, NOW), now: NOW });
  const keys = buildSlidesKeys(m);
  for (const k of ['cover', 'posts', 'month', 'views', 'reach', 'top', 'top5', 'engagement', 'watch', 'rhythm', 'gave', 'dms', 'followers', 'time', 'persona', 'summary']) assert.ok(keys.includes(k), k);
});

test('formatting', () => {
  assert.equal(compact(999), '999');
  assert.equal(compact(9999), '9,999');
  assert.equal(compact(48300), '48.3K');
  assert.equal(compact(120000), '120K');
  assert.equal(compact(1234567), '1.2M');
  assert.equal(compact(2000000), '2M');
  assert.equal(cleanCaption('Hello   world #tag #other'), 'Hello world');
  assert.ok(cleanCaption('word '.repeat(40), 30).endsWith('…'));
});

function buildSlidesKeys(m) {
  return buildSlides(m).map((s) => s.key);
}
