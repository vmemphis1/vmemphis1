// Builds the animated SVG images used in README.md from profile.yml.
// Run with: npm ci --prefix scripts && node scripts/build.mjs

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = path.join(root, 'assets');
const fontDir = (pkg) => path.join(here, 'node_modules', '@fontsource', pkg, 'files');

const W = 1000;

const C = {
  ink: '#e6edf3',
  text: '#c9d1d9',
  muted: '#7d8bb0',
  teal: '#2dd4bf',
  green: '#34d399',
  violet: '#a78bfa',
  pink: '#f472b6',
  sky: '#38bdf8',
};

const MONO = `'ProfileMono', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
const SANS = `'ProfileSans', Inter, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;

// ---------------------------------------------------------------- helpers

const f = (v) => String(Math.round(v * 100) / 100);
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Seeded random numbers, so a rebuild with the same profile.yml gives identical files.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A SMIL animation that jumps between values at given times and repeats forever.
function discrete(attr, frames, T) {
  const byTime = [];
  for (const fr of frames) {
    const t = Math.min(Math.max(fr.t, 0), T - 0.001);
    const last = byTime[byTime.length - 1];
    if (last && Math.abs(last.t - t) < 0.0005) last.v = fr.v;
    else byTime.push({ t, v: fr.v });
  }
  const out = byTime.filter((fr, i) => i === 0 || String(fr.v) !== String(byTime[i - 1].v));
  if (out[0].t !== 0) throw new Error(`Animation of ${attr} must start at time 0`);
  const keyTimes = out.map((fr) => (fr.t / T).toFixed(5)).join(';');
  const values = out.map((fr) => (typeof fr.v === 'number' ? f(fr.v) : fr.v)).join(';');
  return `<animate attributeName="${attr}" dur="${f(T)}s" repeatCount="indefinite" calcMode="discrete" keyTimes="${keyTimes}" values="${values}"/>`;
}

// Smooth curve through points (Catmull-Rom converted to cubic Béziers).
function smoothPath(pts, move = 'M') {
  let d = `${move}${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

// Typing times for a string: a human-ish rhythm that is the same on every build.
function typingTimes(text, start, rand, base = 0.075) {
  const times = [];
  let t = start;
  for (const ch of text) {
    t += base * (0.55 + rand() * 0.9) + (ch === ' ' ? 0.04 : 0);
    times.push(t);
  }
  return times;
}

function svgDoc({ width, height, label, style, defs = '', body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>
<defs>
<style>
${style}
@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
</style>
${defs}
</defs>
${body}
</svg>
`;
}

// ---------------------------------------------------------------- fonts

function parseRanges(spec) {
  return spec.split(',').map((part) => {
    const [lo, hi] = part.replace('U+', '').split('-');
    return [parseInt(lo, 16), parseInt(hi || lo, 16)];
  });
}

const fontRanges = JSON.parse(
  await readFile(path.join(here, 'node_modules', '@fontsource', 'jetbrains-mono', 'unicode.json'), 'utf8'),
);

// Embeds only the letters actually used, so each image stays small and looks
// the same on every computer.
async function fontFaces(family, pkg, weight, text) {
  const chars = [...new Set([...text])];
  const faces = [];
  const covered = new Set();
  for (const subset of ['latin', 'latin-ext']) {
    const ranges = parseRanges(fontRanges[subset]);
    const inSubset = chars.filter((c) => ranges.some(([lo, hi]) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi));
    if (!inSubset.length) continue;
    inSubset.forEach((c) => covered.add(c));
    const file = path.join(fontDir(pkg), `${pkg}-${subset}-${weight}-normal.woff2`);
    const data = await subsetFont(await readFile(file), inSubset.join(''), { targetFormat: 'woff2' });
    faces.push(
      `@font-face { font-family: '${family}'; font-weight: ${weight}; ` +
        `src: url(data:font/woff2;base64,${data.toString('base64')}) format('woff2'); ` +
        `unicode-range: ${fontRanges[subset]}; }`,
    );
  }
  const missing = chars.filter((c) => !covered.has(c) && c.trim());
  if (missing.length) console.warn(`  note: ${missing.join(' ')} will use a fallback font`);
  return faces.join('\n');
}

