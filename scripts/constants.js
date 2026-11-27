export const MODULE_ID = 'scorpious187s-gridrunners';
export const LIB_ID = 'scorpious187s-lib';

/** Scene flags, under this module's id. */
export const FLAGS = Object.freeze({
  /** What makes a scene an arena: `{cols, rows, blocked, palette, layout}`. */
  arena: 'arena',
  /** The match being played on the scene, as one JSON string (see state.js). */
  match: 'match',
});

/** Setting keys. World-scoped unless noted. */
export const SETTINGS = Object.freeze({
  /** Spaces a second the bikes travel when a round runs. */
  bikeSpeed: 'bikeSpeed',
  /** The number a piloting check has to reach; 0 leaves it to the game system. */
  swerveDC: 'swerveDC',
  /** Post each round's wrecks and evades to chat. */
  chatLog: 'chatLog',
  /** The last match setup the GM used, so the next one starts from it. */
  lastSetup: 'lastSetup',
  /** The arena scene last built or played on: where setup goes when opened from another scene. */
  lastArena: 'lastArena',
  /** Let matches be set up on scenes the module did not build. Off unless the GM asks for it. */
  anyScene: 'anyScene',
  /** Which sound the bikes make: a built-in one, 'custom' or 'off'. */
  bikeSound: 'bikeSound',
  /** The sound file used when the choice is 'custom'. */
  bikeSoundFile: 'bikeSoundFile',
  /** Client: how loud the bikes are; 0 is silent. */
  bikeVolume: 'bikeVolume',
  /** Client: show the Game Over screen when a match ends. */
  gameOverScreen: 'gameOverScreen',
  /** Client: mark the spaces other bikes could reach this round. */
  showReach: 'showReach',
  /** Client: open the rider console when a match starts. */
  autoOpen: 'autoOpen',
  debug: 'debug',
});

/**
 * The movement action bikes travel by, shown as "Drive". It is one of the
 * module's own, registered in main.js, because a system's `drive` action (the
 * second-edition systems have one) will not do: Scorpious187's Token Movement
 * animates that with a lift off the ground. This one is declared unmeasured
 * (`measure: false`), which is how Token Movement knows a move is done to a
 * token and not made on foot, so it leaves bikes alone: they drive flat along
 * the floor, with no footsteps.
 */
export const MOVE_ACTION = 's187Drive';

/** The module's own bike art, drawn facing down as Foundry expects token art to. */
export const BIKE_ART = `modules/${MODULE_ID}/assets/runner.svg`;

/** Who picks a rider's moves. */
export const PILOTS = Object.freeze({
  player: 'player',
  gm: 'gm',
  auto: 'auto',
});

/** Socket message types. */
export const MESSAGES = Object.freeze({
  /** Player to GM: `{sceneId, riderId, order}`. */
  order: 'order',
  /** Player to GM: `{sceneId, riderId}`, take a locked order back. */
  unlock: 'unlock',
  /** GM to everyone: `{sceneId, events, round}`, what just happened, for effects. */
  events: 'events',
  /**
   * Player to GM: `{sceneId, riderId, choice}`, a rider's answer to an evade. 'roll' rolls the check; after a
   * failed one, 'reroll' spends a Hero Point on another and 'crash' lets it stand; after a made one, 'stop',
   * 'left' or 'right' is the way out.
   */
  evade: 'evade',
});
