/**
 * Checks for the rules engine. Run with: node tools/check.mjs
 * No Foundry needed: scripts/engine.js touches no globals.
 */

import assert from 'node:assert/strict';
import {
  createMatch, resolveRound, endRound, planCells, normalizeOrder, autopilot, edgeKey, reachCells, sealedOutcome, canSwerve,
  DIRS,
} from '../scripts/engine.js';
import { SIZES, LAYOUTS, layoutCells, startGrid, floorInOnePiece, RANDOM_MARGIN } from '../scripts/arena.js';

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n`, err);
    process.exitCode = 1;
  }
}

/** A small seeded generator, so a failing match can be played again. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const duel = (extra = {}, rules = {}) => createMatch({
  cols: 10,
  rows: 6,
  riders: [
    { id: 'a', team: 'A', x: 1, y: 2, dir: 1, ...extra.a },
    { id: 'b', team: 'B', x: 8, y: 4, dir: 3, ...extra.b },
  ],
  rules: { swerve: false, ...rules },
  ...extra.board,
});

await check('a straight move leaves a trail', async () => {
  const state = duel();
  const { moves } = await resolveRound(state, { a: { steer: 0, gear: 2 } });
  const a = state.riders[0];
  assert.deepEqual([a.x, a.y, a.gear], [3, 2, 2]);
  assert.deepEqual(a.path, [[1, 2], [2, 2], [3, 2]]);
  assert.deepEqual(moves.a.cells, [[2, 2], [3, 2]]);
  assert.equal(state.riders[1].x, 7, 'a rider with no order goes straight at the same gear');
});

await check('gear changes one step a round and stops at the top gear', () => {
  const rider = { gear: 1, maxGear: 3, energy: 0 };
  assert.equal(normalizeOrder(rider, { gear: 3 }).gear, 2);
  assert.equal(normalizeOrder({ ...rider, gear: 3 }, { gear: 9 }).gear, 3);
  assert.equal(normalizeOrder({ ...rider, gear: 3 }, { gear: 1 }).gear, 2);
  assert.equal(normalizeOrder(rider, { boost: true }).boost, false, 'no charge, no boost');
});

await check('boost adds two spaces and spends a charge', async () => {
  const state = duel();
  await resolveRound(state, { a: { steer: 0, gear: 1, boost: true } });
  assert.equal(state.riders[0].x, 4);
  assert.equal(state.riders[0].energy, 2);
});

await check('the arena edge wrecks a bike', async () => {
  const state = duel();
  const { events } = await resolveRound(state, { a: { steer: -1, gear: 2 }, b: { gear: 1 } });
  await resolveRound(state, { a: { steer: 0, gear: 3 } });
  assert.equal(events.length, 0);
  assert.equal(state.riders[0].alive, false);
  assert.equal(endRound(state), true);
  assert.equal(state.winner, 'B');
});

await check("another bike's trail wrecks a bike, and its own trail vanishes", async () => {
  const state = duel({ a: { x: 4, y: 0, dir: 2 }, b: { x: 8, y: 2, dir: 3 } });
  await resolveRound(state, { a: { gear: 1 }, b: { gear: 2 } }); // a (4,1)  b (6,2)
  await resolveRound(state, { a: { gear: 1 }, b: { gear: 3 } }); // a wants (4,2); b runs 5,4,3 on row 2
  const [a, b] = state.riders;
  // Tick one: a enters (4,2) while b enters (5,2). Tick two: b meets a's trail.
  assert.equal(a.alive, true);
  assert.equal(b.alive, false);
  assert.deepEqual(b.path, []);
});

await check('a wrecked trail can be left standing', async () => {
  const state = duel({}, { wreck: 'stay' });
  await resolveRound(state, { a: { steer: -1, gear: 2 } });
  await resolveRound(state, { a: { gear: 1 } });
  assert.equal(state.riders[0].alive, false);
  assert.ok(state.riders[0].path.length > 0);
  const plan = planCells(state, { ...state.riders[1], x: 2, y: 2, dir: 3 }, { gear: 1 });
  assert.equal(plan.cause?.kind, 'trail');
});

await check('two bikes into one space both wreck', async () => {
  const state = duel({ a: { x: 3, y: 2, dir: 1 }, b: { x: 5, y: 2, dir: 3 } });
  const { events } = await resolveRound(state, {});
  assert.deepEqual(events.map((event) => [event.id, event.cause]), [['a', 'head-on'], ['b', 'head-on']]);
  endRound(state);
  assert.equal(state.winner, 'draw');
});

await check('bikes swapping spaces both wreck', async () => {
  const state = duel({ a: { x: 3, y: 2, dir: 1 }, b: { x: 4, y: 2, dir: 3 } });
  await resolveRound(state, {});
  assert.deepEqual(state.riders.map((rider) => rider.alive), [false, false]);
});

await check('a wall between two spaces wrecks a bike', async () => {
  const state = duel({ board: { walls: [edgeKey(10, 2, 2, 1)] } });
  assert.equal(edgeKey(10, 2, 2, 1), edgeKey(10, 3, 2, 3), 'a crossing has one key from both sides');
  const { events } = await resolveRound(state, { a: { gear: 2 } });
  assert.equal(events[0].cause, 'wall');
  assert.deepEqual([state.riders[0].x, state.riders[0].alive], [2, false]);
});

await check('a blocked space wrecks a bike', async () => {
  const state = duel({ board: { blocked: [(2 * 10) + 2] } });
  const { events } = await resolveRound(state, { a: { gear: 1 } });
  assert.equal(events[0].cause, 'barrier');
});

await check('a made swerve stops the bike where it is, in first gear', async () => {
  const state = duel({ a: { x: 8, y: 2, dir: 1 } }, { swerve: 'once' });
  state.riders[0].gear = 2;
  const { events, moves } = await resolveRound(state, { a: { gear: 3 } }, { swerve: () => true });
  const a = state.riders[0];
  assert.deepEqual([a.x, a.alive, a.gear, a.swerved, canSwerve(state, a)], [9, true, 1, 1, false]);
  assert.deepEqual(moves.a.cells, [[9, 2]]);
  assert.deepEqual(events.map((event) => event.type), ['swerve']);
  const next = await resolveRound(state, { a: { gear: 1 } }, { swerve: () => true });
  assert.equal(a.alive, false, 'one swerve a match');
  assert.equal(next.events[0].rolled, false);
});

await check('a failed swerve still wrecks', async () => {
  const state = duel({ a: { x: 9, y: 2, dir: 1 } }, { swerve: true });
  assert.equal(canSwerve(state, state.riders[0]), true, 'a rule stored as true means one try');
  const { events } = await resolveRound(state, {}, { swerve: async () => false });
  assert.deepEqual([events[0].type, events[0].rolled], ['wreck', true]);
});

await check('if one bike swerves out of a head-on, the other goes through', async () => {
  const state = duel({ a: { x: 3, y: 2, dir: 1 }, b: { x: 5, y: 2, dir: 3 } }, { swerve: true });
  const { events } = await resolveRound(state, {}, { swerve: (rider) => rider.id === 'a' });
  const [a, b] = state.riders;
  assert.deepEqual([a.x, a.alive, b.x, b.alive], [3, true, 4, true]);
  assert.deepEqual(events.map((event) => [event.type, event.id]), [['swerve', 'a']]);
});

await check('with repeat swerves a rider may try at every crash, and a clean one keeps its gear', async () => {
  const state = duel({ a: { x: 8, y: 2, dir: 1 } }, { swerve: 'many' });
  const a = state.riders[0];
  a.gear = 2;
  const tries = [];
  const swerve = (rider) => {
    tries.push(rider.swerved);
    return { saved: true, keepGear: tries.length === 1 };
  };
  const first = await resolveRound(state, { a: { gear: 2 } }, { swerve });
  assert.deepEqual([a.x, a.alive, a.gear, first.events[0].kept], [9, true, 2, true]);
  await resolveRound(state, { a: { gear: 2 } }, { swerve });
  assert.deepEqual([a.alive, a.gear, a.swerved, tries], [true, 1, 2, [0, 1]]);
});

await check('spare spaces from a piloting check are used or not as the rider likes, for one round', async () => {
  const state = duel();
  const a = state.riders[0];
  a.surge = 2;
  assert.equal(normalizeOrder(a, { surge: 5 }).surge, 2, 'no more than were rolled');
  assert.equal(normalizeOrder(a, {}).surge, 0, 'none unless asked for');
  assert.equal(planCells(state, a, { gear: 1, surge: 2 }).cells.length, 3);
  assert.equal(reachCells(state, a).filter(([, y]) => y === 2).length, 4, 'others are warned of the longer reach');
  await resolveRound(state, { a: { gear: 2, boost: true, surge: 1 } });
  assert.deepEqual([a.x, a.surge], [6, 0]);
  await resolveRound(state, { a: { gear: 2, surge: 1 } });
  assert.equal(a.x, 8, 'spare spaces from the round before are gone');
});

await check('a fading trail opens the floor behind the bike', async () => {
  const state = duel({}, { trail: 2 });
  await resolveRound(state, { a: { gear: 2 } });
  await resolveRound(state, { a: { gear: 3 } });
  assert.deepEqual(state.riders[0].path, [[4, 2], [5, 2], [6, 2]]);
  const plan = planCells(state, { ...state.riders[1], x: 2, y: 3, dir: 0 }, { gear: 1 });
  assert.equal(plan.hit, -1);
});

await check('the state survives a trip through JSON', async () => {
  const state = duel({ board: { walls: [3], blocked: [7] } }, { trail: 5 });
  await resolveRound(state, { a: { gear: 2 } });
  const copy = JSON.parse(JSON.stringify(state));
  assert.deepEqual(copy, state);
  await resolveRound(copy, { a: { steer: 1, gear: 2 } });
  assert.equal(copy.riders[0].y, 4);
});

await check('a walled-off match goes to the bike that would be left running', async () => {
  // A wall of barriers down column 4 with one gap at the top; a's trail closes it.
  const blocked = [1, 2, 3, 4, 5].map((y) => (y * 10) + 4);
  const make = (rules) => duel({ a: { x: 5, y: 0, dir: 3 }, b: { x: 8, y: 4, dir: 0 }, board: { blocked } }, rules);

  const state = make();
  assert.equal(sealedOutcome(state), null, 'the gap is still open');
  await resolveRound(state, { a: { gear: 2 }, b: { gear: 1 } }); // a through the gap to (3,0)
  assert.equal(endRound(state), true);
  assert.deepEqual(state.sealed, { a: 23, b: 27 }, 'rounds each bike was good for, by rider');
  assert.equal(state.winner, 'B');

  const fading = make({ trail: 6 });
  await resolveRound(fading, { a: { gear: 2 }, b: { gear: 1 } });
  assert.equal(endRound(fading), false, 'a fading trail is not a wall');

  const playedOut = make({ sealed: false });
  await resolveRound(playedOut, { a: { gear: 2 }, b: { gear: 1 } });
  assert.equal(endRound(playedOut), false);
});

/**
 * Three pockets side by side on a 12 by 3 board. x1 and x2 are team X, y1 is
 * team Y. Columns 0-2 are x1's pocket and columns 4-6 are y1's, and the only
 * thing between them is x1's own trail down column 3. Column 7 is a barrier;
 * columns 8-11 are x2's pocket.
 *
 *   x1 has 7 spaces, y1 has 8, x2 has 11.
 */
function threePockets(rules = {}) {
  const state = createMatch({
    cols: 12,
    rows: 3,
    blocked: [7, 19, 31],
    riders: [
      { id: 'x1', team: 'X', x: 1, y: 2, dir: 3 },
      { id: 'y1', team: 'Y', x: 4, y: 1, dir: 1 },
      { id: 'x2', team: 'X', x: 8, y: 1, dir: 1 },
    ],
    rules: { swerve: 'off', ...rules },
  });
  state.riders[0].path = [[3, 0], [3, 1], [3, 2], [2, 2], [1, 2]];
  return state;
}

await check('floor is not pooled across a team: each bike only has its own pocket', () => {
  // Pooled, team X would hold 18 spaces to Y's 8. But x1 runs out first, after 7 rounds; its trail
  // goes, y1's floor opens up to 20 spaces less the 7 it has used, and x2, with 4 left, cannot outlast that.
  const outcome = sealedOutcome(threePockets());
  assert.deepEqual(outcome, { winner: 'Y', lasts: { x1: 7, x2: 11, y1: 20 } });
  const state = threePockets();
  assert.equal(endRound(state), true);
  assert.equal(state.winner, 'Y');
});

await check('with wrecked trails left standing nothing reopens, so the biggest pocket wins', () => {
  assert.deepEqual(sealedOutcome(threePockets({ wreck: 'stay' })), { winner: 'X', lasts: { x1: 7, y1: 8, x2: 11 } });
});

await check('a ruling is not made if a vanishing trail would put opposing bikes back on the same floor', () => {
  // No barrier this time: x1's trail is both walls. It runs down column 7 between y1 and x2, along the
  // bottom row, and up column 3 round x1's own corner, where x1 has 2 spaces left. y1 has 5, x2 has 11.
  const state = threePockets();
  state.blocked = [];
  const x1 = state.riders[0];
  x1.path = [[7, 0], [7, 1], [7, 2], [6, 2], [5, 2], [4, 2], [3, 2], [3, 1], [3, 0], [2, 0], [1, 0], [1, 1], [1, 2], [0, 2]];
  x1.x = 0;
  x1.y = 2;
  const y1 = state.riders[1];
  y1.path = [[5, 0]];
  y1.x = 5;
  y1.y = 0;
  // x1 runs out first, and when its trail goes y1 and x2 are on one floor: a race still to be run.
  assert.equal(sealedOutcome(state), null);
  assert.equal(endRound(state), false, 'so the match plays on');
  // Leave wrecked trails standing and the walls hold, so it can be ruled: x2's 11 spaces outlast y1's 5.
  const standing = { ...state, rules: { ...state.rules, wreck: 'stay' } };
  assert.deepEqual(sealedOutcome(standing), { winner: 'X', lasts: { x1: 2, y1: 5, x2: 11 } });
});

await check('a bike standing between two pockets can enter either, so neither is walled off from it', () => {
  // Reported from play: Orange stood with a small pocket on one side and the big floor Cyan was on
  // on the other, and was ruled the winner as if walled off. Here o stands at (3,1) between the left
  // pocket, where c is, and the right pocket, which is empty. Column 3 is o's trail and a barrier.
  const state = createMatch({
    cols: 7,
    rows: 3,
    blocked: [(2 * 7) + 3],
    riders: [
      { id: 'c', team: 'C', x: 0, y: 1, dir: 1 },
      { id: 'o', team: 'O', x: 3, y: 1, dir: 2 },
    ],
    rules: { swerve: 'off' },
  });
  state.riders[1].path = [[3, 0], [3, 1]];
  assert.equal(sealedOutcome(state), null, 'o can turn into the pocket c is in');
  assert.equal(endRound(state), false, 'so the match plays on');
  // The same with the riders listed the other way round.
  state.riders.reverse();
  assert.equal(sealedOutcome(state), null);
});

await check('a bike between two pockets is credited with the bigger one, not both', () => {
  // o stands between two pockets of 9 spaces each. c is walled off in a pocket of 11.
  // Counting both of o's pockets would give it 18 and the win; it can only ever use one.
  const state = createMatch({
    cols: 12,
    rows: 3,
    blocked: [(2 * 12) + 3, 7, 19, 31],
    riders: [
      { id: 'o', team: 'O', x: 3, y: 1, dir: 2 },
      { id: 'c', team: 'C', x: 8, y: 1, dir: 1 },
    ],
    rules: { swerve: 'off' },
  });
  state.riders[0].path = [[3, 0], [3, 1]];
  assert.deepEqual(sealedOutcome(state), { winner: 'C', lasts: { o: 9, c: 11 } });
});

await check('bikes sharing a pocket split its floor', () => {
  const state = threePockets({ wreck: 'stay' });
  // Put x1 in x2's pocket: 12 spaces less the two bikes, shared, is 5 rounds each. y1, alone with 20, outlasts both.
  state.riders[0].path = [[9, 1]];
  state.riders[0].x = 9;
  state.riders[0].y = 1;
  assert.deepEqual(sealedOutcome(state), { winner: 'Y', lasts: { x1: 5, x2: 5, y1: 20 } });
});

await check('reach covers the three ways a bike can go', () => {
  const state = duel();
  const reach = reachCells(state, state.riders[0]);
  assert.equal(reach.length, 6);
  assert.ok(reach.some(([x, y]) => (x === 1) && (y === 0)));
});

await check('layouts keep off the start lines and scatter is fair to both ends', () => {
  for (const [name, { cols, rows }] of Object.entries(SIZES)) {
    for (const layout of LAYOUTS) {
      const cells = layoutCells(layout, cols, rows, seeded(3));
      assert.equal(new Set(cells).size, cells.length, `${name} ${layout}: a space listed twice`);
      if (layout === 'open') assert.equal(cells.length, 0);
      else assert.ok(cells.length > 0, `${name} ${layout}: no barriers`);
      for (const cell of cells) {
        const x = cell % cols;
        const y = (cell - x) / cols;
        const margin = layout === 'random' ? RANDOM_MARGIN : 5;
        assert.ok((x >= margin) && (y >= margin) && (x < cols - margin) && (y < rows - margin), `${name} ${layout}: barrier at ${x},${y}`);
        if (layout === 'scatter') {
          assert.ok(cells.includes(((rows - 1 - y) * cols) + (cols - 1 - x)), `${name}: scatter not mirrored at ${x},${y}`);
        }
      }
    }
  }
});

await check('a random layout never shuts floor off, and no two come out the same', () => {
  for (const [name, { cols, rows }] of Object.entries(SIZES)) {
    const seenLayouts = new Set();
    for (let seed = 1; seed <= 60; seed++) {
      const cells = layoutCells('random', cols, rows, seeded(seed));
      assert.ok(floorInOnePiece(cols, rows, new Set(cells)), `${name}, seed ${seed}: part of the floor is shut off`);
      const share = cells.length / ((cols - (2 * RANDOM_MARGIN)) * (rows - (2 * RANDOM_MARGIN)));
      assert.ok((share > 0.03) && (share < 0.2), `${name}, seed ${seed}: ${Math.round(share * 100)}% barrier`);
      seenLayouts.add(cells.join(','));
      // Riders can always be lined up on it.
      const grid = startGrid(cols, rows, [['a', 'b', 'c'], ['d', 'e', 'f'], ['g'], ['h']], cells);
      assert.equal(grid.size, 8);
    }
    assert.equal(seenLayouts.size, 60, `${name}: two seeds gave the same layout`);
  }
});

await check('start lines give every rider a free space of its own, facing in', () => {
  const { cols, rows } = SIZES.small;
  const blocked = layoutCells('pillars', cols, rows);
  const groupings = {
    'two teams': [['a1', 'a2', 'a3'], ['b1', 'b2', 'b3']],
    'four teams': [['a1', 'a2'], ['b1', 'b2'], ['c1'], ['d1', 'd2', 'd3']],
    'eight alone': ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'].map((id) => [id]),
  };
  for (const [name, groups] of Object.entries(groupings)) {
    const grid = startGrid(cols, rows, groups, blocked);
    const seen = new Set();
    assert.equal(grid.size, groups.flat().length, name);
    for (const [id, { x, y, dir }] of grid) {
      const cell = (y * cols) + x;
      assert.ok((x >= 0) && (y >= 0) && (x < cols) && (y < rows), `${name}: ${id} off the board`);
      assert.ok(!blocked.includes(cell) && !seen.has(cell), `${name}: ${id} has no space of its own`);
      seen.add(cell);
      // Facing in: three spaces straight ahead are on the board.
      assert.ok([x + (DIRS[dir][0] * 3), y + (DIRS[dir][1] * 3)].every((v, axis) => (v >= 0) && (v < (axis ? rows : cols))), `${name}: ${id} faces a wall`);
    }
  }
  const duelGrid = startGrid(cols, rows, [['a'], ['b']]);
  assert.deepEqual([duelGrid.get('a').dir, duelGrid.get('b').dir], [1, 3], 'two riders start face to face');
});

/** Play a whole match on autopilot. Returns the winner and how long it took. */
async function playMatch(seed, difficulties, rules = {}) {
  const rng = seeded(seed);
  const state = createMatch({
    cols: 30,
    rows: 20,
    blocked: [[9, 4], [19, 4], [14, 9], [9, 14], [19, 14]]
      .flatMap(([x, y]) => [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]])
      .map(([x, y]) => (y * 30) + x),
    riders: [
      { id: 'p1', team: 'P', x: 3, y: 13, dir: 1, difficulty: difficulties[0] },
      { id: 'p2', team: 'P', x: 3, y: 6, dir: 1, difficulty: difficulties[0] },
      { id: 'g1', team: 'G', x: 26, y: 6, dir: 3, difficulty: difficulties[1] },
      { id: 'g2', team: 'G', x: 26, y: 13, dir: 3, difficulty: difficulties[1] },
    ],
    rules,
  });
  while (state.phase !== 'over') {
    assert.ok(state.round < 400, `seed ${seed} never ended`);
    const orders = {};
    for (const rider of state.riders) {
      if (!rider.alive) continue;
      rider.surge = Math.floor(rng() * 3);
      orders[rider.id] = autopilot(state, rider, { rng });
    }
    // Each try is harder than the last, as the module's own roll is.
    await resolveRound(state, orders, { swerve: (rider) => rng() < 0.6 / (1 + rider.swerved) });
    for (const rider of state.riders) {
      assert.ok(rider.gear >= 1 && rider.gear <= rider.maxGear && rider.energy >= 0, `seed ${seed}: bad rider state`);
    }
    endRound(state);
  }
  return state;
}

await check('autopilot matches always end, with every rule set', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    await playMatch(seed, ['normal', 'normal']);
    await playMatch(seed, ['easy', 'hard'], { trail: 12, wreck: 'stay', swerve: false });
  }
});

await check('autopilot does not drive into a wall when it has a way out', async () => {
  const rng = seeded(7);
  for (const difficulty of ['easy', 'normal', 'hard']) {
    for (let i = 0; i < 50; i++) {
      const state = duel({ a: { x: 8, y: 2, dir: 1, difficulty } });
      const order = autopilot(state, state.riders[0], { rng });
      assert.equal(planCells(state, state.riders[0], order).hit, -1, `${difficulty} crashed`);
    }
  }
});

const wins = { hardVsEasy: 0, normalVsEasy: 0, hardVsNormal: 0 };
const GAMES = 120;
for (let seed = 1; seed <= GAMES; seed++) {
  // The stronger side swaps ends every other match, so the starting side is no advantage.
  for (const [key, strong, weak] of [['hardVsEasy', 'hard', 'easy'], ['normalVsEasy', 'normal', 'easy'], ['hardVsNormal', 'hard', 'normal']]) {
    const strongIsP = seed % 2 === 0;
    // Played to the last bike, not ruled on: this measures how well each drives.
    const state = await playMatch(1000 + seed, strongIsP ? [strong, weak] : [weak, strong], { swerve: false, sealed: false });
    if (state.winner === (strongIsP ? 'P' : 'G')) wins[key] += 1;
  }
}
console.log(`\n  wins out of ${GAMES}: hard v easy ${wins.hardVsEasy}, normal v easy ${wins.normalVsEasy}, hard v normal ${wins.hardVsNormal}`);
await check('harder autopilots beat easier ones more often than not', () => {
  assert.ok(wins.hardVsEasy > GAMES * 0.65, 'hard should beat easy clearly');
  assert.ok(wins.normalVsEasy > GAMES * 0.6, 'normal should beat easy');
  assert.ok(wins.hardVsNormal > GAMES * 0.5, 'hard should edge normal');
});

console.log(`\n${passed} checks passed${process.exitCode ? ', some FAILED' : ''}`);
