import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { encodeWav } from './audio.ts';

test('WAV header and PCM preserve rate, mix channels and clip samples', async () => {
  const audio = {
    length: 4,
    sampleRate: 48000,
    numberOfChannels: 2,
    getChannelData: (channel: number) => channel === 0
      ? new Float32Array([-2, 0.5, 0, 2])
      : new Float32Array([-2, -0.5, 1, 2]),
  } as AudioBuffer;
  const blob = encodeWav(audio);
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  const header = new TextDecoder().decode(bytes.slice(0, 44));
  assert.equal(blob.type, 'audio/wav');
  assert.equal(blob.size, 52);
  assert.equal(header.slice(0, 4), 'RIFF');
  assert.equal(header.slice(8, 16), 'WAVEfmt ');
  assert.equal(header.slice(36, 40), 'data');
  assert.equal(view.getUint32(4, true), 44);
  assert.equal(view.getUint32(16, true), 16);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 48000);
  assert.equal(view.getUint32(28, true), 96000);
  assert.equal(view.getUint16(32, true), 2);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 8);
  assert.deepEqual([44, 46, 48, 50].map(offset => view.getInt16(offset, true)), [-32768, 0, 16384, 32767]);
});

test('WAV accepts the backend size limit and rejects a single sample above it', () => {
  const limitSamples = (5 * 1024 * 1024 - 44) / 2;
  const audio = {
    length: limitSamples,
    sampleRate: 48000,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(limitSamples),
  } as AudioBuffer;
  assert.equal(encodeWav(audio).size, 5 * 1024 * 1024);
  assert.throws(() => encodeWav({ ...audio, length: limitSamples + 1 } as AudioBuffer), /exceeds 5 MiB/);
  assert.throws(() => encodeWav({ ...audio, length: 0 } as AudioBuffer), /empty/);
});
