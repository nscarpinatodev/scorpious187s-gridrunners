/**
 * Running a match. All of it happens on one client: the primary GM's.
 *
 * That client holds the only copy of the orders riders have locked in, so no
 * player can read another's move out of the scene's data. It resolves the
 * round, moves the tokens and writes the result to the scene, where every
 * other client reads it.
 *
 * Players and other GMs ask for things over the module socket (`request`).
 */

import { MODULE_ID, SETTINGS, MOVE_ACTION, BIKE_ART, PILOTS, MESSAGES } from './constants.js';
import {
  createMatch, resolveRound, endRound, autopilot, pickEvade, normalizeOrder, edgeKey, DIRS,
} from './engine.js';
import { startGrid } from './arena.js';
import {
  getMatch, setMatch, clearMatch, getArena, gridSupported, cellCenter, cellCorner, cellOfToken, rotationOf,
  headingOf, canDrive, sideName,
} from './state.js';
import {
  pilotTier, pilotingCheck, pilotingDC, heroPoints, spendHeroPoint,
  CHARGES_BY_TIER, CHARGES_BY_DIFFICULTY, EQUAL_CHARGES, SURGE_BY_DEGREE,
} from './systems.js';
import { log, isPrimaryGM } from './logger.js';

/** Orders locked in for the round being planned, by rider id. Never leaves this client. */
const orders = new Map();
let timer = null;
let busy = false;
let socket = null;
/** The round being run, while one is. */
let running = null;
/** Goes up whenever a match is ended or replaced, so a round that was running for the old one knows to stop. */
let epoch = 0;
/** Riders whose evade is waiting on its rider: rider id to `{accepts, done}`, the answers it will take and what takes one. */
const choosing = new Map();
/** Seconds a rider has for each step of an evade, in a match with a round timer. */
const EVADE_SECONDS = 20;
/** How long everything holds while an autopilot's evade is shown, in milliseconds. */
const EVADE_BEAT = 450;
/** How long a rolled check stays on screen before what it leads to, in milliseconds: a pass, and a fail. */
const ROLL_BEAT = { pass: 1000, fail: 1600 };
const EVADE_CHOICES = ['stop', 'left', 'right'];
/** What a round that has been stopped answers with, whatever was being asked. */
const HALT = 'halt';
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export function setSocket(router) {
  socket = router;
}

const t = (key, data) => (data ? game.i18n.format(`GRIDRUNNERS.${key}`, data) : game.i18n.localize(`GRIDRUNNERS.${key}`));
const moveOptions = () => ({ [MODULE_ID]: { run: true } });

/** The order the GM's client holds for a rider, for the GM's own console. */
export function heldOrder(riderId) {
  return game.user.isGM ? (orders.get(riderId) ?? null) : null;
}

/* -------------------------------------------- */
/*  Asking the primary GM                       */
/* -------------------------------------------- */

const HANDLERS = {
  [MESSAGES.order]: ({ sceneId, riderId, order }, senderId) => submitOrder(game.scenes.get(sceneId), riderId, order, senderId),
  [MESSAGES.unlock]: ({ sceneId, riderId }, senderId) => unlockOrder(game.scenes.get(sceneId), riderId, senderId),
  start: ({ sceneId, config }, senderId) => gmOnly(senderId) && startMatch(game.scenes.get(sceneId), config),
  run: ({ sceneId }, senderId) => gmOnly(senderId) && runRound(game.scenes.get(sceneId)),
  end: ({ sceneId }, senderId) => gmOnly(senderId) && endMatch(game.scenes.get(sceneId)),
  sealed: ({ sceneId, on }, senderId) => gmOnly(senderId) && setSealedRule(game.scenes.get(sceneId), on),
  [MESSAGES.evade]: ({ sceneId, riderId, choice }, senderId) => chooseEvade(game.scenes.get(sceneId), riderId, choice, senderId),
};

const gmOnly = (userId) => !!game.users.get(userId)?.isGM;

/** Socket handlers for the lib's router: these run on the primary GM only. */
export const gmSocketHandlers = Object.fromEntries(Object.entries(HANDLERS).map(([type, handler]) => [
  type,
  (payload, senderId) => Promise.resolve(handler(payload, senderId)).catch((err) => log.error(`${type} failed`, err)),
]));

