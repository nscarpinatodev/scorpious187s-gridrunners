/**
 * Match setup, for the GM: build an arena, choose who rides and how, set the
 * rules and start.
 */

import { MODULE_ID, SETTINGS, FLAGS, BIKE_ART, PILOTS } from './constants.js';
import {
  SIZES, PALETTES, LAYOUTS, TEAM_COLORS, layoutCells, riderColor,
} from './arena.js';
import { DEFAULT_RULES, DIFFICULTIES, swerveRule } from './engine.js';
import { getMatch, getArena, gridSupported, cellCorner, cellOfToken, ownersOf } from './state.js';
import {
  pilotTier, systemSupported, CHARGES_BY_TIER, CHARGES_BY_DIFFICULTY, EQUAL_CHARGES,
} from './systems.js';
import { request } from './match.js';
import { log } from './logger.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (key, data) => (data ? game.i18n.format(`GRIDRUNNERS.${key}`, data) : game.i18n.localize(`GRIDRUNNERS.${key}`));

const TEAM_IDS = ['a', 'b', 'c', 'd'];

/** Kinds of actor that are not creatures, left out of the list of who can be added. */
const NOT_RIDERS = ['party', 'loot', 'hazard', 'group', 'encounter', 'army'];

export const DEFAULT_SETUP = Object.freeze({
  arena: { name: '', size: 'medium', layout: 'pillars', palette: 'circuit' },
  mode: 'teams',
  rules: { ...DEFAULT_RULES },
  stats: true,
  place: true,
  bikes: true,
});

/* -------------------------------------------- */
/*  Building things                             */
/* -------------------------------------------- */

/**
 * Create an arena scene and show it to the GM.
 * @param {{name?: string, size?: string, layout?: string, palette?: string}} [options]
 * @returns {Promise<Scene>}
 */
export async function buildArena({ name, size = 'medium', layout = 'pillars', palette = 'circuit' } = {}) {
  const { cols, rows } = SIZES[size] ?? SIZES.medium;
  const colors = PALETTES[palette] ?? PALETTES.circuit;
  const grid = 100;
  const scene = await Scene.create({
    name: name?.trim() || t('Setup.ArenaName', { layout: t(`Layout.${layout}`) }),
    width: cols * grid,
    height: rows * grid,
    padding: 0.1,
    backgroundColor: colors.floor,
    grid: {
      type: CONST.GRID_TYPES.SQUARE, size: grid, style: 'solidLines', thickness: 2, color: colors.line, alpha: 0.22,
    },
    tokenVision: false,
    fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
    flags: {
      [MODULE_ID]: {
        [FLAGS.arena]: { cols, rows, blocked: layoutCells(layout, cols, rows), palette, layout },
      },
    },
  });
  // Since v14 the colour behind the map belongs to the scene's levels.
  for (const level of scene.levels ?? []) {
    if (level.background?.color?.css !== colors.floor) await level.update({ 'background.color': colors.floor });
  }
  await game.settings.set(MODULE_ID, SETTINGS.lastArena, scene.id);
  await scene.view();
  return scene;
}

/** Was this scene built by the module as an arena? */
const isArena = (scene) => !!scene && getArena(scene).generated;

/**
 * Make sure setup has an arena to work on, so it is never pointed at whatever
 * scene the GM happened to be looking at: a match moves tokens and changes
 * their art, and that should not happen to a scene by accident.
 *
 * On an arena already, nothing happens. From any other scene the GM is taken
 * to the arena last used, and if the world has no arena yet one is built.
 * Only the GM's own view changes: the scene the players are on is left alone.
 * With the "any scene" setting on, the GM stays where they are.
 */
