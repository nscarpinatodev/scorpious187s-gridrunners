/**
 * Gridrunners rules engine.
 *
 * Pure: no Foundry globals, nothing asynchronous except the evade check and
 * choice the caller supplies. The whole match is one plain object that survives a trip
 * through JSON, so it can live in a scene flag and be checked under Node
 * (see tools/check.mjs).
 *
 * The arena is a `cols` x `rows` board of spaces. A space is `[x, y]` with x
 * across and y down, or the single number `y * cols + x` where a list of them
 * is stored. Headings: 0 north, 1 east, 2 south, 3 west.
 */

/** Unit steps for the four headings, as [dx, dy]. */
export const DIRS = Object.freeze([[0, -1], [1, 0], [0, 1], [-1, 0]]);

/** Spaces a boost adds to one round's move. */
export const BOOST_SPACES = 2;

export const DIFFICULTIES = Object.freeze(['easy', 'normal', 'hard']);

export const DEFAULT_RULES = Object.freeze({
  /** Spaces of trail a bike keeps behind it; 0 keeps all of it. */
  trail: 0,
  /** What happens to a wrecked rider's trail: 'vanish' or 'stay'. */
  wreck: 'vanish',
  /** Seconds a round waits for orders; 0 waits for ever. */
  timer: 30,
  /**
   * May a rider roll to evade when another bike cuts it off? 'off', 'once'
   * (one try a match) or 'many' (a try every time). Only something another
   * bike did this round can be evaded: see `resolveRound`. The key is `swerve`
   * because that is what matches already saved call it.
   */
  swerve: 'many',
  /** Is a piloting check rolled for every rider at the start of each round, for spare spaces? */
  surge: true,
  /**
   * Call the match once no bike can reach an opposing bike, by working out
   * who would be left running (see `sealedOutcome`). Without it a walled-off
   * match is a slow crawl to see who fills their own floor last. Ignored
   * while trails fade, because a faded trail is no wall.
   */
  sealed: true,
});

const OPEN = -1;
const BARRIER = -2;

/* -------------------------------------------- */
/*  Building a match                            */
/* -------------------------------------------- */

/**
 * @param {object} setup
 * @param {number} setup.cols
 * @param {number} setup.rows
 * @param {number[]} [setup.blocked]  Spaces nothing can enter, as cell numbers.
 * @param {number[]} [setup.walls]    Blocked crossings between neighbours, as `edgeKey`s.
 * @param {object[]} setup.riders     `{id, name, team, color, x, y, dir, maxGear?, energy?, swerves?, pilot?, difficulty?}`
 * @param {object} [setup.rules]
 * @returns {object} The match state.
 */
export function createMatch({ cols, rows, blocked = [], walls = [], riders, rules = {} }) {
  const merged = { ...DEFAULT_RULES, ...rules };
  return {
    v: 1,
    cols,
    rows,
    blocked: [...blocked],
    walls: [...walls],
    rules: merged,
    round: 1,
    phase: 'plan',
    winner: null,
    riders: riders.map((rider) => ({
      id: rider.id,
      name: rider.name ?? rider.id,
      team: rider.team ?? rider.id,
      color: rider.color ?? '#ffffff',
      x: rider.x,
      y: rider.y,
      dir: rider.dir ?? 1,
      gear: 1,
      maxGear: rider.maxGear ?? 3,
      energy: rider.energy ?? 3,
      maxEnergy: rider.energy ?? 3,
      /** Evade checks rolled so far this match. */
      swerved: 0,
      /** Spare spaces this round's piloting check gave: the rider may use any of them. */
      surge: 0,
      /** Spaces the rider set out to cover in the round before this one: how fast it was going. */
      last: 0,
      alive: true,
      pilot: rider.pilot ?? 'player',
      difficulty: rider.difficulty ?? 'normal',
      path: [[rider.x, rider.y]],
    })),
  };
}

/** The swerve rule in force; older matches stored it as true or false. */
export function swerveRule(state) {
  const rule = state.rules.swerve;
  if (rule === true) return 'once';
  return ['once', 'many'].includes(rule) ? rule : 'off';
}

/** May this rider still roll to evade? */
export function canSwerve(state, rider) {
  const rule = swerveRule(state);
  return (rule === 'many') || ((rule === 'once') && !(rider.swerved > 0));
}

/** Spaces an order covers. */
export function orderSpaces(order) {
  return order.gear + (order.boost ? BOOST_SPACES : 0) + (order.surge || 0);
}

/**
 * The crossing between a space and its neighbour in a heading, as one number
 * that is the same from either side.
 */
