/*
 * Wawabot's voice, synthesised live with Web Audio (no audio files, in keeping with the rest):
 * - speak(): Animal-Crossing-style gibberish that follows the text's syllables: a voiced source
 *   gliding between vowel formants, noisy fricatives, popped plosives, a sentence melody
 *   (falling, rising for questions), and mouth-shape (viseme) events for the animation.
 * - toot(): a comic fart. A buzzing low sawtooth with a wobbling pitch and a fluttering
 *   envelope, plus a little filtered noise for the air. Different every time.
 */

/** Mouth shapes the voice asks for while it speaks or laughs. */
export type Viseme = 'A' | 'E' | 'I' | 'O' | 'U' | 'M' | 'F' | 'C' | 'L' | 'l' | 'H' | 'rest';

type SpeakOptions = {
  /** Base pitch in Hz (each colour gets its own voice). */
  pitch?: number;
  /** Called as the text is spoken: how many characters have been "said" so far. */
  onProgress?: (shown: number) => void;
  /** Called for every mouth shape change. */
  onViseme?: (v: Viseme) => void;
  onDone?: () => void;
};

/** Vowel formants (F1, F2, F3), shifted up a touch for a small, cute creature. */
const FORMANTS: Record<string, [number, number, number]> = {
  a: [850, 1350, 2700], e: [500, 2050, 2800], i: [330, 2500, 3200], o: [560, 950, 2600],
  u: [380, 820, 2500], y: [360, 2300, 3000],
};
const VOWELS = 'aeiouy';
const PLOSIVE = 'pbtdkgcq';
const FRICATIVE = 'sfvzhxj';
const CLOSED = 'mbp';

type Syllable = { onset: string; vowel: string; coda: string; end: number };

/** Split a word into rough syllables: (consonants)(vowels)(trailing consonants on the last one). */
function syllabify(word: string, offset: number): Syllable[] {
  const out: Syllable[] = [];
  const re = /([^aeiouy]*)([aeiouy]+)/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(word))) {
    out.push({ onset: m[1], vowel: m[2], coda: '', end: offset + re.lastIndex });
    last = re.lastIndex;
  }
  const tail = word.slice(last);
  if (!out.length) out.push({ onset: '', vowel: 'u', coda: tail, end: offset + word.length });
  else if (tail) { out[out.length - 1].coda = tail; out[out.length - 1].end = offset + word.length; }
  return out;
}

const visemeFor = (vowel: string): Viseme => {
  const v = vowel[0];
  return v === 'a' ? 'A' : v === 'e' ? 'E' : v === 'i' || v === 'y' ? 'I' : v === 'o' ? 'O' : 'U';
};
const consonantViseme = (c: string): Viseme => (CLOSED.includes(c) ? 'M' : 'fv'.includes(c) ? 'F' : 'C');

export class Voice {
  muted = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private timers: number[] = [];
  private noise: AudioBuffer | null = null;

