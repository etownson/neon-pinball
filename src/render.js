// Neon renderer: everything bright is drawn to an offscreen "fx" layer,
// which is downsampled + blurred into two bloom layers and composited
// additively over a static background.
import { COLORS as C, VW, VH, TY, TABLES } from './table.js';
import { fmt } from './game.js';

const FONT = (size, w = 800) => `italic ${w} ${size}px "Avenir Next", "Futura", "Segoe UI", system-ui, sans-serif`;

function filterSupported() {
  const c = document.createElement('canvas').getContext('2d');
  c.filter = 'blur(2px)';
  return c.filter === 'blur(2px)';
}

function poly(c, pts, close = false) {
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  if (close) c.closePath();
}

// Three-pass stroke: soft halo, colored tube, hot white core
function glow(c, color, w, alpha = 1) {
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = color;
  c.globalAlpha = 0.3 * alpha;
  c.lineWidth = w * 2.6;
  c.stroke();
  c.globalAlpha = alpha;
  c.lineWidth = w;
  c.stroke();
  c.strokeStyle = '#fff';
  c.globalAlpha = 0.75 * alpha;
  c.lineWidth = Math.max(0.8, w * 0.33);
  c.stroke();
  c.globalAlpha = 1;
}

function text(c, str, x, y, size, color, o = {}) {
  c.font = FONT(size, o.weight ?? 800);
  c.textAlign = o.align ?? 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  const a = o.alpha ?? 1;
  c.globalAlpha = a * 0.45;
  c.strokeStyle = color;
  c.lineWidth = Math.max(2, size * 0.14);
  c.strokeText(str, x, y);
  c.globalAlpha = a;
  c.fillStyle = color;
  c.fillText(str, x, y);
  if (size >= 18) {
    c.globalAlpha = a * 0.55;
    c.strokeStyle = '#fff';
    c.lineWidth = Math.max(0.6, size * 0.025);
    c.strokeText(str, x, y);
  }
  c.globalAlpha = 1;
}

const blink = (clock, hz = 2) => Math.sin(clock * Math.PI * 2 * hz) > 0;

const TILT_KEY = 'neonNebula.tilt.v1';
export const TILT_PRESETS = [0, 15, 25, 35, 45];
const PERSP = 1.6; // CSS perspective distance, as a multiple of the table's height

// One drawing surface with its own neon bloom: shapes go to an offscreen
// "fx" canvas, which is downsampled + blurred and added back on top.
class GlowLayer {
  constructor(canvas, filterOK) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.fx = document.createElement('canvas');
    this.f = this.fx.getContext('2d');
    this.s1 = document.createElement('canvas');
    this.s2 = document.createElement('canvas');
    this.filterOK = filterOK;
  }

  size(w, h) {
    for (const cv of [this.canvas, this.fx]) { cv.width = w; cv.height = h; }
    this.s1.width = Math.max(1, Math.ceil(w / 4)); this.s1.height = Math.max(1, Math.ceil(h / 4));
    this.s2.width = Math.max(1, Math.ceil(w / 10)); this.s2.height = Math.max(1, Math.ceil(h / 10));
  }

  begin() {
    const f = this.f;
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.clearRect(0, 0, this.fx.width, this.fx.height);
    return f;
  }

  composite(bg) {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    if (bg) ctx.drawImage(bg, 0, 0);
    const c1 = this.s1.getContext('2d'), c2 = this.s2.getContext('2d');
    c1.clearRect(0, 0, this.s1.width, this.s1.height);
    c2.clearRect(0, 0, this.s2.width, this.s2.height);
    if (this.filterOK) c1.filter = 'blur(2px)';
    c1.drawImage(this.fx, 0, 0, this.s1.width, this.s1.height);
    if (this.filterOK) c2.filter = 'blur(3px)';
    c2.drawImage(this.s1, 0, 0, this.s2.width, this.s2.height);
    c1.filter = 'none'; c2.filter = 'none';
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.9;
    ctx.drawImage(this.s2, 0, 0, W, H);
    ctx.globalAlpha = 0.85;
    ctx.drawImage(this.s1, 0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.fx, 0, 0);
  }
}

