// Unified keyboard + gamepad input. Call poll() once per frame, then use
// held(action) / pressed(action). Gamepad uses the W3C "standard" mapping.

const KEYMAP = {
  flipL: ['KeyZ', 'ShiftLeft', 'ArrowLeft'],
  flipR: ['Slash', 'ShiftRight', 'ArrowRight'],
  plunge: ['Space', 'ArrowDown'],
  nudgeL: ['KeyX'],
  nudgeR: ['Period'],
  nudgeU: ['ArrowUp'],
  start: ['Enter'],
  pause: ['KeyP', 'Escape'],
  confirm: ['Enter', 'Space'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  debug: ['KeyG'],
  mute: ['KeyM'],
  angle: ['KeyT'],
  edit: ['KeyE'],
};
const ALL_KEYS = new Set(Object.values(KEYMAP).flat());

export class Input {
  constructor() {
    this.keys = new Set();
    this.tapped = new Set(); // keys pressed since last poll (catches sub-frame taps)
    this.cur = {};
    this.prev = {};
    this.analog = { plunge: 0 };
    this.lastDevice = 'keyboard';
    this.pad = null;
    this.typed = [];
    this.anyPressed = false;
    this.onConnect = null;
    this.suspended = false; // true while a DOM overlay (table editor) has the keyboard

    addEventListener('keydown', (e) => {
      if (this.suspended) return;
      if (ALL_KEYS.has(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.tapped.add(e.code);
      this.lastDevice = 'keyboard';
      if (!e.repeat && /^Key[A-Z]$/.test(e.code)) this.typed.push(e.code.slice(3));
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('gamepadconnected', (e) => this.onConnect?.(e.gamepad, true));
    addEventListener('gamepaddisconnected', (e) => this.onConnect?.(e.gamepad, false));
  }

  getPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  poll() {
    const s = {};
    if (this.suspended) { this.keys.clear(); this.tapped.clear(); }
    for (const a in KEYMAP) s[a] = KEYMAP[a].some((k) => this.keys.has(k) || this.tapped.has(k));
    this.tapped.clear();
    this.analog.plunge = 0;

    const pad = (this.pad = this.getPad());
    if (pad) {
      const b = (i) => {
        const btn = pad.buttons[i];
        return !!btn && (btn.pressed || btn.value > 0.3);
      };
      const ax = (i) => pad.axes[i] || 0;
      const lx = ax(0), ly = ax(1), ry = ax(3);
      const ps = {
        flipL: b(4) || b(6) || b(14),
        flipR: b(5) || b(7) || b(1) || b(15),
        plunge: b(0) || b(13),
        nudgeL: lx < -0.85,
        nudgeR: lx > 0.85,
        nudgeU: ly < -0.85,
        start: b(9),
        pause: b(9),
        confirm: b(0) || b(9),
        angle: b(8),
        up: b(12) || ly < -0.6,
        down: b(13) || ly > 0.6,
        left: b(14) || lx < -0.6,
        right: b(15) || lx > 0.6,
      };
      const analogPlunge = ry > 0.15 ? Math.min(1, (ry - 0.15) / 0.8) : 0;
      this.analog.plunge = analogPlunge;
      let active = analogPlunge > 0;
      for (const a in ps) if (ps[a]) { s[a] = true; active = true; }
      if (active) this.lastDevice = 'gamepad';
    }

    this.prev = this.cur;
    this.cur = s;
    this.anyPressed = Object.keys(s).some((a) => s[a] && !this.prev[a]);
  }

  held(a) { return !!this.cur[a]; }
  pressed(a) { return !!this.cur[a] && !this.prev[a]; }

  takeTyped() { const t = this.typed; this.typed = []; return t; }

  rumble(strong, weak, ms) {
    const va = this.pad && this.pad.vibrationActuator;
    if (!va || !va.playEffect) return;
    try {
      const p = va.playEffect('dual-rumble', {
        startDelay: 0, duration: ms,
        strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak),
      });
      p?.catch?.(() => {});
    } catch { /* unsupported */ }
  }
}
