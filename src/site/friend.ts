import { Object3D, Plane, Vector2, Vector3 } from 'three/webgpu';
import { View3D } from '../core/view';
import { SpringAngle, SpringScalar, SpringV3, clamp, damp, lerp, range01 } from '../math/spring';
import { Toy, toyPool } from '../world/toy';
import { BOT_COLOURS, VOICE_PITCH } from './product';
import { HeartBurst } from './hearts';
import { Mannequin } from './mannequin';
import { PuffCloud } from './smoke';
import { studio } from './studio';
import { Voice } from './voice';

/*
 * The intro ad: "Meet Wawa Bot. Your new best friend. It follows you everywhere. It can talk.
 * It can laugh. It can… fart. Wawa Bot. Best friends forever."
 *
 * Start plays a fixed timeline whose clock is the voiceover's own time (in seconds from the
 * start of the recording), so every beat lands on its line. Times below were measured from the
 * pauses in the recorded audio; nudge them here if a beat should land earlier or later.
 */
export const LINES = {
  meet: 0.23, //            "Meet Wawa Bot."
  friend: 1.5, //           "Your new best friend."
  follows: 3.1, //          "It follows you everywhere."
  talk: 5.66, //            "It can talk."
  laugh: 7.2, //            "It can laugh."
  itCan: 8.73, //           "It can…"
  fart: 9.81, //            "fart."
  wawaBot: 10.87, //        "Wawa Bot."
  bff: 12.01, //            "Best friends forever."
  next: 13.82, //           "But you know what's more interesting…" (the website takes over)
};
export const END = 16;

/** The ad's fart: long enough to be funny, short enough for "Oops!" before "Wawa Bot." */
const FART_LENGTH = 0.65;
/** Pupil offset for the guilty glance: up, and to the bot's own right (-x, screen left). */
const GLANCE_UP_RIGHT = { x: -0.045, y: 0.042 };

const TALK_LINES = ['Hi, friend!', 'Wawa!', 'Where to next?', 'I like you!', 'Best day ever!', 'Hello, you!'];

const tmp = new Vector3();
const tmp2 = new Vector3();
const tmp3 = new Vector3();

/** Wawa Bot on its wheels: steers to a spot, leans with the acceleration, rolls its wheels. */
class Buddy {
  toy: Toy;
  pos = new Vector3();
  vel = new Vector3();
  target: Vector3 | null = null;
  face: Vector3 | null = null;
  maxSpeed = 1.9;
  private yaw = new SpringAngle(1.7, 0.9);
  private lean = new SpringScalar(2.2, 0.28, 0);
  private wheels: Object3D[];
  private roll = 0;
  private fwdSpeed = 0;
  private kick = 0;
  readonly scale = 0.72;

  constructor(parent: Object3D) {
    this.toy = toyPool.get();
    this.toy.managed = false;
    this.toy.setStage(2);
    this.toy.paintHex = BOT_COLOURS.sky;
    this.toy.mat.paint.value.set(BOT_COLOURS.sky);
    this.toy.group.scale.setScalar(this.scale);
    parent.add(this.toy.group);
    // Wheels, hubs and caps share the wheel centre: spin them about the axle.
    this.wheels = this.toy.body.children.filter((m) => Math.abs(Math.abs(m.position.x) - 0.384) < 0.01);
  }

  teleport(p: Vector3, yaw: number) {
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.target = null;
    this.yaw.value = yaw;
    this.yaw.vel = 0;
    this.lean.value = this.lean.vel = 0;
    this.fwdSpeed = 0;
  }

  /** Lean back for a moment (laughing). */
  tilt(v: number) { this.lean.vel -= v; }
  get heading() { return this.yaw.value; }

