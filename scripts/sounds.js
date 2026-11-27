/**
 * The sound of a bike moving.
 *
 * A short loop plays for as long as a bike is travelling and fades out when it
 * stops. Its pitch rises with the number of spaces the bike covers, so a boost
 * sounds faster than first gear. Local only: every client animates the move
 * itself and plays its own sound for it, so nothing crosses the socket.
 *
 * A wreck has a sound of its own: a short, crunchy crash in the manner of an
 * old games console.
 *
 * Which sound is the GM's choice for the table; how loud, each player's own.
 */

import { MODULE_ID, SETTINGS, MOVE_ACTION } from './constants.js';
import { guarded } from './logger.js';

/**
 * The built-in sounds. The first three are synthesised by tools/gen-sounds.mjs;
 * the engines are loops cut by tools/build-engine-sounds.mjs from recordings in
 * Kenney's "Sci-fi Sounds" pack (see assets/sounds/CREDITS.md).
 */
export const BIKE_SOUNDS = Object.freeze({
  'engine-cycle': `modules/${MODULE_ID}/assets/sounds/engine-cycle.wav`,
  hum: `modules/${MODULE_ID}/assets/sounds/hum.wav`,
  whine: `modules/${MODULE_ID}/assets/sounds/whine.wav`,
  pulse: `modules/${MODULE_ID}/assets/sounds/pulse.wav`,
  'engine-whirr': `modules/${MODULE_ID}/assets/sounds/engine-whirr.wav`,
  'engine-whirr-high': `modules/${MODULE_ID}/assets/sounds/engine-whirr-high.wav`,
  'engine-small': `modules/${MODULE_ID}/assets/sounds/engine-small.wav`,
  'engine-low': `modules/${MODULE_ID}/assets/sounds/engine-low.wav`,
});

/** What a wreck sounds like. */
export const CRASH_SOUND = `modules/${MODULE_ID}/assets/sounds/crash.wav`;

/** Cents of pitch a bike gains for each space past the first, and the most it gains. */
const CENTS_PER_SPACE = 170;
const MOST_CENTS = 900;

const FADE_IN_MS = 90;
const FADE_OUT_MS = 240;

/** Sounds playing now. Several bikes move at once, so each is turned down a little for every other. */
const playing = new Set();

const setting = (key) => game.settings.get(MODULE_ID, key);

/** The file the table's bikes sound like, or null for silence. */
export function bikeSoundSource() {
  const choice = setting(SETTINGS.bikeSound);
  if (choice === 'off') return null;
  if (choice === 'custom') return setting(SETTINGS.bikeSoundFile) || null;
  return BIKE_SOUNDS[choice] ?? BIKE_SOUNDS['engine-cycle'];
}

/**
 * Play the sound of one bike covering some spaces.
 * @param {number} spaces    How far it goes: sets the pitch
 * @param {number} seconds   How long the ride lasts
 */
export async function playRide(spaces, seconds) {
  const src = bikeSoundSource();
  const volume = Number(setting(SETTINGS.bikeVolume)) || 0;
  // Before the browser's first click, playback is queued, not dropped: skip it rather than have it all arrive late.
  if (!src || !(volume > 0) || game.audio?.locked) return;

  const sound = new foundry.audio.Sound(src, { context: game.audio.interface });
  await sound.load();
  playing.add(sound);
  await sound.play({ volume: volume / Math.sqrt(playing.size), loop: true, fade: FADE_IN_MS });
  // A file long enough to be streamed has no detune; it keeps its pitch.
  const detune = sound.sourceNode?.detune;
  if (detune) detune.value = Math.min(MOST_CENTS, Math.max(0, spaces - 1) * CENTS_PER_SPACE);
  setTimeout(() => {
    playing.delete(sound);
    sound.stop({ fade: FADE_OUT_MS }).catch(() => {});
  }, Math.max(120, (seconds * 1000) - (FADE_OUT_MS / 2)));
}

let lastCrash = 0;

/**
 * Play the crash of a bike wrecking. Bikes that wreck together are one crash:
 * the same sound twice in the same instant is only louder.
 */
export function playCrash() {
  const volume = Number(setting(SETTINGS.bikeVolume)) || 0;
  if ((setting(SETTINGS.bikeSound) === 'off') || !(volume > 0) || game.audio?.locked) return;
  const now = performance.now();
  if (now - lastCrash < 150) return;
  lastCrash = now;
  guarded('crash sound', () => {
    const sound = new foundry.audio.Sound(CRASH_SOUND, { context: game.audio.interface });
    sound.load().then(() => sound.play({ volume: Math.min(1, volume * 1.4) })).catch(() => {});
  });
}

/** Warm the cache so the first ride of a match is not late. */
export function preloadBikeSound() {
  const sources = [bikeSoundSource(), setting(SETTINGS.bikeSound) === 'off' ? null : CRASH_SOUND];
  for (const src of sources) {
    if (src) guarded('bike sound preload', () => foundry.audio.AudioHelper.preloadSound(src)?.catch?.(() => {}));
  }
}

export function registerBikeSounds() {
  Hooks.on('moveToken', (token, movement, operation) => guarded('bike sound', () => {
    if (token.parent !== canvas.scene) return;
    const waypoints = movement?.passed?.waypoints ?? [];
    if (!waypoints.some((waypoint) => waypoint.action === MOVE_ACTION)) return;
    const { origin, destination } = movement;
    if (!origin || !destination) return;
    const spaces = Math.max(1, Math.round(Math.hypot(destination.x - origin.x, destination.y - origin.y) / canvas.grid.size));
    const speed = Number(operation?.animation?.movementSpeed) || Number(setting(SETTINGS.bikeSpeed)) || 7;
    playRide(spaces, spaces / speed).catch(() => {});
  }));
}
