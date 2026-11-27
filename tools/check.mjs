/**
 * Checks for the rules engine. Run with: node tools/check.mjs
 * No Foundry needed: scripts/engine.js touches no globals.
 */

import assert from 'node:assert/strict';
import {
  createMatch, resolveRound, endRound, planCells, normalizeOrder, autopilot, edgeKey, reachCells, sealedOutcome, canSwerve,
  pickEvade, DIRS,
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

/**
 * a heads east along row 2 in third gear: (2,2) (3,2) (4,2). b comes down
 * column 4 in third gear and is through (4,2) a tick before a gets there, so
 * a is cut off by a trail that was not there when the round began.
 */
function cutOff(rules = {}, extra = {}) {
  const state = duel({ a: { x: 1, y: 2, dir: 1 }, b: { x: 4, y: 0, dir: 2 }, ...extra }, { swerve: 'many', ...rules });
  state.riders[0].gear = 2;
  state.riders[1].gear = 2;
  return state;
}
const THIRD = { a: { gear: 3 }, b: { gear: 3 } };
/** Everyone makes the check and takes the same way out. */
const made = (choice, extra = {}) => ({ check: () => ({ passed: true, ...extra }), choose: () => choice });

await check('nothing that was there when the round began can be evaded', async () => {
  let asked = 0;
  const evade = {
    check: () => {
      asked += 1;
      return true;
    },
  };
  // The arena edge.
  const edge = duel({ a: { x: 9, y: 2, dir: 1 } }, { swerve: 'many' });
  const first = await resolveRound(edge, {}, evade);
  assert.deepEqual([edge.riders[0].alive, first.events[0].cause, first.events[0].rolled], [false, 'edge', false]);
  // A barrier, and a wall between two spaces.
  const barrier = duel({ board: { blocked: [(2 * 10) + 2] } }, { swerve: 'many' });
  await resolveRound(barrier, {}, evade);
  assert.equal(barrier.riders[0].alive, false);
  const wall = duel({ board: { walls: [edgeKey(10, 1, 2, 1)] } }, { swerve: 'many' });
  await resolveRound(wall, {}, evade);
  assert.equal(wall.riders[0].alive, false);
  // A trail laid in an earlier round, which the rider could see when it chose.
  const old = cutOff();
  await resolveRound(old, { a: { gear: 1 }, b: { gear: 3 } }, evade); // a (2,2); b down to (4,3)
  await resolveRound(old, { a: { gear: 2 }, b: { gear: 2 } }, evade); // a (3,2) then into b's old trail at (4,2)
  assert.deepEqual([old.riders[0].alive, old.riders[0].x], [false, 3]);
  // A bike boxed in, with nowhere left to go.
  const boxed = duel({ a: { x: 0, y: 0, dir: 3 }, board: { blocked: [1, 10] } }, { swerve: 'many' });
  await resolveRound(boxed, { a: { steer: 1 } }, evade);
  assert.equal(boxed.riders[0].alive, false);
  assert.equal(asked, 0, 'no check was rolled for any of them');
});

await check('a bike cut off by a trail laid this round may evade: a stop pulls it up in first gear', async () => {
  const state = cutOff();
  const asked = [];
  const { events, moves } = await resolveRound(state, THIRD, {
    check: (rider, cause, ctx) => {
      asked.push(['check', rider.id, cause.kind, ctx.tick, ctx.spaces, ctx.speed]);
      return true;
    },
    choose: (rider, cause, ctx) => {
      asked.push(['choose', rider.id, ctx.ways.left?.cells, ctx.ways.right?.cells]);
      return 'stop';
    },
  });
  const [a, b] = state.riders;
  // Third gear, two clear spaces before the block: one space was still to come.
  assert.deepEqual(asked, [['check', 'a', 'trail', 3, 1, 3], ['choose', 'a', [[3, 1]], [[3, 3]]]]);
  assert.deepEqual([a.x, a.y, a.dir, a.alive, a.gear, a.swerved], [3, 2, 1, true, 1, 1]);
  assert.deepEqual(moves.a.cells, [[2, 2], [3, 2]]);
  assert.deepEqual(events, [{ type: 'swerve', tick: 3, id: 'a', cause: 'trail', other: 'b', at: [3, 2], choice: 'stop', kept: false }]);
  assert.deepEqual([b.x, b.y], [4, 3], 'the bike that cut it off rides on');
});

await check('the less of its move a bike had made, the more spaces the check is told of', async () => {
  // Reaction time: spaces set out to cover, less the clear ones it got. A boost makes it five to cover.
  const seen = [];
  const note = { check: (rider, cause, ctx) => seen.push([ctx.speed, ctx.spaces]) && false };
  await resolveRound(cutOff(), THIRD, note); // 3 to cover, 2 clear
  await resolveRound(cutOff(), { a: { gear: 3, boost: true }, b: { gear: 3 } }, note); // 5 to cover, 2 clear
  // b one column nearer and a space further on: a is cut off after one clear space.
  await resolveRound(cutOff({}, { b: { x: 3, y: 1, dir: 2 } }), THIRD, note); // 3 to cover, 1 clear
  assert.deepEqual(seen, [[3, 1], [5, 3], [3, 2]]);
});

await check('a made evade may turn instead, and the bike finishes its move that way', async () => {
  // With a boost a has five spaces: two are run when it is cut off, so three are left for the turn.
  const state = cutOff();
  const { events, moves } = await resolveRound(state, { a: { gear: 3, boost: true }, b: { gear: 3 } }, {
    check: () => true,
    choose: (rider, cause, ctx) => {
      assert.deepEqual(ctx.ways.right, { dir: 2, cells: [[3, 3], [3, 4], [3, 5]], hit: -1 });
      assert.deepEqual(ctx.ways.left, { dir: 0, cells: [[3, 1], [3, 0], [3, -1]], hit: 2 }, 'the left turn runs out of floor');
      return 'right';
    },
  });
  const a = state.riders[0];
  assert.deepEqual([a.x, a.y, a.dir, a.alive, a.gear], [3, 5, 2, true, 3], 'it keeps its gear');
  assert.deepEqual(moves.a.cells, [[2, 2], [3, 2], [3, 3], [3, 4], [3, 5]]);
  assert.deepEqual(a.path.slice(-4), [[3, 2], [3, 3], [3, 4], [3, 5]]);
  assert.deepEqual([events[0].choice, events[0].kept], ['right', true]);

  // Turn the other way and the same move runs into the arena wall, which cannot be evaded.
  const other = cutOff();
  const result = await resolveRound(other, { a: { gear: 3, boost: true }, b: { gear: 3 } }, made('left'));
  assert.deepEqual(result.events.map((event) => [event.type, event.cause ?? event.choice]), [['swerve', 'trail'], ['wreck', 'edge']]);
  assert.equal(other.riders[0].swerved, 1, 'no second check for the wall');
});

await check('a turn that is not open is a stop', async () => {
  // A barrier beside a at (3,1): no left turn on offer.
  const state = cutOff({}, { board: { blocked: [(1 * 10) + 3] } });
  await resolveRound(state, THIRD, {
    check: () => true,
    choose: (rider, cause, ctx) => {
      assert.equal(ctx.ways.left, null);
      return 'left';
    },
  });
  const a = state.riders[0];
  assert.deepEqual([a.x, a.y, a.alive, a.gear], [3, 2, true, 1]);
});

await check('a failed evade still wrecks', async () => {
  const state = cutOff({ swerve: true });
  assert.equal(canSwerve(state, state.riders[0]), true, 'a rule stored as true means one try');
  let chose = 0;
  const { events } = await resolveRound(state, THIRD, { check: async () => false, choose: () => (chose += 1) && 'stop' });
  assert.deepEqual([events[0].type, events[0].cause, events[0].other, events[0].rolled], ['wreck', 'trail', 'b', true]);
  assert.equal(chose, 0, 'and is offered no way out');
});

await check('a clean stop keeps its gear, and the rule says how many tries a rider gets', async () => {
  const clean = cutOff();
  await resolveRound(clean, THIRD, made('stop', { keepGear: true }));
  assert.equal(clean.riders[0].gear, 3);

  const tries = [];
  const evade = { check: (rider) => tries.push(rider.swerved) && true, choose: () => 'stop' };
  const once = cutOff({ swerve: 'once' });
  once.riders[0].swerved = 1;
  await resolveRound(once, THIRD, evade);
  assert.deepEqual([once.riders[0].alive, tries], [false, []], 'one try a match, and it has been had');
  const many = cutOff({ swerve: 'many' });
  many.riders[0].swerved = 1;
  await resolveRound(many, THIRD, evade);
  assert.deepEqual([many.riders[0].alive, many.riders[0].swerved, tries], [true, 2, [1]]);
  const off = cutOff({ swerve: 'off' });
  await resolveRound(off, THIRD, evade);
  assert.equal(off.riders[0].alive, false);
});

/** a at (3,2) heading east and b at (5,2) heading west: both after (4,2) on the first tick. */
const faceOff = (rules = {}) => duel({ a: { x: 3, y: 2, dir: 1 }, b: { x: 5, y: 2, dir: 3 } }, { swerve: 'many', ...rules });

await check('in a head-on the faster bike gets there first: it rides through and makes no check', async () => {
  // a heads east for (4,2) in first gear; b comes down column 4 for it in second.
  const run = async (answer, rules) => {
    const state = duel({ a: { x: 3, y: 2, dir: 1 }, b: { x: 4, y: 1, dir: 2 } }, { swerve: 'many', ...rules });
    const asked = [];
    const result = await resolveRound(state, { a: { gear: 1 }, b: { gear: 2 } }, {
      check: (rider, cause, ctx) => {
        asked.push([rider.id, cause.kind, cause.others, ctx.spaces]);
        return answer;
      },
      choose: () => 'left',
    });
    return { state, asked, events: result.events };
  };
  // The slower bike makes its check and gets out of the way.
  const got = await run(true);
  assert.deepEqual(got.asked, [['a', 'head-on', ['b'], 1]], 'only the slower bike is asked');
  assert.deepEqual(got.state.riders.map((rider) => [rider.x, rider.y, rider.alive, rider.swerved]), [[3, 1, true, 1], [4, 3, true, 0]]);
  assert.deepEqual(got.events.map((event) => [event.type, event.id, event.by ?? event.choice]), [['way', 'b', 'speed'], ['swerve', 'a', 'left']]);
  // The slower bike fails: it wrecks, and the faster one is none the worse.
  const lost = await run(false);
  assert.deepEqual(lost.state.riders.map((rider) => rider.alive), [false, true]);
  assert.equal(lost.state.riders[1].y, 3);
  // With no evade checks in the match the faster bike still takes the space.
  const none = await run(true, { swerve: 'off' });
  assert.deepEqual([none.asked.length, ...none.state.riders.map((rider) => rider.alive)], [0, false, true]);
});

await check('at the same speed both bikes in a head-on have to check, and a failed check wrecks whatever the other does', async () => {
  const state = faceOff();
  const asked = [];
  const { events } = await resolveRound(state, {}, {
    check: (rider) => asked.push(rider.id) && (rider.id === 'a'),
    choose: () => 'stop',
  });
  const [a, b] = state.riders;
  assert.deepEqual(asked, ['a', 'b']);
  // a made it and pulled up; b failed, and wrecks although a is out of its way.
  assert.deepEqual([a.x, a.alive, b.x, b.alive], [3, true, 5, false]);
  assert.deepEqual(events.map((event) => [event.type, event.id]), [['swerve', 'a'], ['wreck', 'b']]);
});

await check('if both make it, the right of way goes by last round, then the higher check, then a roll-off', async () => {
  const run = async (setup, totals, rng) => {
    const state = faceOff();
    setup?.(state);
    const chose = [];
    const { events } = await resolveRound(state, {}, {
      check: (rider) => ({ passed: true, total: totals[rider.id] }),
      choose: (rider) => chose.push(rider.id) && 'left',
      rng,
    });
    const way = events.find((event) => event.type === 'way');
    return [way.id, way.by, chose.join(''), ...state.riders.map((rider) => rider.alive)];
  };
  // b was going faster the round before.
  assert.deepEqual(await run((state) => { state.riders[1].last = 3; state.riders[0].last = 2; }, { a: 30, b: 12 }), ['b', 'last', 'a', true, true]);
  // The same the round before: the higher check.
  assert.deepEqual(await run(null, { a: 24, b: 19 }), ['a', 'roll', 'b', true, true]);
  // The same check: a roll-off.
  assert.deepEqual(await run(null, { a: 20, b: 20 }, () => 0.9), ['b', 'rolloff', 'a', true, true]);
  assert.deepEqual(await run(null, { a: 20, b: 20 }, () => 0.1), ['a', 'rolloff', 'b', true, true]);
});

await check('how fast a bike went is remembered for the next round', async () => {
  const state = duel();
  await resolveRound(state, { a: { gear: 2, boost: true }, b: { gear: 1 } });
  assert.deepEqual(state.riders.map((rider) => rider.last), [4, 1]);
});

await check('two bikes evading at once cannot turn into the same space', async () => {
  // a heads east for (1,1) and b heads south for it, with c coming west for it too, faster: c has the right of way.
  // a's left turn and b's right turn are both (0,0).
  const state = createMatch({
    cols: 6,
    rows: 6,
    riders: [
      { id: 'a', team: 'A', x: 0, y: 1, dir: 1 },
      { id: 'b', team: 'B', x: 1, y: 0, dir: 2 },
      { id: 'c', team: 'C', x: 2, y: 1, dir: 3 },
    ],
    rules: { swerve: 'many' },
  });
  const open = {};
  await resolveRound(state, { c: { gear: 2 } }, {
    check: () => true,
    choose: (rider, cause, ctx) => {
      const turn = rider.id === 'a' ? 'left' : 'right';
      open[rider.id] = !!ctx.ways[turn];
      return turn;
    },
  });
  // a turned into (0,0), so that turn is shut to b, which stops instead. c rides through (1,1), and then
  // into the space a set out from: a trail it could see when it chose, so that is its own doing.
  assert.deepEqual(open, { a: true, b: false });
  assert.deepEqual(state.riders.map((rider) => [rider.x, rider.y, rider.alive]), [[0, 0, true], [1, 0, true], [1, 1, false]]);
});

await check('an autopilot that makes an evade does not turn into something it can see', async () => {
  const rng = seeded(11);
  for (const difficulty of ['easy', 'normal', 'hard']) {
    for (let i = 0; i < 40; i++) {
      const state = cutOff();
      state.riders[0].difficulty = difficulty;
      let picked = null;
      await resolveRound(state, { a: { gear: 3, boost: true }, b: { gear: 3 } }, {
        check: () => true,
        choose: (rider, cause, ctx) => {
          picked = pickEvade(state, rider, ctx, { rng });
          return picked;
        },
      });
      assert.notEqual(picked, 'left', `${difficulty} turned into the arena wall`);
      assert.equal(state.riders[0].alive, true);
    }
  }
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
    // The more of its move a bike still had to make, the less often it gets out of the way.
    await resolveRound(state, orders, {
      check: (rider, cause, ctx) => ({ passed: rng() < 0.75 - (0.08 * ctx.spaces), total: Math.floor(rng() * 20) }),
      choose: (rider, cause, ctx) => pickEvade(state, rider, ctx, { rng }),
      rng,
    });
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
