# Interaction foundation: contact, reactions, effects, items, throws, strikes, spawners, events

2026-12-17. A design for the owner's ask after playing Ensonya's cart race ("a little rough and
rigid"): bumping a wall stops a cart dead, rivals never react to being hit, and nothing in the race
can be thrown, struck or picked up. The pieces are general, for any mini game, battle or crowd of
people that touch, hit and affect each other, and are built in Baker so every game shares them.
Nothing here copies any game's items, tracks or characters.

## 1. Why the race feels rigid (read from the code)

- **Walls eat speed on every step of contact.** `stepVehicle` takes `scrape` (12%) of the speed
  along a wall on each 60 Hz step the body overlaps it. A cart steered into a rail overlaps it for
  many steps in a row, so it keeps 0.88 to the power of the steps: about 8% after 20 steps (a third
  of a second). A glance becomes a stop.
- **Nothing turns a cart along the wall.** The reflected velocity is split into the cart's own
  frame, its sideways part is bled off by grip, and the heading still points into the rail, so the
  next step hits it again.
- **Carts are discs of equal weight.** `collideVehicles` trades speed along the line between centres
  and nothing else: no spin, no loss of control, no shake. A horse and cart is five metres long and
  1.6 wide; as a 1.5 m disc, two carts side by side three metres apart already touch, and one
  nudged at its tail turns no more than one hit at its middle.
- **Rivals never notice.** A `Racer` steers back to its line on the next step, at full control.

## 2. What good arcade contact does (survey, principles only)

Common to arcade racers that feel good to bump around in, stated as principles, not any one game's
rules:

1. **Forgive the glance, punish the head-on.** A shallow touch turns the vehicle along the wall and
   costs a few per cent of its speed; the loss grows with the angle, so steering matters and a
   mistake is readable. The speed lost goes with the normal part of the velocity, not the time spent
   touching.
2. **Recover fast.** After a hard hit the vehicle pulls away quicker than from a standstill, so a
   mistake costs a second or two, not the race.
3. **Hits read as hits.** A short burst of shake, a hop and a sound sell an impact that the physics
   would otherwise hide in a velocity change; they cost nothing to the simulation.
4. **Mass and leverage.** A heavier body shoves a lighter one; a hit at the tail spins, a hit at the
   middle shoves. The spin is brief and self-righting, so the struck racer keeps control of the
   recovery.
5. **Loss of control is short and visible.** A fraction of a second of wobble, shown on the body,
   is enough; a long stun is frustrating.
6. **Opponents have temperament.** Some give way, some lean back, some remember who hit them.

And for items and things thrown at you:

1. **Telegraph and counterplay.** An arc in the air, a raised arm, a shadow on the ground: a hit
   that could be seen coming and dodged is fair; one that couldn't is noise.
2. **Short, stacking effects with a ceiling.** Effects last a few seconds, refresh rather than pile
   up without limit, and never take control away for good.
3. **Risk and reward.** A pickup off the racing line, a throw that can miss, a strike that needs a
   cart alongside.
4. **Catch-up, gently.** What a racer is dealt can lean on its place (a racer behind gets more to
   use), without deciding the race.
5. **Grounded in the world.** Things come from the world the game is set in: here, spectators by
   the road throwing what a village crowd has to hand, and the drivers' own poles and whips.

## 3. The pieces, and where each lives

Two existing pure layers grow, and one new pure layer joins them:

| Piece | File | Layer | May import |
|---|---|---|---|
| Contact and impulses with mass, between planar bodies (capsules and discs) and against walls | `physics/contact.ts` (new) | `physics`, pure | math |
| The vehicle, on that contact: mass, spin, a capsule body, wall friction by impulse | `physics/vehicle.ts` (changed) | `physics` | math |
| Reactions: knockback, stagger, spin, wobble and shake, each with a recovery curve | `play/react.ts` | `play` (new), pure | math, physics, nav |
| Timed status effects as stat modifiers | `play/effects.ts` | `play` | |
| Pickups, a held item with uses and cooldown, items as data rows behind one interface | `play/items.ts` | `play` | |
| Thrown projectiles on arcs, aimed at a moving target, hit-tested on the way | `play/throws.ts` | `play` | |
| Melee reach strikes: wind-up, an active window, a reach and an arc, one hit a target | `play/strike.ts` | `play` | |
| Spawners: seeded throwers placed in the world, firing at what passes | `play/spawners.ts` | `play` | |
| An event stream for sound, effects and the HUD | `play/events.ts` | `play` | |

**Why a new layer.** Effects, items and strikes are rules about actors, not motion, so they don't
belong in `physics`; they need `physics` (impulses) and `nav` (where a target is on a route), so
they can't be in `math` or `kernel`. `play` is pure (no DOM, clock or `Math.random`; randomness from
a seeded `math` `stream`), so a sim, a server, a bot and a replay run it as the client does. It is a
row in the layer table and the architecture test's `ALLOWED` table, added with the first module.

### 3.1 Contact (`physics/contact.ts`)

A `Planar` body: position, velocity, yaw and yaw rate, mass and moment of inertia, on the ground
plane. Shapes are discs and capsules (a segment with a radius: a cart, a person seen from above, a
boat). `contactOf(a, b, out)` finds the closest points, the normal and the depth;
`resolve(a, b, contact, { restitution, friction })` applies one impulse at the contact point, with
its angular part, so a hit off the centre line spins, and friction (Coulomb, at most `friction`
times the normal impulse) drags along the touch. A wall is a body of infinite mass. Pure.