/**
 * Ask for something to be done to a match: here if this is the primary GM's
 * client, over the socket otherwise.
 */
export async function request(type, payload) {
  if (isPrimaryGM()) return HANDLERS[type](payload, game.user.id);
  if (!game.users.some((user) => user.isGM && user.active)) {
    ui.notifications.warn(t('Notify.NoGM'));
    return undefined;
  }
  socket?.emit(type, payload);
  return undefined;
}

/* -------------------------------------------- */
/*  Starting and ending                         */
/* -------------------------------------------- */

/** Crossings between neighbouring spaces that a wall on the scene blocks. */
function wallEdges(scene, arena) {
  if (!scene.walls.size || (canvas.scene !== scene)) return [];
  const backend = CONFIG.Canvas.polygonBackends.move;
  const edges = [];
  for (let y = 0; y < arena.rows; y++) {
    for (let x = 0; x < arena.cols; x++) {
      for (const dir of [1, 2]) {
        const nx = x + DIRS[dir][0];
        const ny = y + DIRS[dir][1];
        if ((nx >= arena.cols) || (ny >= arena.rows)) continue;
        const hit = backend.testCollision(cellCenter(scene, x, y), cellCenter(scene, nx, ny), { type: 'move', mode: 'any' });
        if (hit) edges.push(edgeKey(arena.cols, x, y, dir));
      }
    }
  }
  return edges;
}

/** Put tokens down on arena spaces without walking them there. */
async function placeTokens(scene, places) {
  const instructions = {};
  for (const [id, { x, y }] of places) {
    const token = scene.tokens.get(id);
    const corner = cellCorner(scene, x, y);
    if (!token || ((token._source.x === corner.x) && (token._source.y === corner.y))) continue;
    instructions[id] = {
      waypoints: [{ ...corner, action: 'displace', snapped: true }],
      method: 'api',
      autoRotate: false,
      showRuler: false,
      constrainOptions: { ignoreWalls: true, ignoreCost: true },
    };
  }
  if (Object.keys(instructions).length) await scene.moveTokens(instructions, { animate: false, ...moveOptions() });
}

/**
 * Start a match on a scene.
 * @param {Scene} scene
 * @param {object} config
 * @param {'teams'|'ffa'} config.mode
 * @param {object} config.rules                  Engine rules: trail, wreck, timer, swerve, surge, sealed
 * @param {boolean} config.stats                 Do character sheets set the bikes?
 * @param {boolean} config.place                 Line the riders up, or start them where they stand?
 * @param {boolean} config.bikes                 Give every rider the module's bike art for the match?
 * @param {Record<string, {name: string, color: string}>} config.teams
 * @param {object[]} config.riders               `{tokenId, team, pilot, difficulty, color, charges, maxGear}`
 */
/** Stop a round that is being run, because its match is going away. */
async function halt() {
  epoch += 1;
  for (const waiting of [...choosing.values()]) waiting.done(HALT);
  if (running) await running.catch(() => {});
}