export function edgeKey(cols, x, y, dir) {
  if (dir === 1) return ((y * cols) + x) * 2;
  if (dir === 3) return ((y * cols) + x - 1) * 2;
  if (dir === 2) return (((y * cols) + x) * 2) + 1;
  return ((((y - 1) * cols) + x) * 2) + 1;
}

/** A board to test moves against: who or what is in each space, and the walls. */
export function boardOf(state) {
  const cells = new Int16Array(state.cols * state.rows).fill(OPEN);
  for (const cell of state.blocked) cells[cell] = BARRIER;
  state.riders.forEach((rider, index) => {
    for (const [x, y] of rider.path) cells[(y * state.cols) + x] = index;
  });
  return { cells, walls: new Set(state.walls), cols: state.cols, rows: state.rows };
}

/**
 * What stops a bike leaving a space in a heading, if anything.
 * @returns {null|{kind: 'edge'|'wall'|'barrier'|'trail', rider?: number}}
 */
function obstacle(board, x, y, dir) {
  const [dx, dy] = DIRS[dir];
  const nx = x + dx;
  const ny = y + dy;
  if ((nx < 0) || (ny < 0) || (nx >= board.cols) || (ny >= board.rows)) return { kind: 'edge' };
  if (board.walls.has(edgeKey(board.cols, x, y, dir))) return { kind: 'wall' };
  const held = board.cells[(ny * board.cols) + nx];
  if (held === BARRIER) return { kind: 'barrier' };
  if (held >= 0) return { kind: 'trail', rider: held };
  return null;
}

/* -------------------------------------------- */
/*  Orders                                      */
/* -------------------------------------------- */

/** The order a rider gets when none arrives: straight on, same gear. */
export function defaultOrder(rider) {
  return { steer: 0, gear: rider.gear, boost: false, surge: 0 };
}

/** Bring an order inside what the rider may do this round. */
export function normalizeOrder(rider, order) {
  const wanted = order ?? {};
  const steer = [-1, 0, 1].includes(wanted.steer) ? wanted.steer : 0;
  const low = Math.max(1, rider.gear - 1);
  const high = Math.min(rider.maxGear, rider.gear + 1);
  const gear = Math.min(high, Math.max(low, Math.round(Number(wanted.gear) || rider.gear)));
  const surge = Math.min(rider.surge || 0, Math.max(0, Math.round(Number(wanted.surge) || 0)));
  return { steer, gear, boost: !!wanted.boost && (rider.energy > 0), surge };
}

/** The gears a rider may pick this round, lowest first. */
export function gearChoices(rider) {
  const out = [];
  for (let gear = Math.max(1, rider.gear - 1); gear <= Math.min(rider.maxGear, rider.gear + 1); gear++) out.push(gear);
  return out;
}

/**
 * The spaces an order would take a rider through on the board as it stands.
 * @returns {{dir: number, cells: number[][], hit: number, cause: object|null}}
 *   `hit` is the index in `cells` of the space that cannot be entered, or -1.
 */
export function planCells(state, rider, order, board = boardOf(state)) {
  const normal = normalizeOrder(rider, order);
  const dir = (rider.dir + normal.steer + 4) % 4;
  const [dx, dy] = DIRS[dir];
  const cells = [];
  let { x, y } = rider;
  for (let step = 0; step < orderSpaces(normal); step++) {
    const cause = obstacle(board, x, y, dir);
    x += dx;
    y += dy;
    cells.push([x, y]);
    if (cause) return { dir, cells, hit: step, cause };
  }
  return { dir, cells, hit: -1, cause: null };
}

/**
 * Spaces a rider could be in after this round, boost left aside. Each is
 * `[x, y, tick]`, the tick being the one on which the bike would enter it.
 */
export function reachCells(state, rider, board = boardOf(state)) {
  const out = [];
  const reach = Math.min(rider.maxGear, rider.gear + 1) + (rider.surge || 0);
  for (const steer of [-1, 0, 1]) {
    const dir = (rider.dir + steer + 4) % 4;
    const [dx, dy] = DIRS[dir];
    let { x, y } = rider;
    for (let step = 1; step <= reach; step++) {
      if (obstacle(board, x, y, dir)) break;
      x += dx;
      y += dy;
      out.push([x, y, step]);
    }
  }
  return out;
}

/* -------------------------------------------- */
/*  Running a round                             */
/* -------------------------------------------- */

/** The two ways a bike can turn out of trouble, with the steer each is. */
export const EVADE_TURNS = Object.freeze({ left: -1, right: 1 });

/**
 * Where a turn would take a bike over the spaces it has left, on a board as
 * it stands. `cells` are the spaces in order; `hit` is the index of the one
 * that cannot be entered, or -1 if the whole run is clear.
 */
