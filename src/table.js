// Table geometry. Every table lives in a 600 x 1100 logical space. The "base"
// (outer shell, plunger lane, orbits, guides, slingshots, flippers, plunger,
// spinners, inserts) and the physics tuning are part of each table's spec, so
// the editor can change all of it; the defaults below are the classic layout.
// The view adds an 80px HUD band above the table (VH = 1180, TY = 80).

export const VW = 600;
export const VH = 1180;
export const TY = 80;

export const COLORS = {
  bg: '#05010f',
  mag: '#ff2bd6',
  cyan: '#00f0ff',
  lime: '#a6ff00',
  amber: '#ffb800',
  violet: '#8a5cff',
  white: '#ffffff',
};
const C = COLORS;

function ellipseArc(cx, cy, rx, ry, a0, a1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}
export const shellArc = (sh) => ellipseArc(sh.cx, sh.cy, sh.rx, sh.ry, Math.PI, 2 * Math.PI, 56);

function builder(defaultE) {
  const walls = []; // physics segments (capsules)
  const paths = []; // render polylines
  const add = (pts, o = {}) => {
    const color = o.color ?? C.violet;
    const r = o.r ?? 3;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const w = { ax, ay, bx, by, r, e: o.e ?? defaultE, kind: o.kind ?? 'wall', ref: o.ref };
      if (o.oneWay) {
        // collide only from the left-hand side of a->b
        const nx = -(by - ay), ny = bx - ax, l = Math.hypot(nx, ny) || 1;
        w.oneWay = true; w.nx = nx / l; w.ny = ny / l;
      }
      walls.push(w);
    }
    if (!o.hidden) paths.push({ pts, color, w: o.lw ?? 3, kind: o.kind ?? 'wall' });
  };
  return { walls, paths, add };
}

// ---------------------------------------------------------------------------
// The base layout. Left/right pairs mirror around the playfield center x = 280.
export const MIRROR_AXIS = 280;
export const mirrorX = (x) => 2 * MIRROR_AXIS - x;

export const BASE_DEFAULT = {
  shell: { cx: 300, cy: 230, rx: 280, ry: 200, bottom: 1120 },
  lane: { x: 540, top: 290 },
  gate: [[582, 236], [534, 290]],
  orbits: [
    { pts: [[75, 480], [75, 260]], sensor: { x: 47, y: 400 } },
    { pts: [[485, 480], [485, 260]], sensor: { x: 512, y: 400 } },
  ],
  deflectors: [[[20, 540], [62, 590]], [[540, 540], [498, 590]]],
  guides: [[[65, 690], [65, 840], [180, 980]], [[495, 690], [495, 840], [380, 980]]],
  // lower edge B->C runs parallel to the inlane guide, 38px clear of it
  slings: [
    { pts: [[106, 740], [106, 830], [163, 900]], enabled: true },
    { pts: [[454, 740], [454, 830], [397, 900]], enabled: true },
  ],
  flippers: [
    { side: 'L', x: 185, y: 990, len: 78, r1: 12, r2: 6, rest: 0.52, up: -0.52 },
    { side: 'R', x: 375, y: 990, len: 78, r1: 12, r2: 6, rest: Math.PI - 0.52, up: Math.PI + 0.52 },
  ],
  plunger: { restY: 1060, travel: 42 },
  spinners: [{ x: 47, y: 320 }],
  topLanes: { y: 95 },
  inserts: { logo: { x: 280, y: 600 }, mult: { x: 280, y: 720 }, shootAgain: { x: 280, y: 1075 } },
};

export const PHYSICS_DEFAULT = {
  gravity: 1550,
  flipUp: 24,
  flipDown: 14,
  bumperKick: 620,
  slingKick: 560,
  launchMin: 850,
  launchMax: 2500,
  wallBounce: 0.45,
};

// [min, max, step, label] for each physics key (used by validation and the editor).
export const PHYSICS_RANGES = {
  gravity: [600, 3000, 10, 'Gravity'],
  flipUp: [8, 40, 1, 'Flipper power'],
  flipDown: [4, 30, 1, 'Flipper return'],
  bumperKick: [0, 1500, 10, 'Bumper kick'],
  slingKick: [0, 1500, 10, 'Slingshot kick'],
  launchMin: [200, 2000, 10, 'Launch (soft)'],
  launchMax: [500, 4000, 10, 'Launch (full)'],
  wallBounce: [0, 1, 0.05, 'Wall bounce'],
};

