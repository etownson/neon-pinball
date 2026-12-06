// Game rules, state machine and physics stepping.
import { buildTable, TABLES, COLORS as C } from './table.js';
import { collideCapsule, collideCircle, collideFlipper } from './physics.js';

export const STEP = 1 / 480;
const MAXV = 2900;
const BALLS = 3;
const BALL_R = 11;
const HS_KEY = 'neonNebula.highScores.v1'; // Neon Nebula keeps the original key
const TABLE_KEY = 'neonNebula.table.v1';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const fmt = (n) => Math.round(n).toLocaleString('en-US');

export class Game {
  constructor(input, audio, fx) {
    this.input = input;
    this.audio = audio;
    this.fx = fx;
    let saved = null;
    try { saved = localStorage.getItem(TABLE_KEY); } catch { /* ignore */ }
    this.loadTable(saved);
    this.plunger = { pull: 0, maxPull: 0, locked: false, firedAt: -9 };
    this.state = 'attract';
    this.time = 0;   // game time (stops while paused)
    this.clock = 0;  // wall time for animation
    this.paused = false;
    this.debug = false;
    this.msg = null;
    this.toast = null;
    this.score = 0;
    this.ballNum = 0;
    this.ball = null;
    this.trail = [];
    this.entry = null;
    this.onEdit = null; // set by main: opens the table editor
    this.resetBallVars();
    input.onConnect = (pad, on) =>
      this.showToast(on ? 'GAMEPAD CONNECTED' : 'GAMEPAD DISCONNECTED', pad?.id?.slice(0, 48) ?? '');
  }

  // ---------- tables ----------
  loadTable(id) {
    this.table = buildTable(id);
    this.tableId = this.table.id;
    this.flippers = this.table.flippers.map((f) => ({ ...f, angle: f.rest, omega: 0 }));
    this.high = this.loadHigh();
  }

  // Step through the table list (attract mode only).
  cycleTable(dir) {
    const i = TABLES.findIndex((t) => t.id === this.tableId);
    this.selectTable(TABLES[(i + dir + TABLES.length) % TABLES.length].id);
    this.audio.rollover();
  }

  // Load a table (built-in or custom) and remember it; returns to attract mode.
  selectTable(id) {
    this.loadTable(id);
    try { localStorage.setItem(TABLE_KEY, this.tableId); } catch { /* ignore */ }
    this.state = 'attract';
    this.ball = null;
    this.paused = false;
    this.resetBallVars();
  }

  // ---------- persistence ----------
  get hsKey() { return this.tableId === 'nebula' ? HS_KEY : `neonNebula.highScores.${this.tableId}.v1`; }

  loadHigh() {
    try {
      const v = JSON.parse(localStorage.getItem(this.hsKey));
      if (Array.isArray(v) && v.length) return v;
    } catch { /* ignore */ }
    return [
      { name: 'NEO', score: 250000 },
      { name: 'VLT', score: 150000 },
      { name: 'ION', score: 100000 },
      { name: 'ARC', score: 50000 },
      { name: 'HUE', score: 25000 },
    ];
  }
  saveHigh() {
    try { localStorage.setItem(this.hsKey, JSON.stringify(this.high)); } catch { /* ignore */ }
  }

  // ---------- messages ----------
  showMsg(text, color = C.cyan, dur = 1.6) { this.msg = { text, color, at: this.clock, dur }; }
  showToast(text, sub = '') { this.toast = { text, sub, at: this.clock, dur: 3.2 }; }

  addScore(base, x, y, color = C.white) {
    const v = base * this.mult;
    this.score += v;
    if (x != null) this.fx.popup(x, y, fmt(v), color);
  }

  // ---------- flow ----------
  resetBallVars() {
    this.mult = 1;
    this.bonusX = 1;
    this.tilt = 0;
    this.tilted = false;
    this.tiltWarned = false;
    this.combo = 0;
    this.lastOrbit = -99;
    this.ballSaveUntil = 0;
    this.saveArmed = true;
    this.skillLane = Math.floor(Math.random() * this.table.rollovers.length);
    this.skillUntil = 0;
    this.stuckT = 0;
    this.stats = { bumpers: 0, lanes: 0, orbits: 0, targets: 0 };
    this.neonResetAt = 0;
    this.lanesResetAt = 0;
    for (const t of this.table.targets) t.lit = false;
    for (const r of this.table.rollovers) r.lit = false;
  }

