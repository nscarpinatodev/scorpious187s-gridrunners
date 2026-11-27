/**
 * Reading a scene's arena and match, and turning arena spaces into canvas
 * positions. Everything here is safe on every client.
 *
 * The match is kept in one scene flag as a JSON string. A flag object would be
 * merged key by key on every update, so a rider dropped from a list or a field
 * cleared would linger; a string is simply replaced.
 *
 * What is in the flag is public: every player's client can read it. Orders
 * that have been locked in are NOT in it. They live in the memory of the GM's
 * client (match.js) until the round runs.
 */

import { MODULE_ID, FLAGS } from './constants.js';

const cache = new WeakMap();

/**
 * The match on a scene, or null.
 * @returns {null|{state: object, mode: string, teams: object, locked: string[], deadline: number|null,
 *   events: object[], bikes: boolean, saved: object}}
 */
export function getMatch(scene) {
  const raw = scene?.getFlag(MODULE_ID, FLAGS.match);
  if (!raw || (typeof raw !== 'string')) return null;
  const hit = cache.get(scene);
  if (hit?.raw === raw) return hit.match;
  try {
    const match = JSON.parse(raw);
    cache.set(scene, { raw, match });
    return match;
  } catch {
    return null;
  }
}

/** Write a match to its scene. GM only. */
export async function setMatch(scene, match) {
  await scene.setFlag(MODULE_ID, FLAGS.match, JSON.stringify(match));
}

export async function clearMatch(scene) {
  await scene.unsetFlag(MODULE_ID, FLAGS.match);
}

/**
 * A scene's arena. A scene the module generated says what it is in a flag;
 * any other scene is an arena the size of its map, with no barriers of its own.
 * @returns {{cols: number, rows: number, blocked: number[], palette: string|null, generated: boolean}}
 */
export function getArena(scene) {
  const flag = scene?.getFlag(MODULE_ID, FLAGS.arena);
  if (flag?.cols && flag?.rows) return { blocked: [], palette: 'circuit', ...flag, generated: true };
  const { sceneWidth, sceneHeight, size } = scene.dimensions;
  return {
    cols: Math.max(1, Math.floor(sceneWidth / size)),
    rows: Math.max(1, Math.floor(sceneHeight / size)),
    blocked: [],
    palette: null,
    generated: false,
  };
}

/** Can a match be played on this scene's grid? */
export function gridSupported(scene) {
  return scene?.grid?.type === CONST.GRID_TYPES.SQUARE;
}

/** The middle of an arena space, in canvas pixels. Fractions of a space are fine. */
export function cellCenter(scene, x, y) {
  const { sceneX, sceneY, size } = scene.dimensions;
  return { x: sceneX + ((x + 0.5) * size), y: sceneY + ((y + 0.5) * size) };
}

/** The top-left corner of an arena space, which is where a 1x1 token on it sits. */
export function cellCorner(scene, x, y) {
  const { sceneX, sceneY, size } = scene.dimensions;
  return { x: sceneX + (x * size), y: sceneY + (y * size) };
}

/** The arena space a token stands on, from its middle. */
export function cellOfToken(scene, token) {
  const { sceneX, sceneY, size } = scene.dimensions;
  const source = token._source ?? token;
  const width = (source.width ?? 1) * size;
  const height = (source.height ?? 1) * size;
  return {
    x: Math.floor((source.x + (width / 2) - sceneX) / size),
    y: Math.floor((source.y + (height / 2) - sceneY) / size),
  };
}

/** Token rotation, in degrees, for a heading. Token art is drawn facing down. */
export function rotationOf(dir) {
  return [180, 270, 0, 90][dir] ?? 0;
}

/** The heading nearest to a token's rotation. */
export function headingOf(rotation) {
  const turns = Math.round((((rotation % 360) + 360) % 360) / 90) % 4;
  return [2, 3, 0, 1][turns];
}

/** The users, GMs left out, who own a token. */
export function ownersOf(token) {
  return game.users.filter((user) => !user.isGM && token.testUserPermission(user, 'OWNER'));
}

/**
 * May this user pick moves for a rider? A GM may for any rider; a player for
 * a rider whose token they own.
 */
export function canDrive(scene, rider, user = game.user) {
  if (user.isGM) return true;
  const token = scene.tokens.get(rider.id);
  return !!token && token.testUserPermission(user, 'OWNER');
}

/** What a team or a lone rider is called. */
export function sideName(match, team) {
  if (team === 'draw') return game.i18n.localize('GRIDRUNNERS.Draw');
  if (match.mode === 'teams') return match.teams?.[team]?.name ?? team;
  return match.state.riders.find((rider) => rider.team === team)?.name ?? team;
}