export async function startMatch(scene, config) {
  if (!scene || !isPrimaryGM()) return;
  if (!gridSupported(scene)) throw new Error(t('Notify.SquareOnly'));
  // A match moves tokens and changes their art. Not on a scene that was not built for it, unless the GM has said so.
  if (!getArena(scene).generated && !game.settings.get(MODULE_ID, SETTINGS.anyScene)) throw new Error(t('Notify.ArenaOnly'));
  await halt();
  const old = getMatch(scene);
  if (old) await restoreTokens(scene, old);

  const arena = getArena(scene);
  const entries = config.riders.map((entry) => ({ ...entry, token: scene.tokens.get(entry.tokenId) }))
    .filter((entry) => entry.token);
  if (entries.length < 2) throw new Error(t('Notify.TwoRiders'));
  const teams = config.mode === 'teams';
  const teamOf = (entry) => (teams ? entry.team : entry.tokenId);
  if (new Set(entries.map(teamOf)).size < 2) throw new Error(t('Notify.TwoTeams'));

  // Where everyone starts.
  let places;
  if (config.place) {
    const groups = new Map();
    for (const entry of entries) {
      if (!groups.has(teamOf(entry))) groups.set(teamOf(entry), []);
      groups.get(teamOf(entry)).push(entry.tokenId);
    }
    places = startGrid(arena.cols, arena.rows, [...groups.values()], arena.blocked);
  } else {
    places = new Map();
    const taken = new Set(arena.blocked);
    for (const entry of entries) {
      const { x, y } = cellOfToken(scene, entry.token);
      const cell = (y * arena.cols) + x;
      if ((x < 0) || (y < 0) || (x >= arena.cols) || (y >= arena.rows) || taken.has(cell)) {
        throw new Error(t('Notify.BadStart', { name: entry.token.name }));
      }
      taken.add(cell);
      places.set(entry.tokenId, { x, y, dir: headingOf(entry.token._source.rotation) });
    }
  }

  const riders = entries.map((entry) => {
    const auto = entry.pilot === PILOTS.auto;
    let charges = Number.isFinite(entry.charges) ? entry.charges : null;
    if (charges === null) {
      if (!config.stats) charges = EQUAL_CHARGES;
      else if (auto) charges = CHARGES_BY_DIFFICULTY[entry.difficulty] ?? EQUAL_CHARGES;
      else charges = CHARGES_BY_TIER[pilotTier(entry.token.actor)];
    }
    return {
      id: entry.tokenId,
      name: entry.token.name,
      team: teamOf(entry),
      color: entry.color,
      ...places.get(entry.tokenId),
      maxGear: Number.isFinite(entry.maxGear) ? entry.maxGear : 3,
      energy: Math.max(0, charges),
      pilot: entry.pilot,
      difficulty: entry.difficulty ?? 'normal',
    };
  });

  const state = createMatch({
    cols: arena.cols,
    rows: arena.rows,
    blocked: arena.blocked,
    walls: wallEdges(scene, arena),
    riders,
    rules: config.rules,
  });

  // What the tokens looked like, to put back afterwards.
  const saved = {};
  for (const { token } of entries) {
    const source = token._source;
    saved[token.id] = {
      x: source.x,
      y: source.y,
      src: source.texture.src,
      tint: source.texture.tint,
      scaleX: source.texture.scaleX,
      scaleY: source.texture.scaleY,
      rotation: source.rotation,
      alpha: source.alpha,
      ring: source.ring?.enabled ?? false,
      lockRotation: source.lockRotation,
    };
  }

  await placeTokens(scene, places);
  await scene.updateEmbeddedDocuments('Token', riders.map((rider) => ({
    _id: rider.id,
    alpha: 1,
    ...(config.bikes ? {
      rotation: rotationOf(rider.dir),
      lockRotation: false,
      texture: { src: BIKE_ART, tint: rider.color, scaleX: 1, scaleY: 1 },
      ring: { enabled: false },
    } : {}),
  })), { animate: false });

  const match = {
    id: foundry.utils.randomID(),
    state,
    mode: config.mode,
    teams: teams ? config.teams : {},
    locked: [],
    deadline: null,
    events: [],
    checks: {},
    seq: 0,
    bikes: !!config.bikes,
    placed: !!config.place,
    saved,
  };
  if (getArena(scene).generated) await game.settings.set(MODULE_ID, SETTINGS.lastArena, scene.id);
  log.debug('match started', match);
  await beginPlan(scene, match);
}

/**
 * Give the riders' tokens back the look they had before the match and, if the
 * match lined them up, the places they stood in.
 */