// ---------------------------------------------------------------- shared pieces

const card = (w, h, id) => `
<clipPath id="${id}"><rect width="${w}" height="${h}" rx="20"/></clipPath>`;

const border = (w, h) =>
  `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="19.5" fill="none" stroke="#ffffff" stroke-opacity="0.09"/>`;

// The ">" style prompt drawn as a shape, so it looks identical everywhere.
const chevron = (x, y, size, color, width = 2.4) =>
  `<path d="M${f(x)} ${f(y - size * 0.72)}L${f(x + size * 0.42)} ${f(y - size * 0.36)}L${f(x)} ${f(y)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

function stars(rand, count, w, h, { twinkleShare = 0.45 } = {}) {
  let out = '';
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = Math.pow(rand(), 1.4) * h;
    const r = 0.5 + Math.pow(rand(), 3) * 1.4;
    const o = 0.35 + rand() * 0.65;
    if (rand() < twinkleShare) {
      const dur = 2.2 + rand() * 3.5;
      const delay = -rand() * dur;
      out += `<circle class="tw" cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill-opacity="${f(o)}" style="animation-duration:${f(dur)}s;animation-delay:${f(delay)}s"/>`;
    } else {
      out += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill-opacity="${f(o * 0.8)}"/>`;
    }
  }
  return `<g fill="#ffffff">${out}</g>`;
}

const starStyle = `
.tw { animation: twinkle 3s ease-in-out infinite; }
@keyframes twinkle { 0%, 100% { opacity: 1; } 50% { opacity: 0.15; } }`;

// ---------------------------------------------------------------- banner

