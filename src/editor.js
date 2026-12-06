// Table editor: a DOM overlay with a top-down preview canvas. Custom tables
// autosave to localStorage; any table can be exported to / imported from JSON.
// Everything is editable: the playfield (bumpers, targets, lanes, walls) and
// the base (shell, plunger lane, gate, orbits, guides, slingshots, flippers,
// plunger, spinners, sensors, inserts), plus per-table physics.
import {
  buildFromSpec, normalizeSpec, TABLES, THEMES, COLORS as C, VW,
  spread, targetGap, newId, tableName, shellArc,
  BASE_DEFAULT, PHYSICS_DEFAULT, MAX_SPINNERS, PHYSICS_RANGES, mirrorX, mirrorFlipper, flipperPartner, miniFlipper,
} from './table.js';
import { saveCustom, exportFile, importFile } from './tablestore.js';

const VIEW_H = 1120;
const COLOR_KEYS = Object.keys(C).filter((k) => k !== 'bg');
const COLOR_LABEL = { mag: 'Magenta', cyan: 'Cyan', lime: 'Lime', amber: 'Amber', violet: 'Violet', white: 'White' };
const LANE_GAP = 60;
const MAX_FLIPPERS = 4;
const BALL_D = 22;
const DEG = 180 / Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clone = (o) => JSON.parse(JSON.stringify(o));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'table';
const clampPt = ([x, y]) => [clamp(x, 0, 600), clamp(y, 0, 1130)];

// Selection types whose geometry is a polyline of draggable points.
const POLY = new Set(['wall', 'gate', 'orbit', 'deflector', 'guide', 'sling']);
// Base parts that come as a left/right pair (index 0 = left, 1 = right).
const PAIRED = new Set(['orbit', 'deflector', 'guide', 'sling', 'sensor']);
const DELETABLE = new Set(['bumper', 'wall', 'flipper', 'spinner']);
const NO_RESET = new Set(['bumper', 'wall', 'targets', 'spinner']);
const INSERT_BOX = { logo: [160, 40, 60], mult: [100, 16, 16], shootAgain: [52, 10, 10] }; // half-width, up, down
const LABELS = {
  bumper: (i) => `Bumper ${i + 1}`, wall: (i) => `Wall ${i + 1}`, targets: () => 'Target bank — drag to move',
  lanes: () => 'Top lanes — drag to move', shell: () => 'Outer shell — drag the arc up/down, handles resize',
  lane: () => 'Plunger lane wall — drag sideways, handle sets the top', gate: () => 'Launch gate (one-way)',
  orbit: (i) => `${i ? 'Right' : 'Left'} orbit wall`, deflector: (i) => `${i ? 'Right' : 'Left'} orbit deflector`,
  guide: (i) => `${i ? 'Right' : 'Left'} inlane guide`, sling: (i) => `${i ? 'Right' : 'Left'} slingshot`,
  sensor: (i) => `${i ? 'Right' : 'Left'} orbit sensor`, spinner: (i) => `Spinner ${i + 1}`, plunger: () => 'Plunger — drag up/down',
  flipper: (i, s) => `${s.base.flippers[i].mini ? 'Extra' : 'Main'} flipper (${s.base.flippers[i].side === 'L' ? 'left' : 'right'} button)`,
  insert: (k) => ({ logo: 'Logo', mult: 'Multiplier lights', shootAgain: 'Shoot-again light' })[k],
};

function distToSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}
const nearPoly = (p, pts, tol) => pts.some((q, k) => k < pts.length - 1 && distToSeg(p.x, p.y, q, pts[k + 1]) < tol);
function inTri(p, [a, b, c]) {
  const s = (u, v) => (p.x - v[0]) * (u[1] - v[1]) - (u[0] - v[0]) * (p.y - v[1]);
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
const flipTip = (f) => [f.x + f.len * Math.cos(f.rest), f.y + f.len * Math.sin(f.rest)];
const shellPts = (sh) => [[sh.cx - sh.rx, sh.bottom], ...shellArc(sh), [sh.cx + sh.rx, sh.bottom]];

// Accessors for polyline parts.
function ptsOf(s, sel) {
  const B = s.base, i = sel.i;
  switch (sel.type) {
    case 'wall': return s.walls[i]?.pts;
    case 'gate': return B.gate;
    case 'orbit': return B.orbits[i].pts;
    case 'deflector': return B.deflectors[i];
    case 'guide': return B.guides[i];
    case 'sling': return B.slings[i].pts;
  }
  return null;
}
function setPts(s, sel, pts) {
  const B = s.base, i = sel.i;
  switch (sel.type) {
    case 'wall': s.walls[i].pts = pts; break;
    case 'gate': B.gate = pts; break;
    case 'orbit': B.orbits[i].pts = pts; break;
    case 'deflector': B.deflectors[i] = pts; break;
    case 'guide': B.guides[i] = pts; break;
    case 'sling': B.slings[i].pts = pts; break;
  }
}
function partnerOf(s, sel) {
  if (!sel) return null;
  if (PAIRED.has(sel.type)) return { type: sel.type, i: 1 - sel.i };
  if (sel.type === 'flipper') {
    const j = flipperPartner(s.base.flippers, sel.i);
    return j >= 0 ? { type: 'flipper', i: j } : null;
  }
  return null;
}

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids);
  return e;
};
const options = (pairs) => pairs.map(([v, label]) => el('option', { value: v }, label));

export class Editor {
  constructor({ game, input }) {
    this.game = game;
    this.input = input;
    this.isOpen = false;
    this.tool = 'select';
    this.snap = true;
    this.mirror = true;
    this.sel = null;       // { type, i } — see LABELS for the types
    this.drag = null;
    this.drawing = null;   // wall points being placed
    this.hover = null;     // cursor in table units
    this.undo = [];
    this.saveTimer = 0;
    this.buildDom();
    addEventListener('keydown', (e) => this.isOpen && this.onKey(e));
  }

  // ---------- open / close ----------
  get customSpecs() { return TABLES.filter((t) => t.custom).map((t) => t.spec); }

  open() {
    this.isOpen = true;
    this.input.suspended = true;
    this.input.keys.clear();
    this.root.hidden = false;
    this.select(this.game.tableId);
    this.resize();
  }

  close() {
    this.flushSave();
    this.cancelWall();
    this.isOpen = false;
    this.root.hidden = true;
    this.input.suspended = false;
    // pick up edits to (or deletion of) the table currently loaded in the game
    this.game.selectTable(this.game.tableId);
  }