  update(dt: number) {
    tmp.set(0, 0, 0);
    if (this.target) {
      tmp.subVectors(this.target, this.pos).setY(0);
      const d = tmp.length();
      if (d < 0.03) tmp.set(0, 0, 0);
      else tmp.multiplyScalar(Math.min(this.maxSpeed, d * 2.6) / d);
    }
    this.vel.x = damp(this.vel.x, tmp.x, 6, dt);
    this.vel.z = damp(this.vel.z, tmp.z, 6, dt);
    this.pos.addScaledVector(this.vel, dt);
    const spd = Math.hypot(this.vel.x, this.vel.z);
    let want = this.yaw.value;
    // A short hop backwards is done in reverse, not by spinning round.
    const ahead = this.vel.x * Math.sin(this.yaw.value) + this.vel.z * Math.cos(this.yaw.value);
    const shortBack = ahead < -0.2 * spd && (!this.target || this.target.distanceTo(this.pos) < 0.7);
    if (spd > 0.15 && !shortBack) want = Math.atan2(this.vel.x, this.vel.z);
    else if (this.face) want = Math.atan2(this.face.x - this.pos.x, this.face.z - this.pos.z);
    this.yaw.update(want, dt);
    // Lean against the acceleration (back when it sets off, forward when it brakes): a spring.
    const fwd = this.vel.x * Math.sin(this.yaw.value) + this.vel.z * Math.cos(this.yaw.value);
    const acc = dt > 0 ? (fwd - this.fwdSpeed) / dt : 0;
    this.fwdSpeed = fwd;
    this.kick = damp(this.kick, acc, 10, dt);
    this.toy.inner.rotation.x = this.lean.update(clamp(-this.kick * 0.07, -0.3, 0.3), dt || 1e-3);
    this.roll += (fwd * dt) / (0.178 * this.scale);
    for (const w of this.wheels) w.rotation.x = this.roll;
    this.toy.group.position.copy(this.pos);
    this.toy.group.rotation.y = this.yaw.value;
    this.toy.update(dt);
  }
}

type Cue = { at: number; run: () => void };

export class FriendScene {
  voice = new Voice();
  owner: Mannequin;
  buddy: Buddy;
  playing = false;
  /** Timeline time in seconds (voiceover time while playing). */
  t = 0;
  /** True while seeking: cues set the scene up but make no sound. */
  private silent = false;
  private frozen = false;
  private cues: Cue[] = [];
  private next = 0;
  private path: Vector3[] = [];
  private follow = true;
  private slotNear = 0.72;
  private puffs: PuffCloud;
  private hearts: HeartBurst;
  private camPos = new SpringV3(0.9, 1);
  private camLook = new SpringV3(1.1, 1);
  private botLook = new Vector3();
  private ownerLook = new Vector3();
  private talkBob = 0;
  private floor = new Plane(new Vector3(0, 1, 0), 0);
  private clockStart = 0;
  audio: HTMLAudioElement | null = null;
  /** Page hooks. */
  onSpeech?: (text: string, shown: number, done: boolean) => void;
  onTitle?: (show: boolean) => void;
  onEnd?: () => void;
  bubble = new Vector2(-1, -1);

  private constructor(public view: View3D) {
    const { scene, camera } = view;
    camera.fov = 30;
    camera.near = 0.05;
    camera.updateProjectionMatrix();
    studio(view, { keyPos: new Vector3(-3, 6, 4.5), shadowSize: 4.5, fogNear: 7, fogFar: 16 });
    this.owner = new Mannequin(scene);
    this.buddy = new Buddy(scene);
    this.buddy.toy.lookAt = this.botLook;
    this.owner.lookAt = this.ownerLook;
    this.puffs = new PuffCloud(scene);
    this.hearts = new HeartBurst(scene);
    this.buildCues();
    this.reset();
    view.onFrame((dt) => this.frame(dt));
  }

  static async create(el: HTMLElement) {
    const view = await View3D.create(el, { ao: false, maxPixelRatio: 2, bloom: 0.22, fov: 30 });
    const s = new FriendScene(view);
    await view.warm();
    return s;
  }

  // ---------------------------------------------------------------- staging

  /** Everyone back on their marks, as the ad opens. */
  reset() {
    this.owner.teleport(new Vector3(0.55, 0, -0.25), 0);
    this.owner.face = this.view.camera.position;
    this.owner.wave = 0;
    this.buddy.teleport(new Vector3(-0.17, 0, -0.05), 0);
    this.buddy.face = this.view.camera.position;
    this.follow = true;
    this.slotNear = 0.72;
    this.path = [];
    this.voice.stop();
    this.buddy.toy.laughing = false;
    this.buddy.toy.talking = false;
    this.embarrassed(false);
    window.clearTimeout(this.oopsTimer);
    this.puffs.clear();
    this.hearts.clear();
    this.onSpeech?.('', 0, true);
    this.onTitle?.(false);
    this.t = 0;
    this.next = 0;
    this.shotT = 0;
    this.shot(0, 0, true);
    this.lookCamera();
    this.ownerLook.set(-0.17, 0.5, -0.05);
  }

  /** What the bot's eye follows: the lens, your head, or a fixed spot (botLook as set). */
  private lookMode: 'camera' | 'owner' | 'fixed' = 'camera';
  private lookCamera() { this.lookMode = 'camera'; }
  private lookAtOwner() { this.lookMode = 'owner'; }
  private lookAway(x: number, y: number, z: number) { this.lookMode = 'fixed'; this.botLook.copy(this.buddy.pos).add(tmp.set(x, y, z)); }
  /** -1: free play framing; otherwise the timeline moment the camera frames (held after the end). */
  private shotT = 0;