  /** Audio needs a user gesture before it may start: call from a click/keypress handler. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running' && !this.muted; }

  stop() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  private at(sec: number, fn: () => void) { this.timers.push(window.setTimeout(fn, sec * 1000)); }

  /**
   * Speak `text` as gibberish that follows its syllables. Each word is one continuous voiced
   * sound (sawtooth through three formant filters) gliding between vowels, with noise bursts for
   * consonants and a sentence melody. Returns the duration; runs silently when muted.
   */
  speak(text: string, opts: SpeakOptions = {}) {
    this.stop();
    const base = opts.pitch ?? 300;
    const audible = this.ready;
    const ctx = this.ctx;
    const t0 = ctx ? ctx.currentTime + 0.04 : 0;
    // Tokens: words and punctuation, with their character positions in the original text.
    const tokens = [...text.matchAll(/[a-zA-Z0-9']+|[.,!?;:…]+/g)];
    const totalSyl = tokens.reduce((n, m) => n + (/[a-z0-9]/i.test(m[0]) ? syllabify(m[0].toLowerCase(), 0).length : 0), 0) || 1;
    const question = /\?\s*$/.test(text);
    const shout = /!\s*$/.test(text);
    let t = 0;
    let sylIndex = 0;
    tokens.forEach((m, wi) => {
      const tok = m[0];
      const pos = m.index ?? 0;
      if (!/[a-z0-9]/i.test(tok)) {
        // Punctuation: a pause, mouth back to a soft rest.
        this.at(t, () => { opts.onViseme?.('C'); opts.onProgress?.(pos + tok.length); });
        t += /[,;:]/.test(tok) ? 0.14 : 0.24;
        return;
      }
      const word = tok.toLowerCase();
      const syls = syllabify(word, pos);
      const lastWord = !tokens.slice(wi + 1).some((n) => /[a-z0-9]/i.test(n[0]));
      const voice = audible ? this.voicedWord(t0 + t, base) : null;
      // Per-word melody shape and tempo.
      const contour = Math.floor(Math.random() * 4);
      const contourDepth = 2 + Math.random() * 4;
      const wordTempo = 0.85 + Math.random() * 0.35;
      syls.forEach((sy, k) => {
        // Melody in semitones: the sentence drifts down, each word has its own shape (rising,
        // falling, an arch or level), stressed syllables sit higher, plus a wobble and the odd
        // big leap so it never sounds like a metronome. Questions climb at the end.
        const prog = sylIndex / totalSyl;
        const u = syls.length > 1 ? k / (syls.length - 1) : 0.5;
        const shape = contour === 0 ? u * 2 - 1 : contour === 1 ? 1 - u * 2 : contour === 2 ? 1 - Math.abs(u * 2 - 1) * 2 : 0;
        let semi = 2 - prog * 4 + shape * contourDepth + (k === 0 ? 2 : 0) + (Math.random() - 0.5) * 4;
        if (Math.random() < 0.14) semi += (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 4);
        if (question && lastWord) semi += (k + 1) * 2.5;
        const pitch = base * Math.pow(2, semi / 12);
        const loud = shout && lastWord ? 1 : 0.75;
        // Onset consonants
        for (const c of sy.onset) {
          const dur = PLOSIVE.includes(c) ? 0.035 : FRICATIVE.includes(c) ? 0.06 : 0.04;
          const vz = consonantViseme(c);
          this.at(t, () => opts.onViseme?.(vz));
          if (voice) this.consonant(voice, c, t0 + t, dur, pitch, loud);
          t += dur;
        }
        // Vowel nucleus
        // Uneven lengths: quick, normal and drawn-out syllables; words stretch their last one,
        // the sentence its last word.
        const r = Math.random();
        const pace = r < 0.25 ? 0.65 : r < 0.8 ? 1 : r < 0.93 ? 1.45 : 2;
        const lastSyl = k === syls.length - 1;
        const vdur = 0.08 * pace * wordTempo * (k === 0 ? 1.1 : 1) * (sy.vowel.length > 1 ? 1.3 : 1) * (lastSyl ? 1.2 : 1) * (lastSyl && lastWord ? 1.5 : 1);
        const vz = visemeFor(sy.vowel);
        const end = sy.end;
        this.at(t, () => { opts.onViseme?.(vz); opts.onProgress?.(end); });
        if (voice) this.vowel(voice, sy.vowel, t0 + t, vdur, pitch, loud);
        t += vdur;
        // Coda consonants
        for (const c of sy.coda) {
          const dur = FRICATIVE.includes(c) ? 0.055 : 0.035;
          const cz = consonantViseme(c);
          this.at(t, () => opts.onViseme?.(cz));
          if (voice) this.consonant(voice, c, t0 + t, dur, pitch, loud);
          t += dur;
        }
        sylIndex++;
      });
      if (voice) this.endWord(voice, t0 + t);
      this.at(t, () => opts.onViseme?.('C'));
      t += 0.03 + Math.random() * 0.09; // irregular gaps between words
    });
    this.at(t + 0.05, () => { opts.onViseme?.('rest'); opts.onProgress?.(text.length); opts.onDone?.(); });
    return t;
  }

  /** One voiced source for a whole word: sawtooth (+ slight vibrato) into three formant filters. */
  private voicedWord(start: number, pitch: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(pitch, start);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.5;
    const vibAmt = ctx.createGain();
    vibAmt.gain.value = pitch * 0.012;
    vib.connect(vibAmt).connect(osc.frequency);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    const filters = [0, 1, 2].map((i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(FORMANTS.a[i], start);
      bp.Q.value = [7, 11, 14][i];
      const g = ctx.createGain();
      g.gain.value = [2.6, 1.6, 0.7][i];
      osc.connect(bp).connect(g).connect(env);
      return bp;
    });
    env.connect(this.master!);
    osc.start(start);
    vib.start(start);
    return { osc, vib, env, filters };
  }

  private vowel(v: ReturnType<Voice['voicedWord']>, vowel: string, at: number, dur: number, pitch: number, loud: number) {
    const f = FORMANTS[vowel[0]] ?? FORMANTS.a;
    v.osc.frequency.setTargetAtTime(pitch, at, 0.02);
    // Diphthongs glide towards their second vowel.
    const f2 = vowel.length > 1 ? FORMANTS[vowel[1]] ?? f : f;
    v.filters.forEach((bp, i) => {
      bp.frequency.setTargetAtTime(f[i], at, 0.018);
      if (f2 !== f) bp.frequency.setTargetAtTime(f2[i], at + dur * 0.5, 0.03);
    });
    v.env.gain.setTargetAtTime(0.42 * loud, at, 0.012);
    v.env.gain.setTargetAtTime(0.3 * loud, at + dur * 0.7, 0.02);
  }

  private consonant(v: ReturnType<Voice['voicedWord']>, c: string, at: number, dur: number, pitch: number, loud: number) {
    const ctx = this.ctx!;
    if (PLOSIVE.includes(c)) {
      // Closure (voice drops out) then a short pop of noise.
      v.env.gain.setTargetAtTime(0.0001, at, 0.006);
      this.noiseBurst(at + dur * 0.6, 0.02, 'bandpass', c === 'k' || c === 'g' || c === 'c' || c === 'q' ? 2200 : c === 't' || c === 'd' ? 4200 : 1200, 0.22 * loud);
    } else if (FRICATIVE.includes(c)) {
      v.env.gain.setTargetAtTime('vzj'.includes(c) ? 0.12 * loud : 0.0001, at, 0.01);
      this.noiseBurst(at, dur, 'highpass', c === 's' || c === 'z' || c === 'x' ? 5000 : c === 'h' ? 1500 : 2800, (c === 'h' ? 0.07 : 0.13) * loud);
    } else {
      // Nasals, liquids, glides: stay voiced but darker and quieter.
      v.osc.frequency.setTargetAtTime(pitch * 0.97, at, 0.02);
      const target: [number, number, number] = c === 'm' || c === 'n' ? [280, 1250, 2600] : c === 'l' || c === 'r' ? [400, 1300, 2000] : [330, 800, 2400];
      v.filters.forEach((bp, i) => bp.frequency.setTargetAtTime(target[i], at, 0.015));
      v.env.gain.setTargetAtTime(0.16 * loud, at, 0.012);
    }
    void ctx;
  }

  private endWord(v: ReturnType<Voice['voicedWord']>, at: number) {
    v.env.gain.setTargetAtTime(0.0001, at, 0.015);
    v.osc.stop(at + 0.15);
    v.vib.stop(at + 0.15);
  }

  private noiseBurst(at: number, dur: number, type: BiquadFilterType, freq: number, gain: number) {
    if (!this.noise) return;
    const ctx = this.ctx!;
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = type === 'bandpass' ? 1.4 : 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.01, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    n.connect(f).connect(g).connect(this.master!);
    n.start(at, Math.random() * 1.2);
    n.stop(at + dur + 0.01);
  }

  /**
   * An infectious creature giggle (1.35–1.65 s): cute opening inhale, uneven "ha"s accelerating
   * into a squeaky high peak then tumbling down, ending in a breathy "hee-hee" + soft wheeze.
   * Uses the same 3-formant sawtooth voice as speak(), with quick intra-beat pitch drops,
   * breathy onsets and light tremolo. Returns the duration; runs silently when muted.
   */
  laugh(opts: { pitch?: number; onViseme?: (v: Viseme) => void; onBeat?: (i: number) => void; onDone?: () => void } = {}) {
    this.stop();
    const base = opts.pitch ?? 300;
    const audible = this.ready;
    const ctx = this.ctx;
    const t0 = audible ? ctx!.currentTime + 0.03 : 0;
    const tempo = 0.94 + Math.random() * 0.12;
    const semi = (s: number) => base * Math.pow(2, s / 12);

    // Smiling-tract formants (slightly brighter F2 than neutral speech vowels).
    const laughFormants: Record<'a' | 'e' | 'i', [number, number, number]> = {
      a: [880, 1480, 2800],
      e: [600, 2200, 3050],
      i: [400, 2480, 3250],
    };

    // Uneven rhythm: accelerates into the squeaky high peak (beat 3), slows, then trails into "hee-hee".
    const beats: { hdur: number; vdur: number; gap: number; s0: number; s1: number; v: 'a' | 'e' | 'i'; loud: number; squeak?: boolean; vis: Viseme }[] = [
      { hdur: 0.040, vdur: 0.105, gap: 0.028, s0: 5.5, s1: 2.0, v: 'a', loud: 0.95, vis: 'L' },
      { hdur: 0.032, vdur: 0.082, gap: 0.020, s0: 7.0, s1: 3.5, v: 'a', loud: 1.00, vis: 'L' },
      { hdur: 0.028, vdur: 0.075, gap: 0.018, s0: 8.5, s1: 5.0, v: 'a', loud: 1.02, vis: 'L' },
      { hdur: 0.030, vdur: 0.112, gap: 0.032, s0: 12.0, s1: 8.5, v: 'e', loud: 1.05, squeak: true, vis: 'L' },
      { hdur: 0.036, vdur: 0.098, gap: 0.034, s0: 7.5, s1: 3.0, v: 'a', loud: 0.96, vis: 'L' },
      { hdur: 0.038, vdur: 0.105, gap: 0.044, s0: 4.5, s1: 0.5, v: 'a', loud: 0.88, vis: 'L' },
      { hdur: 0.030, vdur: 0.076, gap: 0.030, s0: 9.5, s1: 7.2, v: 'i', loud: 0.62, vis: 'H' },
      { hdur: 0.028, vdur: 0.108, gap: 0.000, s0: 8.0, s1: 4.8, v: 'i', loud: 0.48, vis: 'H' },
    ];

    const inhaleDur = 0.115 * tempo;
    const wheezeDur = 0.135 * tempo;

    // Continuous voiced formant chain (same sawtooth + 3-bandpass character as speak(), plus light tremolo).
    let osc: OscillatorNode | null = null;
    let vib: OscillatorNode | null = null;
    let trem: OscillatorNode | null = null;
    let env: GainNode | null = null;
    let filters: BiquadFilterNode[] = [];
    if (audible && ctx) {
      osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(semi(5.5), t0);

      vib = ctx.createOscillator();
      vib.frequency.value = 6.8;
      const vibAmt = ctx.createGain();
      vibAmt.gain.value = base * 0.016;
      vib.connect(vibAmt).connect(osc.frequency);

      env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t0);

      const tremGain = ctx.createGain();
      tremGain.gain.value = 1;
      trem = ctx.createOscillator();
      trem.frequency.value = 11.5;
      const tremDepth = ctx.createGain();
      tremDepth.gain.value = 0.14;
      trem.connect(tremDepth).connect(tremGain.gain);

      filters = [0, 1, 2].map((k) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(laughFormants.a[k], t0);
        bp.Q.value = [7, 11, 14][k];
        const g = ctx.createGain();
        g.gain.value = [2.6, 1.6, 0.7][k];
        osc!.connect(bp).connect(g).connect(env!);
        return bp;
      });
      env.connect(tremGain).connect(this.master!);
      osc.start(t0);
      vib.start(t0);
      trem.start(t0);

      // 1. Opening delighted inhale / gasp.
      if (this.noise) {
        const nz = ctx.createBufferSource();
        nz.buffer = this.noise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 2.6;
        bp.frequency.setValueAtTime(1400, t0);
        bp.frequency.exponentialRampToValueAtTime(2900, t0 + inhaleDur);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t0);
        ng.gain.exponentialRampToValueAtTime(0.13, t0 + inhaleDur * 0.72);
        ng.gain.exponentialRampToValueAtTime(0.0001, t0 + inhaleDur);
        nz.connect(bp).connect(ng).connect(this.master!);
        nz.start(t0, Math.random() * 1.0);
        nz.stop(t0 + inhaleDur + 0.01);
      }
    }

    this.at(0, () => opts.onViseme?.('H'));
    let t = inhaleDur;

    // 2. Main "ha" burst + trailing "hee-hee".
    beats.forEach((b, i) => {
      const jitter = (Math.random() - 0.5) * 0.008;
      const hdur = Math.max(0.022, b.hdur * tempo + jitter * 0.4);
      const vdur = Math.max(0.060, b.vdur * tempo + jitter);
      const gap = b.gap * tempo;
      const semiJit = (Math.random() - 0.5) * 1.1;
      const pStart = semi(b.s0 + semiJit);
      const pEnd = semi(b.s1 + semiJit * 0.7);
      const f = laughFormants[b.v];

      const bStart = t0 + t;
      const vStart = bStart + hdur;
      const vEnd = vStart + vdur;

      if (audible && osc && env) {
        // Breathy aspirated "h" onset tuned to the upcoming vowel's F2.
        this.noiseBurst(bStart, hdur + 0.014, 'bandpass', f[1] * 1.15, (b.squeak ? 0.14 : 0.11) * b.loud);
        // Subtle glottal air layered under the voiced vowel (more airy on trailing "hee-hee").
        this.noiseBurst(vStart, vdur, 'highpass', 2200, (i >= 6 ? 0.065 : 0.038) * b.loud);

        filters.forEach((bp, k) => bp.frequency.setTargetAtTime(f[k], bStart, 0.012));
        osc.frequency.setValueAtTime(pStart, vStart);
        if (b.squeak) {
          osc.frequency.exponentialRampToValueAtTime(pStart * 1.11, vStart + vdur * 0.34);
          osc.frequency.exponentialRampToValueAtTime(pEnd, vEnd);
        } else {
          osc.frequency.exponentialRampToValueAtTime(pEnd, vEnd);
        }
        env.gain.setValueAtTime(0.0001, vStart);
        env.gain.exponentialRampToValueAtTime(0.46 * b.loud, vStart + 0.012);
        env.gain.exponentialRampToValueAtTime(0.30 * b.loud, vStart + vdur * 0.72);
        env.gain.exponentialRampToValueAtTime(0.0001, vEnd + 0.014);
      }

      const vis = b.vis;
      this.at(t + hdur, () => {
        opts.onViseme?.(vis);
        opts.onBeat?.(i);
      });
      if (i < beats.length - 1) {
        this.at(t + hdur + vdur, () => opts.onViseme?.('l'));
      }
      t += hdur + vdur + gap;
    });

    // 3. Soft breathless chuckle-wheeze exhale at the end.
    if (audible && ctx && this.noise) {
      const wStart = t0 + t - 0.01;
      const nz = ctx.createBufferSource();
      nz.buffer = this.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3.2;
      bp.frequency.setValueAtTime(2600, wStart);
      bp.frequency.exponentialRampToValueAtTime(1450, wStart + wheezeDur);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, wStart);
      ng.gain.exponentialRampToValueAtTime(0.095, wStart + 0.025);
      ng.gain.exponentialRampToValueAtTime(0.0001, wStart + wheezeDur);
      nz.connect(bp).connect(ng).connect(this.master!);
      nz.start(wStart, Math.random() * 1.0);
      nz.stop(wStart + wheezeDur + 0.01);
    }
    t += wheezeDur;

