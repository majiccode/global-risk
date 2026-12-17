const SOUND_VOL = {
  launch: 0.14,
  nukeLaunch: 0.16,
  explosion: 0.12,
  nuke: 0.2,
  alarm: 0.18,
  interceptor: 0.1,
  intercept: 0.11,
  build: 0.1,
  capture: 0.1,
  click: 0.06,
  victory: 0.16,
  defeat: 0.14,
  toggle: 0.05,
};

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.started = false;
    this.sirenOsc = null;
    this.sirenGain = null;
    this.sirenLfo = null;
    this.sirenStopTimer = null;
  }

  init() {
    if (this.started) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this.started = true;
  }

  ensure() {
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled && this.sirenOsc) this.stopSiren();
  }

  stopSiren() {
    if (this.sirenStopTimer) {
      clearTimeout(this.sirenStopTimer);
      this.sirenStopTimer = null;
    }
    if (this.sirenOsc) {
      try { this.sirenOsc.stop(); } catch (e) {}
      try { this.sirenOsc.disconnect(); } catch (e) {}
      this.sirenOsc = null;
    }
    if (this.sirenLfo) {
      try { this.sirenLfo.stop(); } catch (e) {}
      try { this.sirenLfo.disconnect(); } catch (e) {}
      this.sirenLfo = null;
    }
    if (this.sirenGain) {
      try { this.sirenGain.gain.setValueAtTime(0, this.ctx.currentTime); } catch (e) {}
      try { this.sirenGain.disconnect(); } catch (e) {}
      this.sirenGain = null;
    }
  }

  _tone({ type = "sine", freq, dur, vol, rampTo = null, startOffset = 0, pan = null }) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime + startOffset;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    if (rampTo) {
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(rampTo, t + dur);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    } else {
      osc.frequency.setValueAtTime(freq, t);
      g.gain.linearRampToValueAtTime(0, t + dur);
    }
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  _noise({ dur, vol, type = "brown", fade = true }) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const bufferSize = this.ctx.sampleRate * dur;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      last += (white - last) * 0.05;
      data[i] = type === "brown" ? last : white;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol || 0.15, t);
    if (fade) g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    noise.connect(g);
    g.connect(this.master);
    noise.start(t);
    noise.stop(t + dur + 0.05);
  }

  play(kind) {
    if (!this.enabled) return;
    this.ensure();
    if (kind === "alarm") {
      this.startSiren();
      return;
    }
    if (kind === "alarmStop") {
      this.stopSiren();
      return;
    }
    switch (kind) {
      case "click":
        this._tone({ type: "sine", freq: 900, dur: 0.05, vol: SOUND_VOL.click });
        break;
      case "toggle":
        this._tone({ type: "sine", freq: 700, dur: 0.04, vol: SOUND_VOL.toggle });
        break;
      case "launch": {
        this._tone({ type: "sawtooth", freq: 220, dur: 0.5, vol: SOUND_VOL.launch, rampTo: 880 });
        this._tone({ type: "sine", freq: 600, dur: 0.15, vol: SOUND_VOL.launch * 0.6, startOffset: 0.45 });
        break;
      }
      case "nukeLaunch": {
        this._tone({ type: "sawtooth", freq: 110, dur: 1.0, vol: SOUND_VOL.nukeLaunch, rampTo: 330 });
        this._noise({ dur: 0.9, vol: SOUND_VOL.nukeLaunch * 0.4 });
        break;
      }
      case "explosion": {
        this._tone({ type: "sine", freq: 90, dur: 0.6, vol: SOUND_VOL.explosion, rampTo: 40 });
        this._noise({ dur: 0.7, vol: SOUND_VOL.explosion * 0.8 });
        break;
      }
      case "nuke": {
        this._tone({ type: "sawtooth", freq: 55, dur: 1.2, vol: SOUND_VOL.nuke, rampTo: 70 });
        this._noise({ dur: 1.2, vol: SOUND_VOL.nuke * 0.9 });
        this._tone({ type: "sine", freq: 130, dur: 0.4, vol: SOUND_VOL.nuke * 0.5, startOffset: 0.2 });
        break;
      }
      case "interceptor": {
        this._tone({ type: "sine", freq: 1200, dur: 0.12, vol: SOUND_VOL.interceptor });
        this._tone({ type: "sine", freq: 1600, dur: 0.12, vol: SOUND_VOL.interceptor * 0.7, startOffset: 0.06 });
        break;
      }
      case "intercept": {
        this._tone({ type: "square", freq: 400, dur: 0.1, vol: SOUND_VOL.intercept });
        this._tone({ type: "square", freq: 250, dur: 0.12, vol: SOUND_VOL.intercept * 0.8, startOffset: 0.05 });
        break;
      }
      case "build": {
        this._tone({ type: "sine", freq: 600, dur: 0.08, vol: SOUND_VOL.build });
        this._tone({ type: "sine", freq: 900, dur: 0.08, vol: SOUND_VOL.build * 0.8, startOffset: 0.08 });
        this._tone({ type: "sine", freq: 1200, dur: 0.12, vol: SOUND_VOL.build * 0.6, startOffset: 0.16 });
        break;
      }
      case "capture": {
        this._tone({ type: "sine", freq: 520, dur: 0.12, vol: SOUND_VOL.capture });
        this._tone({ type: "sine", freq: 780, dur: 0.12, vol: SOUND_VOL.capture * 0.8, startOffset: 0.06 });
        this._tone({ type: "sine", freq: 1040, dur: 0.2, vol: SOUND_VOL.capture * 0.6, startOffset: 0.12 });
        break;
      }
      case "victory": {
        const notes = [520, 660, 780, 1040];
        notes.forEach((f, i) => {
          this._tone({ type: "sine", freq: f, dur: 0.22, vol: SOUND_VOL.victory, startOffset: i * 0.13 });
        });
        break;
      }
      case "defeat": {
        this._tone({ type: "sawtooth", freq: 200, dur: 1.2, vol: SOUND_VOL.defeat, rampTo: 70 });
        this._tone({ type: "sine", freq: 110, dur: 1.2, vol: SOUND_VOL.defeat * 0.6, rampTo: 50 });
        break;
      }
    }
  }

  click() { this.play("click"); }
  build() { this.play("build"); }
  alarm() { this.play("alarm"); }
  nukeLaunch() { this.play("nukeLaunch"); }
  capture() { this.play("capture"); }
  intercept() { this.play("intercept"); }
  interceptor() { this.play("interceptor"); }
  launch() { this.play("launch"); }
  nuke() { this.play("nuke"); }
  explosion() { this.play("explosion"); }
  victory() { this.play("victory"); }
  defeat() { this.play("defeat"); }

  startSiren() {
    if (!this.enabled || !this.ctx) return;
    this.stopSiren();
    const t = this.ctx.currentTime;
    this.sirenOsc = this.ctx.createOscillator();
    this.sirenOsc.type = "sawtooth";
    this.sirenGain = this.ctx.createGain();
    this.sirenGain.gain.setValueAtTime(SOUND_VOL.alarm, t);
    this.sirenLfo = this.ctx.createOscillator();
    this.sirenLfo.type = "sine";
    this.sirenLfo.frequency.setValueAtTime(6, t);
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.setValueAtTime(150, t);
    this.sirenLfo.connect(lfoGain);
    lfoGain.connect(this.sirenOsc.frequency);
    this.sirenOsc.connect(this.sirenGain);
    this.sirenGain.connect(this.master);
    this.sirenOsc.start(t);
    this.sirenLfo.start(t);
    // Alarm is a short alert, never a permanent loop.
    this.sirenStopTimer = setTimeout(() => this.stopSiren(), 1500);
  }
}