async function ensureArena() {
  const viewed = canvas.scene;
  if (isArena(viewed)) {
    if (game.settings.get(MODULE_ID, SETTINGS.lastArena) !== viewed.id) await game.settings.set(MODULE_ID, SETTINGS.lastArena, viewed.id);
    return viewed;
  }
  if (viewed && game.settings.get(MODULE_ID, SETTINGS.anyScene)) return viewed;

  // The arena last built or played on; failing that, whichever was changed most recently.
  const arenas = game.scenes.filter(isArena)
    .sort((a, b) => (b._stats?.modifiedTime ?? 0) - (a._stats?.modifiedTime ?? 0));
  const last = game.scenes.get(game.settings.get(MODULE_ID, SETTINGS.lastArena));
  const target = arenas.includes(last) ? last : arenas[0];
  if (target) {
    await game.settings.set(MODULE_ID, SETTINGS.lastArena, target.id);
    await target.view();
    ui.notifications.info(t('Notify.WentToArena', { name: target.name }));
    return target;
  }
  const remembered = foundry.utils.mergeObject(
    foundry.utils.deepClone(DEFAULT_SETUP.arena),
    game.settings.get(MODULE_ID, SETTINGS.lastSetup)?.arena ?? {},
  );
  const built = await buildArena({ ...remembered, name: t('Setup.DefaultArena') });
  ui.notifications.info(t('Notify.BuiltArena', { name: built.name }));
  return built;
}

/**
 * Give an arena the module built a new size, layout or colours, in place: the
 * scene and the tokens on it are kept. Not while a match is being played on it.
 * @param {Scene} scene
 * @param {{size?: string, layout?: string, palette?: string}} [options]
 */
export async function rebuildArena(scene, { size = 'medium', layout = 'pillars', palette = 'circuit' } = {}) {
  if (!scene || !getArena(scene).generated || getMatch(scene)) return false;
  const { cols, rows } = SIZES[size] ?? SIZES.medium;
  const colors = PALETTES[palette] ?? PALETTES.circuit;
  const grid = scene.grid.size;
  await scene.update({
    width: cols * grid,
    height: rows * grid,
    backgroundColor: colors.floor,
    grid: { color: colors.line },
    flags: { [MODULE_ID]: { [FLAGS.arena]: { cols, rows, blocked: layoutCells(layout, cols, rows), palette, layout } } },
  });
  for (const level of scene.levels ?? []) {
    if (level.background?.color?.css !== colors.floor) await level.update({ 'background.color': colors.floor });
  }
  return true;
}

/** Arena spaces nothing stands on, nearest the west side first. */
function* freeSpaces(scene) {
  const arena = getArena(scene);
  const taken = new Set(arena.blocked);
  for (const token of scene.tokens) {
    const { x, y } = cellOfToken(scene, token);
    taken.add((y * arena.cols) + x);
  }
  for (let x = 1; x < arena.cols - 1; x += 2) {
    for (let y = 1; y < arena.rows - 1; y += 2) {
      if (!taken.has((y * arena.cols) + x)) yield { x, y };
    }
  }
}

/** Put a token on the scene for each player's character that has none there yet. */
async function addPlayerCharacters(scene) {
  const spaces = freeSpaces(scene);
  const created = [];
  for (const user of game.users) {
    const actor = user.isGM ? null : user.character;
    if (!actor || scene.tokens.some((token) => token.actorId === actor.id)) continue;
    const space = spaces.next().value;
    if (!space) break;
    const data = (await actor.getTokenDocument(cellCorner(scene, space.x, space.y), { parent: scene })).toObject();
    created.push({ ...data, width: 1, height: 1 });
  }
  if (!created.length) {
    ui.notifications.info(t('Notify.NoCharacters'));
    return;
  }
  await scene.createEmbeddedDocuments('Token', created);
}

/**
 * Put a token for one actor on the scene, on a free space, so it can ride.
 * An actor whose token is linked to it can only be on the scene once.
 * @returns {Promise<boolean>} Whether a token was added.
 */
async function addActorToken(scene, actor) {
  if (!actor) return false;
  if (actor.pack) {
    ui.notifications.warn(t('Notify.ImportFirst', { name: actor.name }));
    return false;
  }
  if (actor.prototypeToken.actorLink && scene.tokens.some((token) => token.actorId === actor.id)) {
    ui.notifications.info(t('Notify.AlreadyHere', { name: actor.name }));
    return false;
  }
  const space = freeSpaces(scene).next().value;
  if (!space) {
    ui.notifications.warn(t('Notify.NoRoom'));
    return false;
  }
  const data = (await actor.getTokenDocument(cellCorner(scene, space.x, space.y), { parent: scene })).toObject();
  await scene.createEmbeddedDocuments('Token', [{ ...data, width: 1, height: 1 }]);
  return true;
}

