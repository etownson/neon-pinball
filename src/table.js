// Table geometry. Every table shares a 600 x 1100 logical space, the outer
// shell, plunger lane and main flippers; the playfield in between differs.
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

function builder() {
  const walls = []; // physics segments (capsules)
  const paths = []; // render polylines
  const add = (pts, o = {}) => {
    const color = o.color ?? C.violet;
    const r = o.r ?? 3;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const w = { ax, ay, bx, by, r, e: o.e ?? 0.45, kind: o.kind ?? 'wall', ref: o.ref };
      if (o.oneWay) {
        // collide only from the left-hand side of a->b
        const nx = -(by - ay), ny = bx - ax, l = Math.hypot(nx, ny);
        w.oneWay = true; w.nx = nx / l; w.ny = ny / l;
      }
      walls.push(w);
    }
    if (!o.hidden) paths.push({ pts, color, w: o.lw ?? 3, kind: o.kind ?? 'wall' });
  };
  return { walls, paths, add };
}

// Parts every table shares. `col` picks the neon color of each wall group.
function shell(add, col) {
  // Outer shell with an elliptical top
  const arc = ellipseArc(300, 230, 280, 200, Math.PI, 2 * Math.PI, 56);
  const outline = [[20, 1100], ...arc, [580, 1100]];
  add([[20, 1120], ...arc, [580, 1120]], { color: col.shell, r: 4, lw: 4 });

  // Plunger lane wall and one-way gate at its top
  add([[540, 1120], [540, 290]], { color: col.shell, r: 3 });
  add([[582, 236], [534, 290]], { color: C.cyan, oneWay: true, kind: 'gate', r: 3, lw: 2.5 });

  // Orbit inner walls and exit deflectors
  add([[75, 480], [75, 260]], { color: col.orbit, r: 4 });
  add([[485, 480], [485, 260]], { color: col.orbit, r: 4 });
  add([[20, 540], [62, 590]], { color: col.orbit, e: 0.55 });
  add([[540, 540], [498, 590]], { color: col.orbit, e: 0.55 });

  // Inlane / outlane guides
  add([[65, 690], [65, 840], [180, 980]], { color: col.guide });
  add([[495, 690], [495, 840], [380, 980]], { color: col.guide });

  // Slingshots (drawn separately; physics only here)
  const slings = [
    // lower edge B->C runs parallel to the inlane guide, 38px clear of it
    { a: [106, 740], b: [106, 830], c: [163, 900], flashAt: -9 },
    { a: [454, 740], b: [454, 830], c: [397, 900], flashAt: -9 },
  ];
  slings.forEach((s, i) => {
    add([s.a, s.b, s.c], { hidden: true, e: 0.4 });
    add([s.a, s.c], { hidden: true, kind: 'sling', ref: i, e: 0.5 });
  });

  const flippers = [
    { side: 'L', x: 185, y: 990, len: 78, r1: 12, r2: 6, rest: 0.52, up: -0.52 },
    { side: 'R', x: 375, y: 990, len: 78, r1: 12, r2: 6, rest: Math.PI - 0.52, up: Math.PI + 0.52 },
  ];
  const plunger = { x: 560, restY: 1060, travel: 42, x0: 542, x1: 578 };
  return { outline, slings, flippers, plunger };
}

