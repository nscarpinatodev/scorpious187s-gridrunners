/**
 * Makes the module's built-in sounds. Run with: node tools/gen-sounds.mjs
 *
 * The three bike sounds are each two seconds built from sine waves, written
 * as a WAV file that loops without a seam: every frequency in it completes a
 * whole number of cycles in the two seconds, so the end meets the start
 * exactly. The module plays the loop for as long as a bike is moving and
 * raises its pitch with the bike's speed.
 *
 * The crash is an old games console's kind of crash: noise held for longer
 * and longer stretches so it falls in pitch as it dies away, over a falling
 * square wave, cut down to sixteen levels of loudness.
 *
 * No recording or third-party audio goes into any of them.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 32000;
const SECONDS = 2;
const TAU = Math.PI * 2;
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sounds');

// The bike sound is a recording now (see build-engine-sounds.mjs); only the crash is made here.
const SOUNDS = {};

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((value, index) => data.writeInt16LE(Math.round(value * 32767), index * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** The same crash every time the script runs: a small seeded generator in place of Math.random. */
function crash() {
  let seed = 0x9e3779b9;
  const random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 2147483648) - 1;
  };
  const length = Math.round(RATE * 0.7);
  const samples = [];
  let held = 0;
  let until = 0;
  let phase = 0;
  for (let index = 0; index < length; index++) {
    const t = index / RATE;
    const progress = index / length;
    // Noise, held for 3 samples at the start and 60 by the end: bright crunch falling to a growl.
    if (index >= until) {
      held = random();
      until = index + Math.round(3 + (57 * progress * progress));
    }
    // A square wave dropping from 330 Hz to 45 Hz underneath, for the thump.
    phase += (330 - (285 * Math.min(1, progress * 1.6))) / RATE;
    const square = (phase % 1) < 0.5 ? 1 : -1;
    const fade = Math.exp(-5.5 * t) * Math.min(1, index / 40);
    const mixed = ((0.75 * held) + (0.35 * square * Math.exp(-9 * t))) * fade;
    // Sixteen levels: the stair-steps are the crunch.
    samples.push(Math.round(mixed * 8) / 8);
  }
  return samples;
}

fs.mkdirSync(out, { recursive: true });
{
  const samples = crash();
  const peak = Math.max(...samples.map(Math.abs));
  const file = path.join(out, 'crash.wav');
  fs.writeFileSync(file, wav(samples.map((value) => (value / peak) * 0.8)));
  console.log(`crash.wav  ${(fs.statSync(file).size / 1024).toFixed(0)} KB  ${(samples.length / RATE).toFixed(2)} s`);
}
for (const [name, wave] of Object.entries(SOUNDS)) {
  const samples = Array.from({ length: RATE * SECONDS }, (_, index) => wave(index / RATE));
  const peak = Math.max(...samples.map(Math.abs));
  const file = path.join(out, `${name}.wav`);
  fs.writeFileSync(file, wav(samples.map((value) => (value / peak) * 0.8)));
  // The seam: the step from the last sample back to the first should be no bigger than any other step.
  const seam = Math.abs(samples[0] - samples[samples.length - 1]) / peak;
  const step = Math.max(...samples.slice(1).map((value, index) => Math.abs(value - samples[index]))) / peak;
  console.log(`${name}.wav  ${(fs.statSync(file).size / 1024).toFixed(0)} KB  seam ${seam.toFixed(4)}  largest step ${step.toFixed(4)}`);
}
