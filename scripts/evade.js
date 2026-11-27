/**
 * The evade screens: what a rider sees when another bike cuts it off.
 *
 *   1. Collision imminent. The round holds and the rider is told they are
 *      about to crash, with one button: Roll to Evade. Nothing is rolled
 *      until it is clicked.
 *   2. The roll. The button's words become the result, red if the check
 *      failed. A rider with a Hero Point to spend sees the button flash:
 *      clicking it again spends the point and rolls once more.
 *   3. Evade, if the check was made: stop, or turn left or right. The choices
 *      are laid out as they lie on the map, like a direction pad: each turn
 *      sits on the side of the screen the bike would go to, Stop is in the
 *      middle, and the way ahead is marked shut. The arrow keys answer it the
 *      same way, and the key pointing back down the bike's own trail stops it.
 *      A check that failed wrecks the bike instead.
 *
 * The roll itself is made on the GM's client, like every other roll in a
 * match; these screens ask for it and show it. Everyone who does not drive
 * the bike sees a line saying what is happening. The GM gets the buttons for
 * every rider, so a player who has wandered off does not hold the match.
 */

import { MESSAGES } from './constants.js';
import { DIRS } from './engine.js';
import { getMatch, canDrive } from './state.js';
import { request } from './match.js';
import { guarded } from './logger.js';

const ID = 'gridrunners-evade';
const t = (key, data) => (data ? game.i18n.format(`GRIDRUNNERS.Evade.${key}`, data) : game.i18n.localize(`GRIDRUNNERS.Evade.${key}`));
const degree = (value) => game.i18n.localize(`GRIDRUNNERS.Degree.${value}`);

/** Make an element with a class and, if given, text. Text only: names come from tokens. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The screen that is up, if one is: `{root, key, mine, stage, sent, sceneId, riderId, dirs, primary, clock}`. */
let live = null;

/** Take the screen away, if it is up. */
export function hideEvade() {
  if (!live) return;
  clearInterval(live.clock);
  live.root.remove();
  live = null;
}

/** Send this user's answer. One answer a screen: the next screen comes from the GM. */
function send(choice) {
  if (!live?.mine || live.sent) return;
  live.sent = true;
  for (const button of live.root.querySelectorAll('button')) {
    button.disabled = true;
    button.classList.toggle('on', button.dataset.choice === choice);
  }
  request(MESSAGES.evade, { sceneId: live.sceneId, riderId: live.riderId, choice });
}

function button(className, choice, enabled = true) {
  const node = el('button', className);
  node.type = 'button';
  node.dataset.choice = choice;
  node.disabled = !enabled;
  node.addEventListener('click', () => send(choice));
  return node;
}

/** One square of the pad, placed where it lies on the map. */
function padButton(choice, dir, label, icon, enabled) {
  const node = button(`gr-evade-way ${choice}`, choice, enabled);
  node.style.gridColumn = String(dir === null ? 2 : 2 + DIRS[dir][0]);
  node.style.gridRow = String(dir === null ? 2 : 2 + DIRS[dir][1]);
  const glyph = el('i', icon);
  if (dir !== null) glyph.style.transform = `rotate(${dir * 90}deg)`;
  node.append(glyph, el('span', '', label));
  return node;
}

/** The warning and the roll: one big button, which the result is written on. */
function buildRoll(root, evade) {
  const { roll } = evade;
  const failed = !!roll && (roll.degree < 2);
  root.classList.add('alarm');
  root.classList.toggle('failed', failed);
  root.classList.toggle('passed', !!roll && !failed);
  root.append(
    el('h2', 'gr-evade-title', t('Imminent')),
    el('p', 'gr-evade-note', t('OneChance')),
  );

  // Before the roll the button asks for it. After, it is the result, and a click spends a Hero Point if one can be spent.
  const canReroll = failed && (evade.hero > 0);
  const act = button('gr-evade-roll', roll ? 'reroll' : 'roll', !roll || canReroll);
  if (!roll) act.append(el('i', 'fa-solid fa-dice-d20'), el('span', '', t('RollButton')));
  else {
    act.classList.add(failed ? 'fail' : 'pass');
    act.classList.toggle('flash', canReroll);
    act.append(el('b', '', String(roll.total)), el('span', '', degree(roll.degree)));
    act.setAttribute('aria-label', t('Roll', { label: roll.label, total: roll.total, dc: roll.dc, result: degree(roll.degree) }));
  }
  root.append(act);

  const made = { label: evade.label, dc: evade.dc, base: evade.base, spaces: evade.spaces };
  let against = t(evade.spaces === 1 ? 'AgainstOne' : 'Against', made);
  if (roll?.hero) against = `${against} ${t('WithHero')}`;
  if (canReroll) {
    root.append(el('p', 'gr-evade-hero', t(evade.hero === 1 ? 'HeroOne' : 'HeroMany', { count: evade.hero })));
    const crash = button('gr-evade-crash', 'crash');
    crash.textContent = t('TakeCrash');
    root.append(crash);
  }
  root.append(el('p', 'gr-evade-against', against));
  return act;
}