async function banner(profile) {
  const H = 300;
  const rand = random(7);
  const name = profile.name;
  const lines = profile.taglines;

  // Typing line under the name.
  const fs = 22;
  const cw = fs * 0.6;
  const baseY = 202;
  const chevW = 1.6 * cw;

  const segments = [];
  let t = 0.6;
  for (const text of lines) {
    const typed = typingTimes(text, t, rand, 0.07);
    const typedEnd = typed[typed.length - 1];
    const holdEnd = typedEnd + 2.2;
    const deleted = [...text].map((_, i) => holdEnd + (i + 1) * 0.028);
    const end = deleted[deleted.length - 1] + 0.45;
    segments.push({ text, start: t, typed, holdEnd, deleted, end });
    t = end;
  }
  const T = t;

  let typing = '';
  let clips = '';
  segments.forEach((seg, i) => {
    const n = [...seg.text].length;
    const textW = n * cw;
    const x0 = W / 2 - (chevW + textW) / 2;
    const tx = x0 + chevW;
    const widths = [{ t: 0, v: 0 }];
    seg.typed.forEach((tt, k) => widths.push({ t: tt, v: (k + 1) * cw }));
    seg.deleted.forEach((tt, k) => widths.push({ t: tt, v: (n - k - 1) * cw }));
    const visible = [{ t: 0, v: 0 }, { t: seg.start, v: 1 }, { t: seg.end, v: 0 }];

    clips += `<clipPath id="type${i}"><rect x="${f(tx)}" y="${baseY - fs}" height="${fs * 1.5}" width="0">${discrete('width', widths, T)}</rect></clipPath>`;
    typing += `<g opacity="0">${discrete('opacity', visible, T)}
${chevron(x0 + 2, baseY - 2, fs * 0.82, C.teal)}
<text x="${f(tx)}" y="${baseY}" class="tag" textLength="${f(textW)}" lengthAdjust="spacing" clip-path="url(#type${i})">${esc(seg.text)}</text>
<rect class="caret" x="${f(tx)}" y="${baseY - fs + 1}" width="2.5" height="${fs + 3}" rx="1" fill="${C.teal}">${discrete('x', widths.map((w) => ({ t: w.t, v: tx + w.v + 2 })), T)}</rect>
</g>`;
  });

  // Aurora ribbons that slowly change shape.
  const ribbons = [
    { color: C.green, by: 150, a: 38, h: 105, seed: 1, dur: 17, op: 0.85 },
    { color: C.teal, by: 128, a: 30, h: 80, seed: 2, dur: 21, op: 0.6 },
    { color: C.violet, by: 108, a: 42, h: 95, seed: 3, dur: 25, op: 0.7 },
    { color: C.pink, by: 88, a: 26, h: 60, seed: 4, dur: 29, op: 0.4 },
  ];
  let aurora = '';
  let auroraDefs = '';
  ribbons.forEach((rb, i) => {
    const rr = random(100 + rb.seed);
    const p = Array.from({ length: 6 }, () => rr() * Math.PI * 2);
    const l1 = 620 + rr() * 320;
    const l2 = 240 + rr() * 140;
    const l3 = 260 + rr() * 200;
    const shape = (v) => {
      const top = [];
      const bottom = [];
      for (let x = -80; x <= W + 80; x += 80) {
        const yb =
          rb.by +
          rb.a * Math.sin((2 * Math.PI * x) / l1 + p[0] + v * 1.7) +
          rb.a * 0.45 * Math.sin((2 * Math.PI * x) / l2 + p[1] - v * 2.3);
        const hh = rb.h * (0.75 + 0.35 * Math.sin((2 * Math.PI * x) / l3 + p[2] + v * 1.3));
        bottom.push([x, yb]);
        top.push([x, yb - hh]);
      }
      return `${smoothPath(top)}${smoothPath(bottom.slice().reverse(), 'L')}Z`;
    };
    const d = [0, 1, 2, 0].map(shape);
    auroraDefs += `<linearGradient id="rib${i}" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="${rb.color}" stop-opacity="0"/>
<stop offset="0.55" stop-color="${rb.color}" stop-opacity="${f(rb.op * 0.45)}"/>
<stop offset="0.88" stop-color="${rb.color}" stop-opacity="${f(rb.op)}"/>
<stop offset="1" stop-color="${rb.color}" stop-opacity="0"/>
</linearGradient>`;
    aurora += `<path d="${d[0]}" fill="url(#rib${i})"><animate attributeName="d" dur="${rb.dur}s" repeatCount="indefinite" values="${d.join(';')}" keyTimes="0;0.33;0.66;1" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1;0.45 0 0.55 1"/></path>`;
  });

  // Vertical light rays that give the aurora its curtain texture.
  let rays = '';
  const rayW = 260;
  for (let i = 0; i < 30; i++) {
    const x = rand() * rayW;
    rays += `<rect x="${f(x)}" y="0" width="${f(2 + rand() * 6)}" height="${H}" fill-opacity="${f(0.2 + rand() * 0.6)}"/>`;
  }

  // Hills along the bottom.
  const ridge = (seed, base, amp) => {
    const rr = random(seed);
    const p = [rr() * 6, rr() * 6, rr() * 6];
    const pts = [];
    for (let x = -20; x <= W + 20; x += 20) {
      pts.push([
        x,
        base +
          amp * Math.sin(x / 140 + p[0]) +
          amp * 0.5 * Math.sin(x / 61 + p[1]) +
          amp * 0.2 * Math.sin(x / 23 + p[2]),
      ]);
    }
    return pts;
  };
  const far = ridge(11, 250, 14);
  const near = ridge(12, 272, 10);
  const fill = (pts) => `${smoothPath(pts)}L${W + 20} ${H + 10}L-20 ${H + 10}Z`;

  const shooting = (x, y, dur, delay) => `<g transform="translate(${x} ${y}) rotate(-22)">
<g class="shoot" style="animation-duration:${dur}s;animation-delay:${delay}s"><rect width="130" height="1.6" rx="0.8" fill="url(#trail)"/><circle cx="1" cy="0.8" r="1.6" fill="#ffffff"/></g></g>`;

  const style = `
${await fontFaces('ProfileSans', 'inter', 800, name)}
${await fontFaces('ProfileMono', 'jetbrains-mono', 500, lines.join(''))}
.name { font-family: ${SANS}; font-weight: 800; font-size: 80px; letter-spacing: -2px; }
.tag { font-family: ${MONO}; font-weight: 500; font-size: ${fs}px; fill: #d5dcef; white-space: pre; }
.caret { animation: blink 1.05s step-end infinite; }
@keyframes blink { 50% { opacity: 0; } }
.shoot { opacity: 0; animation: shoot 11s linear infinite; }
@keyframes shoot { 0% { transform: translateX(0); opacity: 0; } 1.5% { opacity: 1; } 8% { transform: translateX(-420px); opacity: 0; } 100% { transform: translateX(-420px); opacity: 0; } }
.breathe { animation: breathe 9s ease-in-out infinite; }
.drift { animation: drift 26s ease-in-out infinite alternate; }
@keyframes drift { from { transform: translateX(0); } to { transform: translateX(-500px); } }
@keyframes breathe { 0%, 100% { opacity: 0.85; } 50% { opacity: 0.55; } }
${starStyle}`;

  const defs = `${card(W, H, 'cardB')}
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#03050f"/><stop offset="0.55" stop-color="#0a1030"/><stop offset="1" stop-color="#1d1650"/>
</linearGradient>
<radialGradient id="glowSky" cx="0.5" cy="1" r="0.75">
<stop offset="0" stop-color="${C.violet}" stop-opacity="0.22"/><stop offset="1" stop-color="${C.violet}" stop-opacity="0"/>
</radialGradient>
${auroraDefs}
<pattern id="rayPattern" width="${rayW}" height="${H}" patternUnits="userSpaceOnUse">
<rect width="${rayW}" height="${H}" fill="#ffffff" fill-opacity="0.22"/><g fill="#ffffff">${rays}</g>
<animateTransform attributeName="patternTransform" type="translate" from="0 0" to="${rayW} 0" dur="60s" repeatCount="indefinite"/>
</pattern>
<mask id="rayMask" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#rayPattern)"/></mask>
<filter id="soft" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="6"/></filter>
<radialGradient id="patch" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
<mask id="patches" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="#ffffff" fill-opacity="0.3"/>
<g class="drift"><ellipse cx="200" cy="120" rx="260" ry="140" fill="url(#patch)"/><ellipse cx="760" cy="110" rx="300" ry="150" fill="url(#patch)"/><ellipse cx="1260" cy="120" rx="260" ry="140" fill="url(#patch)"/></g>
</mask>
<filter id="nameGlow" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="16"/></filter>
<linearGradient id="nameGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="640" y2="0" spreadMethod="repeat">
<stop offset="0" stop-color="${C.teal}"/><stop offset="0.33" stop-color="${C.violet}"/><stop offset="0.66" stop-color="${C.pink}"/><stop offset="1" stop-color="${C.teal}"/>
<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="640 0" dur="12s" repeatCount="indefinite"/>
</linearGradient>
<linearGradient id="trail" x1="0" y1="0" x2="1" y2="0">
<stop offset="0" stop-color="#ffffff" stop-opacity="0.95"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
</linearGradient>
<linearGradient id="farFill" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#1a1847"/><stop offset="1" stop-color="#0c0d26"/>
</linearGradient>
<linearGradient id="ridgeLine" x1="0" y1="0" x2="1" y2="0">
<stop offset="0" stop-color="${C.teal}" stop-opacity="0"/><stop offset="0.3" stop-color="${C.teal}" stop-opacity="0.55"/>
<stop offset="0.7" stop-color="${C.violet}" stop-opacity="0.55"/><stop offset="1" stop-color="${C.violet}" stop-opacity="0"/>
</linearGradient>
${clips}`;

  const body = `<g clip-path="url(#cardB)">
<rect width="${W}" height="${H}" fill="url(#sky)"/>
<rect width="${W}" height="${H}" fill="url(#glowSky)"/>
${stars(rand, 110, W, 235)}
<g mask="url(#patches)"><g class="breathe" mask="url(#rayMask)"><g filter="url(#soft)">${aurora}</g></g></g>
${shooting(860, 40, 11, -2)}
${shooting(520, 22, 14, -9)}
<path d="${fill(far)}" fill="url(#farFill)"/>
<path d="${smoothPath(far)}" fill="none" stroke="url(#ridgeLine)" stroke-width="1.2"/>
<path d="${fill(near)}" fill="#060813"/>
<text x="${W / 2}" y="148" text-anchor="middle" class="name" fill="${C.violet}" opacity="0.45" filter="url(#nameGlow)">${esc(name)}</text>
<text x="${W / 2}" y="148" text-anchor="middle" class="name" fill="url(#nameGrad)">${esc(name)}</text>
${typing}
</g>
${border(W, H)}`;

  return svgDoc({ width: W, height: H, label: `${name}: ${lines.join(', ')}`, style, defs, body });
}

