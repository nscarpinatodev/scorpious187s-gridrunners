import { MODULE_ID, LIB_ID, SETTINGS } from './constants.js';

const lib = () => game.modules.get(LIB_ID)?.api ?? null;

function debugEnabled() {
  try {
    return game.settings.get(MODULE_ID, SETTINGS.debug);
  } catch {
    return false;
  }
}

export const log = {
  info: (...a) => console.log(`${MODULE_ID} |`, ...a),
  warn: (...a) => console.warn(`${MODULE_ID} |`, ...a),
  error: (...a) => console.error(`${MODULE_ID} |`, ...a),
  debug: (...a) => { if (debugEnabled()) console.log(`${MODULE_ID} | [debug]`, ...a); },
};

/**
 * Is this the one GM client that runs matches? The library elects it the same
 * way on every client; without the library, do the same sum here.
 */
export function isPrimaryGM() {
  const viaLib = lib()?.utils?.isPrimaryGM;
  if (viaLib) return viaLib();
  if (!game.user.isGM) return false;
  const first = game.users.filter((user) => user.isGM && user.active).sort((a, b) => a.id.localeCompare(b.id))[0];
  return first?.id === game.user.id;
}

/** Run `fn`; if it throws, log once per label and carry on. Drawing must never break the canvas. */
const reported = new Set();
export function guarded(label, fn, fallback) {
  try {
    return fn();
  } catch (err) {
    if (!reported.has(label)) {
      reported.add(label);
      log.error(`${label} failed; continuing without it`, err);
    }
    return fallback;
  }
}
