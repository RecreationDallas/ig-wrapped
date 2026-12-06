// Turns the three inputs (export, API, time spent) into the numbers the slides show.
import { estimateYear } from './screentime.js';

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

export function compact(n) {
  if (n === undefined || n === null || Number.isNaN(n)) return '0';
  const abs = Math.abs(n);
  const trim = (v, unit) => {
    const digits = v >= 100 ? 0 : 1;
    return `${Number(v.toFixed(digits))}${unit}`;
  };
  if (abs >= 1e9) return trim(n / 1e9, 'B');
  if (abs >= 1e6) return trim(n / 1e6, 'M');
  if (abs >= 1e4) return trim(n / 1e3, 'K');
  return Math.round(n).toLocaleString('en-US');
}

export function hourLabel(h) {
  const suffix = h < 12 ? 'AM' : 'PM';
  return `${h % 12 === 0 ? 12 : h % 12} ${suffix}`;
}

function maxIndex(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i += 1) if (arr[i] > arr[best]) best = i;
  return best;
}

function sum(list, key) {
  return list.reduce((a, x) => a + (Number(x[key]) || 0), 0);
}

export function cleanCaption(s, max = 60) {
  const one = String(s || '').replace(/\s+/g, ' ').replace(/#\S+/g, '').trim();
  if (!one) return '';
  if (one.length <= max) return one;
  const cut = one.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[.,;:!\-\s]+$/, '')}…`;
}

function persona(m) {
  const p = m.posts;
  const candidates = [];
  if (p && p.total >= 12 && p.reels / p.total >= 0.6) candidates.push([p.reels / p.total + 1, ['The Reel', 'Machine.'], `${Math.round((p.reels / p.total) * 100)}% of what I posted was a reel.`]);
  if (p && p.total >= 150) candidates.push([1.5, ['The Daily', 'Poster.'], `${compact(p.total)} posts. That is one every ${Math.max(1, Math.round(m.daysCounted / p.total))} days or so.`]);
  if (m.dms && m.dms.sent >= 2000) candidates.push([1.4, ['The Group', 'Chat.'], `${compact(m.dms.sent)} DMs sent. The feed was the side quest.`]);
  if (m.gave && p && m.gave.likes >= 1000 && m.gave.likes > (p.total || 1) * 40) candidates.push([1.3, ['The Hype', 'Friend.'], `${compact(m.gave.likes)} likes handed out. Everybody needs one of me.`]);
  if (m.time && m.time.perDayMin >= 60 && (!p || p.total < 24)) candidates.push([1.2, ['The Quiet', 'Scroller.'], 'Always watching. Rarely posting.']);
  if (m.views && p && p.total && m.views.total / p.total >= 20000) candidates.push([1.6, ['The', 'Broadcaster.'], `${compact(Math.round(m.views.total / p.total))} views for every post I made.`]);
  if (p && p.total >= 24) candidates.push([0.5, ['The Steady', 'Hand.'], 'Showed up all year, no drama.']);
  candidates.push([0.1, ['The', 'Regular.'], 'Here for the people, not the algorithm.']);
  candidates.sort((a, b) => b[0] - a[0]);
  return { lines: candidates[0][1], line: candidates[0][2] };
}

/**
 * @param {{year: number, exp?: object, api?: object, time?: object, handle?: string, now?: number}} input
 */
export function buildModel({ year, exp, api, time, handle, now = Date.now() }) {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  const inYear = (ts) => ts >= start && ts < end;
  const hasExp = !!exp?.found;
  const hasApi = !!api?.media;
  const daysCounted = Math.max(1, Math.round((Math.min(end, now) - start) / 86400000));

  const m = {
    year,
    daysCounted,
    handle: (handle || api?.account?.username || exp?.username || '').replace(/^@/, ''),
    name: api?.account?.name || exp?.name || '',
    followers: api?.account?.followers,
    sources: { export: hasExp, api: hasApi, time: false },
    warnings: [...(api?.warnings || [])],
  };

  // ---- What I posted -------------------------------------------------------------------
  let published = []; // { ts, kind }
  let stories = 0;
  if (hasApi) {
    published = api.media.filter((x) => inYear(x.ts)).map((x) => ({
      ts: x.ts,
      kind: x.product === 'REELS' ? 'reel' : x.type === 'CAROUSEL_ALBUM' ? 'carousel' : x.type === 'VIDEO' ? 'video' : 'photo',
    }));
  } else if (hasExp) {
    published = [
      ...exp.posts.filter((x) => inYear(x.ts)).map((x) => ({ ts: x.ts, kind: x.kind })),
      ...exp.reels.filter((x) => inYear(x.ts)).map((x) => ({ ts: x.ts, kind: 'reel' })),
    ];
  }
  if (hasExp) stories = exp.stories.filter((x) => inYear(x.ts)).length;

  if (published.length || stories) {
    const byMonth = new Array(12).fill(0);
    const byHour = new Array(24).fill(0);
    const byDow = new Array(7).fill(0);
    for (const p of published) {
      const d = new Date(p.ts);
      byMonth[d.getMonth()] += 1;
      byHour[d.getHours()] += 1;
      byDow[d.getDay()] += 1;
    }
    const count = (k) => published.filter((p) => p.kind === k).length;
    const topMonth = maxIndex(byMonth);
    m.posts = {
      total: published.length,
      reels: count('reel'),
      carousels: count('carousel'),
      photos: count('photo'),
      videos: count('video'),
      stories,
      byMonth,
      byHour,
      topMonth,
      topMonthName: MONTHS_LONG[topMonth],
      topMonthCount: byMonth[topMonth],
      topMonthShare: published.length ? byMonth[topMonth] / published.length : 0,
      topHour: maxIndex(byHour),
      topDay: DAYS[maxIndex(byDow)],
      source: hasApi ? 'api' : 'export',
    };
  }

  // ---- Views, reach and engagement (API only) ------------------------------------------
  if (hasApi) {
    const media = api.media.filter((x) => inYear(x.ts));
    const postViews = sum(media, 'views');
    const accountViews = api.accountTotals?.views || 0;
    if (accountViews > 0 || postViews > 0) {
      m.views = accountViews >= postViews && accountViews > 0 ? { total: accountViews, kind: 'account' } : { total: postViews, kind: 'posts' };
    }
    const bestReach = media.reduce((a, x) => Math.max(a, x.reach || 0), 0);
    if (api.accountTotals?.reachPeak > 0) m.reach = { total: api.accountTotals.reachPeak, kind: 'month' };
    else if (bestReach > 0) m.reach = { total: bestReach, kind: 'post' };

    const likes = sum(media, 'likes');
    const comments = sum(media, 'comments');
    const saves = sum(media, 'saved');
    const shares = sum(media, 'shares');
    if (likes + comments + saves + shares > 0) m.engagement = { likes, comments, saves, shares, total: likes + comments + saves + shares };

    const watchMs = sum(media, 'watchMs');
    if (watchMs > 0) m.watchHours = watchMs / 3600000;

    const score = (x) => x.views ?? x.reach ?? x.likes ?? 0;
    const metric = media.some((x) => x.views > 0) ? 'views' : media.some((x) => x.reach > 0) ? 'reach' : 'likes';
    const ranked = [...media].sort((a, b) => score(b) - score(a)).slice(0, 5);
    if (ranked.length && score(ranked[0]) > 0) {
      m.topPosts = ranked.map((x) => ({
        caption: cleanCaption(x.caption, 46) || (x.product === 'REELS' ? 'Untitled reel' : 'Untitled post'),
        longCaption: cleanCaption(x.caption, 110),
        value: x[metric] ?? 0,
        metric,
        likes: x.likes,
        image: x.image,
        permalink: x.permalink,
        kind: x.product === 'REELS' ? 'Reel' : x.type === 'CAROUSEL_ALBUM' ? 'Carousel' : 'Post',
        date: `${MONTHS[new Date(x.ts).getMonth()]} ${new Date(x.ts).getDate()}`,
      }));
    }
  }

  // ---- What I gave, DMs, followers (export only) ---------------------------------------
  if (hasExp) {
    const n = (list) => list.filter(inYear).length;
    const gave = { likes: n(exp.likesGiven), comments: n(exp.commentsGiven), saved: n(exp.saved), storyLikes: n(exp.storyLikes) };
    if (gave.likes + gave.comments + gave.saved + gave.storyLikes > 0) m.gave = gave;

    let sent = 0;
    let received = 0;
    const chats = [];
    for (const t of exp.threads) {
      let mine = 0;
      let total = 0;
      for (const msg of t.messages) {
        if (!inYear(msg.ts)) continue;
        total += 1;
        if (msg.fromMe) mine += 1;
      }
      if (!total) continue;
      sent += mine;
      received += total - mine;
      chats.push({ name: t.title, total, group: t.group });
    }
    if (sent + received > 0) {
      chats.sort((a, b) => b.total - a.total);
      m.dms = { sent, received, chats: chats.length, top: chats.slice(0, 5) };
    }

    const gained = n(exp.followersGained);
    if (gained > 0) m.followersGained = gained;
    const added = n(exp.followingAdded);
    if (added > 0) m.followingAdded = added;
  }

  // ---- Time spent ----------------------------------------------------------------------
  const est = estimateYear(time, year, now);
  if (est) {
    m.time = est;
    m.sources.time = true;
  }

  m.persona = persona(m);
  return m;
}