async function restoreTokens(scene, match) {
  if (match.placed) {
    const instructions = {};
    for (const [id, was] of Object.entries(match.saved ?? {})) {
      const token = scene.tokens.get(id);
      if (!token || !Number.isFinite(was.x) || ((token._source.x === was.x) && (token._source.y === was.y))) continue;
      instructions[id] = {
        waypoints: [{ x: was.x, y: was.y, action: 'displace' }],
        method: 'api',
        autoRotate: false,
        showRuler: false,
        constrainOptions: { ignoreWalls: true, ignoreCost: true },
      };
    }
    if (Object.keys(instructions).length) await scene.moveTokens(instructions, { animate: false, ...moveOptions() });
  }
  const updates = [];
  for (const [id, was] of Object.entries(match.saved ?? {})) {
    if (!scene.tokens.has(id)) continue;
    updates.push({
      _id: id,
      alpha: was.alpha ?? 1,
      ...(match.bikes ? {
        rotation: was.rotation ?? 0,
        lockRotation: !!was.lockRotation,
        texture: { src: was.src, tint: was.tint ?? '#ffffff', scaleX: was.scaleX ?? 1, scaleY: was.scaleY ?? 1 },
        ring: { enabled: !!was.ring },
      } : {}),
    });
  }
  if (updates.length) await scene.updateEmbeddedDocuments('Token', updates, { animate: false });
}

/** End the match on a scene and put the tokens back as they were. */
export async function endMatch(scene) {
  if (!scene || !isPrimaryGM()) return;
  await halt();
  const match = getMatch(scene);
  if (!match) return;
  clearTimeout(timer);
  orders.clear();
  await restoreTokens(scene, match);
  await clearMatch(scene);
}

/**
 * Switch the Walled Off check on or off for the match being played.
 *
 * Switched off on a match the check has already ended, with more than one side
 * still running, it takes the ruling back and the match plays on from where
 * it stopped.
 */
export async function setSealedRule(scene, on) {
  if (!scene || !isPrimaryGM() || busy) return;
  const match = getMatch(scene);
  if (!match) return;
  const { state } = match;
  state.rules.sealed = !!on;
  const sides = new Set(state.riders.filter((rider) => rider.alive).map((rider) => rider.team));
  if (!on && (state.phase === 'over') && state.sealed && (sides.size > 1)) {
    delete state.sealed;
    state.winner = null;
    state.round += 1;
    await ChatMessage.create({
      content: `<div class="gridrunners-chat"><p>${t('Chat.PlayOn')}</p></div>`,
      speaker: { alias: t('Title') },
    });
    await beginPlan(scene, match);
    return;
  }
  await setMatch(scene, match);
}

/* -------------------------------------------- */
/*  A round                                     */
/* -------------------------------------------- */

async function beginPlan(scene, match) {
  clearTimeout(timer);
  orders.clear();
  const { state } = match;
  state.phase = 'plan';
  match.locked = [];
  match.evade = null;

  // Every rider's piloting check for the round: a success is spare spaces to use or not.
  match.checks = {};
  for (const rider of state.riders) {
    rider.surge = 0;
    if (!rider.alive || !state.rules.surge) continue;
    const result = await pilotingCheck(scene.tokens.get(rider.id)?.actor ?? null, {
      kind: 'speed',
      difficulty: rider.pilot === PILOTS.auto ? rider.difficulty : null,
    });
    rider.surge = SURGE_BY_DEGREE[result.degree] ?? 0;
    match.checks[rider.id] = { total: result.total, dc: result.dc, degree: result.degree, label: result.label };
  }

  for (const rider of state.riders) {
    if (!rider.alive || (rider.pilot !== PILOTS.auto)) continue;
    orders.set(rider.id, autopilot(state, rider));
    match.locked.push(rider.id);
  }
  const seconds = Number(state.rules.timer) || 0;
  match.deadline = seconds > 0 ? game.time.serverTime + (seconds * 1000) : null;
  await setMatch(scene, match);
  if (match.deadline) timer = setTimeout(() => runRound(scene).catch((err) => log.error('round failed', err)), seconds * 1000);
  // Nobody may be left to wait for (every rider on autopilot). Look once whatever called this has finished:
  // a round that is still closing would refuse to start the next.
  setTimeout(() => runIfReady(scene).catch((err) => log.error('round failed', err)), 0);
}

function everyoneLocked(match) {
  return match.state.riders.every((rider) => !rider.alive || match.locked.includes(rider.id));
}

async function runIfReady(scene) {
  if (busy) return;
  const match = getMatch(scene);
  if (!match || (match.state.phase !== 'plan') || !everyoneLocked(match)) return;
  // A beat between rounds when nobody has to think, so an all-autopilot match can be watched.
  const allAuto = match.state.riders.every((rider) => !rider.alive || (rider.pilot === PILOTS.auto));
  if (allAuto) await new Promise((resolve) => { setTimeout(resolve, 600); });
  await runRound(scene);
}