function runFrom(board, rider, dir, spaces) {
  const [dx, dy] = DIRS[dir];
  const cells = [];
  let { x, y } = rider;
  for (let step = 0; step < spaces; step++) {
    const cause = obstacle(board, x, y, dir);
    x += dx;
    y += dy;
    cells.push([x, y]);
    if (cause) return { dir, cells, hit: step };
  }
  return { dir, cells, hit: -1 };
}

/**
 * Run one round. Every living rider moves one space per tick for as many
 * ticks as it has spaces to cover, and each tick is judged against the board
 * as it stood when the tick began.
 *
 * Evading. A rider is committed to its move, so a wall, a barrier or a trail
 * that was there when the round began is the rider's own doing and simply
 * wrecks the bike. What a rider could not have seen is what another bike does
 * in the same round, and that is what can be evaded:
 *
 *   Cut off   A trail laid across the rider's path since the round began. The
 *             rider makes a check. Made, it picks a way out: stop where it
 *             is, or turn left or right and finish its move that way. Failed,
 *             it wrecks.
 *
 *   Head-on   Two bikes (or more) after the same open space on the same tick.
 *             The bike going fastest this round gets there first: it has the
 *             right of way, makes no check and rides through. Every other
 *             bike makes a check; made, it picks a way out, and failed, it
 *             wrecks, whatever the others do, because it cannot know what
 *             they will do.
 *             If the fastest are going the same speed, nobody gets there
 *             first and all of them check. If only one makes it, it picks a
 *             way out. If more than one does, one of them has the right of
 *             way and rides through, and the rest pick a way out: the one
 *             that was going faster the round before, or failing that the
 *             one with the higher check, or failing that a roll-off.
 *
 * How hard a check is, is the caller's business. What it is given to work it
 * out is `spaces`: the spaces the rider still had to cover when it was cut
 * off, which is the spaces it set out to cover less the clear ones it got.
 * The more of its move was still to come, the less time it had to react.
 *
 * A turn is only on offer if the space beside the bike is free this tick.
 *
 * Mutates `state`, tick by tick: when `check` or `choose` is called the riders
 * are where they have got to so far. The caller decides when the round counter
 * moves on (see `endRound`).
 *
 * @param {object} state
 * @param {Record<string, object>} orders   Order by rider id; missing ones get `defaultOrder`.
 * @param {object} [options]
 * @param {(rider: object, cause: object, ctx: object) => boolean|object|Promise<boolean|object>} [options.check]
 *   A rider who may still evade has been cut off: does it make its check?
 *   `cause` is `{kind: 'trail', rider}` or `{kind: 'head-on', others}`. `ctx`
 *   is `{tick, spaces, speed, events}`: the spaces it still has to cover, the
 *   spaces it set out to cover, and what has happened in the round so far.
 *   Answer false, true, or `{passed, total, keepGear}`: `total` is what the
 *   check came to, used to settle a right of way; `keepGear` lets a stop keep
 *   its gear. `rider.swerved` says how many checks it has had before.
 *   Without it nobody evades.
 * @param {(rider: object, cause: object, ctx: object) => string|Promise<string>} [options.choose]
 *   A rider has made its check and has to get out of the way. `ctx` is
 *   `{tick, spaces, ways: {left, right}, events}`: for each turn either null
 *   (not open) or `{dir, cells, hit}`, where the turn would take the bike on
 *   the board as it stands. Answer 'stop', 'left' or 'right'; a turn that is
 *   not open is a stop, and so is having nobody to ask. A stop drops the bike
 *   to first gear unless the check said `keepGear`; a turn keeps its gear.
 * @param {() => number} [options.rng]   For the roll-off.
 * @returns {Promise<{moves: object, events: object[], ticks: number}>}
 *   `moves[id]` is `{from, dir, cells}`: the spaces actually entered (`dir` is
 *   the heading the bike set off in). `events`, in order, are
 *   `{type: 'wreck', tick, id, cause, other?, at, rolled}`,
 *   `{type: 'swerve', tick, id, cause, other?, at, choice, kept}` for a made
 *   evade, and `{type: 'way', tick, id, by}` for a bike given the right of way
 *   in a head-on, `by` being 'speed', 'last', 'roll' or 'rolloff'.
 */
