import { fontsReady } from '../core/view';
import { ProductViewer } from '../site/product';
import { LineupScene } from '../site/lineup';
import { stageReady } from '../site/studio';

const COLOURS: Record<string, { name: string; tag: string; alt: string }> = {
  cloud: { name: 'Cloud', tag: 'c-ink', alt: 'White Wawabot on a turntable' },
  sunny: { name: 'Sunny', tag: 'c-yellow', alt: 'Yellow Wawabot on a turntable' },
  lime: { name: 'Lime', tag: 'c-lime', alt: 'Lime green Wawabot on a turntable' },
  sky: { name: 'Sky', tag: 'c-cyan', alt: 'Sky blue Wawabot on a turntable' },
  berry: { name: 'Berry', tag: 'c-pink', alt: 'Berry pink Wawabot on a turntable' },
};
const state: { colour: string; reserved: string | null } = { colour: 'sky', reserved: null };

const productEl = document.getElementById('productStage')!;
const badge = document.getElementById('productBadge')!;
const list = document.getElementById('swatchList')!;
const btn = document.getElementById('reserveBtn')!;
const status = document.getElementById('reserveStatus')!;
let viewer: ProductViewer | null = null;

function renderReserve() {
  if (state.reserved) {
    btn.textContent = 'Undo reservation';
    status.textContent = 'Reserved: one Wawabot in ' + COLOURS[state.reserved].name + '. Nothing is charged, this is a demo.';
  } else {
    btn.innerHTML = 'Reserve one · <span class="od-nowrap">$42</span>';
    status.textContent = '';
  }
}

function renderProduct() {
  const c = COLOURS[state.colour];
  badge.className = 'product-badge tag ' + c.tag;
  badge.textContent = c.name;
  productEl.setAttribute('aria-label', c.alt + '. It watches your pointer; click to poke it, drag to turn it.');
  viewer?.setColour(state.colour);
  renderReserve();
}

list.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (t?.name === 'colour' && COLOURS[t.value]) {
    state.colour = t.value;
    if (state.reserved) state.reserved = t.value;
    renderProduct();
  }
});
btn.addEventListener('click', () => {
  state.reserved = state.reserved ? null : state.colour;
  renderReserve();
});

// Reveal on scroll
const reveals = document.querySelectorAll('.reveal');
const io = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
}, { rootMargin: '0px 0px -10% 0px' });
reveals.forEach((el) => io.observe(el));

/** Start a 3D stage only when it gets close to the viewport. */
function whenNear(el: HTMLElement, start: () => Promise<unknown>) {
  const obs = new IntersectionObserver((en) => {
    if (!en.some((e) => e.isIntersecting)) return;
    obs.disconnect();
    start().then(() => stageReady(el), (err) => stageReady(el, err));
  }, { rootMargin: '400px 0px' });
  obs.observe(el);
}

// ---------- Talking & tooting ----------
const speech = document.getElementById('speech')!;
const talkForm = document.getElementById('talkForm') as HTMLFormElement;
const talkInput = document.getElementById('talkInput') as HTMLInputElement;
const tootBtn = document.getElementById('tootBtn')!;
const soundBtn = document.getElementById('soundBtn')!;
let hideTimer = 0;

function showSpeech(text: string, shown: number, done: boolean) {
  clearTimeout(hideTimer);
  speech.hidden = false;
  // Letters appear in time with the babble; the full sentence stays readable for screen readers.
  speech.textContent = text.slice(0, Math.max(1, shown));
  speech.setAttribute('aria-label', text);
  if (done) hideTimer = window.setTimeout(() => (speech.hidden = true), 2200);
}

/** Any button press counts as the user gesture browsers require before playing sound. */
const withSound = (fn: () => void) => () => { viewer?.voice.unlock(); fn(); };

talkForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = talkInput.value.trim() || 'Wawa!';
  withSound(() => viewer?.say(text))();
  talkInput.select();
});
talkForm.querySelectorAll<HTMLButtonElement>('[data-say]').forEach((b) => {
  b.addEventListener('click', withSound(() => viewer?.say(b.dataset.say!)));
});
tootBtn.addEventListener('click', withSound(() => viewer?.toot()));
soundBtn.addEventListener('click', () => {
  if (!viewer) return;
  viewer.voice.unlock();
  viewer.voice.muted = !viewer.voice.muted;
  const on = !viewer.voice.muted;
  soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  soundBtn.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  soundBtn.title = on ? 'Sound on' : 'Sound off';
});

fontsReady().then(() => {
  ProductViewer.create(productEl, state.colour).then((v) => {
    viewer = v;
    v.onSpeech = showSpeech;
    stageReady(productEl);
    // A silent hello (browsers only allow sound after you interact).
    window.setTimeout(() => v.say('Hi! Type something for me to say.'), 900);
  }, (err) => stageReady(productEl, err));
  const lineupEl = document.getElementById('lineupStage')!;
  whenNear(lineupEl, () => LineupScene.create(lineupEl));
});
