// Draws the recap slides on a canvas, so they export as identical PNGs on every device.
import { compact, hourLabel, MONTHS } from './stats.js';
import { formatDuration } from './screentime.js';

export const FORMATS = {
  story: { w: 1080, h: 1920, top: 250, bottom: 250, label: 'Story 9:16' },
  post: { w: 1080, h: 1350, top: 56, bottom: 52, label: 'Post 4:5' },
};
const PAD = 96;
const SANS = '"Wrapped Sans", Montserrat, system-ui, sans-serif';
const MONO = '"Wrapped Mono", ui-monospace, Menlo, monospace';

const PAL = {
  char: { bg: '#1B1B1B', ink: '#F4F2EC', hl: '#E2FF03' },
  yel: { bg: '#E2FF03', ink: '#141414', hl: '#141414' },
  pink: { bg: '#FF4D9D', ink: '#1A0610', hl: '#FFF36B' },
  blue: { bg: '#2B44E0', ink: '#F3F4FF', hl: '#E2FF03' },
  mint: { bg: '#38F2A4', ink: '#06261A', hl: '#06261A' },
  tang: { bg: '#FF6B2C', ink: '#1F0A00', hl: '#FFF4E0' },
  lil: { bg: '#B9A2FF', ink: '#160B33', hl: '#160B33' },
  cream: { bg: '#F4EFE3', ink: '#161616', hl: '#FF4D9D' },
};

const HAS_SPACING = typeof CanvasRenderingContext2D !== 'undefined' && 'letterSpacing' in CanvasRenderingContext2D.prototype;

// ---- Text ----------------------------------------------------------------------------------

function setFont(ctx, o) {
  ctx.font = `${o.weight || 600} ${o.size}px ${o.mono ? MONO : SANS}`;
  if (HAS_SPACING) ctx.letterSpacing = `${(o.track || 0) * o.size}px`;
}

function widthOf(ctx, str, o) {
  setFont(ctx, o);
  const w = ctx.measureText(str).width;
  if (HAS_SPACING) return w - (o.track || 0) * o.size; // no trailing gap after the last letter
  return w + (o.track || 0) * o.size * Math.max(0, [...str].length - 1);
}

function fillStr(ctx, str, x, y, o) {
  setFont(ctx, o);
  if (HAS_SPACING || !o.track) {
    ctx.fillText(str, x, y);
    return;
  }
  let cx = x;
  for (const ch of str) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + o.track * o.size;
  }
}

/** "plain *highlighted* plain" -> words tagged with whether they are highlighted.
 *  A word that touches the one before it across a "*" (like the comma in "*reels*,") is glued on. */
function tokens(str) {
  const out = [];
  let hl = false;
  let prevEndsWithSpace = true;
  for (const part of String(str).split('*')) {
    part.split(/\s+/).filter(Boolean).forEach((word, k) => {
      out.push({ word, hl, glue: k === 0 && out.length > 0 && !prevEndsWithSpace && !/^\s/.test(part) });
    });
    if (part) prevEndsWithSpace = /\s$/.test(part);
    hl = !hl;
  }
  return out;
}

function wrap(ctx, str, o, maxW) {
  const lines = [];
  for (const para of String(str).split('\n')) {
    const space = widthOf(ctx, ' ', o) + (o.track || 0) * o.size;
    let line = [];
    let w = 0;
    for (const t of tokens(para)) {
      const tw = widthOf(ctx, t.word, o);
      const lead = line.length && !t.glue ? space : 0;
      if (line.length && !t.glue && w + lead + tw > maxW) {
        lines.push(line);
        line = [];
        w = 0;
      }
      w += (line.length && !t.glue ? space : 0) + tw;
      line.push({ ...t, w: tw });
    }
    lines.push(line);
  }
  return lines;
}

/**
 * A block of text. With fit: true each line shrinks until it fits the width.
 * Returns { h, draw(x, y) }.
 */