// A mini flipper preset (also used by the editor's "+ Flipper" tool).
export const miniFlipper = (side, x, y) => (side === 'L'
  ? { side: 'L', x, y, len: 52, r1: 9, r2: 5, rest: 0.45, up: -0.4, mini: true }
  : { side: 'R', x, y, len: 52, r1: 9, r2: 5, rest: Math.PI - 0.45, up: Math.PI + 0.4, mini: true });

export const mirrorFlipper = (f) => ({
  ...f, side: f.side === 'L' ? 'R' : 'L', x: mirrorX(f.x), rest: Math.PI - f.rest, up: Math.PI - f.up,
});

// Index of the flipper that mirrors flipper i, or -1. Main flippers pair with
// the other main flipper; extra flippers pair through a shared `pair` id.
export function flipperPartner(flippers, i) {
  const f = flippers[i];
  if (!f) return -1;
  if (f.mini && !f.pair) return -1;
  return flippers.findIndex((g, j) => j !== i && g.side !== f.side
    && (f.mini ? g.mini && g.pair === f.pair : !g.mini));
}

// Build every base part. `col` picks the neon color of each wall group.
function shell(add, col, base, phys) {
  const sh = base.shell;
  const arc = shellArc(sh);
  const left = sh.cx - sh.rx, right = sh.cx + sh.rx;
  const outline = [[left, 1100], ...arc, [right, 1100]];
  add([[left, sh.bottom], ...arc, [right, sh.bottom]], { color: col.shell, r: 4, lw: 4 });

  // Plunger lane wall and one-way gate at its top
  add([[base.lane.x, sh.bottom], [base.lane.x, base.lane.top]], { color: col.shell, r: 3 });
  add(base.gate, { color: C.cyan, oneWay: true, kind: 'gate', r: 3, lw: 2.5 });

  // Orbit inner walls and exit deflectors
  for (const o of base.orbits) add(o.pts, { color: col.orbit, r: 4 });
  for (const d of base.deflectors) add(d, { color: col.orbit, e: 0.55 });

  // Inlane / outlane guides
  for (const g of base.guides) add(g, { color: col.guide });

  // Slingshots (drawn separately; physics only here)
  const slings = base.slings.filter((s) => s.enabled).map(({ pts: [a, b, c] }) => ({ a, b, c, flashAt: -9 }));
  slings.forEach((s, i) => {
    add([s.a, s.b, s.c], { hidden: true, e: 0.4 });
    add([s.a, s.c], { hidden: true, kind: 'sling', ref: i, e: 0.5 });
  });

  const flippers = base.flippers.map((f) => ({ ...f }));
  const laneX = base.lane.x, laneRight = right;
  const plunger = { x: (laneX + laneRight) / 2, restY: base.plunger.restY, travel: base.plunger.travel, x0: laneX + 2, x1: laneRight - 2 };
  return { outline, slings, flippers, plunger, laneX, laneRight };
}

// Top rollover lanes between posts; returns the rollover lights.
function rolloverLanes(add, posts, y, color) {
  for (const x of posts) add([[x, y], [x, y + 50]], { color, r: 4 });
  return posts.slice(1).map((x, i) => ({ x: (posts[i] + x) / 2, y: y + 25, lit: false }));
}

// Stand-up targets spelling `word`, centered across the top of the field.
function targetBank(add, word, xs, y) {
  const targets = [...word].map((letter, i) => ({ x: xs[i], y, w: 24, letter, lit: false, flashAt: -9 }));
  targets.forEach((t, i) =>
    // slightly peaked so a ball can't balance on top
    add([[t.x - t.w / 2, t.y + 3], [t.x, t.y - 3], [t.x + t.w / 2, t.y + 3]], { hidden: true, kind: 'target', ref: i, r: 5, e: 0.35 }),
  );
  return targets;
}

export const MAX_SPINNERS = 6;

function sensorsFor(rollovers, spinners, orbits) {
  return [
    ...rollovers.map((r, i) => ({ type: 'rollover', ref: i, x: r.x, y: r.y, r: 13, inside: false })),
    ...orbits.map((o, i) => ({ type: 'orbit', side: i ? 'R' : 'L', x: o.sensor.x, y: o.sensor.y, r: 20, inside: false })),
    ...spinners.map((sp, i) => ({ type: 'spinner', ref: i, x: sp.x, y: sp.y, r: 20, inside: false })),
  ];
}