  /** Where the bot stands relative to "you": beside you when you stand, at your heel as you walk. */
  private slot(out: Vector3) {
    const o = this.owner;
    const walk = clamp(Math.hypot(o.vel.x, o.vel.z) / o.speed, 0, 1);
    // Walking: at your heel, by your current heading. Standing: beside you, by the way you are
    // about to face (so it doesn't sweep around you while you turn).
    const yaw = o.face && walk < 0.6 ? Math.atan2(o.face.x - o.pos.x, o.face.z - o.pos.z) : o.heading;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const side = lerp(this.slotNear, 0.45, walk), ahead = lerp(0.18, -0.7, walk);
    // Your right is (-fz, fx) on the floor.
    return out.set(o.pos.x - fz * side + fx * ahead, 0, o.pos.z + fx * side + fz * ahead);
  }

  private buildCues() {
    const L = LINES;
    const cue = (at: number, run: () => void) => this.cues.push({ at, run });
    // Meet Wawa Bot. Your new best friend.
    cue(L.meet + 0.1, () => this.buddy.toy.bounce(1.5));
    cue(L.friend + 0.15, () => { this.lookAtOwner(); this.buddy.toy.hop(0.75); this.ownerLook.copy(this.buddy.pos).setY(0.5); });
    // It follows you everywhere.
    cue(L.follows - 0.35, () => {
      this.path = [new Vector3(1.5, 0, -0.8), new Vector3(2.6, 0, -0.15)];
      this.owner.target = this.path.shift()!;
      this.owner.face = null;
      this.buddy.face = null;
    });
    cue(L.follows + 0.6, () => this.lookAtOwner());
    // It can talk.
    cue(L.talk - 0.35, () => { this.owner.face = this.view.camera.position; this.buddy.face = this.view.camera.position; });
    cue(L.talk + 0.1, () => this.lookCamera());
    cue(L.talk + 0.35, () => this.say(TALK_LINES[Math.floor(Math.random() * TALK_LINES.length)]));
    // It can laugh.
    cue(L.laugh + 0.4, () => this.laugh());
    // It can… (an innocent glance away) fart.
    cue(L.itCan + 0.15, () => this.lookAway(-2, 0.5, 1.2));
    cue(L.itCan + 0.55, () => this.lookCamera());
    cue(L.fart - 0.32, () => this.toot(FART_LENGTH));
    cue(L.fart - 0.32 + FART_LENGTH + 0.05, () => this.embarrassed(true));
    cue(L.fart + 0.64, () => this.say('Oops!'));
    cue(L.fart + 0.25, () => {
      // Guilty look away; "you" step away from the smell.
      this.lookAway(-2.5, 0.3, 0.6);
      this.owner.target = this.owner.pos.clone().add(tmp.set(0.5, 0, 0.05));
      this.owner.face = this.view.camera.position;
    });
    // Wawa Bot. Best friends forever.
    cue(L.wawaBot + 0.3, () => { this.buddy.toy.glance = null; });
    cue(L.wawaBot + 0.7, () => this.embarrassed(false));
    cue(L.wawaBot + 0.05, () => {
      this.slotNear = 0.8;
      this.lookAtOwner();
      this.buddy.face = this.view.camera.position;
    });
    cue(L.bff - 0.06, () => {
      this.hearts.burst(tmp.copy(this.buddy.pos).lerp(this.owner.pos, 0.45).setY(0.75), this.view.camera.position);
      this.buddy.toy.hop(1);
      this.buddy.toy.surprise(0.6);
      this.owner.waveSide = 1; // the arm away from the bot
      this.owner.wave = 1;
      this.lookCamera();
      this.ownerLook.copy(this.view.camera.position);
    });
    cue(L.bff + 0.15, () => this.onTitle?.(true));
    cue(L.bff + 1.6, () => this.buddy.toy.hop(0.6));
    cue(END, () => this.stop(true));
    this.cues.sort((a, b) => a.at - b.at);
  }

  // ---------------------------------------------------------------- actions

  say(text: string) {
    if (this.silent) return;
    this.onSpeech?.(text, 0, false);
    this.buddy.toy.talking = true;
    this.voice.speak(text, {
      pitch: VOICE_PITCH.sky,
      onProgress: (n) => this.onSpeech?.(text, n, false),
      onViseme: (v) => {
        this.buddy.toy.setViseme(v);
        if (v !== 'M' && v !== 'C' && v !== 'rest') this.talkBob = 1;
      },
      onDone: () => { this.buddy.toy.talking = false; this.onSpeech?.(text, text.length, true); },
    });
  }