// ---------------------------------------------------------------- terminal

async function terminal(profile) {
  const { title, steps } = profile.terminal;
  const rand = random(21);
  const fs = 17;
  const cw = fs * 0.6;
  const lh = 31;
  const x0 = 34;
  const top = 50;
  const firstY = top + 36;
  const cmdX = x0 + 4 * cw;
  const palette = [C.sky, C.violet, C.teal, C.pink, C.green];

  // Lay out every line and work out when it appears.
  const rows = [];
  const caret = []; // { t, x, y, on }
  let t = 0.5;
  let y = firstY;
  for (const step of steps) {
    const run = String(step.run);
    const appear = t;
    caret.push({ t, x: cmdX, y, on: 1 });
    t += 0.6;
    const typed = typingTimes(run, t, rand, 0.08);
    typed.forEach((tt, k) => caret.push({ t: tt, x: cmdX + (k + 1) * cw, y, on: 1 }));
    rows.push({ kind: 'cmd', text: run, y, appear, typed });
    t = typed[typed.length - 1] + 0.35;
    caret.push({ t, x: cmdX, y, on: 0 });
    y += lh;
    (step.output || []).forEach((line, k) => {
      rows.push({ kind: 'out', text: String(line), y, appear: t + k * 0.08, ls: run.startsWith('ls') });
      y += lh;
    });
    t += (step.output || []).length * 0.08 + 0.6;
  }
  rows.push({ kind: 'cmd', text: '', y, appear: t, typed: [] });
  caret.push({ t, x: cmdX, y, on: 1 });
  const T = t + 5.5;
  const reset = T - 0.4;
  caret.push({ t: reset, x: cmdX, y, on: 0 });
  const H = y + 34;

  const visible = (appear) => discrete('opacity', [{ t: 0, v: 0 }, { t: appear, v: 1 }, { t: reset, v: 0 }], T);

  let clips = '';
  let content = '';
  rows.forEach((row, i) => {
    if (row.kind === 'cmd') {
      let cmd = '';
      if (row.text) {
        const widths = [{ t: 0, v: 0 }, ...row.typed.map((tt, k) => ({ t: tt, v: (k + 1) * cw })), { t: reset, v: 0 }];
        clips += `<clipPath id="cmd${i}"><rect x="${f(cmdX)}" y="${row.y - fs}" height="${fs * 1.6}" width="0">${discrete('width', widths, T)}</rect></clipPath>`;
        cmd = `<text x="${f(cmdX)}" y="${row.y}" class="cmd" textLength="${f([...row.text].length * cw)}" lengthAdjust="spacing" clip-path="url(#cmd${i})">${esc(row.text)}</text>`;
      }
      content += `<g opacity="0">${visible(row.appear)}<text x="${x0}" y="${row.y}" class="path">~</text>${chevron(x0 + 2 * cw + 1, row.y - 1, fs * 0.78, C.teal, 2.2)}${cmd}</g>\n`;
    } else {
      let text = row.text;
      let lead = '';
      let tx = x0;
      if (text.startsWith('● ')) {
        text = text.slice(2);
        tx = x0 + 2 * cw;
        const cx = x0 + cw / 2;
        const cy = row.y - fs * 0.33;
        lead = `<circle class="pulse" cx="${f(cx)}" cy="${f(cy)}" r="5" fill="${C.green}" style="transform-origin:${f(cx)}px ${f(cy)}px"/><circle cx="${f(cx)}" cy="${f(cy)}" r="4.5" fill="${C.green}"/>`;
      }
      let inner = esc(text);
      if (row.ls) {
        let k = 0;
        inner = text
          .split(/(\s+)/)
          .map((part) => (part.trim() ? `<tspan fill="${palette[k++ % palette.length]}">${esc(part)}</tspan>` : part))
          .join('');
      }
      content += `<g opacity="0">${visible(row.appear)}${lead}<text x="${f(tx)}" y="${row.y}" class="out" xml:space="preserve">${inner}</text></g>\n`;
    }
  });

  const caretEl = `<g class="caret"><rect width="${f(cw)}" height="${fs + 5}" rx="1.5" fill="${C.teal}" fill-opacity="0.85" x="${f(cmdX)}" y="${firstY - fs + 1}" opacity="0">
${discrete('x', [{ t: 0, v: cmdX }, ...caret.map((c) => ({ t: c.t, v: c.x }))], T)}
${discrete('y', [{ t: 0, v: firstY - fs + 1 }, ...caret.map((c) => ({ t: c.t, v: c.y - fs + 1 }))], T)}
${discrete('opacity', [{ t: 0, v: 0 }, ...caret.map((c) => ({ t: c.t, v: c.on }))], T)}
</rect></g>`;

  const allText = [title, '~', ...steps.flatMap((s) => [s.run, ...(s.output || [])])].join('').replace(/● /g, '');

  const style = `
${await fontFaces('ProfileMono', 'jetbrains-mono', 500, allText)}
text { font-family: ${MONO}; font-weight: 500; white-space: pre; }
.title { font-size: 13px; fill: ${C.muted}; }
.path { font-size: ${fs}px; fill: ${C.violet}; }
.cmd { font-size: ${fs}px; fill: ${C.ink}; }
.out { font-size: ${fs}px; fill: #aeb8d3; }
.caret { animation: blink 1.05s step-end infinite; }
@keyframes blink { 50% { opacity: 0; } }
.pulse { animation: pulse 2s ease-out infinite; }
@keyframes pulse { 0% { transform: scale(1); opacity: 0.7; } 100% { transform: scale(2.8); opacity: 0; } }
.glow { animation: drift 14s ease-in-out infinite alternate; }
@keyframes drift { from { transform: translate(0, 0); } to { transform: translate(-120px, 30px); } }`;

  const defs = `${card(W, H, 'cardT')}
<linearGradient id="termBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1328"/><stop offset="1" stop-color="#080c1a"/></linearGradient>
<radialGradient id="termGlowA" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${C.violet}" stop-opacity="0.18"/><stop offset="1" stop-color="${C.violet}" stop-opacity="0"/></radialGradient>
<radialGradient id="termGlowB" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${C.teal}" stop-opacity="0.12"/><stop offset="1" stop-color="${C.teal}" stop-opacity="0"/></radialGradient>
${clips}`;

  const body = `<g clip-path="url(#cardT)">
<rect width="${W}" height="${H}" fill="url(#termBg)"/>
<g class="glow"><ellipse cx="820" cy="120" rx="320" ry="200" fill="url(#termGlowA)"/><ellipse cx="980" cy="${H - 40}" rx="260" ry="160" fill="url(#termGlowB)"/></g>
<rect width="${W}" height="${top}" fill="#ffffff" fill-opacity="0.025"/>
<rect y="${top}" width="${W}" height="1" fill="#ffffff" fill-opacity="0.07"/>
<circle cx="26" cy="${top / 2}" r="6.5" fill="#ff5f57"/><circle cx="48" cy="${top / 2}" r="6.5" fill="#febc2e"/><circle cx="70" cy="${top / 2}" r="6.5" fill="#28c840"/>
<text x="${W / 2}" y="${top / 2 + 4.5}" text-anchor="middle" class="title">${esc(title)}</text>
${content}
${caretEl}
</g>
${border(W, H)}`;

  const label = steps.map((s) => `$ ${s.run}\n${(s.output || []).join('\n')}`).join('\n');
  return svgDoc({ width: W, height: H, label: `Terminal: ${label}`, style, defs, body });
}

