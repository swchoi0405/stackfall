// Music and sound effects made with the Web Audio API (no audio files).
// Like an Arduino tone() call: each note is an oscillator that runs for a set time.

const LOOKAHEAD_S = 0.12;   // schedule notes this far ahead
const TICK_MS = 30;         // how often the scheduler wakes up

// Original 8-bar loop in A minor, written as 8th notes. '-' = hold previous / rest.
const LEAD = [
  'E5 - A4 C5 E5 D5 C5 B4',
  'C5 - A4 - E4 - A4 -',
  'F5 - E5 D5 C5 - D5 E5',
  'B4 - - - G4 - B4 -',
  'A4 C5 E5 A5 G5 E5 D5 C5',
  'D5 - B4 - G4 - B4 D5',
  'C5 B4 A4 G4 A4 - E5 -',
  'A4 - - - - - - -',
].join(' ').split(' ');
// Bass: one root note per bar, played on every quarter (root, octave, root, octave).
const BASS = ['A2', 'A2', 'F2', 'G2', 'A2', 'G2', 'F2', 'A2'];

const NOTE_INDEX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function freq(name) {
  const n = NOTE_INDEX[name[0]] + (name[1] === '#' ? 1 : 0);
  const octave = Number(name.at(-1));
  const midi = 12 * (octave + 1) + n;
  return 440 * 2 ** ((midi - 69) / 12);
}

export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = localStorage.getItem('stackfall-sound') !== 'off';
    this.playing = false;
    this.tempo = 132;     // beats per minute
    this.step = 0;        // current 8th-note index in the loop
    this.nextTime = 0;    // audio-clock time of the next 8th note
    this.timer = null;
  }

  // Must run inside a tap/click: iOS only allows audio that starts from a user gesture.
  unlock({ resume = true } = {}) {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 1 : 0;
      this.master.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.35;
      this.musicBus.connect(this.master);
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.6;
      this.sfxBus.connect(this.master);
    }
    if (resume && this.ctx.state === 'suspended') this.ctx.resume();
  }

  setEnabled(on) {
    this.enabled = on;
    localStorage.setItem('stackfall-sound', on ? 'on' : 'off');
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.02);
  }

  // One note: oscillator -> gain envelope -> bus.
  tone(f, start, dur, { type = 'square', vol = 0.2, bus = this.sfxBus, slideTo = null } = {}) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(g).connect(bus);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  // ---- music ----
  startMusic(level = 1) {
    if (!this.ctx) return;
    this.setLevel(level);
    this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.playing = true;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.schedule(), TICK_MS);
  }

  stopMusic() {
    this.playing = false;
    clearInterval(this.timer);
    this.timer = null;
  }

  pauseMusic() { this.ctx?.suspend(); }
  resumeMusic() { this.ctx?.resume(); }

  // Faster music at higher levels (132 -> 180 bpm).
  setLevel(level) { this.tempo = Math.min(132 + (level - 1) * 4, 180); }

  schedule() {
    const eighth = 60 / this.tempo / 2;
    while (this.playing && this.nextTime < this.ctx.currentTime + LOOKAHEAD_S) {
      const i = this.step % LEAD.length;
      const note = LEAD[i];
      if (note !== '-') {
        // Hold the note through following '-' marks.
        let len = 1;
        while (LEAD[(i + len) % LEAD.length] === '-' && len < 8) len++;
        this.tone(freq(note), this.nextTime, eighth * len * 0.9, { vol: 0.12, bus: this.musicBus });
      }
      if (i % 2 === 0) {
        const root = BASS[Math.floor(i / 8)];
        const octaveUp = root.slice(0, -1) + (Number(root.at(-1)) + 1);
        const b = (i / 2) % 2 === 0 ? root : octaveUp;
        this.tone(freq(b), this.nextTime, eighth * 1.8, { type: 'triangle', vol: 0.35, bus: this.musicBus });
      }
      this.nextTime += eighth;
      this.step++;
    }
  }

  // ---- sound effects ----
  play(name, detail) {
    // Music state changes happen even while muted, so turning sound back on
    // later picks up the right tempo and no music runs after a game over.
    if (name === 'levelUp') this.setLevel(detail);
    if (name === 'gameOver' || name === 'win') this.stopMusic();
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    switch (name) {
      case 'move':
        this.tone(220, t, 0.03, { vol: 0.05 });
        break;
      case 'rotate':
        this.tone(660, t, 0.05, { vol: 0.08, slideTo: 880 });
        break;
      case 'hold':
        this.tone(523, t, 0.06, { vol: 0.1 });
        this.tone(784, t + 0.05, 0.08, { vol: 0.1 });
        break;
      case 'hardDrop':
        this.tone(180, t, 0.12, { type: 'triangle', vol: 0.5, slideTo: 60 });
        break;
      case 'lock':
        this.tone(140, t, 0.05, { type: 'triangle', vol: 0.25 });
        break;
      case 'clear': {
        // More lines -> longer rising arpeggio.
        const notes = [523, 659, 784, 1047, 1319].slice(0, detail + 1);
        notes.forEach((f, k) => this.tone(f, t + k * 0.06, 0.12, { vol: 0.14 }));
        break;
      }
      case 'levelUp':
        [523, 659, 784, 1047].forEach((f, k) => this.tone(f, t + 0.3 + k * 0.08, 0.15, { type: 'triangle', vol: 0.3 }));
        break;
      case 'garbage': // rows pushed up by the opponent
        this.tone(110, t, 0.18, { type: 'sawtooth', vol: 0.18, slideTo: 70 });
        break;
      case 'warn': // garbage is on its way
        this.tone(880, t, 0.05, { vol: 0.07 });
        break;
      case 'spin': // spin / back-to-back bonus
        [784, 1175, 1568].forEach((f, k) => this.tone(f, t + k * 0.05, 0.1, { type: 'triangle', vol: 0.22 }));
        break;
      case 'count': // 3, 2, 1 before a versus round
        this.tone(detail ? 880 : 440, t, 0.12, { vol: 0.12 });
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach((f, k) => this.tone(f, t + k * 0.1, 0.2, { type: 'triangle', vol: 0.3 }));
        break;
      case 'gameOver':
        [392, 330, 262, 196].forEach((f, k) => this.tone(f, t + k * 0.18, 0.25, { vol: 0.14 }));
        break;
    }
  }
}