/** Lock in an order for a rider. `userId` is who is asking. */
export async function submitOrder(scene, riderId, order, userId) {
  if (!scene || !isPrimaryGM() || busy) return;
  const match = getMatch(scene);
  const rider = match?.state.riders.find((candidate) => candidate.id === riderId);
  const user = game.users.get(userId);
  if (!rider?.alive || (match.state.phase !== 'plan') || !user || !canDrive(scene, rider, user)) return;
  orders.set(riderId, normalizeOrder(rider, order));
  if (!match.locked.includes(riderId)) {
    match.locked.push(riderId);
    await setMatch(scene, match);
  }
  await runIfReady(scene);
}

/** Take a locked order back, so the rider can choose again. */
export async function unlockOrder(scene, riderId, userId) {
  if (!scene || !isPrimaryGM() || busy) return;
  const match = getMatch(scene);
  const rider = match?.state.riders.find((candidate) => candidate.id === riderId);
  const user = game.users.get(userId);
  if (!rider || (match.state.phase !== 'plan') || !user || !canDrive(scene, rider, user)) return;
  if (!match.locked.includes(riderId)) return;
  orders.delete(riderId);
  match.locked = match.locked.filter((id) => id !== riderId);
  await setMatch(scene, match);
}

/**
 * Ride every bike to where the round has got it so far, all at once and all at
 * one speed. Every ride is a straight line: a bike only turns at the start of
 * a round or when it evades, and the bikes are brought up to date before an
 * evade is chosen.
 */
async function moveBikes(scene, match) {
  const { size } = scene.dimensions;
  const instructions = {};
  const turns = [];
  let longest = 0;
  for (const rider of match.state.riders) {
    const token = scene.tokens.get(rider.id);
    if (!token) continue;
    // Turn first, then go: the turn is made on the spot before the bike moves off. A bike already gone has no turn to make.
    const rotation = rotationOf(rider.dir);
    if (match.bikes && (token._source.alpha !== 0) && (token._source.rotation !== rotation)) turns.push({ _id: rider.id, rotation });
    const corner = cellCorner(scene, rider.x, rider.y);
    const spaces = (Math.abs(corner.x - token._source.x) + Math.abs(corner.y - token._source.y)) / size;
    if (spaces < 0.01) continue;
    longest = Math.max(longest, spaces);
    instructions[rider.id] = {
      waypoints: [{ ...corner, action: MOVE_ACTION, snapped: true }],
      method: 'api',
      autoRotate: false,
      showRuler: false,
      constrainOptions: { ignoreWalls: true, ignoreCost: true },
    };
  }
  if (turns.length) await scene.updateEmbeddedDocuments('Token', turns, { animate: false });
  if (!Object.keys(instructions).length) return;

  const speed = Number(game.settings.get(MODULE_ID, SETTINGS.bikeSpeed)) || 7;
  await scene.moveTokens(instructions, { animation: { movementSpeed: speed }, ...moveOptions() });
  // The update is in; give the longest ride time to be seen before anything more is written.
  const waits = Object.keys(instructions).map((id) => scene.tokens.get(id)?.object?.movementAnimationPromise);
  await Promise.race([
    Promise.all(waits),
    new Promise((resolve) => { setTimeout(resolve, ((longest / speed) * 1000) + 1500); }),
  ]);
}

/**
 * Write what has happened in the round so far to the scene, where every client
 * reads it: the bikes' trails, and the wrecks and evades to show. A wrecked
 * bike's token is taken off the board; its disc marks the spot.
 */
async function publish(scene, match, round, events, rolls) {
  match.events = events.map((event) => {
    const rolled = rolls.get(`${event.id}:${event.tick}`);
    return {
      ...event,
      round,
      ...(rolled ? { roll: { total: rolled.total, dc: rolled.dc, label: rolled.label, degree: rolled.degree, hero: !!rolled.hero } } : {}),
    };
  });
  match.seq = (match.seq ?? 0) + 1;
  await setMatch(scene, match);
  const gone = events.filter((event) => event.type === 'wreck').map((event) => event.id)
    .filter((id) => scene.tokens.has(id) && (scene.tokens.get(id)._source.alpha !== 0));
  if (gone.length) await scene.updateEmbeddedDocuments('Token', gone.map((id) => ({ _id: id, alpha: 0 })), { animate: false });
}