  startGame() {
    this.audio.unlock();
    this.audio.start();
    this.score = 0;
    this.ballNum = 1;
    this.time = 0;
    this.plunger.locked = true;
    this.newBall();
  }

  newBall() {
    this.resetBallVars();
    this.placeBall();
    this.showMsg(`BALL ${this.ballNum}`, C.cyan, 1.4);
  }

  placeBall() {
    const p = this.table.plunger;
    this.ball = { x: p.x, y: p.restY - BALL_R - 3, vx: 0, vy: 0, r: BALL_R };
    this.trail = [];
    this.state = 'play';
  }

  ballInLane() {
    const b = this.ball;
    const T = this.table;
    return !!b && b.x > T.laneX && b.y > T.plunger.restY - 100;
  }

  onDrain() {
    if (this.state !== 'play') return;
    if (!this.tilted && this.time < this.ballSaveUntil) {
      this.ballSaveUntil = 0;
      this.placeBall();
      this.showMsg('BALL SAVED', C.lime);
      this.audio.save();
      this.input.rumble(0.2, 0.5, 150);
      return;
    }
    this.ball = null;
    this.audio.drain();
    this.input.rumble(0.9, 0.4, 350);
    this.fx.kick(6);
    const s = this.stats;
    const bonus = this.tilted ? 0 : (s.bumpers * 100 + s.lanes * 2000 + s.orbits * 500 + s.targets * 250) * this.bonusX;
    this.score += bonus;
    this.showMsg(this.tilted ? 'TILT · NO BONUS' : `BONUS ${fmt(bonus)}`, C.amber, 2.2);
    this.state = 'drained';
    this.drainT = 2.4;
  }

  nextBall() {
    this.ballNum++;
    if (this.ballNum > BALLS) this.gameOver();
    else this.newBall();
  }

  gameOver() {
    this.state = 'gameover';
    this.goT = 0;
    const qualifies = this.high.length < 5 || this.score > this.high[this.high.length - 1].score;
    this.entry = qualifies && this.score > 0 ? { letters: [0, 0, 0], pos: 0 } : null;
    this.input.takeTyped();
    this.audio.arp([784, 659, 523, 392, 262], 0.12, 'triangle', 0.2);
  }

  // ---------- per-frame logic ----------
  frame(dt) {
    const I = this.input;
    this.clock += dt;
    if (I.anyPressed) this.audio.unlock();
    if (I.pressed('debug')) this.debug = !this.debug;
    if (I.pressed('mute')) this.showToast(this.audio.toggleMute() ? 'SOUND OFF' : 'SOUND ON');
    if (this.toast && this.clock - this.toast.at > this.toast.dur) this.toast = null;
    if (this.msg && this.clock - this.msg.at > this.msg.dur) this.msg = null;

    if (this.state === 'attract') {
      if (I.pressed('start') || I.pressed('confirm')) this.startGame();
      else if (I.pressed('left') || I.pressed('flipL')) this.cycleTable(-1);
      else if (I.pressed('right') || I.pressed('flipR')) this.cycleTable(1);
      else if (I.pressed('edit')) this.onEdit?.();
      return;
    }
    if (this.state === 'gameover') { this.updateGameOver(dt); return; }

    if (I.pressed('pause')) this.paused = !this.paused;
    if (this.paused) return;
    this.updatePlay(dt);
  }

