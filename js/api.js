// Reads posts, views and reach from Instagram's official API.
// Works with either kind of token:
//   - Instagram Login token  (starts "IG...") -> graph.instagram.com
//   - Facebook Login token   (starts "EA...") -> graph.facebook.com
// Only Business and Creator accounts have API access. Nothing is written to the account.

export const API_VERSION = 'v23.0';

const REEL_METRICS = ['views', 'reach', 'saved', 'shares', 'total_interactions', 'ig_reels_video_view_total_time'];
const POST_METRICS = ['views', 'reach', 'saved', 'shares', 'total_interactions'];
const FALLBACK_METRICS = [['views', 'reach', 'saved', 'shares'], ['views', 'reach'], ['reach']];
const ACCOUNT_METRICS = ['views', 'reach', 'accounts_engaged', 'total_interactions'];

export class ApiError extends Error {
  constructor(message, code, type) {
    super(message);
    this.code = code;
    this.type = type;
  }
}

/** Instagram sends "2026-03-01T12:00:00+0000", which Safari cannot parse without the colon. */
export function parseIgTime(s) {
  if (!s) return undefined;
  const t = Date.parse(String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(t) ? t : undefined;
}

export function friendlyError(err) {
  const m = err?.message || String(err);
  if (err?.code === 190) return 'That token is expired or invalid. Generate a new one and paste it again.';
  if (err?.code === 10 || err?.code === 200 || /permission/i.test(m)) {
    return 'The token is missing a permission. It needs the "basic" and "manage insights" Instagram permissions.';
  }
  if (err?.code === 4 || err?.code === 17 || err?.code === 32 || err?.code === 613) {
    return 'Instagram is rate limiting this app. Wait an hour and try again.';
  }
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Could not reach Instagram. Check your connection and try again.';
  return m;
}

function hostFor(token) {
  return /^IG/i.test(token.trim()) ? 'https://graph.instagram.com' : 'https://graph.facebook.com';
}

async function call(url, fetchImpl) {
  const res = await fetchImpl(url);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new ApiError(`Instagram returned an unreadable response (${res.status}).`);
  }
  if (body?.error) throw new ApiError(body.error.message || 'Instagram API error', body.error.code, body.error.type);
  return body;
}

function q(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
}

/** Lists the Instagram professional accounts a token can read. */
export async function listAccounts(token, fetchImpl = fetch) {
  token = token.trim();
  const host = hostFor(token);
  if (host.includes('instagram')) {
    const me = await call(
      `${host}/${API_VERSION}/me?${q({ fields: 'user_id,username,name,account_type,profile_picture_url,followers_count,follows_count,media_count', access_token: token })}`,
      fetchImpl,
    );
    return [{ id: me.user_id || me.id, username: me.username, name: me.name, picture: me.profile_picture_url, followers: me.followers_count, following: me.follows_count, mediaCount: me.media_count, accountType: me.account_type }];
  }
  const out = [];
  let url = `${host}/${API_VERSION}/me/accounts?${q({ fields: 'name,instagram_business_account{id,username,name,profile_picture_url,followers_count,follows_count,media_count}', limit: 100, access_token: token })}`;
  while (url) {
    const page = await call(url, fetchImpl);
    for (const p of page.data || []) {
      const ig = p.instagram_business_account;
      if (ig) out.push({ id: ig.id, username: ig.username, name: ig.name, picture: ig.profile_picture_url, followers: ig.followers_count, following: ig.follows_count, mediaCount: ig.media_count, accountType: 'BUSINESS' });
    }
    url = page.paging?.next;
  }
  return out;
}

function readInsights(body) {
  const out = {};
  for (const m of body?.data || []) {
    const v = m.total_value?.value ?? m.values?.[0]?.value;
    if (typeof v === 'number') out[m.name] = v;
  }
  return out;
}

async function mediaInsights(host, token, item, fetchImpl) {
  const first = item.product === 'REELS' ? REEL_METRICS : POST_METRICS;
  let lastErr;
  for (const metrics of [first, ...FALLBACK_METRICS]) {
    try {
      const body = await call(`${host}/${API_VERSION}/${item.id}/insights?${q({ metric: metrics.join(','), access_token: token })}`, fetchImpl);
      return readInsights(body);
    } catch (err) {
      lastErr = err;
      // Rate limits and bad tokens will not get better by asking for fewer metrics.
      if ([4, 17, 32, 190, 613].includes(err.code)) throw err;
    }
  }
  return { error: lastErr?.message };
}

