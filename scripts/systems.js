/**
 * What a character sheet brings to the arena.
 *
 * Written with Starfinder 2e in mind: a rider's Piloting skill is what counts.
 * Three things come from it:
 *
 *   tier     0, 1 or 2 from the skill's proficiency rank. It sets how many
 *            boost charges the bike starts with (2, 3 or 4).
 *   speed    a Piloting check at the start of every round. A success gives
 *            one spare space to use that round, a critical success two.
 *   evade    a Piloting check when another bike cuts the rider off during
 *            a round. A success lets the rider stop, or turn left or right
 *            and finish its move; a stop is in first gear unless the check
 *            was a critical success. Its DC is 15 plus one for every space
 *            the rider still had to cover when it was cut off: the less of
 *            its move it had made, the less time it had to react. It does not
 *            go by the rider's level. (In code the check's kind is still
 *            'swerve'.)
 *
 * In D&D 5e Dexterity stands in: a Dexterity check for speed and a Dexterity
 * save to evade. In any other system the roll is a flat d20. Pathfinder 2e is
 * not supported: the module is not meant for it, so it gets the flat roll too.
 *
 * In Starfinder the roll is the system's own, so everything on the sheet that
 * touches the skill counts and the degree of success is the system's.
 * Elsewhere the four degrees are worked out the same way: beat the
 * DC by 10 for a critical success, miss it by 10 for a critical failure, and a
 * natural 20 or 1 moves the result one step.
 *
 * A preset never throws on an odd actor: anything it cannot read is rolled flat.
 */

import { MODULE_ID, SETTINGS } from './constants.js';

/** Boost charges by pilot tier. */
export const CHARGES_BY_TIER = Object.freeze([2, 3, 4]);

/** Boost charges for a rider when sheets are left out of it. */
export const EQUAL_CHARGES = 3;

/** Boost charges an autopilot gets by difficulty, when sheets count. */
export const CHARGES_BY_DIFFICULTY = Object.freeze({ easy: 2, normal: 3, hard: 4 });

/** Spare spaces by degree of success: critical failure, failure, success, critical success. */
export const SURGE_BY_DEGREE = Object.freeze([0, 0, 1, 2]);

/**
 * What an evade check's DC starts from, before the spaces still to cover are
 * added: 15 where a sheet's Piloting is rolled, and a little less where the
 * roll has less behind it, so the easiest evade is as hard as it was.
 */
const EVADE_BASE = Object.freeze({ sf2e: 15, dnd5e: 14, other: 10, autopilot: 15 });

/** What the module's own riders, which have no sheet worth reading, roll with. */
const AUTOPILOT = Object.freeze({ dc: 15, modifier: { easy: 3, normal: 6, hard: 9 } });

/**
 * Starfinder 2e: what the speed check at the start of each round is against.
 * One number for every rider, whatever their level: a DC that rose with the
 * rider's level made the same bike harder to ride the more experienced its
 * rider was, and put a spare space out of reach of a high-level character
 * with no training.
 */
const SPEED_DC = 15;

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
const t = (key) => game.i18n.localize(`GRIDRUNNERS.Check.${key}`);

/** Proficiency rank (0 untrained to 4 legendary) to tier. */
const tierOfRank = (rank) => (rank >= 3 ? 2 : rank >= 2 ? 1 : 0);

/** The Starfinder statistic an actor pilots with, or null. */
function pilotingStatistic(actor) {
  return actor?.skills?.piloting ?? null;
}

const actorLevel = (actor) => number(actor?.level) ?? number(actor?.system?.details?.level?.value) ?? 0;

const starfinder = {
  tier(actor) {
    const skill = pilotingStatistic(actor);
    // Characters have ranks. Creatures do not: judge them by the modifier against their level.
    if (actor.type === 'character') return tierOfRank(number(skill?.rank) ?? 0);
    const mod = number(skill?.mod ?? skill?.check?.mod);
    if (mod === null) return 0;
    const level = actorLevel(actor);
    return mod >= level + 12 ? 2 : mod >= level + 8 ? 1 : 0;
  },
  check(actor) {
    const skill = pilotingStatistic(actor);
    return {
      skill,
      mod: number(skill?.mod ?? skill?.check?.mod) ?? 0,
      dc: SPEED_DC,
      label: skill?.label ?? t('Piloting'),
    };
  },
  /** Hero Points a character has to spend on a reroll. Creatures have none. */
  heroPoints(actor) {
    if (actor.type !== 'character') return 0;
    return Math.max(0, number(actor.system?.resources?.heroPoints?.value) ?? 0);
  },
  async spendHeroPoint(actor) {
    const left = this.heroPoints(actor);
    if (left < 1) return false;
    await actor.update({ 'system.resources.heroPoints.value': left - 1 });
    return true;
  },
};

export const SYSTEM_PRESETS = Object.freeze({
  sf2e: starfinder,
  dnd5e: {
    tier(actor) {
      const mod = number(actor.system?.abilities?.dex?.mod);
      if (mod === null) return 0;
      return mod >= 4 ? 2 : mod >= 2 ? 1 : 0;
    },
    check(actor, kind) {
      const dex = actor.system?.abilities?.dex;
      const save = number(dex?.save?.value) ?? number(dex?.save) ?? number(dex?.mod);
      if (kind === 'swerve') return { mod: save ?? 0, dc: 15, label: t('DexSave') };
      return { mod: number(dex?.mod) ?? 0, dc: 12, label: t('Dexterity') };
    },
  },
});