// ---------------------------------------------------------------------------
// Tables are plain data ("specs") so the editor can create, save, export and
// import them. buildFromSpec() turns a spec into the runtime table object.

export const THEMES = {
  nebula: {
    label: 'Nebula',
    bg: ['#1c0a45', '#0d0428', '#05010f'],
    nebula: [[150, 300, 260, '255,43,214'], [430, 620, 300, '0,240,255'], [250, 900, 220, '138,92,255']],
    grid: 'rgba(138,92,255,0.13)',
    bumper: C.cyan, bumperRGB: '0,240,255', core: C.mag, logo: C.mag, sub: C.cyan,
  },
  pulsar: {
    label: 'Pulsar',
    bg: ['#06304a', '#041a33', '#05010f'],
    nebula: [[420, 280, 280, '0,240,255'], [130, 640, 300, '166,255,0'], [330, 920, 240, '255,43,214']],
    grid: 'rgba(0,240,255,0.10)',
    bumper: C.mag, bumperRGB: '255,43,214', core: C.amber, logo: C.cyan, sub: C.lime,
  },
  ember: {
    label: 'Ember',
    bg: ['#4a1406', '#2a0a10', '#05010f'],
    nebula: [[160, 320, 280, '255,184,0'], [420, 640, 300, '255,43,214'], [260, 920, 220, '255,120,40']],
    grid: 'rgba(255,184,0,0.10)',
    bumper: C.amber, bumperRGB: '255,184,0', core: C.mag, logo: C.amber, sub: C.mag,
  },
  toxic: {
    label: 'Toxic',
    bg: ['#163a06', '#0a2008', '#05010f'],
    nebula: [[400, 300, 280, '166,255,0'], [140, 620, 300, '0,240,255'], [320, 900, 240, '138,92,255']],
    grid: 'rgba(166,255,0,0.10)',
    bumper: C.lime, bumperRGB: '166,255,0', core: C.violet, logo: C.lime, sub: C.cyan,
  },
};

export const SPEC_FORMAT = 'neon-pinball-table';
export const SPEC_VERSION = 2;

// Version 1 specs picked the spinner / mini flipper side; these are migrated
// into the base layout by normalizeSpec().
const SPINNER_X = { L: 47, R: 512 };
const MINI_FILLER = { R: [[540, 606], [516, 633]], L: [[20, 606], [44, 633]] };
const MINI_AT = { R: [510, 640], L: [50, 640] };

// Evenly spaced x positions centred on the playfield (x = 280).
export const spread = (n, gap) => Array.from({ length: n }, (_, i) => Math.round(280 + (i - (n - 1) / 2) * gap));
export const targetGap = (n) => (n <= 1 ? 0 : Math.min(62, 300 / (n - 1)));

export const tableName = (spec) => `${spec.main} ${spec.sub}`.trim();

export function buildFromSpec(spec) {
  const physics = { ...PHYSICS_DEFAULT, ...spec.physics };
  const base = spec.base ?? BASE_DEFAULT;
  const { walls, paths, add } = builder(physics.wallBounce);
  const col = {};
  for (const k of ['shell', 'orbit', 'guide', 'lanes']) col[k] = C[spec.colors[k]];
  const parts = shell(add, col, base, physics);
  for (const w of spec.walls) add(w.pts, { color: C[w.color], r: w.r ?? 3, lw: w.lw ?? 3, e: w.e ?? 0.45 });
  const rollovers = rolloverLanes(add, spec.lanePosts, base.topLanes.y, col.lanes);
  const targets = targetBank(add, spec.targets.word, spec.targets.xs, spec.targets.y);
  const bumpers = spec.bumpers.map((b) => ({ x: b.x, y: b.y, r: b.r, flashAt: -9 }));
  const spinners = base.spinners.map((sp) => ({ x: sp.x, y: sp.y, angle: 0, spin: 0, acc: 0 }));
  const titleSize = spec.titleSize ?? Math.min(120, Math.floor(560 / Math.max(1, spec.main.length)));
  const logoSize = spec.logoSize ?? Math.round(titleSize * 0.54);
  const spaced = [...spec.sub].join(' ');
  return {
    id: spec.id,
    name: tableName(spec),
    custom: !!spec.custom,
    spec,
    title: [spec.main, spaced, titleSize],
    logo: [spec.main, spaced, logoSize],
    theme: THEMES[spec.theme] ?? THEMES.nebula,
    physics,
    inserts: base.inserts,
    ...parts, walls, paths, targets, bumpers, rollovers, spinners, sensors: sensorsFor(rollovers, spinners, base.orbits),
  };
}

