// Made-up numbers so anyone can see the recap before connecting anything.
import { emptyExport } from './export.js';

function rng(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CAPTIONS = [
  'Three things I wish I knew in year one',
  'The morning routine nobody asked for',
  'We tried the viral thing so you do not have to',
  'A small win worth writing down',
  'Behind the scenes of launch week',
  'What the numbers actually said',
  'Unpopular opinion, popular results',
  'A day in the life, honestly',
  'The before and after',
  'Ask me anything, part two',
];

export function demoData(year, now = Date.now()) {
  const r = rng(21);
  const start = new Date(year, 0, 1).getTime();
  const end = Math.min(new Date(year + 1, 0, 1).getTime(), now);
  const weights = [5, 6, 8, 7, 9, 10, 8, 11, 12, 14, 22, 9];
  const at = (hourBias) => {
    for (;;) {
      const month = Math.floor(r() * 12);
      if (r() * 22 > weights[month]) continue;
      const d = new Date(year, month, 1 + Math.floor(r() * 28), hourBias ? 7 + Math.floor(((r() + r() + r()) / 3) * 15) : Math.floor(r() * 24), Math.floor(r() * 60));
      if (d.getTime() >= start && d.getTime() < end) return d.getTime();
    }
  };

  const media = [];
  let hits = 0;
  for (let i = 0; i < 148; i += 1) {
    const reel = r() < 0.62;
    const hit = r() < 0.06 ? 14 + r() * 30 : 1;
    const views = Math.round((reel ? 5200 : 1900) * (0.3 + r() * 1.6) * hit);
    const likes = Math.round(views * (0.03 + r() * 0.05));
    media.push({
      id: String(i),
      ts: at(true),
      type: reel ? 'VIDEO' : r() < 0.6 ? 'CAROUSEL_ALBUM' : 'IMAGE',
      product: reel ? 'REELS' : 'FEED',
      caption: hit > 1 ? CAPTIONS[hits++ % CAPTIONS.length] : `Post number ${i + 1}`,
      likes,
      comments: Math.round(likes * 0.06),
      views,
      reach: Math.round(views * 0.71),
      saved: Math.round(likes * 0.11),
      shares: Math.round(likes * 0.08),
      watchMs: reel ? views * 6400 : 0,
    });
  }
  const api = {
    account: { username: 'yourhandle', name: 'Your Name', followers: 18420 },
    media,
    accountTotals: { views: Math.round(media.reduce((a, x) => a + x.views, 0) * 1.34), reachPeak: 86300, windows: 12, windowsFailed: 0 },
    warnings: [],
  };

  const exp = emptyExport();
  exp.found = true;
  exp.username = 'yourhandle';
  const many = (n, target) => {
    for (let i = 0; i < n; i += 1) target.push(at(false));
  };
  many(4312, exp.likesGiven);
  many(389, exp.commentsGiven);
  many(506, exp.saved);
  many(1240, exp.storyLikes);
  many(3180, exp.followersGained);
  many(214, exp.followingAdded);
  for (let i = 0; i < 212; i += 1) exp.stories.push({ ts: at(true) });
  ['Sam', 'The group chat', 'Jordan', 'Alex', 'Taylor', 'Casey', 'Morgan'].forEach((title, k) => {
    const messages = [];
    const n = Math.round(2400 / (k + 1.4));
    for (let i = 0; i < n; i += 1) messages.push({ ts: at(false), fromMe: r() < 0.46 });
    exp.threads.push({ title, group: k === 1, messages });
  });

  return { api, exp, time: { perDayMin: 52, basisDays: 28, source: 'screenshot' } };
}
