# Scorpious187's Gridrunners

A turn-based trail-bike duel played on a Foundry VTT scene. Every rider picks a move and locks it in; then all the bikes run at once, each leaving a wall of light behind it. Touch a wall or a trail and you are out.

Written with Starfinder 2e in mind: a rider's Piloting skill gives them spare speed each round and a chance to pull out of a crash. It also plays in D&D 5e and, with flat rolls, in other systems. Pathfinder 2e is not supported.

For Foundry VTT v14. Requires [Scorpious187's Module Library](https://github.com/nscarpinatodev/scorpious187s-lib).

**Running the game? Read the [Gamemaster's Guide](docs/gm-guide.md):** setup, every option and setting, how a round is played, and the rules, with pictures.

![A match in progress](docs/screenshots/03-mid-match.jpg)

## How a round goes

1. **Piloting check.** Every rider rolls Piloting. A success gives one spare space to use this round, a critical success two.
2. **Plan.** Each rider picks a steer (left, straight or right), a gear, whether to burn a boost, and how many of their spare spaces to use. Players pick for their own token in the rider console. The GM picks for theirs, or leaves them to the autopilot.
3. **Lock in.** Locked moves are held on the GM's client and are in nobody else's data, so no player can read another's move. If there is a timer, a rider who has not locked in when it runs out goes straight on at the same gear.
4. **Run.** All bikes move together, one space per tick. A bike in gear 3 moves on three ticks and a bike in gear 1 on one, so fast riders keep going after slow ones stop. Crashes are judged on every tick.
5. **Evade.** A rider cut off by another bike during the run is warned that a collision is imminent, and gets one roll: Piloting. If they make it they choose left, stop or right. If they do not, the bike wrecks.
6. **Count.** A wrecked bike comes apart and leaves a disc in its rider's colour where it went. The last side with a bike still running wins.

![Planning a move](docs/screenshots/02-planning-a-move.jpg)

## Rules

| | |
|---|---|
| **Steer** | A quarter turn left or right, or straight on, made before the bike moves. No reversing. |
| **Gear** | 1 to 3 spaces a round. It changes by one step a round. |
| **Boost** | Adds 2 spaces to one round's move. A bike has a few charges for the match. |
| **Spare spaces** | From the round's Piloting check: one on a success, two on a critical success. The rider uses as many of them as they like, that round only. |
| **Trail** | Every space a bike leaves is a wall for everyone, the rider and their team included. |
| **Crash** | Entering the arena wall, a barrier, a wall on the scene or any trail. |
| **Head-on** | Two bikes going for the same space on the same tick. The one going faster this round (more spaces to cover) gets there first: it rides through, with no check, and the other has to evade. At the same speed nobody gets there first, and both have to evade. |
| **Evade check** | A rider is committed to the move they locked in. If another bike cuts them off during the round, by laying a trail across their path or by a head-on, the round holds and they get one Piloting check. On a success the rider chooses: **stop** where they are, or turn **left** or **right** and finish the move that way. A turn is only on offer if the space beside the bike is free. Stopping drops the bike to first gear, unless the check was a critical success. On a failure the bike wrecks, whatever the other bike does. |
| **Evade DC** | 15, plus 1 for every space the rider still had to cover when they were cut off: the spaces they set out to cover, less the clear ones they got. Third gear and cut off after two clear spaces is DC 16; third gear with a boost and cut off after two is DC 18. The less of the move was made, the less time there was to react. It does not go by the rider's level. |
| **Right of way** | If both bikes in a same-speed head-on make their checks, one rides through and the other picks a way out. It goes to the bike that was faster the round before; then to the higher check; then to a roll-off. |
| **Hero Points** | In Starfinder 2e, a character who fails the evade check and has a Hero Point may spend it to roll again, once. The second roll stands. |
| **No check** | There is no evade check for the arena wall, a barrier, a wall on the scene, or a trail that was already there when the round began. The rider could see those when they chose, so the bike wrecks. A bike that has boxed itself in gets no roll to stay alive. |
| **Walled off** | Once no bike can reach an opposing bike, the match is ruled on by working out who would be left running. Each bike is good for one more round per open space it can reach itself; a team's floor is not pooled. When a bike runs out its trail goes (if wrecked trails vanish), which opens floor for the bikes beside it. If that would let opposing bikes meet again, the match plays on instead. Not used while trails fade. |

The GM can also have trails fade after 12 or 24 spaces, leave a wrecked rider's trail standing, allow one evade check a match or none, and switch the Piloting check each round, the Walled Off check and the timer on or off. The Walled Off check can also be switched from the GM's console during a match; switched off on a match it has just ended, it takes the ruling back and the match plays on.

![The evade prompt](docs/screenshots/07-evade-prompt.jpg)

An evade goes in three steps, each a screen for whoever drives the bike:

1. **Collision Imminent!** The bikes ride up to the moment and the round holds. Nothing is rolled until the rider clicks **Roll to Evade** (or presses Enter).
2. **The roll.** The result is written on the button, in red if the check failed. A character with a Hero Point sees the button flash: clicking it again spends the point and rolls once more. "Take the crash" keeps the point.
3. **Evade.** If the check was made, the choices are laid out as they lie on the map: each turn is on the side of the screen the bike would go to, Stop is in the middle, and the way ahead is marked shut. Click one, or press the arrow key for that side; the arrow pointing back down the bike's own trail stops it. The map shows where each turn would take the bike, in red if it would hit something.

In a match with a lock-in timer each step has 20 seconds: the roll is then made for the rider, a failed roll stands, and a rider who does not choose stops. The GM can answer for any rider. An autopilot rolls and chooses for itself. The roll is made on the GM's client, like every other roll in a match.

![A bike coming apart](docs/screenshots/08-derez.jpg)

## Sides

- **Teams**: up to four teams. Each lines up along its own wall. Riders on a team wear shades of the team's colour.
- **Everyone for themselves**: riders are dealt round the four walls and each has a colour of their own.

## What a character sheet brings

![A Piloting check in Starfinder 2e](docs/screenshots/05-sf2e-piloting-check.jpg)

| System | Rolls with | Against | Boost charges (2 / 3 / 4) |
|---|---|---|---|
| Starfinder 2e | Piloting | DC 15 | Piloting rank: up to trained / expert / master or better |
| D&D 5e | A Dexterity check for speed, a Dexterity save to evade | DC 12 | Dexterity modifier below +2 / +2 or +3 / +4 or more |
| Anything else | A flat d20 | 11 | 3 for everyone |

In Starfinder 2e the roll is the system's own skill roll, so whatever on the sheet bears on Piloting counts, and the degree of success is the system's. Creatures roll their own Piloting too. The checks are rolled for the riders by the GM's client and shown in the console; evade checks are also reported in chat.

The module's own GM riders have no sheet. They roll +3, +6 or +9 against DC 15 by autopilot difficulty, and get 2, 3 or 4 boost charges.

The DCs in the table are for the speed check at the start of each round, and are the same for every rider whatever their level. An evade check does not use them: it is against 15 (14 in D&D 5e, 10 where no sheet is read) plus the spaces still to cover, as above. A world setting replaces the table's DC, and the 15, with a number of your choosing. With "Sheets set the bikes" off, every bike has 3 boost charges. The GM can set any rider's charges and top gear by hand in setup.

## Running a match

The [Gamemaster's Guide](docs/gm-guide.md) goes through all of this step by step. In short:

Open **Gridrunners** from the token controls (the motorcycle button). Setup always works on an arena scene. If you open it while looking at any other scene, you are taken to the arena you last used, and if the world has no arena yet one is built for you. Only your own view changes; the scene you were on, and the one your players are on, are left alone.

![Match setup](docs/screenshots/01-match-setup.jpg)

1. **Build an arena.** Pick a size, a layout (open floor, pillars, cross, scatter or random) and a colour scheme, then *Build a new arena*. The module makes the scene and shows it to you. *Redo this arena* gives the arena you are looking at a new size, layout or colours in place, keeping the scene and its tokens. Scatter throws barriers down at random but mirrored, so both ends get the same floor. Random makes the whole layout up, different every time and not mirrored: the start lines stay clear and the floor is always in one piece, but one side may get the better of it. To play on a scene of your own instead, switch on *Allow matches on any scene* in the module settings: then setup stays on the scene you are viewing, the whole map is the arena and its walls are barriers.
2. **Choose the riders.** Every one-space token on the scene is listed with a tick box: tick who is riding, untick who is not. *Only the selected tokens* ticks whatever you have selected on the map. To bring in someone who is not on the scene, choose them in the *Choose who to add* list, or drag their actor from the sidebar onto the setup window. *Add the players' characters* adds every player's assigned character at once, and *Add a GM rider* adds a spare bike of the GM's.
3. **Choose who drives.** Each rider is driven by its player, by the GM, or by the autopilot at easy, normal or hard.
4. **Start.** Riders are lined up along the walls and given bike tokens in their colours. Their own art, and where they stood, come back when the match ends.

Riders steer from the console, or with the keys while it is open: the arrow keys point the bike on the map, `1` `2` `3` pick a gear, `B` toggles boost, `E` uses one more spare space and `Enter` locks in. All of them can be changed in Configure Controls.

The GM's console shows every rider. Click a rider's name to see its locked move on the map and change it, autopilots included. *Run now* runs the round without waiting.

## Notes

- Square grids only.
- Riders must be tokens one space in size.
- While a match is on, a rider's token cannot be dragged.
- The module never moves anyone's view.
- With Scorpious187's HUD UI active, the windows take its colours.
- Bikes travel by a movement action of their own, "Drive", which Scorpious187's Token Movement leaves alone: they stay flat on the floor and make no footsteps.
- When a match ends, every client gets a Game Over screen in the arena's own style, naming the winning rider or team. A click or any key takes it away; each player can switch it off.
- A bike hums while it moves, higher the faster it goes, and a wreck is a crunchy 8-bit crash. The GM picks the bike sound in the module settings (the built-in engine, a file of your own, or none); each player sets their own volume. Credits for the recordings are in `assets/sounds/CREDITS.md`.
- If the GM reloads mid-round, the round's planning starts again: locked moves are kept in memory only, by design.

## For macros and other modules

`game.modules.get('scorpious187s-gridrunners').api`:

| | |
|---|---|
| `openSetup()` / `openConsole()` | Open the windows. |
| `rebuildArena({size, layout, palette}, scene)` | Change an arena the module built, in place. |
| `buildArena({name, size, layout, palette})` | Create an arena scene. Sizes `small`, `medium`, `large`; layouts `open`, `pillars`, `cross`, `scatter`, `random`; palettes `circuit`, `ember`, `violet`, `mono`. |
| `getMatch(scene)` / `getArena(scene)` | The match and the arena as plain data. |
| `startMatch(config, scene)` | Start a match from a full setup. See `startMatch` in `scripts/match.js` for the shape. |
| `submitOrder(riderId, {steer, gear, boost, surge}, scene)` | Lock in a move for a rider you may drive. `surge` is how many spare spaces to use. |
| `runRound(scene)` / `endMatch(scene)` | GM only. |
| `showGameOver(scene)` | Put the Game Over screen up again for a finished match, on this client. |

## Development

The rules live in `scripts/engine.js` and the arena generator in `scripts/arena.js`. Neither touches Foundry, so they are checked under Node:

```
node tools/check.mjs
```

`mockup/index.html` is the standalone HTML mockup the design started from.