/**
 * What clients are shown of an evade: who, why, how hard, where each turn
 * would go, and how far through it the rider is.
 *
 *   stage   'warn'    the rider has been cut off and has yet to roll
 *           'rolled'  the check is on the table; `roll` is it
 *           'choose'  the check was made: stop, left or right
 *   hero    Hero Points the rider could spend to roll a failed check again; 0 once nothing more can be done
 *   base, spaces   what the DC is made of: the base, and one for each space the rider still had to cover
 */
function evadeNote(match, rider, cause, ctx, check) {
  return {
    id: rider.id,
    tick: ctx.tick,
    cause: cause.kind,
    other: cause.kind === 'trail' ? (match.state.riders[cause.rider]?.id ?? null) : (cause.others?.[0] ?? null),
    dir: rider.dir,
    ways: ctx.ways ?? null,
    stage: 'warn',
    dc: check.dc,
    base: check.base ?? null,
    spaces: check.spaces ?? null,
    label: check.label,
    roll: null,
    rolls: 0,
    hero: 0,
    deadline: null,
  };
}

const rollNote = (result) => ({ total: result.total, dc: result.dc, label: result.label, degree: result.degree });

/**
 * Wait for whoever drives a rider to answer. With a round timer on, a rider
 * who does not answer in time gets `fallback`. Resolves to the answer, or to
 * HALT if the match went away meanwhile.
 */
function answerFrom(match, rider, accepts, fallback) {
  const seconds = (Number(match.state.rules.timer) || 0) > 0 ? EVADE_SECONDS : 0;
  if (match.evade) match.evade.deadline = seconds ? game.time.serverTime + (seconds * 1000) : null;
  return new Promise((resolve) => {
    let clock = null;
    const done = (value) => {
      clearTimeout(clock);
      choosing.delete(rider.id);
      resolve(value);
    };
    choosing.set(rider.id, { accepts, done });
    if (seconds) clock = setTimeout(() => done(fallback), seconds * 1000);
  });
}

/**
 * A rider has been cut off. Take whoever drives it through the check:
 *
 *   1. Collision imminent. Nothing is rolled until the rider asks for the roll.
 *   2. The check is rolled and shown. A failed check can be rolled again, once,
 *      for a Hero Point if the rider has one and chooses to spend it.
 *
 * Every step is written to the scene so every client shows it. The result is
 * left on screen: what follows it (a way out to choose, a right of way, or a
 * wreck) is the engine's to say.
 * @returns {Promise<false|{passed: boolean, total: number, keepGear: boolean}>}
 */
async function askCheck(scene, match, round, rider, cause, ctx, options, rolls, gone) {
  const actor = scene.tokens.get(rider.id)?.actor ?? null;
  const note = evadeNote(match, rider, cause, ctx, pilotingDC(actor, options));
  const key = `${rider.id}:${ctx.tick}`;
  match.evade = note;

  // 1. The warning, and the roll when it is asked for.
  let waiting = answerFrom(match, rider, ['roll'], 'roll');
  await publish(scene, match, round, ctx.events, rolls);
  if ((await waiting) === HALT) return false;
  let result = await pilotingCheck(actor, options);
  rolls.set(key, result);
  note.roll = rollNote(result);
  note.rolls = 1;
  note.stage = 'rolled';

  // 2. A failed check, and a Hero Point to spend: the rider may roll again, once.
  if ((result.degree < 2) && (heroPoints(actor) > 0)) {
    note.hero = heroPoints(actor);
    waiting = answerFrom(match, rider, ['reroll', 'crash'], 'crash');
    await setMatch(scene, match);
    const said = await waiting;
    if (said === HALT) return false;
    if ((said === 'reroll') && await spendHeroPoint(actor)) {
      result = await pilotingCheck(actor, options);
      result.hero = true;
      rolls.set(key, result);
      note.roll = { ...rollNote(result), hero: true };
      note.rolls = 2;
    }
  }
  // The result stands. Let it be read before what it leads to.
  note.hero = 0;
  note.deadline = null;
  note.settled = true;
  await setMatch(scene, match);
  await pause(result.degree >= 2 ? ROLL_BEAT.pass : ROLL_BEAT.fail);
  if (gone()) return false;
  return { passed: result.degree >= 2, total: result.total, keepGear: result.degree === 3 };
}

