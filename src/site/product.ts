import { Group, Vector3 } from 'three/webgpu';
import { cyl, mk, rbox } from '../core/geo';
import { M, glow } from '../core/materials';
import { View3D } from '../core/view';
import { SpringScalar, clamp, wrapAngle } from '../math/spring';
import { Toy, toyPool } from '../world/toy';
import { PagePointer, studio } from './studio';
import { Voice } from './voice';
import { PuffCloud } from './smoke';

/** Each colour has its own voice. */
export const VOICE_PITCH: Record<string, number> = { cloud: 230, sunny: 330, lime: 390, sky: 290, berry: 355 };
const OOPS = ['Oops!', 'Excuse me!', 'Pardon me!', 'Hehe…', 'Not me!', 'That was the conveyor.'];
const POKED = ['Hey!', 'Hehe!', 'That tickles!', 'Boop!', 'Wawa!'];

export const BOT_COLOURS: Record<string, number> = {
  cloud: 0xf4f6f9,
  sunny: 0xffc41f,
  lime: 0x9dfc3f,
  sky: 0x35c2f5,
  berry: 0xff2e7e,
};

/**
 * Hero product viewer: one Wawabot on a turntable. It watches the pointer anywhere on the page,
 * squashes and wobbles when clicked, turns when dragged, and gets re-sprayed bottom-to-top when
 * the colour changes (the same TSL paint wipe as station 03).
 */
export class ProductViewer {
  toy: Toy;
  private table = new Group();
  private spin = new SpringScalar(1.4, 0.55, 0);
  private dragVel = 0;
  private dragging = false;
  private idleT = 0;
  private repaint = 1;
  private pointer: PagePointer;
  voice = new Voice();
  private colour = 'sky';
  private smoke!: PuffCloud;
  private talkBob = 0;
  /** Hooks for the page: text appearing letter by letter in the speech bubble. */
  onSpeech?: (text: string, shown: number, done: boolean) => void;

  private constructor(public view: View3D, colour: string) {
    const { scene, camera } = view;
    camera.fov = 26;
    camera.position.set(0, 1.4, 4.7);
    camera.lookAt(0, 0.66, 0);
    camera.updateProjectionMatrix();
    studio(view, { keyPos: new Vector3(-2.5, 5, 3.5), shadowSize: 2.5, fogNear: 6, fogFar: 11 });

    // Turntable
    scene.add(this.table);
    mk(cyl(1.02, 1.08, 0.08, 64), M.graphite, scene, 0, 0.04, 0);
    mk(cyl(0.96, 0.96, 0.1, 64), M.white, this.table, 0, 0.13, 0);
    mk(cyl(0.98, 0.98, 0.025, 64), glow(0x35c2f5, 0.7, 2), this.table, 0, 0.1, 0, false);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      mk(rbox(0.14, 0.012, 0.14, 0.02), glow(0x35c2f5, 0.7, 2), this.table, Math.cos(a) * 0.72, 0.186, Math.sin(a) * 0.72, false);
    }
    this.toy = toyPool.get();
    this.toy.managed = false;
    this.toy.setStage(2);
    this.toy.group.position.y = 0.18;
    this.table.add(this.toy.group);
    this.setColour(colour, true);

    this.smoke = new PuffCloud(scene);
    this.pointer = new PagePointer(view, new Vector3(0, 0.9, 1.4));
    this.toy.lookAt = this.pointer.point;
    this.bindDrag();

    view.onFrame((dt) => this.update(dt));
  }

  static async create(el: HTMLElement, colour: string) {
    // No AO here: the soft smoke billboards would disturb its normal buffer, and the key light
    // already grounds the bot with a contact shadow.
    const view = await View3D.create(el, { pauseOffscreen: true, ao: false, maxPixelRatio: 2, bloom: 0.15 });
    const v = new ProductViewer(view, colour);
    await view.warm();
    return v;
  }

  /** Babble `text` in this colour's voice, mouth flapping in time. */
  say(text: string) {
    const clean = text.trim().slice(0, 90);
    if (!clean) return;
    this.onSpeech?.(clean, 0, false);
    this.toy.talking = true;
    this.voice.speak(clean, {
      pitch: VOICE_PITCH[this.colour] ?? 300,
      onProgress: (shown) => this.onSpeech?.(clean, shown, false),
      onViseme: (v) => {
        this.toy.setViseme(v);
        if (v !== 'M' && v !== 'C' && v !== 'rest') this.talkBob = 1;
      },
      onDone: () => { this.toy.talking = false; this.onSpeech?.(clean, clean.length, true); },
    });
  }

  /** Toot: sound, hop, wide eyes, a puff out of the back, then an excuse. */
  toot() {
    this.voice.stop();
    this.toy.talking = false;
    const dur = this.voice.toot();
    this.toy.hop(1);
    this.toy.surprise(1);
    this.smoke.spawn(this.toy.group, dur);
    window.setTimeout(() => this.say(OOPS[Math.floor(Math.random() * OOPS.length)]), (dur + 0.25) * 1000);
  }

  setColour(name: string, instant = false) {
    this.colour = name;
    const hex = BOT_COLOURS[name] ?? BOT_COLOURS.sky;
    this.toy.paintHex = hex;
    this.toy.mat.paint.value.set(hex);
    if (instant) { this.repaint = 1; this.toy.paint = 1; return; }
    this.repaint = 0;
    this.toy.paint = 0;
    this.toy.mat.active.value = 1;
  }

  private bindDrag() {
    const c = this.view.renderer.domElement;
    let x0 = 0, lastX = 0, moved = 0;
    c.addEventListener('pointerdown', (e) => {
      this.dragging = true; x0 = lastX = e.clientX; moved = 0;
      try { c.setPointerCapture(e.pointerId); } catch { /* optional */ }
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      moved = Math.max(moved, Math.abs(e.clientX - x0));
      this.dragVel = dx * 0.012 / (1 / 60);
      this.spin.value += dx * 0.012;
      this.idleT = 0;
    });
    const up = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (moved < 5) {
        const r = c.getBoundingClientRect();
        this.toy.poke(e.clientX < r.left + r.width / 2 ? -1 : 1);
        this.dragVel = 0;
        this.voice.unlock();
        if (Math.random() < 0.6) this.say(POKED[Math.floor(Math.random() * POKED.length)]);
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
  }

  private update(dt: number) {
    this.pointer.update(dt);
    this.smoke.update(dt, this.view.camera);
    // Talking makes the whole bot bob a little on every syllable.
    this.talkBob = Math.max(0, this.talkBob - dt * 9);
    this.toy.group.position.y = 0.18 + Math.sin(this.talkBob * Math.PI) * 0.02;
    if (this.dragging) {
      this.spin.vel = 0;
    } else {
      // Fling with friction, then ease back to face the viewer after a moment.
      this.idleT += dt;
      if (Math.abs(this.dragVel) > 0.05) {
        this.spin.value += this.dragVel * dt;
        this.dragVel *= Math.exp(-dt * 3);
      } else if (this.idleT > 1.6) {
        this.spin.value = wrapAngle(this.spin.value);
        this.spin.update(Math.sin(performance.now() * 0.0004) * 0.18, dt);
      }
    }
    this.table.rotation.y = this.spin.value;
    if (this.repaint < 1) {
      this.repaint = clamp(this.repaint + dt / 0.9, 0, 1);
      this.toy.paint = this.repaint;
      if (this.repaint >= 1) this.toy.mat.active.value = 0;
    }
    this.toy.update(dt);
  }
}
