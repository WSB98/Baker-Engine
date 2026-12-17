# Animation foundation: rigs, gaits, layers and equipment at crowd scale

2026-12-17. Asked for by Ensonya RTS's owner: a hard look at how Baker's people move and how they are
rigged, after a fleeing sprint drew legs flung apart, and a design for drawing and stowing what a
character carries (`character.equip(spellbook)`) that stays cheap with thousands on screen. This is a
dated snapshot; `docs/modules/art.md` is the reference for what is built.

Section 1 says what Baker has. Sections 2 to 7 are the research, one topic each, and say what fits a
code-made, low-poly game drawing thousands of figures in one call. Section 8 is the recommended
architecture and the migration from today's rig; section 9 the sprint's diagnosis. Sources are at the
end; nothing here claims more than they say.

## 1. What Baker has (read 2026-12-17)

Two rigs, for two jobs.

- **`rig.ts`: a part rig on the CPU.** `assemble` merges a hero's pieces into one geometry; each vertex
  follows one of up to 11 parts (`uPose`, a matrix per part, posed on the CPU each frame), blended
  toward a second part by a weight (`aBlend`), enough to bend a fused body at the neck without a seam.
  Bun the rabbit uses it. Cost: a dozen matrix uploads a frame per character, two draws. Right for one
  mascot, wrong for a crowd.
- **`cast.ts` with `figure.ts`: a parametric pose in the vertex shader.** Every person in view is baked
  into one `BatchedMesh` (one draw for every kind, level and piece of gear). Each figure's state is a
  row of six texels (24 floats) in a float texture: place, heading, scale, gait phase and stride, arm
  raises, head turn, act and its clock offset, shown pieces, hip height, fade, nod, and four numbers
  for a cloth hook. The shader works out every joint angle from those numbers (the walk, 21 acts) and
  poses each vertex about its bone's joint (`aPivot`), after bending it at the knee or elbow (`aBend`,
  with a share for the vertices near the joint so it keeps its volume). Acts run on the stage clock
  plus the figure's offset, so a crowd at work costs nothing on the CPU frame to frame.
- **The pose is written three times** (the shader, `limbsOf` on the CPU, and the cape and hem hooks'
  rebuild of the limbs). `test/limbs.test.ts` runs the shader's own text through a small GLSL
  interpreter and holds all of them to the same limbs.
- **Gear is baked into the figure**, on a bone, shown under a bit of `Actor.show`. A held piece
  (`held`) turns whole with the forearm. A pole may be drawn two ways (`stance`: rest and levelled).

So Baker already sits where the research below points for a crowd: a few numbers a figure, the pose
solved on the GPU. What it lacks is a model of the gait beyond a walk, a way to layer one motion over
another, and sockets.

## 2. Skinning a crowd: three ways

| | Bone matrices in a texture | Vertex animation textures (VAT) | Parametric pose (Baker's cast) |
|---|---|---|---|
| What a figure stores | a pose: 3 texels a bone (a 4 by 3 matrix), 20 to 60 bones | a clip and a time | a row of numbers (24 floats today) |
| Who evaluates motion | the CPU (or a compute pass) samples clips and blends, then uploads | nothing at run time: the clip is baked | the vertex shader, from closed forms |
| Memory | per figure, per frame: 60 to 180 floats | per clip: vertices x frames x 2 (position, normal) | per figure: 24 to 28 floats |
| Blending and layering | yes, on the CPU before upload | crossfade two samples at most; no bone masks | yes: a layer is more numbers in the row |
| IK, sockets | on the CPU, per figure | no | analytic, in the shader |
| Fits code-made bodies with per-person builds | yes | no: a bake per body shape per clip | yes (`bake` already deforms by build) |

**Bone matrices in a texture with instancing** is the classic crowd skinning (GPU Gems 3, chapter 2,
Dudash): the vertex shader fetches its bones' matrices from a texture by instance and frame, which
drew about 10,000 animated characters on 2007 hardware. The clips are authored; the motion is a frame
of a clip. Its cost moves to the CPU the moment poses are blended per figure, which is where adaptive
motion lives, and WebGL2 has no compute shaders to move it back. AMD's "March of the Froblins"
(SIGGRAPH 2008) did the same with level of detail on the GPU.

**Vertex animation textures** bake each vertex's position per frame into a texture (Houdini's VAT
exporter is the common tool). Cheapest of all at run time, but a clip is fixed per mesh: Ensonya's
people are baked per person (build, kind, gear), at four levels, so every clip would need baking per
figure. No layering, no IK, no sockets.

