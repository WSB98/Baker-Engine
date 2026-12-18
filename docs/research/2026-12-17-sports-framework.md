# Sports framework: turns, dice, a carried ball and a field, played back as motion

2026-12-17. Asked for by Ensonya RTS's owner: their campaign sport, Sports Ball, as a mini game, built
on a general framework in Baker so that NPCs anywhere can interact by the same pieces (a turn, a roll,
a thing handed over or snatched, a place one may not stand). This is a dated snapshot of the design;
`docs/modules/play.md` is the reference for what is built.

Section 1 says what a sport needs that Baker already has. Section 2 is what goes into Baker, section 3
what stays in the game. Section 4 is how a turn-based ruling plays back as smooth motion, and section 5
how a code-made world lets a match change while it runs. Section 6 is the order of building.

## 1. What is already built (read 2026-12-17)

- **`play`** (pure; imports `math`, `physics`, `nav`): `Reaction` (a body's shake, stagger and loss of
  control after a hit), `Effects` (timed modifiers on named stats), `Held` and `Pickups` (one item an
  actor carries, spots that give one), `Throws` and `aimThrow` (closed-form arcs swept against upright
  cylinders), `strikeTargets` (who stands in a reach arc), `Spawners`, `EventStream` (the sim writes,
  readers read at their own pace).
- **`physics/contact.ts`**: planar bodies with mass; a shove is an impulse.
- **`art`**: `gait.ts` (a stride is a pace; `strideFor` and `cycleOf` keep the feet on the ground at
  any speed), `hands.ts` (`Hands`: `equip`, `play(SWINGS.throw, hand, { lands })` with the release
  timed by the game, `handAt` for where the fist is), and the cast's acts (`guard`, `reel`, `fall`,
  `tumble`, `thrust`, `cast`, `idle` and more), all on the stage clock in the vertex shader.
- **`nav`**: walk grids and steering, for getting round things on the way to a spot.

What none of these has is time in turns: an order of who acts, a budget of what each may do on their
turn, a roll against a number, and a thing that belongs to one actor and then to another.

## 2. What goes in Baker: six small pieces in `play`

All pure and deterministic, all with no knowledge of any sport. Every random number comes from a
`rand: () => number` the game hands in (a `math` `stream` for a mini game, or a function over
`kernel`'s RNG held in a game's state, which `play` may not import).

| File | What | Who else would use it |
|---|---|---|
| `dice.ts` | `rollDie`, `rollD20` with advantage and disadvantage, `check` (a d20 plus a bonus against a number), `contest` (two checks, the higher wins, a tie keeps things as they are), `chanceOf` and `chanceOfContest` (exact odds, for a bot), `band` (an outcome table: the row a total falls in) | any tabletop-flavoured rule: a lock picked, a haggle, a brawl, a test of strength at a fair |
| `turns.ts` | `Initiative` (an order rolled once, ties broken by bonus then by seed, kept across interruptions), `Economy` (one actor's action, bonus action, reaction and feet of movement for a turn; a reaction comes back at the start of one's own turn), `Rounds` (the round, whose turn, a limit) | a battle by turns, a council where each speaks in turn, a duel |
| `carry.ts` | `Carry`: one thing with a state, `held` by an actor, `loose` at a spot, or `flying` from a spot to a spot over seconds; `give`, `drop`, `launch`, `land`. `crossing(from, to, bodies, reach)`: who stands near enough a flight's line to reach for it, in order along the line (an interception or a catch is a reaction window) | a ball, a stolen purse, a torch passed down a line, a key thrown to a prisoner |
| `field.ts` | `Field`: bounds and zones (a circle or a box), each saying who `may` enter it and whom it `keeps`; `allowed(p, who)`, `clampMove(from, to, who)` (a move stopped at the edge of a zone one may not enter, or kept inside one that holds), `settle(p, who)` (a shoved body or a picked spot moved to the nearest place allowed). Start spots stay the game's: a list of points needs no module | a market's stalls, a shrine only priests enter, a duelling ring |
| `utility.ts` | `decide(options, considerations, rand, temper)`: each option scored by weighted considerations (0 to 1 each), the best taken, a little seeded noise so two bots don't play alike. Considerations are data rows a game writes per role | every NPC that chooses: a goalie, a hawker, a guard on a round |
| `beats.ts` | `Beats`: a timeline a turn's ruling is played back on. The sim's events become beats (a run of so many seconds, a throw, a tackle); `at(now)` gives the current beat and how far through it is; the sim waits while the timeline is busy. Pure, on whatever clock the game passes | any turn-based game shown in real time: a battle's attack played out, a ship's broadside |