export async function resolveRound(state, orders = {}, { check = null, choose = null, rng = Math.random } = {}) {
  const board = boardOf(state);
  const moves = {};
  const events = [];
  const left = new Map();
  /** Spaces each rider set out to cover this round. */
  const speed = new Map();
  /** Spaces entered since the round began: a trail found there was not there to be seen. */
  const fresh = new Set();
  const live = state.riders.filter((rider) => rider.alive);

  for (const rider of live) {
    const order = normalizeOrder(rider, orders[rider.id] ?? defaultOrder(rider));
    rider.dir = (rider.dir + order.steer + 4) % 4;
    rider.gear = order.gear;
    if (order.boost) rider.energy -= 1;
    left.set(rider, orderSpaces(order));
    speed.set(rider, orderSpaces(order));
    moves[rider.id] = { from: [rider.x, rider.y], dir: rider.dir, cells: [], boost: order.boost, surge: order.surge };
  }

  let ticks = 0;
  const most = Math.max(0, ...left.values());
  for (let tick = 1; tick <= most; tick++) {
    const movers = live.filter((rider) => rider.alive && (left.get(rider) > 0));
    if (!movers.length) break;
    ticks = tick;

    const plans = movers.map((rider) => {
      const [dx, dy] = DIRS[rider.dir];
      return { rider, tx: rider.x + dx, ty: rider.y + dy, cause: obstacle(board, rider.x, rider.y, rider.dir) };
    });
    const cellOf = (plan) => (plan.ty * state.cols) + plan.tx;

    // Two bikes after the same open space meet head-on.
    const wanting = new Map();
    for (const plan of plans) {
      if (plan.cause) continue;
      const cell = cellOf(plan);
      if (!wanting.has(cell)) wanting.set(cell, []);
      wanting.get(cell).push(plan);
    }
    const headOns = [...wanting.values()].filter((group) => group.length > 1);
    for (const group of headOns) {
      for (const plan of group) {
        plan.cause = { kind: 'head-on', others: group.filter((other) => other !== plan).map((other) => other.rider.id) };
      }
    }

    /** Spaces evading bikes have turned into this tick: not open to the next one. */
    const turnedInto = new Set();
    const mayCheck = (plan) => !!check && canSwerve(state, plan.rider);
    const runCheck = async (plan) => {
      const { rider } = plan;
      const answer = await check(rider, plan.cause, { tick, spaces: left.get(rider), speed: speed.get(rider), events });
      rider.swerved = (rider.swerved || 0) + 1;
      plan.rolled = true;
      plan.passed = (answer === true) || !!answer?.passed;
      plan.total = Number(answer?.total) || 0;
      plan.keepGear = !!answer?.keepGear;
    };
    const runChoice = async (plan) => {
      const { rider } = plan;
      const ways = {};
      for (const [name, steer] of Object.entries(EVADE_TURNS)) {
        const dir = (rider.dir + steer + 4) % 4;
        const cell = ((rider.y + DIRS[dir][1]) * state.cols) + rider.x + DIRS[dir][0];
        const open = !obstacle(board, rider.x, rider.y, dir) && !wanting.has(cell) && !turnedInto.has(cell);
        ways[name] = open ? runFrom(board, rider, dir, left.get(rider)) : null;
      }
      const said = choose ? await choose(rider, plan.cause, { tick, spaces: left.get(rider), ways, events }) : 'stop';
      plan.saved = true;
      plan.choice = ways[said] ? said : 'stop';
      plan.was = plan.cause.kind;
      plan.other = plan.cause.kind === 'trail' ? state.riders[plan.cause.rider].id : plan.cause.others?.[0];
      if (plan.choice === 'stop') return;
      plan.turn = ways[plan.choice].dir;
      plan.tx = rider.x + DIRS[plan.turn][0];
      plan.ty = rider.y + DIRS[plan.turn][1];
      turnedInto.add(cellOf(plan));
    };

    // Cut off by a trail another bike has laid since the round began: one check, and a way out if it is made.
    for (const plan of plans) {
      const cutOff = (plan.cause?.kind === 'trail') && (state.riders[plan.cause.rider] !== plan.rider) && fresh.has(cellOf(plan));
      if (!cutOff || !mayCheck(plan)) continue;
      await runCheck(plan);
      if (plan.passed) await runChoice(plan);
    }

    // Head-ons: the bike that gets there first rides through, and the rest have to get out of its way.
    for (const group of headOns) {
      const fastest = Math.max(...group.map((plan) => speed.get(plan.rider)));
      const leaders = group.filter((plan) => speed.get(plan.rider) === fastest);
      let through = leaders.length === 1 ? leaders[0] : null;
      let by = 'speed';
      for (const plan of group) if ((plan !== through) && mayCheck(plan)) await runCheck(plan);
      let evading = group.filter((plan) => plan.passed);

      // Nobody got there first, and more than one bike kept control: one of them has the right of way.
      if (!through && (evading.length > 1)) {
        const rank = (plan) => [speed.get(plan.rider), plan.rider.last || 0, plan.total];
        const compare = (a, b) => {
          const [x, y] = [rank(a), rank(b)];
          const at = x.findIndex((value, index) => value !== y[index]);
          return at < 0 ? 0 : y[at] - x[at];
        };
        evading.sort(compare);
        const level = evading.filter((plan) => compare(plan, evading[0]) === 0);
        if (level.length > 1) {
          through = level[Math.floor(rng() * level.length)];
          by = 'rolloff';
        } else {
          through = evading[0];
          const [x, y] = [rank(evading[0]), rank(evading[1])];
          by = ['speed', 'last', 'roll'][x.findIndex((value, index) => value !== y[index])];
        }
        evading = evading.filter((plan) => plan !== through);
      }
      if (through) {
        through.cause = null;
        events.push({ type: 'way', tick, id: through.rider.id, by });
      }
      for (const plan of evading) await runChoice(plan);
    }

    for (const plan of plans) {
      const { rider } = plan;
      left.set(rider, left.get(rider) - 1);

      if (plan.saved) {
        events.push({
          type: 'swerve',
          tick,
          id: rider.id,
          cause: plan.was,
          other: plan.other,
          at: [rider.x, rider.y],
          choice: plan.choice,
          kept: (plan.choice !== 'stop') || plan.keepGear,
        });
        if (plan.choice === 'stop') {
          left.set(rider, 0);
          if (!plan.keepGear) rider.gear = 1;
          continue;
        }
        rider.dir = plan.turn;
      } else if (plan.cause) {
        const at = [(rider.x + plan.tx) / 2, (rider.y + plan.ty) / 2];
        const other = plan.cause.kind === 'trail' ? state.riders[plan.cause.rider].id : plan.cause.others?.[0];
        rider.alive = false;
        left.set(rider, 0);
        events.push({ type: 'wreck', tick, id: rider.id, cause: plan.cause.kind, other, at, rolled: !!plan.rolled });
        continue;
      }
      rider.x = plan.tx;
      rider.y = plan.ty;
      rider.path.push([rider.x, rider.y]);
      board.cells[cellOf(plan)] = state.riders.indexOf(rider);
      fresh.add(cellOf(plan));
      moves[rider.id].cells.push([rider.x, rider.y]);
      if (state.rules.trail > 0) {
        while (rider.path.length > state.rules.trail + 1) {
          const [x, y] = rider.path.shift();
          board.cells[(y * state.cols) + x] = OPEN;
        }
      }
    }

    // Wrecked trails go once the tick is settled, so nobody slips through one mid-tick.
    for (const plan of plans) {
      const { rider } = plan;
      if (rider.alive || !rider.path.length || (state.rules.wreck !== 'vanish')) continue;
      for (const [x, y] of rider.path) board.cells[(y * state.cols) + x] = OPEN;
      rider.path = [];
    }
  }

  for (const rider of state.riders) {
    // Spare spaces are for the round they were rolled for.
    rider.surge = 0;
    // How fast it was going, for a right of way next round.
    if (speed.has(rider)) rider.last = speed.get(rider);
  }
  return { moves, events, ticks };
}

