# Changelog

## 0.2.1

- Logging, the choice of which GM runs the match, and messages between clients now use Scorpious187's Module Library in place of this module's own copies. The game plays as before.
- Requires Scorpious187's Module Library 0.4.0. Foundry offers to update it with this module.

Checked with the module's own scripts. Not yet run in Foundry.

## 0.2.0

- Evade checks replace swerve checks. A rider no longer rolls to save themselves from any crash: a wall, a barrier or a trail that was there when the round began wrecks the bike, and a bike that has boxed itself in gets no roll. The Piloting check is for being cut off: another bike lays a trail across the rider's path during the round, or comes for the same space.
- An evade is three screens. "Collision Imminent!" holds the round, with the bikes ridden up to that moment, until the rider clicks Roll to Evade. The result is then written on the button, in red if the check failed. A check that is made brings up the Evade screen; one that is not wrecks the bike.
- In Starfinder 2e a character who fails the check and has a Hero Point sees the button flash, and can click it again to spend the point and roll once more.
- A rider who makes the check chooses what to do: stop, or turn left or right and finish the move that way. The map shows where each turn would go. The choice is a direction pad on screen, answered by a click or the arrow keys.
- With a lock-in timer on, each step has 20 seconds. The GM can answer for any rider; autopilots roll and choose for themselves.
- An evade check's DC is 15 plus 1 for every space the rider still had to cover when they were cut off, so being caught early in a long move is harder to get out of. It no longer goes by the rider's level, and no longer gets harder with every check in a match.
- The Piloting check at the start of each round is against DC 15 in Starfinder 2e for every rider. It used to be the standard DC for the rider's level, which put a spare space out of reach of a high-level character with no training.
- Head-ons have a right of way. The bike going faster that round gets to the space first and rides through with no check; the other has to evade. At the same speed both have to check, and a failed check wrecks the bike whatever the other does. If both make it, the right of way goes to the bike that was faster the round before, then to the higher check, then to a roll-off.
- A wrecked bike derezzes: it breaks into lit blocks that scatter across the floor and go out. Its token is taken off the board, and a disc in the rider's colour is left on the space where it went.
- The Game Over screen waits for the last wreck to be seen.

Run on Foundry 14.371 with Starfinder 2e 1.7.1 (GM's client).

## 0.1.0

First version.

- Turn-based trail-bike matches on a square-grid scene: every rider locks in a steer, a gear and an optional boost, then all bikes run at once.
- Locked moves are held on the GM's client until the round runs, so players cannot read each other's moves.
- Arena builder: three sizes, five layouts (open floor, pillars, cross, mirrored scatter, and fully random) and four colour schemes. Setup always works on an arena scene, building one if the world has none, so the scene the GM was looking at is never changed by accident. With a setting switched on, any other square-grid scene can be played on as it is, with its walls as barriers.
- Teams (up to four) or everyone for themselves.
- Autopilot for GM riders at easy, normal and hard. The GM sees every locked move and can change any of them.
- Written with Starfinder 2e in mind. Every rider rolls Piloting at the start of each round: a success gives one spare space to use that round, a critical success two.
- A rider about to wreck rolls Piloting to swerve: a success pulls the bike up short, a critical success keeps its gear. Each swerve after a rider's first in a match is 2 harder. The GM can allow one a match, or none.
- Piloting rank sets a bike's boost charges. D&D 5e uses Dexterity in Piloting's place; other systems roll flat. Pathfinder 2e is not supported.
- Rules the GM can set: fading trails, whether a wrecked rider's trail stays, a lock-in timer, and ruling on the match once the sides are walled off (by who would be left running, each bike counted on its own floor).
- Rider console with hotkeys, a preview of the planned move, and markers for where other bikes could get to.
- Bike tokens in each rider's colour for the length of the match.
- A sound while a bike moves, rising in pitch with its speed: a recorded engine (from Kenney's CC0 Sci-fi Sounds), a file of your own, or none. A crunchy 8-bit crash when a bike wrecks.
- Bikes move by their own "Drive" action and stay flat on the floor under Scorpious187's Token Movement.
- A Game Over screen names the winning rider or team when a match ends.
- Each round's wrecks and swerves, and the result, are reported in chat.

Run on Foundry 14.371 with Starfinder 2e 1.7.1 (GM's client) and with D&D 5e 6.1.2 (a GM's and a player's client together).
