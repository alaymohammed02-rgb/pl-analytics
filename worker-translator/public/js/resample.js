// Streaming downsampler to 16 kHz mono: a box low-pass (as wide as the
// decimation ratio) then linear interpolation. Keeps state between chunks so
// no sample is lost or repeated at chunk borders.

export class Resampler {
  constructor(inRate, outRate = 16000) {
    this.inRate = inRate;
    this.outRate = outRate;
    this.ratio = inRate / outRate;
    this.width = Math.max(1, Math.round(this.ratio));
    this.hist = new Float32Array(this.width); // last input samples for the box filter
    this.hi = 0;
    this.sum = 0;
    this.prev = 0; // last filtered sample
    this.pos = 0; // fractional read position relative to the next filtered sample
  }

  process(input) {
    if (this.ratio === 1) return Float32Array.from(input);
    const out = [];
    for (let i = 0; i < input.length; i++) {
      // box filter
      this.sum += input[i] - this.hist[this.hi];
      this.hist[this.hi] = input[i];
      this.hi = (this.hi + 1) % this.width;
      const cur = this.sum / this.width;
      // emit outputs that fall between prev (t=-1) and cur (t=0)
      while (this.pos <= 0) {
        const t = this.pos + 1; // 0..1 between prev and cur
        out.push(this.prev + (cur - this.prev) * t);
        this.pos += this.ratio;
      }
      this.pos -= 1;
      this.prev = cur;
    }
    return Float32Array.from(out);
  }
}