  updateGameOver(dt) {
    const I = this.input;
    this.goT += dt;
    const e = this.entry;
    if (e) {
      if (I.pressed('up')) e.letters[e.pos] = (e.letters[e.pos] + 1) % 26;
      if (I.pressed('down')) e.letters[e.pos] = (e.letters[e.pos] + 25) % 26;
      if (I.pressed('left')) e.pos = Math.max(0, e.pos - 1);
      if (I.pressed('right')) e.pos = Math.min(2, e.pos + 1);
      for (const ch of I.takeTyped()) {
        if (e.pos > 2) break;
        e.letters[e.pos] = LETTERS.indexOf(ch);
        e.pos++;
      }
      if (I.pressed('confirm') && this.goT > 0.6) e.pos++;
      if (e.pos > 2) {
        const name = e.letters.map((i) => LETTERS[i]).join('');
        this.high.push({ name, score: this.score });
        this.high.sort((a, b) => b.score - a.score);
        this.high = this.high.slice(0, 5);
        this.saveHigh();
        this.entry = null;
        this.goT = 0;
        this.audio.jingle();
      }
      return;
    }
    if (this.goT > 1.2 && (I.pressed('start') || I.pressed('confirm'))) {
      this.state = 'attract';
    }
  }

  updatePlay(dt) {
    const I = this.input;
    this.time += dt;

    if (this.state === 'drained') {
      this.drainT -= dt;
      if (this.drainT <= 0) this.nextBall();
      return;
    }

    if (!this.tilted) {
      if (I.pressed('flipL')) { this.audio.flipper(); this.laneShift(-1); I.rumble(0, 0.25, 40); }
      if (I.pressed('flipR')) { this.audio.flipper(); this.laneShift(1); I.rumble(0, 0.25, 40); }
    }

    this.updatePlunger(dt);

    if (I.pressed('nudgeL')) this.nudge(-1, 0);
    if (I.pressed('nudgeR')) this.nudge(1, 0);
    if (I.pressed('nudgeU')) this.nudge(0, -1);
    this.tilt = Math.max(0, this.tilt - dt * 0.7);

    const T = this.table;
    if (this.neonResetAt && this.time > this.neonResetAt) { T.targets.forEach((t) => (t.lit = false)); this.neonResetAt = 0; }
    if (this.lanesResetAt && this.time > this.lanesResetAt) { T.rollovers.forEach((r) => (r.lit = false)); this.lanesResetAt = 0; }

    // Spinner scoring
    for (const sp of T.spinners) {
      sp.angle += sp.spin * dt;
      sp.acc += Math.abs(sp.spin) * dt;
      sp.spin *= Math.pow(0.12, dt);
      if (Math.abs(sp.spin) < 0.3) sp.spin = 0;
      while (sp.acc > Math.PI) { sp.acc -= Math.PI; this.addScore(25); this.audio.spinner(); }
    }

    // Stuck-ball rescue
    const b = this.ball;
    if (b) {
      const speed = Math.hypot(b.vx, b.vy);
      const holding = I.held('flipL') || I.held('flipR');
      if (speed < 25 && !this.ballInLane() && !holding) {
        this.stuckT += dt;
        if (this.stuckT > 3.5) {
          b.vy = -700; b.vx = (Math.random() - 0.5) * 400;
          this.stuckT = 0;
          this.showMsg('AUTO NUDGE', C.violet, 1);
        }
      } else this.stuckT = 0;

      this.trail.push({ x: b.x, y: b.y });
      if (this.trail.length > 16) this.trail.shift();
    }
  }

  updatePlunger(dt) {
    const P = this.plunger, I = this.input;
    const a = I.analog.plunge;
    if (P.locked) {
      if (!I.held('plunge') && a < 0.05) P.locked = false;
      else return;
    }
    if (a > 0.04) {
      P.pull = a;
      P.maxPull = Math.max(P.maxPull, a);
    } else if (I.held('plunge')) {
      P.pull = Math.min(1, P.pull + dt * 1.1);
      P.maxPull = P.pull;
    } else if (P.maxPull > 0.02) {
      this.fire(P.maxPull);
      P.pull = 0; P.maxPull = 0;
    } else P.pull = 0;
  }

  fire(power) {
    this.plunger.firedAt = this.clock;
    if (!this.ballInLane()) return;
    const b = this.ball;
    const ph = this.table.physics;
    b.vy = -(ph.launchMin + (ph.launchMax - ph.launchMin) * power);
    b.vx = 0;
    this.audio.launch(power);
    this.input.rumble(0.5 * power, 0.7 * power, 140);
    if (this.saveArmed) {
      this.ballSaveUntil = this.time + 8;
      this.skillUntil = this.time + 5;
      this.saveArmed = false;
    }
  }