  play() {
    this.flushSave();
    const id = this.spec.id;
    this.close();
    this.game.selectTable(id);
  }

  // ---------- table list ----------
  select(id) {
    this.flushSave();
    const t = TABLES.find((x) => x.id === id) ?? TABLES[0];
    this.spec = clone(t.spec);
    this.readOnly = !t.custom;
    this.sel = null;
    this.undo = [];
    this.cancelWall();
    this.refresh();
  }

  persist(specs, msg, warn = false) {
    const ok = saveCustom(specs);
    this.status(ok ? msg : 'Could not write to browser storage — export to keep your work', !ok || warn);
  }

  newTable(fromSpec) {
    const base = clone(fromSpec ?? TABLES[0].spec);
    const used = new Set(TABLES.map((t) => t.name));
    let main = fromSpec ? base.main : 'NEW', sub = fromSpec ? base.sub : 'TABLE', n = 2;
    while (used.has(tableName({ main, sub }))) sub = `${fromSpec ? base.sub : 'TABLE'} ${n++}`.slice(0, 12);
    const spec = normalizeSpec({
      ...base, id: newId(), main, sub, custom: true, titleSize: undefined, logoSize: undefined,
      ...(fromSpec ? {} : { bumpers: [{ x: 280, y: 400, r: 26 }], walls: [], base: undefined, physics: undefined }),
    });
    delete spec.titleSize; delete spec.logoSize;
    this.persist([...this.customSpecs, spec], `Created ${tableName(spec)}`);
    this.select(spec.id);
  }

  deleteTable() {
    if (this.readOnly) return;
    const name = tableName(this.spec);
    if (!confirm(`Delete "${name}" from this browser? Export it first if you want a copy.`)) return;
    clearTimeout(this.saveTimer); this.saveTimer = 0;
    const id = this.spec.id;
    try { localStorage.removeItem(`neonNebula.highScores.${id}.v1`); } catch { /* ignore */ }
    this.persist(this.customSpecs.filter((s) => s.id !== id), `Deleted ${name}`);
    this.select(TABLES[TABLES.length - 1].id);
  }

  // ---------- edits ----------
  change(fn, { snapshot = true } = {}) {
    if (this.readOnly) return;
    if (snapshot) this.pushUndo();
    fn(this.spec);
    this.dirty();
  }

  // Edit the selected part; with Mirror on, its left/right partner follows.
  editSel(fn, opts) {
    this.change((s) => { fn(s); this.mirrorSel(s); }, opts);
  }

  mirrorSel(s) {
    const sel = this.sel, p = this.mirror && partnerOf(s, sel);
    if (!p) return;
    const B = s.base;
    if (POLY.has(sel.type)) {
      setPts(s, p, ptsOf(s, sel).map(([x, y]) => [mirrorX(x), y]));
      if (sel.type === 'sling') B.slings[p.i].enabled = B.slings[sel.i].enabled;
    } else if (sel.type === 'sensor') {
      const q = B.orbits[sel.i].sensor;
      B.orbits[p.i].sensor = { x: mirrorX(q.x), y: q.y };
    } else if (sel.type === 'flipper') {
      B.flippers[p.i] = mirrorFlipper(B.flippers[sel.i]);
    }
  }

  pushUndo() {
    this.undo.push(JSON.stringify(this.spec));
    if (this.undo.length > 100) this.undo.shift();
  }

  undoLast() {
    const s = this.undo.pop();
    if (!s) return;
    this.spec = JSON.parse(s);
    this.sel = null;
    this.dirty();
  }