// ---------- validation (used for localStorage and imported files) ----------
const num = (v, lo, hi, d, prec = 10) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * prec) / prec)) : d;
};
const ang = (v, d) => num(v, -2 * Math.PI, 3 * Math.PI, d, 1e6);
const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
const word = (v, max, d) => {
  const s = String(v ?? '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim().slice(0, max);
  return s || d;
};
const COLOR_KEYS = Object.keys(C).filter((k) => k !== 'bg');
const DEFAULT_COLORS = { shell: 'violet', orbit: 'amber', guide: 'cyan', lanes: 'lime' };
const clone = (o) => JSON.parse(JSON.stringify(o));

const pt = (p, d) => (Array.isArray(p) ? [num(p[0], 0, 600, d[0]), num(p[1], 0, 1130, d[1])] : [...d]);
const xy = (p, d) => ({ x: num(p?.x, 0, 600, d.x), y: num(p?.y, 0, 1130, d.y) });
// A polyline: keeps the default's point count when `fixed`, else 2..32 points.
function poly(v, d, fixed = false) {
  if (!Array.isArray(v)) return clone(d);
  const pts = v.slice(0, fixed ? d.length : 32).filter(Array.isArray).map((p, i) => pt(p, d[Math.min(i, d.length - 1)]));
  if (fixed ? pts.length !== d.length : pts.length < 2) return clone(d);
  return pts;
}
const pair = (v, d, fn) => d.map((dd, i) => fn(Array.isArray(v) ? v[i] : undefined, dd));

function normalizeFlipper(f) {
  const side = pick(f?.side, ['L', 'R'], 'L');
  const d = BASE_DEFAULT.flippers[side === 'L' ? 0 : 1];
  const r1 = num(f?.r1, 4, 20, d.r1);
  const out = {
    side,
    x: num(f?.x, 0, 600, d.x), y: num(f?.y, 100, 1120, d.y),
    len: num(f?.len, 30, 110, d.len), r1, r2: num(f?.r2, 2, r1, Math.min(r1, d.r2)),
    rest: ang(f?.rest, d.rest), up: ang(f?.up, d.up),
  };
  if (f?.mini) {
    out.mini = true;
    const pair = Math.round(Number(f.pair));
    if (pair >= 1 && pair <= 999) out.pair = pair;
  }
  return out;
}

export function normalizeBase(raw) {
  const D = BASE_DEFAULT;
  const r = raw && typeof raw === 'object' ? raw : {};
  const cx = num(r.shell?.cx, 100, 500, D.shell.cx);
  const shellOut = {
    cx,
    cy: num(r.shell?.cy, 60, 900, D.shell.cy),
    rx: num(r.shell?.rx, 60, Math.min(cx, 600 - cx), Math.min(D.shell.rx, cx, 600 - cx)),
    ry: num(r.shell?.ry, 20, 600, D.shell.ry),
    bottom: num(r.shell?.bottom, 1100, 1130, D.shell.bottom),
  };
  return {
    shell: shellOut,
    lane: { x: num(r.lane?.x, 200, 590, D.lane.x), top: num(r.lane?.top, 40, 1000, D.lane.top) },
    gate: poly(r.gate, D.gate, true),
    orbits: pair(r.orbits, D.orbits, (o, d) => ({ pts: poly(o?.pts, d.pts), sensor: xy(o?.sensor, d.sensor) })),
    deflectors: pair(r.deflectors, D.deflectors, (v, d) => poly(v, d)),
    guides: pair(r.guides, D.guides, (v, d) => poly(v, d)),
    slings: pair(r.slings, D.slings, (s, d) => ({ pts: poly(s?.pts, d.pts, true), enabled: s?.enabled ?? true ? true : false })),
    flippers: (Array.isArray(r.flippers) ? r.flippers : D.flippers).slice(0, 4).map(normalizeFlipper),
    plunger: { restY: num(r.plunger?.restY, 900, 1090, D.plunger.restY), travel: num(r.plunger?.travel, 10, 80, D.plunger.travel) },
    // `spinner` (a single point) is the early v2 form of `spinners`
    spinners: (Array.isArray(r.spinners) ? r.spinners : r.spinner ? [r.spinner] : D.spinners)
      .slice(0, MAX_SPINNERS).map((sp) => xy(sp, D.spinners[0])),
    topLanes: { y: num(r.topLanes?.y, 20, 900, D.topLanes.y) },
    inserts: {
      logo: xy(r.inserts?.logo, D.inserts.logo),
      mult: xy(r.inserts?.mult, D.inserts.mult),
      shootAgain: xy(r.inserts?.shootAgain, D.inserts.shootAgain),
    },
  };
}

export function normalizePhysics(raw) {
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(PHYSICS_RANGES)) out[k] = num(raw?.[k], lo, hi, PHYSICS_DEFAULT[k], 100);
  out.launchMax = Math.max(out.launchMax, out.launchMin);
  return out;
}