  nudge(dx, dy) {
    const b = this.ball;
    if (!b || this.tilted) return;
    b.vx += dx * 220;
    b.vy += dy * 260;
    this.tilt += 1;
    this.fx.kick(7);
    this.audio.nudge();
    this.input.rumble(0.6, 0.2, 90);
    if (this.tilt > 4.2) {
      this.tilted = true;
      this.showMsg('TILT', C.mag, 3);
      this.audio.tilt();
      this.input.rumble(1, 1, 600);
    } else if (this.tilt > 2.8 && !this.tiltWarned) {
      this.tiltWarned = true;
      this.showMsg('DANGER', C.amber, 1.2);
    }
    if (this.tilt < 2) this.tiltWarned = false;
  }

  laneShift(dir) {
    const r = this.table.rollovers;
    const lit = r.map((x) => x.lit), n = r.length;
    r.forEach((x, i) => (x.lit = lit[(i - dir + n) % n]));
  }

  // ---------- physics ----------
  step(dt) {
    if (this.paused) return;
    const I = this.input;
    const live = this.state === 'play' && !this.tilted;
    const ph = this.table.physics;
    for (const f of this.flippers) {
      const pressed = live || this.state === 'attract'
        ? (f.side === 'L' ? I.held('flipL') : I.held('flipR'))
        : false;
      const target = pressed ? f.up : f.rest;
      const diff = target - f.angle;
      if (Math.abs(diff) > 1e-6) {
        const speed = pressed ? ph.flipUp : ph.flipDown;
        let na = f.angle + Math.sign(diff) * speed * dt;
        if (Math.sign(target - na) !== Math.sign(diff)) na = target;
        f.omega = (na - f.angle) / dt;
        f.angle = na;
      } else f.omega = 0;
    }

    const b = this.ball;
    if (!b || this.state !== 'play') return;

    b.vy += ph.gravity * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    const T = this.table;
    for (const w of T.walls) {
      if (w.oneWay && (b.x - w.ax) * w.nx + (b.y - w.ay) * w.ny < 0) continue;
      const h = collideCapsule(b, w.ax, w.ay, w.bx, w.by, w.r, w.e);
      if (h && w.kind !== 'wall' && w.kind !== 'gate') this.onWallHit(w, h);
    }
    for (const bm of T.bumpers) {
      const h = collideCircle(b, bm.x, bm.y, bm.r, 0.4);
      if (h) this.onBumper(bm, h);
    }
    for (const f of this.flippers) collideFlipper(b, f, 0.22);

    const P = T.plunger;
    const py = P.restY + this.plunger.pull * P.travel;
    // One-way: the head only supports/pushes the ball from below. After a deep
    // pull the head snaps back above the ball, which must pass through it.
    if (b.y < py) collideCapsule(b, P.x0, py, P.x1, py, 3, 0.1);

    const sp = Math.hypot(b.vx, b.vy);
    if (sp > MAXV) { b.vx *= MAXV / sp; b.vy *= MAXV / sp; }

    for (const s of T.sensors) {
      const dx = b.x - s.x, dy = b.y - s.y;
      const inside = dx * dx + dy * dy < s.r * s.r;
      if (inside && !s.inside) this.onSensor(s);
      s.inside = inside;
    }

    if (b.y > 1130) this.onDrain();
  }

  onWallHit(w, h) {
    const b = this.ball;
    if (w.kind === 'sling') {
      const s = this.table.slings[w.ref];
      if (h.vn < -60 && this.clock - s.flashAt > 0.08) {
        const k = this.table.physics.slingKick;
        b.vx += h.nx * k; b.vy += h.ny * k;
        s.flashAt = this.clock;
        this.addScore(10);
        this.audio.sling();
        this.fx.burst(b.x - h.nx * b.r, b.y - h.ny * b.r, C.mag, 10, 260);
        this.input.rumble(0.15, 0.4, 50);
      }
    } else if (w.kind === 'target') {
      if (h.vn < -60) this.hitTarget(this.table.targets[w.ref]);
    }
  }