/** The actor the GM's spare riders are tokens of, made the first time one is wanted. */
async function droneActor() {
  const found = game.actors.find((actor) => actor.getFlag(MODULE_ID, 'drone'));
  if (found) return found;
  const types = (game.documentTypes?.Actor ?? Object.keys(CONFIG.Actor.dataModels ?? {})).filter((type) => type !== 'base');
  const type = types.includes('npc') ? 'npc' : types[0];
  return Actor.create({
    name: t('Setup.DroneActor'),
    type,
    img: BIKE_ART,
    flags: { [MODULE_ID]: { drone: true } },
    prototypeToken: {
      name: t('Setup.DroneActor'),
      actorLink: false,
      width: 1,
      height: 1,
      texture: { src: BIKE_ART },
      disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE,
      displayName: CONST.TOKEN_DISPLAY_MODES.HOVER,
      ring: { enabled: false },
    },
  });
}

/** Add one GM rider to the scene. */
async function addDrone(scene) {
  const actor = await droneActor();
  const space = [...freeSpaces(scene)].at(-1);
  if (!actor || !space) return;
  const count = scene.tokens.filter((token) => token.actorId === actor.id).length;
  const data = (await actor.getTokenDocument(cellCorner(scene, space.x, space.y), { parent: scene })).toObject();
  await scene.createEmbeddedDocuments('Token', [{ ...data, name: t('Setup.DroneName', { number: count + 1 }) }]);
}

/* -------------------------------------------- */
/*  The window                                  */
/* -------------------------------------------- */