  laugh() {
    if (this.silent) return;
    this.buddy.toy.talking = true;
    this.buddy.toy.laughing = true;
    this.buddy.tilt(1.7);
    this.voice.laugh({
      pitch: VOICE_PITCH.sky * 1.1,
      onViseme: (v) => this.buddy.toy.setViseme(v),
      onBeat: (i) => {
        const power = i < 6 ? (i === 3 ? 1.55 : 1.25) : 0.65;
        this.buddy.toy.bounce(power);
        this.buddy.tilt(power * 0.42);
      },
      onDone: () => {
        this.buddy.toy.laughing = false;
        this.buddy.toy.talking = false;
      },
    });
  }

  /** Toot. In the ad its length is fixed (FART_LENGTH) so the "Oops!" lands in the gap. */
  toot(length?: number) {
    this.voice.stop();
    this.buddy.toy.laughing = false;
    this.buddy.toy.talking = false;
    const dur = this.silent ? (length ?? 0.8) : this.voice.toot(length);
    this.buddy.toy.hop(0.8);
    this.buddy.toy.surprise(1);
    this.puffs.spawn(this.buddy.toy.group, dur);
    // Free play: the embarrassed beat follows on its own.
    if (!this.playing) {
      window.clearTimeout(this.oopsTimer);
      this.oopsTimer = window.setTimeout(() => {
        this.embarrassed(true);
        this.say('Oops!');
        this.oopsTimer = window.setTimeout(() => this.embarrassed(false), 1800);
      }, (dur + 0.15) * 1000);
    }
  }
  private oopsTimer = 0;

  /** Caught: pink cheeks and an innocent look up and away, to its own right (away from you). */
  embarrassed(on: boolean) {
    const toy = this.buddy.toy;
    toy.blush = on ? 1 : 0;
    toy.glance = on ? GLANCE_UP_RIGHT : null;
  }

  bff() {
    this.hearts.burst(tmp.copy(this.buddy.pos).lerp(this.owner.pos, 0.45).setY(0.75), this.view.camera.position);
    this.buddy.toy.hop(1);
    this.owner.wave = 1;
    window.setTimeout(() => (this.owner.wave = 0), 2500);
  }