/** The made check: stop, left or right. */
function buildChoice(root, evade) {
  root.append(
    el('h2', 'gr-evade-title', t('Title')),
    el('p', 'gr-evade-note', t('Roll', { label: evade.roll.label, total: evade.roll.total, dc: evade.roll.dc, result: degree(evade.roll.degree) })),
  );
  const pad = el('div', 'gr-evade-pad');
  pad.append(
    padButton('left', (evade.dir + 3) % 4, evade.ways.left ? t('Left') : t('Shut'), 'fa-solid fa-arrow-up', !!evade.ways.left),
    padButton('stop', null, t('Stop'), 'fa-solid fa-stop', true),
    padButton('right', (evade.dir + 1) % 4, evade.ways.right ? t('Right') : t('Shut'), 'fa-solid fa-arrow-up', !!evade.ways.right),
  );
  // The way ahead: what the bike is evading.
  const ahead = el('span', 'gr-evade-ahead');
  ahead.style.gridColumn = String(2 + DIRS[evade.dir][0]);
  ahead.style.gridRow = String(2 + DIRS[evade.dir][1]);
  ahead.append(el('i', 'fa-solid fa-xmark'));
  ahead.setAttribute('aria-hidden', 'true');
  pad.append(ahead);
  root.append(pad, el('p', 'gr-evade-against', t('Keys')));
}

/** What someone who does not drive the bike is told. */
function buildWatching(root, evade, rider) {
  let line = t('Choosing', { name: rider.name });
  if (evade.stage === 'warn') line = t('AboutTo', { name: rider.name });
  else if (evade.stage === 'rolled') {
    line = t('Roll', { label: evade.roll.label, total: evade.roll.total, dc: evade.roll.dc, result: degree(evade.roll.degree) });
    root.classList.toggle('failed', evade.roll.degree < 2);
  }
  root.append(el('p', 'gr-evade-note', line));
}

function build(match, evade, rider, mine) {
  const name = (id) => match.state.riders.find((entry) => entry.id === id)?.name ?? '?';
  const root = el('div');
  root.id = ID;
  root.classList.toggle('watching', !mine);
  root.style.setProperty('--rider', rider.color);
  root.setAttribute('role', mine ? 'dialog' : 'status');
  root.setAttribute('aria-live', 'assertive');

  const why = t(evade.cause === 'head-on' ? 'HeadOn' : 'CutOff', { name: rider.name, other: name(evade.other) });
  root.append(el('p', 'gr-evade-kicker', why));
  let primary = null;
  if (!mine) buildWatching(root, evade, rider);
  else if (evade.stage === 'choose') buildChoice(root, evade);
  else primary = buildRoll(root, evade);

  if (mine && evade.deadline) {
    const clock = el('b', 'gr-evade-clock');
    clock.dataset.clock = '';
    root.append(clock);
  }
  return { root, primary };
}

/** Put the screen up, change it or take it away, to match what the scene says. */
export function refreshEvade(scene = canvas.scene) {
  guarded('evade screen', () => {
    const match = scene && (scene === canvas.scene) ? getMatch(scene) : null;
    const evade = match?.evade;
    const rider = evade && !evade.auto ? match.state.riders.find((entry) => entry.id === evade.id) : null;
    if (!rider || (match.state.phase !== 'run')) {
      hideEvade();
      return;
    }
    // Every step of an evade is a screen of its own.
    const key = [match.id, match.state.round, evade.tick, evade.id, evade.stage, evade.rolls, evade.hero, !!evade.settled].join(':');
    if (live?.key === key) return;
    const again = !!live;
    hideEvade();

    const mine = canDrive(scene, rider);
    const { root, primary } = build(match, evade, rider, mine);
    // Only the first screen of an evade slides in; the rest change in place.
    root.classList.toggle('still', again);
    document.body.append(root);
    live = {
      root,
      key,
      mine,
      stage: evade.stage,
      sent: false,
      sceneId: scene.id,
      riderId: rider.id,
      // The confirm key rolls. It never spends a Hero Point: that takes a click.
      primary: primary && !primary.disabled && (primary.dataset.choice === 'roll') ? 'roll' : null,
      // Which arrow key does what once there is a way out to choose, by the heading the key stands for.
      dirs: evade.stage === 'choose' ? {
        [(evade.dir + 3) % 4]: evade.ways.left ? 'left' : null,
        [(evade.dir + 1) % 4]: evade.ways.right ? 'right' : null,
        [(evade.dir + 2) % 4]: 'stop',
      } : {},
      clock: null,
    };
    if (mine && evade.deadline) {
      const tick = () => {
        const node = root.querySelector('[data-clock]');
        if (node) node.textContent = String(Math.max(0, Math.ceil((evade.deadline - game.time.serverTime) / 1000)));
      };
      tick();
      live.clock = setInterval(tick, 250);
    }
  });
}

/**
 * A heading key was pressed. If this user has an evade on screen the press is
 * used up, and if there is a way out to choose, the key chooses it.
 * @param {number} dir   0 north, 1 east, 2 south, 3 west
 * @returns {boolean} True if the key was the screen's to take.
 */
export function evadeKey(dir) {
  if (!live?.mine) return false;
  const choice = live.dirs[dir];
  if (choice) send(choice);
  return true;
}

/**
 * The confirm key was pressed. It rolls the check, if this user has one
 * waiting to be rolled.
 * @returns {boolean} True if the key was the screen's to take.
 */
export function evadeConfirm() {
  if (!live?.mine) return false;
  if (live.primary) send(live.primary);
  return true;
}
