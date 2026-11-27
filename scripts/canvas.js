/**
 * Everything the module draws on the canvas.
 *
 * Under the tokens, in the primary group:
 *   floor    a generated arena's lit floor, border and barriers
 *   trails   the wall each bike leaves behind
 *   discs    the disc a wrecked rider leaves where it went
 * Over the tokens, in the interface group:
 *   plan     the move being drafted, where other bikes could get to, headings,
 *            and the ways out of an evade
 *   fx       a wrecked bike coming apart, the ring round a bike that evades
 *
 * A wreck is a derez: the bike breaks into small lit blocks that are thrown
 * out from where it hit, tumble across the floor and go out one by one. Its
 * token is gone from that moment, and once the pieces have scattered a disc in
 * the rider's colour is left on the space.
 *
 * A trail is drawn from the spaces recorded on the scene and then on to
 * wherever the bike's token is at this moment, so it grows smoothly behind a
 * moving bike although the scene only hears about the move when it is over.
 */

import { MODULE_ID, SETTINGS } from './constants.js';
import { PALETTES } from './arena.js';
import { boardOf, planCells, reachCells, DIRS } from './engine.js';
import { getMatch, getArena, cellCenter, canDrive } from './state.js';
import { draftFor, selectedRider, onDraftChange } from './drafts.js';
import { heldOrder } from './match.js';
import { playCrash } from './sounds.js';
import { guarded } from './logger.js';

const num = (hex) => Number.parseInt(String(hex).replace('#', ''), 16) || 0xffffff;
const BAD = 0xff5a4a;
const GHOST_MS = 520;
/** Blocks a bike breaks into. */
const SHARDS = 150;
/** The longest a block lasts, in milliseconds; the shortest is under half of it. */
const SHARD_MS = 2100;
/** How quickly a thrown block slows: bigger stops it sooner. */
const SHARD_DRAG = 3.4;
const FLASH_MS = 420;
/** The disc comes down once the bike has come apart, and takes this long to settle. */
const DISC_DELAY = 520;
const DISC_SETTLE = 420;
/** How long the ring round an autopilot's evade shows. */
const EVADE_FLASH = 700;

/** A colour part of the way to white. */
function pale(color, amount) {
  const mix = (shift) => {
    const part = (color >> shift) & 0xff;
    return Math.round(part + ((255 - part) * amount)) << shift;
  };
  return mix(16) | mix(8) | mix(0);
}

class ArenaView {
  floor = null;
  trails = null;
  discs = null;
  overlay = null;
  plan = null;
  fx = null;

  /** Trails of riders just wrecked, fading out: `{points, color, t0}`. */
  ghosts = [];
  /** The blocks of bikes coming apart: `{x, y, vx, vy, side, turn, spin, color, life, phase, t0}`. */
  shards = [];
  /** The burst of light where a bike hit: `{x, y, color, t0}`. */
  flashes = [];

  #lastKey = null;
  /** Which match the things below belong to. */
  #matchId = null;
  /** Wrecks and evades already shown, so one that is written to the scene twice plays once. */
  #shown = new Set();
  /** When each wrecked rider's disc comes down, by rider id. A disc with no entry is simply there. */
  #discAt = new Map();
  #settling = false;
  /** The evade being shown and when this client first saw it: `{key, t0}`. */
  #evade = null;
  #paths = new Map();
  #dirty = true;

