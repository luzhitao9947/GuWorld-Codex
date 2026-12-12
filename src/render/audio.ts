// src/render/audio.ts
// Procedural WebAudio soundscape & tactile Gu/combat foley. Zero external unlicensed sound rips.
// Unlocks cleanly on first user interaction and fails gracefully in headless browsers.

import type { CombatEvent } from '../engine/combat';
import type { Weather } from '../engine/worldEvents';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  muted = false;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.32;
      this.master.connect(ctx.destination);

      // Continuous filtered noise bed for Qingmao bamboo wind + rain
      const buf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      for (let i = 0; i < data.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99 * b0 + w * 0.04;
        b1 = 0.96 * b1 + w * 0.08;
        data[i] = (b0 + b1) * 1.4;
      }

      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 340;
      this.windFilter.Q.value = 1.6;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0.09;
      windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
      windSrc.start();

      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = buf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1800;
      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0;
      rainSrc.connect(rainFilter).connect(this.rainGain).connect(this.master);
      rainSrc.start();
    } catch {
      this.ctx = null;
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.32, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  updateAmbience(weather: Weather, timeSec: number): void {
    if (!this.ctx || !this.windGain || !this.rainGain || !this.windFilter) return;
    const now = this.ctx.currentTime;
    const gust = 0.07 + (Math.sin(timeSec * 0.45) * 0.5 + 0.5) * 0.07;
    this.windGain.gain.setTargetAtTime(weather === 'rain' ? gust * 1.5 : gust, now, 0.25);
    this.windFilter.frequency.setTargetAtTime(280 + Math.sin(timeSec * 0.3) * 140, now, 0.3);
    this.rainGain.gain.setTargetAtTime(weather === 'rain' ? 0.14 : 0, now, 0.4);
  }

  private tone(freq0: number, freq1: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.ctx || !this.master || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq0, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, freq1), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playEvents(events: readonly CombatEvent[]): void {
    if (!this.ctx || this.muted) return;
    for (const ev of events) {
      if (ev.type === 'moonBlade') {
        this.tone(ev.edge ? 1280 : 940, ev.edge ? 320 : 260, 0.24, 'triangle', 0.22);
      } else if (ev.type === 'hit') {
        this.tone(ev.heavy ? 160 : 210, 48, ev.heavy ? 0.2 : 0.12, 'sawtooth', ev.heavy ? 0.3 : 0.18);
      } else if (ev.type === 'swing') {
        this.tone(360, 140, 0.1, 'sine', 0.12);
      } else if (ev.type === 'guActivate') {
        this.tone(420, 760, 0.28, 'sine', 0.18);
      } else if (ev.type === 'earthSense') {
        this.tone(240, 520, 0.55, 'sine', 0.22);
      } else if (ev.type === 'killerFire') {
        this.tone(540, 120, 0.42, 'sawtooth', 0.28);
      } else if (ev.type === 'dodge') {
        this.tone(300, 180, 0.12, 'triangle', 0.1);
      }
    }
  }

  playChime(kind: 'ui' | 'breakthrough' | 'refineOk' | 'refineFail'): void {
    if (!this.ctx || this.muted) return;
    if (kind === 'ui') {
      this.tone(520, 380, 0.06, 'triangle', 0.08);
    } else if (kind === 'breakthrough') {
      this.tone(180, 360, 0.9, 'sine', 0.28);
      this.tone(360, 720, 0.85, 'triangle', 0.16);
    } else if (kind === 'refineOk') {
      this.tone(440, 880, 0.45, 'sine', 0.2);
    } else {
      this.tone(260, 95, 0.38, 'sawtooth', 0.2);
    }
  }
}