/** Every open space a bike could still get to from where it is, as cell numbers. */
function openFloor(board, rider) {
  const { cols, rows } = board;
  const seen = new Set();
  const queue = [[rider.x, rider.y]];
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    for (let dir = 0; dir < 4; dir++) {
      const nx = x + DIRS[dir][0];
      const ny = y + DIRS[dir][1];
      if ((nx < 0) || (ny < 0) || (nx >= cols) || (ny >= rows)) continue;
      const cell = (ny * cols) + nx;
      if (seen.has(cell) || (board.cells[cell] !== OPEN)) continue;
      if (board.walls.has(edgeKey(cols, x, y, dir))) continue;
      seen.add(cell);
      queue.push([nx, ny]);
    }
  }
  return seen;
}

/**
 * Every pocket of open floor on a board: `label[cell]` is the number of the
 * pocket an open space belongs to (-1 for a space that is not open), and
 * `sizes[n]` is how many spaces pocket n has.
 */
function pocketsOf(board) {
  const { cols, rows } = board;
  const label = new Int32Array(cols * rows).fill(-1);
  const sizes = [];
  for (let start = 0; start < label.length; start++) {
    if ((board.cells[start] !== OPEN) || (label[start] !== -1)) continue;
    const id = sizes.length;
    const queue = [start];
    label[start] = id;
    for (let head = 0; head < queue.length; head++) {
      const cell = queue[head];
      const x = cell % cols;
      const y = (cell - x) / cols;
      for (let dir = 0; dir < 4; dir++) {
        const nx = x + DIRS[dir][0];
        const ny = y + DIRS[dir][1];
        if ((nx < 0) || (ny < 0) || (nx >= cols) || (ny >= rows)) continue;
        const next = (ny * cols) + nx;
        if ((board.cells[next] !== OPEN) || (label[next] !== -1)) continue;
        if (board.walls.has(edgeKey(cols, x, y, dir))) continue;
        label[next] = id;
        queue.push(next);
      }
    }
    sizes.push(queue.length);
  }
  return { label, sizes };
}

