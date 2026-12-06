// Parses an Instagram "Download your information" export (JSON format).
// Pure functions: takes a list of { path, text() } files, returns raw events.
// Folder names have changed over the years, so files are matched by name, not full path.

const MATCH = {
  posts: /(^|\/)posts_\d+\.json$/,
  reels: /(^|\/)media\/reels\.json$|(^|\/)reels\.json$/,
  stories: /(^|\/)stories\.json$/,
  likes: /(^|\/)liked_posts\.json$/,
  likedComments: /(^|\/)liked_comments\.json$/,
  comments: /(^|\/)(post_comments(_\d+)?|reels_comments)\.json$/,
  saved: /(^|\/)saved_posts\.json$/,
  storyLikes: /(^|\/)story_likes\.json$/,
  followers: /(^|\/)followers(_\d+)?\.json$/,
  following: /(^|\/)following\.json$/,
  searches: /(^|\/)(account_searches|word_or_phrase_searches|tag_searches|keyword_searches|profile_searches)\.json$/,
  profile: /(^|\/)personal_information\.json$/,
  threads: /messages\/(inbox|e2ee_cutover)\/[^/]+\/message_\d+\.json$/,
};

const SIGNATURE = /(your_instagram_activity|followers_and_following|messages\/inbox\/|liked_posts\.json|personal_information\.json)/;

/** Instagram writes UTF-8 bytes as Latin-1 escapes ("Ã©" for "é"). Undo that. */
export function fixMojibake(s) {
  if (typeof s !== 'string' || !/[À-ÿ]/.test(s)) return s;
  try {
    const bytes = Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
    if ([...s].some((c) => c.charCodeAt(0) > 0xff)) return s;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return s;
  }
}