    if (audible && osc && vib && trem) {
      const stopAt = t0 + t + 0.12;
      osc.stop(stopAt);
      vib.stop(stopAt);
      trem.stop(stopAt);
    }

    this.at(t + 0.05, () => {
      opts.onViseme?.('rest');
      opts.onDone?.();
    });
    return t;
  }

  /**
   * A fart. Returns its duration in seconds (also when muted, so animations can sync).
   * `length` fixes the duration (a scripted beat); otherwise it varies, sometimes squeaky.
   */
  toot(length?: number) {
    const squeaky = length === undefined && Math.random() < 0.2;
    const dur = length ?? (squeaky ? 0.35 + Math.random() * 0.25 : 0.55 + Math.random() * 0.6);
    if (!this.ready) return dur;
    const ctx = this.ctx!, out = this.master!;
    const at = ctx.currentTime + 0.02;
    const base = squeaky ? 260 + Math.random() * 120 : 70 + Math.random() * 45;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    // Wandering pitch: a random walk that sags at the end.
    const n = 24;
    const curve = new Float32Array(n);
    let f = base;
    for (let k = 0; k < n; k++) {
      f *= 0.93 + Math.random() * 0.14;
      curve[k] = f * (1 - (k / n) * 0.35);
    }
    osc.frequency.setValueCurveAtTime(curve, at, dur);
    // Flutter: a fast LFO on pitch and on loudness (the "brrrt").
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 18 + Math.random() * 16;
    const lfoPitch = ctx.createGain();
    lfoPitch.gain.value = base * 0.25;
    lfo.connect(lfoPitch).connect(osc.frequency);
    const flutter = ctx.createGain();
    flutter.gain.value = 0.5;
    const lfoAmp = ctx.createGain();
    lfoAmp.gain.value = 0.5;
    lfo.connect(lfoAmp).connect(flutter.gain);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = squeaky ? 1800 : 650;
    lp.Q.value = 4;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(0.9, at + 0.03);
    env.gain.setValueAtTime(0.9, at + dur * 0.6);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(flutter).connect(lp).connect(env).connect(out);

    // A breath of air.
    if (this.noise) {
      const nz = ctx.createBufferSource();
      nz.buffer = this.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 500;
      bp.Q.value = 0.8;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, at);
      ng.gain.exponentialRampToValueAtTime(0.12, at + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      nz.connect(bp).connect(ng).connect(out);
      nz.start(at);
      nz.stop(at + dur);
    }
    osc.start(at);
    lfo.start(at);
    osc.stop(at + dur + 0.05);
    lfo.stop(at + dur + 0.05);
    return dur;
  }
}
