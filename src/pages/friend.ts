import { fontsReady } from '../core/view';
import { FriendScene } from '../site/friend';
import { stageReady } from '../site/studio';

/*
 * friend.html: the intro ad, played in time with the recorded voiceover.
 * Start resets everyone to their marks and runs the timeline from 0 s of the voiceover.
 * The voiceover (media/ad-vo.m4a) is served by the dev server only; without it the timeline
 * runs on the wall clock and you line it up in the editor from the moment you pressed Start.
 */

const stage = document.getElementById('stage')!;
const speech = document.getElementById('speech')!;
const title = document.getElementById('title')!;
const playBtn = document.getElementById('playBtn') as HTMLButtonElement;
const time = document.getElementById('time')!;
const voToggle = document.getElementById('voToggle')!;
const voCheck = document.getElementById('voCheck') as HTMLInputElement;
const titleCheck = document.getElementById('titleCheck') as HTMLInputElement;

let scene: FriendScene | null = null;
let hideTimer = 0;

const vo = new Audio('/media/ad-vo.m4a');
vo.preload = 'auto';
vo.addEventListener('canplaythrough', () => (voToggle.hidden = false), { once: true });

function render() {
  const playing = !!scene?.playing;
  document.body.classList.toggle('playing', playing);
  playBtn.textContent = playing ? '■ Stop' : '▶ Start';
  playBtn.setAttribute('aria-pressed', String(playing));
}

function toggle() {
  if (!scene) return;
  if (scene.playing) scene.stop();
  else {
    scene.audio = !voToggle.hidden && voCheck.checked ? vo : null;
    void scene.start();
  }
  render();
}

playBtn.addEventListener('click', toggle);
titleCheck.addEventListener('change', () => document.body.classList.toggle('no-title', !titleCheck.checked));

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'Space') { e.preventDefault(); toggle(); playBtn.blur(); return; }
  if (e.key === 'Escape' && scene?.playing) { scene.stop(); render(); return; }
  if (e.key === 'h' || e.key === 'H') { document.body.classList.toggle('clean'); return; }
  if (!scene || scene.playing) return;
  scene.voice.unlock();
  if (e.key === '1') scene.say(['Hi, friend!', 'Wawa!', 'Where to next?', 'I like you!'][Math.floor(Math.random() * 4)]);
  if (e.key === '2') scene.laugh();
  if (e.key === '3') scene.toot();
  if (e.key === '4') scene.bff();
});

stage.addEventListener('click', (e) => { scene?.voice.unlock(); scene?.walkTo(e.clientX, e.clientY); });

function showSpeech(text: string, shown: number, done: boolean) {
  clearTimeout(hideTimer);
  if (!text) { speech.hidden = true; return; }
  speech.hidden = false;
  speech.textContent = text.slice(0, Math.max(1, shown));
  speech.setAttribute('aria-label', text);
  if (done) hideTimer = window.setTimeout(() => (speech.hidden = true), 900);
}

function tick() {
  if (scene) {
    speech.style.left = scene.bubble.x + 'px';
    speech.style.top = scene.bubble.y + 'px';
    time.textContent = scene.t.toFixed(1) + ' s';
  }
  requestAnimationFrame(tick);
}

fontsReady().then(() => FriendScene.create(stage)).then((s) => {
  scene = s;
  s.onSpeech = showSpeech;
  s.onTitle = (show) => title.classList.toggle('show', show);
  s.onEnd = render;
  stageReady(stage);
  // ?t=12.5 jumps to a moment and holds it (for checking a beat).
  const t = Number(new URLSearchParams(location.search).get('t'));
  if (t > 0) s.seek(t);
  (window as unknown as { __friend: FriendScene }).__friend = s;
  render();
  tick();
}, (err) => stageReady(stage, err));