/** Seconds or milliseconds since 1970 -> milliseconds. */
export function toMs(t) {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return n < 1e11 ? n * 1000 : n;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Meta wraps lists in an object with one array property ({ likes_media_likes: [...] }). */
function entries(json) {
  if (Array.isArray(json)) return json;
  if (json && typeof json === 'object') {
    for (const v of Object.values(json)) if (Array.isArray(v)) return v;
  }
  return [];
}

/** Finds the timestamp of one export entry, whichever shape Meta used that year. */
export function entryTs(e, depth = 0) {
  if (!e || typeof e !== 'object') return undefined;
  const direct = e.creation_timestamp ?? e.timestamp ?? e.timestamp_ms;
  if (direct) return toMs(direct);
  const sld = e.string_list_data?.[0];
  if (sld?.timestamp) return toMs(sld.timestamp);
  if (e.string_map_data) {
    for (const v of Object.values(e.string_map_data)) if (v?.timestamp) return toMs(v.timestamp);
  }
  if (Array.isArray(e.media) && e.media[0]?.creation_timestamp) return toMs(e.media[0].creation_timestamp);
  if (depth < 3) {
    for (const v of Object.values(e)) {
      if (v && typeof v === 'object') {
        const t = entryTs(Array.isArray(v) ? v[0] : v, depth + 1);
        if (t) return t;
      }
    }
  }
  return undefined;
}

function entryValue(e, prefer = []) {
  const smd = e?.string_map_data;
  if (smd) {
    for (const k of prefer) if (smd[k]?.value) return fixMojibake(smd[k].value);
  }
  const sld = e?.string_list_data?.[0];
  if (sld?.value) return fixMojibake(sld.value);
  if (e?.title) return fixMojibake(e.title);
  if (smd) {
    for (const v of Object.values(smd)) if (typeof v?.value === 'string' && v.value) return fixMojibake(v.value);
  }
  return undefined;
}

function postKind(e) {
  const media = Array.isArray(e.media) ? e.media : [];
  if (media.length > 1) return 'carousel';
  const uri = media[0]?.uri || '';
  return /\.(mp4|mov|m4v)(\?|$)/i.test(uri) ? 'video' : 'photo';
}

export function emptyExport() {
  return {
    found: false,
    htmlOnly: false,
    files: 0,
    username: undefined,
    name: undefined,
    posts: [], // { ts, kind, caption }
    reels: [], // { ts, caption }
    stories: [], // { ts }
    likesGiven: [], // ts
    commentsGiven: [], // ts
    saved: [], // ts
    storyLikes: [], // ts
    followersGained: [], // ts
    followingAdded: [], // ts
    searches: [], // { ts, text }
    threads: [], // { title, group, messages: [{ ts, fromMe }] }
  };
}

/**
 * @param {{path: string, text: () => Promise<string>}[]} files
 * @param {(done: number, total: number) => void} [onProgress]
 */
export async function parseExport(files, onProgress) {
  const out = emptyExport();
  const norm = files.map((f) => ({ ...f, lpath: f.path.replace(/\\/g, '/').toLowerCase() }));
  const json = norm.filter((f) => f.lpath.endsWith('.json'));
  out.found = json.some((f) => SIGNATURE.test(f.lpath));
  if (!out.found) {
    out.htmlOnly = norm.some((f) => f.lpath.endsWith('.html') && SIGNATURE.test(f.lpath.replace(/\.html$/, '.json')));
    return out;
  }

  const wanted = json.filter((f) => Object.values(MATCH).some((re) => re.test(f.lpath)));
  let done = 0;
  const read = async (f) => {
    const j = safeJson(await f.text());
    done += 1;
    out.files += 1;
    onProgress?.(done, wanted.length);
    return j;
  };
  const each = async (re, fn) => {
    for (const f of wanted) {
      if (!re.test(f.lpath)) continue;
      const j = await read(f);
      if (j !== undefined) fn(j, f);
    }
  };
  const stamps = (target) => (j) => {
    for (const e of entries(j)) {
      const ts = entryTs(e);
      if (ts) target.push(ts);
    }
  };

  await each(MATCH.profile, (j) => {
    const smd = j?.profile_user?.[0]?.string_map_data;
    if (!smd) return;
    out.username = fixMojibake(smd.Username?.value) || out.username;
    out.name = fixMojibake(smd.Name?.value) || out.name;
  });

  await each(MATCH.posts, (j) => {
    for (const e of entries(j)) {
      const ts = entryTs(e);
      if (ts) out.posts.push({ ts, kind: postKind(e), caption: fixMojibake(e.title || e.media?.[0]?.title || '') });
    }
  });
  await each(MATCH.reels, (j) => {
    for (const e of entries(j)) {
      const ts = entryTs(e);
      if (ts) out.reels.push({ ts, caption: fixMojibake(e.title || e.media?.[0]?.title || '') });
    }
  });
  await each(MATCH.stories, (j) => {
    for (const e of entries(j)) {
      const ts = entryTs(e);
      if (ts) out.stories.push({ ts });
    }
  });

  await each(MATCH.likes, stamps(out.likesGiven));
  await each(MATCH.likedComments, stamps(out.likesGiven));
  await each(MATCH.comments, stamps(out.commentsGiven));
  await each(MATCH.saved, stamps(out.saved));
  await each(MATCH.storyLikes, stamps(out.storyLikes));
  await each(MATCH.followers, stamps(out.followersGained));
  await each(MATCH.following, stamps(out.followingAdded));

  await each(MATCH.searches, (j) => {
    for (const e of entries(j)) {
      const ts = entryTs(e);
      const text = entryValue(e, ['Search']);
      if (ts && text) out.searches.push({ ts, text });
    }
  });

  // Direct messages. One conversation can be split across message_1.json, message_2.json...
  const byDir = new Map();
  await each(MATCH.threads, (j, f) => {
    const dir = f.lpath.replace(/\/message_\d+\.json$/, '');
    const t = byDir.get(dir) || { title: '', participants: [], raw: [] };
    t.title = t.title || j.title || '';
    if (Array.isArray(j.participants)) t.participants = j.participants.map((p) => p.name);
    if (Array.isArray(j.messages)) t.raw.push(...j.messages);
    byDir.set(dir, t);
  });
  // "Me" is the profile name when it appears in the chats; otherwise whoever is in the most chats.
  const seen = new Map();
  for (const t of byDir.values()) for (const p of t.participants) seen.set(fixMojibake(p), (seen.get(fixMojibake(p)) || 0) + 1);
  let me = out.name && seen.has(out.name) ? out.name : undefined;
  if (!me) {
    const ranked = [...seen.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked[0] && (ranked.length === 1 || ranked[0][1] > ranked[1][1])) me = ranked[0][0];
  }
  for (const t of byDir.values()) {
    const people = t.participants.map(fixMojibake);
    const title = fixMojibake(t.title) || people.find((p) => p !== me) || 'Instagram user';
    const messages = [];
    for (const m of t.raw) {
      const ts = toMs(m.timestamp_ms ?? m.timestamp);
      if (ts) messages.push({ ts, fromMe: !!me && fixMojibake(m.sender_name || '') === me });
    }
    if (messages.length) out.threads.push({ title, group: people.length > 2, messages });
  }
  if (!out.name && me) out.name = me;

  return out;
}

/** Merges several parsed exports (Instagram splits large exports into multiple ZIPs). */
export function mergeExports(list) {
  const out = emptyExport();
  for (const e of list) {
    out.found = out.found || e.found;
    out.htmlOnly = out.htmlOnly || e.htmlOnly;
    out.files += e.files;
    out.username = out.username || e.username;
    out.name = out.name || e.name;
    for (const k of ['posts', 'reels', 'stories', 'likesGiven', 'commentsGiven', 'saved', 'storyLikes', 'followersGained', 'followingAdded', 'searches', 'threads']) {
      out[k].push(...e[k]);
    }
  }
  if (out.found) out.htmlOnly = false;
  return out;
}