/** The open spaces a bike could move into next, as cell numbers. */
function waysOut(board, rider) {
  const out = [];
  for (let dir = 0; dir < 4; dir++) {
    const nx = rider.x + DIRS[dir][0];
    const ny = rider.y + DIRS[dir][1];
    if ((nx < 0) || (ny < 0) || (nx >= board.cols) || (ny >= board.rows)) continue;
    const cell = (ny * board.cols) + nx;
    if ((board.cells[cell] !== OPEN) || board.walls.has(edgeKey(board.cols, rider.x, rider.y, dir))) continue;
    out.push(cell);
  }
  return out;
}

/**
 * Rule on a match whose sides are walled off from each other, by playing the
 * rest of it out.
 *
 * The sides are walled off only if no pocket of open floor can be entered by
 * bikes of two sides. A bike standing between two pockets can enter either,
 * so both count for that test.
 *
 * Floor is not pooled: a bike can only use the floor it can reach itself, and
 * a bike between two pockets can only take one of them, so it is given the
 * bigger. Each bike is then credited with one more round for every open space
 * in its pocket (bikes sharing a pocket split it). The bike that runs out
 * first wrecks. If wrecked trails vanish, its trail goes and whatever that
 * opens is added to the floor of the bikes beside it, and the count goes on.
 * The side with the last bike running wins.
 *
 * That is a best case for every bike: it assumes each can use all of its
 * floor. It is the same assumption for everyone, which is what makes it fair
 * as a ruling.
 *
 * @returns {null|{winner: string, lasts: Record<string, number>}}
 *   Null while opposing bikes can still reach the same floor, or would again
 *   once a trail has vanished: then there is a race still to be run, and the
 *   match plays on. `lasts` is how many more rounds each bike was good for, by
 *   rider id; `winner` is a team, or 'draw'.
 */
export function sealedOutcome(state) {
  const board = boardOf(state);
  let alive = state.riders.filter((rider) => rider.alive);
  const used = new Map(alive.map((rider) => [rider, 0]));
  /** A space of the pocket each bike has taken, once it has taken one. */
  const home = new Map();
  const lasts = {};
  let elapsed = 0;

  for (let guard = 0; guard <= state.riders.length; guard++) {
    const { label, sizes } = pocketsOf(board);

    // Which pockets could each bike be in? One it has taken already, or any it stands beside.
    const reach = new Map();
    const sides = new Map();
    for (const rider of alive) {
      const cells = home.has(rider) ? [home.get(rider)] : waysOut(board, rider);
      reach.set(rider, cells);
      for (const cell of cells) {
        if (!sides.has(label[cell])) sides.set(label[cell], new Set());
        sides.get(label[cell]).add(rider.team);
      }
    }
    // Opposing bikes able to enter the same pocket: nothing is settled by walls.
    for (const teams of sides.values()) if (teams.size > 1) return null;

    // Each bike takes the biggest pocket open to it.
    const pockets = new Map();
    const stuck = [];
    for (const rider of alive) {
      let best = null;
      for (const cell of reach.get(rider)) if ((best === null) || (sizes[label[cell]] > sizes[label[best]])) best = cell;
      if (best === null) {
        stuck.push(rider);
        continue;
      }
      home.set(rider, best);
      const id = label[best];
      if (!pockets.has(id)) pockets.set(id, { size: sizes[id], riders: [] });
      pockets.get(id).riders.push(rider);
    }
    const groups = [...pockets.values()];
    for (const pocket of groups) {
      const left = pocket.size - pocket.riders.reduce((sum, rider) => sum + used.get(rider), 0);
      pocket.rounds = Math.max(0, Math.floor(left / pocket.riders.length));
    }
    if (stuck.length) groups.push({ riders: stuck, rounds: 0 });

    const soonest = Math.min(...groups.map((pocket) => pocket.rounds));
    elapsed += soonest;
    for (const rider of alive) used.set(rider, used.get(rider) + soonest);
    const out = groups.filter((pocket) => pocket.rounds === soonest).flatMap((pocket) => pocket.riders);
    for (const rider of out) lasts[rider.id] = elapsed;
    alive = alive.filter((rider) => !out.includes(rider));

    const teams = new Set(alive.map((rider) => rider.team));
    if (teams.size <= 1) {
      for (const pocket of groups) {
        for (const rider of pocket.riders) if (alive.includes(rider)) lasts[rider.id] = elapsed + (pocket.rounds - soonest);
      }
      return { winner: teams.size ? [...teams][0] : 'draw', lasts };
    }
    // The trails of the bikes that just ran out go, if that is the rule, and the floor behind them opens.
    if (state.rules.wreck === 'vanish') {
      for (const rider of out) for (const [x, y] of rider.path) board.cells[(y * state.cols) + x] = OPEN;
    }
  }
  return null;
}