  onBumper(bm, h) {
    if (this.clock - bm.flashAt < 0.05) return;
    const b = this.ball;
    const k = this.table.physics.bumperKick;
    b.vx += h.nx * k; b.vy += h.ny * k;
    bm.flashAt = this.clock;
    this.stats.bumpers++;
    this.addScore(100, bm.x, bm.y - bm.r - 10, C.cyan);
    this.audio.bumper();
    this.fx.burst(bm.x + h.nx * bm.r, bm.y + h.ny * bm.r, C.cyan, 18, 380);
    this.fx.kick(3);
    this.input.rumble(0.35, 0.6, 70);
  }

  hitTarget(t) {
    t.flashAt = this.clock;
    if (t.lit) { this.addScore(50); return; }
    t.lit = true;
    this.stats.targets++;
    this.addScore(250, t.x, t.y + 26, C.lime);
    this.audio.target();
    this.fx.burst(t.x, t.y, C.lime, 14, 300);
    this.input.rumble(0.2, 0.5, 60);
    if (this.table.targets.every((x) => x.lit)) {
      this.mult = Math.min(5, this.mult + 1);
      this.showMsg(`${this.table.targets.map((t) => t.letter).join('')}  ×${this.mult}`, C.lime, 2);
      this.audio.jingle();
      this.fx.kick(8);
      this.input.rumble(0.8, 0.8, 300);
      this.neonResetAt = this.time + 0.9;
    }
  }

  onSensor(s) {
    const b = this.ball;
    const T = this.table;
    if (s.type === 'rollover') {
      const r = T.rollovers[s.ref];
      r.lit = true;
      this.addScore(100, r.x, r.y + 30, C.amber);
      this.audio.rollover();
      this.fx.burst(r.x, r.y, C.amber, 8, 180);
      if (s.ref === this.skillLane && this.time < this.skillUntil) {
        this.skillUntil = 0;
        this.addScore(5000, r.x, r.y + 50, C.amber);
        this.showMsg('SKILL SHOT', C.amber, 2);
        this.audio.jingle();
        this.input.rumble(0.7, 0.7, 250);
      }
      if (T.rollovers.every((x) => x.lit) && !this.lanesResetAt) {
        this.stats.lanes++;
        this.bonusX = Math.min(5, this.bonusX + 1);
        this.addScore(2000);
        this.showMsg(`BONUS  ×${this.bonusX}`, C.amber, 1.6);
        this.audio.save();
        this.lanesResetAt = this.time + 0.8;
      }
    } else if (s.type === 'orbit') {
      if (b.vy >= 0) return; // count only upward passes
      this.combo = this.time - this.lastOrbit < 4 ? this.combo + 1 : 1;
      this.lastOrbit = this.time;
      this.stats.orbits++;
      this.addScore(500 * this.combo, s.x, s.y, C.amber);
      this.audio.orbit(this.combo);
      this.fx.burst(s.x, s.y, C.amber, 20, 340);
      this.input.rumble(0.3, 0.6, 120);
      if (this.combo > 1) this.showMsg(`COMBO  ×${this.combo}`, C.mag, 1.4);
    } else if (s.type === 'spinner') {
      T.spinners[s.ref].spin += (Math.hypot(b.vx, b.vy) / 22) * (b.vy < 0 ? 1 : -1);
    }
  }

  mission() {
    if (this.state !== 'play') return '';
    if (this.ballInLane()) return this.saveArmed ? 'SKILL SHOT: HIT THE BLINKING LANE' : 'LAUNCH THE BALL';
    if (this.time - this.lastOrbit < 4) return `ORBIT COMBO ×${this.combo} — SHOOT AN ORBIT!`;
    const tg = this.table.targets;
    const lit = tg.filter((t) => t.lit).length;
    if (this.mult < 5) return `SPELL ${tg.map((t) => t.letter).join('·')}  ${lit}/${tg.length}  FOR ×${this.mult + 1}`;
    return 'MAX MULTIPLIER — CHAIN ORBITS';
  }
}