const normalizeWall = (w) => {
  const pts = (Array.isArray(w?.pts) ? w.pts : []).slice(0, 32)
    .filter((p) => Array.isArray(p))
    .map(([x, y]) => [num(x, 0, 600, 280), num(y, 20, 1130, 600)]);
  if (pts.length < 2) return [];
  return [{ pts, color: pick(w.color, COLOR_KEYS, 'violet'), r: num(w.r, 2, 12, 3), lw: num(w.lw, 1, 8, 3), e: num(w.e, 0, 1.2, 0.45) }];
};

// Returns a clean spec or throws an Error describing what is wrong.
export function normalizeSpec(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('not a table object');
  if (raw.format !== undefined && raw.format !== SPEC_FORMAT) throw new Error(`unknown format "${raw.format}"`);
  if (!Array.isArray(raw.bumpers) || !raw.targets || !Array.isArray(raw.lanePosts)) throw new Error('missing bumpers, targets or lanePosts');
  const colors = {};
  for (const k of Object.keys(DEFAULT_COLORS)) colors[k] = pick(raw.colors?.[k], COLOR_KEYS, DEFAULT_COLORS[k]);
  const tw = word(raw.targets.word, 7, 'NEON').replace(/ /g, '');
  const xs = Array.isArray(raw.targets.xs) && raw.targets.xs.length === tw.length
    ? raw.targets.xs.map((x) => num(x, 20, 580, 280))
    : spread(tw.length, targetGap(tw.length));
  const posts = raw.lanePosts.slice(0, 8).map((x) => num(x, 20, 580, 280)).sort((a, b) => a - b);
  if (posts.length < 2) throw new Error('need at least 2 lane posts');

  // Version 1 → 2: the spinner / mini flipper sides become base geometry.
  let rawBase = raw.base, legacyWalls = [];
  if (!rawBase || typeof rawBase !== 'object') {
    rawBase = clone(BASE_DEFAULT);
    rawBase.spinners = [{ x: SPINNER_X[pick(raw.spinner, ['L', 'R'], 'L')], y: 320 }];
    const mini = pick(raw.mini, ['L', 'R'], null);
    if (mini) {
      rawBase.flippers.push(miniFlipper(mini, ...MINI_AT[mini]));
      legacyWalls = [{ pts: MINI_FILLER[mini], color: colors.orbit, r: 3, lw: 3, e: 0.4 }];
    }
  }

  const spec = {
    format: SPEC_FORMAT,
    version: SPEC_VERSION,
    id: String(raw.id ?? '').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || newId(),
    main: word(raw.main, 10, 'NEW'),
    sub: word(raw.sub, 12, ''),
    theme: pick(raw.theme, Object.keys(THEMES), 'nebula'),
    colors,
    lanePosts: posts,
    targets: { word: tw, xs, y: num(raw.targets.y, 20, 1100, 245) },
    bumpers: raw.bumpers.slice(0, 12).map((b) => ({ x: num(b?.x, 0, 600, 280), y: num(b?.y, 20, 1100, 400), r: num(b?.r, 12, 45, 25) })),
    walls: [...legacyWalls, ...(Array.isArray(raw.walls) ? raw.walls : [])].slice(0, 40).flatMap(normalizeWall),
    base: normalizeBase(rawBase),
    physics: normalizePhysics(raw.physics),
  };
  if (raw.titleSize != null) spec.titleSize = num(raw.titleSize, 30, 140, 96);
  if (raw.logoSize != null) spec.logoSize = num(raw.logoSize, 20, 80, 52);
  if (raw.custom) spec.custom = true;
  return spec;
}

export const newId = () => 'custom-' + Math.random().toString(36).slice(2, 9);

