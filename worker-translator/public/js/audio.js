// Microphone capture: getUserMedia -> AudioWorklet -> 16 kHz samples.
// Reports the real state of the microphone; the UI never says "listening"
// unless samples are actually arriving.
import { Resampler } from './resample.js';

export const MicError = {
  unsupported: 'unsupported',
  insecure: 'insecure',
  denied: 'denied',
  notFound: 'not_found',
  busy: 'busy',
  failed: 'failed',
};

export function micSupport() {
  if (!window.isSecureContext) return MicError.insecure;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return MicError.unsupported;
  if (!window.AudioContext || !window.AudioWorkletNode) return MicError.unsupported;
  return null;
}

export async function micPermissionState() {
  try {
    const p = await navigator.permissions.query({ name: 'microphone' });
    return p.state; // granted | denied | prompt
  } catch {
    return 'unknown';
  }
}

export class Mic {
  constructor({ onSamples, onState }) {
    this.onSamples = onSamples;
    this.onState = onState; // ('live'|'muted'|'ended'|'stalled'|'stopped', detail)
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.src = null;
    this.lastData = 0;
    this.watch = null;
    this.state = 'stopped';
  }

  _set(state, detail) {
    if (this.state === state) return;
    this.state = state;
    this.onState(state, detail);
  }

  async start() {
    const bad = micSupport();
    if (bad) throw Object.assign(new Error(bad), { code: bad });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const name = err && err.name;
      const code = name === 'NotAllowedError' || name === 'SecurityError' ? MicError.denied
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? MicError.notFound
          : name === 'NotReadableError' || name === 'AbortError' ? MicError.busy : MicError.failed;
      throw Object.assign(new Error(code), { code, detail: name || '' });
    }
    try {
      this.ctx = new AudioContext();
      await this.ctx.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url));
      if (this.ctx.state !== 'running') await this.ctx.resume();
      this.resampler = new Resampler(this.ctx.sampleRate, 16000);
      this.src = this.ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(this.ctx, 'capture-processor');
      this.node.port.onmessage = (e) => {
        this.lastData = performance.now();
        if (this.state === 'stalled' || this.state === 'starting') this._set('live');
        const out = this.resampler.process(e.data);
        if (out.length) this.onSamples(out);
      };
      // The node must reach the destination to keep running; a zero gain keeps it silent.
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      this.src.connect(this.node).connect(mute).connect(this.ctx.destination);
    } catch (err) {
      this.stop();
      throw Object.assign(new Error('failed'), { code: MicError.failed, cause: err });
    }

    const track = this.stream.getAudioTracks()[0];
    track.onmute = () => this._set('muted');
    track.onunmute = () => this._set('live');
    track.onended = () => this._set('ended');
    this.ctx.onstatechange = () => {
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') this._set('muted', 'context');
      else if (this.ctx.state === 'running' && this.state === 'muted') this._set('live');
    };
    this.state = 'starting';
    this.lastData = performance.now();
    this.watch = setInterval(() => {
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      if ((this.state === 'live' || this.state === 'starting') && performance.now() - this.lastData > 2500) this._set('stalled');
    }, 1000);
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 0;
  }

  stop() {
    clearInterval(this.watch);
    this.watch = null;
    if (this.node) { this.node.port.onmessage = null; try { this.node.disconnect(); } catch { /* ignore */ } }
    if (this.src) { try { this.src.disconnect(); } catch { /* ignore */ } }
    if (this.stream) this.stream.getTracks().forEach((t) => { t.onended = null; t.onmute = null; t.onunmute = null; t.stop(); });
    if (this.ctx) { this.ctx.onstatechange = null; this.ctx.close().catch(() => {}); }
    this.ctx = this.stream = this.node = this.src = null;
    this._set('stopped');
  }
}