/** A rider has made its check and has to get out of the way: wait for stop, left or right. */
async function askChoice(scene, match, rider, cause, ctx, rolls, gone) {
  const result = rolls.get(`${rider.id}:${ctx.tick}`);
  const note = evadeNote(match, rider, cause, ctx, result ?? { dc: null, label: '' });
  note.stage = 'choose';
  note.roll = result ? { ...rollNote(result), hero: !!result.hero } : null;
  note.rolls = result?.hero ? 2 : 1;
  note.settled = true;
  match.evade = note;
  const waiting = answerFrom(match, rider, EVADE_CHOICES, 'stop');
  await setMatch(scene, match);
  const choice = await waiting;
  if (choice === HALT) return 'stop';
  match.evade = null;
  if (!gone()) await setMatch(scene, match);
  return choice;
}

/** Take a rider's answer to an evade: 'roll', 'reroll', 'crash', 'stop', 'left' or 'right'. `userId` is who is answering. */
export function chooseEvade(scene, riderId, choice, userId) {
  if (!scene || !isPrimaryGM()) return;
  const waiting = choosing.get(riderId);
  const rider = getMatch(scene)?.state.riders.find((candidate) => candidate.id === riderId);
  const user = game.users.get(userId);
  if (!waiting?.accepts.includes(choice) || !rider || !user || !canDrive(scene, rider, user)) return;
  waiting.done(choice);
}

/** Run the round being planned. Riders with no order locked go straight on. */
export async function runRound(scene) {
  if (!scene || !isPrimaryGM() || busy) return;
  const match = getMatch(scene);
  if (!match || (match.state.phase !== 'plan')) return;
  busy = true;
  clearTimeout(timer);
  const mine = epoch;
  running = playRound(scene, match, () => mine !== epoch);
  try {
    await running;
  } finally {
    busy = false;
    running = null;
  }
}

/**
 * @param {Scene} scene
 * @param {object} match
 * @param {() => boolean} gone   Has the match been ended or replaced since the round began?
 */
async function playRound(scene, match, gone) {
  const { state } = match;
  const round = state.round;
  state.phase = 'run';
  match.deadline = null;
  match.evade = null;
  await setMatch(scene, match);

  /** Evade checks rolled this round, by rider and tick. */
  const rolls = new Map();
  const actorOf = (rider) => scene.tokens.get(rider.id)?.actor ?? null;
  const { events } = await resolveRound(state, Object.fromEntries(orders), {
    check: async (rider, cause, ctx) => {
      if (gone()) return false;
      const auto = rider.pilot === PILOTS.auto;
      // How hard: the more of its move the bike still had to make, the less time its rider had.
      const options = { kind: 'swerve', spaces: ctx.spaces, difficulty: auto ? rider.difficulty : null };
      if (auto) {
        // An autopilot rolls for itself, with nothing put on screen.
        const result = await pilotingCheck(actorOf(rider), options);
        rolls.set(`${rider.id}:${ctx.tick}`, result);
        return { passed: result.degree >= 2, total: result.total, keepGear: result.degree === 3 };
      }
      // The bikes ride up to where they have got to, so the rider sees what is coming before anything is rolled.
      await moveBikes(scene, match);
      if (gone()) return false;
      return askCheck(scene, match, round, rider, cause, ctx, options, rolls, gone);
    },
    choose: async (rider, cause, ctx) => {
      if (gone()) return 'stop';
      if (rider.pilot !== PILOTS.auto) return askChoice(scene, match, rider, cause, ctx, rolls, gone);
      // An autopilot chooses for itself. Its evade is shown for a beat.
      await moveBikes(scene, match);
      if (gone()) return 'stop';
      const result = rolls.get(`${rider.id}:${ctx.tick}`);
      match.evade = {
        ...evadeNote(match, rider, cause, ctx, result ?? { dc: null, label: '' }),
        stage: 'choose',
        roll: result ? rollNote(result) : null,
        auto: true,
      };
      await publish(scene, match, round, ctx.events, rolls);
      await pause(EVADE_BEAT);
      match.evade = null;
      return pickEvade(state, rider, ctx);
    },
  });
  if (gone()) return;
  // A check left on screen (a failed one, or one that won a right of way) goes before the bikes move on.
  if (match.evade) {
    match.evade = null;
    await setMatch(scene, match);
  }

  await moveBikes(scene, match);
  if (gone()) return;
  // The wrecks are shown the moment the bikes arrive; the next round's rolls and the chat can follow.
  await publish(scene, match, round, events, rolls);

  const over = endRound(state);
  match.locked = [];
  orders.clear();
  await postRound(scene, match, round);
  if (gone()) return;
  if (over) await setMatch(scene, match);
  else await beginPlan(scene, match);
}

