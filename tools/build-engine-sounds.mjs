/**
 * Cuts seamless bike-sound loops out of engine recordings from Kenney's
 * "Sci-fi Sounds" pack (CC0, https://kenney.nl/assets/sci-fi-sounds).
 *
 *   node tools/build-engine-sounds.mjs <the pack's Audio folder> [audition folder]
 *
 * Needs ffmpeg on the PATH. The pack is not kept in this repository.
 *
 * Each loop is 2.5 seconds from the middle of a recording. Its last 0.35 s is
 * cross-faded with the 0.35 s that came just before the loop began, so where
 * the loop ends it has become the sound that leads into its own first sample:
 * no click at the join. Each is then levelled to the same peak.
 *
 * The loops named in SHIPPED are written to assets/sounds as WAV, which is
 * what the module plays. Given an audition folder, a loop of every engine clip
 * in the pack is written there as OGG as well, for choosing between by ear.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 32000;
const START = 0.8;
const LENGTH = 2.5;
const FADE = 0.35;
const PEAK = 0.7;

/** Loops the module ships, by the name it knows them as. */
export const SHIPPED = {
  'engine-cycle': 'spaceEngine_002.ogg',
  'engine-whirr': 'engineCircular_002.ogg',
  'engine-whirr-high': 'engineCircular_004.ogg',
  'engine-small': 'spaceEngineSmall_002.ogg',
  'engine-low': 'spaceEngineLow_004.ogg',
};

const [packDir, auditionDir] = process.argv.slice(2);
if (!packDir) {
  console.error('usage: node tools/build-engine-sounds.mjs <pack Audio folder> [audition folder]');
  process.exit(1);
}
const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sounds');

function decode(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  const samples = new Float64Array(raw.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = raw.readInt16LE(i * 2) / 32768;
  return samples;
}

function loopOf(samples) {
  const start = Math.round(START * RATE);
  const length = Math.round(LENGTH * RATE);
  const fade = Math.round(FADE * RATE);
  if (samples.length < start + length) throw new Error('recording too short to loop');
  const out = Array.from(samples.subarray(start, start + length));
  for (let i = 0; i < fade; i++) {
    const mix = (i + 1) / fade;
    // Equal power, so the loudness does not dip in the middle of the join.
    out[length - fade + i] = (out[length - fade + i] * Math.cos(mix * Math.PI / 2))
      + (samples[start - fade + i] * Math.sin(mix * Math.PI / 2));
  }
  const peak = Math.max(...out.map(Math.abs)) || 1;
  return out.map((value) => (value / peak) * PEAK);
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((value, index) => data.writeInt16LE(Math.round(value * 32767), index * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

fs.mkdirSync(assets, { recursive: true });
for (const [name, source] of Object.entries(SHIPPED)) {
  const loop = loopOf(decode(path.join(packDir, source)));
  fs.writeFileSync(path.join(assets, `${name}.wav`), wav(loop));
  const seam = Math.abs(loop[0] - loop[loop.length - 1]);
  console.log(`${name}.wav  from ${source}  step across the join ${seam.toFixed(4)}`);
}

if (auditionDir) {
  fs.mkdirSync(auditionDir, { recursive: true });
  const clips = fs.readdirSync(packDir).filter((file) => /^(engineCircular|spaceEngine|thrusterFire)/.test(file)).sort();
  for (const clip of clips) {
    const temp = path.join(auditionDir, 'loop.wav');
    fs.writeFileSync(temp, wav(loopOf(decode(path.join(packDir, clip)))));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', temp, '-c:a', 'libvorbis', '-q:a', '5', path.join(auditionDir, clip)]);
    fs.unlinkSync(temp);
  }
  console.log(`${clips.length} audition loops written to ${auditionDir}`);
}
