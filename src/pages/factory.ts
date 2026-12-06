import { app } from '../core/state';
import { fontsReady } from '../core/view';
import { stageReady } from '../site/studio';
import { FactoryView } from '../factory/factoryView';
import { TECH, TechId } from '../core/techniques';

type Station = { id: string; num: string; color: string; title: string; tech: string; body: string; terms: string[]; lab: { href: string; label: string } | null };

const station = (id: TechId, body: string, terms: string[]): Station => ({
  id, num: TECH[id].num, color: TECH[id].color, title: TECH[id].name, tech: TECH[id].tech, body, terms,
  lab: { href: 'lab.html#' + id, label: 'Try ' + TECH[id].name.toLowerCase() + ' in the lab' },
});

const STATIONS: Station[] = [
  { id: 'all', num: 'All', color: 'c-ink', title: 'One line, six techniques', tech: '',
    body: 'A blank body goes in at one end and a boxed Wawabot walks out at the other. Every machine on the way is driven by a different procedural animation technique, in the same order as the lab.',
    terms: [], lab: null },
  station('spring', 'Blank bodies fall through a tube from the floor above and land on a tray. Instead of stopping dead, each one squashes and wobbles back on a damped spring. Two numbers, speed and damping, set the whole feel.',
    ['stiffness', 'damping', 'overshoot']),
  station('twobone', 'Two arms fit the mouth and the eye. Each one is a shoulder, an elbow and a wrist: give the wrist a target and the law of cosines places the elbow.',
    ['law of cosines', 'elbow direction', 'reach clamp']),
  station('fabrik', 'A tentacle arm sprays the paint. With this many joints there is no formula, so the chain reaches forward to the target, then back to its base, until it fits.',
    ['forward pass', 'backward pass', 'solver passes']),
  station('lookat', 'The scanner inspects every robot. From here every robot and every wall camera turns towards the cursor, easing in on the spring from station 01.',
    ['aim angles', 'angle limits', 'damped tracking']),
  station('rope', 'Finished robots are boxed under hanging lamps. The lamp cords are chains of points that only know how far apart they should be, and the box swings in on the station 01 spring.',
    ['Verlet integration', 'distance constraints', 'solver passes']),
  station('gait', 'A legged carrier walks the boxes up to shipping. Each segment follows the one ahead, and each foot stays planted until the body has moved too far, then steps, stairs included.',
    ['follow the leader', 'stride length', 'alternating feet']),
];

const ARROW = '<svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const ARROW_BACK = '<svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';

const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const state = { mode: 'scroll' as 'scroll' | 'full', index: 0 };
/**
 * ?clean: the factory alone, edge to edge, with no header, card or station bar (for capturing
 * visuals). Drag orbits, wheel zooms, arrow keys change station, N night, D debug. The cursor
 * hides when it stops moving.
 */
const clean = new URLSearchParams(location.search).has('clean');
if (clean) document.body.classList.add('clean');

const $ = (id: string) => document.getElementById(id)!;
const scrollView = $('scrollView'), fullView = $('fullView'), stepsEl = $('steps');
const sceneFrame = $('sceneFrame'), sceneTag = $('sceneTag'), sceneName = $('sceneName');
const fsViewport = $('fsViewport'), fsCard = $('fsCard'), bar = $('stationBar'), pillsEl = $('stationPills');
const nightBtn = $('nightBtn');
let fv: FactoryView | null = null;

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const kicker = (st: Station, i: number) =>
  `<p class="st-kicker od-row"><span class="tag ${st.color}">${esc(st.num)}</span><span class="mono muted">${i === 0 ? 'Overview' : 'Station ' + st.num + ' · ' + esc(st.tech)}</span></p>`;
const terms = (st: Station) => st.terms.length ? `<ul class="st-terms od-cluster">${st.terms.map((t) => `<li class="chip">${esc(t)}</li>`).join('')}</ul>` : '';
const labLink = (st: Station) => st.lab ? `<a class="text-link st-link" href="${st.lab.href}">${esc(st.lab.label)}</a>` : '';

