import './style.css';
import { createApp } from './app';

const host = document.getElementById('app')!;
// Signs are drawn on canvases: wait (briefly) for the webfont so the lettering is right.
const fontReady = Promise.race([
  Promise.all([document.fonts.load('700 64px "Space Grotesk"'), document.fonts.load('500 32px "Space Grotesk"')]),
  new Promise((r) => setTimeout(r, 1500)),
]);
fontReady.then(() => createApp(host)).then(() => {
  setTimeout(() => document.getElementById('boot')?.remove(), 300);
}).catch((err) => {
  console.error(err);
  const boot = document.getElementById('boot');
  if (boot) boot.textContent = 'Could not start: ' + (err?.message ?? err);
});
