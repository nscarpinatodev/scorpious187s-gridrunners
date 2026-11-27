/**
 * Arenas: sizes, colour schemes, barrier layouts and starting grids.
 *
 * Pure, like the engine, so layouts and start lines can be checked under Node.
 * Spaces are `[x, y]` on a `cols` x `rows` board, or the cell number
 * `y * cols + x` in lists.
 */

export const SIZES = Object.freeze({
  small: { cols: 24, rows: 16 },
  medium: { cols: 32, rows: 22 },
  large: { cols: 40, rows: 28 },
});

/**
 * Colour schemes for a generated arena: a dark floor under glowing lines.
 *   floor  the scene's background          panel  the arena floor itself
 *   line   grid lines                      glow   the bright lines and the border
 *   block  the face of a barrier           edge   a barrier's lit rim
 */
export const PALETTES = Object.freeze({
  circuit: { floor: '#03060c', panel: '#060d17', line: '#1fb6ff', glow: '#8eecff', block: '#0c2233', edge: '#c8f6ff' },
  ember: { floor: '#0a0503', panel: '#140a06', line: '#ff7a1f', glow: '#ffc27a', block: '#2b1408', edge: '#ffe2c2' },
  violet: { floor: '#06040e', panel: '#0d0819', line: '#a45bff', glow: '#e0b8ff', block: '#1d1033', edge: '#f1e0ff' },
  mono: { floor: '#050607', panel: '#0b0d10', line: '#cfd8dc', glow: '#ffffff', block: '#1c2126', edge: '#ffffff' },
});

export const LAYOUTS = Object.freeze(['open', 'pillars', 'cross', 'scatter', 'random']);

/** One colour a team; riders on a team wear shades of it. */
export const TEAM_COLORS = Object.freeze(['#3fd8ff', '#ff9a2e', '#b6ff3c', '#ff4fd8']);

/** One colour a rider when it is everyone for themselves. */
export const RIDER_COLORS = Object.freeze([
  '#3fd8ff', '#ff9a2e', '#b6ff3c', '#ff4fd8', '#ffe14a', '#ff5a4a', '#a98bff', '#f2f6ff',
]);

/** Spaces along every side that a layout leaves clear, so there is room to start. */
const MARGIN = 5;

/** The same for the random layout, which is let closer to the walls. Start lines are 2 in. */
export const RANDOM_MARGIN = 4;

/** Is all of a board's open floor in one piece? `taken` holds the barrier cell numbers. */
export function floorInOnePiece(cols, rows, taken) {
  const open = (cols * rows) - taken.size;
  let start = 0;
  while (taken.has(start)) start += 1;
  const seen = new Set([start]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    const x = cell % cols;
    const y = (cell - x) / cols;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = x + dx;
      const ny = y + dy;
      if ((nx < 0) || (ny < 0) || (nx >= cols) || (ny >= rows)) continue;
      const next = (ny * cols) + nx;
      if (taken.has(next) || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen.size === open;
}

/**
 * A layout made up as it goes: bars, blocks, corners, crosses and zigzags of
 * random size, dropped at random until a random share of the floor (7 to 16
 * in every 100 spaces away from the walls) is barrier. Nothing about it is
 * mirrored, so one side may well get the better floor.
 *
 * Two things are promised whatever comes out: the start lines along the walls
 * are clear, and the open floor is all in one piece, so no bike is shut in
 * before the match begins.
 */
function randomLayout(cols, rows, rng) {
  const taken = new Set();
  const pick = (count) => Math.floor(rng() * count);
  const span = (low, high) => low + pick(high - low + 1);
  const line = (length) => Array.from({ length }, (_, index) => index);
  const inside = (x, y) => (x >= RANDOM_MARGIN) && (y >= RANDOM_MARGIN)
    && (x < cols - RANDOM_MARGIN) && (y < rows - RANDOM_MARGIN);

  const shapes = [
    // A bar.
    () => {
      const flat = rng() < 0.5;
      return line(span(2, 7)).map((i) => (flat ? [i, 0] : [0, i]));
    },
    // A block.
    () => {
      const w = span(1, 3);
      const h = span(1, 3);
      return line(w * h).map((i) => [i % w, Math.floor(i / w)]);
    },
    // A corner.
    () => {
      const sx = rng() < 0.5 ? 1 : -1;
      const sy = rng() < 0.5 ? 1 : -1;
      return [...line(span(2, 4)).map((i) => [i * sx, 0]), ...line(span(2, 4)).slice(1).map((j) => [0, j * sy])];
    },
    // A cross.
    () => {
      const out = [[0, 0]];
      for (let i = 1; i <= span(1, 2); i++) out.push([i, 0], [-i, 0], [0, i], [0, -i]);
      return out;
    },
    // A zigzag.
    () => {
      const length = span(2, 3);
      const flat = rng() < 0.5;
      const cells = [...line(length).map((i) => [i, 0]), ...line(length).map((i) => [length - 1 + i, 1])];
      return flat ? cells : cells.map(([x, y]) => [y, x]);
    },
  ];

  const floor = (cols - (2 * RANDOM_MARGIN)) * (rows - (2 * RANDOM_MARGIN));
  const target = Math.round(floor * (0.07 + (rng() * 0.09)));
  for (let tries = 0; (tries < 800) && (taken.size < target); tries++) {
    const ox = span(RANDOM_MARGIN, cols - RANDOM_MARGIN - 1);
    const oy = span(RANDOM_MARGIN, rows - RANDOM_MARGIN - 1);
    const shape = shapes[pick(shapes.length)]().map(([dx, dy]) => [ox + dx, oy + dy]);
    if (shape.some(([x, y]) => !inside(x, y) || taken.has((y * cols) + x))) continue;
    for (const [x, y] of shape) taken.add((y * cols) + x);
    // A shape that would shut part of the floor off is taken back out.
    if (!floorInOnePiece(cols, rows, taken)) for (const [x, y] of shape) taken.delete((y * cols) + x);
  }
  return taken;
}

/**
 * The barrier spaces of a layout.
 * @param {string} layout             One of LAYOUTS
 * @param {number} cols
 * @param {number} rows
 * @param {() => number} [rng]        'scatter' and 'random' use it
 * @returns {number[]} Cell numbers, ascending.
 */
export function layoutCells(layout, cols, rows, rng = Math.random) {
  const cells = new Set();
  const add = (x, y) => {
    if ((x < MARGIN) || (y < MARGIN) || (x >= cols - MARGIN) || (y >= rows - MARGIN)) return;
    cells.add((y * cols) + x);
  };
  const block = (x, y, w = 2, h = 2) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) add(x + i, y + j);
  };

  if (layout === 'pillars') {
    const xs = [Math.round(cols / 3) - 1, Math.round((cols * 2) / 3) - 1];
    const ys = [Math.round(rows / 3) - 1, Math.round((rows * 2) / 3) - 1];
    for (const x of xs) for (const y of ys) block(x, y);
    block(Math.floor(cols / 2) - 1, Math.floor(rows / 2) - 1);
  } else if (layout === 'cross') {
    const cx = Math.floor(cols / 2);
    const cy = Math.floor(rows / 2);
    const armX = Math.floor(cols / 6);
    const armY = Math.floor(rows / 5);
    for (let x = cx - armX; x < cx + armX; x++) block(x, cy - 1, 1, 2);
    for (let y = cy - armY; y < cy + armY; y++) block(cx - 1, y, 2, 1);
  } else if (layout === 'scatter') {
    // Thrown at random over one half and mirrored through the middle, so no side starts with the better floor.
    const count = Math.max(3, Math.round((cols * rows) / 90));
    for (let n = 0; n < count; n++) {
      const x = MARGIN + Math.floor(rng() * ((cols / 2) - MARGIN));
      const y = MARGIN + Math.floor(rng() * (rows - (2 * MARGIN)));
      const wide = rng() < 0.5;
      const w = wide ? 2 : 1;
      const h = wide ? 1 : 2;
      block(x, y, w, h);
      block(cols - x - w, rows - y - h, w, h);
    }
  } else if (layout === 'random') {
    for (const cell of randomLayout(cols, rows, rng)) cells.add(cell);
  }
  return [...cells].sort((a, b) => a - b);
}

