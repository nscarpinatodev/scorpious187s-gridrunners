/**
 * The Game Over screen: when a match ends, every client's board is covered by
 * a screen saying who won.
 *
 * Its look is the arena's: a dark floor, thin lit lines, wide-set lettering,
 * and the winner in their own colour. The lettering is Bruno Ace, which ships
 * with Foundry, so nothing has to be fetched. A click, any key, or half a
 * minute takes the screen away.
 */

import { MODULE_ID, SETTINGS } from './constants.js';
import { sideName } from './state.js';
import { guarded } from './logger.js';

const ID = 'gridrunners-gameover';
const LINGER_MS = 30000;

const t = (key, data) => (data ? game.i18n.format(`GRIDRUNNERS.GameOver.${key}`, data) : game.i18n.localize(`GRIDRUNNERS.GameOver.${key}`));

/** Make an element with a class and, if given, text. Text only: names come from tokens. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Build the screen's contents for a finished match. */
function build(match) {
  const { state } = match;
  const teams = match.mode === 'teams';
  const colorOf = (team) => (teams ? match.teams?.[team]?.color : state.riders.find((rider) => rider.team === team)?.color) ?? '#f2f6ff';
  const draw = state.winner === 'draw';

  const frame = el('div', 'gr-over-frame');
  frame.append(
    el('p', 'gr-over-kicker', t('Kicker', { round: state.round })),
    el('h1', 'gr-over-title', t('Title')),
    el('div', 'gr-over-rule'),
  );

  if (draw) {
    frame.append(el('p', 'gr-over-winner', t('Draw')));
  } else {
    const name = sideName(match, state.winner);
    frame.append(
      el('p', 'gr-over-label', t('Winner')),
      el('p', 'gr-over-winner', teams ? t('Team', { name }) : name),
    );
    if (teams) {
      const riders = el('ul', 'gr-over-riders');
      for (const rider of state.riders.filter((entry) => entry.team === state.winner)) {
        riders.append(el('li', rider.alive ? '' : 'out', rider.name));
      }
      frame.append(riders);
    }
  }

  // A walled-off match that was ruled on shows how many more rounds each bike was good for.
  if (state.sealed) {
    const scores = el('div', 'gr-over-scores');
    scores.append(el('p', 'gr-over-label', t('Sealed')));
    const list = el('dl');
    for (const [id, rounds] of Object.entries(state.sealed).sort((a, b) => b[1] - a[1])) {
      const rider = state.riders.find((entry) => entry.id === id);
      const item = el('div');
      item.style.setProperty('--side', rider?.color ?? '#f2f6ff');
      item.append(el('dt', '', rider?.name ?? '?'), el('dd', '', String(rounds)));
      list.append(item);
    }
    scores.append(list);
    frame.append(scores);
  }

  frame.append(el('p', 'gr-over-continue', t('Continue')));
  frame.style.setProperty('--win', draw ? '#f2f6ff' : colorOf(state.winner));
  return frame;
}

let live = null;

/** Take the screen away, if it is up. */
export function hideGameOver() {
  if (!live) return;
  clearTimeout(live.timer);
  window.removeEventListener('keydown', live.onKey, true);
  live.root.remove();
  live = null;
}

/**
 * Put the Game Over screen up for a finished match.
 * @param {object} match   From `getMatch`: its state must be over
 */
export function showGameOver(match) {
  if (!match || (match.state.phase !== 'over')) return;
  hideGameOver();

  const root = el('div');
  root.id = ID;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'false');
  const frame = build(match);
  root.setAttribute('aria-label', [...frame.querySelectorAll('p, h1, li, dt, dd')].map((node) => node.textContent).join('. '));
  root.append(frame);
  document.body.append(root);

  const close = () => hideGameOver();
  const onKey = (event) => {
    // A modifier on its own is someone reaching for a shortcut, not dismissing the screen.
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    close();
  };
  root.addEventListener('click', close);
  window.addEventListener('keydown', onKey, true);
  live = { root, onKey, timer: setTimeout(close, LINGER_MS) };
}

/** Show the screen if this user wants it. */
export function announceGameOver(match) {
  guarded('game over screen', () => {
    if (game.settings.get(MODULE_ID, SETTINGS.gameOverScreen)) showGameOver(match);
  });
}