/**
 * Close a round: name a winner if only one team is left or, with the sealed
 * rule, if the sides are walled off and the rest can be ruled on; otherwise
 * move on to the next plan phase.
 * @returns {boolean} True when the match is over.
 */
export function endRound(state) {
  const teams = new Set(state.riders.filter((rider) => rider.alive).map((rider) => rider.team));
  if (teams.size <= 1) {
    state.phase = 'over';
    state.winner = teams.size ? [...teams][0] : 'draw';
    return true;
  }
  if (state.rules.sealed && !(state.rules.trail > 0)) {
    const outcome = sealedOutcome(state);
    if (outcome) {
      state.phase = 'over';
      // How many more rounds each bike was good for, by rider id.
      state.sealed = outcome.lasts;
      state.winner = outcome.winner;
      return true;
    }
  }
  state.round += 1;
  state.phase = 'plan';
  return false;
}

/* -------------------------------------------- */
/*  Autopilot                                   */
/* -------------------------------------------- */

/**
 * How each difficulty plays.
 *   noise      random points added to every option; a big number plays loosely
 *   territory  weight on how much open floor the move keeps for the rider
 *   threat     points lost per space another bike could reach first or at the
 *              same moment this round: a trail to hit, or a head-on
 *   lookahead  does it check the move leaves somewhere to go next round
 *   boost      'panic' boosts only to escape, 'smart' also to win ground
 *   gear       points per gear while there is floor to fight over, so a
 *              positive number likes speed
 *   crawl      does it slow down once it has floor to itself, to make it last
 */
const SKILL = Object.freeze({
  easy: { noise: 60, territory: 0.25, threat: 0, lookahead: false, boost: 'panic', gear: 2, crawl: false },
  normal: { noise: 10, territory: 1, threat: 45, lookahead: true, boost: 'panic', gear: 1.5, crawl: false },
  hard: { noise: 2, territory: 1, threat: 140, lookahead: true, boost: 'smart', gear: 1.5, crawl: true },
});

/**
 * Open spaces a rider would get to before any other bike, were it to end its
 * move at the end of `cells`. Ties go to the others.
 */
function territory(state, board, riderIndex, cells) {
  const { cols, rows } = state;
  const taken = board.cells.slice();
  for (const [x, y] of cells) taken[(y * cols) + x] = riderIndex;
  const owner = new Int8Array(cols * rows).fill(-1);
  const queue = [];
  state.riders.forEach((other, index) => {
    if (!other.alive || (index === riderIndex)) return;
    const cell = (other.y * cols) + other.x;
    owner[cell] = 1;
    queue.push(cell);
  });
  const [ex, ey] = cells[cells.length - 1];
  owner[(ey * cols) + ex] = 0;
  queue.push((ey * cols) + ex);

  let mine = 0;
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    const x = cell % cols;
    const y = (cell - x) / cols;
    for (let dir = 0; dir < 4; dir++) {
      const nx = x + DIRS[dir][0];
      const ny = y + DIRS[dir][1];
      if ((nx < 0) || (ny < 0) || (nx >= cols) || (ny >= rows)) continue;
      const next = (ny * cols) + nx;
      if ((taken[next] !== OPEN) || (owner[next] !== -1)) continue;
      if (board.walls.has(edgeKey(cols, x, y, dir))) continue;
      owner[next] = owner[cell];
      queue.push(next);
      if (owner[cell] === 0) mine += 1;
    }
  }
  return mine;
}

/** After making a move, is there any order next round that does not crash? */
function hasWayOn(state, board, riderIndex, rider, order, plan) {
  const cols = state.cols;
  const after = { ...board, cells: board.cells.slice() };
  for (const [x, y] of plan.cells) after.cells[(y * cols) + x] = riderIndex;
  const [x, y] = plan.cells[plan.cells.length - 1];
  const moved = { ...rider, x, y, dir: plan.dir, gear: order.gear };
  for (const steer of [-1, 0, 1]) {
    for (const gear of gearChoices(moved)) {
      if (planCells(state, moved, { steer, gear, boost: false }, after).hit < 0) return true;
    }
  }
  return false;
}