**A parametric pose** (what the cast does) evaluates motion from a few numbers in closed form. It is
how Overgrowth's characters were built (Rosen, GDC 2014: interactive motion from very few key poses
and procedural rules). Its cost is per vertex, not per bone, so it is shader arithmetic; its weakness
is that every motion is code, and here code three times over (section 1).

**For Baker:** keep the parametric pose. The other two pay for authored clips Ensonya does not have
and cannot layer or adapt cheaply. What the research below adds goes in as more numbers in the row
and more closed forms in the shader.

## 3. Detail levels for animation

Large engines cut animation cost by distance two ways, both documented:

- **Update rate by distance.** Unreal's Animation Budget Allocator ticks a far mesh every N frames
  (and interpolates between) to keep animation inside a time budget; its update-rate optimisation
  does the same per component.
- **Shared poses.** Unreal's Animation Sharing plugin evaluates a few animation states ("buckets":
  idle, run) once and copies the pose to every crowd member in the bucket, with random offsets so the
  crowd is not in step.

Baker's cast already has the second for free: an act is one closed form on the clock, every figure
reads it with its own offset (`beat`). The first matters less, since the CPU does not pose a figure.
What does cost per figure on the CPU is writing its row; `Cast.sync` writes every row each frame and
uploads the whole texture. A figure that only stands is rewritten for nothing.

**For Baker:** the animation level of detail is in what the shader does, by the figure's mesh level:
the far level is 35 to 65 triangles, so its arithmetic is free; the hand layer (section 5) runs its IK
only while a hand clip is playing and only on the vertices of the arms and what they hold; a held
pose is a constant. The row upload is measured (section 8.5) before any update-rate scheme is added.

## 4. Procedural locomotion: walk, run, sprint

