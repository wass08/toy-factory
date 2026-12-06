import { app } from './core/state';
import { FactoryView, SHOTS } from './factory/factoryView';

/** Full-screen sandbox (recording mode): the factory plus the original HUD and hotkeys. */
export async function createApp(host: HTMLElement) {
  const fv = await FactoryView.create(host, { pauseOffscreen: false });

  // --- Camera shots ----------------------------------------------------------------------
  const camsEl = document.querySelector('#hud .cams')!;
  const camButtons = SHOTS.map((s, i) => {
    const b = document.createElement('button');
    b.className = 'cam';
    b.textContent = s.name;
    b.title = `Camera ${i} (key ${i})`;
    b.onclick = () => goShot(i);
    camsEl.appendChild(b);
    return b;
  });
  const goShot = (i: number) => {
    fv.goShot(i);
    camButtons.forEach((b, k) => b.classList.toggle('on', k === i));
  };
  camButtons[0].classList.add('on');

  // --- UI toggles -------------------------------------------------------------------------
  const btn = (a: string) => document.querySelector<HTMLButtonElement>(`#hud [data-act="${a}"]`)!;
  const syncUI = () => {
    const t = btn('theme');
    t.classList.toggle('on', app.night);
    t.querySelector('.ico')!.textContent = app.night ? '☾' : '☀';
    t.querySelector('.lbl')!.textContent = app.night ? 'Night' : 'Day';
    btn('debug').classList.toggle('on', app.debug);
    btn('xmas').classList.toggle('on', app.christmas);
    document.body.classList.toggle('night', app.night);
  };
  const toggle = {
    theme: () => { fv.setNight(!app.night); syncUI(); },
    debug: () => { fv.setDebug(!app.debug); syncUI(); },
    xmas: () => { fv.setChristmas(!app.christmas); syncUI(); },
  };
  btn('theme').onclick = toggle.theme;
  btn('debug').onclick = toggle.debug;
  btn('xmas').onclick = toggle.xmas;
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'n') toggle.theme();
    else if (k === 'd') toggle.debug();
    else if (k === 'x') toggle.xmas();
    else if (k === 'h') document.getElementById('hud')!.classList.toggle('hidden');
    else if (/^[0-6]$/.test(k)) goShot(Number(k));
  });
  const params = new URLSearchParams(location.search);
  if (params.has('night')) { app.night = true; app.theme = 1; }
  if (params.has('debug')) app.debug = true;
  if (params.has('xmas')) fv.setChristmas(true);
  if (params.has('shot')) goShot(Number(params.get('shot')));
  syncUI();
  document.getElementById('boot')?.classList.add('gone');

  Object.assign(window as any, {
    factoryDebug: { app, fv, ...fv.parts, renderer: fv.view.renderer, camera: fv.view.camera, controls: fv.controls, goShot, advance: (s: number) => fv.advance(s), jump: (i: number) => fv.jump(i), toggle },
  });
}
