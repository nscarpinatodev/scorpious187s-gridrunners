import { MODULE_ID, SETTINGS } from './constants.js';
import { makeLogger, isPrimaryGM } from './lib.js';

// The family's shared logger (scorpious187s-lib). Debug lines follow this
// module's debug setting and stay silent before it is registered.
const base = makeLogger(MODULE_ID, undefined, { debugSetting: SETTINGS.debug });

export const log = {
  info: base.log,
  warn: base.warn,
  error: base.error,
  debug: (...a) => base.debug('[debug]', ...a),
};

/**
 * Is this the one GM client that runs matches? The library elects it the same
 * way on every client.
 */
export { isPrimaryGM };

/** Run `fn`; if it throws, log once per label and carry on. Drawing must never break the canvas. */
export const guarded = base.guarded;
