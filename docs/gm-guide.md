# Gridrunners: Gamemaster's Guide

This guide covers setting up a match, what every option does, how a round is played, and the rules. It is written for Gridrunners 0.2.0 on Foundry VTT v14.

**In this guide**

1. [The game in brief](#1-the-game-in-brief)
2. [Before you start](#2-before-you-start)
3. [Setting up a match](#3-setting-up-a-match)
4. [Running the match](#4-running-the-match)
5. [The rules](#5-the-rules)
6. [What a character sheet brings](#6-what-a-character-sheet-brings)
7. [Module settings](#7-module-settings)
8. [When something looks wrong](#8-when-something-looks-wrong)

---

## 1. The game in brief

Gridrunners is a duel on bikes that leave a wall of light behind them. Every rider picks a move in secret and locks it in. Then all the bikes drive at once. Anything a bike runs into wrecks it: the arena wall, a barrier, or any trail, its own included. The last side with a bike still running wins.

It is turn-based, so nobody needs fast hands. What matters is guessing where the others are going.

A rider's Piloting skill does two things. Each round it can give them a little extra speed, and when another bike cuts them off it gives them one roll to get out of the way.

A recorded match, with sound, is in [`media/gridrunners-evade-match.mp4`](media/gridrunners-evade-match.mp4).

---

## 2. Before you start

- Switch on both **Scorpious187's Gridrunners** and **Scorpious187's Module Library** in Manage Modules.
- A gamemaster has to be logged in for a match to run. All the rolls and all the moves are handled on the GM's side.
- Riders are tokens that take up **one space**. Bigger tokens are listed in setup but cannot be ticked.
- The module reads character sheets in **Starfinder 2e** and **D&D 5e**. In any other system it still plays, with flat d20 rolls. Pathfinder 2e is not supported.
- You do not need a map. The module builds its own arena.

---

## 3. Setting up a match

### Open setup

Choose the Token Controls on the left toolbar and click the **motorcycle** button.

![The Gridrunners button in the token controls](guide/01-toolbar-button.jpg)

Setup always works on an arena. If you click the button while looking at some other scene, you are taken to the arena you used last. If the world has no arena yet, one called "Gridrunners Arena" is built for you. Only your own view changes. Your players stay where they are, and the scene you were on is not touched.

The setup window has three panels, top to bottom: **Arena**, **Rules** and **Riders**.

![The match setup window](guide/02-match-setup.jpg)

### Arena

![The Arena panel](guide/03-setup-arena.jpg)

| Option | What it does |
|---|---|
| **Name** | The name of the new scene. Leave it empty and the arena is named for you. |
| **Size** | Small (24 by 16 spaces), Medium (32 by 22) or Large (40 by 28). Small suits two to four riders and ends quickly. |
| **Layout** | Where the barriers go. See below. |
| **Colours** | The look of the floor and walls: Circuit (cyan), Ember (orange), Ultraviolet or Whiteline. |
| **Build a new arena** | Makes a new scene with these choices and shows it to you. |
| **Redo this arena** | Changes the arena you are looking at to these choices. The scene and its tokens are kept. |

The layouts:

- **Open floor**: no barriers at all.
- **Pillars**: five blocks, one in the middle and four around it.
- **Cross**: a large cross in the middle.
- **Scatter (mirrored)**: barriers thrown down at random, but mirrored, so both ends get the same floor. Different every time.
- **Random**: the whole layout is made up, with nothing mirrored. The start lines are kept clear and the floor is always in one piece, but one side may get the better half.

The line under the buttons tells you which scene you are looking at and how big its arena is.

### Rules

![The Rules panel](guide/04-setup-rules.jpg)

| Option | Choices | What it does |
|---|---|---|
| **Sides** | Teams / Everyone for themselves | In Teams, up to four teams play, and each lines up along its own wall. Otherwise every rider is on their own and they are dealt round the four walls. |
| **Trails** | Stay all match / Last 12 spaces / Last 24 spaces | Whether a trail is permanent, or fades behind the bike so only the newest stretch is a wall. Fading trails make a longer, more open game. |
| **A wrecked rider's trail** | Vanishes / Stays as a wall | What happens to a trail when its bike wrecks. Vanishing opens the floor back up. |
| **Evade checks** | Every time / One a match / None | How often a rider who gets cut off may roll to evade. See [Evading](#evading). |
| **Seconds to lock in** | A number; 0 means no limit | The time riders have to choose each round. When it runs out, anyone who has not locked in goes straight on at the same gear. |
| **Piloting check each round** | On / off | On, every rider rolls Piloting at the start of each round for spare speed. See [Spare spaces](#spare-spaces). |
| **Sheets set the bikes** | On / off | On, a rider's boost charges come from their character sheet. Off, every bike has 3. |
| **Walled Off check** | On / off | On, the match is called as soon as the sides can no longer reach each other. Off, every match is played to the last bike. See [Walled off](#walled-off). |
| **Line riders up** | On / off | On, the riders are moved to start lines along the walls. Off, they start where their tokens stand, heading the way the tokens face. |
| **Bike tokens** | On / off | On, every rider's token becomes a bike in their colour for the match. Their own art comes back afterwards. |

Hold the pointer over **Evade checks** or any of the tick boxes for a reminder of what it does.

### Riders

![The Riders panel](guide/05-setup-riders.jpg)

Every one-space token on the arena is listed. **Tick** the ones riding in this match and untick the rest.

To get riders onto the list:

- **Add the players' characters** puts every player's assigned character on the arena.
- **Add a GM rider** adds a spare bike of your own, called "Runner 1", "Runner 2" and so on. Use these for opponents who are not anyone in particular.
- **Choose who to add...** then **Add as a rider** brings in any one actor. You can also drag an actor from the sidebar onto the setup window.
- **Only the selected tokens** ticks the tokens you have selected on the map and unticks all the others.

For each rider:

| Column | What it does |
|---|---|
| **Driven by** | *Its player*: whoever owns the token picks its moves. *The GM*: you do. *Autopilot: easy, normal* or *hard*: the module does. |
| **Team** | Cyan, Orange, Green or Magenta. Only shown when Sides is set to Teams. Tokens a player owns start on Cyan and everything else on Orange. |
| **Colour** | The colour of the bike and its trail. Riders on a team get shades of the team's colour unless you pick one yourself. |
| **Boosts** | How many boost charges the bike has. Leave it empty to have it worked out; the grey number is what the rider would get. |
| **Top gear** | The highest gear the bike has. Leave it empty for 3. |

How the autopilot plays at each level:

- **Easy** rides loosely and does not look ahead. It will blunder into dead ends.
- **Normal** keeps floor for itself, checks that a move leaves it somewhere to go next round, and is wary of spaces another bike could reach first.
- **Hard** does all that with very little randomness, stays well clear of other bikes' reach, uses boosts to win ground, and slows down to make its floor last once it is alone.

You can drive any rider yourself during the match whatever is chosen here, autopilots included.

### Start

Click **Start match**. A match needs at least two riders, on at least two sides.

The riders are lined up, their tokens become bikes, and the first round begins. When the match ends, every token gets its own art back and, if the riders were lined up, returns to where it stood.

---

## 4. Running the match

### The console

When a match starts, the **Gridrunners console** opens for you and for every player with a bike in it. It is where moves are picked. If it gets closed, click the motorcycle button again.

![Picking a move](guide/06-planning-a-move.jpg)

Your console lists every rider. **Click a rider's name** to see its move on the map and to pick or change it. That works for players' bikes and autopilots too, so you can cover for a player who has stepped away.

![The console](guide/07-console.jpg)

From the top:

- **Round** and a line saying what the match is waiting for.
- **Steer**: Left, Straight or Right. The arrows point the way the bike would go on the map.
- **Gear**: the minus and plus buttons change gear, one step a round. The line beside them gives the total spaces the move covers.
- **Boost**: adds 2 spaces to this round's move and uses up one charge.
- **Piloting check**: this round's roll, and the spare spaces it gave. Use the plus and minus to choose how many of them to spend.
- **Evade check ready**: the rider can still roll to evade.
- **Lock in**: commits the move. The button reads "Lock in anyway" if the move ends in a crash. After locking in, **Change move** takes it back until the round runs.

On the map, lit squares show the spaces the chosen move covers. Small dots show the spaces each other bike could reach this round.

Each line of the rider list reads like this:

| On the line | Meaning |
|---|---|
| **G3** | The gear the bike is in. |
| **+2** | Spare spaces it has this round. |
| **3 ⚡** | Boost charges left. |
| Shield | It can still roll to evade. |
| Under the name | Who drives it, and its team. |
| On the right | Choosing, Locked in, Moving or Wrecked. |

Your buttons at the bottom:

- **Run now** runs the round without waiting. Riders who have not locked in go straight on at the same gear.
- **Setup** opens match setup again.
- **End match** stops the match and puts the tokens back as they were.
- **Walled Off check: on / off** switches that rule during the match.

### A round, step by step

1. **Piloting check.** Every rider rolls. The result is shown in the console.
2. **Plan.** Each rider picks a steer, a gear, whether to boost, and how many spare spaces to use. Autopilots choose at once.
3. **Lock in.** Locked moves are hidden. No player can see another's move, and nothing shows on the map for anyone else.
4. **Run.** As soon as everyone has locked in (or the timer runs out, or you click Run now), all the bikes drive together.
5. **Evade.** If a bike is cut off by another during the run, everything holds while its rider rolls. See [Evading](#evading).
6. **Wrecks.** Any bike that hit something comes apart, and the next round begins.

![A match a dozen rounds in](guide/08-mid-match.jpg)

Each round's wrecks and evades are also written to chat, with the rolls.

### Keys

While the console is open, riders can use the keyboard:

| Key | Does |
|---|---|
| Arrow keys | Point the bike that way on the map. The arrow pointing backwards does nothing: a bike cannot reverse. |
| `1` `2` `3` | Pick a gear, if it is one step from the current gear or less. |
| `B` | Boost on or off. |
| `E` | Use one more spare space. |
| `Enter` | Lock in. |

All of these can be changed in Foundry's Configure Controls.

### When a bike wrecks

The bike breaks into lit blocks that scatter and go out, and its token is taken off the board. A disc in the rider's colour is left where it went.

![A bike coming apart](guide/12-wreck.jpg)

![The disc a wrecked bike leaves](guide/13-disc.jpg)

### When the match ends

Everyone gets a Game Over screen naming the winning rider or team. A click or any key takes it away. The console stays open so you can start again from **Setup**, or click **End match** to give the tokens back their own art.

![The Game Over screen](guide/14-game-over.jpg)

---

## 5. The rules

### Moving

- **Steer.** Before it moves, a bike turns a quarter turn left or right, or carries straight on. It cannot reverse, and it cannot turn again during the round (except to evade).
- **Gear.** A bike moves as many spaces as its gear: 1, 2 or 3. Every bike starts in first gear, and a gear can change by one step a round.
- **Boost.** Adds 2 spaces to one round's move. A bike has a small number of charges for the whole match.
- **Everyone moves at once.** The round is counted in ticks, and every bike moves one space per tick until it has covered its spaces. A bike covering 5 spaces is still going after a bike covering 2 has stopped. Crashes are judged on every tick.

### Spare spaces

At the start of each round every rider rolls Piloting against **DC 15**.

| Result | Spare spaces |
|---|---|
| Critical success | 2 |
| Success | 1 |
| Failure or critical failure | None |

Spare spaces are extra speed for that round only. The rider chooses how many to use, and can use none. The DC is the same for every rider, whatever their level.

### Trails and crashes

- Every space a bike leaves becomes a wall of light. It is a wall for everyone, the rider and their own team included.
- A bike wrecks if it drives into the **arena wall**, a **barrier**, a **wall drawn on the scene**, or **any trail**.

### Evading

A rider is committed to the move they locked in. Most crashes are simply crashes. But if **another bike cuts them off during the round**, they get one chance to get out of the way.

A rider is cut off in one of two ways:

- another bike lays its trail across their path *this round*, before they get there; or
- they and another bike go for the same space at the same moment (a **head-on**, below).

There is **no check** for anything the rider could see when they chose: the arena wall, a barrier, a wall on the scene, or a trail that was already there when the round began. A bike that has boxed itself in gets no roll to stay alive.

The evade goes in three screens for whoever drives the bike. Everyone else sees a line saying what is happening.

**1. Collision Imminent!** The bikes drive up to the moment of the cut-off and the round holds. Nothing is rolled until the rider clicks **Roll to Evade** (or presses `Enter`).

![Collision Imminent](guide/09-evade-warning.jpg)

**2. The roll.** The result is written on the button, in red if the check failed. In Starfinder 2e, a character who failed and has a **Hero Point** sees the button flash. Clicking it again spends the point and rolls once more, and that second roll stands. **Take the crash** keeps the point and accepts the wreck.

![A failed roll, with a Hero Point to spend](guide/10-evade-failed-roll.jpg)

**3. Evade.** If the check was made, the rider chooses:

- **Stop** where they are. The bike drops to first gear, unless the check was a critical success.
- Turn **Left** or **Right** and finish the rest of the move that way, keeping its gear.

The choices are laid out as they lie on the map, so each turn is on the side of the screen the bike would go to, and the way ahead is marked shut. A turn is only offered if the space beside the bike is free. The map shows where each turn would take the bike. The arrow keys work too, and the arrow pointing back down the bike's own trail stops it.

![Choosing how to evade](guide/11-evade-choice.jpg)

If the check fails, the bike wrecks.

**How hard the check is.** The DC is **15, plus 1 for every space the rider still had to cover** when they were cut off. The less of the move they had made, the less time they had to react.

| The move | Cut off after | Still to cover | DC |
|---|---|---|---|
| Third gear (3 spaces) | 2 clear spaces | 1 | 16 |
| Third gear (3 spaces) | 1 clear space | 2 | 17 |
| Third gear with a boost (5 spaces) | 2 clear spaces | 3 | 18 |
| Third gear, boost and 2 spare spaces (7 spaces) | 1 clear space | 6 | 21 |

The DC does not go by the rider's level.

**Who answers.** The rider's player sees the screens. You get the buttons for every rider, so you can answer for anyone. An autopilot rolls and chooses for itself, with a brief flash on the map. In a match with a lock-in timer, each screen has 20 seconds: the roll is then made for the rider, a failed roll stands, and a rider who does not choose stops.

**The Evade checks rule** in setup decides how often this is on offer: every time a rider is cut off, once per rider in a match, or never. With no checks, a rider who is cut off wrecks.

### Head-ons and right of way

A head-on is two bikes going for the same space on the same tick.

- **The faster bike gets there first.** The bike covering more spaces this round has the right of way. It makes no check and rides through. The slower bike has to evade.
- **At the same speed, nobody gets there first.** Both have to make the evade check.
  - A bike that fails its check wrecks, whatever the other bike does.
  - If only one makes its check, it picks a way out.
  - If both make it, one gets the right of way and rides through, and the other picks a way out. The right of way goes to the bike that was **faster the round before**. If that is a tie, it goes to the **higher evade check**. If that is a tie too, there is a **roll-off**.

Speed here means all the spaces a bike set out to cover that round: gear, boost and spare spaces together.

The faster bike rides through with no check even when evade checks are switched off.

One thing to know: riding through only helps at a crossing. If two bikes meet nose to nose on the same line, the faster one rides through the contested space and then hits the trail the slower bike has been laying. It could see that trail, so there is no check.

### Walled off

Once the trails have cut the arena up so that no bike can reach an opposing bike, the rest of the match would just be each rider crawling around their own patch. With the **Walled Off check** on, the match is called then, by working out who would be left running:

- Each bike is good for one more round for every open space it can still reach. Floor is not pooled across a team.
- When a bike runs out, its trail goes (if wrecked trails vanish), which may open floor for the bikes beside it.
- The side with the last bike running wins. The Game Over screen shows how many rounds each bike had left.
- If a vanishing trail would let opposing bikes meet again, the match is not called and plays on.

You can switch the check on or off from your console during a match. If a match has just been called and you think it should be played out, switch the check off: the ruling is taken back and the match carries on from where it stopped.

The check is not used while trails fade.

### Winning

The last side with a bike still running wins. If the last bikes wreck in the same round, it is a draw.

---

## 6. What a character sheet brings

| System | Rolls with | Speed check DC | Boost charges (2 / 3 / 4) |
|---|---|---|---|
| **Starfinder 2e** | Piloting | 15 | By Piloting rank: up to trained / expert / master or better |
| **D&D 5e** | A Dexterity check for speed, a Dexterity save to evade | 12 | By Dexterity modifier: below +2 / +2 or +3 / +4 or more |
| **Anything else** | A flat d20 | 11 | 3 for everyone |

- In Starfinder 2e the roll is the system's own Piloting roll, so anything on the sheet that affects Piloting counts, and the four degrees of success are the system's. Creatures roll their own Piloting too.
- An evade check starts from 15 in Starfinder 2e, 14 in D&D 5e and 10 where no sheet is read, plus the spaces still to cover.
- **Hero Points** (Starfinder 2e characters only) can be spent to roll a failed evade check again, once per check.
- **GM riders and autopilots** with no sheet roll +3, +6 or +9 by difficulty against DC 15, and get 2, 3 or 4 boost charges.
- With **Sheets set the bikes** off, every bike has 3 boost charges. You can always set a rider's boosts and top gear by hand in setup.
- Players do not roll anything themselves. The rolls are made for them and shown in the console, and on the evade screens.

---

## 7. Module settings

These are in **Configure Settings**, under Scorpious187's Gridrunners. The first group is yours to set for the whole table. The second is each person's own.

![The module's settings](guide/15-settings.jpg)

**For the whole table (GM only)**

| Setting | What it does |
|---|---|
| **Bike speed** | How fast the bikes travel on screen when a round runs. It only changes how the round looks. |
| **Piloting difficulty** | Leave it at 0 to use the DCs in this guide. Any other number replaces the speed check's DC, and the 15 an evade check starts from. Set it to 12, for instance, and an evade is against 12 plus the spaces still to cover. |
| **Report rounds in chat** | Posts each round's wrecks and evades, and the result of the match, to chat. |
| **Bike sound** | The sound bikes make when they move: the built-in engine, a file of your own, or no sound. "No sound" also silences the crash. |
| **Your own bike sound** | The file to use when Bike sound is set to a file of your own. A short, even drone loops best. |
| **Allow matches on any scene** | Off, setup only works on arenas the module built, so no other scene can be changed by accident. On, setup stays on whatever scene you are viewing: the whole map is the arena and its walls are barriers. |

**For each person**

| Setting | What it does |
|---|---|
| **Bike volume** | How loud the bikes and crashes are for you. 0 is silent. |
| **Show where other bikes could go** | The dots on the map marking where each other bike could reach this round. |
| **Open the console when a match starts** | Opens the console by itself when a match you have a bike in begins. |
| **Game Over screen** | Shows the Game Over screen when a match ends. |
| **Debug logging** | Extra detail for troubleshooting. Leave it off. |
| **Disable update notifications** | Stops the notices about new versions of this module, for you. |

---

## 8. When something looks wrong

| What you see | Why, and what to do |
|---|---|
| "A match needs riders on at least two teams." | Everyone ticked is on the same team. Change a rider's Team in setup. |
| A token is listed as "(not 1 space)" and cannot be ticked. | Only one-space tokens can ride. Use a different token, or add a GM rider. |
| A player cannot drag their token. | That is deliberate while a match is on. Bikes are moved from the console. |
| A player has no controls in their console. | Their rider's **Driven by** is not set to *Its player*, or they do not own the token. You can pick the move for them by clicking the rider's name in your console. |
| Setup took you to a different scene. | It took you to your arena. Only your view moved. To play on a scene of your own, switch on *Allow matches on any scene*. |
| The match was called early. | That is the Walled Off check. Switch it off from your console to take the ruling back and play on. |
| A rider got no roll before wrecking. | They hit something that was already there when the round began, or evade checks are set to None, or set to One a match and theirs is used. |
| You reloaded mid-round and the round started over. | Locked moves are kept only in the GM's memory, so that players cannot read them. After a reload the round's planning begins again. |
| No sound. | Check Bike sound in the settings, your own Bike volume, and Foundry's Interface volume. |
| "No GM is connected to run the match." | A gamemaster has to be logged in for moves to be taken. |

Other things worth knowing:

- Square grids only.
- The module never moves anyone's view of the map.
- Tokens keep their own art and place. Both come back when the match ends.
