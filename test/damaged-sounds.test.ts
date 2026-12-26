// A damaged or oddly written sound file costs that one sound, not the sound of the whole demo
// (src/audio/wav.ts, GameAudio.preload in src/audio/gameaudio.ts).
//   node test/damaged-sounds.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SoundEvent } from '../src/contract/types.ts';

// ---------------------------------------------------------------- the browser's sound classes

const g = globalThis as unknown as Record<string, unknown>;
g.AudioBuffer = class {
  length: number; sampleRate: number; data: Float32Array;
  constructor(o: { length: number; sampleRate: number }) { this.length = o.length; this.sampleRate = o.sampleRate; this.data = new Float32Array(o.length); }
  get duration() { return this.length / this.sampleRate; }
  copyToChannel(d: Float32Array) { this.data.set(d); }
  getChannelData() { return this.data; }
};
let asked = 0;
g.OfflineAudioContext = class { async decodeAudioData() { asked++; throw new Error('nobody should ask the browser'); } };

const { decodeWav } = await import('../src/audio/wav.ts');
const { GameAudio } = await import('../src/audio/gameaudio.ts');
const { mockTimeline } = await import('./ui-mock.ts');

interface Wav { rate?: number; samples?: number[]; bits?: 8 | 16; channels?: number; align?: number; cue?: number | null }

/** A small PCM file; `align` and `channels` can lie. */
function wav({ rate = 22050, samples = Array.from({ length: 400 }, (_, i) => Math.sin(i / 9)), bits = 16, channels = 1, align = (channels * bits) / 8, cue = null }: Wav = {}): Uint8Array {
  const data = Buffer.alloc((samples.length * bits) / 8);
  samples.forEach((v, i) => { if (bits === 16) data.writeInt16LE(Math.round(v * 32767), i * 2); else data.writeUInt8(Math.round(v * 127 + 128), i); });
  const chunk = (id: string, body: Buffer) => { const h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body]); };
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(channels, 2); fmt.writeUInt32LE(rate, 4); fmt.writeUInt32LE(rate * align, 8); fmt.writeUInt16LE(align, 12); fmt.writeUInt16LE(bits, 14);
  const parts = [chunk('fmt ', fmt), chunk('data', data)];
  if (cue !== null) { const c = Buffer.alloc(28); c.writeUInt32LE(1, 0); c.writeUInt32LE(cue, 24); parts.push(chunk('cue ', c)); }
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(4 + body.length, 4); head.write('WAVE', 8, 'latin1');
  return new Uint8Array(Buffer.concat([head, body]));
}

const good = wav();
const looped = wav({ cue: 100 });

/** Files that used to stop the loading of every sound, and what is made of each. */
const ODD: Record<string, { bytes: Uint8Array; plays: number | null }> = {
  'cut in the middle of its header': { bytes: good.subarray(0, 30), plays: null },
  'cut in the middle of its loop mark': { bytes: looped.subarray(0, looped.length - 10), plays: 400 },
  'step of 1 byte written on a 16 bit file': { bytes: wav({ align: 1 }), plays: 400 },
  'step of 2 bytes written on a stereo file': { bytes: wav({ channels: 2, align: 2 }), plays: 200 },
  'step of 0 bytes': { bytes: wav({ align: 0 }), plays: 400 },
  'no channels': { bytes: wav({ channels: 0, align: 2 }), plays: null },
  'sixty thousand channels': { bytes: wav({ channels: 60000, align: 2 }), plays: null },
  'cut in the middle of the sound': { bytes: good.subarray(0, 244), plays: 100 },
  'nothing in it': { bytes: wav({ samples: [] }), plays: 0 },
  'only its first bytes': { bytes: good.subarray(0, 11), plays: null },
};

test('honest files are read sample by sample, with their loop mark', () => {
  const p = decodeWav(looped)!;
  assert.equal(p.sampleRate, 22050);
  assert.equal(p.loopStart, 100);
  assert.equal(p.data.length, 400);
  assert.ok(Math.abs(p.data[10] - Math.sin(10 / 9)) < 1e-3);
  // stereo is mixed down: left and right averaged
  const s = decodeWav(wav({ channels: 2, samples: [0.5, 0.1, -0.5, -0.1] }))!;
  assert.equal(s.data.length, 2);
  assert.ok(Math.abs(s.data[0] - 0.3) < 1e-3 && Math.abs(s.data[1] + 0.3) < 1e-3);
  assert.ok(Math.abs(decodeWav(wav({ bits: 8, samples: [0.5] }))!.data[0] - 0.5) < 0.01);
});