// ---------- build once ----------
stepsEl.innerHTML = STATIONS.map((st, i) => {
  const h = i === 0 ? 'h1' : 'h2';
  return `
    <section class="f-step" id="station-${st.id}" data-index="${i}">
      <div class="f-card">
        ${kicker(st, i)}
        <${h} class="st-title">${esc(st.title)}</${h}>
        <p class="st-body">${esc(st.body)}</p>
        ${terms(st)}
        ${labLink(st)}
      </div>
    </section>`;
}).join('');
pillsEl.innerHTML = STATIONS.map((st, i) => {
  const name = i === 0 ? 'Overview' : `Station ${st.num}, ${st.title}`;
  return `<button class="pill ${st.color}" type="button" data-index="${i}" aria-pressed="false" aria-label="${esc(name)}">${esc(st.num)}</button>`;
}).join('');
const stepEls = stepsEl.querySelectorAll<HTMLElement>('.f-step');
const pillEls = pillsEl.querySelectorAll<HTMLButtonElement>('.pill');
const modeEls = bar.querySelectorAll<HTMLButtonElement>('[data-mode]');

// ---------- render ----------
function renderCard() {
  const i = state.index, st = STATIONS[i];
  fsCard.innerHTML = `
    ${kicker(st, i)}
    <h2 class="st-title">${esc(st.title)}</h2>
    <p class="st-body">${esc(st.body)}</p>
    ${terms(st)}
    <div class="fs-foot od-row">
      <span>${labLink(st).replace('st-link', '')}</span>
      <span class="fs-arrows od-row">
        <button class="icon-btn" type="button" data-step="-1" aria-label="Previous station" ${i === 0 ? 'disabled' : ''}>${ARROW_BACK}</button>
        <button class="icon-btn" type="button" data-step="1" aria-label="Next station" ${i === STATIONS.length - 1 ? 'disabled' : ''}>${ARROW}</button>
      </span>
    </div>`;
  fsCard.classList.remove('is-entering');
  void fsCard.offsetWidth;
  fsCard.classList.add('is-entering');
}

function render() {
  const i = state.index, st = STATIONS[i];
  pillEls.forEach((p, n) => p.setAttribute('aria-pressed', n === i ? 'true' : 'false'));
  sceneTag.className = 'tag ' + st.color;
  sceneTag.textContent = st.num;
  sceneName.textContent = st.title;
  fv?.goShot(i);
  applyFraming();
  if (state.mode === 'full') renderCard();
  const active = pillEls[i];
  if (active && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = active.offsetLeft - bar.clientWidth / 2;
}

function setIndex(i: number, opts: { force?: boolean; scrollTo?: boolean; instant?: boolean } = {}) {
  i = Math.max(0, Math.min(STATIONS.length - 1, i));
  const changed = i !== state.index;
  state.index = i;
  if (changed || opts.force) render();
  if (opts.scrollTo && state.mode === 'scroll') {
    stepEls[i].scrollIntoView({ block: 'center', behavior: reduceMotion || opts.instant ? 'auto' : 'smooth' });
  }
}

function setMode(mode: 'scroll' | 'full') {
  state.mode = mode;
  document.body.classList.toggle('mode-full', mode === 'full');
  scrollView.hidden = mode !== 'scroll';
  fullView.hidden = mode !== 'full';
  modeEls.forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode ? 'true' : 'false'));
  if (fv) {
    // One live factory: the canvas moves between the pinned frame and the full-screen stage.
    fv.view.mount(mode === 'full' ? fsViewport : sceneFrame);
    fv.setOrbit(mode === 'full', clean);
    applyFraming();
  }
  if (mode === 'full') {
    window.scrollTo(0, 0);
    setIndex(state.index, { force: true });
  } else {
    setIndex(state.index, { force: true, scrollTo: true, instant: true });
  }
  if (!clean) try { localStorage.setItem('wawa-tour-mode', mode); } catch { /* not remembered */ }
}

/** Frame each station in the space the copy leaves free (beside the card, or above it on phones). */
const wide = window.matchMedia('(min-width: 1024px)');
function applyFraming() {
  if (!fv) return;
  if (clean) { fv.view.setShift(0, 0); return; } // nothing on screen to keep clear of
  // The wide overview needs its full width; station close-ups can slide clear of the card.
  const sx = state.index === 0 ? 0.08 : 0.17;
  if (state.mode === 'scroll') fv.view.setShift(wide.matches ? sx : 0, wide.matches ? 0 : 0.2);
  else fv.view.setShift(wide.matches ? 0.1 : 0, wide.matches ? 0 : 0.22);
}
wide.addEventListener('change', applyFraming);

function setNight(on: boolean) {
  fv?.setNight(on);
  app.night = on;
  nightBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

// ---------- events ----------
bar.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const modeBtn = t.closest<HTMLElement>('[data-mode]');
  if (modeBtn) { setMode(modeBtn.dataset.mode as 'scroll' | 'full'); return; }
  if (t.closest('#nightBtn')) { setNight(!app.night); return; }
  const pill = t.closest<HTMLElement>('[data-index]');
  if (pill) setIndex(Number(pill.dataset.index), { scrollTo: true, force: true });
});