  dirty() {
    this.refresh();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 400);
    this.status('Unsaved changes…');
  }

  warnings(s) {
    const out = [];
    const laneW = s.base.shell.cx + s.base.shell.rx - s.base.lane.x;
    if (laneW < BALL_D + 4) out.push('the plunger lane is narrower than the ball');
    if (s.base.flippers.some((f) => f.x > s.base.lane.x)) out.push('a flipper sits in the plunger lane');
    if (!s.base.flippers.some((f) => f.side === 'L') || !s.base.flippers.some((f) => f.side === 'R')) out.push('one flipper button has no flipper');
    return out;
  }

  flushSave() {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    if (this.readOnly) return;
    let spec;
    try { spec = normalizeSpec({ ...this.spec, custom: true }); } catch (e) { this.status(`Not saved: ${e.message}`, true); return; }
    const list = this.customSpecs.map((s) => (s.id === spec.id ? spec : s));
    const w = this.warnings(spec);
    this.persist(list, w.length ? `Saved · check: ${w.join('; ')}` : 'Saved to this browser', w.length > 0);
  }

  // ---------- import / export ----------
  exportCurrent() {
    this.flushSave();
    exportFile([this.spec], `${slug(tableName(this.spec))}.pinball.json`);
    this.status(`Exported ${tableName(this.spec)}`);
  }

  exportAll() {
    this.flushSave();
    const specs = this.customSpecs;
    if (!specs.length) { this.status('No custom tables to export yet', true); return; }
    exportFile(specs, 'neon-pinball-tables.json');
    this.status(`Exported ${specs.length} table${specs.length > 1 ? 's' : ''}`);
  }

  async importFrom(file) {
    this.flushSave();
    let res;
    try { res = await importFile(file); } catch (e) { this.status(`Import failed: ${e.message}`, true); return; }
    const list = this.customSpecs;
    const builtinIds = new Set(TABLES.filter((t) => !t.custom).map((t) => t.id));
    for (const spec of res.specs) {
      const at = list.findIndex((s) => s.id === spec.id);
      if (builtinIds.has(spec.id)) spec.id = newId();
      else if (at >= 0) {
        if (confirm(`"${tableName(list[at])}" already exists. Replace it with the imported "${tableName(spec)}"?\n\nCancel keeps both.`)) {
          list[at] = spec;
          continue;
        }
        spec.id = newId();
      }
      list.push(spec);
    }
    const n = res.specs.length;
    const err = res.errors.length ? ` · skipped ${res.errors.length}: ${res.errors.join('; ')}` : '';
    if (n) {
      this.persist(list, `Imported ${n} table${n > 1 ? 's' : ''}${err}`);
      this.select(res.specs[0].id);
      if (err) this.status(`Imported ${n} table${n > 1 ? 's' : ''}${err}`, true);
    } else this.status(`Nothing imported${err}`, true);
  }

  // ---------- DOM ----------
  buildDom() {
    const f = (this.f = {});
    const field = (label, ctrl) => el('label', { class: 'ed-field' }, el('span', {}, label), ctrl);
    const colorSel = (key) => (f[`color_${key}`] = el('select', { onchange: (e) => this.change((s) => (s.colors[key] = e.target.value)) },
      ...options(COLOR_KEYS.map((k) => [k, COLOR_LABEL[k] ?? k]))));
    const btn = (label, onclick, cls = '') => el('button', { type: 'button', class: cls, onclick }, label);
    // A slider that edits the selection: one undo step per drag.
    const slider = (min, max, step, apply) => el('input', { type: 'range', min, max, step, onpointerdown: () => this.pushUndo(),
      onkeydown: () => this.pushUndo(), oninput: (e) => this.editSel((s) => apply(s, +e.target.value), { snapshot: false }) });
    const numIn = (min, max, apply) => el('input', { type: 'number', min, max, step: 1,
      onchange: (e) => Number.isFinite(+e.target.value) && this.editSel((s) => apply(s, +e.target.value)) });

    f.list = el('select', { class: 'ed-list', onchange: (e) => this.select(e.target.value) });
    f.main = el('input', { maxlength: 10, oninput: (e) => this.change((s) => (s.main = e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, '') || 'NEW')) });
    f.sub = el('input', { maxlength: 12, oninput: (e) => this.change((s) => (s.sub = e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, ''))) });
    f.theme = el('select', { onchange: (e) => this.change((s) => (s.theme = e.target.value)) },
      ...options(Object.entries(THEMES).map(([k, t]) => [k, t.label])));
    f.word = el('input', { maxlength: 7, oninput: (e) => this.setWord(e.target.value) });
    f.lanes = el('input', { type: 'number', min: 1, max: 5, onchange: (e) => this.setLanes(+e.target.value) });

    f.tools = el('div', { class: 'ed-seg' },
      ...[['select', 'Select'], ['bumper', '+ Bumper'], ['wall', '+ Wall'], ['flipper', '+ Flipper'], ['spinner', '+ Spinner']].map(([t, label]) =>
        el('button', { type: 'button', 'data-tool': t, onclick: () => this.setTool(t) }, label)));
    f.snap = el('input', { type: 'checkbox', checked: true, onchange: (e) => (this.snap = e.target.checked) });
    f.mirror = el('input', { type: 'checkbox', checked: true, onchange: (e) => (this.mirror = e.target.checked) });

    // ----- inspector for the selected element -----
    const cur = (s) => s.walls[this.sel.i];
    const flip = (s) => s.base.flippers[this.sel.i];
    f.radius = slider(12, 45, 1, (s, v) => (s.bumpers[this.sel.i].r = v));
    f.wallColor = el('select', { onchange: (e) => this.change((s) => (cur(s).color = e.target.value)) },
      ...options(COLOR_KEYS.map((k) => [k, COLOR_LABEL[k] ?? k])));
    f.bounce = slider(0, 1.2, 0.05, (s, v) => (cur(s).e = v));
    f.thick = slider(2, 12, 1, (s, v) => { const w = cur(s); w.r = v; w.lw = Math.min(8, Math.max(2, v)); });
    f.bumperBox = el('div', { class: 'ed-insp' }, field('Radius', f.radius));
    f.wallBox = el('div', { class: 'ed-insp' }, field('Color', f.wallColor), field('Bounce', f.bounce), field('Thickness', f.thick));

    // Flipper angles are shown the same way for both sides: "rest" is the droop
    // below horizontal and "swing" how far it travels up.
    const setRest = (fl, deg) => {
      const swing = fl.up - fl.rest;
      fl.rest = fl.side === 'L' ? deg / DEG : Math.PI - deg / DEG;
      fl.up = fl.rest + swing;
    };
    f.fLen = slider(30, 110, 1, (s, v) => (flip(s).len = v));
    f.fRest = slider(-60, 90, 1, (s, v) => setRest(flip(s), v));
    f.fSwing = slider(10, 120, 1, (s, v) => { const fl = flip(s); fl.up = fl.rest + (fl.side === 'L' ? -1 : 1) * v / DEG; });
    f.fR1 = slider(4, 20, 1, (s, v) => { const fl = flip(s); fl.r1 = v; fl.r2 = Math.min(fl.r2, v); });
    f.fR2 = slider(2, 20, 1, (s, v) => { const fl = flip(s); fl.r2 = Math.min(v, fl.r1); });
    f.fSide = el('select', { onchange: (e) => this.change((s) => {
      const fl = flip(s);
      if (fl.side === e.target.value) return;
      // flip it in place so it points the other way
      Object.assign(fl, { side: e.target.value, rest: Math.PI - fl.rest, up: Math.PI - fl.up });
    }) }, ...options([['L', 'Left button'], ['R', 'Right button']]));
    f.flipperBox = el('div', { class: 'ed-insp' }, field('Length', f.fLen),
      el('div', { class: 'ed-grid' }, field('Rest angle', f.fRest), field('Swing', f.fSwing),
        field('Base radius', f.fR1), field('Tip radius', f.fR2)), field('Button', f.fSide));

    f.slingOn = el('input', { type: 'checkbox', onchange: (e) => this.editSel((s) => (s.base.slings[this.sel.i].enabled = e.target.checked)) });
    f.slingBox = el('div', { class: 'ed-insp' }, el('label', { class: 'ed-check' }, f.slingOn, ' Enabled'));

    const shellNum = (k, min, max) => (f[`sh_${k}`] = numIn(min, max, (s, v) => {
      const sh = s.base.shell;
      sh[k] = v;
      sh.rx = clamp(sh.rx, 60, Math.min(sh.cx, 600 - sh.cx));
    }));
    f.shellBox = el('div', { class: 'ed-insp ed-grid' },
      field('Center x', shellNum('cx', 100, 500)), field('Arc center y', shellNum('cy', 60, 900)),
      field('Half width', shellNum('rx', 60, 300)), field('Arc height', shellNum('ry', 20, 600)));
    f.travel = slider(10, 80, 1, (s, v) => (s.base.plunger.travel = v));
    f.plungerBox = el('div', { class: 'ed-insp' }, field('Pull travel', f.travel));

    f.inspector = el('section', {}, el('h3', {}, 'Selection'), f.selLabel = el('p', { class: 'ed-hint' }),
      f.bumperBox, f.wallBox, f.flipperBox, f.slingBox, f.shellBox, f.plungerBox,
      el('div', { class: 'ed-row' },
        f.resetSel = btn('Reset to default', () => this.resetSel()),
        f.delSel = btn('Delete selected', () => this.deleteSel(), 'danger')));

    // ----- physics -----
    f.phys = {};
    const physRows = Object.entries(PHYSICS_RANGES).map(([k, [min, max, step, label]]) => {
      const val = el('b', {});
      const input = el('input', { type: 'range', min, max, step, onpointerdown: () => this.pushUndo(), onkeydown: () => this.pushUndo(),
        oninput: (e) => this.change((s) => {
          s.physics[k] = +e.target.value;
          if (k === 'launchMin') s.physics.launchMax = Math.max(s.physics.launchMax, s.physics.launchMin);
          if (k === 'launchMax') s.physics.launchMin = Math.min(s.physics.launchMax, s.physics.launchMin);
        }, { snapshot: false }) });
      f.phys[k] = { input, val };
      return el('label', { class: 'ed-field' }, el('span', { class: 'ed-val' }, label, val), input);
    });

    f.file = el('input', { type: 'file', accept: '.json,application/json', hidden: true,
      onchange: (e) => { const file = e.target.files[0]; e.target.value = ''; if (file) this.importFrom(file); } });
    f.status = el('p', { class: 'ed-status', role: 'status' });
    f.ro = el('p', { class: 'ed-ro' }, 'Built-in table — duplicate it to make an editable copy.');

    f.editable = el('div', {},
      el('section', {}, el('h3', {}, 'Details'),
        field('Title', f.main), field('Subtitle', f.sub), field('Theme', f.theme),
        el('div', { class: 'ed-grid' }, field('Shell', colorSel('shell')), field('Orbits', colorSel('orbit')),
          field('Guides', colorSel('guide')), field('Lanes', colorSel('lanes')))),
      el('section', {}, el('h3', {}, 'Playfield'),
        el('div', { class: 'ed-grid' }, field('Target word', f.word), field('Top lanes', f.lanes))),
      el('section', {}, el('h3', {}, 'Tools'), f.tools,
        el('label', { class: 'ed-check' }, f.snap, ' Snap to 10px grid'),
        el('label', { class: 'ed-check' }, f.mirror, ' Mirror left/right pairs'),
        el('p', { class: 'ed-hint' }, 'Drag anything on the table: bumpers, targets, lanes, walls and their points, '
          + 'the shell, plunger lane, gate, orbits, guides, slingshots, flippers (handle at the tip sets angle and length), '
          + 'plunger, spinners, orbit sensors and the logo / lights. Wall tool: click to add points, double-click or Enter to finish. '
          + 'Delete removes, ⌘/Ctrl+Z undoes.')),
      f.inspector,
      el('section', {}, el('h3', {}, 'Physics'), ...physRows,
        el('div', { class: 'ed-row' }, btn('Reset physics', () => this.change((s) => (s.physics = { ...PHYSICS_DEFAULT }))))),
      el('section', {}, el('h3', {}, 'Base table'),
        el('p', { class: 'ed-hint' }, 'Puts the shell, lanes, orbits, guides, slingshots, flippers, plunger, spinners and lights back to the classic layout.'),
        el('div', { class: 'ed-row' }, btn('Reset base to default', () => { this.sel = null; this.change((s) => (s.base = clone(BASE_DEFAULT))); }))));

    const side = el('aside', { class: 'ed-side' },
      el('header', {}, el('h2', {}, 'TABLE EDITOR'), btn('✕', () => this.close(), 'ed-x')),
      el('section', {}, f.list,
        el('div', { class: 'ed-row' }, btn('New', () => this.newTable()), btn('Duplicate', () => this.newTable(this.spec)),
          f.delTable = btn('Delete', () => this.deleteTable(), 'danger'))),
      f.ro, f.editable,
      el('section', {}, el('h3', {}, 'Files'),
        el('div', { class: 'ed-row' }, btn('Export table', () => this.exportCurrent()), btn('Export all', () => this.exportAll())),
        el('div', { class: 'ed-row' }, btn('Import…', () => f.file.click())), f.file),
      el('footer', {}, f.status, el('div', { class: 'ed-row' }, btn('▶ Play this table', () => this.play(), 'primary'))));

    this.canvas = el('canvas', { class: 'ed-canvas' });
    this.ctx = this.canvas.getContext('2d');
    const stage = el('main', { class: 'ed-stage' }, this.canvas);
    this.root = el('div', { id: 'editor', hidden: true }, side, stage);
    document.body.append(this.root);

    new ResizeObserver(() => this.isOpen && this.resize()).observe(stage);
    this.canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onUp(e));
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    this.canvas.addEventListener('dblclick', () => this.finishWall());
  }

  refresh() {
    const f = this.f, s = this.spec;
    f.list.replaceChildren(
      el('optgroup', { label: 'Built-in' }, ...TABLES.filter((t) => !t.custom).map((t) => el('option', { value: t.id }, t.name))),
      el('optgroup', { label: 'My tables' }, ...TABLES.filter((t) => t.custom).map((t) =>
        el('option', { value: t.id }, t.id === s.id ? tableName(s) : t.name))));
    f.list.value = s.id;
    f.ro.hidden = !this.readOnly;
    f.delTable.disabled = this.readOnly;
    f.editable.querySelectorAll('input, select, button').forEach((x) => (x.disabled = this.readOnly));
    const setIfIdle = (input, v) => { if (document.activeElement !== input) input.value = v; };
    setIfIdle(f.main, s.main); setIfIdle(f.sub, s.sub); setIfIdle(f.word, s.targets.word);
    f.theme.value = s.theme;
    for (const k of ['shell', 'orbit', 'guide', 'lanes']) f[`color_${k}`].value = s.colors[k];
    f.lanes.value = s.lanePosts.length - 1;
    f.tools.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool));
    for (const [k, { input, val }] of Object.entries(f.phys)) {
      const v = s.physics[k] ?? PHYSICS_DEFAULT[k];
      input.value = v;
      val.textContent = Number.isInteger(v) ? v : v.toFixed(2);
    }

    const sel = this.sel, t = sel?.type;
    f.inspector.hidden = !sel || this.readOnly;
    f.bumperBox.hidden = t !== 'bumper';
    f.wallBox.hidden = t !== 'wall';
    f.flipperBox.hidden = t !== 'flipper';
    f.slingBox.hidden = t !== 'sling';
    f.shellBox.hidden = t !== 'shell';
    f.plungerBox.hidden = t !== 'plunger';
    f.delSel.hidden = !DELETABLE.has(t);
    f.resetSel.hidden = !sel || NO_RESET.has(t);
    if (sel) f.selLabel.textContent = LABELS[t](sel.i, s);
    if (t === 'bumper') f.radius.value = s.bumpers[sel.i].r;
    else if (t === 'wall') {
      const w = s.walls[sel.i];
      f.selLabel.textContent += ` · ${w.pts.length} points`;
      f.wallColor.value = w.color; f.bounce.value = w.e ?? 0.45; f.thick.value = w.r ?? 3;
    } else if (t === 'flipper') {
      const fl = s.base.flippers[sel.i];
      f.fLen.value = fl.len;
      f.fRest.value = Math.round((fl.side === 'L' ? fl.rest : Math.PI - fl.rest) * DEG);
      f.fSwing.value = Math.round(Math.abs(fl.up - fl.rest) * DEG);
      f.fR1.value = fl.r1; f.fR2.value = fl.r2; f.fSide.value = fl.side;
    } else if (t === 'sling') f.slingOn.checked = s.base.slings[sel.i].enabled;
    else if (t === 'shell') for (const k of ['cx', 'cy', 'rx', 'ry']) setIfIdle(f[`sh_${k}`], s.base.shell[k]);
    else if (t === 'plunger') f.travel.value = s.base.plunger.travel;
    this.built = buildFromSpec(s);
    this.draw();
  }

  status(msg, warn = false) {
    this.f.status.textContent = msg;
    this.f.status.classList.toggle('warn', warn);
  }

  setTool(t) {
    this.cancelWall();
    this.tool = t;
    if (t !== 'select') this.sel = null;
    this.refresh();
  }

  setWord(v) {
    const w = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
    if (!w) return;
    this.change((s) => {
      const cx = s.targets.xs.reduce((a, b) => a + b, 0) / s.targets.xs.length;
      const xs = spread(w.length, targetGap(w.length));
      const span = xs[xs.length - 1] - xs[0];
      const dx = clamp(cx - 280, 20 - xs[0], 580 - xs[0] - span);
      s.targets = { word: w, xs: xs.map((x) => x + dx), y: s.targets.y };
    });
  }

  setLanes(n) {
    n = clamp(Math.round(n) || 1, 1, 5);
    this.change((s) => (s.lanePosts = spread(n + 1, LANE_GAP)));
  }

  deleteSel() {
    const sel = this.sel;
    if (!sel || !DELETABLE.has(sel.type)) return;
    const list = { bumper: (s) => s.bumpers, wall: (s) => s.walls, flipper: (s) => s.base.flippers, spinner: (s) => s.base.spinners }[sel.type];
    const p = this.mirror && sel.type === 'flipper' && partnerOf(this.spec, sel);
    const idx = p ? [sel.i, p.i].sort((a, b) => b - a) : [sel.i];
    this.sel = null; // clear first: change() refreshes, and the old index may be gone
    this.change((s) => idx.forEach((i) => list(s).splice(i, 1)));
    this.refresh();
  }

  // Put the selected base part (and with Mirror on, its partner) back to default.
  resetSel() {
    const sel = this.sel;
    if (!sel) return;
    const D = clone(BASE_DEFAULT);
    const reset = (s, { type, i }) => {
      const B = s.base;
      switch (type) {
        case 'shell': case 'lane': case 'gate': case 'plunger': B[type] = D[type]; break;
        case 'orbit': B.orbits[i].pts = D.orbits[i].pts; break;
        case 'sensor': B.orbits[i].sensor = D.orbits[i].sensor; break;
        case 'deflector': B.deflectors[i] = D.deflectors[i]; break;
        case 'guide': B.guides[i] = D.guides[i]; break;
        case 'sling': B.slings[i] = D.slings[i]; break;
        case 'insert': B.inserts[i] = D.inserts[i]; break;
        case 'lanes': B.topLanes = D.topLanes; s.lanePosts = spread(s.lanePosts.length, LANE_GAP); break;
        case 'flipper': {
          const fl = B.flippers[i];
          B.flippers[i] = fl.mini ? { ...miniFlipper(fl.side, fl.x, fl.y), ...(fl.pair && { pair: fl.pair }) } : D.flippers[fl.side === 'L' ? 0 : 1];
          break;
        }
      }
    };
    this.change((s) => {
      reset(s, sel);
      const p = this.mirror && partnerOf(s, sel);
      if (p) reset(s, p);
    });
  }

  // ---------- canvas interaction ----------
  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    const s = Math.min((r.width - 24) / VW, (r.height - 24) / VIEW_H);
    const w = VW * s, h = VIEW_H * s;
    Object.assign(this.canvas.style, { width: `${w}px`, height: `${h}px` });
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.scale = s * dpr;
    this.draw();
  }

  toTable(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * VW, y: ((e.clientY - r.top) / r.height) * VIEW_H };
  }

  snapP(p) {
    return this.snap ? { x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 } : { x: Math.round(p.x), y: Math.round(p.y) };
  }

  // Draggable handles of a selection: [{ x, y, h }].
  handles(sel) {
    if (!sel) return [];
    const s = this.spec, B = s.base;
    if (POLY.has(sel.type)) return (ptsOf(s, sel) ?? []).map(([x, y], h) => ({ x, y, h }));
    if (sel.type === 'shell') {
      const sh = B.shell;
      return [{ x: sh.cx, y: sh.cy - sh.ry, h: 'top' }, { x: sh.cx - sh.rx, y: sh.cy, h: 'left' }, { x: sh.cx + sh.rx, y: sh.cy, h: 'right' }];
    }
    if (sel.type === 'lane') return [{ x: B.lane.x, y: B.lane.top, h: 'top' }];
    if (sel.type === 'flipper' && B.flippers[sel.i]) { const [x, y] = flipTip(B.flippers[sel.i]); return [{ x, y, h: 'tip' }]; }
    return [];
  }

  hitTest(p) {
    const s = this.spec, B = s.base;
    const hd = this.handles(this.sel).find((q) => Math.hypot(p.x - q.x, p.y - q.y) < 10);
    if (hd) return { ...this.sel, h: hd.h };

    for (let i = B.flippers.length - 1; i >= 0; i--) {
      const fl = B.flippers[i];
      if (distToSeg(p.x, p.y, [fl.x, fl.y], flipTip(fl)) < fl.r1 + 4) return { type: 'flipper', i };
    }
    const P = this.built.plunger;
    if (p.x > P.x0 - 4 && p.x < P.x1 + 4 && Math.abs(p.y - P.restY) < 12) return { type: 'plunger' };
    for (let i = B.spinners.length - 1; i >= 0; i--) {
      const sp = B.spinners[i];
      if (Math.abs(p.x - sp.x) < 26 && Math.abs(p.y - sp.y) < 10) return { type: 'spinner', i };
    }
    for (let i = s.bumpers.length - 1; i >= 0; i--) {
      const b = s.bumpers[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + 4) return { type: 'bumper', i };
    }
    const xs = s.targets.xs;
    if (p.x > xs[0] - 18 && p.x < xs[xs.length - 1] + 18 && p.y > s.targets.y - 14 && p.y < s.targets.y + 34) return { type: 'targets' };
    const lp = s.lanePosts, ly = B.topLanes.y;
    if (p.x > lp[0] - 10 && p.x < lp[lp.length - 1] + 10 && p.y > ly - 6 && p.y < ly + 56) return { type: 'lanes' };
    for (let i = s.walls.length - 1; i >= 0; i--) if (nearPoly(p, s.walls[i].pts, 9)) return { type: 'wall', i };
    for (let i = 0; i < 2; i++) {
      const pts = B.slings[i].pts;
      if (inTri(p, pts) || nearPoly(p, [...pts, pts[0]], 8)) return { type: 'sling', i };
    }
    for (let i = 0; i < 2; i++) {
      const q = B.orbits[i].sensor;
      if (Math.hypot(p.x - q.x, p.y - q.y) < 16) return { type: 'sensor', i };
    }
    if (nearPoly(p, B.gate, 9)) return { type: 'gate' };
    for (const type of ['orbit', 'deflector', 'guide']) {
      for (let i = 0; i < 2; i++) if (nearPoly(p, ptsOf(s, { type, i }), 9)) return { type, i };
    }
    if (distToSeg(p.x, p.y, [B.lane.x, B.shell.bottom], [B.lane.x, B.lane.top]) < 9) return { type: 'lane' };
    if (nearPoly(p, shellPts(B.shell), 10)) return { type: 'shell' };
    for (const k of ['mult', 'shootAgain', 'logo']) {
      const q = B.inserts[k], [hw, up, dn] = INSERT_BOX[k];
      if (Math.abs(p.x - q.x) < hw && p.y > q.y - up && p.y < q.y + dn) return { type: 'insert', i: k };
    }
    return null;
  }

  onDown(e) {
    if (this.readOnly) return;
    const p = this.toTable(e);
    const sp = this.snapP(p);
    if (this.tool === 'wall') {
      if (!this.drawing) this.drawing = [];
      const last = this.drawing[this.drawing.length - 1];
      if (!last || Math.hypot(last[0] - sp.x, last[1] - sp.y) > 3) this.drawing.push(clampPt([sp.x, sp.y]));
      this.draw();
      return;
    }
    if (this.tool === 'bumper') {
      this.change((s) => s.bumpers.push({ x: clamp(sp.x, 0, 600), y: clamp(sp.y, 20, 1100), r: 25 }));
      this.sel = { type: 'bumper', i: this.spec.bumpers.length - 1 };
      this.tool = 'select';
      this.refresh();
      return;
    }
    if (this.tool === 'flipper') {
      const room = MAX_FLIPPERS - this.spec.base.flippers.length;
      if (room <= 0) { this.status(`A table can have at most ${MAX_FLIPPERS} flippers`, true); return; }
      const fl = miniFlipper(sp.x < 280 ? 'L' : 'R', clamp(sp.x, 0, 600), clamp(sp.y, 100, 1120));
      // With Mirror on, add a linked pair (unless the click is on the center line).
      const wantPair = this.mirror && Math.abs(sp.x - 280) > 15;
      const pair = wantPair && room >= 2;
      this.change((s) => {
        if (pair) {
          fl.pair = 1 + Math.max(0, ...s.base.flippers.map((f) => f.pair || 0));
          s.base.flippers.push(fl, mirrorFlipper(fl));
        } else s.base.flippers.push(fl);
      });
      this.sel = { type: 'flipper', i: this.spec.base.flippers.length - (pair ? 2 : 1) };
      if (wantPair && !pair) this.status(`Added one flipper: no room for its mirror (max ${MAX_FLIPPERS})`, true);
      this.tool = 'select';
      this.refresh();
      return;
    }
    if (this.tool === 'spinner') {
      if (this.spec.base.spinners.length >= MAX_SPINNERS) { this.status(`A table can have at most ${MAX_SPINNERS} spinners`, true); return; }
      this.change((s) => s.base.spinners.push({ x: clamp(sp.x, 0, 600), y: clamp(sp.y, 0, 1130) }));
      this.sel = { type: 'spinner', i: this.spec.base.spinners.length - 1 };
      this.tool = 'select';
      this.refresh();
      return;
    }
    const hit = this.hitTest(p);
    this.sel = hit && { type: hit.type, i: hit.i };
    if (hit) {
      this.pushUndo();
      this.drag = { hit, start: p, orig: clone(this.spec), moved: false };
      this.canvas.setPointerCapture(e.pointerId);
    }
    this.refresh();
  }

  onMove(e) {
    const p = this.toTable(e);
    this.hover = this.snapP(p);
    const d = this.drag;
    if (!d) {
      this.canvas.style.cursor = this.readOnly ? 'default' : this.tool !== 'select' ? 'crosshair' : this.hitTest(p) ? 'move' : 'default';
      if (this.drawing || this.tool !== 'select') this.draw();
      return;
    }
    let dx = p.x - d.start.x, dy = p.y - d.start.y;
    if (this.snap) { dx = Math.round(dx / 10) * 10; dy = Math.round(dy / 10) * 10; }
    d.moved = true;
    this.applyDrag(this.spec, d.orig, d.hit, dx, dy);
    this.mirrorSel(this.spec);
    this.change(() => {}, { snapshot: false });
  }

  applyDrag(s, o, h, dx, dy) {
    const B = s.base, OB = o.base;
    const mv = ([x, y]) => clampPt([x + dx, y + dy]);
    const mvXY = (q) => { const [x, y] = mv([q.x, q.y]); return { x, y }; };
    switch (h.type) {
      case 'bumper': {
        const b = o.bumpers[h.i];
        s.bumpers[h.i] = { ...b, x: clamp(b.x + dx, 0, 600), y: clamp(b.y + dy, 20, 1100) };
        break;
      }
      case 'targets': {
        const xs = o.targets.xs, span = xs[xs.length - 1] - xs[0];
        const ddx = clamp(dx, 20 - xs[0], 580 - xs[0] - span);
        s.targets = { ...o.targets, xs: xs.map((x) => x + ddx), y: clamp(o.targets.y + dy, 20, 1100) };
        break;
      }
      case 'lanes': {
        const lp = o.lanePosts, ddx = clamp(dx, 20 - lp[0], 580 - lp[lp.length - 1]);
        s.lanePosts = lp.map((x) => x + ddx);
        B.topLanes.y = clamp(OB.topLanes.y + dy, 20, 900);
        break;
      }
      case 'shell': {
        const sh = OB.shell, left = sh.cx - sh.rx, right = sh.cx + sh.rx;
        if (h.h === 'top') B.shell.ry = clamp(sh.ry - dy, 20, 600);
        else if (h.h === 'left' || h.h === 'right') {
          const l = h.h === 'left' ? clamp(left + dx, 0, right - 120) : left;
          const r = h.h === 'right' ? clamp(right + dx, left + 120, 600) : right;
          B.shell.cx = (l + r) / 2; B.shell.rx = (r - l) / 2;
        } else B.shell.cy = clamp(sh.cy + dy, 60, 900);
        break;
      }
      case 'lane':
        if (h.h === 'top') B.lane.top = clamp(OB.lane.top + dy, 40, 1000);
        else B.lane.x = clamp(OB.lane.x + dx, 200, 590);
        break;
      case 'flipper': {
        const f = OB.flippers[h.i], fl = B.flippers[h.i];
        if (h.h === 'tip') {
          const [tx, ty] = flipTip(f);
          const vx = tx + dx - f.x, vy = ty + dy - f.y;
          let rest = Math.atan2(vy, vx);
          if (f.side === 'R' && rest < 0) rest += 2 * Math.PI;
          Object.assign(fl, { len: clamp(Math.round(Math.hypot(vx, vy)), 30, 110), rest, up: rest + (f.up - f.rest) });
        } else Object.assign(fl, { x: clamp(f.x + dx, 0, 600), y: clamp(f.y + dy, 100, 1120) });
        break;
      }
      case 'plunger': B.plunger.restY = clamp(OB.plunger.restY + dy, 900, 1090); break;
      case 'spinner': B.spinners[h.i] = mvXY(OB.spinners[h.i]); break;
      case 'sensor': B.orbits[h.i].sensor = mvXY(OB.orbits[h.i].sensor); break;
      case 'insert': B.inserts[h.i] = mvXY(OB.inserts[h.i]); break;
      default:
        if (POLY.has(h.type)) {
          const pts = ptsOf(o, h);
          setPts(s, h, h.h != null ? pts.map((q, k) => (k === h.h ? mv(q) : q)) : pts.map(mv));
        }
    }
  }

  onUp() {
    if (this.drag && !this.drag.moved) this.undo.pop(); // a click, not an edit
    this.drag = null;
  }

  finishWall() {
    const pts = this.drawing;
    this.drawing = null;
    if (!pts || pts.length < 2) { this.draw(); return; }
    this.change((s) => s.walls.push({ pts, color: 'violet', r: 3, lw: 3, e: 0.45 }));
    this.sel = { type: 'wall', i: this.spec.walls.length - 1 };
    this.tool = 'select';
    this.refresh();
  }

  cancelWall() { this.drawing = null; }

  onKey(e) {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); this.undoLast(); return; }
    if (typing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (this.drawing) { this.cancelWall(); this.draw(); } else if (this.sel) { this.sel = null; this.refresh(); } else this.close();
    } else if (e.key === 'Enter' && this.drawing) {
      e.preventDefault(); this.finishWall();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel && e.target.type !== 'range') {
      e.preventDefault(); this.deleteSel();
    }
  }

  // ---------- preview ----------
  draw() {
    if (!this.isOpen || !this.built || !this.scale) return;
    const c = this.ctx, T = this.built, th = T.theme, s = this.scale, S = this.spec, B = S.base;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(s, 0, 0, s, 0, 0);
    c.lineCap = c.lineJoin = 'round';

    // playfield
    c.save();
    c.beginPath(); T.outline.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
    c.clip();
    const g = c.createLinearGradient(0, 0, 0, 1100);
    g.addColorStop(0, th.bg[0]); g.addColorStop(0.55, th.bg[1]); g.addColorStop(1, th.bg[2]);
    c.fillStyle = g; c.fillRect(0, 0, VW, 1100);
    c.strokeStyle = th.grid; c.lineWidth = 1;
    for (let x = 0; x <= VW; x += 40) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 1100); c.stroke(); }
    for (let y = 0; y <= 1100; y += 40) { c.beginPath(); c.moveTo(0, y); c.lineTo(VW, y); c.stroke(); }
    c.restore();

    const line = (pts, color, w, alpha = 1) => {
      c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = w;
      c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
      c.globalAlpha = 1;
    };
    const circle = (x, y, r, stroke, w, fill) => {
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
      if (fill) { c.fillStyle = fill; c.fill(); }
      c.strokeStyle = stroke; c.lineWidth = w; c.stroke();
    };
    const label = (str, x, y, size, color) => {
      c.font = `italic 800 ${size}px "Avenir Next", system-ui, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(str, x, y);
    };

    // inserts
    const ins = T.inserts;
    label(T.logo[0], ins.logo.x, ins.logo.y, T.logo[2], th.logo + '44');
    label(T.logo[1], ins.logo.x, ins.logo.y + 45, 18, th.sub + '55');
    for (let n = 2; n <= 5; n++) {
      const x = ins.mult.x + (n - 3.5) * 50;
      circle(x, ins.mult.y, 13, C.lime + '66', 2, 'rgba(166,255,0,0.05)');
      label(`×${n}`, x, ins.mult.y + 1, 11, C.lime + '88');
    }
    label('SHOOT AGAIN', ins.shootAgain.x, ins.shootAgain.y, 12, C.mag + '88');

    // orbit sensors (where an upward pass scores)
    c.setLineDash([3, 4]);
    for (const o of B.orbits) circle(o.sensor.x, o.sensor.y, 20, C.amber + '88', 1.5);
    c.setLineDash([]);

    for (const p of T.paths) line(p.pts, p.color, p.w + 1, p.kind === 'gate' ? 0.7 : 1);
    for (const sl of B.slings) {
      const [a, b, cc] = sl.pts;
      c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.lineTo(...cc); c.closePath();
      if (sl.enabled) { c.fillStyle = 'rgba(255,43,214,0.12)'; c.fill(); c.strokeStyle = C.mag; c.lineWidth = 2.5; c.stroke(); } else {
        c.setLineDash([5, 5]); c.strokeStyle = C.mag + '66'; c.lineWidth = 1.5; c.stroke(); c.setLineDash([]);
      }
    }
    T.rollovers.forEach((r) => circle(r.x, r.y, 7, C.amber, 2, 'rgba(255,184,0,0.2)'));
    T.targets.forEach((t) => { line([[t.x - t.w / 2, t.y], [t.x + t.w / 2, t.y]], C.lime, 7); label(t.letter, t.x, t.y + 22, 16, C.lime); });
    T.bumpers.forEach((b) => { circle(b.x, b.y, b.r, th.bumper, 3.5, `rgba(${th.bumperRGB},0.12)`); circle(b.x, b.y, b.r * 0.55, th.core, 2.5); });
    for (const sp of T.spinners) {
      line([[sp.x - 20, sp.y], [sp.x + 20, sp.y]], C.white, 3);
      line([[sp.x - 24, sp.y - 6], [sp.x - 24, sp.y + 6]], C.amber, 2, 0.6);
      line([[sp.x + 24, sp.y - 6], [sp.x + 24, sp.y + 6]], C.amber, 2, 0.6);
    }
    for (const fl of T.flippers) {
      c.save(); c.translate(fl.x, fl.y); c.rotate(fl.rest);
      c.beginPath(); c.arc(0, 0, fl.r1, Math.PI / 2, Math.PI * 1.5); c.lineTo(fl.len, -fl.r2);
      c.arc(fl.len, 0, fl.r2, -Math.PI / 2, Math.PI / 2); c.closePath();
      c.fillStyle = 'rgba(255,43,214,0.2)'; c.fill(); c.strokeStyle = C.mag; c.lineWidth = 3; c.stroke();
      c.restore();
    }
    const P = T.plunger;
    line([[P.x0 + 4, P.restY], [P.x1 - 4, P.restY]], C.amber, 5);

    this.drawSelection(c, line);

    // wall being drawn
    if (this.drawing) {
      const pts = this.hover ? [...this.drawing, [this.hover.x, this.hover.y]] : this.drawing;
      c.setLineDash([8, 6]); line(pts, C.violet, 3); c.setLineDash([]);
      for (const [x, y] of this.drawing) circle(x, y, 4, '#fff', 2, C.violet);
    }
    if (this.hover && this.tool !== 'select' && !this.readOnly) {
      c.globalAlpha = 0.5;
      if (this.tool === 'bumper') circle(this.hover.x, this.hover.y, 25, th.bumper, 2);
      if (this.tool === 'spinner') line([[this.hover.x - 20, this.hover.y], [this.hover.x + 20, this.hover.y]], C.white, 3);
      if (this.tool === 'flipper') {
        const fl = miniFlipper(this.hover.x < 280 ? 'L' : 'R', this.hover.x, this.hover.y);
        line([[fl.x, fl.y], flipTip(fl)], C.mag, fl.r1 * 1.4);
        if (this.mirror && Math.abs(this.hover.x - 280) > 15 && this.spec.base.flippers.length + 2 <= MAX_FLIPPERS) {
          const m = mirrorFlipper(fl);
          line([[m.x, m.y], flipTip(m)], C.mag, m.r1 * 1.4);
        }
      }
      c.globalAlpha = 1;
      c.fillStyle = 'rgba(255,255,255,0.8)'; c.font = '12px ui-monospace, Menlo, monospace'; c.textAlign = 'left';
      c.fillText(`${this.hover.x}, ${this.hover.y}`, this.hover.x + 12, this.hover.y - 12);
    }
  }

  drawSelection(c, line) {
    const sel = this.sel, S = this.spec, B = S.base;
    if (!sel) return;
    const dashed = (fn) => { c.setLineDash([6, 5]); c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); fn(); c.stroke(); c.setLineDash([]); };
    const box = (x0, y0, x1, y1) => dashed(() => c.rect(x0, y0, x1 - x0, y1 - y0));
    const ring = (x, y, r) => dashed(() => c.arc(x, y, r, 0, Math.PI * 2));
    const t = sel.type;
    if (t === 'bumper' && S.bumpers[sel.i]) { const b = S.bumpers[sel.i]; ring(b.x, b.y, b.r + 7); }
    else if (t === 'targets') { const xs = S.targets.xs; box(xs[0] - 18, S.targets.y - 14, xs[xs.length - 1] + 18, S.targets.y + 34); }
    else if (t === 'lanes') { const lp = S.lanePosts, y = B.topLanes.y; box(lp[0] - 10, y - 6, lp[lp.length - 1] + 10, y + 56); }
    else if (t === 'flipper' && B.flippers[sel.i]) { const fl = B.flippers[sel.i]; ring(fl.x, fl.y, fl.r1 + 6); line([[fl.x, fl.y], flipTip(fl)], '#fff', 1.5, 0.6); }
    else if (t === 'spinner' && B.spinners[sel.i]) { const sp = B.spinners[sel.i]; box(sp.x - 26, sp.y - 10, sp.x + 26, sp.y + 10); }
    else if (t === 'sensor') ring(B.orbits[sel.i].sensor.x, B.orbits[sel.i].sensor.y, 23);
    else if (t === 'plunger') { const P = this.built.plunger; box(P.x0 - 2, P.restY - 10, P.x1 + 2, P.restY + 10); }
    else if (t === 'insert') { const q = B.inserts[sel.i], [hw, up, dn] = INSERT_BOX[sel.i]; box(q.x - hw, q.y - up, q.x + hw, q.y + dn); }
    else if (t === 'shell') line(shellPts(B.shell), '#fff', 1.5, 0.6);
    else if (t === 'lane') line([[B.lane.x, B.shell.bottom], [B.lane.x, B.lane.top]], '#fff', 1.5, 0.6);
    else if (POLY.has(t) && ptsOf(S, sel)) line(ptsOf(S, sel), '#fff', 1.5, 0.6);

    // the partner that Mirror will update
    const p = this.mirror && partnerOf(S, sel);
    if (p) {
      c.globalAlpha = 0.5;
      if (POLY.has(p.type)) line(ptsOf(S, p), '#fff', 1, 0.4);
      else if (p.type === 'sensor') ring(B.orbits[p.i].sensor.x, B.orbits[p.i].sensor.y, 23);
      else if (p.type === 'flipper') ring(B.flippers[p.i].x, B.flippers[p.i].y, B.flippers[p.i].r1 + 6);
      c.globalAlpha = 1;
    }

    for (const { x, y } of this.handles(sel)) {
      c.fillStyle = '#fff'; c.fillRect(x - 5, y - 5, 10, 10);
      c.strokeStyle = C.mag; c.lineWidth = 2; c.strokeRect(x - 5, y - 5, 10, 10);
    }
  }
}