function text(ctx, str, opts, maxW, pal) {
  const o = { weight: 600, track: 0, lh: 1.2, ...opts };
  if (o.fit) {
    const lines = String(str).split('\n');
    let size = o.size;
    const widest = () => Math.max(...lines.map((l) => widthOf(ctx, l.replace(/\*/g, ''), { ...o, size })));
    while (size > 40 && widest() > maxW) size -= 4;
    o.size = size;
  }
  let lines = wrap(ctx, str, o, maxW);
  if (o.maxLines && lines.length > o.maxLines) {
    lines = lines.slice(0, o.maxLines);
    const last = lines[lines.length - 1];
    last[last.length - 1] = { ...last[last.length - 1], word: `${last[last.length - 1].word.replace(/[.,;:!]+$/, '')}…` };
    last[last.length - 1].w = widthOf(ctx, last[last.length - 1].word, o);
  }
  const lineH = o.size * o.lh;
  // Tight display type sits closer to its cap height than its line box.
  const ascent = o.size * (o.lh < 1 ? 0.74 : 0.5 * o.lh + 0.36);
  const h = lineH * (lines.length - 1) + (o.lh < 1 ? o.size * 0.78 : lineH);
  return {
    h,
    size: o.size,
    draw(x, y) {
      const space = widthOf(ctx, ' ', o) + (o.track || 0) * o.size;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      lines.forEach((line, i) => {
        let cx = x;
        line.forEach((t, k) => {
          if (k && !t.glue) cx += space;
          ctx.globalAlpha = o.alpha ?? 1;
          ctx.fillStyle = t.hl ? pal.hl : o.color || pal.ink;
          fillStr(ctx, t.word, cx, y + ascent + i * lineH, o);
          cx += t.w;
        });
      });
      ctx.globalAlpha = 1;
    },
  };
}

const gap = (h) => ({ h, draw() {} });

// ---- Blocks --------------------------------------------------------------------------------

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function bars(ctx, values, labels, top, height, maxW, pal) {
  const labelH = 44;
  const valueH = 64;
  return {
    h: height,
    draw(x, y) {
      const n = values.length;
      const g = 16;
      const bw = (maxW - g * (n - 1)) / n;
      const max = Math.max(1, ...values);
      const area = height - labelH - valueH;
      values.forEach((v, i) => {
        const bh = Math.max(8, (v / max) * area);
        const bx = x + i * (bw + g);
        const by = y + valueH + area - bh;
        ctx.fillStyle = pal.ink;
        ctx.globalAlpha = i === top ? 1 : 0.22;
        roundRect(ctx, bx, by, bw, bh, 12);
        ctx.fill();
        ctx.globalAlpha = 0.75;
        const lo = { size: 22, weight: 500, mono: true };
        fillStr(ctx, labels[i], bx + (bw - widthOf(ctx, labels[i], lo)) / 2, y + height - 8, lo);
        if (i === top) {
          ctx.globalAlpha = 1;
          const vo = { size: 40, weight: 900, track: -0.03 };
          const s = compact(v);
          const vx = Math.min(Math.max(x, bx + (bw - widthOf(ctx, s, vo)) / 2), x + maxW - widthOf(ctx, s, vo));
          fillStr(ctx, s, vx, by - 16, vo);
        }
      });
      ctx.globalAlpha = 1;
    },
  };
}

function hours(ctx, values, top, maxW, pal) {
  const height = 240;
  return {
    h: height,
    draw(x, y) {
      const g = 6;
      const bw = (maxW - g * 23) / 24;
      const max = Math.max(1, ...values);
      const area = height - 44;
      values.forEach((v, i) => {
        const bh = Math.max(6, (v / max) * area);
        ctx.fillStyle = pal.ink;
        ctx.globalAlpha = i === top ? 1 : 0.25;
        roundRect(ctx, x + i * (bw + g), y + area - bh, bw, bh, 6);
        ctx.fill();
      });
      ctx.globalAlpha = 0.7;
      const lo = { size: 20, weight: 500, mono: true };
      [['12a', 0], ['6a', 6], ['12p', 12], ['6p', 18], ['11p', 23]].forEach(([label, i]) => {
        const lx = i === 23 ? x + maxW - widthOf(ctx, label, lo) : x + i * (bw + g);
        fillStr(ctx, label, lx, y + height - 6, lo);
      });
      ctx.globalAlpha = 1;
    },
  };
}

