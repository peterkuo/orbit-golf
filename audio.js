'use strict';

(function (global) {
  function createAudioEngine(initialMuted) {
    let ctx = null;
    let muted = Boolean(initialMuted);
    let aimOsc = null;
    let aimGain = null;
    let proxOsc = null;
    let proxGain = null;
    let proxFilter = null;

    function ensureContext() {
      if (muted) return null;
      if (!ctx) {
        const Ctor = global.AudioContext || global.webkitAudioContext;
        if (!Ctor) return null;
        try {
          ctx = new Ctor();
        } catch {
          return null;
        }
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function unlock() {
      ensureContext();
    }

    function setMuted(next) {
      muted = Boolean(next);
      if (muted) {
        stopAim();
        stopProximity();
      }
    }

    function isMuted() {
      return muted;
    }

    function updateAim(power01) {
      if (muted || power01 <= 0.02) {
        stopAim();
        return;
      }
      const c = ensureContext();
      if (!c) return;
      const now = c.currentTime;
      if (!aimOsc) {
        aimOsc = c.createOscillator();
        aimGain = c.createGain();
        const filter = c.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 520;
        aimOsc.type = 'triangle';
        aimGain.gain.setValueAtTime(0.0001, now);
        aimOsc.connect(filter);
        filter.connect(aimGain);
        aimGain.connect(c.destination);
        aimOsc.start(now);
      }
      const freq = 96 + power01 * 175;
      const vol = 0.012 + power01 * 0.042;
      aimOsc.frequency.setTargetAtTime(freq, now, 0.03);
      aimGain.gain.setTargetAtTime(vol, now, 0.03);
    }

    function stopAim() {
      if (!aimOsc || !aimGain || !ctx) {
        aimOsc = null;
        aimGain = null;
        return;
      }
      const osc = aimOsc;
      const g = aimGain;
      aimOsc = null;
      aimGain = null;
      try {
        const now = ctx.currentTime;
        g.gain.setTargetAtTime(0.0001, now, 0.025);
        osc.stop(now + 0.14);
      } catch {}
    }

    function playLaunch(power01) {
      stopAim();
      if (muted) return;
      const c = ensureContext();
      if (!c) return;
      const now = c.currentTime;
      const p = Math.max(0, Math.min(1, power01 || 0.5));

      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(240 + p * 220, now);
      osc.frequency.exponentialRampToValueAtTime(82, now + 0.22);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16 + p * 0.08, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.28);

      // Soft harmonic click
      const tick = c.createOscillator();
      const tickGain = c.createGain();
      tick.type = 'triangle';
      tick.frequency.setValueAtTime(580 + p * 280, now);
      tick.frequency.exponentialRampToValueAtTime(210, now + 0.055);
      tickGain.gain.setValueAtTime(0.06, now);
      tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
      tick.connect(tickGain);
      tickGain.connect(c.destination);
      tick.start(now);
      tick.stop(now + 0.07);
    }

    function updateGravityProx(intensity) {
      if (muted || intensity <= 0.04) {
        stopProximity();
        return;
      }
      const c = ensureContext();
      if (!c) return;
      const now = c.currentTime;
      if (!proxOsc) {
        proxOsc = c.createOscillator();
        proxFilter = c.createBiquadFilter();
        proxGain = c.createGain();
        proxOsc.type = 'sawtooth';
        proxFilter.type = 'bandpass';
        proxFilter.Q.value = 3.2;
        proxGain.gain.setValueAtTime(0.0001, now);
        proxOsc.connect(proxFilter);
        proxFilter.connect(proxGain);
        proxGain.connect(c.destination);
        proxOsc.start(now);
      }
      const clamped = Math.max(0, Math.min(1, intensity));
      proxOsc.frequency.setTargetAtTime(64 + clamped * 112, now, 0.04);
      proxFilter.frequency.setTargetAtTime(190 + clamped * 480, now, 0.04);
      proxGain.gain.setTargetAtTime(clamped * 0.065, now, 0.04);
    }

    function stopProximity() {
      if (!proxOsc || !proxGain || !ctx) {
        proxOsc = null;
        proxGain = null;
        proxFilter = null;
        return;
      }
      const osc = proxOsc;
      const g = proxGain;
      proxOsc = null;
      proxGain = null;
      proxFilter = null;
      try {
        const now = ctx.currentTime;
        g.gain.setTargetAtTime(0.0001, now, 0.035);
        osc.stop(now + 0.16);
      } catch {}
    }

    function playCrash() {
      stopProximity();
      if (muted) return;
      const c = ensureContext();
      if (!c) return;
      const now = c.currentTime;

      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.24);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.30);

      // Filtered noise burst for muted planet impact texture
      const bufSize = Math.floor(c.sampleRate * 0.11);
      const buf = c.createBuffer(1, bufSize, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufSize);
      }
      const noise = c.createBufferSource();
      noise.buffer = buf;
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, now);
      filter.frequency.exponentialRampToValueAtTime(90, now + 0.11);
      const nGain = c.createGain();
      nGain.gain.setValueAtTime(0.14, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(c.destination);
      noise.start(now);
    }

    function playRecall() {
      stopProximity();
      if (muted) return;
      const c = ensureContext();
      if (!c) return;
      const now = c.currentTime;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(125, now + 0.2);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    }

    function playSink(isHoleInOne) {
      stopProximity();
      if (muted) return;
      const c = ensureContext();
      if (!c) return;
      const now = c.currentTime;
      const notes = isHoleInOne
        ? [261.63, 329.63, 392.00, 493.88, 587.33, 783.99]
        : [261.63, 329.63, 392.00, 493.88];

      notes.forEach((freq, idx) => {
        const start = now + idx * 0.058;
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = idx === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        const peak = idx === 0 ? 0.11 : 0.072;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + (isHoleInOne ? 1.15 : 0.78));
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(start);
        osc.stop(start + (isHoleInOne ? 1.2 : 0.85));
      });
    }

    return {
      unlock,
      setMuted,
      isMuted,
      updateAim,
      stopAim,
      playLaunch,
      updateGravityProx,
      stopProximity,
      playCrash,
      playRecall,
      playSink
    };
  }

  global.OrbitAudio = { createAudioEngine };
})(typeof window !== 'undefined' ? window : globalThis);
