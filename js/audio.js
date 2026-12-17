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
  research: 0.1,
  trade: 0.09,
  spy: 0.08,
  cyber: 0.1,
  defense: 0.09,
  alliance: 0.11,
  alert: 0.09,
  war: 0.14,
};

const NOTE_INDEX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function noteToMidi(token) {
  if (!token || token === "." || token === "-") return null;
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(token);
  if (!m) return null;
  let n = NOTE_INDEX[m[1]];
  if (m[2] === "#") n += 1;
  else if (m[2] === "b") n -= 1;
  return 12 * (parseInt(m[3], 10) + 1) + n;
}

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function seq(str) {
  return str.trim().split(/\s+/).map(noteToMidi);
}

function drums(str) {
  return str.trim().split(/\s+/);
}

// World-domination chiptune tracks (64 steps each = 4 bars @ 16ths).
const MUSIC_TRACKS = {
  game: {
    bpm: 126,
    lead: seq(`
      D4 . . F4 . . A4 . G4 . F4 . E4 . . .
      D4 . . F4 . . A4 . C5 . Bb4 . A4 . . .
      Bb4 . . A4 . . G4 . F4 . E4 . D4 . C#4 .
      D4 . . . A3 . . . D4 . . . F4 . . .
    `),
    harmony: seq(`
      . . D3 . . . D3 . . . F3 . . . A3 .
      . . D3 . . . D3 . . . F3 . . . A3 .
      . . Bb2 . . . Bb2 . . . D3 . . . F3 .
      . . A2 . . . A2 . . . C#3 . . . E3 .
    `),
    bass: seq(`
      D2 . D2 . D2 . D2 . D2 . D2 . A1 . A1 .
      D2 . D2 . D2 . D2 . F2 . F2 . C2 . C2 .
      Bb1 . Bb1 . Bb1 . Bb1 . A1 . A1 . A1 . A1 .
      G1 . G1 . A1 . A1 . D2 . D2 . D2 . D2 .
    `),
    drums: drums(`
      K . H . S . H . K . H . S . H .
      K . H . S . H . K . H K S . H .
      K . H . S . H . K . H . S . H .
      K . H . S . H . K . H . S H S H S
    `),
  },
  menu: {
    bpm: 96,
    lead: seq(`
      D4 . . . . . . . F4 . . . . . . .
      A4 . . . . . . . G4 . . . . . . .
      Bb4 . . . . . . . A4 . . . . . . .
      G4 . . . . . . . E4 . . . . . . .
    `),
    harmony: seq(`
      . . . . A3 . . . . . . . C4 . . .
      . . . . A3 . . . . . . . D4 . . .
      . . . . Bb2 . . . . . . . D3 . . .
      . . . . A2 . . . . . . . C#3 . . .
    `),
    bass: seq(`
      D2 . . . . . . . D2 . . . A1 . . .
      D2 . . . . . . . F2 . . . C2 . . .
      Bb1 . . . . . . . Bb1 . . . A1 . . .
      G1 . . . . . . . A1 . . . D2 . . .
    `),
    drums: drums(`
      k . . . h . . . k . . . h . . .
      k . . . h . . . k . . . h . . .
      k . . . h . . . k . . . h . . .
      k . . . h . . . k . . . h . . .
    `),
  },
};

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.enabled = true;
    this.started = false;
    this.sirenOsc = null;
    this.sirenGain = null;
    this.sirenLfo = null;
    this.sirenStopTimer = null;
    this._pulseWaves = {};
    this._noiseBuffer = null;

    this.musicTimer = null;
    this.musicStep = 0;
    this.musicNextTime = 0;
    this.musicMode = null;
    this.musicWanted = null;
    this.musicPlaying = false;
    this.musicIntensity = 0;
  }

  init() {
    if (this.started) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = 0.0;
    this.musicBus.connect(this.master);

    this.started = true;
  }

  ensure() {
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled) {
      this._musicWanted = this.musicWanted || this.musicMode;
      this.stopSiren();
      this.stopMusic();
    } else if (this._musicWanted) {
      const mode = this._musicWanted;
      this._musicWanted = null;
      this.startMusic(mode);
    }
  }

  setMusicIntensity(value) {
    this.musicIntensity = Math.max(0, Math.min(1, value || 0));
  }

  stopMusic(fade = true) {
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.musicPlaying = false;
    this.musicMode = null;
    if (this.musicBus && this.ctx) {
      const t = this.ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(t);
      this.musicBus.gain.setValueAtTime(this.musicBus.gain.value, t);
      this.musicBus.gain.linearRampToValueAtTime(0.0001, t + (fade ? 0.3 : 0.02));
    }
  }

  startMusic(mode = "game") {
    this._musicWanted = mode;
    this.musicMode = mode;
    if (!this.enabled) return;
    this.init();
    this.ensure();
    if (!this.ctx || !this.musicBus) return;

    const t = this.ctx.currentTime;
    this.musicBus.gain.cancelScheduledValues(t);
    this.musicBus.gain.setValueAtTime(this.musicBus.gain.value, t);
    this.musicBus.gain.linearRampToValueAtTime(0.7, t + 0.4);

    this.musicStep = 0;
    this.musicNextTime = t + 0.06;
    if (!this.musicTimer) {
      this.musicTimer = setInterval(() => this._musicScheduler(), 25);
    }
    this.musicPlaying = true;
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

  _pulseWave(duty) {
    if (!this.ctx) return null;
    const key = duty.toFixed(3);
    if (this._pulseWaves[key]) return this._pulseWaves[key];
    const n = 24;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      imag[i] = (2 / (i * Math.PI)) * Math.sin(Math.PI * i * duty);
    }
    const wave = this.ctx.createPeriodicWave(real, imag);
    this._pulseWaves[key] = wave;
    return wave;
  }

  _getNoiseBuffer() {
    if (this._noiseBuffer) return this._noiseBuffer;
    const len = Math.floor(this.ctx.sampleRate * 1);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this._noiseBuffer = buf;
    return buf;
  }

  _musicTone(waveName, midi, time, dur, vol) {
    if (!this.enabled || !this.ctx) return;
    const osc = this.ctx.createOscillator();
    if (waveName === "pulse25") osc.setPeriodicWave(this._pulseWave(0.25));
    else if (waveName === "pulse12") osc.setPeriodicWave(this._pulseWave(0.125));
    else osc.type = waveName;
    osc.frequency.setValueAtTime(midiToFreq(midi), time);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(vol, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(g);
    g.connect(this.musicBus);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  _musicDrum(kind, time, vol) {
    if (!this.enabled || !this.ctx) return;
    const k = kind.toLowerCase();
    const soft = kind !== k;
    const v = soft ? 0.5 : 1;
    if (k === "k") {
      const osc = this.ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(soft ? 110 : 150, time);
      osc.frequency.exponentialRampToValueAtTime(45, time + 0.1);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(0.22 * v, time + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);
      osc.connect(g);
      g.connect(this.musicBus);
      osc.start(time);
      osc.stop(time + 0.16);
    } else {
      const src = this.ctx.createBufferSource();
      src.buffer = this._getNoiseBuffer();
      const filter = this.ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = k === "s" ? 1200 : 6500;
      const g = this.ctx.createGain();
      if (k === "s") {
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(0.14 * v, time + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);
        src.connect(filter);
        filter.connect(g);
        g.connect(this.musicBus);
        src.start(time);
        src.stop(time + 0.15);
      } else {
        g.gain.setValueAtTime(0.0001, time);
        g.gain.linearRampToValueAtTime(0.06 * v, time + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, time + 0.04);
        src.connect(filter);
        filter.connect(g);
        g.connect(this.musicBus);
        src.start(time);
        src.stop(time + 0.06);
      }
    }
  }

  _musicBpm() {
    const track = MUSIC_TRACKS[this.musicMode || "game"];
    const base = track ? track.bpm : 120;
    return base + (this.musicMode === "game" ? this.musicIntensity * 8 : 0);
  }

  _musicScheduler() {
    if (!this.musicPlaying || !this.ctx || !this.musicBus) return;
    const now = this.ctx.currentTime;
    let guard = 0;
    while (this.musicNextTime < now + 0.15 && guard < 64) {
      this._scheduleMusicStep(this.musicStep, this.musicNextTime);
      const bpm = this._musicBpm();
      this.musicNextTime += 60 / bpm / 4;
      this.musicStep = (this.musicStep + 1) % 64;
      guard++;
    }
  }

  _scheduleMusicStep(step, time) {
    const track = MUSIC_TRACKS[this.musicMode || "game"];
    if (!track) return;
    const bpm = this._musicBpm();
    const stepDur = 60 / bpm / 4;
    const mode = this.musicMode || "game";
    const menu = mode === "menu";

    const lead = track.lead[step % track.lead.length];
    if (lead != null) this._musicTone("pulse25", lead, time, stepDur * (menu ? 3.4 : 1.7), 0.13 * (menu ? 0.8 : 1));

    const harm = track.harmony[step % track.harmony.length];
    if (harm != null) this._musicTone("pulse12", harm, time, stepDur * 1.1, 0.07 * (1 + this.musicIntensity * 0.6));

    const bass = track.bass[step % track.bass.length];
    if (bass != null) this._musicTone("triangle", bass, time, stepDur * 1.75, 0.17);

    const drum = track.drums[step % track.drums.length];
    if (drum && drum !== "." && drum !== "-") this._musicDrum(drum, time, 0.1);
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
      case "research": {
        const notes = [660, 880, 1100, 1320, 1760];
        notes.forEach((f, i) => {
          this._tone({ type: "square", freq: f, dur: 0.09, vol: SOUND_VOL.research, startOffset: i * 0.065 });
        });
        break;
      }
      case "trade": {
        this._tone({ type: "square", freq: 1047, dur: 0.07, vol: SOUND_VOL.trade });
        this._tone({ type: "square", freq: 1568, dur: 0.09, vol: SOUND_VOL.trade * 0.8, startOffset: 0.07 });
        break;
      }
      case "spy": {
        this._tone({ type: "triangle", freq: 420, dur: 0.15, vol: SOUND_VOL.spy });
        this._tone({ type: "triangle", freq: 330, dur: 0.15, vol: SOUND_VOL.spy * 0.7, startOffset: 0.07 });
        this._tone({ type: "triangle", freq: 260, dur: 0.22, vol: SOUND_VOL.spy * 0.5, startOffset: 0.14 });
        break;
      }
      case "cyber": {
        const notes = [800, 1200, 700, 1100, 600];
        notes.forEach((f, i) => {
          this._tone({ type: "square", freq: f, dur: 0.06, vol: SOUND_VOL.cyber, startOffset: i * 0.045 });
        });
        break;
      }
      case "defense": {
        this._tone({ type: "sine", freq: 520, dur: 0.14, vol: SOUND_VOL.defense });
        this._tone({ type: "sine", freq: 1040, dur: 0.14, vol: SOUND_VOL.defense * 0.8, startOffset: 0.05 });
        break;
      }
      case "alliance": {
        const notes = [523, 659, 784];
        notes.forEach((f, i) => {
          this._tone({ type: "triangle", freq: f, dur: 0.28, vol: SOUND_VOL.alliance * 0.8, startOffset: i * 0.05 });
        });
        break;
      }
      case "alert": {
        this._tone({ type: "square", freq: 880, dur: 0.09, vol: SOUND_VOL.alert });
        this._tone({ type: "square", freq: 990, dur: 0.09, vol: SOUND_VOL.alert, startOffset: 0.095 });
        break;
      }
      case "war": {
        this._tone({ type: "sawtooth", freq: 130, dur: 0.5, vol: SOUND_VOL.war, rampTo: 220 });
        this._noise({ dur: 0.3, vol: SOUND_VOL.war * 0.5 });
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
  research() { this.play("research"); }
  trade() { this.play("trade"); }
  spy() { this.play("spy"); }
  cyber() { this.play("cyber"); }
  defense() { this.play("defense"); }
  alliance() { this.play("alliance"); }
  alert() { this.play("alert"); }
  war() { this.play("war"); }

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
