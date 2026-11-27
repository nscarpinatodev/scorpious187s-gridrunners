/**
 * Scorpious187's Gridrunners — entry point.
 * Foundry VTT v14.
 */

import { MODULE_ID, LIB_ID, SETTINGS, MOVE_ACTION, MESSAGES } from './constants.js';
import { getMatch, getArena, canDrive } from './state.js';
import {
  request, gmSocketHandlers, setSocket, recover,
} from './match.js';
import { arenaView } from './canvas.js';
import { riderConsole, refreshConsole } from './console.js';
import { openSetup, refreshSetup, buildArena, rebuildArena } from './setup.js';
import { gearChoices } from './engine.js';
import { registerBikeSounds, preloadBikeSound, BIKE_SOUNDS } from './sounds.js';
import { announceGameOver, showGameOver, hideGameOver } from './gameover.js';
import { refreshEvade, hideEvade, evadeKey, evadeConfirm } from './evade.js';
import { log, guarded } from './logger.js';

/* -------------------------------------------- */
/*  Settings and keys                           */
/* -------------------------------------------- */

function registerSettings() {
  const register = (key, data) => game.settings.register(MODULE_ID, key, {
    name: `GRIDRUNNERS.Settings.${key}.Name`,
    hint: `GRIDRUNNERS.Settings.${key}.Hint`,
    config: true,
    ...data,
  });
  register(SETTINGS.bikeSpeed, {
    scope: 'world', type: Number, default: 7, range: { min: 3, max: 16, step: 1 },
  });
  register(SETTINGS.swerveDC, {
    scope: 'world', type: Number, default: 0, range: { min: 0, max: 40, step: 1 },
  });
  register(SETTINGS.chatLog, { scope: 'world', type: Boolean, default: true });
  register(SETTINGS.bikeSound, {
    scope: 'world',
    type: String,
    default: 'engine-cycle',
    choices: Object.fromEntries([...Object.keys(BIKE_SOUNDS), 'custom', 'off']
      .map((key) => [key, `GRIDRUNNERS.Settings.bikeSound.${key}`])),
    onChange: () => preloadBikeSound(),
  });
  register(SETTINGS.bikeSoundFile, {
    scope: 'world', type: String, default: '', filePicker: 'audio', onChange: () => preloadBikeSound(),
  });
  register(SETTINGS.bikeVolume, {
    scope: 'client', type: Number, default: 0.35, range: { min: 0, max: 1, step: 0.05 },
  });
  register(SETTINGS.showReach, {
    scope: 'client', type: Boolean, default: true, onChange: () => arenaView.markDirty(),
  });
  register(SETTINGS.autoOpen, { scope: 'client', type: Boolean, default: true });
  register(SETTINGS.gameOverScreen, { scope: 'client', type: Boolean, default: true });
  register(SETTINGS.debug, { scope: 'client', type: Boolean, default: false });
  register(SETTINGS.anyScene, { scope: 'world', type: Boolean, default: false });
  game.settings.register(MODULE_ID, SETTINGS.lastSetup, { scope: 'world', config: false, type: Object, default: {} });
  game.settings.register(MODULE_ID, SETTINGS.lastArena, { scope: 'world', config: false, type: String, default: '' });
}

/**
 * Keys only act while this user has a move to pick; the rest of the time they
 * are left to whatever else is bound to them.
 */
function registerKeys() {
  const bind = (name, key, act, first = null) => game.keybindings.register(MODULE_ID, name, {
    name: `GRIDRUNNERS.Keys.${name}`,
    editable: [{ key }],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: () => guarded(`key ${name}`, () => !!first?.() || (riderConsole().rendered ? act() : false), false),
  });
  const steer = (dir) => () => riderConsole().draft((now, rider) => {
    const turn = (dir - rider.dir + 4) % 4;
    if (turn === 2) return null; // no reversing
    return { steer: turn === 3 ? -1 : turn };
  });
  // A heading key answers an evade first, if this user has one to choose; that needs no console open.
  const heading = (dir) => [steer(dir), () => evadeKey(dir)];
  bind('north', 'ArrowUp', ...heading(0));
  bind('east', 'ArrowRight', ...heading(1));
  bind('south', 'ArrowDown', ...heading(2));
  bind('west', 'ArrowLeft', ...heading(3));
  for (const gear of [1, 2, 3]) {
    bind(`gear${gear}`, `Digit${gear}`, () => riderConsole().draft((now, rider) => (gearChoices(rider).includes(gear) ? { gear } : null)));
  }
  bind('boost', 'KeyB', () => riderConsole().draft((now) => ({ boost: !now.boost })));
  // Spare spaces from the piloting check: one more each press, then back to none.
  bind('surge', 'KeyE', () => riderConsole().draft((now, rider) => ({ surge: now.surge >= (rider.surge || 0) ? 0 : now.surge + 1 })));
  bind('lock', 'Enter', () => riderConsole().lock(), () => evadeConfirm());
}