/**
 * Where each rider starts and which way it faces.
 *
 * Teams line up along a side each (west, east, north, south) facing in. With
 * everyone for themselves the riders are dealt round the sides in turn, so two
 * riders start face to face and four start from all four walls.
 *
 * @param {number} cols
 * @param {number} rows
 * @param {string[][]} groups     Rider ids, one list per side. Up to four lists
 *                                are given a side each; with more, they are
 *                                dealt round the sides in turn.
 * @param {number[]} [blocked]    Barrier cell numbers to keep off
 * @returns {Map<string, {x: number, y: number, dir: number}>}
 */
export function startGrid(cols, rows, groups, blocked = []) {
  const sides = [[], [], [], []];
  groups.forEach((group, index) => sides[index % 4].push(...group));
  const taken = new Set(blocked);
  const inset = 2;
  const out = new Map();

  sides.forEach((ids, side) => {
    const along = side < 2 ? rows : cols;
    ids.forEach((id, index) => {
      let at = Math.round(((index + 1) * along) / (ids.length + 1) - 0.5);
      const spot = (t) => {
        if (side === 0) return { x: inset, y: t, dir: 1 };
        if (side === 1) return { x: cols - 1 - inset, y: t, dir: 3 };
        if (side === 2) return { x: t, y: inset, dir: 2 };
        return { x: t, y: rows - 1 - inset, dir: 0 };
      };
      // Step along the side until the space is free: out one way, then the other.
      for (let step = 0; step < along; step++) {
        const t = at + ((step % 2) ? -Math.ceil(step / 2) : Math.ceil(step / 2));
        if ((t < 1) || (t >= along - 1)) continue;
        const { x, y } = spot(t);
        if (!taken.has((y * cols) + x)) {
          at = t;
          break;
        }
      }
      const place = spot(at);
      taken.add((place.y * cols) + place.x);
      out.set(id, place);
    });
  });
  return out;
}

/** Mix a `#rrggbb` colour towards white; 0 leaves it alone, 1 is white. */
export function lighten(hex, amount) {
  const n = Number.parseInt(hex.slice(1), 16);
  const mix = (v) => Math.round(v + ((255 - v) * amount));
  const [r, g, b] = [mix(n >> 16), mix((n >> 8) & 255), mix(n & 255)];
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/**
 * The colour a rider wears by default.
 * @param {'teams'|'ffa'} mode
 * @param {number} riderIndex     Its place among all riders
 * @param {number} teamIndex      Its team's place among the teams
 * @param {number} indexInTeam    Its place on its team
 */
export function riderColor(mode, riderIndex, teamIndex = 0, indexInTeam = 0) {
  if (mode !== 'teams') return RIDER_COLORS[riderIndex % RIDER_COLORS.length];
  const base = TEAM_COLORS[teamIndex % TEAM_COLORS.length];
  return lighten(base, [0, 0.4, 0.2, 0.6][indexInTeam % 4]);
}
