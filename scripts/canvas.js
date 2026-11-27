/**
 * Everything the module draws on the canvas.
 *
 * Under the tokens, in the primary group:
 *   floor    a generated arena's lit floor, border and barriers
 *   trails   the wall each bike leaves behind
 * Over the tokens, in the interface group:
 *   plan     the move being drafted, where other bikes could get to, headings
 *   fx       sparks where a bike wrecks, a ring where one swerves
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
const SPARK_MS = 650;

class ArenaView {
  floor = null;
  trails = null;
  overlay = null;
  plan = null;
  fx = null;

  /** Trails of riders just wrecked, fading out: `{points, color, t0}`. */
  ghosts = [];
  /** `{x, y, vx, vy, color, t0}` and `{ring: true, x, y, color, t0}`. */
  sparks = [];

  #lastKey = null;
  #lastSeq = null;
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
    for (const object of [this.floor, this.trails]) object.eventMode = 'none';
    canvas.primary.sortDirty = true;

    this.overlay = canvas.interface.addChild(new PIXI.Container());
    this.overlay.eventMode = 'none';
    this.plan = this.overlay.addChild(new PIXI.Graphics());
    this.fx = this.overlay.addChild(new PIXI.Graphics());

    const match = getMatch(canvas.scene);
    this.#lastSeq = match?.seq ?? null;
    this.#lastKey = null;
    this.#remember(match);
    this.drawFloor();
    canvas.app.ticker.add(this.#tick, this);
  }

  detach() {
    canvas.app?.ticker?.remove(this.#tick, this);
    for (const object of [this.floor, this.trails, this.overlay]) {
      if (object && !object.destroyed) object.destroy({ children: true });
    }
    this.floor = this.trails = this.overlay = this.plan = this.fx = null;
    this.ghosts = [];
    this.sparks = [];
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

    if (match && (match.seq !== this.#lastSeq)) {
      this.#lastSeq = match.seq;
      for (const event of match.events ?? []) this.#effect(scene, match, event, now);
    }
    if (!match) this.#lastSeq = null;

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
    const rider = match.state.riders.find((candidate) => candidate.id === event.id);
    if (!rider) return;
    const { x, y } = cellCenter(scene, event.at[0], event.at[1]);
    const color = num(rider.color);
    if (event.type === 'swerve') {
      this.sparks.push({ ring: true, x, y, color, t0: now });
      return;
    }
    playCrash();
    const size = scene.dimensions.size;
    for (let i = 0; i < 22; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.6 + (Math.random() * 1.8)) * size;
      this.sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, color, t0: now });
    }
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
          key += `|${rider.path.length},${Math.round(center?.x ?? 0)},${Math.round(center?.y ?? 0)}`;
        }
      }
      const moved = key !== this.#lastKey;
      this.#lastKey = key;
      if (moved || this.ghosts.length) this.#drawTrails(scene, match, heads);
      if (moved || this.#dirty || this.sparks.length) {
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

  #drawOverlay(scene, match, heads) {
    const { plan, fx } = this;
    plan.clear();
    fx.clear();
    const size = scene.dimensions.size;
    const now = performance.now();

    this.sparks = this.sparks.filter((spark) => now - spark.t0 < SPARK_MS);
    for (const spark of this.sparks) {
      const age = (now - spark.t0) / SPARK_MS;
      if (spark.ring) {
        fx.lineStyle(size * 0.08 * (1 - age), spark.color, 1 - age).drawCircle(spark.x, spark.y, size * (0.4 + (age * 0.9)));
        continue;
      }
      const reach = 1 - ((1 - age) ** 2);
      fx.lineStyle(0).beginFill(spark.color, 1 - age)
        .drawRect(spark.x + (spark.vx * reach) - (size * 0.05), spark.y + (spark.vy * reach) - (size * 0.05), size * 0.1, size * 0.1)
        .endFill();
    }
    if (!match) return;
    const { state } = match;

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
    const move = planCells(state, mine, draftFor(scene, match, mine), board);
    const [dx, dy] = DIRS[move.dir];
    const color = move.hit >= 0 ? BAD : num(mine.color);
    move.cells.forEach(([x, y], index) => {
      const point = cellCenter(scene, x, y);
      if (index === move.hit) {
        const cx = point.x - (dx * size * 0.5);
        const cy = point.y - (dy * size * 0.5);
        const k = size * 0.24;
        plan.lineStyle({ width: size * 0.1, color: BAD, alpha: 1, cap: PIXI.LINE_CAP.ROUND })
          .moveTo(cx - k, cy - k).lineTo(cx + k, cy + k).moveTo(cx + k, cy - k).lineTo(cx - k, cy + k);
        return;
      }
      const pad = size * 0.1;
      plan.lineStyle(size * 0.04, color, 0.9).beginFill(color, 0.22)
        .drawRoundedRect(point.x - (size / 2) + pad, point.y - (size / 2) + pad, size - (2 * pad), size - (2 * pad), size * 0.14)
        .endFill();
    });
  }
}

export const arenaView = new ArenaView();
onDraftChange(() => arenaView.markDirty());