/* -------------------------------------------- */
/*  Opening things                              */
/* -------------------------------------------- */

function openConsole() {
  riderConsole().render({ force: true });
  return riderConsole();
}

/** The phase each scene's match was last seen in, to catch the moment one ends. */
const phases = new WeakMap();
/** How long the Game Over screen waits for the last wreck to be seen, in milliseconds. */
const GAME_OVER_DELAY = 1900;
let gameOverTimer = null;

/** Redraw whatever shows the match, after the scene's flags changed. */
function matchChanged(scene, hadMatch) {
  arenaView.refresh();
  refreshConsole();
  refreshSetup();
  refreshEvade(scene);
  const match = getMatch(scene);
  const before = phases.get(scene);
  phases.set(scene, match?.state.phase ?? null);
  // The match has just ended: Game Over. A new match, or none, clears the screen.
  if ((match?.state.phase === 'over') && before && (before !== 'over')) {
    // The last bike to wreck is still coming apart: let that be seen before the screen covers it.
    const wrecked = (match.events ?? []).some((event) => event.type === 'wreck');
    clearTimeout(gameOverTimer);
    gameOverTimer = setTimeout(() => {
      const now = canvas.scene === scene ? getMatch(scene) : null;
      if ((now?.id === match.id) && (now.state.phase === 'over')) announceGameOver(now);
    }, wrecked ? GAME_OVER_DELAY : 0);
  } else if (match?.state.phase !== 'over') {
    clearTimeout(gameOverTimer);
    hideGameOver();
  }
  if (!match || hadMatch || !game.settings.get(MODULE_ID, SETTINGS.autoOpen)) return;
  // A match has just started: put the console in front of anyone with a bike in it.
  if (game.user.isGM || match.state.riders.some((rider) => canDrive(scene, rider))) openConsole();
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

Hooks.once('init', () => {
  registerSettings();
  registerKeys();

  // Bikes travel by an action of their own, so nothing mistakes a ride for a walk. Written out in
  // full, not in core's shorthand: every field is one core or another module reads without a default.
  CONFIG.Token.movement.actions[MOVE_ACTION] = {
    label: 'GRIDRUNNERS.Drive',
    icon: 'fa-solid fa-motorcycle',
    img: null,
    order: 98,
    teleport: false, // ride there, do not snap
    measure: false, // the match decides how far a bike goes; no speed of the rider's is spent
    walls: null, // the match has already judged what is in the way
    visualize: false, // no ruler
    canSelect: () => false, // never offered in the token HUD
    deriveTerrainDifficulty: () => 1,
    getCostFunction: () => () => 0,
  };
  registerBikeSounds();

  game.modules.get(MODULE_ID).api = {
    /**
     * Open match setup (GM). Setup works on an arena scene: opened from any other scene it takes the GM to
     * the arena last used, building one first if the world has none. Resolves to the window.
     */
    openSetup,
    /** Open the rider console. */
    openConsole,
    /** Create an arena scene: `{name, size, layout, palette}`. Resolves to the scene. */
    buildArena: (options) => (game.user.isGM ? buildArena(options) : null),
    /** Give an arena the module built a new `{size, layout, palette}` in place (GM, no match running). */
    rebuildArena: (options, scene = canvas.scene) => (game.user.isGM ? rebuildArena(scene, options) : null),
    /** The match on a scene (the one being viewed if none is given), as plain data. */
    getMatch: (scene = canvas.scene) => foundry.utils.deepClone(getMatch(scene)),
    /** The arena a scene is: `{cols, rows, blocked, palette, generated}`. */
    getArena: (scene = canvas.scene) => getArena(scene),
    /** Start a match on a scene with a full setup (GM). See match.js `startMatch`. */
    startMatch: (config, scene = canvas.scene) => (game.user.isGM ? request('start', { sceneId: scene.id, config }) : null),
    /** Run the round now, without waiting for riders who have not locked in (GM). */
    runRound: (scene = canvas.scene) => (game.user.isGM ? request('run', { sceneId: scene.id }) : null),
    /** End the match on a scene and give the tokens their own art back (GM). */
    endMatch: (scene = canvas.scene) => (game.user.isGM ? request('end', { sceneId: scene.id }) : null),
    /** Put the Game Over screen up again for a finished match, on this client. */
    showGameOver: (scene = canvas.scene) => showGameOver(getMatch(scene)),
    /** Lock in an order for a rider this user may drive: `{steer, gear, boost, surge}`. */
    submitOrder: (riderId, order, scene = canvas.scene) => request(MESSAGES.order, { sceneId: scene.id, riderId, order }),
  };
  log.info('Initialized');
});

Hooks.once('ready', () => {
  const makeRouter = game.modules.get(LIB_ID)?.api?.utils?.makeSocketRouter;
  if (makeRouter) setSocket(makeRouter(MODULE_ID, { gm: gmSocketHandlers }));
  else log.warn(`${LIB_ID} is not active: players cannot send their moves to the GM`);
  if (canvas.ready) recover(canvas.scene).catch((err) => log.error('could not pick the match back up', err));
  preloadBikeSound();
  log.info('Ready');
});

Hooks.on('canvasReady', () => {
  guarded('canvas attach', () => arenaView.attach());
  refreshConsole();
  refreshSetup();
  refreshEvade(canvas.scene);
  // Arriving at a scene with a match under way: a rider with a move to make gets the console.
  guarded('console open', () => {
    const match = getMatch(canvas.scene);
    if (!match || (match.state.phase === 'over') || !game.settings.get(MODULE_ID, SETTINGS.autoOpen)) return;
    if (match.state.riders.some((rider) => rider.alive && canDrive(canvas.scene, rider))) openConsole();
  });
  if (game.ready) recover(canvas.scene).catch((err) => log.error('could not pick the match back up', err));
});

Hooks.on('canvasTearDown', () => guarded('canvas detach', () => arenaView.detach()));

/** Scenes this client has seen a match on, to tell a match starting from one carrying on. */
const seen = new WeakSet();
Hooks.on('updateScene', (scene, changed) => {
  if (!foundry.utils.hasProperty(changed, `flags.${MODULE_ID}`)) return;
  const hadMatch = seen.has(scene);
  if (getMatch(scene)) seen.add(scene);
  else seen.delete(scene);
  if (scene === canvas.scene) guarded('match refresh', () => matchChanged(scene, hadMatch));
});
Hooks.on('canvasReady', () => {
  const match = getMatch(canvas.scene);
  if (match) seen.add(canvas.scene);
  phases.set(canvas.scene, match?.state.phase ?? null);
});
Hooks.on('canvasTearDown', () => {
  clearTimeout(gameOverTimer);
  hideGameOver();
  hideEvade();
});

for (const hook of ['createToken', 'deleteToken']) Hooks.on(hook, () => refreshSetup());
Hooks.on('updateToken', (token, changed) => {
  if (('name' in changed) || ('texture' in changed) || ('width' in changed) || ('height' in changed)) refreshSetup();
});

// While a match is on, a rider's token goes where the match sends it and nowhere else.
let warned = 0;
Hooks.on('preMoveToken', (token, movement, options) => {
  if (options?.[MODULE_ID]?.run) return true;
  const match = getMatch(token.parent);
  if (!match || (match.state.phase === 'over')) return true;
  if (!match.state.riders.some((rider) => rider.id === token.id)) return true;
  if (Date.now() - warned > 4000) {
    warned = Date.now();
    ui.notifications.warn('GRIDRUNNERS.Notify.NoDragging', { localize: true });
  }
  return false;
});

Hooks.on('getSceneControlButtons', (controls) => {
  const tools = controls.tokens?.tools;
  if (!tools) return;
  tools.gridrunners = {
    name: 'gridrunners',
    title: 'GRIDRUNNERS.Controls.Open',
    icon: 'fa-solid fa-motorcycle',
    order: Object.keys(tools).length,
    button: true,
    visible: true,
    onChange: () => {
      if (game.user.isGM && !getMatch(canvas.scene)) openSetup().catch((err) => log.error('could not open setup', err));
      else openConsole();
    },
  };
});
