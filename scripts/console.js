/**
 * The rider console: where a player picks a bike's move and locks it in, and
 * where everyone reads the state of the match. The GM sees the same window
 * with every rider open to them and the buttons that run the match.
 */

import { MODULE_ID, MESSAGES, PILOTS } from './constants.js';
import { planCells, gearChoices, orderSpaces, canSwerve, swerveRule } from './engine.js';
import { getMatch, canDrive, ownersOf, sideName } from './state.js';
import { draftFor, setDraft, selectedRider, selectRider, onDraftChange } from './drafts.js';
import { request, sealedLine } from './match.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (key, data) => (data ? game.i18n.format(`GRIDRUNNERS.${key}`, data) : game.i18n.localize(`GRIDRUNNERS.${key}`));

export class RiderConsole extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'gridrunners-console',
    classes: ['gridrunners-app', 'gridrunners-console'],
    window: { title: 'GRIDRUNNERS.Console.Title', icon: 'fa-solid fa-motorcycle' },
    position: { width: 360, height: 'auto', left: 120, top: 70 },
    actions: {
      steer: RiderConsole.#onSteer,
      gear: RiderConsole.#onGear,
      boost: RiderConsole.#onBoost,
      surge: RiderConsole.#onSurge,
      lock: RiderConsole.#onLock,
      select: RiderConsole.#onSelect,
      run: RiderConsole.#onRun,
      end: RiderConsole.#onEnd,
      sealed: RiderConsole.#onSealed,
      setup: RiderConsole.#onSetup,
    },
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/console.hbs` },
  };

  #clock = null;

  /** The rider this user is working on: the one picked, or the obvious one. */
  #current(scene, match) {
    const drivable = match.state.riders.filter((rider) => rider.alive && canDrive(scene, rider));
    let rider = drivable.find((candidate) => candidate.id === selectedRider());
    if (!rider) {
      rider = game.user.isGM ? drivable.find((candidate) => candidate.pilot === PILOTS.gm) : drivable[0];
      selectRider(rider?.id ?? null);
    }
    return rider ?? null;
  }

  async _prepareContext() {
    const scene = canvas.scene;
    const match = scene ? getMatch(scene) : null;
    const isGM = game.user.isGM;
    if (!match) return { active: false, isGM };

    const { state } = match;
    const planning = state.phase === 'plan';
    const over = state.phase === 'over';
    const rider = this.#current(scene, match);

    const riders = state.riders.map((entry) => {
      const locked = match.locked.includes(entry.id);
      let status = 'Choosing';
      if (!entry.alive) status = 'Wrecked';
      else if (over) status = entry.team === state.winner ? 'Winner' : 'Riding';
      else if (!planning) status = 'Moving';
      else if (locked) status = 'Locked';
      let driver = t('Pilot.gm');
      if (entry.pilot === PILOTS.auto) driver = t('Pilot.auto', { level: t(`Difficulty.${entry.difficulty}`) });
      else if (entry.pilot === PILOTS.player) {
        const token = scene.tokens.get(entry.id);
        driver = (token ? ownersOf(token).map((user) => user.name).join(', ') : '') || t('Pilot.player');
      }
      return {
        id: entry.id,
        name: entry.name,
        color: entry.color,
        driver: match.mode === 'teams' ? `${driver} · ${sideName(match, entry.team)}` : driver,
        gear: entry.gear,
        energy: entry.energy,
        surge: planning && entry.alive ? (entry.surge || 0) : 0,
        swerve: entry.alive && canSwerve(state, entry),
        dead: !entry.alive,
        status: t(`Status.${status}`),
        statusClass: status.toLowerCase(),
        selected: entry.id === rider?.id,
        drivable: entry.alive && canDrive(scene, entry),
      };
    });

    // The round is held while a rider who has been cut off chooses what to do.
    const evader = match.evade && !match.evade.auto ? state.riders.find((entry) => entry.id === match.evade.id) : null;
    const evading = evader && (state.phase === 'run')
      ? t(match.evade.stage === 'choose' ? 'Console.Evading' : 'Console.AboutToCrash', { name: evader.name }) : null;

    let me = null;
    let status;
    if (rider) {
      const draft = draftFor(scene, match, rider);
      const gears = gearChoices(rider);
      const crash = planCells(state, rider, draft).hit >= 0;
      const locked = match.locked.includes(rider.id);
      const spaces = orderSpaces(draft);
      const rolled = match.checks?.[rider.id];
      const rule = swerveRule(state);
      let swerveText = '';
      if (rule === 'once') swerveText = t(canSwerve(state, rider) ? 'Console.SwerveReady' : 'Console.SwerveSpent');
      else if (rule === 'many') swerveText = t(rider.swerved ? 'Console.SwerveMany' : 'Console.SwerveReady', { tries: rider.swerved });
      me = {
        id: rider.id,
        name: rider.name,
        color: rider.color,
        planning,
        locked,
        crash,
        steers: [-1, 0, 1].map((steer) => ({
          steer,
          label: t(`Steer.${steer}`),
          active: draft.steer === steer,
          rotation: ((rider.dir + steer + 4) % 4) * 90,
        })),
        gearPips: Array.from({ length: rider.maxGear }, (_, index) => ({ on: index < draft.gear })),
        gearText: t(spaces === 1 ? 'Console.GearOne' : 'Console.GearMany', { gear: draft.gear, spaces }),
        canDown: planning && (draft.gear > gears[0]),
        canUp: planning && (draft.gear < gears[gears.length - 1]),
        gear: draft.gear,
        boost: draft.boost,
        canBoost: planning && (rider.energy > 0),
        energyPips: Array.from({ length: rider.maxEnergy }, (_, index) => ({ on: index < rider.energy - (draft.boost ? 1 : 0) })),
        energyText: t('Console.Charges', { left: rider.energy, of: rider.maxEnergy }),
        swerveText,
        checkText: rolled ? t('Console.Check', {
          label: rolled.label, total: rolled.total, dc: rolled.dc, result: t(`Degree.${rolled.degree}`),
        }) : '',
        surgeMax: rider.surge || 0,
        surge: draft.surge,
        surgePips: Array.from({ length: rider.surge || 0 }, (_, index) => ({ on: index < draft.surge })),
        canSurgeDown: planning && (draft.surge > 0),
        canSurgeUp: planning && (draft.surge < (rider.surge || 0)),
        lockLabel: t(crash ? 'Console.LockAnyway' : locked ? 'Console.Change' : 'Console.Lock'),
      };
      if (!planning) status = evading ?? t('Console.Moving');
      else if (crash) status = t('Console.Crash');
      else if (locked) status = t('Console.Waiting');
      else status = t('Console.Pick', { name: rider.name });
    } else if (!planning && !over) status = evading ?? t('Console.Moving');
    else if (isGM) status = t('Console.PickRider');
    else status = t(state.riders.some((entry) => canDrive(scene, entry)) ? 'Console.Out' : 'Console.Watching');

    let result = null;
    if (over) {
      result = state.winner === 'draw' ? t('Chat.Draw') : t('Chat.Win', { name: sideName(match, state.winner) });
      if (state.sealed) result = `${t('Chat.Sealed', { floor: sealedLine(match) })} ${result}`;
      status = result;
    }

    return {
      active: true,
      isGM,
      roundLabel: t('Console.Round', { round: state.round }),
      planning,
      over,
      sealedOn: !!state.rules.sealed,
      fading: state.rules.trail > 0,
      ruled: over && !!state.sealed,
      timed: planning && !!match.deadline,
      status,
      crash: !!me?.crash && planning,
      riders,
      me,
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    clearInterval(this.#clock);
    const tick = () => {
      const node = this.element?.querySelector('[data-timer]');
      const deadline = getMatch(canvas.scene)?.deadline;
      if (!node || !deadline) return;
      node.textContent = String(Math.max(0, Math.ceil((deadline - game.time.serverTime) / 1000)));
    };
    tick();
    this.#clock = setInterval(tick, 250);
  }

  _onClose(options) {
    clearInterval(this.#clock);
    super._onClose(options);
  }

  /* -------------------------------------------- */

  /** The scene, match and rider a click acts on, or null when it cannot act. */
  #target() {
    const scene = canvas.scene;
    const match = scene ? getMatch(scene) : null;
    if (!match || (match.state.phase !== 'plan')) return null;
    const rider = this.#current(scene, match);
    return rider ? { scene, match, rider } : null;
  }

  /** Change the drafted move. Also what the keys call. */
  draft(change) {
    const target = this.#target();
    if (!target) return false;
    const { scene, match, rider } = target;
    const now = draftFor(scene, match, rider);
    const changes = typeof change === 'function' ? change(now, rider) : change;
    if (changes) setDraft(scene, match, rider, changes);
    return true;
  }

  /** Lock in the drafted move. */
  lock() {
    const target = this.#target();
    if (!target) return false;
    const { scene, match, rider } = target;
    request(MESSAGES.order, { sceneId: scene.id, riderId: rider.id, order: draftFor(scene, match, rider) });
    return true;
  }

  static #onSteer(event, target) {
    this.draft({ steer: Number(target.dataset.steer) });
  }

  static #onGear(event, target) {
    this.draft((now) => ({ gear: now.gear + Number(target.dataset.step) }));
  }

  static #onBoost() {
    this.draft((now) => ({ boost: !now.boost }));
  }

  static #onSurge(event, target) {
    this.draft((now) => ({ surge: now.surge + Number(target.dataset.step) }));
  }

  static #onLock() {
    this.lock();
  }

  static #onSelect(event, target) {
    selectRider(target.dataset.riderId);
  }

  static #onRun() {
    if (canvas.scene) request('run', { sceneId: canvas.scene.id });
  }

  static async #onEnd() {
    if (!canvas.scene) return;
    const sure = await foundry.applications.api.DialogV2.confirm({
      window: { title: t('Console.EndTitle') },
      content: `<p>${t('Console.EndText')}</p>`,
    });
    if (sure) request('end', { sceneId: canvas.scene.id });
  }

  static #onSealed() {
    const scene = canvas.scene;
    const match = scene ? getMatch(scene) : null;
    if (match) request('sealed', { sceneId: scene.id, on: !match.state.rules.sealed });
  }

  static #onSetup() {
    game.modules.get(MODULE_ID).api.openSetup();
  }
}

let app = null;

/** The one console window, made the first time it is wanted. */
export function riderConsole() {
  app ??= new RiderConsole();
  return app;
}

/** Redraw the console if it is open. */
export function refreshConsole() {
  if (app?.rendered) app.render();
}

onDraftChange(refreshConsole);
