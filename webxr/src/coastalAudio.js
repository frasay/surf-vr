/**
 * SURF VR Anthology Audio Engine:
 * - Lazy-loads and streams only the active break's mastered seamless-loop studio MP3
 * - Synthesizes responsive ocean surf roar, carving splashes, and hollow steel buoy thud
 * - Clean independent Master Sound ON/OFF and Song ON/OFF toggles
 */
export class CoastalAudio {
  constructor(initialTrackUrl = './glass-off.mp3') {
    this._ctx = null;
    this._masterGain = null;
    this._surfGain = null;
    this._surfFilter = null;
    this._splashGain = null;

    this._started = false;
    this._enabled = true;
    this._songEnabled = true;
    this._phase = 0.0;
    this._trackUrl = initialTrackUrl;
    this._gullCooldown = 16.0 + Math.random() * 14.0;
    this._isNightMode = false;

    this._songEl = null;
    this._setupSongElement(initialTrackUrl);
  }

  setNightMode(isNight) {
    this._isNightMode = Boolean(isNight);
  }

  _setupSongElement(url) {
    if (typeof Audio === 'undefined' || !url) return;
    this._songEl = new Audio(url);
    this._songEl.loop = true;
    this._songEl.volume = 0.54;
    this._songEl.preload = 'none';
  }

  setTrack(url) {
    if (!url) {
      this._trackUrl = null;
      if (this._songEl) {
        this._songEl.pause();
      }
      return;
    }
    if (url === this._trackUrl) {
      this._syncSongPlayback();
      return;
    }
    this._trackUrl = url;
    if (!this._songEl) {
      this._setupSongElement(url);
      this._syncSongPlayback();
      return;
    }
    const wasPlaying = this._started && this._enabled && this._songEnabled;
    this._songEl.pause();
    this._songEl.src = url;
    this._songEl.currentTime = 0;
    this._songEl.load();
    if (wasPlaying) {
      this._songEl.play().catch(() => {});
    }
  }

  _syncSongPlayback() {
    if (!this._songEl) return;
    if (this._trackUrl && this._started && this._enabled && this._songEnabled) {
      this._songEl.play().catch(() => {});
    } else {
      this._songEl.pause();
    }
  }

  setEnabled(enabled) {
    this._enabled = Boolean(enabled);
    if (this._ctx && this._masterGain) {
      this._masterGain.gain.setTargetAtTime(this._enabled ? 1.0 : 0.0, this._ctx.currentTime, 0.05);
    }
    this._syncSongPlayback();
  }

  setSongEnabled(enabled) {
    this._songEnabled = Boolean(enabled);
    this._syncSongPlayback();
  }