// ---------------------------------------------------------------- stack

const iconIndex = new Map();
for (const icon of Object.values(simpleIcons)) {
  if (icon && icon.slug) {
    iconIndex.set(icon.title.toLowerCase(), icon);
    iconIndex.set(icon.slug.toLowerCase(), icon);
  }
}

// Brand colours, lifted towards white when they would be hard to see on the dark card.
function brandColour(hex) {
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  if (lum < 0.22) return C.ink;
  const lift = Math.max(0, 0.55 - lum);
  return `#${rgb.map((v) => Math.round(v + (255 - v) * lift).toString(16).padStart(2, '0')).join('')}`;
}

async function stack(profile) {
  const items = profile.stack.map((name) => {
    const icon = iconIndex.get(String(name).toLowerCase());
    if (!icon) console.warn(`  note: no logo found for "${name}", showing the name only`);
    return { name: String(name), icon };
  });

  const fs = 15;
  const cw = fs * 0.6;
  const chipH = 44;
  const gap = 12;
  const pad = 16;
  const iconSize = 20;
  const rowsY = [24, 24 + chipH + 14];
  const H = rowsY[1] + chipH + 24;

  const half = Math.ceil(items.length / 2);
  const rows = [items.slice(0, half), items.slice(half)].filter((r) => r.length);

  let body = '';
  let style = '';
  rows.forEach((row, ri) => {
    let x = 0;
    let chips = '';
    for (const it of row) {
      const labelW = [...it.name].length * cw;
      const w = pad + (it.icon ? iconSize + 10 : 0) + labelW + pad;
      const y = rowsY[ri];
      const colour = it.icon ? brandColour(it.icon.hex) : C.teal;
      chips += `<g transform="translate(${f(x)} ${y})">
<rect width="${f(w)}" height="${chipH}" rx="${chipH / 2}" fill="${colour}" fill-opacity="0.07" stroke="${colour}" stroke-opacity="0.28"/>`;
      let lx = pad;
      if (it.icon) {
        chips += `<path transform="translate(${pad} ${(chipH - iconSize) / 2}) scale(${f(iconSize / 24)})" d="${it.icon.path}" fill="${colour}"/>`;
        lx += iconSize + 10;
      }
      chips += `<text x="${lx}" y="${chipH / 2 + fs * 0.36}" class="chip" textLength="${f(labelW)}" lengthAdjust="spacing">${esc(it.name)}</text></g>`;
      x += w + gap;
    }
    const setW = x;
    const copies = Math.ceil(W / setW) + 1;
    let all = `<g id="set${ri}">${chips}</g>`;
    for (let c = 1; c < copies; c++) all += `<use href="#set${ri}" x="${f(c * setW)}"/>`;
    const dir = ri % 2 === 0;
    const dur = setW / 32;
    style += `.row${ri} { animation: slide${ri} ${f(dur)}s linear infinite; }
@keyframes slide${ri} { from { transform: translateX(${dir ? 0 : f(-setW)}px); } to { transform: translateX(${dir ? f(-setW) : 0}px); } }\n`;
    body += `<g class="row${ri}">${all}</g>`;
  });

  const fullStyle = `
${await fontFaces('ProfileMono', 'jetbrains-mono', 500, items.map((i) => i.name).join(''))}
.chip { font-family: ${MONO}; font-weight: 500; font-size: ${fs}px; fill: ${C.text}; }
${style}`;

  const defs = `${card(W, H, 'cardS')}
<linearGradient id="stackBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d1328"/><stop offset="1" stop-color="#0a0e1e"/></linearGradient>
<linearGradient id="fadeEdges" x1="0" y1="0" x2="1" y2="0">
<stop offset="0" stop-color="#000"/><stop offset="0.09" stop-color="#fff"/><stop offset="0.91" stop-color="#fff"/><stop offset="1" stop-color="#000"/>
</linearGradient>
<mask id="edges" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#fadeEdges)"/></mask>`;

  const svgBody = `<g clip-path="url(#cardS)">
<rect width="${W}" height="${H}" fill="url(#stackBg)"/>
<g mask="url(#edges)">${body}</g>
</g>
${border(W, H)}`;

  return svgDoc({ width: W, height: H, label: `Tools I use: ${items.map((i) => i.name).join(', ')}`, style: fullStyle, defs, body: svgBody });
}