const preset = () => SYSTEM_PRESETS[game.system.id] ?? null;

/** Does this system have anything to read from a sheet? */
export function systemSupported() {
  return !!preset();
}

/** Is this the actor the module makes for the GM's spare riders? */
function isDrone(actor) {
  return !!actor?.getFlag?.(MODULE_ID, 'drone');
}

/** A rider's pilot tier from its actor: 0, 1 or 2. */
export function pilotTier(actor) {
  if (!actor || isDrone(actor)) return 0;
  try {
    return Math.min(2, Math.max(0, preset()?.tier(actor) ?? 0));
  } catch {
    return 0;
  }
}

/** Hero Points an actor could spend to roll an evade check again. None outside Starfinder 2e. */
export function heroPoints(actor) {
  if (!actor || isDrone(actor)) return 0;
  try {
    return preset()?.heroPoints?.(actor) ?? 0;
  } catch {
    return 0;
  }
}

/** Spend one of an actor's Hero Points. Resolves to whether one was spent. */
export async function spendHeroPoint(actor) {
  if (!actor || isDrone(actor)) return false;
  try {
    return !!(await preset()?.spendHeroPoint?.(actor));
  } catch {
    return false;
  }
}

/** The degree of success of a d20 total against a DC: 0 critical failure to 3 critical success. */
export function degreeOf(total, dc, die) {
  let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (die === 20) degree += 1;
  if (die === 1) degree -= 1;
  return Math.min(3, Math.max(0, degree));
}

/**
 * The check a rider would make: what it adds, what it is called and the DC.
 *
 * The speed check each round is against one flat DC: 15 in Starfinder 2e and
 * for an autopilot, 12 in D&D 5e, 11 elsewhere. No DC goes by the rider's
 * level.
 *
 * An evade check is against a base (15 in Starfinder 2e and for autopilots, 14
 * in D&D 5e, 10 elsewhere) plus `spaces`: the spaces the rider still had to
 * cover when it was cut off.
 *
 * The world setting, if it is not 0, takes the place of the system's DC and of
 * the evade check's base.
 */
function checkFor(actor, { kind = 'speed', spaces = 0, difficulty = null } = {}) {
  const fixed = Number(game.settings.get(MODULE_ID, SETTINGS.swerveDC)) || 0;

  let check = { mod: 0, dc: 11, label: t('Flat') };
  let base = EVADE_BASE.other;
  if (!actor || isDrone(actor)) {
    check = { mod: AUTOPILOT.modifier[difficulty ?? 'normal'] ?? AUTOPILOT.modifier.normal, dc: AUTOPILOT.dc, label: t('Autopilot') };
    base = EVADE_BASE.autopilot;
  } else if (preset()) {
    try {
      check = preset().check(actor, kind);
      base = EVADE_BASE[game.system.id] ?? EVADE_BASE.other;
    } catch {
      // A flat roll will do.
    }
  }
  if (kind !== 'swerve') return { ...check, dc: fixed > 0 ? fixed : check.dc };
  if (fixed > 0) base = fixed;
  const more = Math.max(0, Math.round(Number(spaces) || 0));
  return { ...check, dc: base + more, base, spaces: more };
}

/**
 * What a rider's piloting check would be against, without rolling it:
 * `{dc, label}`, and for an evade check the `base` and the `spaces` added to it.
 */
export function pilotingDC(actor, options) {
  const { dc, label, base, spaces } = checkFor(actor, options);
  return { dc, label, base, spaces };
}

/**
 * Roll a rider's piloting check.
 * @param {Actor|null} actor
 * @param {object} [options]
 * @param {'speed'|'swerve'} [options.kind]
 * @param {number} [options.spaces]        For an evade check: the spaces the rider still had to cover; each raises the DC
 * @param {string|null} [options.difficulty]  For a rider on autopilot: easy, normal or hard
 * @returns {Promise<{total: number, dc: number, degree: number, label: string, roll: Roll}>}
 */
export async function pilotingCheck(actor, { kind = 'speed', spaces = 0, difficulty = null } = {}) {
  const check = checkFor(actor, { kind, spaces, difficulty });
  const { dc } = check;

  // Starfinder rolls the skill itself, with everything on the sheet that bears on it.
  if (check.skill?.roll) {
    try {
      const roll = await check.skill.roll({
        dc: { value: dc },
        skipDialog: true,
        createMessage: false,
        extraRollOptions: [MODULE_ID, `${MODULE_ID}:${kind}`],
      });
      if (roll && Number.isFinite(roll.total)) {
        const die = roll.dice?.[0]?.total;
        const degree = Number.isInteger(roll.degreeOfSuccess) ? roll.degreeOfSuccess : degreeOf(roll.total, dc, die);
        return { total: roll.total, dc, degree, label: check.label, roll };
      }
    } catch {
      // Fall through to a plain roll with the skill's modifier.
    }
  }

  const roll = await new Roll('1d20 + @mod', { mod: check.mod }).evaluate();
  return { total: roll.total, dc, degree: degreeOf(roll.total, dc, roll.dice[0]?.total), label: check.label, roll };
}