function rank(ctx, rows, maxW, pal) {
  const rowH = 132;
  return {
    h: rowH * rows.length - 30,
    draw(x, y) {
      rows.forEach((r, i) => {
        const ry = y + i * rowH;
        ctx.fillStyle = pal.hl;
        fillStr(ctx, String(i + 1), x, ry + 62, { size: 76, weight: 900, track: -0.04 });
        const vo = { size: 30, weight: 500, mono: true };
        const vw = widthOf(ctx, r.value, vo);
        const title = text(ctx, r.title, { size: 46, weight: 800, track: -0.03, lh: 1.05, maxLines: 1 }, maxW - 96 - vw - 28, pal);
        title.draw(x + 96, ry + 6);
        ctx.globalAlpha = 0.65;
        ctx.fillStyle = pal.ink;
        fillStr(ctx, r.sub.toUpperCase(), x + 96, ry + 92, { size: 22, weight: 500, mono: true, track: 0.04 });
        ctx.globalAlpha = 0.85;
        fillStr(ctx, r.value, x + maxW - vw, ry + 50, vo);
        ctx.globalAlpha = 1;
      });
    },
  };
}

function facts(ctx, items, maxW, pal) {
  const colW = (maxW - 56) / 2;
  const rowH = 250;
  const rows = Math.ceil(items.length / 2);
  return {
    h: rows * rowH - 50,
    draw(x, y) {
      items.forEach((it, i) => {
        const cx = x + (i % 2) * (colW + 56);
        const cy = y + Math.floor(i / 2) * rowH;
        const big = text(ctx, it.value, { size: 112, weight: 900, track: -0.05, lh: 0.9, fit: true }, colW, pal);
        big.draw(cx, cy);
        text(ctx, it.label, { size: 32, weight: 600, lh: 1.2, maxLines: 2 }, colW, pal).draw(cx, cy + 108);
      });
    },
  };
}

function picture(ctx, img, size) {
  return {
    h: size,
    draw(x, y) {
      ctx.save();
      roundRect(ctx, x, y, size, size, 36);
      ctx.clip();
      const s = Math.max(size / img.width, size / img.height);
      ctx.drawImage(img, x + (size - img.width * s) / 2, y + (size - img.height * s) / 2, img.width * s, img.height * s);
      ctx.restore();
    },
  };
}

// ---- Decoration ----------------------------------------------------------------------------

const STAR = 'M100 0l13 60 47-40-27 55 61 5-58 20 46 40-60-18 7 61-29-54-29 54 7-61-60 18 46-40-58-20 61-5-27-55 47 40z';