  /** Free play: send "you" to a point on the floor (the bot follows). */
  walkTo(clientX: number, clientY: number) {
    if (this.playing) return;
    const r = this.view.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.view.ray.setFromCamera(ndc, this.view.camera);
    const hit = this.view.ray.ray.intersectPlane(this.floor, new Vector3());
    if (!hit) return;
    this.shotT = -1;
    this.path = [];
    this.owner.target = hit;
    this.owner.face = null;
    this.buddy.face = null;
    this.ownerLook.copy(hit).setY(0.2);
    this.lookAtOwner();
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      this.owner.face = this.view.camera.position;
      this.buddy.face = this.view.camera.position;
      this.lookCamera();
    }, 2500);
  }
  private idleTimer = 0;

  // ---------------------------------------------------------------- timeline

  /** Start the ad from the top (and the voiceover with it, if one is loaded). */
  async start() {
    this.voice.unlock();
    this.reset();
    this.frozen = false;
    this.playing = true;
    this.clockStart = performance.now();
    if (this.audio) {
      const a = this.audio;
      a.currentTime = 0;
      // The voiceover stops after "Best friends forever": carry on from there on the wall clock.
      a.onended = () => {
        if (this.audio !== a) return;
        this.clockStart = performance.now() - a.duration * 1000;
        this.audio = null;
      };
      try { await a.play(); } catch { this.audio = null; /* no voiceover: run on the wall clock */ }
    }
  }

  stop(ended = false) {
    this.playing = false;
    this.frozen = false;
    this.audio?.pause();
    if (!ended) { this.voice.stop(); this.buddy.toy.laughing = false; this.buddy.toy.talking = false; }
    this.owner.wave = 0;
    this.onEnd?.();
  }

  /** Jump to `t` (simulated at 60 Hz, silently) and hold there: for checking a beat. */
  seek(t: number) {
    this.reset();
    this.playing = true;
    this.silent = true;
    const dt = 1 / 60;
    for (let s = 0; s < t; s += dt) this.step(s, dt);
    this.silent = false;
    this.playing = false;
    this.frozen = true;
  }

  /** The voiceover's own time when it plays (it is the master clock), else the wall clock. */
  private clock() {
    if (this.audio) return this.audio.currentTime;
    return (performance.now() - this.clockStart) / 1000;
  }

  private frame(dt: number) {
    if (this.frozen) return;
    if (this.playing) {
      // Catch up with the voiceover in small steps, so a dropped frame (screen recording!)
      // never lets the animation fall behind the voice.
      const t = this.clock();
      const behind = Math.min(t - this.t, 1);
      const n = Math.max(1, Math.ceil(behind / (1 / 60)));
      for (let i = 1; i <= n; i++) this.step(this.t + behind / n, Math.max(0, behind / n));
    } else {
      this.step(this.t, dt);
    }
  }

  private step(t: number, dt: number) {
    if (this.playing) {
      this.t = t;
      while (this.next < this.cues.length && this.cues[this.next].at <= t) this.cues[this.next++].run();
    }
    // "You" walk the path; the bot keeps to its slot.
    const o = this.owner;
    if (o.target && this.path.length && o.pos.distanceTo(o.target) < 0.4) o.target = this.path.shift()!;
    o.update(dt);
    if (this.follow) this.buddy.target = this.slot(this.buddy.target ?? new Vector3());
    this.talkBob = Math.max(0, this.talkBob - dt * 9);
    this.buddy.update(dt);
    this.buddy.toy.inner.position.y += Math.sin(this.talkBob * Math.PI) * 0.02;
    this.puffs.update(dt, this.view.camera);
    this.hearts.update(dt, this.view.camera);
    if (this.playing) this.shotT = this.t;
    if (this.lookMode === 'camera') this.botLook.copy(this.view.camera.position);
    else if (this.lookMode === 'owner') this.owner.headWorld(this.botLook);
    this.shot(this.shotT, dt);
    // Speech bubble anchor: just above the bot's head, in pixels.
    const head = this.buddy.toy.group.localToWorld(tmp.set(0, 1.32, 0)).project(this.view.camera);
    const r = this.view.renderer.domElement;
    this.bubble.set((head.x * 0.5 + 0.5) * r.clientWidth, (-head.y * 0.5 + 0.5) * r.clientHeight);
  }

  /** The camera: one continuous move, framed beat by beat around the two of them. */
  private shot(t: number, dt: number, snap = false) {
    const b = this.buddy.pos, o = this.owner.pos;
    const mid = tmp2.copy(b).lerp(o, 0.5);
    const pos = new Vector3(), look = new Vector3();
    const L = LINES;
    if (t < 0) {
      // Free play: a wide view that keeps both in frame.
      look.copy(mid).add(tmp.set(0, 0.62, 0));
      pos.copy(mid).add(tmp.set(0, 1.25, 4.8));
    } else if (t < L.follows - 0.35) {
      // Meet Wawa Bot: slow push in on the bot, "you" cropped beside it.
      look.copy(b).add(tmp.set(0.08, 0.44, 0));
      pos.copy(b).add(tmp.set(0.14, 0.62, lerp(3.1, 2.55, range01(t, 0, L.follows))));
    } else if (t < L.talk - 0.1) {
      look.copy(mid).add(tmp.set(0, 0.62, 0));
      pos.copy(mid).add(tmp.set(-0.1, 1.15, 4.3));
    } else if (t < L.fart - 0.4) {
      const k = t < L.laugh ? 0 : 1;
      look.copy(b).add(tmp.set(0.12, 0.45, 0));
      pos.copy(b).add(tmp.set(0.3, 0.62, lerp(2.45, 2.2, k)));
    } else if (t < L.wawaBot) {
      look.copy(mid).add(tmp.set(0, 0.68, 0));
      pos.copy(mid).add(tmp.set(0.05, 0.95, 3.7));
    } else if (t < L.bff - 0.06) {
      // Wawa Bot: pull back to the full two-shot, the pair left of frame (the title goes right).
      look.copy(mid).add(tmp.set(0.5, 0.8, 0));
      pos.copy(mid).add(tmp.set(0.5, 1.0, 5.7));
    } else {
      // Best friends forever: a springy push in.
      look.copy(mid).add(tmp.set(0.42, 0.8, 0));
      pos.copy(mid).add(tmp.set(0.42, 0.92, 4.55));
    }
    // The final push in is a springy zoom; everything else glides.
    const bff = t >= L.bff - 0.06;
    this.camPos.frequency = bff ? 1.3 : 0.85;
    this.camPos.zeta = bff ? 0.55 : 1;
    if (snap) { this.camPos.snap(pos); this.camLook.snap(look); }
    else if (dt > 0) { this.camPos.update(pos, dt); this.camLook.update(look, dt); }
    const cam = this.view.camera;
    cam.position.copy(this.camPos.pos);
    cam.lookAt(this.camLook.pos);
  }
}