**What a gait is** (biomechanics, Mann and Hagy 1980; Novacheck 1998): a cycle of two steps. Walking
has double support (both feet down) and stance takes about 62% of each leg's cycle. Running has no
double support and two flight phases a cycle, both feet off the ground; stance falls to about 31% at a
run and 22% at a sprint. Novacheck divides a running leg's cycle into absorption (from the swing's
reversal through foot strike to mid stance) and generation (from mid stance through toe-off to the
swing's reversal). Speed rises mostly by a longer cycle and a faster cadence; the thigh's swing does
not grow in proportion. The thigh drives forward much further than it extends back (hip flexion
roughly two to three times the extension at a run), and the knee folds far more in the swing (the
heel toward the buttock), which shortens the leg so it swings through fast.

**Stride from speed.** A game sets speed; the gait picks its cycle length and its shape from it. The
pace should be one number the shader can read, and the length of a cycle on the ground a function of
that number and the leg's length, so phase advances by distance walked (no skating) at any build.

**Foot planting.** The surest cheap way to keep the planted foot on the ground is to lower the hips
by exactly what the stance leg's posed length lacks of its rest length: thigh and shin projected on
the vertical, with the knee's bend. The current walk does this for a straight leg (`1 - cos(swing)`).
With the knee bent in stance at a run, the hips must come down by the bent leg's own shortfall, and a
run's flight phases lift the body a few centimetres instead.

**Two-bone IK** has a closed form (the law of cosines; Holden's "Simple Two Joint IK" gives a
geometric version that avoids most of the trigonometry). For Baker's arms it is simpler still: the
cast poses an arm as a chain in one vertical plane through the shoulder (a raise about x, then a turn
in about y, then the elbow's bend in the same plane). A target point fixes the plane's turn (the
target's direction from the shoulder), and the law of cosines in that plane gives the elbow and the
raise. The same three numbers the shader already reads come out, so every downstream copy (the cape's
limbs) keeps working.

**Lean.** A runner leans into acceleration and slightly into speed; at constant speed a few degrees.

**For Baker:** one gait function, `stride` read as a pace (0 standing, 0.3 a stroll, 0.6 a brisk
walk, 0.9 a run, 1.4 a sprint) that the shader maps to bounded joint angles: a walk exactly as today
up to 0.6, then a run's shape blended in: asymmetric hip swing, the stance shortened by warping the
phase (`psi - k sin psi`, monotonic for k under 1, stance 50% to about 34%), deep swing-knee fold,
stance-knee give, hips lowered by the stance leg's posed length, a flight lift, and a lean. CPU and
GLSL copies held equal by the same interpreter test.

## 5. Layers, masks, action clips and state

**Layered and additive blending.** Engines layer an upper-body motion (reload, wave, draw a weapon)
over the legs' locomotion by bone masks: Unreal's Layered Blend Per Bone blends poses per bone set
from a branch point (the spine) or a mask of per-bone weights; Unity's Avatar Masks do the same.
Additive layers add a difference pose (a flinch) on top of whatever is under it.

**Action clips and state machines.** A clip is a motion with a start, an end, and events in between
(the frame a hand closes on a hilt); a state machine picks clips by state and blend parameters (speed,
turn rate). For Ensonya the states are few and the clips are short; what matters is a queue, so
"equip the book" can become "stow the sword, then draw the book" without the game sequencing it.

**For Baker:** three layers, each a few numbers in the row:

1. **Locomotion** (the gait above): legs, the arms' swing, the body's bob and lean.
2. **Act** (`ACTS`, as today): a whole-body behaviour on the clock; an act that owns the arms says so
   (`free = 0`).
3. **Hands** (new): per hand, a clip (draw, stow, a one-shot like a throw or a strike) or a hold, with
   its start time. A clip is data: a few keyed grip targets in the upper body's frame, solved each
   frame by the arm's IK, and its contact time. Its weight eases in and out over the act and the
   locomotion, on that arm only (the mask), and a reach across the body turns the shoulders a little.
   The CPU writes a hand's numbers once when a clip starts; the shader plays it.

## 6. Sockets and attachments

Engines attach held and worn things to named sockets on the skeleton (Unreal's skeletal mesh sockets,
Unity's attach points), and a draw or a holster is the frame where the item's parent switches from
one socket to another, hidden by the hand being at the socket on that frame.

**For Baker:** sockets are fixed frames on the reference body, scaled by the build as everything else:
`handR`, `handL`, `beltL`, `beltR`, `hipL`, `hipR`, `back`. An item is authored once at the right
hand's grip (as Ensonya's held gear is already) and baked twice: stowed on its socket (on the torso)
and held (on the arm, `held`), mirrored for the left hand when it goes there. The shader shows one
copy or the other from the hand's clip and its contact time, so the swap happens on the GPU on the
frame the hand reaches the socket, with no write from the CPU. Items are small (a sword 20 to 60
triangles at the street level), so the copy costs little; the far level draws the stowed copy only.

## 7. What is public about GTA-style adaptive animation

What is public, and only that:

- **Rockstar's characters have used NaturalMotion's euphoria since GTA IV** (announced 2007): a
  run-time system that drives a character's body by simulated muscles and behaviours, blended with
  authored animation, so a body reacts to the physics it meets (a shove, a fall, a grab at a car door).
  Used since in Red Dead Redemption, Max Payne 3, GTA V and Red Dead Redemption 2.
- **A Take-Two patent, US 11,620,781 B1, "System and method for virtual character locomotion"**
  (filed 2020-10-23, granted 2023-04-04): its abstract describes data-driven animation building
  blocks that can define any character's movement, and its claims an archetype block per character.
  The press linked it to GTA VI; Rockstar has not said it is used there, and I have read the abstract
  and claims' summaries, not the full text.
- **Motion matching** (Clavet, Ubisoft, GDC 2016; used in For Honor): instead of a state machine of
  clips, each frame searches a database of long motion-capture takes for the frame whose pose and
  future trajectory best match where the character must go, and blends to it. Learned motion matching
  (Holden and others, SIGGRAPH 2020) compresses the database into small networks.

What of it fits a code-made, low-poly game drawing thousands of figures in one call:

- Motion matching needs a database of captured motion: Ensonya has none, and a search per figure per
  frame is CPU work at crowd scale. Its lesson that does fit: describe motion by what it must achieve
  (where the hand or foot must be, how fast the body goes) and let the system find the pose.
- euphoria's lesson that fits: reactions computed from the situation rather than picked from a list.
  Baker's version is cheaper: closed forms parameterised by the situation (speed, which hand is free,
  where the socket is on this build), and IK to meet a target.
- The patent's "building blocks defined in data" is exactly an equipment row and a motion row (section
  8): the item says which hands, which socket and which motions; the motion says where the grip goes
  and when; the queue decides the order.

So the "adapts naturally" the owner saw in GTA's reload comes, in Baker, from three things: actions
are targets solved per body (a dwarf's hand reaches a dwarf's hip), actions layer over whatever the
legs are doing (draw a sword at a run), and the queue frees a hand only when it must.

## 8. Recommended architecture for Baker

### 8.1 Where it sits

Everything below is in `art` (Three.js; imports `nav` and `math`), beside `cast.ts`. Nothing new in
the layer table. The hands queue is plain TypeScript with no Three.js, so a game's sim-side code may
read the equipment rows it shares with it.

| File | What |
|---|---|
| `gait.ts` (new) | `GAIT_GLSL` and `gaitOf`: a leg's hip and knee angles and the hips' drop from phase and pace; `strideFor(speed, hip)` and `cycleOf(stride, hip)` so a game sets a pace from a speed and advances the phase by distance |
| `hands.ts` (new) | `SOCKETS`, `MOTIONS` (draw, stow, throw, strike as keyed grip targets), `Equipment` (an item's hands, size, socket, motions), `Hands` (a character's queue: `equip`, `unequip`, `play`, `update`), `HANDS_GLSL` (the hand layer and its two-bone IK) and its CPU copy |
| `cast.ts` | the row gains a seventh texel (the two hands' clips and start times); the pose calls the gait and the hand layer |
| `figure.ts` | `FigurePiece.item`: a piece's item and copy (stowed or held, which hand); `socketed(pieces, socket)` places a held piece on its socket |
| `limbs.ts` | `limbsOf` uses `gaitOf` and the hand layer's CPU copy, so the cape keeps off the limbs |

### 8.2 The row

Texel 6 (new): right hand's clip and item, its start; left hand's clip and item, its start. A clip of
0 is an empty hand at rest. The CPU writes it when a clip starts, and never during it.

### 8.3 Equipment as data

```ts
interface Equipment {
  readonly hands: 1 | 2        // 2: both hands, the item held in the right
  readonly size: number        // metres, grip to tip: how far a draw pulls it
  readonly stow: Socket        // where it rides when not in hand
  readonly hold: Hold          // how it is held at rest: 'low' (a blade point down), 'side' (a book), 'upright' (a staff)
  readonly draw: MotionId      // from its socket to the hand
  readonly put: MotionId       // from the hand back to its socket
}
```

A game keeps its own item table (Ensonya's `content/items.ts`) and maps each look to an `Equipment`.
The cart race's held things (a pole, a thrown pot) are rows of the same table.

### 8.4 The queue

`equip(item)`: if the item's hand is free (both, for a two-handed item), draw it. If a two-handed item
is held, stow it first. If the item's hand holds another, stow that first. A one-handed item and
another one-handed item in the other hand are both kept: sword and book together. `unequip(hand)`
stows what is in it. `play(motion, hand)` runs a one-shot (a throw) over what the hand holds. Each
step starts when the last ends; `update(now)` writes the row's hand texel when a step starts and
returns its events (contact, release) for the game.

### 8.5 Cost

Per figure: four more floats in the row. Per vertex: the gait function (a few more sines than today),
and the IK only for arm and item vertices of a figure whose hand clip is playing. Measured on Ensonya's
`dev/crowd.html` and Taer Torrek before and after (the night log, `night.local/2026-12-17/animation.md`).

### 8.6 Migration from today

1. The gait function replaces the walk's inline leg code in the cast, the cape and hem hooks and
   `limbsOf`; a stride at or under 0.6 draws exactly as today, so the walk the owner approved and the
   cape and hem tests stand.
2. The hand layer and the seventh texel; acts are unchanged and still own the arms where they say so
   (the hand layer's hold yields to an act that owns the arm).
3. Items as two copies, then Ensonya's people and heroes carry their kit on sockets.
4. `rig.ts` stays for a CPU-posed hero (Bun); a hero in the crowd is a cast figure.

### 8.7 As built, the same day

Where the build differs from the plan above (`docs/modules/art.md`, "Gait" and "Hands", is the
reference):
- The row gained two texels, not one: the seventh holds both hands' packed state and start times, the
  eighth the figure's arm frame (shoulder out and height, upper arm and forearm), which the IK solves
  on so each body reaches its own sockets.
- A hand's state packs the clip, the hold, and the item before and after the clip's contact into one
  float; the cast swaps the item's copy at the contact on the GPU, so no write lands mid-clip.
- `Equipment` names its hand, its axis in the hand and its hold (`carry`, `ready`, `both`, `chest`),
  and its motions are three spans (reach, move, settle) rather than names; `socketed` became
  `carried(pieces, equipment, index)`.
- The gait's CPU copies are functions (`gaitLeg`, `gaitDrop`, `gaitSwing`, `gaitElbow`, `gaitLean`),
  not one `gaitOf`.
- Measured on Ensonya's zoom lab at Taer Torrek, not `dev/crowd.html`: that page plays the walkers'
  steering in 2D and draws no figures.

Later, each its own step: feet on slopes (the ground's tilt in the row), a look-at for the head, hit
reactions as an additive layer from the cart race's interaction pieces.

## 9. The fleeing sprint, diagnosed

The battle pages pass a run as `stride` 1.4 (`dev/battle.ts` and `dev/battle-map.ts`, `placeAfter`),
to keep the feet up with a run. The cast reads `stride` as the hip's swing in radians: 1.4 swings each
thigh about 80 degrees each way, so the legs stand 160 degrees apart; the knee folds 1.8 x 1.4 = 2.5
radians; and the hips sink by the swung leg's shortfall, `hip x (1 - cos 1.4)`, about 0.7 m of a 0.86 m
leg, so the runner splits flat to the ground (`work.local/shots/2026-12-17/animation/before-sprint-human.png`
in Ensonya). The cause is a model, not a number: a run is not a bigger walk (section 4). The fix is the
gait function, which bounds the angles and gives the run its own shape whatever pace is asked for.

## Sources

- Bryan Dudash, "Animated Crowd Rendering", GPU Gems 3 chapter 2, NVIDIA, 2007: https://developer.nvidia.com/gpugems/GPUGems3/gpugems3_ch02.html
- Jeremy Shopf and others, "March of the Froblins", SIGGRAPH 2008 course: https://www.advances.realtimerendering.com/s2008/SIGGRAPH2008%20-%20March%20of%20the%20Froblins.pdf
- David Rosen, "Animation Bootcamp: An Indie Approach to Procedural Animation", GDC 2014: https://gdcvault.com/play/1020049/Animation-Bootcamp-An-Indie-Approach
- Simon Clavet, "Motion Matching and The Road to Next-Gen Animation", GDC 2016: https://www.gdcvault.com/play/1022985/Motion-Matching-and-The-Road
- Daniel Holden and others, "Learned Motion Matching", SIGGRAPH 2020: https://doi.org/10.1145/3386569.3392440
- Daniel Holden, "Simple Two Joint IK": https://theorangeduck.com/page/simple-two-joint
- Epic Games, Animation Sharing plugin: https://dev.epicgames.com/documentation/unreal-engine/animation-sharing-plugin-in-unreal-engine
- Epic Games, Animation Budget Allocator: https://dev.epicgames.com/documentation/unreal-engine/animation-budget-allocator-in-unreal-engine
- Epic Games, Blend Masks and Blend Profiles (Layered Blend Per Bone): https://dev.epicgames.com/documentation/unreal-engine/blend-masks-and-blend-profiles-in-unreal-engine
- Unity, Two Bone IK constraint (Animation Rigging): https://docs.unity3d.com/Packages/com.unity.animation.rigging@1.0/manual/constraints/TwoBoneIKConstraint.html
- R. A. Mann and J. Hagy, "Biomechanics of walking, running, and sprinting", Am J Sports Med, 1980: https://pubmed.ncbi.nlm.nih.gov/7416353/
- Tom F. Novacheck, "The biomechanics of running", Gait and Posture 7, 1998, 77 to 95: https://core.ac.uk/download/357229176.pdf
- euphoria in GTA IV: Game Developer, 2007: https://www.gamedeveloper.com/pc/product-i-grand-theft-auto-iv-i-using-naturalmotion-s-euphoria ; summary of later titles: https://en.wikipedia.org/wiki/Euphoria_(software)
- US 11,620,781 B1, "System and method for virtual character locomotion", Take-Two Interactive: https://patents.google.com/patent/US11620781 ; press coverage, Kotaku: https://kotaku.com/gta-6-patent-grand-theft-auto-1850972511