fsCard.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-step]');
  if (!b || b.disabled) return;
  const dir = Number(b.dataset.step);
  setIndex(state.index + dir);
  const again = fsCard.querySelector<HTMLButtonElement>(`[data-step="${dir}"]`);
  const other = fsCard.querySelector<HTMLButtonElement>(`[data-step="${-dir}"]`);
  (again && !again.disabled ? again : other)?.focus();
});

document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const onControl = (e.target as HTMLElement).closest?.('button, a, input');
  const k = e.key.toLowerCase();
  if (k === 'n' && !onControl) { setNight(!app.night); return; }
  if (k === 'd' && !onControl) { app.debug = !app.debug; return; }
  if (state.mode !== 'full') return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') { setIndex(state.index + 1); e.preventDefault(); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { setIndex(state.index - 1); e.preventDefault(); }
  else if (e.key === ' ' && !onControl) { setIndex(state.index + 1); e.preventDefault(); }
  else if (e.key === 'Home') { setIndex(0); e.preventDefault(); }
  else if (e.key === 'End') { setIndex(STATIONS.length - 1); e.preventDefault(); }
});

// Wheel and swipe step through stations in full screen mode (drag orbits the camera).
let lastStep = 0;
const throttledStep = (dir: number) => {
  const now = Date.now();
  if (now - lastStep < 650) return;
  lastStep = now;
  setIndex(state.index + dir);
};
if (!clean) fullView.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) >= 24) throttledStep(e.deltaY > 0 ? 1 : -1); }, { passive: true });
let touchY: number | null = null;
fullView.addEventListener('touchstart', (e) => { touchY = e.touches.length === 1 ? e.touches[0].clientY : null; }, { passive: true });
fullView.addEventListener('touchend', (e) => {
  if (touchY === null || !e.changedTouches.length) return;
  const dy = e.changedTouches[0].clientY - touchY;
  touchY = null;
  if (Math.abs(dy) > 56) throttledStep(dy < 0 ? 1 : -1);
}, { passive: true });

// Scroll mode: the step crossing the middle of the viewport becomes current.
const current = new IntersectionObserver((entries) => {
  if (state.mode !== 'scroll') return;
  for (const en of entries) if (en.isIntersecting) setIndex(Number((en.target as HTMLElement).dataset.index));
}, { rootMargin: '-50% 0px -50% 0px', threshold: 0 });
const reveal = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { en.target.classList.add('is-in'); reveal.unobserve(en.target); }
}, { rootMargin: '0px 0px -15% 0px' });
stepEls.forEach((el) => { el.classList.add('reveal'); current.observe(el); reveal.observe(el); });

// Clean mode: hide the cursor once it rests, so it never ends up in a capture.
if (clean) {
  let idle = 0;
  const wake = () => {
    document.body.classList.remove('cursor-off');
    clearTimeout(idle);
    idle = window.setTimeout(() => document.body.classList.add('cursor-off'), 1200);
  };
  window.addEventListener('pointermove', wake);
  window.addEventListener('pointerdown', wake);
  wake();
}

// ---------- start ----------
let startMode: 'scroll' | 'full' = 'scroll';
try { if (clean || localStorage.getItem('wawa-tour-mode') === 'full') startMode = 'full'; } catch { /* ignore */ }
const hash = location.hash.replace('#station-', '').replace('#', '');
STATIONS.forEach((st, i) => { if (st.id === hash) state.index = i; });
render();
if (startMode === 'full') setMode('full');
else if (state.index > 0) setIndex(state.index, { force: true, scrollTo: true, instant: true });

fontsReady()
  .then(() => FactoryView.create(startMode === 'full' ? fsViewport : sceneFrame, { orbit: startMode === 'full', zoom: false, shot: state.index, pauseOffscreen: false }))
  .then((v) => {
    fv = v;
    v.jump(state.index);
    v.setOrbit(state.mode === 'full', clean);
    if (state.mode === 'full' && v.view.container !== fsViewport) v.view.mount(fsViewport);
    applyFraming();
    stageReady(sceneFrame);
    stageReady(fsViewport);
    (window as any).factoryDebug = { fv, app, advance: (s: number) => v.advance(s), setIndex, setMode };
  }, (err) => { stageReady(sceneFrame, err); stageReady(fsViewport, err); });