// Table 1: Neon Nebula — three bumpers, a right-side mini flipper, N-E-O-N.
// Table 2: Pulsar Drift — four-bumper diamond, five P-U-L-S-E targets, four
// top lanes, a pair of mini flippers, spinner in the right orbit and a
// center post between the flippers.
// Nebula is written in the compact version 1 form (normalizeSpec() expands
// the base); Pulsar Drift is a full version 2 spec exported from the editor.
export const BUILTIN_SPECS = [
  {
    format: SPEC_FORMAT, version: 1,
    id: 'nebula', main: 'NEON', sub: 'NEBULA', titleSize: 120, logoSize: 64,
    theme: 'nebula',
    colors: { shell: 'violet', orbit: 'amber', guide: 'cyan', lanes: 'lime' },
    lanePosts: [190, 250, 310, 370],
    targets: { word: 'NEON', xs: [190, 250, 310, 370], y: 245 },
    bumpers: [{ x: 205, y: 370, r: 27 }, { x: 355, y: 370, r: 27 }, { x: 280, y: 460, r: 27 }],
    spinner: 'L', mini: 'R',
    walls: [],
  },
  {
    format: SPEC_FORMAT, version: 2,
    id: 'pulsar', main: 'PULSAR', sub: 'DRIFT', titleSize: 96, logoSize: 52,
    theme: 'pulsar',
    colors: { shell: 'cyan', orbit: 'mag', guide: 'violet', lanes: 'amber' },
    lanePosts: [160, 220, 280, 340, 400],
    targets: { word: 'PULSE', xs: [156, 218, 280, 342, 404], y: 245 },
    bumpers: [{ x: 280, y: 335, r: 24 }, { x: 198, y: 410, r: 24 }, { x: 362, y: 410, r: 24 }, { x: 280, y: 485, r: 24 }],
    walls: [{ pts: [[280, 1057], [280, 1061]], color: 'white', r: 6, lw: 4, e: 0.5 }],
    base: {
      shell: { cx: 300, cy: 230, rx: 280, ry: 200, bottom: 1120 },
      lane: { x: 540, top: 290 },
      gate: [[582, 236], [534, 290]],
      orbits: [
        { pts: [[75, 430], [75, 210]], sensor: { x: 47, y: 330 } },
        { pts: [[485, 430], [485, 210]], sensor: { x: 513, y: 330 } },
      ],
      deflectors: [[[20, 540], [42, 580]], [[540, 540], [518, 580]]],
      guides: [[[65, 690], [65, 840], [180, 980]], [[495, 690], [495, 840], [380, 980]]],
      slings: [
        { pts: [[106, 740], [106, 830], [163, 900]], enabled: true },
        { pts: [[454, 740], [454, 830], [397, 900]], enabled: true },
      ],
      flippers: [
        { side: 'L', x: 185, y: 990, len: 78, r1: 12, r2: 6, rest: 0.52, up: -0.52 },
        { side: 'R', x: 375, y: 990, len: 78, r1: 12, r2: 6, rest: 2.621593, up: 3.661593 },
        { side: 'L', x: 50, y: 590, len: 52, r1: 9, r2: 5, rest: 0.45, up: -0.4, mini: true, pair: 1 },
        { side: 'R', x: 510, y: 590, len: 52, r1: 9, r2: 5, rest: 2.691593, up: 3.541593, mini: true, pair: 1 },
      ],
      plunger: { restY: 1060, travel: 42 },
      spinners: [{ x: 512, y: 320 }],
      topLanes: { y: 95 },
      inserts: { logo: { x: 280, y: 590 }, mult: { x: 280, y: 690 }, shootAgain: { x: 280, y: 1075 } },
    },
    physics: { gravity: 1550, flipUp: 24, flipDown: 14, bumperKick: 620, slingKick: 560, launchMin: 850, launchMax: 2500, wallBounce: 0.45 },
  },
].map(normalizeSpec);

// ---------- table list (built-ins + saved custom tables) ----------
export const TABLES = BUILTIN_SPECS.map((spec) => ({ id: spec.id, name: tableName(spec), spec }));

// Replace the custom entries of TABLES in place (other modules hold the array).
export function setCustomTables(specs) {
  TABLES.length = BUILTIN_SPECS.length;
  for (const spec of specs) TABLES.push({ id: spec.id, name: tableName(spec), spec, custom: true });
}

export function buildTable(id = TABLES[0].id) {
  return buildFromSpec((TABLES.find((t) => t.id === id) ?? TABLES[0]).spec);
}
