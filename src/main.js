import { Input } from './input.js';
import { Sound } from './audio.js';
import { FX } from './particles.js';
import { Game, STEP } from './game.js';
import { Renderer } from './render.js';
import { loadCustom } from './tablestore.js';
import { Editor } from './editor.js';

loadCustom(); // custom tables must be registered before Game restores the last table

const input = new Input();
const audio = new Sound();
const fx = new FX();
const game = new Game(input, audio, fx);
const $ = (id) => document.getElementById(id);
const renderer = new Renderer({ back: $('back'), table: $('table'), hud: $('hud') }, game.table);

addEventListener('keydown', () => audio.unlock());
addEventListener('pointerdown', () => audio.unlock());
addEventListener('blur', () => { if (game.state === 'play') game.paused = true; });

const editor = new Editor({ game, input });
game.onEdit = () => editor.open();

window.__pinball = game;
window.__renderer = renderer; // handy for console debugging

let last = performance.now();
let acc = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (editor.isOpen) { requestAnimationFrame(loop); return; }
  input.poll();
  game.frame(dt);
  if (input.pressed('angle') && !game.entry) game.showToast(`TABLE ANGLE ${renderer.cycleTilt()}°`);
  if (!game.paused) {
    acc += dt;
    while (acc >= STEP) { game.step(STEP); acc -= STEP; }
    fx.update(dt);
  }
  renderer.draw(game, input);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