for (const [name, { bytes, plays }] of Object.entries(ODD)) {
  test(`a file with ${name} is read as far as it goes, or not at all`, () => {
    const p = decodeWav(bytes);
    assert.equal(p ? p.data.length : null, plays);
    if (p) assert.ok(p.data.every((v) => Number.isFinite(v) && Math.abs(v) <= 1));
  });
}

test('a file cut or changed anywhere never throws', () => {
  for (let n = 0; n <= looped.length; n++) decodeWav(looped.subarray(0, n));
  for (let i = 0; i < 60; i++) for (const v of [0, 1, 0x7f, 0xff]) { const b = looped.slice(); b[i] = v; decodeWav(b); }
});

const event = (time: number, sample: string): SoundEvent => ({
  time, entity: 2, channel: 4, sample, volume: 1, attenuation: 0.8, pitch: 100, origin: [0, 0, 0], stop: false, local: false,
});

/** A demo with a step, a sound of the server's own and another step. */
async function openWith(server: Uint8Array | 'cannot be fetched') {
  const tl = { ...mockTimeline(), sounds: [event(1, 'player/pl_step1.wav'), event(2, 'custom/jingle.wav'), event(3, 'player/pl_step2.wav')] };
  const files = {
    async read(p: string) {
      if (!p.endsWith('.wav')) return null;
      if (!p.endsWith('jingle.wav')) return good;
      if (typeof server === 'string') throw new Error('the connection was lost');
      return server;
    },
    async readText() { return null; },
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const audio = new GameAudio(files, tl as never);
    await audio.preload();
    const has = (n: string) => !!(audio as unknown as { buffers: Map<string, unknown> }).buffers.get(n);
    return { steps: has('player/pl_step1.wav') && has('player/pl_step2.wav'), jingle: has('custom/jingle.wav') };
  } finally {
    console.warn = warn;
  }
}

for (const [name, { bytes, plays }] of Object.entries(ODD)) {
  test(`one sound with ${name}: the others play`, async () => {
    assert.deepEqual(await openWith(bytes), { steps: true, jingle: plays !== null });
  });
}

test('a file that only looks like a sound of the game is not unpacked by the browser', async () => {
  // a few KB of FLAC or MP3 in a WAV can hold an hour of silence
  for (const format of [0x55, 0xf1ac, 0xff, 7, 0xfffe]) {
    const b = good.slice();
    new DataView(b.buffer).setUint16(20, format, true);
    assert.equal(decodeWav(b), null, format.toString(16));
    assert.deepEqual(await openWith(b), { steps: true, jingle: false });
  }
  assert.equal(asked, 0);
});

test('there is an end to the memory that the sounds of one demo take', async () => {
  assert.equal(decodeWav(good, 399), null);
  assert.equal(decodeWav(good, 400)!.data.length, 400);
  const RealBuffer = g.AudioBuffer;
  let made = 0;
  // (the samples themselves are not needed, and would take the memory this is about)
  g.AudioBuffer = class { length: number; sampleRate: number; constructor(o: { length: number; sampleRate: number }) { made += this.length = o.length; this.sampleRate = o.sampleRate; } copyToChannel() {} };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const large = wav({ bits: 8, samples: new Array(1_000_000).fill(0) });
    const tl = { ...mockTimeline(), sounds: Array.from({ length: 200 }, (_, i) => event(i, `custom/${i}.wav`)) };
    const audio = new GameAudio({ async read(p: string) { return p.endsWith('.wav') ? large : null; }, async readText() { return null; } } as never, tl as never);
    await audio.preload();
  } finally { g.AudioBuffer = RealBuffer; console.warn = warn; }
  assert.ok(made > 100e6 && made <= 128 * 1024 * 1024, `${made}`);
});

test('one sound that cannot even be fetched: the others play', async () => {
  assert.deepEqual(await openWith('cannot be fetched'), { steps: true, jingle: false });
});
