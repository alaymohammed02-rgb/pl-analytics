// Deterministic synthetic test audio: "voiced" bursts (a 130-160 Hz pitch with
// harmonics, shaped into syllables at ~4 per second) over faint noise. It is
// not speech, but it has the loudness pattern a speech detector reacts to.

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** plan: [{type:'silence'|'voice'|'click', sec}] -> Float32Array at rate */
export function synth(plan, rate = 16000, seed = 7, { voiceDb = -18, noiseDb = -62 } = {}) {
  const total = Math.round(plan.reduce((s, p) => s + p.sec, 0) * rate);
  const out = new Float32Array(total);
  const r = rng(seed);
  const noiseAmp = 10 ** (noiseDb / 20) * Math.SQRT2;
  const voiceAmp = 10 ** (voiceDb / 20);
  let off = 0;
  let phase = 0;
  for (const p of plan) {
    const n = Math.round(p.sec * rate);
    for (let i = 0; i < n; i++) {
      let v = (r() * 2 - 1) * noiseAmp;
      const t = i / rate;
      if (p.type === 'voice') {
        const f0 = 130 + 30 * Math.sin(2 * Math.PI * 0.7 * t);
        phase += (2 * Math.PI * f0) / rate;
        let h = 0;
        for (let k = 1; k <= 12; k++) h += Math.sin(phase * k) / k;
        const syll = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t) ** 2;
        const edge = Math.min(1, t / 0.05, (p.sec - t) / 0.05);
        v += voiceAmp * 0.6 * h * syll * edge;
      } else if (p.type === 'click' && i < rate * 0.04) {
        v += 0.5 * (r() * 2 - 1);
      }
      out[off + i] = v;
    }
    off += n;
  }
  return out;
}