// Three stacked canvases:
//  back  - static starfield behind everything (flat)
//  table - the playfield, tilted away from the player with a CSS 3D transform
//  hud   - score band, messages and menus (flat, on top)
export class Renderer {
  constructor({ back, table, hud }, tableData) {
    this.table = tableData;
    this.back = back;
    this.tableCanvas = table;
    const filterOK = filterSupported();
    this.tl = new GlowLayer(table, filterOK);
    this.hl = new GlowLayer(hud, filterOK);
    this.canvas = hud; // debug overlay target
    this.bg = document.createElement('canvas'); // table playfield background
    let saved = NaN;
    try { saved = Number(localStorage.getItem(TILT_KEY)); } catch { /* ignore */ }
    this.tiltDeg = Number.isFinite(saved) && localStorage.getItem(TILT_KEY) !== null ? saved : 25;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    this.stars = Array.from({ length: 220 }, () => ({ x: rnd(), y: rnd(), r: rnd() * 1.3 + 0.3, a: rnd() }));
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  cycleTilt() {
    const i = TILT_PRESETS.indexOf(this.tiltDeg);
    this.tiltDeg = TILT_PRESETS[(i + 1) % TILT_PRESETS.length];
    try { localStorage.setItem(TILT_KEY, String(this.tiltDeg)); } catch { /* ignore */ }
    this.resize();
    return this.tiltDeg;
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = innerWidth, H = innerHeight;
    this.dpr = dpr;

    // Flat HUD layer covers the window; menus use a centered 600x1180 box.
    this.hl.size(Math.floor(W * dpr), Math.floor(H * dpr));
    this.hs = Math.min(W / VW, H / VH);                 // CSS px per logical unit
    this.hox = (W - VW * this.hs) / 2;
    this.hoy = (H - VH * this.hs) / 2;
    const band = TY * this.hs;                           // score band at the top

    // Tilted table: rotate about its bottom edge, then fit the projected shape.
    // A point h above the bottom edge lands at height h*cos(t) * p/(p + h*sin(t)).
    const t = (this.tiltDeg * Math.PI) / 180;
    const f = Math.cos(t) / (1 + Math.sin(t) / PERSP);  // projected height / real height
    const availW = W - 16, availH = H - band - 12;
    const ts = Math.min(availW / VW, availH / (1100 * f));
    const tw = VW * ts, th = 1100 * ts;
    const bottom = band + 4 + (availH + th * f) / 2;     // vertically center the projection
    const cs = this.tableCanvas.style;
    cs.width = tw + 'px';
    cs.height = th + 'px';
    cs.left = (W - tw) / 2 + 'px';
    cs.top = bottom - th + 'px';
    cs.transformOrigin = '50% 100%';
    cs.transform = `perspective(${PERSP * th}px) rotateX(${this.tiltDeg}deg)`;
    this.tl.size(Math.floor(tw * dpr), Math.floor(th * dpr));
    this.bg.width = this.tl.canvas.width;
    this.bg.height = this.tl.canvas.height;
    this.ts = ts * dpr;                                  // device px per unit on the table canvas

    this.drawBack(W, H, dpr);
    this.drawBackground();
  }

  drawBack(W, H, dpr) {
    const cv = this.back;
    cv.width = Math.floor(W * dpr); cv.height = Math.floor(H * dpr);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);
    const g = c.createRadialGradient(W / 2, H, 0, W / 2, H, Math.max(W, H) * 0.8);
    g.addColorStop(0, 'rgba(138,92,255,0.18)');
    g.addColorStop(1, 'rgba(138,92,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    for (const st of this.stars) {
      c.globalAlpha = 0.2 + st.a * 0.5;
      c.fillStyle = st.a > 0.8 ? '#ffd6f5' : '#cfd8ff';
      c.fillRect(st.x * W, st.y * H, st.r, st.r);
    }
    c.globalAlpha = 1;
  }

  drawBackground() {
    const c = this.bg.getContext('2d');
    const s = this.ts;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.bg.width, this.bg.height);
    c.setTransform(s, 0, 0, s, 0, 0);
    c.save();
    poly(c, this.table.outline, true);
    c.clip();
    const th = this.table.theme;
    const g = c.createRadialGradient(280, 520, 40, 280, 560, 720);
    g.addColorStop(0, th.bg[0]);
    g.addColorStop(0.55, th.bg[1]);
    g.addColorStop(1, th.bg[2]);
    c.fillStyle = g;
    c.fillRect(0, 0, VW, 1100);