const DECO = {
  star(ctx, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 200, size / 200);
    ctx.fillStyle = color;
    ctx.fill(new Path2D(STAR));
    ctx.restore();
  },
  rings(ctx, x, y, size, colors) {
    const c = size / 2;
    ctx.lineWidth = size * 0.07;
    ctx.strokeStyle = colors[0];
    ctx.beginPath();
    ctx.arc(x + c, y + c, size * 0.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = colors[1];
    ctx.beginPath();
    ctx.arc(x + c, y + c, size * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = colors[2];
    ctx.beginPath();
    ctx.arc(x + c, y + c, size * 0.12, 0, Math.PI * 2);
    ctx.fill();
  },
  dots(ctx, x, y, size, color) {
    ctx.fillStyle = color;
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        ctx.beginPath();
        ctx.arc(x + size * (0.2 + 0.3 * c), y + size * (0.2 + 0.3 * r), size * 0.08, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  },
  blob(ctx, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 100, size / 100);
    ctx.fillStyle = color;
    ctx.fill(new Path2D('M50 2 C80 2 98 22 98 50 C98 80 76 98 48 98 C20 98 2 76 4 48 C6 20 24 2 50 2Z'));
    ctx.restore();
  },
  wave(ctx, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 520, size / 520);
    ctx.strokeStyle = color;
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    ctx.stroke(new Path2D('M10 100 Q 75 10 140 100 T 270 100 T 400 100 T 530 100'));
    ctx.restore();
  },
  clock(ctx, x, y, size, color) {
    const c = size / 2;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineWidth = size * 0.06;
    ctx.beginPath();
    ctx.arc(x + c, y + c, size * 0.44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = size * 0.07;
    ctx.beginPath();
    ctx.moveTo(x + c, y + c);
    ctx.lineTo(x + c, y + size * 0.18);
    ctx.moveTo(x + c, y + c);
    ctx.lineTo(x + size * 0.72, y + size * 0.62);
    ctx.stroke();
  },
  tiles(ctx, x, y, size) {
    const t = size * 0.46;
    [['#E2FF03', 0, 0, false], ['#FF4D9D', 1, 0, true], ['#38F2A4', 0, 1, true], ['#B9A2FF', 1, 1, false]].forEach(([c, col, row, round]) => {
      ctx.fillStyle = c;
      roundRect(ctx, x + col * size * 0.54, y + row * size * 0.54, t, t, round ? t / 2 : t * 0.2);
      ctx.fill();
    });
  },
  target(ctx, x, y, size, color) {
    const c = size / 2;
    ctx.strokeStyle = color;
    ctx.lineWidth = size * 0.05;
    for (const r of [0.47, 0.34]) {
      ctx.beginPath();
      ctx.arc(x + c, y + c, size * r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + c, y + c, size * 0.18, 0, Math.PI * 2);
    ctx.fill();
  },
};

// ---- Slides --------------------------------------------------------------------------------

function plural(n, one, many) {
  return n === 1 ? one : many;
}

function list(parts) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * Builds the slide list for a model. Each slide is { key, run, pal, deco, blocks(ctx, w, pal, fmt) }.
 * @param {object} m model from buildModel
 * @param {{showDmNames?: boolean}} options
 */
export function buildSlides(m, options = {}) {
  const s = [];
  const handle = m.handle ? `@${m.handle}` : '';
  const big = (fmt) => (fmt.h > 1400 ? 1 : 0.86);

  s.push({
    key: 'cover',
    run: `${m.year} · Wrapped`,
    pal: 'char',
    footRight: 'tap →',
    noCount: true,
    deco: (ctx, f) => {
      DECO.star(ctx, f.w - 580, f.top - 290, 760, '#E2FF03');
      DECO.rings(ctx, -120, f.h - f.bottom - 420, 620, ['#FF4D9D', '#2B44E0', '#38F2A4']);
    },
    blocks: (ctx, w, pal, f) => [text(ctx, `My\n${m.year} on\n*Insta-\ngram.*`, { size: 250 * big(f), weight: 900, track: -0.055, lh: 0.84, fit: true }, w, pal)],
  });

  if (m.posts?.total) {
    const p = m.posts;
    const parts = [];
    if (p.reels) parts.push(`*${compact(p.reels)} ${plural(p.reels, 'reel', 'reels')}*`);
    if (p.carousels) parts.push(`${compact(p.carousels)} ${plural(p.carousels, 'carousel', 'carousels')}`);
    if (p.photos) parts.push(`${compact(p.photos)} ${plural(p.photos, 'photo', 'photos')}`);
    if (p.videos) parts.push(`${compact(p.videos)} ${plural(p.videos, 'video', 'videos')}`);
    let cap = `${plural(p.total, 'post', 'posts')} this year: ${list(parts)}.`;
    if (p.stories) cap += ` Plus ${compact(p.stories)} ${plural(p.stories, 'story', 'stories')}.`;
    s.push({
      key: 'posts',
      run: 'Posted',
      pal: 'yel',
      deco: ['wave', '#141414', 520],
      blocks: (ctx, w, pal, f) => [
        text(ctx, compact(p.total), { size: 440 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, cap, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
      ],
    });

    if (p.total >= 6) {
      s.push({
        key: 'month',
        run: 'Busiest month · posts',
        pal: 'mint',
        blocks: (ctx, w, pal, f) => [
          text(ctx, `${p.topMonthName}.`, { size: 150, weight: 900, track: -0.04, lh: 0.94, fit: true }, w, pal),
          gap(30),
          bars(ctx, p.byMonth, MONTHS, p.topMonth, f.h > 1400 ? 760 : 560, w, pal),
          gap(34),
          text(ctx, `${compact(p.topMonthCount)} ${plural(p.topMonthCount, 'post', 'posts')}. ${Math.round(p.topMonthShare * 100)}% of my whole year, in one month.`, { size: 34, weight: 600, lh: 1.22 }, Math.min(w, 820), pal),
        ],
      });
    }
  }

  if (m.views) {
    s.push({
      key: 'views',
      run: 'Views',
      pal: 'blue',
      deco: ['blob', '#E2FF03', 460],
      blocks: (ctx, w, pal, f) => [
        text(ctx, compact(m.views.total), { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, m.views.kind === 'account' ? 'views across my account this year.' : `views on the posts I made in ${m.year}.`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
      ],
    });
  }

  if (m.reach) {
    s.push({
      key: 'reach',
      run: 'Reach',
      pal: 'pink',
      deco: ['dots', '#FFF36B', 400],
      blocks: (ctx, w, pal, f) => [
        text(ctx, compact(m.reach.total), { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, m.reach.kind === 'month' ? 'different accounts reached in my best 30 days.' : 'different accounts saw my most-seen post.', { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
      ],
    });
  }

  if (m.topPosts?.length) {
    const t = m.topPosts[0];
    const noun = t.metric === 'likes' ? 'likes' : t.metric === 'reach' ? 'accounts reached' : 'views';
    s.push({
      key: 'top',
      run: `Top ${t.kind.toLowerCase()} · ${t.date}`,
      pal: 'char',
      deco: t.img ? null : ['star', '#FF4D9D', 480],
      blocks: (ctx, w, pal, f) => {
        const out = [];
        if (t.img) out.push(picture(ctx, t.img, f.h > 1400 ? 620 : 420), gap(56));
        out.push(text(ctx, compact(t.value), { size: 260 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true, color: pal.hl }, w, pal), gap(36));
        out.push(text(ctx, `${noun} on my biggest ${t.kind.toLowerCase()} of the year.`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal));
        if (t.longCaption) out.push(gap(40), text(ctx, `“${t.longCaption}”`, { size: 34, weight: 500, lh: 1.3, alpha: 0.7, maxLines: 3 }, Math.min(w, 820), pal));
        return out;
      },
    });

    if (m.topPosts.length >= 3) {
      s.push({
        key: 'top5',
        run: `Top ${m.topPosts.length} · ${m.topPosts[0].metric}`,
        pal: 'lil',
        blocks: (ctx, w, pal) => [rank(ctx, m.topPosts.map((p) => ({ title: p.caption, sub: `${p.kind} · ${p.date}`, value: compact(p.value) })), w, pal)],
      });
    }
  }

  if (m.engagement) {
    const e = m.engagement;
    const parts = [];
    if (e.likes) parts.push(`${compact(e.likes)} likes`);
    if (e.comments) parts.push(`${compact(e.comments)} comments`);
    if (e.saves) parts.push(`*${compact(e.saves)} saves*`);
    if (e.shares) parts.push(`*${compact(e.shares)} shares*`);
    s.push({
      key: 'engagement',
      run: 'Reactions',
      pal: 'tang',
      deco: ['target', '#FFF4E0', 460],
      blocks: (ctx, w, pal, f) => [
        text(ctx, compact(e.total), { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, `times someone reacted to a post: ${list(parts)}.`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
      ],
    });
  }

  if (m.watchHours >= 1) {
    const days = m.watchHours / 24;
    s.push({
      key: 'watch',
      run: 'Reels watch time',
      pal: 'mint',
      deco: ['clock', '#06261A', 400],
      blocks: (ctx, w, pal, f) => [
        text(ctx, `${compact(m.watchHours)}h`, { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, `people spent watching my reels.${days >= 2 ? ` That is ${compact(days)} days, back to back.` : ''}`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
      ],
    });
  }

  if (m.posts?.total >= 12) {
    const p = m.posts;
    s.push({
      key: 'rhythm',
      run: 'Peak day · peak hour',
      pal: 'tang',
      blocks: (ctx, w, pal) => [
        text(ctx, `${p.topDay}\nat ${hourLabel(p.topHour)}.`, { size: 150, weight: 900, track: -0.04, lh: 0.94, fit: true }, w, pal),
        gap(70),
        hours(ctx, p.byHour, p.topHour, w, pal),
        gap(40),
        text(ctx, 'When I hit publish the most.', { size: 34, weight: 600, lh: 1.22 }, w, pal),
      ],
    });
  }

  if (m.gave) {
    const g = m.gave;
    const lead = g.likes >= g.comments ? ['likes', g.likes] : ['comments', g.comments];
    const rest = [];
    if (lead[0] !== 'comments' && g.comments) rest.push(`${compact(g.comments)} comments left`);
    if (lead[0] !== 'likes' && g.likes) rest.push(`${compact(g.likes)} likes`);
    if (g.saved) rest.push(`${compact(g.saved)} posts saved`);
    if (g.storyLikes) rest.push(`${compact(g.storyLikes)} stories liked`);
    s.push({
      key: 'gave',
      run: 'What I gave',
      pal: 'cream',
      deco: ['star', '#FF4D9D', 480],
      blocks: (ctx, w, pal, f) => [
        text(ctx, compact(lead[1]), { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, `${lead[0]} I handed out.${rest.length ? ` Plus ${list(rest)}.` : ''}`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
      ],
    });
  }

  if (m.dms?.sent) {
    const d = m.dms;
    s.push({
      key: 'dms',
      run: 'Direct messages',
      pal: 'blue',
      deco: ['wave', '#E2FF03', 520],
      blocks: (ctx, w, pal, f) => {
        const out = [
          text(ctx, compact(d.sent), { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
          gap(44),
          text(ctx, `DMs sent across ${compact(d.chats)} ${plural(d.chats, 'conversation', 'conversations')}. I got *${compact(d.received)}* back.`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
        ];
        if (options.showDmNames && d.top.length) {
          out.push(gap(48), text(ctx, `Most messages: ${d.top.slice(0, 3).map((c) => c.name).join(', ')}.`, { size: 34, weight: 600, lh: 1.25, alpha: 0.8, maxLines: 3 }, Math.min(w, 820), pal));
        }
        return out;
      },
    });
  }

  if (m.followersGained) {
    s.push({
      key: 'followers',
      run: 'New followers',
      pal: 'pink',
      deco: ['star', '#FFF36B', 480],
      blocks: (ctx, w, pal, f) => [
        text(ctx, `+${compact(m.followersGained)}`, { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, `people who followed me in ${m.year} and are still here.${m.followers ? ` *${compact(m.followers)}* in total.` : ''}`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
      ],
    });
  }

  if (m.time) {
    const t = m.time;
    const basis = t.source === 'mac' ? `my last ${t.basisDays} days of Screen Time` : t.source === 'typed' ? 'my daily average' : `${t.basisDays >= 14 ? `my last ${Math.round(t.basisDays / 7)} weeks` : 'a week'} of Screen Time`;
    s.push({
      key: 'time',
      run: 'Time in the app · estimate',
      pal: 'char',
      deco: ['clock', '#E2FF03', 420],
      blocks: (ctx, w, pal, f) => [
        text(ctx, `${compact(t.hours)}h`, { size: 400 * big(f), weight: 900, track: -0.055, lh: 0.82, fit: true }, w, pal),
        gap(44),
        text(ctx, `on Instagram this year. That is *${t.fullDays >= 2 ? `${compact(t.fullDays)} full days` : `${formatDuration(t.perDayMin)} a day`}*${t.fullDays >= 2 ? `, or ${formatDuration(t.perDayMin)} a day` : ''}.`, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
        gap(40),
        text(ctx, `Estimated from ${basis}.`, { size: 28, weight: 500, mono: true, lh: 1.3, alpha: 0.6 }, Math.min(w, 820), pal),
      ],
    });
  }

  s.push({
    key: 'persona',
    run: 'My Instagram personality',
    pal: 'char',
    deco: ['tiles', null, 250],

    blocks: (ctx, w, pal) => [
      text(ctx, `${m.persona.lines[0]}\n*${m.persona.lines.slice(1).join('\n')}*`, { size: 170, weight: 900, track: -0.045, lh: 0.9, fit: true }, w, pal),
      gap(48),
      text(ctx, m.persona.line, { size: 40, weight: 600, track: -0.01, lh: 1.22 }, Math.min(w, 820), pal),
    ],
  });

  const grid = [];
  if (m.posts?.total) grid.push({ value: compact(m.posts.total), label: 'posts and reels' });
  if (m.views) grid.push({ value: compact(m.views.total), label: 'views' });
  if (m.reach) grid.push({ value: compact(m.reach.total), label: m.reach.kind === 'month' ? 'reached in my best month' : 'reached by my top post' });
  if (m.engagement) grid.push({ value: compact(m.engagement.total), label: 'likes, comments, saves and shares' });
  if (m.followersGained) grid.push({ value: `+${compact(m.followersGained)}`, label: 'new followers' });
  if (m.time) grid.push({ value: `${compact(m.time.hours)}h`, label: 'in the app, estimated' });
  if (m.dms?.sent) grid.push({ value: compact(m.dms.sent), label: 'DMs sent' });
  if (m.gave?.likes) grid.push({ value: compact(m.gave.likes), label: 'likes handed out' });
  if (grid.length >= 3) {
    s.push({
      key: 'summary',
      run: `${m.year} in numbers`,
      pal: 'yel',
      deco: ['target', '#141414', 420],
      blocks: (ctx, w, pal) => [facts(ctx, grid.slice(0, 6), w, pal)],
    });
  }

  return s.map((slide, i) => ({ ...slide, index: i, total: 0, handle })).map((slide, _, all) => ({ ...slide, total: all.length }));
}

/** Draws one slide onto a canvas at full export size. */
export function drawSlide(canvas, slide, format = 'story') {
  const f = FORMATS[format];
  canvas.width = f.w;
  canvas.height = f.h;
  const ctx = canvas.getContext('2d');
  const pal = PAL[slide.pal];
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, f.w, f.h);

  const w = f.w - PAD * 2;
  const blocks = slide.blocks(ctx, w, pal, f);
  const total = blocks.reduce((a, b) => a + b.h, 0);
  const top = f.top + 60;
  const bottom = f.h - f.bottom - 60;
  const startY = top + Math.max(0, (bottom - top - total) / 2);

  ctx.save();
  if (typeof slide.deco === 'function') {
    slide.deco(ctx, f, pal);
  } else if (slide.deco) {
    // Decorations go in whichever empty band (above or below the content) is taller, never over text.
    const [kind, color, want] = slide.deco;
    const ratio = kind === 'wave' ? 0.42 : 1;
    const above = startY - top;
    const below = bottom - (startY + total);
    const band = Math.max(above, below);
    const size = Math.min(want, (band - 70) / ratio);
    if (size >= 170) {
      const bandTop = below >= above ? startY + total : top;
      const y = bandTop + (band - size * ratio) / 2 + (kind === 'wave' ? -size * 0.08 : 0);
      DECO[kind](ctx, f.w - size * 0.8, y, size, color);
    }
  }
  ctx.restore();

  let y = startY;
  for (const b of blocks) {
    b.draw(PAD, y);
    y += b.h;
  }

  // Running header and footer.
  const small = { size: 22, weight: 500, mono: true, track: 0.06 };
  ctx.fillStyle = pal.ink;
  ctx.globalAlpha = 0.72;
  const count = `${String(slide.index + 1).padStart(2, '0')}/${String(slide.total).padStart(2, '0')}`;
  fillStr(ctx, slide.run.toUpperCase(), PAD, f.top + 22, small);
  if (!slide.noCount) fillStr(ctx, count, f.w - PAD - widthOf(ctx, count, small), f.top + 22, small);
  const right = (slide.footRight || 'Instagram Wrapped').toUpperCase();
  fillStr(ctx, slide.handle.toUpperCase(), PAD, f.h - f.bottom, small);
  fillStr(ctx, right, f.w - PAD - widthOf(ctx, right, small), f.h - f.bottom, small);
  ctx.globalAlpha = 1;
  return canvas;
}

/** Loads the top post's picture so it can be drawn. Fails quietly: the slide works without it. */
export async function loadImages(model) {
  const t = model.topPosts?.[0];
  if (!t?.image || typeof Image === 'undefined') return;
  await new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      t.img = img;
      resolve();
    };
    img.onerror = () => resolve();
    setTimeout(resolve, 8000);
    img.src = t.image;
  });
}

export async function loadFonts() {
  if (typeof document === 'undefined' || !document.fonts) return;
  await Promise.all([
    document.fonts.load('900 100px "Wrapped Sans"'),
    document.fonts.load('600 40px "Wrapped Sans"'),
    document.fonts.load('500 22px "Wrapped Mono"'),
  ]).catch(() => {});
}