A match clock is `Rounds` with a limit plus the game's own phase (play, a reset after a goal, a
shoot-out): too small to be a module of its own.

What does not go in Baker: the shape of a sport's action table. A general "action language" (a check
spec with abilities, skills, ranges and outcomes as data) has one user today; Ensonya's rules compose
the pieces above directly and the table stays a typed row in the game. If a second turn-based game
wants the same rows, the shape moves into Baker then (extract, don't design).

### 2.1 The dice in detail

- `rollD20(rand, { advantage, disadvantage })`: both cancel, as the SRD has it. Returns the dice
  rolled and the one kept, so a callout can show "14 (3)".
- `check(rand, bonus, target, options)`: `{ roll, total, success }` where success is `total >= target`
  (an attack against Armour Class, a save against a DC). A rule that needs "higher than" (Sports Ball's
  pass) asks for `target + 1`.
- `contest(rand, a, b)`: `{ a, b, winner }`, winner `'a'`, `'b'` or `'tie'`. The rule decides what a
  tie means (Sports Ball's tackle and steal: the one acting must be higher, so a tie fails).
- `chanceOf(bonus, target)` and `chanceOfContest(a, b)`: exact, from the twenty faces (and four hundred
  pairs), with advantage. A bot weighs a pass against a shot by its odds, with no sampling.
- `band(rows, total)`: rows `{ upTo, value }` in order, the last open; Sports Ball's shot table is one.

### 2.2 The turn kit in detail

The SRD's turn: on it, a creature moves up to its speed and takes one action and possibly one bonus
action; between its turns it has one reaction. `Economy` holds exactly that, with `spend('action')`,
`move(feet)` and `can(...)`, and a `dash()` that adds its speed again. `Rounds` walks the order; a
reset after a goal does not touch it ("initiative continues"), which is why the order and the round are
separate from where everyone stands.

### 2.3 The carried thing

`Carry` keeps one state at a time, as a discriminated union, changed by verbs (`give`, `drop`,
`launch`, `land`); the game writes its own events for them, as it knows why each happened (a catch, a
steal, a fumble). A flight carries its start and end and its seconds; where it is at a moment is a
`Throws`-style arc the view draws (the sim needs only who reaches it). `crossing` takes a flight's line and every body that may react, and
gives those within reach of the line, nearest the start first, with the share along the line where they
meet it: the reaction window, opened in that order.

## 3. What stays in Ensonya, as data rows

- **The Sports Ball action table**: each action's place in the economy (action, bonus, reaction), its
  range in feet, its check (ability, skill, proficiency, against what) and what success and failure do.
- **The shot table**: totals to feet, `band` rows.
- **Rosters and stat blocks**: a player's six scores, proficiency bonus, proficient skills, speed and
  hit points, and the role they play. Canon heroes give their class and level (`content/heroes.ts`);
  their scores are not in the lore, so a hero's stand-in scores are the SRD's Standard Array by Class,
  marked as such. The default teams are the SRD's everyday stat blocks (Guard, Scout and others in
  `content/srd-combat.ts`), clearly stand-ins.
- **The match reducer**: a turn's choices applied to the match, refusing what the rules forbid. It is a
  client mini game, so it is no `GameRules` and touches no `GameState` or `Intent`; it is pure and
  seeded all the same, so a match replays from its seed and choices.
- **The roles' considerations**, written from the rules' tips (a goalie of high Dexterity stays home;
  casters defend near the goalie; quick, dextrous players link the middle; strong ones shoot).
- **Where the rules are silent**, defaults marked "design, awaiting the owner" in Ensonya's OUTLINE:
  how a goalie stops a shot, how a pass in flight is cut out, the field and team sizes, whether
  ordinary attacks are allowed, rule 8, Pick Up's last words, and whether Lunge is a bonus action or a
  reaction.

## 4. A ruling played back as motion

The sim rules a whole action at once ("the pass is 15 against 10: caught"). The view turns its events
into beats and plays them on the stage clock; the next turn waits until the beats are done (watching)
or until the player chooses (playing), so a ruling is never seen before it is shown.

| Event | Beats | What the figure does (Baker `art`) |
|---|---|---|
| move | a run along the path at a pace from feet and seconds | `stride` eased up from 0 and down to 0 over 0.25 s at each end (a start and a stop), the phase advanced by distance over `cycleOf` so the feet don't skate, the heading turned on a `nearestAngle` ease |
| pass | wind-up, flight, catch | the passer plays `SWINGS.throw` with `lands` at the wind-up's end; the ball leaves `handAt` and eases onto its arc; the catcher's arms come up as it arrives (`armR`, `armL` eased) |
| shoot | wind-up, flight, the goalie's dive, the net or the save | a throw with a longer wind-up; the goalie's dive is the `tumble` act's start or a lunge sideways |
| tackle | a rush, a contact, a push | the tackler's last 5 ft at a sprint; on success the carrier gets a `Reaction` hit and the `reel` act (or `fall` on a big margin) and slides 10 ft on an eased path; the ball rolls loose |
| steal | a reach, a snatch | the stealer plays `SWINGS.strike` with `lands`; the ball moves hand to hand |
| lunge | 10 ft in 0.3 s | a sprint pace for the burst, then the stop |
| goal | the crowd's cheer, a pause, the reset | everyone walks back to their starts at a walk's pace; time spent is not match time |

**Transitions are cheap by design.** Everything the figures do is a few numbers in the cast's row,
posed in the vertex shader. A start, a stop or a turn is those numbers eased on the CPU (a few floats a
figure a frame, not per bone). Where the cast changes act (`guard` to `reel` to `idle`), the shader
today snaps from one act's angles to the next. A crossfade there needs the shader to evaluate both acts
for a quarter second: the previous act and the moment of the change in the row, mixed by a smoothstep.
That is the animation session's layer (`art`), proposed to it in step 4, not changed here.

## 5. A world made of code, changed while the match runs

Nothing in a match is a fixed asset, so a variant is a parameter and an effect is a uniform:

- **Field variants** (the rules invite underwater, in the sky, magitech): a `variant` row sets the
  pitch's colours, the light, the fog, the ball's flight (a heavier arc under water: `Throws`'
  gravity), a sway on the figures (the cape wind uniform), and the stands' look. Changing it mid-match
  changes uniforms and the rules' modifiers, not meshes.
- **Effects live**: a player's `Effects` (slowed, emboldened) change their speed and bonuses at once;
  a spell's light or a goal's flash is an `fx` burst; the crowd's cheer is their act and arms; the
  ball's trail is its arc. All of it is state the next frame reads.

## 6. Order of building

1. This note.
2. The six `play` pieces, each with tests (`test/play-turns.test.ts`), and `docs/modules/play.md`.
   Additions only; no existing export changes.
3. Ensonya's rules on them, with tests, then its lab: `dev/sportsball.html` with `?seed=`, `&rounds=`,
   `&team=`, `&watch` or play mode.
4. Transitions refined where the match shows them up, agreed with the animation session.
5. Measured against Ensonya's budgets; the lab is its own page, so the game's first download is
   unchanged.

## Sources

- The owner's Sports Ball rules, pasted 2026-12-17 (Ensonya `work.local/reference/`, not in the
  repository; summarised in Ensonya's `docs/OUTLINE.md`, never copied).
- System Reference Document 5.2.1 (CC BY 4.0): the turn, the action economy, ability checks, contests,
  advantage, concentration; as Ensonya's `content/srd.ts` and `content/srd-combat.ts` already cite it.
- Kevin Dill and Dave Mark, "Improving AI Decision Modeling Through Utility Theory", GDC 2010, and Mike
  Lewis and Dave Mark, "Building a Better Centaur: AI at Massive Scale", GDC 2015: utility scoring with
  response curves, the idea behind `utility.ts` (principles only, from memory of the talks; not
  re-read for this note).