export class ArenaSetup extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'gridrunners-setup',
    tag: 'form',
    classes: ['gridrunners-app', 'gridrunners-setup'],
    window: { title: 'GRIDRUNNERS.Setup.Title', icon: 'fa-solid fa-flag-checkered', resizable: true },
    position: { width: 760, height: 'auto' },
    actions: {
      build: ArenaSetup.#onBuild,
      rebuild: ArenaSetup.#onRebuild,
      addPlayers: ArenaSetup.#onAddPlayers,
      addDrone: ArenaSetup.#onAddDrone,
      addActor: ArenaSetup.#onAddActor,
      onlySelected: ArenaSetup.#onOnlySelected,
      start: ArenaSetup.#onStart,
    },
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/setup.hbs`, scrollable: ['.gr-riders'] },
  };

  /** Arena, mode and rules: remembered between matches. */
  config = foundry.utils.mergeObject(
    foundry.utils.deepClone(DEFAULT_SETUP),
    game.settings.get(MODULE_ID, SETTINGS.lastSetup) ?? {},
  );

  constructor(options) {
    super(options);
    // A setup remembered from before the swerve rule had three settings stored it as on or off.
    this.config.rules.swerve = swerveRule({ rules: this.config.rules });
  }

  /** What the GM has chosen for each token, by token id. Anything left out is worked out. */
  choices = new Map();

  /** The riders of the scene as the form shows them. */
  #riders(scene) {
    const teams = this.config.mode === 'teams';
    const rows = [];
    for (const token of scene.tokens) {
      const choice = this.choices.get(token.id) ?? {};
      const single = (token.width === 1) && (token.height === 1);
      const owners = ownersOf(token);
      const pilot = choice.pilot ?? (owners.some((user) => user.active) ? PILOTS.player : owners.length ? PILOTS.gm : 'normal');
      rows.push({
        id: token.id,
        token,
        name: token.name,
        img: token.texture.src,
        single,
        include: single && (choice.include ?? true),
        pilot,
        auto: DIFFICULTIES.includes(pilot),
        team: choice.team ?? (owners.length ? 'a' : 'b'),
        owners: owners.map((user) => user.name).join(', '),
        color: choice.color ?? null,
        charges: choice.charges ?? null,
        maxGear: choice.maxGear ?? null,
      });
    }
    // Colours left to the module follow the mode: a colour a team, or a colour a rider.
    const included = rows.filter((row) => row.include);
    const seen = new Map();
    included.forEach((row, index) => {
      const place = seen.get(row.team) ?? 0;
      seen.set(row.team, place + 1);
      row.autoColor = riderColor(this.config.mode, index, TEAM_IDS.indexOf(row.team), place);
    });
    for (const row of rows) {
      row.shownColor = row.color ?? row.autoColor ?? '#888888';
      if (!this.config.stats) row.autoCharges = EQUAL_CHARGES;
      else if (row.auto) row.autoCharges = CHARGES_BY_DIFFICULTY[row.pilot];
      else row.autoCharges = CHARGES_BY_TIER[pilotTier(row.token.actor)];
    }
    return { rows, teams };
  }

  async _prepareContext() {
    const scene = canvas.scene;
    const options = (keys, group, selected) => keys.map((key) => ({ key, label: t(`${group}.${key}`), selected: key === selected }));
    const { config } = this;
    const context = {
      config,
      sizes: Object.entries(SIZES).map(([key, { cols, rows }]) => ({
        key, label: t(`Size.${key}`, { cols, rows }), selected: key === config.arena.size,
      })),
      layouts: options(LAYOUTS, 'Layout', config.arena.layout),
      palettes: options(Object.keys(PALETTES), 'Palette', config.arena.palette),
      modes: options(['teams', 'ffa'], 'Mode', config.mode),
      trails: [0, 24, 12].map((value) => ({ key: value, label: t(`Trail.${value}`), selected: value === Number(config.rules.trail) })),
      wrecks: options(['vanish', 'stay'], 'Wreck', config.rules.wreck),
      swerves: options(['off', 'once', 'many'], 'Swerve', config.rules.swerve),
      hasScene: !!scene,
    };
    if (!scene) return context;

    const arena = getArena(scene);
    const { rows, teams } = this.#riders(scene);
    const pilots = [PILOTS.player, PILOTS.gm, ...DIFFICULTIES];

    // Every actor that could be given a token here, by kind, for the "add a rider" list.
    const here = new Set(scene.tokens.filter((token) => token.actorLink).map((token) => token.actorId));
    const byType = new Map();
    for (const actor of game.actors) {
      if (!actor.testUserPermission(game.user, 'OBSERVER') || here.has(actor.id) || actor.getFlag(MODULE_ID, 'drone')) continue;
      // Parties, loot piles and the like are actors too, but nobody to put on a bike.
      if (NOT_RIDERS.includes(actor.type)) continue;
      if (!byType.has(actor.type)) byType.set(actor.type, []);
      byType.get(actor.type).push({ id: actor.id, name: actor.name });
    }
    const actorGroups = [...byType.entries()].map(([type, actors]) => ({
      label: game.i18n.localize(CONFIG.Actor.typeLabels?.[type] ?? type),
      actors: actors.sort((a, b) => a.name.localeCompare(b.name)),
    })).sort((a, b) => a.label.localeCompare(b.label));
    return {
      ...context,
      sceneName: scene.name,
      gridOk: gridSupported(scene),
      plainScene: !arena.generated,
      arenaNote: t(arena.generated ? 'Setup.SceneGenerated' : 'Setup.ScenePlain', { cols: arena.cols, rows: arena.rows }),
      running: !!getMatch(scene),
      canRebuild: arena.generated && !getMatch(scene),
      teams,
      sheets: systemSupported(),
      riders: rows.map((row) => ({
        ...row,
        token: undefined,
        pilots: pilots.map((key) => ({ key, label: t(`PilotChoice.${key}`), selected: key === row.pilot })),
        teamChoices: TEAM_IDS.map((key, index) => ({ key, label: t(`Team.${key}`), color: TEAM_COLORS[index], selected: key === row.team })),
      })),
      riderCount: rows.filter((row) => row.include).length,
      actorGroups,
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.element.addEventListener('submit', (event) => event.preventDefault());
    this.element.onchange = (event) => this.#onChange(event);
    // An actor dragged from the sidebar onto the window joins the riders.
    this.element.ondragover = (event) => event.preventDefault();
    this.element.ondrop = (event) => this.#onDrop(event);
  }

  async #onDrop(event) {
    event.preventDefault();
    let data = null;
    try {
      data = JSON.parse(event.dataTransfer.getData('text/plain'));
    } catch {
      return;
    }
    if ((data?.type !== 'Actor') || !data.uuid || !canvas.scene) return;
    await addActorToken(canvas.scene, await fromUuid(data.uuid));
  }

  /** Take everything on the form into the config and the per-token choices. */
  #read() {
    const data = foundry.utils.expandObject(new foundry.applications.ux.FormDataExtended(this.element).object);
    const { riders = {}, ...rest } = data;
    foundry.utils.mergeObject(this.config, rest);
    this.config.rules.trail = Number(this.config.rules.trail) || 0;
    this.config.rules.timer = Math.max(0, Number(this.config.rules.timer) || 0);
    for (const [id, row] of Object.entries(riders)) {
      const choice = this.choices.get(id) ?? {};
      choice.include = !!row.include;
      if (row.pilot) choice.pilot = row.pilot;
      if (row.team) choice.team = row.team;
      choice.charges = Number.isFinite(row.charges) ? row.charges : null;
      choice.maxGear = Number.isFinite(row.maxGear) ? row.maxGear : null;
      this.choices.set(id, choice);
    }
  }

  #onChange(event) {
    const name = event.target?.name ?? '';
    // The "add a rider" list is not part of the setup: choosing in it changes nothing yet.
    if (!name) return;
    this.#read();
    // A colour is only the GM's choice once they have picked one.
    const picked = /^riders\.([^.]+)\.color$/.exec(name);
    if (picked) this.choices.get(picked[1]).color = event.target.value;
    this.render();
  }

  static async #onBuild() {
    this.#read();
    await this.#remember();
    try {
      await buildArena(this.config.arena);
    } catch (err) {
      log.error('could not build the arena', err);
      ui.notifications.error(t('Notify.BuildFailed'));
    }
  }

  static async #onRebuild() {
    this.#read();
    await this.#remember();
    try {
      if (canvas.scene) await rebuildArena(canvas.scene, this.config.arena);
    } catch (err) {
      log.error('could not rebuild the arena', err);
      ui.notifications.error(t('Notify.BuildFailed'));
    }
  }

  static async #onAddPlayers() {
    if (canvas.scene) await addPlayerCharacters(canvas.scene);
  }

  static async #onAddDrone() {
    if (canvas.scene) await addDrone(canvas.scene);
  }

  static async #onAddActor() {
    const id = this.element.querySelector('[data-add-actor]')?.value;
    if (!id) {
      ui.notifications.info(t('Notify.PickActor'));
      return;
    }
    if (canvas.scene) await addActorToken(canvas.scene, game.actors.get(id));
  }

  /** Tick the tokens selected on the map and untick the rest. */
  static #onOnlySelected() {
    const scene = canvas.scene;
    const picked = new Set(canvas.tokens.controlled.map((token) => token.document.id));
    if (!scene || !picked.size) {
      ui.notifications.info(t('Notify.SelectTokens'));
      return;
    }
    this.#read();
    for (const token of scene.tokens) {
      const choice = this.choices.get(token.id) ?? {};
      choice.include = picked.has(token.id);
      this.choices.set(token.id, choice);
    }
    this.render();
  }

  async #remember() {
    const { arena, mode, rules, stats, place, bikes } = this.config;
    await game.settings.set(MODULE_ID, SETTINGS.lastSetup, { arena, mode, rules, stats, place, bikes });
  }

  static async #onStart() {
    const scene = canvas.scene;
    if (!scene) return;
    this.#read();
    await this.#remember();
    const { rows } = this.#riders(scene);
    const { config } = this;
    const riders = rows.filter((row) => row.include).map((row) => ({
      tokenId: row.id,
      team: row.team,
      pilot: row.auto ? PILOTS.auto : row.pilot,
      difficulty: row.auto ? row.pilot : 'normal',
      color: row.shownColor,
      charges: row.charges,
      maxGear: row.maxGear,
    }));
    const teams = Object.fromEntries(TEAM_IDS.map((id, index) => [id, { name: t(`Team.${id}`), color: TEAM_COLORS[index] }]));
    try {
      await request('start', {
        sceneId: scene.id,
        config: { mode: config.mode, rules: config.rules, stats: !!config.stats, place: !!config.place, bikes: !!config.bikes, teams, riders },
      });
    } catch (err) {
      ui.notifications.error(err.message);
      return;
    }
    await this.close();
    game.modules.get(MODULE_ID).api.openConsole();
  }
}

let app = null;

/** Open match setup, on an arena scene (see `ensureArena`). GM only. */
export async function openSetup() {
  if (!game.user.isGM) return null;
  try {
    await ensureArena();
  } catch (err) {
    log.error('could not get to an arena', err);
    ui.notifications.error(t('Notify.BuildFailed'));
  }
  app ??= new ArenaSetup();
  app.render({ force: true });
  return app;
}

/** Redraw setup if it is open, after tokens or the scene change. */
export function refreshSetup() {
  if (app?.rendered) app.render();
}
