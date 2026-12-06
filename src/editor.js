// Table editor: a DOM overlay with a top-down preview canvas. Custom tables
// autosave to localStorage; any table can be exported to / imported from JSON.
import {
  buildFromSpec, normalizeSpec, TABLES, THEMES, COLORS as C, VW,
  spread, targetGap, newId, tableName,
} from './table.js';
import { saveCustom, exportFile, importFile } from './tablestore.js';

const VIEW_H = 1120;
const COLOR_KEYS = Object.keys(C).filter((k) => k !== 'bg');
const COLOR_LABEL = { mag: 'Magenta', cyan: 'Cyan', lime: 'Lime', amber: 'Amber', violet: 'Violet', white: 'White' };
const LANE_GAP = 60;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clone = (o) => JSON.parse(JSON.stringify(o));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'table';

function distToSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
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
    this.sel = null;       // { type: 'bumper'|'wall'|'targets', i }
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

  persist(specs, msg) {
    const ok = saveCustom(specs);
    this.status(ok ? msg : 'Could not write to browser storage — export to keep your work', !ok);
  }

  newTable(fromSpec) {
    const base = clone(fromSpec ?? TABLES[0].spec);
    const used = new Set(TABLES.map((t) => t.name));
    let main = fromSpec ? base.main : 'NEW', sub = fromSpec ? base.sub : 'TABLE', n = 2;
    while (used.has(tableName({ main, sub }))) sub = `${fromSpec ? base.sub : 'TABLE'} ${n++}`.slice(0, 12);
    const spec = normalizeSpec({
      ...base, id: newId(), main, sub, custom: true, titleSize: undefined, logoSize: undefined,
      ...(fromSpec ? {} : { bumpers: [{ x: 280, y: 400, r: 26 }], walls: [], mini: null }),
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

  flushSave() {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    if (this.readOnly) return;
    let spec;
    try { spec = normalizeSpec({ ...this.spec, custom: true }); } catch (e) { this.status(`Not saved: ${e.message}`, true); return; }
    const list = this.customSpecs.map((s) => (s.id === spec.id ? spec : s));
    this.persist(list, 'Saved to this browser');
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

    f.list = el('select', { class: 'ed-list', onchange: (e) => this.select(e.target.value) });
    f.main = el('input', { maxlength: 10, oninput: (e) => this.change((s) => (s.main = e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, '') || 'NEW')) });
    f.sub = el('input', { maxlength: 12, oninput: (e) => this.change((s) => (s.sub = e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, ''))) });
    f.theme = el('select', { onchange: (e) => this.change((s) => (s.theme = e.target.value)) },
      ...options(Object.entries(THEMES).map(([k, t]) => [k, t.label])));
    f.word = el('input', { maxlength: 7, oninput: (e) => this.setWord(e.target.value) });
    f.lanes = el('input', { type: 'number', min: 1, max: 5, onchange: (e) => this.setLanes(+e.target.value) });
    f.spinner = el('select', { onchange: (e) => this.change((s) => (s.spinner = e.target.value)) }, ...options([['L', 'Left orbit'], ['R', 'Right orbit']]));
    f.mini = el('select', { onchange: (e) => this.change((s) => (s.mini = e.target.value || null)) }, ...options([['', 'None'], ['L', 'Left'], ['R', 'Right']]));

    f.tools = el('div', { class: 'ed-seg' },
      ...[['select', 'Select'], ['bumper', '+ Bumper'], ['wall', '+ Wall']].map(([t, label]) =>
        el('button', { type: 'button', 'data-tool': t, onclick: () => this.setTool(t) }, label)));
    f.snap = el('input', { type: 'checkbox', checked: true, onchange: (e) => (this.snap = e.target.checked) });

    // Inspector for the selected element
    f.radius = el('input', { type: 'range', min: 12, max: 45, onpointerdown: () => this.pushUndo(),
      oninput: (e) => this.change((s) => (s.bumpers[this.sel.i].r = +e.target.value), { snapshot: false }) });
    f.wallColor = el('select', { onchange: (e) => this.change((s) => (s.walls[this.sel.i].color = e.target.value)) },
      ...options(COLOR_KEYS.map((k) => [k, COLOR_LABEL[k] ?? k])));
    f.bounce = el('input', { type: 'range', min: 0, max: 1.2, step: 0.05, onpointerdown: () => this.pushUndo(),
      oninput: (e) => this.change((s) => (s.walls[this.sel.i].e = +e.target.value), { snapshot: false }) });
    f.thick = el('input', { type: 'range', min: 2, max: 12, onpointerdown: () => this.pushUndo(),
      oninput: (e) => this.change((s) => { const w = s.walls[this.sel.i]; w.r = +e.target.value; w.lw = Math.min(8, Math.max(2, w.r)); }, { snapshot: false }) });
    f.bumperBox = el('div', { class: 'ed-insp' }, field('Radius', f.radius));
    f.wallBox = el('div', { class: 'ed-insp' }, field('Color', f.wallColor), field('Bounce', f.bounce), field('Thickness', f.thick));
    f.inspector = el('section', {}, el('h3', {}, 'Selection'), f.selLabel = el('p', { class: 'ed-hint' }),
      f.bumperBox, f.wallBox, f.delSel = btn('Delete selected', () => this.deleteSel(), 'danger'));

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
        field('Target word', f.word), field('Top lanes', f.lanes),
        el('div', { class: 'ed-grid' }, field('Spinner', f.spinner), field('Mini flipper', f.mini))),
      el('section', {}, el('h3', {}, 'Tools'), f.tools,
        el('label', { class: 'ed-check' }, f.snap, ' Snap to 10px grid'),
        el('p', { class: 'ed-hint' }, 'Drag bumpers, walls, wall points or the target bank. Wall tool: click to add points, double-click or Enter to finish. Delete removes, ⌘/Ctrl+Z undoes.')),
      f.inspector);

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
    f.spinner.value = s.spinner;
    f.mini.value = s.mini ?? '';
    f.tools.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool));

    const sel = this.sel;
    f.inspector.hidden = !sel || this.readOnly;
    f.bumperBox.hidden = sel?.type !== 'bumper';
    f.wallBox.hidden = sel?.type !== 'wall';
    f.delSel.hidden = sel?.type === 'targets';
    if (sel?.type === 'bumper') {
      f.selLabel.textContent = `Bumper ${sel.i + 1}`;
      f.radius.value = s.bumpers[sel.i].r;
    } else if (sel?.type === 'wall') {
      const w = s.walls[sel.i];
      f.selLabel.textContent = `Wall ${sel.i + 1} · ${w.pts.length} points`;
      f.wallColor.value = w.color; f.bounce.value = w.e ?? 0.45; f.thick.value = w.r ?? 3;
    } else if (sel?.type === 'targets') f.selLabel.textContent = 'Target bank — drag to move';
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
      const dx = clamp(cx - 280, 100 - xs[0], 460 - xs[0] - span);
      s.targets = { word: w, xs: xs.map((x) => x + dx), y: s.targets.y };
    });
  }

  setLanes(n) {
    n = clamp(Math.round(n) || 1, 1, 5);
    this.change((s) => (s.lanePosts = spread(n + 1, LANE_GAP)));
  }

  deleteSel() {
    const sel = this.sel;
    if (!sel || sel.type === 'targets') return;
    this.change((s) => (sel.type === 'bumper' ? s.bumpers : s.walls).splice(sel.i, 1));
    this.sel = null;
    this.refresh();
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

  hitTest(p) {
    const s = this.spec;
    const cur = this.sel?.type === 'wall' ? s.walls[this.sel.i] : null;
    if (cur) {
      const v = cur.pts.findIndex(([x, y]) => Math.hypot(p.x - x, p.y - y) < 10);
      if (v >= 0) return { type: 'wall', i: this.sel.i, vertex: v };
    }
    for (let i = s.bumpers.length - 1; i >= 0; i--) {
      const b = s.bumpers[i];
      if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + 4) return { type: 'bumper', i };
    }
    const xs = s.targets.xs;
    if (p.x > xs[0] - 18 && p.x < xs[xs.length - 1] + 18 && p.y > s.targets.y - 14 && p.y < s.targets.y + 34) return { type: 'targets' };
    for (let i = s.walls.length - 1; i >= 0; i--) {
      const pts = s.walls[i].pts;
      for (let k = 0; k < pts.length - 1; k++) if (distToSeg(p.x, p.y, pts[k], pts[k + 1]) < 9) return { type: 'wall', i };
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
      if (!last || Math.hypot(last[0] - sp.x, last[1] - sp.y) > 3) this.drawing.push([clamp(sp.x, 20, 540), clamp(sp.y, 60, 1110)]);
      this.draw();
      return;
    }
    if (this.tool === 'bumper') {
      this.change((s) => s.bumpers.push({ x: clamp(sp.x, 40, 520), y: clamp(sp.y, 160, 960), r: 25 }));
      this.sel = { type: 'bumper', i: this.spec.bumpers.length - 1 };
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
      if (this.drawing) this.draw();
      return;
    }
    let dx = p.x - d.start.x, dy = p.y - d.start.y;
    if (this.snap) { dx = Math.round(dx / 10) * 10; dy = Math.round(dy / 10) * 10; }
    d.moved = true;
    const s = this.spec, o = d.orig, h = d.hit;
    if (h.type === 'bumper') {
      const b = o.bumpers[h.i];
      s.bumpers[h.i] = { ...b, x: clamp(b.x + dx, 40, 520), y: clamp(b.y + dy, 160, 960) };
    } else if (h.type === 'targets') {
      const xs = o.targets.xs, span = xs[xs.length - 1] - xs[0];
      const ddx = clamp(dx, 100 - xs[0], 460 - xs[0] - span);
      s.targets = { ...o.targets, xs: xs.map((x) => x + ddx), y: clamp(o.targets.y + dy, 160, 900) };
    } else if (h.type === 'wall') {
      const pts = o.walls[h.i].pts;
      const mv = ([x, y]) => [clamp(x + dx, 20, 540), clamp(y + dy, 60, 1110)];
      s.walls[h.i].pts = h.vertex != null ? pts.map((q, k) => (k === h.vertex ? mv(q) : q)) : pts.map(mv);
    }
    this.change(() => {}, { snapshot: false });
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
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel) {
      e.preventDefault(); this.deleteSel();
    }
  }

  // ---------- preview ----------
  draw() {
    if (!this.isOpen || !this.built || !this.scale) return;
    const c = this.ctx, T = this.built, th = T.theme, s = this.scale;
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

    label(T.logo[0], 280, 600, T.logo[2], th.logo + '44');
    label(T.logo[1], 280, 645, 18, th.sub + '55');

    for (const p of T.paths) line(p.pts, p.color, p.w + 1, p.kind === 'gate' ? 0.7 : 1);
    for (const sl of T.slings) {
      c.beginPath(); c.moveTo(...sl.a); c.lineTo(...sl.b); c.lineTo(...sl.c); c.closePath();
      c.fillStyle = 'rgba(255,43,214,0.12)'; c.fill(); c.strokeStyle = C.mag; c.lineWidth = 2.5; c.stroke();
    }
    T.rollovers.forEach((r) => circle(r.x, r.y, 7, C.amber, 2, 'rgba(255,184,0,0.2)'));
    T.targets.forEach((t) => { line([[t.x - t.w / 2, t.y], [t.x + t.w / 2, t.y]], C.lime, 7); label(t.letter, t.x, t.y + 22, 16, C.lime); });
    T.bumpers.forEach((b) => { circle(b.x, b.y, b.r, th.bumper, 3.5, `rgba(${th.bumperRGB},0.12)`); circle(b.x, b.y, b.r * 0.55, th.core, 2.5); });
    const sp = T.spinner;
    line([[sp.x - 20, sp.y], [sp.x + 20, sp.y]], C.white, 3);
    for (const fl of T.flippers) {
      c.save(); c.translate(fl.x, fl.y); c.rotate(fl.rest);
      c.beginPath(); c.arc(0, 0, fl.r1, Math.PI / 2, Math.PI * 1.5); c.lineTo(fl.len, -fl.r2);
      c.arc(fl.len, 0, fl.r2, -Math.PI / 2, Math.PI / 2); c.closePath();
      c.fillStyle = 'rgba(255,43,214,0.2)'; c.fill(); c.strokeStyle = C.mag; c.lineWidth = 3; c.stroke();
      c.restore();
    }
    const P = T.plunger;
    line([[P.x0 + 4, P.restY], [P.x1 - 4, P.restY]], C.amber, 5);

    // selection + handles
    const s0 = this.sel, S = this.spec;
    c.setLineDash([6, 5]);
    c.strokeStyle = '#fff'; c.lineWidth = 1.5;
    if (s0?.type === 'bumper' && S.bumpers[s0.i]) {
      const b = S.bumpers[s0.i];
      c.beginPath(); c.arc(b.x, b.y, b.r + 7, 0, Math.PI * 2); c.stroke();
    } else if (s0?.type === 'targets') {
      const xs = S.targets.xs;
      c.strokeRect(xs[0] - 18, S.targets.y - 14, xs[xs.length - 1] - xs[0] + 36, 48);
    }
    c.setLineDash([]);
    if (s0?.type === 'wall' && S.walls[s0.i]) {
      const pts = S.walls[s0.i].pts;
      line(pts, '#fff', 1.5, 0.6);
      for (const [x, y] of pts) { c.fillStyle = '#fff'; c.fillRect(x - 5, y - 5, 10, 10); c.strokeStyle = C.mag; c.lineWidth = 2; c.strokeRect(x - 5, y - 5, 10, 10); }
    }

    // wall being drawn
    if (this.drawing) {
      const pts = this.hover ? [...this.drawing, [this.hover.x, this.hover.y]] : this.drawing;
      c.setLineDash([8, 6]); line(pts, C.violet, 3); c.setLineDash([]);
      for (const [x, y] of this.drawing) circle(x, y, 4, '#fff', 2, C.violet);
    }
    if (this.hover && this.tool !== 'select' && !this.readOnly) {
      if (this.tool === 'bumper') { c.globalAlpha = 0.5; circle(this.hover.x, this.hover.y, 25, th.bumper, 2); c.globalAlpha = 1; }
      c.fillStyle = 'rgba(255,255,255,0.8)'; c.font = '12px ui-monospace, Menlo, monospace'; c.textAlign = 'left';
      c.fillText(`${this.hover.x}, ${this.hover.y}`, this.hover.x + 12, this.hover.y - 12);
    }
  }
}
