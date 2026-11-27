/**
 * The move this user is putting together, before it is locked in. Local to the
 * client: the console edits it and the canvas shows it.
 */

import { defaultOrder, normalizeOrder } from './engine.js';
import { heldOrder } from './match.js';

const orders = new Map();
const listeners = new Set();
let roundKey = null;
let selected = null;

/** Forget drafts from an earlier round or another match. */
function sync(scene, match) {
  const key = match ? `${scene.id}:${match.state.round}:${match.state.riders.length}` : null;
  if (key === roundKey) return;
  roundKey = key;
  orders.clear();
}

/** The order being drafted for a rider this round. */
export function draftFor(scene, match, rider) {
  sync(scene, match);
  if (!orders.has(rider.id)) orders.set(rider.id, heldOrder(rider.id) ?? defaultOrder(rider));
  return normalizeOrder(rider, orders.get(rider.id));
}

export function setDraft(scene, match, rider, changes) {
  const next = normalizeOrder(rider, { ...draftFor(scene, match, rider), ...changes });
  orders.set(rider.id, next);
  for (const listener of listeners) listener();
  return next;
}

/** The rider this user has picked in the console, by id. */
export function selectedRider() {
  return selected;
}

export function selectRider(id) {
  if (selected === id) return;
  selected = id;
  for (const listener of listeners) listener();
}

/** Be told when a draft or the selection changes. */
export function onDraftChange(listener) {
  listeners.add(listener);
}