/**
 * Pick an order for a rider.
 * @param {object} state
 * @param {object} rider             One of `state.riders`
 * @param {object} [options]
 * @param {() => number} [options.rng]
 * @param {string} [options.difficulty]   Overrides the rider's own
 * @returns {{steer: number, gear: number, boost: boolean}}
 */
export function autopilot(state, rider, { rng = Math.random, difficulty } = {}) {
  const skill = SKILL[difficulty ?? rider.difficulty] ?? SKILL.normal;
  const board = boardOf(state);
  const riderIndex = state.riders.indexOf(rider);

  // The earliest tick on which any other bike could be in each space.
  const threat = new Map();
  if (skill.threat) {
    for (const other of state.riders) {
      if (!other.alive || (other === rider)) continue;
      for (const [x, y, tick] of reachCells(state, other, board)) {
        const cell = (y * state.cols) + x;
        if (!(threat.get(cell) <= tick)) threat.set(cell, tick);
      }
    }
  }

  // With floor to itself a bike that can afford to goes slowly: fewer spaces a round is more rounds.
  let gearWeight = skill.gear;
  if (skill.crawl) {
    const floor = openFloor(board, rider);
    const shared = state.riders.some((other) => other.alive && (other.team !== rider.team)
      && [...openFloor(board, other)].some((cell) => floor.has(cell)));
    if (!shared) gearWeight = -6;
  }

  let best = null;
  let bestScore = -Infinity;
  const consider = (order) => {
    const plan = planCells(state, rider, order, board);
    if (plan.hit >= 0) return;
    let score = (skill.territory * territory(state, board, riderIndex, plan.cells))
      + (gearWeight * (order.gear + order.surge)) + (rng() * skill.noise);
    plan.cells.forEach(([x, y], index) => {
      // Arriving after another bike could have means its trail or its nose is there.
      if (threat.get((y * state.cols) + x) <= index + 1) score -= skill.threat;
    });
    if (order.boost) score -= 12;
    if (skill.lookahead && !hasWayOn(state, board, riderIndex, rider, order, plan)) score -= 500;
    if (score > bestScore) {
      bestScore = score;
      best = order;
    }
  };

  const gears = gearChoices(rider);
  const surges = Array.from({ length: (rider.surge || 0) + 1 }, (_, spare) => spare);
  const each = (boost) => {
    for (const steer of [0, -1, 1]) {
      for (const gear of gears) for (const surge of surges) consider({ steer, gear, boost, surge });
    }
  };
  each(false);
  const cornered = (best === null) || (bestScore < -250);
  if ((rider.energy > 0) && (cornered || ((skill.boost === 'smart') && (bestScore < 25)))) each(true);
  // Nothing is safe: slow down and hope.
  return best ?? { steer: 0, gear: gears[0], boost: false, surge: 0 };
}

/**
 * What an autopilot does with an evade it has made: stop, or one of the turns
 * open to it. It takes whichever leaves it the most floor, and will not turn
 * into something it can see.
 *
 * @param {object} state    As it stands mid-round, when `choose` is asked
 * @param {object} rider
 * @param {{ways: {left: object|null, right: object|null}}} ctx   What `choose` was given
 * @param {object} [options]
 * @param {() => number} [options.rng]
 * @param {string} [options.difficulty]
 * @returns {'stop'|'left'|'right'}
 */
export function pickEvade(state, rider, ctx, { rng = Math.random, difficulty } = {}) {
  const skill = SKILL[difficulty ?? rider.difficulty] ?? SKILL.normal;
  const board = boardOf(state);
  const riderIndex = state.riders.indexOf(rider);

  // Stopped, the bike is in first gear next round and has to turn: is either side open?
  const stopped = { ...rider, gear: 1 };
  const canGoOn = [-1, 1].some((steer) => planCells(state, stopped, { steer, gear: 1 }, board).hit < 0);
  let best = 'stop';
  let bestScore = (skill.territory * territory(state, board, riderIndex, [[rider.x, rider.y]]))
    + (rng() * skill.noise) - (canGoOn ? 0 : 500);

  for (const name of Object.keys(EVADE_TURNS)) {
    const way = ctx?.ways?.[name];
    if (!way) continue;
    let score;
    if (way.hit >= 0) score = -1000;
    else {
      score = (skill.territory * territory(state, board, riderIndex, way.cells)) + (rng() * skill.noise);
      if (!hasWayOn(state, board, riderIndex, rider, { gear: rider.gear }, way)) score -= 500;
    }
    if (score > bestScore) {
      bestScore = score;
      best = name;
    }
  }
  return best;
}