    // nebula clouds
    for (const [x, y, r, col] of th.nebula) {
      const n = c.createRadialGradient(x, y, 0, x, y, r);
      n.addColorStop(0, `rgba(${col},0.10)`);
      n.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = n;
      c.fillRect(0, 0, VW, 1100);
    }

    // square grid: the CSS tilt supplies the perspective
    c.strokeStyle = th.grid;
    c.lineWidth = 1;
    for (let x = 0; x <= VW; x += 40) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 1100); c.stroke(); }
    for (let y = 0; y <= 1100; y += 40) { c.beginPath(); c.moveTo(0, y); c.lineTo(VW, y); c.stroke(); }
    for (const st of this.stars) {
      if (st.a > 0.5) { c.fillStyle = 'rgba(255,255,255,0.5)'; c.fillRect(st.x * VW, st.y * 1100, 1, 1); }
    }
    c.restore();
  }

  draw(game, input) {
    if (game.table !== this.table) { this.table = game.table; this.drawBackground(); }
    // --- tilted table layer ---
    const f = this.tl.begin();
    const s = this.ts;
    f.setTransform(s, 0, 0, s, game.fx.sx * s, game.fx.sy * s);
    this.drawTable(f, game);
    this.drawBall(f, game);
    game.fx.draw(f);
    for (const p of game.fx.popups) text(f, p.text, p.x, p.y, 15, p.color, { alpha: Math.min(1, p.life * 2) });
    this.tl.composite(this.bg);

    // --- flat HUD layer ---
    const h = this.hl.begin();
    const hs = this.hs * this.dpr;
    h.setTransform(hs, 0, 0, hs, this.hox * this.dpr, 0);
    this.drawHUD(h, game);
    h.setTransform(hs, 0, 0, hs, this.hox * this.dpr, this.hoy * this.dpr);
    this.drawOverlays(h, game, input);
    this.hl.composite(null);

    if (game.debug) this.drawDebug(this.hl.ctx, game, input);
  }

  drawHUD(c, g) {
    c.strokeStyle = 'rgba(138,92,255,0.5)';
    c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(30, 74); c.lineTo(570, 74); c.stroke();

    if (g.state === 'attract') {
      text(c, `HIGH SCORE  ${fmt(g.high[0]?.score ?? 0)}`, 300, 36, 26, C.amber);
      return;
    }
    text(c, fmt(g.score), 300, 30, 38, C.cyan);
    text(c, 'BALL', 40, 22, 11, C.violet, { align: 'left' });
    text(c, `${Math.min(g.ballNum, 3)}/3`, 40, 44, 22, C.mag, { align: 'left' });
    text(c, 'MULT', 560, 22, 11, C.violet, { align: 'right' });
    text(c, `×${g.mult}`, 560, 44, 22, C.lime, { align: 'right' });
    const m = g.mission();
    if (m) text(c, m, 300, 62, 12, C.amber, { weight: 700, alpha: 0.9 });
  }

  drawTable(c, g) {
    const T = g.table, clk = g.clock, th = T.theme;
    const attract = g.state === 'attract';
    const chase = (i, n) => attract && Math.floor(clk * 8) % n === i % n;

    // Logo
    const ins = T.inserts;
    text(c, T.logo[0], ins.logo.x, ins.logo.y, T.logo[2], th.logo, { alpha: 0.22 });
    text(c, T.logo[1], ins.logo.x, ins.logo.y + 45, 18, th.sub, { alpha: 0.28, weight: 700 });

    // Walls
    for (const p of T.paths) {
      poly(c, p.pts);
      glow(c, p.color, p.w, p.kind === 'gate' ? 0.8 : 1);
    }

    // Lane arrow inserts at orbit mouths
    const comboHot = g.state === 'play' && g.time - g.lastOrbit < 4;
    for (const [k, s] of T.sensors.filter((x) => x.type === 'orbit').entries()) {
      const x = s.x, i0 = k * 3;
      for (let i = 0; i < 3; i++) {
        const y = s.y + 120 - i * 22;
        const on = comboHot ? blink(clk + i * 0.1, 4) : chase(i + i0, 3);
        c.beginPath(); c.moveTo(x - 10, y + 6); c.lineTo(x, y - 4); c.lineTo(x + 10, y + 6);
        glow(c, C.amber, 2.5, on ? 1 : 0.25);
      }
    }

    // Spinners
    for (const sp of T.spinners) {
      const sw = 20 * Math.abs(Math.cos(sp.angle));
      c.beginPath(); c.moveTo(sp.x - sw, sp.y); c.lineTo(sp.x + sw, sp.y);
      glow(c, C.white, 3, 0.9);
      c.beginPath(); c.moveTo(sp.x - 24, sp.y - 6); c.lineTo(sp.x - 24, sp.y + 6);
      c.moveTo(sp.x + 24, sp.y - 6); c.lineTo(sp.x + 24, sp.y + 6);
      glow(c, C.amber, 2, 0.6);
    }

    // Rollovers
    const skillLive = g.state === 'play' && (g.saveArmed || g.time < g.skillUntil);
    T.rollovers.forEach((r, i) => {
      const on = r.lit || chase(i, T.rollovers.length);
      c.beginPath(); c.arc(r.x, r.y, 7, 0, Math.PI * 2);
      c.fillStyle = on ? C.amber : 'rgba(255,184,0,0.12)';
      c.fill();
      glow(c, C.amber, 2, on ? 1 : 0.4);
      if (skillLive && i === g.skillLane && blink(clk, 3)) {
        c.beginPath(); c.arc(r.x, r.y, 14, 0, Math.PI * 2);
        glow(c, C.white, 2);
      }
    });

    // Targets
    T.targets.forEach((t, i) => {
      const flash = clk - t.flashAt < 0.12;
      const on = t.lit || chase(i, T.targets.length);
      c.beginPath(); c.moveTo(t.x - t.w / 2, t.y); c.lineTo(t.x + t.w / 2, t.y);
      glow(c, flash ? C.white : C.lime, 7, on || flash ? 1 : 0.3);
      text(c, t.letter, t.x, t.y + 22, 16, C.lime, { alpha: on ? 1 : 0.3 });
    });

    // Bumpers
    T.bumpers.forEach((b, i) => {
      const age = clk - b.flashAt;
      const lit = age < 0.12 || chase(i, T.bumpers.length);
      const pr = b.r + (age < 0.12 ? (0.12 - age) * 40 : 0);
      if (lit) {
        const rg = c.createRadialGradient(b.x, b.y, 0, b.x, b.y, pr);
        rg.addColorStop(0, 'rgba(255,255,255,0.9)');
        rg.addColorStop(0.5, `rgba(${th.bumperRGB},0.5)`);
        rg.addColorStop(1, `rgba(${th.bumperRGB},0)`);
        c.fillStyle = rg;
        c.beginPath(); c.arc(b.x, b.y, pr, 0, Math.PI * 2); c.fill();
      } else {
        c.fillStyle = `rgba(${th.bumperRGB},0.06)`;
        c.beginPath(); c.arc(b.x, b.y, b.r, 0, Math.PI * 2); c.fill();
      }
      c.beginPath(); c.arc(b.x, b.y, pr, 0, Math.PI * 2);
      glow(c, th.bumper, 3.5);
      c.beginPath(); c.arc(b.x, b.y, b.r * 0.55, 0, Math.PI * 2);
      glow(c, th.core, 2.5, lit ? 1 : 0.7);
    });

    // Slingshots
    T.slings.forEach((sl) => {
      const lit = clk - sl.flashAt < 0.12;
      poly(c, [sl.a, sl.b, sl.c], true);
      c.fillStyle = lit ? 'rgba(255,43,214,0.5)' : 'rgba(255,43,214,0.08)';
      c.fill();
      glow(c, C.mag, 2.5, 0.8);
      poly(c, [sl.a, sl.c]);
      glow(c, lit ? C.white : C.mag, 4);
    });

    // Multiplier inserts
    for (let n = 2; n <= 5; n++) {
      const x = ins.mult.x + (n - 3.5) * 50, y = ins.mult.y;
      const on = g.mult >= n;
      c.beginPath(); c.arc(x, y, 13, 0, Math.PI * 2);
      c.fillStyle = on ? 'rgba(166,255,0,0.35)' : 'rgba(166,255,0,0.04)';
      c.fill();
      glow(c, C.lime, 2, on ? 1 : 0.3);
      text(c, `×${n}`, x, y + 1, 11, C.lime, { alpha: on ? 1 : 0.35 });
    }

    // Shoot-again light
    const saveOn = g.state === 'play' && (g.saveArmed || g.time < g.ballSaveUntil);
    text(c, 'SHOOT AGAIN', ins.shootAgain.x, ins.shootAgain.y, 12, C.mag, { alpha: saveOn ? (g.saveArmed || blink(clk, 3) ? 1 : 0.4) : 0.15 });

    // Plunger
    const P = T.plunger, pull = g.plunger.pull;
    const recoil = Math.max(0, 0.1 - (clk - g.plunger.firedAt)) * 10;
    const py = P.restY + pull * P.travel - recoil * 12;
    c.beginPath(); c.moveTo(P.x0 + 4, py); c.lineTo(P.x1 - 4, py);
    glow(c, C.amber, 5);
    c.beginPath();
    const coils = 7, bottom = P.restY + 38;
    c.moveTo(P.x, py + 4);
    for (let i = 1; i <= coils; i++) {
      const y = py + 4 + ((bottom - py - 4) * i) / coils;
      c.lineTo(P.x + (i % 2 ? 9 : -9), y);
    }
    glow(c, C.amber, 1.5, 0.7);
    if (pull > 0) {
      const h = pull * 180;
      const mx = T.laneRight + 12, my = P.restY + 35;
      c.beginPath(); c.moveTo(mx, my); c.lineTo(mx, my - h);
      glow(c, pull > 0.85 ? C.mag : C.lime, 5);
    }
    if (g.ballInLane() && g.state === 'play' && blink(clk, 1.5)) {
      text(c, '▼', P.x, P.restY - 100, 18, C.amber);
    }

    // Flippers
    for (const fl of g.flippers) {
      c.save();
      c.translate(fl.x, fl.y);
      c.rotate(fl.angle);
      c.beginPath();
      c.arc(0, 0, fl.r1, Math.PI / 2, Math.PI * 1.5);
      c.lineTo(fl.len, -fl.r2);
      c.arc(fl.len, 0, fl.r2, -Math.PI / 2, Math.PI / 2);
      c.closePath();
      c.fillStyle = g.tilted ? 'rgba(80,80,80,0.2)' : 'rgba(255,43,214,0.18)';
      c.fill();
      glow(c, g.tilted ? '#666' : C.mag, 3);
      c.beginPath(); c.arc(0, 0, 3, 0, Math.PI * 2);
      c.fillStyle = '#fff'; c.fill();
      c.restore();
    }
  }

  drawBall(c, g) {
    const b = g.ball;
    if (!b) return;
    // The table is tilted away from the player, so a flat circle would look
    // squashed. Draw the ball as a sphere: stretched to cancel the tilt and
    // lifted off the surface, with a shadow at its contact point.
    const t = (this.tiltDeg * Math.PI) / 180;
    const ry = b.r / Math.cos(t);
    const lift = b.r * Math.tan(t);
    if (t > 0) {
      c.fillStyle = 'rgba(0,0,0,0.55)';
      c.beginPath(); c.ellipse(b.x, b.y + 2, b.r * 0.95, b.r * 0.95, 0, 0, Math.PI * 2); c.fill();
    }
    const tr = g.trail;
    for (let i = 1; i < tr.length; i++) {
      const k = i / tr.length;
      c.beginPath(); c.moveTo(tr[i - 1].x, tr[i - 1].y - lift); c.lineTo(tr[i].x, tr[i].y - lift);
      c.strokeStyle = C.cyan;
      c.globalAlpha = k * 0.5;
      c.lineWidth = b.r * 1.4 * k;
      c.lineCap = 'round';
      c.stroke();
    }
    c.globalAlpha = 1;
    const cy = b.y - lift;
    c.save();
    c.translate(b.x, cy);
    c.scale(1, ry / b.r);
    const rg = c.createRadialGradient(-3, -4, 1, 0, 0, b.r);
    rg.addColorStop(0, '#ffffff');
    rg.addColorStop(0.5, '#dfe9ff');
    rg.addColorStop(1, '#7f8cff');
    c.fillStyle = rg;
    c.beginPath(); c.arc(0, 0, b.r, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  dim(c, a = 0.72) {
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = `rgba(5,1,15,${a})`;
    c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    c.restore();
  }

  controls(c, input, y, attract = false) {
    const pad = input.lastDevice === 'gamepad';
    const rows = pad
      ? [['LB · LT', 'LEFT FLIPPER'], ['RB · RT · B', 'RIGHT FLIPPER'], ['HOLD A  /  PULL R-STICK ↓', 'PLUNGER'], ['FLICK L-STICK', 'NUDGE'], ['START', 'PAUSE'], ['VIEW / BACK', 'TABLE ANGLE']]
      : [['Z · ← · L-SHIFT', 'LEFT FLIPPER'], ['/ · → · R-SHIFT', 'RIGHT FLIPPER'], ['HOLD SPACE · ↓', 'PLUNGER'], ['X · . · ↑', 'NUDGE'], ['P · ESC   M', 'PAUSE · MUTE'], ['T', 'TABLE ANGLE']];
    if (attract && !pad) rows.push(['E', 'TABLE EDITOR']);
    text(c, pad ? '🎮  GAMEPAD' : '⌨  KEYBOARD', 300, y, 14, C.violet, { weight: 700 });
    rows.forEach(([k, v], i) => {
      text(c, k, 290, y + 30 + i * 26, 14, C.cyan, { align: 'right', weight: 700 });
      text(c, v, 310, y + 30 + i * 26, 14, C.mag, { align: 'left', weight: 700 });
    });
  }

  highTable(c, g, y) {
    text(c, 'HIGH SCORES', 300, y, 18, C.amber);
    g.high.forEach((h, i) => {
      text(c, `${i + 1}.  ${h.name}`, 200, y + 32 + i * 26, 16, C.cyan, { align: 'left', weight: 700 });
      text(c, fmt(h.score), 400, y + 32 + i * 26, 16, C.lime, { align: 'right', weight: 700 });
    });
  }

  // slow neon breathe: fades in and out with a swelling glow halo
  pulseText(c, str, x, y, size, color, clk, period = 2.4) {
    const t = 0.5 - 0.5 * Math.cos((clk * Math.PI * 2) / period); // 0..1, smooth
    const a = 0.25 + 0.75 * t;
    c.save();
    c.shadowColor = color;
    c.shadowBlur = (8 + 30 * t) * this.hs * this.dpr;
    text(c, str, x, y, size, color, { alpha: a * 0.6 });
    c.restore();
    text(c, str, x, y, size, color, { alpha: a });
  }

  drawOverlays(c, g, input) {
    const clk = g.clock;
    if (g.msg && g.state !== 'attract') {
      const age = clk - g.msg.at;
      const pop = 1 + Math.max(0, 0.15 - age) * 3;
      const a = Math.min(1, (g.msg.dur - age) * 3);
      c.save();
      c.translate(300, 760);
      c.scale(pop, pop);
      text(c, g.msg.text, 0, 0, 40, g.msg.color, { alpha: a });
      c.restore();
    }

    if (g.state === 'attract') {
      this.dim(c, 0.55);
      // steady, warm glow: a soft wide halo under the crisp lettering
      c.save();
      const T = g.table, th = T.theme;
      c.shadowColor = th.logo;
      c.shadowBlur = 40 * this.hs * this.dpr;
      // game logo: always NEON WIZARD; the table's own name shows in the picker below
      text(c, 'NEON', 300, 240, 120, th.logo, { alpha: 0.5 });
      c.restore();
      text(c, 'NEON', 300, 240, 120, th.logo);
      text(c, 'W I Z A R D', 300, 320, 40, th.sub);
      text(c, 'P I N B A L L', 300, 362, 16, C.violet, { weight: 700 });
      // table picker
      const ti = TABLES.findIndex((t) => t.id === T.id);
      text(c, input.lastDevice === 'gamepad' ? 'CHOOSE TABLE  ·  LB / RB' : 'CHOOSE TABLE  ·  ← / →', 300, 402, 11, C.violet, { weight: 700 });
      text(c, '◀', 150, 432, 18, C.amber, { alpha: blink(clk, 1) ? 1 : 0.5 });
      text(c, '▶', 450, 432, 18, C.amber, { alpha: blink(clk, 1) ? 1 : 0.5 });
      text(c, T.name, 300, 432, 20, C.amber);
      if (TABLES.length <= 12) {
        TABLES.forEach((t, i) => {
          c.beginPath(); c.arc(300 + (i - (TABLES.length - 1) / 2) * 16, 456, 3.5, 0, Math.PI * 2);
          c.fillStyle = i === ti ? C.amber : 'rgba(255,184,0,0.25)'; c.fill();
        });
      } else text(c, `${ti + 1} / ${TABLES.length}`, 300, 456, 11, C.amber, { weight: 700 });
      this.pulseText(c, input.lastDevice === 'gamepad' ? 'PRESS START' : 'PRESS ENTER', 300, 500, 30, C.lime, clk);
      this.controls(c, input, 560, true);
      this.highTable(c, g, 810);
    } else if (g.state === 'gameover') {
      this.dim(c, 0.7);
      text(c, 'GAME OVER', 300, 260, 64, C.mag);
      text(c, fmt(g.score), 300, 350, 44, C.cyan);
      if (g.entry) {
        text(c, 'NEW HIGH SCORE!', 300, 440, 24, C.amber);
        text(c, 'ENTER YOUR INITIALS', 300, 480, 14, C.violet, { weight: 700 });
        g.entry.letters.forEach((li, i) => {
          const x = 240 + i * 60;
          const cur = i === g.entry.pos;
          text(c, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[li], x, 560, 56, cur ? C.lime : C.cyan, { alpha: cur && !blink(clk, 3) ? 0.5 : 1 });
          if (cur) { text(c, '▲', x, 510, 14, C.lime); text(c, '▼', x, 610, 14, C.lime); }
        });
        text(c, input.lastDevice === 'gamepad' ? 'D-PAD TO CHANGE · A TO CONFIRM' : 'TYPE OR ↑↓←→ · ENTER TO CONFIRM', 300, 660, 13, C.violet, { weight: 700 });
      } else {
        this.highTable(c, g, 450);
        if (g.goT > 1.2) this.pulseText(c, input.lastDevice === 'gamepad' ? 'PRESS START' : 'PRESS ENTER', 300, 700, 26, C.lime, clk);
      }
    } else if (g.paused) {
      this.dim(c, 0.6);
      text(c, 'PAUSED', 300, 380, 72, C.cyan);
      text(c, input.lastDevice === 'gamepad' ? 'START TO RESUME' : 'P / ESC TO RESUME', 300, 450, 18, C.violet, { weight: 700 });
      this.controls(c, input, 540);
    }

    if (g.toast) {
      const age = clk - g.toast.at;
      const a = Math.min(1, age * 5, (g.toast.dur - age) * 3);
      c.globalAlpha = a;
      c.fillStyle = 'rgba(10,4,30,0.85)';
      c.fillRect(90, VH - 96, 420, g.toast.sub ? 62 : 44);
      c.globalAlpha = 1;
      c.beginPath(); c.rect(90, VH - 96, 420, g.toast.sub ? 62 : 44);
      glow(c, C.cyan, 1.5, a);
      text(c, g.toast.text, 300, VH - 74, 16, C.lime, { alpha: a });
      if (g.toast.sub) text(c, g.toast.sub, 300, VH - 50, 10, C.violet, { alpha: a, weight: 600 });
    }
  }

  drawDebug(ctx, g, input) {
    const pad = input.pad;
    const lines = [
      `fps-ish dt | state=${g.state} paused=${g.paused} tilt=${g.tilt.toFixed(2)} device=${input.lastDevice}`,
      g.ball ? `ball x=${g.ball.x.toFixed(0)} y=${g.ball.y.toFixed(0)} vx=${g.ball.vx.toFixed(0)} vy=${g.ball.vy.toFixed(0)}` : 'ball: none',
      `plunger pull=${g.plunger.pull.toFixed(2)} analog=${input.analog.plunge.toFixed(2)}`,
      pad ? `pad: ${pad.id.slice(0, 60)}  mapping=${pad.mapping || 'none'}` : 'pad: not connected (press a button)',
    ];
    if (pad) {
      lines.push('buttons: ' + pad.buttons.map((b, i) => (b.pressed ? `[${i}]` : b.value > 0.05 ? `${i}:${b.value.toFixed(1)}` : `${i}`)).join(' '));
      lines.push('axes: ' + pad.axes.map((a) => a.toFixed(2)).join('  '));
      lines.push('rumble: ' + (pad.vibrationActuator ? 'yes' : 'no'));
    }
    const fs = 12 * this.dpr;
    ctx.font = `${fs}px ui-monospace, Menlo, monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(0, 0, this.canvas.width, (lines.length + 0.6) * fs * 1.3);
    ctx.fillStyle = '#a6ff00';
    lines.forEach((l, i) => ctx.fillText(l, 6 * this.dpr, 4 * this.dpr + i * fs * 1.3));
  }
}
