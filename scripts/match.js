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
  createMatch, resolveRound, endRound, autopilot, normalizeOrder, edgeKey, DIRS,
} from './engine.js';
import { startGrid } from './arena.js';
import {
  getMatch, setMatch, clearMatch, getArena, gridSupported, cellCenter, cellCorner, cellOfToken, rotationOf,
  headingOf, canDrive, sideName,
} from './state.js';
import {
  pilotTier, pilotingCheck, CHARGES_BY_TIER, CHARGES_BY_DIFFICULTY, EQUAL_CHARGES, SURGE_BY_DEGREE,
} from './systems.js';
import { log, isPrimaryGM } from './logger.js';

/** Orders locked in for the round being planned, by rider id. Never leaves this client. */
const orders = new Map();
let timer = null;
let busy = false;
let socket = null;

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
export async function startMatch(scene, config) {
  if (!scene || !isPrimaryGM()) return;
  if (!gridSupported(scene)) throw new Error(t('Notify.SquareOnly'));
  // A match moves tokens and changes their art. Not on a scene that was not built for it, unless the GM has said so.
  if (!getArena(scene).generated && !game.settings.get(MODULE_ID, SETTINGS.anyScene)) throw new Error(t('Notify.ArenaOnly'));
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

/** Send every bike along its move for the round, all at once and all at one speed. */
async function moveBikes(scene, match, moves) {
  const instructions = {};
  const turns = [];
  for (const [id, move] of Object.entries(moves)) {
    const token = scene.tokens.get(id);
    if (!token) continue;
    const rotation = match.bikes ? { rotation: rotationOf(move.dir) } : {};
    const last = move.cells.at(-1);
    if (!last) {
      if (match.bikes && (token._source.rotation !== rotation.rotation)) turns.push({ _id: id, ...rotation });
      continue;
    }
    // Turn first, then go: the turn is made on the spot before the bike moves off.
    if (match.bikes && (token._source.rotation !== rotation.rotation)) turns.push({ _id: id, ...rotation });
    instructions[id] = {
      waypoints: [{ ...cellCorner(scene, last[0], last[1]), action: MOVE_ACTION, snapped: true }],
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
  // The update is in; give the longest ride time to be seen before the result is written.
  const longest = Math.max(...Object.values(moves).map((move) => move.cells.length));
  const waits = Object.keys(instructions).map((id) => scene.tokens.get(id)?.object?.movementAnimationPromise);
  await Promise.race([
    Promise.all(waits),
    new Promise((resolve) => { setTimeout(resolve, ((longest / speed) * 1000) + 1500); }),
  ]);
}

/** Run the round being planned. Riders with no order locked go straight on. */
export async function runRound(scene) {
  if (!scene || !isPrimaryGM() || busy) return;
  const match = getMatch(scene);
  if (!match || (match.state.phase !== 'plan')) return;
  busy = true;
  clearTimeout(timer);
  try {
    const { state } = match;
    const round = state.round;
    state.phase = 'run';
    match.deadline = null;
    await setMatch(scene, match);

    const rolls = new Map();
    const { moves, events } = await resolveRound(state, Object.fromEntries(orders), {
      swerve: async (rider) => {
        const result = await pilotingCheck(scene.tokens.get(rider.id)?.actor ?? null, {
          kind: 'swerve',
          tries: rider.swerved || 0,
          difficulty: rider.pilot === PILOTS.auto ? rider.difficulty : null,
        });
        rolls.set(rider.id, result);
        return { saved: result.degree >= 2, keepGear: result.degree === 3 };
      },
    });

    await moveBikes(scene, match, moves);

    const wrecked = events.filter((event) => event.type === 'wreck').map((event) => event.id)
      .filter((id) => scene.tokens.has(id));
    if (wrecked.length) {
      await scene.updateEmbeddedDocuments('Token', wrecked.map((id) => ({ _id: id, alpha: 0.3 })), { animate: false });
    }

    const over = endRound(state);
    match.events = events.map((event) => {
      const rolled = rolls.get(event.id);
      return {
        ...event,
        round,
        ...(rolled ? { roll: { total: rolled.total, dc: rolled.dc, label: rolled.label, degree: rolled.degree } } : {}),
      };
    });
    match.seq = (match.seq ?? 0) + 1;
    match.locked = [];
    orders.clear();

    await postRound(scene, match, round, rolls);
    if (over) await setMatch(scene, match);
    else await beginPlan(scene, match);
  } finally {
    busy = false;
  }
}

/* -------------------------------------------- */
/*  Chat                                        */
/* -------------------------------------------- */

function describe(match, event) {
  const name = (id) => match.state.riders.find((rider) => rider.id === id)?.name ?? '?';
  const data = { name: name(event.id), other: event.other ? name(event.other) : '' };
  const cause = event.other === event.id ? 'own' : event.cause;
  const key = event.type === 'swerve' ? (event.kept ? 'Chat.SwerveClean' : 'Chat.Swerve') : `Chat.Wreck.${cause}`;
  let line = t(key, data);
  if (event.roll) line += ` ${t('Chat.Roll', event.roll)}`;
  return line;
}

/** "Navasi 20, Eclipse Vanguard 11": the rounds each bike was good for when a walled-off match was called. */
export function sealedLine(match) {
  const name = (id) => match.state.riders.find((rider) => rider.id === id)?.name ?? '?';
  return Object.entries(match.state.sealed ?? {}).sort((a, b) => b[1] - a[1])
    .map(([id, rounds]) => `${name(id)} ${rounds}`).join(', ');
}

async function postRound(scene, match, round, rolls) {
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