  start() {
    if (this._started) {
      if (this._ctx && this._ctx.state === 'suspended') this._ctx.resume();
      this._syncSongPlayback();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      this._ctx = new AudioCtx();
      const sr = this._ctx.sampleRate;
      const len = sr * 3;
      const buf = this._ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);

      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.12) * 0.65));
      }

      this._masterGain = this._ctx.createGain();
      this._masterGain.gain.value = this._enabled ? 1.0 : 0.0;
      this._masterGain.connect(this._ctx.destination);

      const surfSrc = this._ctx.createBufferSource();
      surfSrc.buffer = buf;
      surfSrc.loop = true;

      this._surfFilter = this._ctx.createBiquadFilter();
      this._surfFilter.type = 'lowpass';
      this._surfFilter.frequency.value = 340;
      this._surfFilter.Q.value = 1.1;

      this._surfGain = this._ctx.createGain();
      this._surfGain.gain.value = 0.11;

      surfSrc.connect(this._surfFilter);
      this._surfFilter.connect(this._surfGain);
      this._surfGain.connect(this._masterGain);
      surfSrc.start();

      const splashSrc = this._ctx.createBufferSource();
      splashSrc.buffer = buf;
      splashSrc.loop = true;
      const splashFilter = this._ctx.createBiquadFilter();
      splashFilter.type = 'bandpass';
      splashFilter.frequency.value = 1050;
      this._splashGain = this._ctx.createGain();
      this._splashGain.gain.value = 0.0;

      splashSrc.connect(splashFilter);
      splashFilter.connect(this._splashGain);
      this._splashGain.connect(this._masterGain);
      splashSrc.start();
    }

    this._started = true;
    this._syncSongPlayback();
  }

  triggerBuoyThud(intensity = 0.9) {
    this.triggerSplash(Math.min(1.0, intensity * 0.95));
    if (!this._ctx || !this._masterGain || !this._enabled) return;
    const now = this._ctx.currentTime;
    const amp = Math.min(0.42, Math.max(0.18, intensity * 0.36));

    const osc1 = this._ctx.createOscillator();
    const g1 = this._ctx.createGain();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(148, now);
    osc1.frequency.exponentialRampToValueAtTime(58, now + 0.24);
    g1.gain.setValueAtTime(amp, now);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc1.connect(g1);
    g1.connect(this._masterGain);
    osc1.start(now);
    osc1.stop(now + 0.27);

    const osc2 = this._ctx.createOscillator();
    const g2 = this._ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(312, now);
    osc2.frequency.exponentialRampToValueAtTime(164, now + 0.18);
    g2.gain.setValueAtTime(amp * 0.38, now);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc2.connect(g2);
    g2.connect(this._masterGain);
    osc2.start(now);
    osc2.stop(now + 0.20);
  }

  triggerSplash(intensity = 0.5) {
    if (!this._ctx || !this._splashGain || !this._enabled) return;
    const now = this._ctx.currentTime;
    this._splashGain.gain.cancelScheduledValues(now);
    this._splashGain.gain.setValueAtTime(Math.min(0.24, intensity * 0.22), now);
    this._splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
  }

  triggerFishSplash(intensity = 0.35) {
    if (!this._ctx || !this._splashGain || !this._enabled) return;
    const now = this._ctx.currentTime;
    this._splashGain.gain.cancelScheduledValues(now);
    this._splashGain.gain.setValueAtTime(Math.min(0.14, intensity * 0.16), now);
    this._splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  }

  _playDistantGullCall() {
    if (!this._ctx || !this._masterGain || !this._enabled) return;
    const now = this._ctx.currentTime;

    // 38% chance of a closer fly-by gull (louder, brighter, gentle stereo glide across the headset)
    const isClose = Math.random() < 0.38;
    const panDir = Math.random() < 0.5 ? -1 : 1;
    const panStart = panDir * (isClose ? 0.55 : (0.30 + Math.random() * 0.45));
    let dest = this._masterGain;
    if (this._ctx.createStereoPanner) {
      const p = this._ctx.createStereoPanner();
      p.pan.setValueAtTime(panStart, now);
      if (isClose) {
        p.pan.linearRampToValueAtTime(-panDir * 0.35, now + 1.15);
      }
      p.connect(this._masterGain);
      dest = p;
    }

    // Warm coastal air filter (brighter when close, softer when distant across the bay)
    const lp = this._ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = isClose ? 3200 : 2300;
    lp.Q.value = 0.7;
    lp.connect(dest);

    const emitNote = (startOffset, baseFreq, peakFreq, endFreq, dur, amp) => {
      const t0 = now + startOffset;
      const osc = this._ctx.createOscillator();
      const vib = this._ctx.createOscillator();
      const vibGain = this._ctx.createGain();
      const bp = this._ctx.createBiquadFilter();
      const g = this._ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(baseFreq, t0);
      osc.frequency.exponentialRampToValueAtTime(peakFreq, t0 + dur * 0.32);
      osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);

      // Subtle natural gull vocal warble
      vib.type = 'sine';
      vib.frequency.value = 26 + Math.random() * 8;
      vibGain.gain.value = 24;
      vib.connect(vibGain);
      vibGain.connect(osc.frequency);

      bp.type = 'bandpass';
      bp.frequency.value = (peakFreq + endFreq) * 0.54;
      bp.Q.value = 1.65;

      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(amp, t0 + dur * 0.20);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      osc.connect(bp);
      bp.connect(g);
      g.connect(lp);

      osc.start(t0);
      vib.start(t0);
      osc.stop(t0 + dur + 0.04);
      vib.stop(t0 + dur + 0.04);
    };

    const nightScale = this._isNightMode ? 0.58 : 1.0;
    const pitchJitter = 0.92 + Math.random() * 0.16;
    const baseAmp = (isClose ? (0.145 + Math.random() * 0.055) : (0.085 + Math.random() * 0.040)) * nightScale;
    emitNote(0.0, 1220 * pitchJitter, 1680 * pitchJitter, 1040 * pitchJitter, 0.46, baseAmp);

    // 55% chance of a second trailing cry ~0.56s later
    if (Math.random() < 0.55) {
      emitNote(0.56, 1150 * pitchJitter, 1520 * pitchJitter, 980 * pitchJitter, 0.38, baseAmp * 0.70);
    }
  }

  update(delta, speedMps, isRiding) {
    if (!this._ctx || !this._surfGain || !this._surfFilter) return;
    this._phase += delta * 0.42;
    const surfAmp = 0.10 + 0.03 * Math.sin(this._phase) + Math.min(speedMps / 15.0, 1.0) * 0.15 + (isRiding ? 0.07 : 0.0);
    const freq = 290 + speedMps * 62 + (isRiding ? 180 : 0);
    this._surfGain.gain.setTargetAtTime(surfAmp, this._ctx.currentTime, 0.08);
    this._surfFilter.frequency.setTargetAtTime(freq, this._ctx.currentTime, 0.08);

    // Occasional seafaring gull calls (every 34–64s, sparser at night)
    if (this._started && this._enabled) {
      this._gullCooldown -= delta;
      if (this._gullCooldown <= 0.0) {
        this._playDistantGullCall();
        this._gullCooldown = (this._isNightMode ? 58.0 : 34.0) + Math.random() * 30.0;
      }
    }
  }
}