- Racing: carts against carts and against the track's edges; soft barriers (hay bales) as light
  bodies that are shoved and scatter.
- Battles: units shoving in a melee line; a charge's impact.
- NPCs: people stepping aside in a crowd, a cart nudging through a market.

### 3.2 The vehicle (`physics/vehicle.ts`, changed)

The arcade controller keeps its frame-based grip and drift, and gains a `spin` (yaw rate from
impulses, damped), a `mass`, and a capsule body (`length` with the `radius`). Walls go through
`resolve` with a static body: the speed lost is set by the normal impulse, so a glance costs
little; the friction impulse and the lever arm turn the vehicle along the wall. `scrape` per step
goes. `collideVehicles` becomes capsule against capsule with each vehicle's mass. A `recover`
tuning (an acceleration bonus right after a hard hit, fading out) gives the quick pull-away.

Targets (tested): a graze at 15 degrees keeps over 85% of the speed; a head-on hit at top speed is
back to cruising (80% of top speed) in under 2 s.

### 3.3 Reactions (`play/react.ts`)

A `Reactions` state per actor, excited by a hit (strength, direction, where on the body) through
a reaction profile (a data row):

- **shake**: two damped springs (roll and pitch) and a hop (a vertical spring), for the body to
  rattle and the wheels to leave the ground;
- **sway**: a slower spring for a rider or driver to lurch and catch themselves;
- **stagger**: a share of control taken away and given back along a recovery curve (an ease from
  `math`), with a seeded wobble on the steering while it lasts;
- **flinch**: a short pulse a game maps to a creature's reaction (a horse stumbles and tosses its
  head, then bolts a little: a short burst);
- **knockback and spin** are impulses (3.1); the reaction only adds what the body shows and how
  well it is driven.

Read each step as plain numbers (`shake.roll`, `hop`, `control`, ...), so any renderer or animation
system can show them. Racing: a rammed cart rattles and wobbles; battles: a unit staggers; NPCs: a
bumped person sways and steps back.

### 3.4 Effects (`play/effects.ts`)

Timed status effects as modifiers on named stats. A row: an id, seconds, how a second application
stacks (`refresh`, `extend`, or `stack` to a maximum), and modifiers (`{ stat, times, plus }`). An
`Effects` per actor applies, steps (emitting `on` and `off`), and folds the modifiers over a base
value (`value('topSpeed', 10)`). Racing: a cabbage in the face (`blurred`, the horse `shy`), a
whipped burst; battles: slowed, emboldened; NPCs: soaked, frightened.

### 3.5 Items (`play/items.ts`)

An item is a data row (id, uses, cooldown, weight in the deal) and a small implementation behind
one interface, `use(context) => boolean`, the context the game's own. A `Held` slot holds one item
with its uses and cooldown. `Pickups` are spots on a route that are taken by passing over them and
come back after a while; what one gives is dealt from the rows by a seeded stream, weighted by the
taker's place when the game says so. Racing: a basket of turnips to throw, a lance for one strike;
battles and NPCs: what a unit or a villager carries.

### 3.6 Throws (`play/throws.ts`)

A projectile on a ballistic arc (gravity, apex, flight time), launched at where a moving target will
be (`lead`: the target's velocity times the flight time), stepped on the fixed step and swept
against targets' discs each step, so a fast one never tunnels. It hits, lands or expires, each an
event. The flight is a closed-form arc, sampled at the step; `physics/flight.ts`'s baked flights
stay for things that bounce and come to rest.

### 3.7 Strikes (`play/strike.ts`)

A reach strike: a wind-up, an active window and a recovery, each seconds; while active, any target
within `reach` and inside an arc on the struck side is hit, once a strike. Racing: a lance or a pole
at a cart alongside, a whip crack at a rival's horse; battles: a spear's thrust; NPCs: a shove.
The arm's motion is the animation system's (another session's), told by events (`windup`,
`strike`, `recover`).

### 3.8 Spawners (`play/spawners.ts`)

Throwers placed in the world (spectators by the road): each watches a reach, and when a target
passes inside it may throw (a seeded chance, a cooldown, a choice of target the game weights, for
instance toward the leader). Racing: the crowd; battles: archers on a wall; NPCs: a market where
traders call out to passers-by.

### 3.9 Events (`play/events.ts`)

A typed stream the pieces write and the game reads: `contact`, `react`, `effect`, `pickup`, `use`,
`throw`, `hit`, `land`, `strike`, each with the tick, who, where and how hard. A fixed-size ring
drained once a frame by sound, particles and the HUD, so the sim never calls into the browser.

## 4. Order of building

1. **Feel**: contact, the vehicle on it, reactions, events; Ensonya's carts shake, hop and sway, the
   horse flinches, dust and wood knocks, soft barriers at the outside of corners, and racers with a
   temperament (give way, lean back, block, retaliate). Measured: the graze and head-on numbers
   above, and contacts per lap.
2. **Items and the crowd**: effects, items, pickups, throws, spawners and strikes, in Ensonya as a
   few rows (thrown produce from the crowd, a basket of turnips, a lance). The drivers' arm motion
   waits for the animation and equip session; until then a strike and a throw are told by events
   and shown by a simple placeholder.

Every number is a design default, for the owner to tune by playing.