async function pool(items, size, worker) {
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
}

/**
 * Fetches everything the recap needs for one calendar year.
 * @returns {Promise<{account, media: object[], accountTotals, warnings: string[]}>}
 */
export async function fetchYear({ token, account, year, now = Date.now(), onProgress = () => {}, fetchImpl = fetch }) {
  token = token.trim();
  const host = hostFor(token);
  const start = new Date(year, 0, 1).getTime();
  const end = Math.min(new Date(year + 1, 0, 1).getTime(), now);
  const warnings = [];

  // 1. Posts and reels published in the year.
  onProgress({ step: 'posts', done: 0 });
  const media = [];
  let url = `${host}/${API_VERSION}/${account.id}/media?${q({
    fields: 'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count',
    limit: 50,
    since: Math.floor(start / 1000),
    until: Math.floor(end / 1000),
    access_token: token,
  })}`;
  let pages = 0;
  while (url && pages < 200) {
    const page = await call(url, fetchImpl);
    pages += 1;
    let olderThanYear = false;
    for (const m of page.data || []) {
      const ts = parseIgTime(m.timestamp);
      if (!ts) continue;
      if (ts < start) {
        olderThanYear = true;
        continue;
      }
      if (ts >= end) continue;
      media.push({
        id: m.id,
        ts,
        type: m.media_type,
        product: m.media_product_type,
        caption: m.caption || '',
        permalink: m.permalink,
        image: m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url,
        likes: m.like_count ?? 0,
        comments: m.comments_count ?? 0,
      });
    }
    onProgress({ step: 'posts', done: media.length });
    url = olderThanYear ? undefined : page.paging?.next;
  }

  // 2. Views, reach, saves and shares for each one.
  let done = 0;
  let failed = 0;
  await pool(media, 4, async (item) => {
    const ins = await mediaInsights(host, token, item, fetchImpl);
    if (ins.error) failed += 1;
    item.views = ins.views;
    item.reach = ins.reach;
    item.saved = ins.saved;
    item.shares = ins.shares;
    item.interactions = ins.total_interactions;
    item.watchMs = ins.ig_reels_video_view_total_time;
    done += 1;
    onProgress({ step: 'insights', done, total: media.length });
  });
  if (failed) warnings.push(`${failed} of ${media.length} posts had no insights (usually posts made before the account became a professional account).`);

  // 3. Account totals, in windows of 30 days or less (the API limit).
  const accountTotals = { views: 0, interactions: 0, engagedPeak: 0, reachPeak: 0, windows: 0, windowsFailed: 0 };
  const DAY = 86400000;
  const windows = [];
  for (let s = start; s < end; s += 30 * DAY) windows.push([s, Math.min(s + 30 * DAY, end)]);
  let w = 0;
  for (const [s, e] of windows) {
    try {
      const body = await call(
        `${host}/${API_VERSION}/${account.id}/insights?${q({ metric: ACCOUNT_METRICS.join(','), period: 'day', metric_type: 'total_value', since: Math.floor(s / 1000), until: Math.floor(e / 1000), access_token: token })}`,
        fetchImpl,
      );
      const v = readInsights(body);
      accountTotals.views += v.views || 0;
      accountTotals.interactions += v.total_interactions || 0;
      accountTotals.reachPeak = Math.max(accountTotals.reachPeak, v.reach || 0);
      accountTotals.engagedPeak = Math.max(accountTotals.engagedPeak, v.accounts_engaged || 0);
      accountTotals.windows += 1;
    } catch (err) {
      if ([4, 17, 32, 190, 613].includes(err.code)) throw err;
      accountTotals.windowsFailed += 1;
    }
    w += 1;
    onProgress({ step: 'account', done: w, total: windows.length });
  }
  if (accountTotals.windowsFailed && accountTotals.windows) {
    warnings.push(`Account-level views cover ${accountTotals.windows} of ${windows.length} months. Instagram did not return the rest.`);
  }

  return { account, media, accountTotals, warnings };
}