// ---------------------------------------------------------------- footer

async function footer() {
  const H = 110;
  const rand = random(31);
  const waves = [
    { base: 58, amp: 9, L: 500, dur: 16, op: 0.22, dir: 1 },
    { base: 68, amp: 11, L: 400, dur: 12, op: 0.32, dir: -1 },
    { base: 80, amp: 8, L: 333.33, dur: 9, op: 0.55, dir: 1 },
  ];
  let style = '';
  let body = '';
  waves.forEach((wv, i) => {
    const pts = [];
    for (let x = -wv.L; x <= W + wv.L + 1; x += 12) {
      pts.push(`${f(x)} ${f(wv.base + wv.amp * Math.sin((2 * Math.PI * x) / wv.L + i))}`);
    }
    const d = `M${pts.join('L')}L${f(W + wv.L)} ${H}L${f(-wv.L)} ${H}Z`;
    style += `.wave${i} { animation: wave${i} ${wv.dur}s linear infinite; }
@keyframes wave${i} { from { transform: translateX(0); } to { transform: translateX(${f(wv.dir * wv.L)}px); } }\n`;
    body += `<path class="wave${i}" d="${d}" fill="url(#waveFill)" fill-opacity="${wv.op}"/>`;
  });

  const defs = `${card(W, H, 'cardF')}
<linearGradient id="footBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#03050f"/><stop offset="1" stop-color="#120f38"/></linearGradient>
<linearGradient id="waveFill" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0">
<stop offset="0" stop-color="${C.teal}"/><stop offset="0.5" stop-color="${C.violet}"/><stop offset="1" stop-color="${C.pink}"/>
</linearGradient>`;

  const svgBody = `<g clip-path="url(#cardF)">
<rect width="${W}" height="${H}" fill="url(#footBg)"/>
${stars(rand, 45, W, 60, { twinkleShare: 0.6 })}
${body}
</g>
${border(W, H)}`;

  return svgDoc({ width: W, height: H, label: 'Animated aurora waves', style: `${style}${starStyle}`, defs, body: svgBody });
}

// ---------------------------------------------------------------- main

const profile = YAML.parse(await readFile(path.join(root, 'profile.yml'), 'utf8'));
await mkdir(outDir, { recursive: true });

const jobs = [
  ['banner.svg', banner],
  ['terminal.svg', terminal],
  ['stack.svg', stack],
  ['footer.svg', footer],
];

for (const [file, make] of jobs) {
  console.log(`Building ${file}`);
  const svg = await make(profile);
  await writeFile(path.join(outDir, file), svg);
  console.log(`  ${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB`);
}