// Top rollover lanes between posts; returns the rollover lights.
function rolloverLanes(add, posts, color) {
  for (const x of posts) add([[x, 95], [x, 145]], { color, r: 4 });
  return posts.slice(1).map((x, i) => ({ x: (posts[i] + x) / 2, y: 120, lit: false }));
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

function sensorsFor(rollovers, spinner) {
  return [
    ...rollovers.map((r, i) => ({ type: 'rollover', ref: i, x: r.x, y: r.y, r: 13, inside: false })),
    { type: 'orbit', side: 'L', x: 47, y: 400, r: 20, inside: false },
    { type: 'orbit', side: 'R', x: 512, y: 400, r: 20, inside: false },
    { type: 'spinner', x: spinner.x, y: spinner.y, r: 20, inside: false },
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
export const SPEC_VERSION = 1;

// Where the spinner / mini flipper sit for each side.
const SPINNER_X = { L: 47, R: 512 };
const MINI = {
  R: { flipper: { side: 'R', x: 510, y: 640, len: 52, r1: 9, r2: 5, rest: Math.PI - 0.45, up: Math.PI + 0.4, mini: true }, filler: [[540, 606], [516, 633]] },
  L: { flipper: { side: 'L', x: 50, y: 640, len: 52, r1: 9, r2: 5, rest: 0.45, up: -0.4, mini: true }, filler: [[20, 606], [44, 633]] },
};

// Evenly spaced x positions centred on the playfield (x = 280).
export const spread = (n, gap) => Array.from({ length: n }, (_, i) => Math.round(280 + (i - (n - 1) / 2) * gap));
export const targetGap = (n) => (n <= 1 ? 0 : Math.min(62, 300 / (n - 1)));

// Table 1: Neon Nebula — three bumpers, a right-side mini flipper, N-E-O-N.
// Table 2: Pulsar Drift — four-bumper diamond, five P-U-L-S-E targets, four
// top lanes, a left-side mini flipper, spinner in the right orbit and a
// center post between the flippers.
export const BUILTIN_SPECS = [
  {
    format: SPEC_FORMAT, version: SPEC_VERSION,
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
    format: SPEC_FORMAT, version: SPEC_VERSION,
    id: 'pulsar', main: 'PULSAR', sub: 'DRIFT', titleSize: 96, logoSize: 52,
    theme: 'pulsar',
    colors: { shell: 'cyan', orbit: 'mag', guide: 'violet', lanes: 'amber' },
    lanePosts: [160, 220, 280, 340, 400],
    targets: { word: 'PULSE', xs: [156, 218, 280, 342, 404], y: 245 },
    bumpers: [{ x: 280, y: 335, r: 24 }, { x: 198, y: 410, r: 24 }, { x: 362, y: 410, r: 24 }, { x: 280, y: 485, r: 24 }],
    spinner: 'R', mini: 'L',
    walls: [{ pts: [[280, 1057], [280, 1061]], color: 'white', r: 6, lw: 4, e: 0.5 }],
  },
];

export const tableName = (spec) => `${spec.main} ${spec.sub}`.trim();

export function buildFromSpec(spec) {
  const { walls, paths, add } = builder();
  const col = {};
  for (const k of ['shell', 'orbit', 'guide', 'lanes']) col[k] = C[spec.colors[k]];
  const base = shell(add, col);
  if (spec.mini) {
    const m = MINI[spec.mini];
    add(m.filler, { color: col.orbit, e: 0.4 });
    base.flippers.push({ ...m.flipper });
  }
  for (const w of spec.walls) add(w.pts, { color: C[w.color], r: w.r ?? 3, lw: w.lw ?? 3, e: w.e ?? 0.45 });
  const rollovers = rolloverLanes(add, spec.lanePosts, col.lanes);
  const targets = targetBank(add, spec.targets.word, spec.targets.xs, spec.targets.y);
  const bumpers = spec.bumpers.map((b) => ({ x: b.x, y: b.y, r: b.r, flashAt: -9 }));
  const spinner = { x: SPINNER_X[spec.spinner], y: 320, angle: 0, spin: 0, acc: 0 };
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
    ...base, walls, paths, targets, bumpers, rollovers, spinner, sensors: sensorsFor(rollovers, spinner),
  };
}

// ---------- validation (used for localStorage and imported files) ----------
const num = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 10) / 10)) : d;
};
const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);
const word = (v, max, d) => {
  const s = String(v ?? '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim().slice(0, max);
  return s || d;
};
const COLOR_KEYS = Object.keys(C).filter((k) => k !== 'bg');

// Returns a clean spec or throws an Error describing what is wrong.
export function normalizeSpec(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('not a table object');
  if (raw.format !== undefined && raw.format !== SPEC_FORMAT) throw new Error(`unknown format "${raw.format}"`);
  if (!Array.isArray(raw.bumpers) || !raw.targets || !Array.isArray(raw.lanePosts)) throw new Error('missing bumpers, targets or lanePosts');
  const colors = {};
  const dc = BUILTIN_SPECS[0].colors;
  for (const k of Object.keys(dc)) colors[k] = pick(raw.colors?.[k], COLOR_KEYS, dc[k]);
  const tw = word(raw.targets.word, 7, 'NEON').replace(/ /g, '');
  let xs = Array.isArray(raw.targets.xs) && raw.targets.xs.length === tw.length
    ? raw.targets.xs.map((x) => num(x, 100, 460, 280))
    : spread(tw.length, targetGap(tw.length));
  const posts = raw.lanePosts.slice(0, 8).map((x) => num(x, 110, 450, 280)).sort((a, b) => a - b);
  if (posts.length < 2) throw new Error('need at least 2 lane posts');
  const spec = {
    format: SPEC_FORMAT,
    version: SPEC_VERSION,
    id: String(raw.id ?? '').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || newId(),
    main: word(raw.main, 10, 'NEW'),
    sub: word(raw.sub, 12, ''),
    theme: pick(raw.theme, Object.keys(THEMES), 'nebula'),
    colors,
    lanePosts: posts,
    targets: { word: tw, xs, y: num(raw.targets.y, 160, 900, 245) },
    bumpers: raw.bumpers.slice(0, 12).map((b) => ({ x: num(b?.x, 40, 520, 280), y: num(b?.y, 160, 960, 400), r: num(b?.r, 12, 45, 25) })),
    spinner: pick(raw.spinner, ['L', 'R'], 'L'),
    mini: pick(raw.mini, ['L', 'R', null], null),
    walls: (Array.isArray(raw.walls) ? raw.walls : []).slice(0, 40).flatMap((w) => {
      const pts = (Array.isArray(w?.pts) ? w.pts : []).slice(0, 32)
        .filter((p) => Array.isArray(p))
        .map(([x, y]) => [num(x, 20, 540, 280), num(y, 60, 1110, 600)]);
      if (pts.length < 2) return [];
      return [{ pts, color: pick(w.color, COLOR_KEYS, 'violet'), r: num(w.r, 2, 12, 3), lw: num(w.lw, 1, 8, 3), e: num(w.e, 0, 1.2, 0.45) }];
    }),
  };
  if (raw.titleSize != null) spec.titleSize = num(raw.titleSize, 30, 140, 96);
  if (raw.logoSize != null) spec.logoSize = num(raw.logoSize, 20, 80, 52);
  if (raw.custom) spec.custom = true;
  return spec;
}

export const newId = () => 'custom-' + Math.random().toString(36).slice(2, 9);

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
