import { app } from '../core/state';
import { fontsReady } from '../core/view';
import { stageReady } from '../site/studio';
import { DEMOS, Demo, Param, Values, demoById } from '../lab/demos';
import { LabStage } from '../lab/stage';

const techList = document.getElementById('techList')!;
const paramsEl = document.getElementById('params')!;
const togglesEl = document.getElementById('toggles')!;
const stageWrap = document.getElementById('stageWrap')!;
const stageTag = document.getElementById('stageTag')!;
const stageTitle = document.getElementById('stageTitle')!;
const stageHint = document.getElementById('stageHint')!;
const howEl = document.getElementById('how')!;
const codeEl = document.getElementById('code')!;
const stageTech = document.getElementById('stageTech')!;
const factoryNote = document.getElementById('factoryNote')!;
const resetBtn = document.getElementById('resetBtn')!;

const defaults = (d: Demo): Values => {
  const v: Values = {};
  for (const p of d.params) v[p.key] = p.value;
  for (const t of d.toggles) v[t.key] = t.value;
  return v;
};
const values: Record<string, Values> = {};
for (const d of DEMOS) values[d.id] = defaults(d);
let demo = DEMOS[0];
let stage: LabStage | null = null;

const fmt = (p: Param, v: number) => {
  const decimals = p.step < 0.1 ? 2 : p.step < 1 ? 1 : 0;
  const n = v.toFixed(decimals);
  return p.unit ? n + (p.unit === '°' || p.unit === '%' ? '' : ' ') + p.unit : n;
};

techList.innerHTML = DEMOS.map((d) => `
  <button class="tech" type="button" data-id="${d.id}" aria-pressed="false">
    <span class="tech-head od-row"><span class="tag ${d.color}">${d.num}</span><span>${d.name}</span></span>
    <span class="tech-sub">${d.tech}</span>
    <span class="tech-blurb">${d.blurb}</span>
  </button>`).join('');
const techEls = techList.querySelectorAll<HTMLButtonElement>('.tech');

function renderPanel() {
  const v = values[demo.id];
  paramsEl.innerHTML = demo.params.map((p) => `
    <div class="ctl od-stack">
      <div class="od-row">
        <label class="od-fill" for="p-${p.key}">${p.label}</label>
        <output class="od-fixed od-nowrap" id="o-${p.key}" for="p-${p.key}">${fmt(p, v[p.key] as number)}</output>
      </div>
      <input type="range" id="p-${p.key}" data-param="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${v[p.key]}">
    </div>`).join('');
  togglesEl.innerHTML = demo.toggles.map((t) =>
    `<label class="toggle od-row"><input type="checkbox" data-toggle="${t.key}" ${v[t.key] ? 'checked' : ''}><span>${t.label}</span></label>`,
  ).join('') + `<label class="toggle od-row"><input type="checkbox" data-toggle="__debug" ${app.debug ? 'checked' : ''}><span>Show debug overlay</span></label>`;
}

function select(id: string, opts: { silent?: boolean; keepCamera?: boolean } = {}) {
  const d = demoById(id);
  if (!d) return;
  demo = d;
  techEls.forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === id ? 'true' : 'false'));
  stageTag.className = 'tag ' + d.color;
  stageTag.textContent = d.num;
  stageTitle.textContent = d.name;
  stageTech.textContent = d.tech;
  factoryNote.textContent = d.factory;
  const touch = window.matchMedia('(pointer: coarse)').matches;
  stageHint.textContent = d.hint + (touch
    ? (d.clickToMove ? ' Use two fingers to orbit and zoom.' : ' Drag to move the target, use two fingers to orbit and zoom.')
    : ' Right-drag to orbit, scroll to zoom. With a keyboard, focus the stage and use the arrow keys.');
  howEl.textContent = d.how;
  codeEl.textContent = d.code;
  stageWrap.setAttribute('aria-label', 'Interactive 3D demo: ' + d.name + ' (' + d.tech + '). ' + d.blurb);
  renderPanel();
  stage?.select(d, values[d.id], opts.keepCamera);
  if (!opts.silent) {
    try { history.replaceState(null, '', '#' + id); } catch { /* optional */ }
  }
}

techList.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.tech');
  if (b?.dataset.id) select(b.dataset.id);
});

let rebuildTimer = 0;
paramsEl.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  const key = t.dataset.param;
  if (!key) return;
  const val = Number(t.value);
  values[demo.id][key] = val;
  const p = demo.params.find((q) => q.key === key)!;
  document.getElementById('o-' + key)!.textContent = fmt(p, val);
  if (demo.rebuild.includes(key)) {
    clearTimeout(rebuildTimer);
    rebuildTimer = window.setTimeout(() => stage?.rebuild(), 60);
  }
});
togglesEl.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  const key = t.dataset.toggle;
  if (key === '__debug') app.debug = t.checked;
  else if (key) {
    values[demo.id][key] = t.checked;
    if (demo.rebuild.includes(key)) stage?.rebuild();
  }
});
resetBtn.addEventListener('click', () => {
  values[demo.id] = defaults(demo);
  select(demo.id, { silent: true, keepCamera: false });
});

stageWrap.addEventListener('keydown', (e) => {
  if (!stage) return;
  const step = e.shiftKey ? 0.6 : 0.2;
  const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const m = map[e.key];
  if (!m) return;
  e.preventDefault();
  stage.nudge(m[0], m[1]);
});

const fromHash = () => {
  const id = location.hash.replace('#', '');
  return demoById(id) ? id : null;
};
window.addEventListener('hashchange', () => { const id = fromHash(); if (id && id !== demo.id) select(id, { silent: true }); });

select(fromHash() ?? demo.id, { silent: true });
fontsReady()
  .then(() => LabStage.create(stageWrap))
  .then((s) => {
    stage = s;
    s.select(demo, values[demo.id]);
    s.jumpCamera();
    return s.view.warm();
  })
  .then(() => stageReady(stageWrap), (err) => stageReady(stageWrap, err));
