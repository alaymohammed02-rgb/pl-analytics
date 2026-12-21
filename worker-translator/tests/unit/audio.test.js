import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav, bytesToBase64 } from '../../public/js/wav.js';
import { readWavInfo } from '../../lib/wav.js';
import { Resampler } from '../../public/js/resample.js';
import { Segmenter } from '../../public/js/vad.js';
import { isEcho, containment } from '../../public/js/similarity.js';
import { normalizeLang } from '../../public/js/languages.js';
import { synth } from '../audio-synth.js';

test('WAV encoding is read back with the right format and duration', () => {
  const s = new Float32Array(16000 * 2).map((_, i) => Math.sin(i / 10) * 0.5);
  const wav = encodeWav(s, 16000);
  const info = readWavInfo(wav);
  assert.equal(info.format, 1);
  assert.equal(info.channels, 1);
  assert.equal(info.bitsPerSample, 16);
  assert.equal(info.sampleRate, 16000);
  assert.equal(info.seconds, 2);
  assert.equal(wav.length, 44 + 32000 * 2);
  assert.equal(readWavInfo(new Uint8Array(10)), null);
  assert.equal(readWavInfo(new TextEncoder().encode('RIFF....WAVEjunkjunkjunkjunkjunkjunkjunkjunk')), null);
  assert.equal(typeof bytesToBase64(wav.subarray(0, 100)), 'string');
});

test('resampler: 48 kHz -> 16 kHz keeps length, pitch, and gives the same result in chunks', () => {
  const inRate = 48000;
  const x = new Float32Array(inRate).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / inRate));
  const whole = new Resampler(inRate).process(x);
  assert.ok(Math.abs(whole.length - 16000) <= 1, `length ${whole.length}`);
  let zc = 0;
  for (let i = 1; i < whole.length; i++) if ((whole[i - 1] < 0) !== (whole[i] < 0)) zc++;
  assert.ok(Math.abs(zc - 880) <= 4, `zero crossings ${zc}`);
  const r = new Resampler(inRate);
  const parts = [];
  for (let i = 0; i < x.length; i += 2048) parts.push(...r.process(x.subarray(i, i + 2048)));
  assert.equal(parts.length, whole.length);
  for (let i = 0; i < whole.length; i++) assert.ok(Math.abs(parts[i] - whole[i]) < 1e-6);
  const r44 = new Resampler(44100).process(new Float32Array(44100));
  assert.ok(Math.abs(r44.length - 16000) <= 1);
});

function runVad(plan, opts = {}, chunk = 1000) {
  const x = synth(plan);
  const segs = [];
  const v = new Segmenter({ onSegment: (s) => segs.push(s), ...opts });
  for (let i = 0; i < x.length; i += chunk) v.feed(x.subarray(i, i + chunk));
  v.flush();
  return segs;
}

test('VAD: two utterances give two passages at the right times; silence gives none', () => {
  const segs = runVad([
    { type: 'silence', sec: 1.5 }, { type: 'voice', sec: 1.5 }, { type: 'silence', sec: 1.5 },
    { type: 'voice', sec: 2 }, { type: 'silence', sec: 1.5 },
  ]);
  assert.equal(segs.length, 2);
  assert.ok(segs[0].start >= 1.1 && segs[0].start <= 1.5, `start ${segs[0].start}`);
  assert.ok(segs[0].end >= 3.0 && segs[0].end <= 3.5, `end ${segs[0].end}`);
  assert.ok(segs[1].start >= 4.1 && segs[1].start <= 4.5, `start2 ${segs[1].start}`);
  assert.ok(segs[1].end >= 6.5 && segs[1].end <= 6.9, `end2 ${segs[1].end}`);
  assert.equal(runVad([{ type: 'silence', sec: 5 }]).length, 0);
});

test('VAD: a short click is ignored', () => {
  assert.equal(runVad([{ type: 'silence', sec: 1 }, { type: 'click', sec: 0.1 }, { type: 'silence', sec: 2 }]).length, 0);
});

test('VAD: long continuous speech is cut into contiguous passages (no audio lost)', () => {
  const segs = runVad([{ type: 'silence', sec: 1 }, { type: 'voice', sec: 40 }, { type: 'silence', sec: 1.5 }]);
  assert.ok(segs.length >= 3, `passages ${segs.length}`);
  for (let i = 0; i + 1 < segs.length; i++) {
    assert.ok(Math.abs(segs[i].end - segs[i + 1].start) < 1e-9, `gap between ${i} and ${i + 1}`);
    assert.ok(segs[i].forced);
    assert.ok(segs[i].end - segs[i].start <= 15.01);
  }
  const covered = segs[segs.length - 1].end - segs[0].start;
  assert.ok(covered >= 40 && covered <= 41.2, `covered ${covered}`);
});

test('VAD: flush closes an open passage', () => {
  const x = synth([{ type: 'silence', sec: 1 }, { type: 'voice', sec: 2 }]);
  const segs = [];
  const v = new Segmenter({ onSegment: (s) => segs.push(s) });
  v.feed(x);
  assert.equal(segs.length, 0);
  v.flush();
  assert.equal(segs.length, 1);
});

test('echo detection recognises the phone reading its own translation', () => {
  const said = 'أين وضعت الأغراض؟';
  assert.ok(isEcho('أين وضعت الاغراض', [said]));
  assert.ok(isEcho('أين وضعت الأغراض', [said]));
  assert.ok(!isEcho('سأذهب إلى السوق غدًا صباحًا', [said]));
  assert.ok(!isEcho('وين الأغراض', [said]), 'Arabic speech that only shares words is not an echo');
  assert.ok(containment('', said) === 0);
});

test('language codes are normalised', () => {
  assert.equal(normalizeLang('en-US'), 'en');
  assert.equal(normalizeLang('URDU'), 'ur');
  assert.equal(normalizeLang('fil'), 'tl');
  assert.equal(normalizeLang('x1'), '');
  assert.equal(normalizeLang(5), '');
});