/* -------------------------------------------- */
/*  Chat                                        */
/* -------------------------------------------- */

function describe(match, event) {
  const name = (id) => match.state.riders.find((rider) => rider.id === id)?.name ?? '?';
  const data = { name: name(event.id), other: event.other ? name(event.other) : '' };
  const cause = event.other === event.id ? 'own' : event.cause;
  let key = `Chat.Wreck.${cause}`;
  if (event.type === 'way') key = `Chat.Way.${event.by}`;
  else if (event.type === 'swerve') {
    const how = (event.choice ?? 'stop') === 'stop' ? (event.kept ? 'clean' : 'stop') : event.choice;
    key = `Chat.Evade.${event.cause === 'head-on' ? 'head-on' : 'trail'}.${how}`;
  }
  let line = t(key, data);
  if (event.roll) line += ` ${t(event.roll.hero ? 'Chat.RollHero' : 'Chat.Roll', event.roll)}`;
  return line;
}

/** "Navasi 20, Eclipse Vanguard 11": the rounds each bike was good for when a walled-off match was called. */
export function sealedLine(match) {
  const name = (id) => match.state.riders.find((rider) => rider.id === id)?.name ?? '?';
  return Object.entries(match.state.sealed ?? {}).sort((a, b) => b[1] - a[1])
    .map(([id, rounds]) => `${name(id)} ${rounds}`).join(', ');
}

async function postRound(scene, match, round) {
  if (!game.settings.get(MODULE_ID, SETTINGS.chatLog)) return;
  const lines = match.events.map((event) => `<li>${foundry.utils.escapeHTML(describe(match, event))}</li>`);
  if (match.state.phase === 'over') {
    const { winner, sealed } = match.state;
    let line = winner === 'draw' ? t('Chat.Draw') : t('Chat.Win', { name: sideName(match, winner) });
    if (sealed) line = `${t('Chat.Sealed', { floor: sealedLine(match) })} ${line}`;
    lines.push(`<li><strong>${foundry.utils.escapeHTML(line)}</strong></li>`);
  }
  if (!lines.length) return;
  await ChatMessage.create({
    content: `<div class="gridrunners-chat"><h4>${t('Chat.Round', { round })}</h4><ul>${lines.join('')}</ul></div>`,
    speaker: { alias: t('Title') },
  });
}

/* -------------------------------------------- */
/*  Picking up after a reload                   */
/* -------------------------------------------- */

/**
 * The orders were in memory, so a reload of the GM's client loses them. Start
 * the round's planning again from what the scene last recorded.
 */
export async function recover(scene) {
  if (!scene || !isPrimaryGM() || busy || orders.size || (canvas.scene !== scene)) return;
  const match = getMatch(scene);
  if (!match || (match.state.phase === 'over')) return;
  if (match.state.phase === 'run') {
    // The round never finished: the recorded state is from before it. Put the bikes back there.
    const places = new Map(match.state.riders.filter((rider) => rider.alive || rider.path.length)
      .map((rider) => [rider.id, { x: rider.x, y: rider.y }]));
    await placeTokens(scene, places);
  }
  log.info('picking the match back up');
  await beginPlan(scene, match);
}