  attach() {
    this.detach();
    if (!canvas.ready || !canvas.scene) return;
    const { PrimaryGraphics } = foundry.canvas.primary;
    const layers = foundry.canvas.groups.PrimaryCanvasGroup.SORT_LAYERS;

    this.floor = canvas.primary.addChild(new PrimaryGraphics({ name: `${MODULE_ID}.floor` }));
    this.floor.elevation = 0;
    this.floor.sortLayer = layers.SCENE + 10;
    this.trails = canvas.primary.addChild(new PrimaryGraphics({ name: `${MODULE_ID}.trails` }));
    this.trails.elevation = 0;
    this.trails.sortLayer = layers.TOKENS - 10;
    this.discs = canvas.primary.addChild(new PrimaryGraphics({ name: `${MODULE_ID}.discs` }));
    this.discs.elevation = 0;
    this.discs.sortLayer = layers.TOKENS - 5;
    for (const object of [this.floor, this.trails, this.discs]) object.eventMode = 'none';
    canvas.primary.sortDirty = true;

    this.overlay = canvas.interface.addChild(new PIXI.Container());
    this.overlay.eventMode = 'none';
    this.plan = this.overlay.addChild(new PIXI.Graphics());
    this.fx = this.overlay.addChild(new PIXI.Graphics());

    // Whatever has happened already is not played again for someone arriving at the scene.
    const match = getMatch(canvas.scene);
    this.#matchId = match?.id ?? null;
    this.#shown = new Set((match?.events ?? []).map((event) => this.#eventKey(event)));
    this.#discAt.clear();
    this.#evade = null;
    this.#lastKey = null;
    this.#remember(match);
    this.drawFloor();
    canvas.app.ticker.add(this.#tick, this);
  }

  detach() {
    canvas.app?.ticker?.remove(this.#tick, this);
    for (const object of [this.floor, this.trails, this.discs, this.overlay]) {
      if (object && !object.destroyed) object.destroy({ children: true });
    }
    this.floor = this.trails = this.discs = this.overlay = this.plan = this.fx = null;
    this.ghosts = [];
    this.shards = [];
    this.flashes = [];
  }

  #eventKey(event) {
    return `${event.round}:${event.tick}:${event.id}:${event.type}`;
  }

  /** The scene's arena or match changed. */
  refresh() {
    if (!this.floor || this.floor.destroyed) return;
    const scene = canvas.scene;
    const match = getMatch(scene);

    // A rider whose trail was there and is gone has wrecked: let the trail fade instead of blinking out.
    const now = performance.now();
    for (const [id, was] of this.#paths) {
      const rider = match?.state.riders.find((candidate) => candidate.id === id);
      if (was.points.length > 1 && rider && !rider.path.length) this.ghosts.push({ ...was, t0: now });
    }
    this.#remember(match);

    // A new match, or none: nothing of the last one carries over.
    if ((match?.id ?? null) !== this.#matchId) {
      this.#matchId = match?.id ?? null;
      this.#shown.clear();
      this.#discAt.clear();
      this.#evade = null;
    }
    for (const event of match?.events ?? []) {
      const key = this.#eventKey(event);
      if (this.#shown.has(key)) continue;
      this.#shown.add(key);
      this.#effect(scene, match, event, now);
    }

    this.drawFloor();
    this.#lastKey = null;
    this.#dirty = true;
  }

  /** The drafted move or the picked rider changed. */
  markDirty() {
    this.#dirty = true;
  }

  #remember(match) {
    this.#paths.clear();
    if (!match) return;
    for (const rider of match.state.riders) {
      this.#paths.set(rider.id, {
        points: rider.path.map(([x, y]) => cellCenter(canvas.scene, x, y)),
        color: num(rider.color),
      });
    }
  }

  #effect(scene, match, event, now) {
    if (event.type !== 'wreck') return;
    const rider = match.state.riders.find((candidate) => candidate.id === event.id);
    if (!rider) return;
    playCrash();
    // The bike is gone the moment it comes apart. The scene's own update of the token follows.
    const token = scene.tokens.get(rider.id)?.object;
    if (token?.mesh) token.mesh.alpha = 0;
    const origin = token?.center ? { x: token.center.x, y: token.center.y } : cellCenter(scene, rider.x, rider.y);
    this.#derez(scene, rider, origin, cellCenter(scene, event.at[0], event.at[1]), now);
    this.#discAt.set(rider.id, now + DISC_DELAY);
    this.#settling = true;
  }

  /**
   * Break a bike into blocks. They start where the bike was, in its shape, and
   * are thrown out from the point it hit: back and to the sides, as off a wall.
   */
  #derez(scene, rider, origin, impact, now) {
    const { size } = scene.dimensions;
    const [dx, dy] = DIRS[rider.dir];
    const color = num(rider.color);
    const light = pale(color, 0.55);
    for (let i = 0; i < SHARDS; i++) {
      const along = (Math.random() - 0.5) * 0.92 * size;
      const across = (Math.random() - 0.5) * 0.44 * size;
      const x = origin.x + (dx * along) - (dy * across);
      const y = origin.y + (dy * along) + (dx * across);
      const out = Math.atan2(y - impact.y, x - impact.x) + ((Math.random() - 0.5) * 2.2);
      // Most stay close; a few go a long way.
      const speed = (0.5 + ((Math.random() ** 2) * 4.2)) * size;
      const shade = Math.random();
      this.shards.push({
        x,
        y,
        vx: Math.cos(out) * speed,
        vy: Math.sin(out) * speed,
        side: (0.035 + (Math.random() * 0.09)) * size,
        turn: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 14,
        color: shade < 0.62 ? color : shade < 0.86 ? light : 0xffffff,
        life: (SHARD_MS * 0.42) + (Math.random() * SHARD_MS * 0.58),
        phase: Math.random() * Math.PI * 2,
        t0: now,
      });
    }
    this.flashes.push({ x: impact.x, y: impact.y, color, t0: now });
  }

  /* -------------------------------------------- */

  drawFloor() {
    const g = this.floor;
    if (!g || g.destroyed) return;
    g.clear();
    const scene = canvas.scene;
    const arena = getArena(scene);
    if (!arena.generated) return;
    const palette = PALETTES[arena.palette] ?? PALETTES.circuit;
    const { sceneX, sceneY, size } = scene.dimensions;
    const width = arena.cols * size;
    const height = arena.rows * size;
    const glow = num(palette.glow);

    g.lineStyle(0);
    g.beginFill(num(palette.panel), 1).drawRect(sceneX, sceneY, width, height).endFill();

    // Every fourth line is lit, which gives the floor its panels.
    const lit = (x1, y1, x2, y2) => {
      g.lineStyle(size * 0.1, glow, 0.07).moveTo(x1, y1).lineTo(x2, y2);
      g.lineStyle(size * 0.025, glow, 0.38).moveTo(x1, y1).lineTo(x2, y2);
    };
    for (let x = 4; x < arena.cols; x += 4) lit(sceneX + (x * size), sceneY, sceneX + (x * size), sceneY + height);
    for (let y = 4; y < arena.rows; y += 4) lit(sceneX, sceneY + (y * size), sceneX + width, sceneY + (y * size));

    // Barriers: a dark block with a lit rim, joined where they touch.
    const blocked = new Set(arena.blocked);
    const inset = size * 0.06;
    for (const cell of blocked) {
      const x = cell % arena.cols;
      const y = (cell - x) / arena.cols;
      g.lineStyle(0);
      g.beginFill(num(palette.block), 1).drawRect(sceneX + (x * size), sceneY + (y * size), size, size).endFill();
    }
    g.lineStyle(size * 0.045, num(palette.edge), 0.9);
    for (const cell of blocked) {
      const x = cell % arena.cols;
      const y = (cell - x) / arena.cols;
      const left = sceneX + (x * size);
      const top = sceneY + (y * size);
      const open = (dx, dy) => !blocked.has(((y + dy) * arena.cols) + x + dx)
        || (x + dx < 0) || (x + dx >= arena.cols);
      if (open(0, -1)) g.moveTo(left + inset, top + inset).lineTo(left + size - inset, top + inset);
      if (open(0, 1)) g.moveTo(left + inset, top + size - inset).lineTo(left + size - inset, top + size - inset);
      if (open(-1, 0)) g.moveTo(left + inset, top + inset).lineTo(left + inset, top + size - inset);
      if (open(1, 0)) g.moveTo(left + size - inset, top + inset).lineTo(left + size - inset, top + size - inset);
    }

    // The wall round the arena.
    g.lineStyle(size * 0.3, glow, 0.1).drawRect(sceneX, sceneY, width, height);
    g.lineStyle(size * 0.08, glow, 1).drawRect(sceneX, sceneY, width, height);
  }

  /* -------------------------------------------- */

  #tick() {
    guarded('canvas drawing', () => {
      const scene = canvas.scene;
      if (!scene || !this.trails || this.trails.destroyed) return;
      const match = getMatch(scene);
      const heads = new Map();
      let key = match ? `${match.seq}:${match.state.phase}` : '';
      if (match) {
        for (const rider of match.state.riders) {
          const center = rider.alive ? scene.tokens.get(rider.id)?.object?.center : null;
          if (center) heads.set(rider.id, center);
          key += `|${rider.alive ? 1 : 0},${rider.path.length},${Math.round(center?.x ?? 0)},${Math.round(center?.y ?? 0)}`;
        }
      }
      const moved = key !== this.#lastKey;
      this.#lastKey = key;
      if (moved || this.ghosts.length) this.#drawTrails(scene, match, heads);
      if (moved || this.#settling) this.#drawDiscs(scene, match);
      if (moved || this.#dirty || this.shards.length || this.flashes.length || match?.evade) {
        this.#dirty = false;
        this.#drawOverlay(scene, match, heads);
      }
    });
  }

  #stroke(g, points, color, size, alpha) {
    if (points.length < 2) return;
    const pass = (width, tint, opacity) => {
      g.lineStyle({ width, color: tint, alpha: opacity, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
      g.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) g.lineTo(points[i].x, points[i].y);
    };
    pass(size * 0.5, color, 0.16 * alpha);
    pass(size * 0.24, color, 0.95 * alpha);
    pass(size * 0.07, 0xffffff, 0.8 * alpha);
  }

  #drawTrails(scene, match, heads) {
    const g = this.trails;
    g.clear();
    const size = scene.dimensions.size;
    const now = performance.now();
    this.ghosts = this.ghosts.filter((ghost) => now - ghost.t0 < GHOST_MS);
    for (const ghost of this.ghosts) this.#stroke(g, ghost.points, ghost.color, size, 1 - ((now - ghost.t0) / GHOST_MS));
    if (!match) return;
    for (const rider of match.state.riders) {
      if (!rider.path.length) continue;
      const points = rider.path.map(([x, y]) => cellCenter(scene, x, y));
      const head = heads.get(rider.id);
      const last = points[points.length - 1];
      if (head && (Math.hypot(head.x - last.x, head.y - last.y) > 1)) points.push({ x: head.x, y: head.y });
      this.#stroke(g, points, num(rider.color), size, rider.alive ? 1 : 0.4);
    }
  }

  /** The disc each wrecked rider has left, on the space where it went. */
  #drawDiscs(scene, match) {
    const g = this.discs;
    g.clear();
    this.#settling = false;
    if (!match) return;
    const { size } = scene.dimensions;
    const now = performance.now();
    for (const rider of match.state.riders) {
      if (rider.alive) continue;
      let age = 1;
      const from = this.#discAt.get(rider.id);
      if (from !== undefined) {
        age = (now - from) / DISC_SETTLE;
        if (age < 1) this.#settling = true;
        if (age <= 0) continue;
        age = Math.min(1, age);
      }
      const { x, y } = cellCenter(scene, rider.x, rider.y);
      this.#disc(g, x, y, size, num(rider.color), age);
    }
  }

  /** One disc, seen from above: a dark ring with a lit rim. `age` runs 0 to 1 as it comes down and settles. */
  #disc(g, x, y, size, color, age) {
    const ease = 1 - ((1 - age) ** 3);
    const r = size * 0.27 * (1 + ((1 - ease) * 0.9));
    g.lineStyle(0);
    g.beginFill(color, 0.1 * ease).drawCircle(x, y, r * 1.75).endFill();
    g.beginFill(color, 0.14 * ease).drawCircle(x, y, r * 1.3).endFill();
    g.beginFill(0x05090f, 0.95 * ease).drawCircle(x, y, r).beginHole().drawCircle(x, y, r * 0.4).endHole().endFill();
    g.lineStyle(size * 0.05, color, ease).drawCircle(x, y, r * 0.88);
    g.lineStyle(size * 0.014, 0xffffff, 0.85 * ease).drawCircle(x, y, r * 0.88);
    g.lineStyle(size * 0.022, color, 0.9 * ease).drawCircle(x, y, r * 0.5);
    // Where the light catches the rim.
    g.lineStyle(size * 0.032, 0xffffff, 0.8 * ease)
      .moveTo(x + (Math.cos(-2.3) * r * 0.88), y + (Math.sin(-2.3) * r * 0.88))
      .arc(x, y, r * 0.88, -2.3, -1.3);
    g.lineStyle(0);
  }

  /** The spaces a move would run through, as tiles, with a cross where it would hit. */
  #tiles(g, scene, move, color) {
    const { size } = scene.dimensions;
    const [dx, dy] = DIRS[move.dir];
    const tint = move.hit >= 0 ? BAD : color;
    move.cells.forEach(([x, y], index) => {
      const point = cellCenter(scene, x, y);
      if (index === move.hit) {
        const cx = point.x - (dx * size * 0.5);
        const cy = point.y - (dy * size * 0.5);
        const k = size * 0.24;
        g.lineStyle({ width: size * 0.1, color: BAD, alpha: 1, cap: PIXI.LINE_CAP.ROUND })
          .moveTo(cx - k, cy - k).lineTo(cx + k, cy + k).moveTo(cx + k, cy - k).lineTo(cx - k, cy + k);
        return;
      }
      const pad = size * 0.1;
      g.lineStyle(size * 0.04, tint, 0.9).beginFill(tint, 0.22)
        .drawRoundedRect(point.x - (size / 2) + pad, point.y - (size / 2) + pad, size - (2 * pad), size - (2 * pad), size * 0.14)
        .endFill();
    });
  }

  #drawOverlay(scene, match, heads) {
    const { plan, fx } = this;
    plan.clear();
    fx.clear();
    const size = scene.dimensions.size;
    const now = performance.now();

    this.flashes = this.flashes.filter((flash) => now - flash.t0 < FLASH_MS);
    for (const flash of this.flashes) {
      const age = (now - flash.t0) / FLASH_MS;
      fx.lineStyle(0).beginFill(flash.color, 0.35 * (1 - age)).drawCircle(flash.x, flash.y, size * (0.35 + (age * 0.95))).endFill();
      if (age < 0.3) fx.beginFill(0xffffff, 0.9 * (1 - (age / 0.3))).drawCircle(flash.x, flash.y, size * 0.24).endFill();
    }
    this.shards = this.shards.filter((shard) => now - shard.t0 < shard.life);
    for (const shard of this.shards) {
      const seconds = (now - shard.t0) / 1000;
      const age = (now - shard.t0) / shard.life;
      // Thrown, then slowed by the floor until it lies still.
      const slide = (1 - Math.exp(-SHARD_DRAG * seconds)) / SHARD_DRAG;
      const x = shard.x + (shard.vx * slide);
      const y = shard.y + (shard.vy * slide);
      const angle = shard.turn + (shard.spin * slide);
      // Lit and glinting while it lasts, then it shrinks and goes out.
      const fade = age < 0.55 ? 1 : 1 - ((age - 0.55) / 0.45);
      const glint = 0.72 + (0.28 * Math.sin((seconds * 17) + shard.phase));
      const half = (shard.side / 2) * (age < 0.7 ? 1 : 1 - (((age - 0.7) / 0.3) * 0.6));
      const c = Math.cos(angle) * half;
      const k = Math.sin(angle) * half;
      fx.lineStyle(size * 0.012, 0xffffff, 0.55 * fade * glint).beginFill(shard.color, 0.9 * fade * glint)
        .drawPolygon([x - c + k, y - k - c, x + c + k, y + k - c, x + c - k, y + k + c, x - c - k, y - k + c])
        .endFill();
    }
    if (!match) return;
    const { state } = match;

    // A bike evading: a ring round it and, while its rider chooses, where each turn would take it.
    const evade = state.phase === 'run' ? match.evade : null;
    const evader = evade ? state.riders.find((rider) => rider.id === evade.id) : null;
    if (evader) {
      const key = `${match.id}:${state.round}:${evade.tick}:${evade.id}`;
      if (this.#evade?.key !== key) this.#evade = { key, t0: now };
      const since = now - this.#evade.t0;
      if (!evade.auto || (since < EVADE_FLASH)) {
        const color = num(evader.color);
        const head = heads.get(evader.id) ?? cellCenter(scene, evader.x, evader.y);
        // Until the check is made the ring is a warning, and quicker.
        const made = evade.auto || (evade.stage === 'choose');
        const beat = evade.auto ? since / EVADE_FLASH : (since / (made ? 900 : 520)) % 1;
        fx.lineStyle(size * 0.08 * (1 - beat), made ? color : BAD, 1 - beat).drawCircle(head.x, head.y, size * (0.45 + (beat * 0.85)));
        if (!made) {
          // What it is about to hit.
          const [dx, dy] = DIRS[evade.dir];
          const cx = head.x + (dx * size * 0.5);
          const cy = head.y + (dy * size * 0.5);
          const k = size * 0.2;
          plan.lineStyle({ width: size * 0.09, color: BAD, alpha: 0.55 + (0.45 * (1 - beat)), cap: PIXI.LINE_CAP.ROUND })
            .moveTo(cx - k, cy - k).lineTo(cx + k, cy + k).moveTo(cx + k, cy - k).lineTo(cx - k, cy + k);
        } else if (!evade.auto) {
          for (const way of [evade.ways?.left, evade.ways?.right]) if (way) this.#tiles(plan, scene, way, color);
          plan.lineStyle(size * 0.05, 0xffffff, 0.9)
            .drawRoundedRect(head.x - (size * 0.44), head.y - (size * 0.44), size * 0.88, size * 0.88, size * 0.14);
        }
      }
    }

    // Without bike art a token does not show which way it is heading, so mark it.
    if (!match.bikes) {
      for (const rider of state.riders) {
        const head = heads.get(rider.id);
        if (!head) continue;
        const [dx, dy] = DIRS[rider.dir];
        const tip = { x: head.x + (dx * size * 0.62), y: head.y + (dy * size * 0.62) };
        const back = { x: head.x + (dx * size * 0.36), y: head.y + (dy * size * 0.36) };
        const side = { x: -dy * size * 0.2, y: dx * size * 0.2 };
        plan.lineStyle(size * 0.03, 0x000000, 0.7).beginFill(num(rider.color), 1)
          .drawPolygon([tip.x, tip.y, back.x + side.x, back.y + side.y, back.x - side.x, back.y - side.y]).endFill();
      }
    }
    if (state.phase !== 'plan') return;

    const board = boardOf(state);
    const mine = state.riders.find((rider) => rider.alive && (rider.id === selectedRider()) && canDrive(scene, rider));

    if (mine && game.settings.get(MODULE_ID, SETTINGS.showReach)) {
      plan.lineStyle(0);
      for (const other of state.riders) {
        if (!other.alive || (other === mine)) continue;
        for (const [x, y] of reachCells(state, other, board)) {
          const point = cellCenter(scene, x, y);
          plan.beginFill(num(other.color), 0.6).drawCircle(point.x, point.y, size * 0.075).endFill();
        }
      }
    }

    // The GM sees what every other rider has locked in.
    if (game.user.isGM) {
      for (const rider of state.riders) {
        const order = rider.alive && (rider !== mine) ? heldOrder(rider.id) : null;
        const head = heads.get(rider.id);
        if (!order || !head) continue;
        const move = planCells(state, rider, order, board);
        const end = move.cells[move.hit >= 0 ? move.hit - 1 : move.cells.length - 1];
        if (!end) continue;
        const to = cellCenter(scene, end[0], end[1]);
        plan.lineStyle(size * 0.05, num(rider.color), 0.75).moveTo(head.x, head.y).lineTo(to.x, to.y);
        plan.drawCircle(to.x, to.y, size * 0.2);
      }
    }

    if (!mine) return;
    const head = heads.get(mine.id);
    if (head) plan.lineStyle(size * 0.04, 0xffffff, 0.8).drawCircle(head.x, head.y, size * 0.66);
    this.#tiles(plan, scene, planCells(state, mine, draftFor(scene, match, mine), board), num(mine.color));
  }
}

export const arenaView = new ArenaView();
onDraftChange(() => arenaView.markDirty());
