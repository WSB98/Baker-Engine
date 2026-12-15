# art: characters and creatures built in code

**Three.js** (imports `nav`, `math`). Added 2026-10-19. Seen on `dev/rabbit.html` and `dev/park.html`; figures and the cast on Ensonya RTS's `dev/people.html`; ground cover on Ensonya's `dev/terrain.html?band=street`. The research behind it is `docs/research/creature-craft.md`.

| File | What |
|---|---|
| `toon.ts` | `toonLook()` (one light, shadow color, rim, distance fog, time, shared by every material on a stage) and `toon(options)`: the house toon surface plus its inverted-hull ink outline, running one vertex program (rig pose, hooks, instancing) so the outline follows every animation. `smoothInk` pushes the outline along `aInk` (from `assemble`) so it stays closed round hard edges; leave it off where a hook turns `n` (the crowd's limbs) |
| `sdf.ts` | Bodies as signed distance functions: `field(prims)` fuses ellipsoids and capsules with Quilez's smooth minimum and sculpts with bumps; `gradient`; `shrinkWrap` meshes the zero set once at build time by projecting and relaxing a cube-sphere (exactly 12 n^2 triangles), with normals from the field |
| `rig.ts` | `assemble(pieces)` merges a character's pieces into one geometry with `color`, `aPart`, `aBlend`, `aSlot`, and `aInk` (each normal averaged with every normal at its spot: a box corner's points along its diagonal); a piece binds to one part or, per vertex, to two (`Binding`); `ellipsoid`; `Rig` (a `uPose` matrix per part, posed on the CPU); `hinge` |
| `rabbit.ts` | **Bun**, the studio's Dutch rabbit: an SDF body on three bones, rigid ears, legs, feet and tail, the breed's markings as a shader mask, a rubber-hose face painted in the shader, `apply(pose)`, `idlePose(t, seed)`, `groomPose(k)`, five coats, three quality tiers |
| `crowd.ts` | `crowdArt(species)`: Mii-simple people, dogs and ducks for instanced crowds, limbs swung in the vertex shader from `aPose`, colors picked from a palette by `aLook`, a shirt print from the ad atlas by `aAd` |
| `figure.ts` | Figures: a person or a creature from one description (a `FigurePlan`, a `Build` of proportions as numbers, `Colours` by role) at four levels of detail (`far`, `local`, `street`, `portrait`); `figurePieces`, `template`, `bake`, `heightsOf`, `loft` (closed, or an arc for a cloak or an apron), `blob`; `BONE`, `JOINT`, `ROLES`; `BODY` (the reference body's rings, for clothing to fit over) and `HAND` (where a hand holds) |
| `cast.ts` | `Cast`: every figure in view, of every kind, at every level, with what it wears and carries, in one `BatchedMesh` draw; `room(detail)` before baking for a level; `Actor` (a figure's state for a frame, five texels a figure with its fade), `actor()`, `ACTS`; `CastOptions.fade` fades figures in, out and between levels |
| `ground-cover.ts` | `GroundCover`: grass tufts, flowers, pebbles and stones round the camera in 2 draws, from a game's `CoverSite`, drawn with the game's own toon material through a vertex `Hook`; `tuftGeometry`, `stoneGeometry` (see "Ground cover") |

## Contracts

- **Hooks.** `toon({ vertex, fragment })` splices GLSL. In the vertex stage the body edits object-space `p` and `n` after the rig pose. In the fragment stage `body` edits `base` before lighting and can read `vObj` (object space before posing, so markings ride their part), `vPart`, `vWorld`, `vColor`; `after` edits `col` after lighting, for unlit paint (Bun's eyes and nose, like Loaf's flat decals).
- **Rig blending.** Each vertex follows `uPose[aPart]`, blended toward `uPose[aBlend.x]` by `aBlend.y`: two bones per vertex, enough to bend a fused body at the neck and the spine without a seam.
- **Part numbering.** `vPart` is interpolated across triangles, so bones that share a surface need neighbouring numbers. Bun's body bones are 0, 1, 2 and its rigid parts start at 3. (Numbering the head 1 and the chest 9 once drew a jagged seam round the neck, where triangles between them passed through the limbs' ranges.)
- **Draw calls.** A hero character is one geometry: 2 draws (surface and ink) however many parts it has. A crowd species is 2 draws however many members. A `Cast` is 1 draw (no ink) however many kinds, levels and pieces of gear are in it.

## Bun

Seen on `dev/rabbit.html` (`?motion=hop|chain|idle|groom|rest`, `?pose=hop:0.46`, `?coat=`, `?quality=`, `?turntable`, `window.frame(t)`); renders in `docs/media/bun/`. Built 2026-10-19 on the pipeline in `research/creature-craft.md` section 9.

| | Measured (2026-10-19) |
|---|---|
| Triangles | low 1,224, mid 2,664, high 5,708 (the doc's budget: low 1,000 to 1,400, mid 2,800) |
| Build | low 12 ms, mid 21 ms, high 31 ms in Node (the doc's budget: 20 ms) |
| Mesher gates (`test/sdf.test.ts`) | outward winding, no folds against the field's gradient, every vertex within 1% of the surface, deterministic, at every tier |
| Draws | 2 (surface and ink) |

**Decisions, so they aren't retried:**
- **One fused body** (haunch, chest, head and muzzle ellipsoids, cheek and muzzle bumps), not pieces fused by overlap: the first Bun (overlapping ellipsoids) drew ink lines wherever pieces crossed. Head and chest blend at 0.16, the neck's fillet.
- **Eyes and nose painted after lighting**, in the eye's tangent plane found from the field's gradient: rubber-hose (ink ring, ivory white, a pie-cut pupil, one glint) with a light upper lid, not Loaf's heavy one. A heavy lid (at 42% of the eye's height) and a lid tilted toward the nose both read as cross or sullen on a rabbit; the lid now sits level at 80%.
- **Markings** follow the breed: the saddle line leans back over the top (the collar wraps the shoulders and the back of the head) and forward underneath (the undercut); the cheek patches reach the ears and leave a blaze that narrows to a line between them. White fur takes its own light, cool shadow tint (`#c7bdd6`); the scene's deeper lilac read as purple on it.
- **Ears are short and broad** (0.34 long), the breed's, not cartoon-long. Their pink lining is painted on the front face, not a second shape.
- **Not Miffy**: a coloured coat, a three-quarter face, lidded eyes and a "y" mouth, never a cross on a front-facing white rabbit (`research/creature-craft.md` 3.2).
- **Motion:** the hop is the research table's (`nav`'s `hopPose`), with a spine-arch channel; `hopChain` cuts each settle into the next crouch for runs; idle life (`idlePose`) is stateless and seeded: breathing, blinks and double blinks, nose-twitch bursts, an ear flick with a spring-back, an ear swivel, a slow look about, and a 2.5 s wash about once in 28 s.

## Figures and the cast

Built 2026-12-14 for Ensonya RTS's townsfolk, which use it the same day (Ensonya's `docs/OUTLINE.md` section 18, B2 and B4). Seen on Ensonya's `dev/people.html` (`?kind=` shows one figure at all four levels with its triangles) and on its map at the street band.

**A figure** is described once, in a reference space: a person 1.7 tall, facing +z, standing on y = 0, arms hanging.
- `FigurePlan`: the frame (`biped`, or `dragon` for a four-legged winged creature) and its features: face (`human`, `muzzle`, `beak`), ears, horns, hair (`cap`, `long`, `braid`, `none`), beard (`full`, `short`, `braided`), tusks, tail, wings; at the portrait, the face's cast (`features`: `broad` or `fine`) and `scales`.
- `Face` (`face.ts`): one person's face about their kind's, each measure from -1 to 1 (jaw, chin, cheekbones, nose, lips, brow) with hair length from 0 to 1 and a braid; `faceFrom(seed)` makes one, `PLAIN_FACE` is the middle. Only the portrait draws it.
- `Build`: proportions as numbers, 1 the reference: legs, torso, girth, shoulders, hips, head, arms, and a belly from 0 to 1. Each person has their own. Height overall is the actor's `scale`.
- `Colours`: an RGB per role (`ROLES`: skin, hair, shirt, legs, shoes, horn, eye, white, lip, accent, metal). A piece names a role or carries its own colour.
- A game adds its own `FigurePiece`s (clothing, tools) in the same space, each on a bone, optionally shown only under a bit of `Actor.show`, optionally carrying the chest print.
- Knees and elbows (2026-12-14): a leg bends at `JOINT.knee` (0.48) and an arm at `JOINT.elbow` (1.15), the narrow ring of each. A vertex 5 cm or more below its limb's joint takes the whole bend, one 5 cm or more above none, one between part of it, so the joint keeps its volume. A piece on a limb bends by its own height unless it is `held` (all of it turns with the forearm: a haft reaching far above the elbow, a shield on the forearm); a creature's legs give their own joint (`FigurePiece.bend`), and the torso, head, tail and wings bend nowhere.

`figurePieces(plan, detail, face?)` builds the body; `template(pieces)` merges a level's pieces once; `bake(templates, build, colours)` makes one figure's geometry: a copy and a few multiply-adds a vertex, deforming by bone (legs scale the leg bones and lift the torso, shoulders move the arms, the head scales about the neck). Gear is deformed the same way, so a pack fits an ogre's back and a halfling's. Each vertex carries its bone (`aBone`), the joint it turns about (`aPivot`: x for an arm's shoulder, then height and depth) and its knee or elbow (`aBend`: the joint's height, built, so a dwarf's knee is low, and the share of the bend the vertex takes).

| Level | Human, triangles (measured 2026-12-14, before clothes) | Meant for |
|---|---|---|
| `far` | 35 | a few pixels tall: no face, no hands, no snout |
| `local` | 193 | the town view: hair, ears, 3-sided limbs with a ring at the knee and the elbow, a collar and shoulder caps, mitten hands |
| `street` | 868 | a quarter of the screen tall: a carved head with eyes and brows a little larger than life, a nose and lips; 6-sided limbs with calves, knees, elbows and round shoulder caps; shoes; hands of palm, fingers and thumb |
| `portrait` | 2,853 | a card: a face of its own (`face.ts`, below); 8-sided limbs |

**The portrait's face** (`face.ts`, 2026-12-14, Ensonya's lead's bar of a low-poly face that reads like a sculpted one, under 4,000 triangles for the whole figure dressed): a head at 21 by 16, flat-shaded, carved for the planes a modeller blocks in first (brow ridge, eye sockets and the bridge between them, cheekbones and the hollow under them, temples, the muzzle round the mouth, the jaw's corner and the chin), each scaled by the plan's `features` and the person's `Face`. On it: eyes with an upper lid and a lash line; a nose of bridge, tip, wings and nostrils; lips with a bow and a dark line between; hair as 15 locks (tapered three-sided tubes along the scalp, a fringe swept to one side, falling to the shoulders when long) over a smooth scalp, or a braid down the back; a beard from the cheeks to below the chin with the mouth left open and a moustache, ending in two metal-bound braids when `braided`; horns that curve (`small` up and back from the hairline, `great` wide, `swept` back along the skull); tusks curving up from the lower jaw; and with `scales`, plates down the snout's ridge and over the brow and cheeks. Tubes are smooth-shaded: flat, each triangle takes three vertices of its own, and a dressed captain ran past the portrait's 7,000. `face.ts` and `figure.ts` import each other; every use is inside a function.

The body's shape is in its rings (`BODY`): a waist narrower than hips and chest, the chest deeper and forward of the belly; the upper arm sunk a little into the chest's side, so no gap shows at the shoulder, and the forearm out a little toward the hand, so the hand clears the hips; the shoulders 0.49 across their caps; legs with a full calf behind, a narrow knee and a round thigh. A game's clothes are lofts over those rings a little larger (`loft` with `arc` for a cloak's back or an apron's front), so a tunic fits the same body the build deforms; `BODY.local` names the rings the local level keeps, for a coarse sleeve to follow. Rings run bottom to top, which is how `loft` winds its faces outward: a skirt listed top to bottom is inside out and culled.

**A cast** (`Cast`) holds every figure in one `BatchedMesh` (WebGL multi-draw), in ranges reserved per level (`CastOptions.slots`: a count and the most vertices a figure may have at that level) and reused as figures come and go. A figure's state for the frame is an `Actor`, written into a float texture of six texels a figure: where it stands and faces; scale, gait phase, stride and frame; arms, head turn and crest; act, beat, shown pieces and hip height; its fade and its head's `nod`; and `cloth`, four numbers the game's vertex hook reads (a cape's motion, below). A game may splice its own GLSL into the pose (`CastOptions.vertex`, a `Hook`): it runs after the arms, legs and upper body are worked out and before the hips sink, with every limb's numbers in scope. The vertex shader reads its row by `gl_DrawID`, bends each limb at its knee or elbow (`aBend`), then poses each vertex about its joint (`aPivot`, an arm's at its own shoulder). The walk: a leg swings from the hip and folds at the knee as it comes forward, most early in its swing and straight again before the heel strikes, so the foot clears the ground with no lift of its own; the body sinks as the legs spread, twice a stride; the arms swing against the legs, bent more at the elbow going forward, and the shoulders turn with them while the head keeps looking ahead. A tail sways and wings breathe. The four-legged frame walks under a stride of 0.3, each leg a quarter of a stride after the last (hind right, fore right, hind left, fore left), and trots over 0.4 on the diagonals, the one becoming the other between; a leg folds below its knee as it comes forward, the neck nods with the walk, and `nod` lowers the head (a game's animal grazing). `replace` moves a figure to another level; `remove` frees its range.

**Fades** (`CastOptions.fade`, seconds; 0, the default, changes at once). A figure added fades in; one removed fades out where it last stood (the cast keeps a copy of its actor, so the game may drop or reuse it); one moved to another level by `replace` is drawn at both for the fade, the new level on the pixels the old leaves out, by the same 4 by 4 dither as `render/blend.ts` (a copy, as `art` may not import `render`; `test/cast.test.ts` holds them equal). A figure fading out whole keeps the pixels one fading in leaves, so one put in another's place crosses over. Sent back mid-fade to the level it is leaving, the fade turns round where it stands, each level keeping its pixels. Moved to another level while under half way through a fade (just added, or a fast zoom crossing two edges), the new level takes the pixels of the one it was coming to and the fade goes on; past half way, that level fades out from whole. Either way at most half a figure's pixels change at once. A figure's row is written as its instance is made, so a reused instance never draws the row its last user left. `sync(dt)` moves the fades on (no `dt`, or Infinity, ends them). `fadeOf(actor)` is how much of a figure is drawn, for a shadow to follow. Still one draw. `room(detail)` counts figures at a level against its count, and needs a range free: each level reserves an eighth more ranges for figures fading out of it, and past that a figure waits (a game adds it at a coarser level, or tries again) rather than cut a fade short.

**Acts** (`ACTS`, `Actor.act`) are what a figure does, moved in the vertex shader on the stage clock plus the figure's `beat` (an offset, so a crowd is out of step), so nothing is written frame to frame. An act sets the arms' raise, their turn in toward the middle and the elbows' bend, the head's turn and nod, the upper body's bend and lean about the hips, and for sitting the legs forward, the knees bent and the hips down. An act that holds the arms keeps them still if the figure walks (a porter carrying home):

| Act | Motion |
|---|---|
| `none` | the arms and head from `armR`, `armL` and `turn`; an arm raised bends at the elbow as it comes up, as one reaching or lifting does: at 0.4 it is in `carry`'s pose, past 1.2 straight again |
| `idle` | breathing, the weight shifting, a slow look about |
| `hammer` | the right arm wound up slowly with the elbow bent, the hammer behind the head, and brought down fast, about a blow a second, bending to it |
| `carry` | forearms level under a load before the chest, the hands at its sides |
| `pray` | forearms up, hands together before the chest, head bowed; now and then raised straight to the sky |
| `read` | a book held before the chest, forearms raised, head down, a page turned every 6 s or so |
| `hoe` | both arms raised slowly, bent at the top, and brought down fast and straight, bending at the chop |
| `look` | the head turning side to side, a hand out now and then |
| `sit` | on the ground, knees a little up and the feet before, hands in the lap |
| `lean` | at ease, hands behind the back, leaning back a little, looking about |
| `talk` | a nod and a hand out, the forearm raised, as they speak |

The gear held in a hand is on the arm's bone and `held`, so a book, a hoe or a hammer moves with the act and the forearm. A long garment on the torso (a robe) stays upright when sitting; its hem goes into the ground.

**Decisions, so they aren't retried:**
- **Baked per figure, not instanced per kind.** An instanced mesh per kind and level costs a draw call each (Ensonya had 29 for its people at one view) and cannot fit gear to a build. A bake is a few microseconds a figure and happens only when a figure appears or changes level.
- **Levels by share of the screen,** chosen by the game. Ensonya uses street from 5% of the screen's height, local from 1.2%, with 1.2 times hysteresis and at most 12 rebakes a step.
- **Acts in the shader, on the stage clock** (2026-12-14): a figure's act and its offset are written once when it starts, and the shader does the rest, so a crowd at work costs nothing on the CPU frame to frame and any refresh rate draws it the same.
- **Knees and elbows as a second joint a vertex, not more bones** (2026-12-14, Ensonya's moving-things track, the user's yes): `aBend` is the limb's lower joint and the share of its bend a vertex takes, 8 bytes a vertex; the shin and forearm need no row of their own, since the shader works their bend out from the gait and the act. Bones for the hands were weighed and dropped: a held piece (`held`) takes the whole bend, which is all a hand bone would give, without changing `BONE` or every game's checks of it. The local level gained a ring at each knee for it (12 triangles a person, 181 to 193 for a human), so a leg bends there rather than along its length. The rigid lift that cleared the swinging foot is gone: the knee clears it.
- **The shoulders were narrowed** (2026-12-14, Ensonya's lead's second look): arms 0.215 out with the top ring 6 cm over the torso's shoulder stood off the body like pads, with a gap at the shoulder. They are 0.19 out now, the upper arm inside the chest's side, the cap at the shoulder's own height; the local level keeps the collar and the cap (a human 159 to 181 triangles there). On the quality pass after that, the cap still stood 5 cm above the torso's shoulder slope and a sleeve over it read as a puffed sleeve on a card's portrait: the arm has a seventh ring now and its cap tops out on the slope at 1.392, curving in toward the neck.
- **Street faces a little larger than life** (2026-12-14): at 7 to 9 pixels a head, eyes of 0.014 by 0.01 and brows of 0.006 were lost; they are 0.017 by 0.012 and 0.0075 at the street level, life size at the portrait.
- **No ink outline** on a cast: at street level the toon shading and flat-shaded facets carry the form, and an outline would double the draw.
- **Street limbs are 6-sided, local ones 3** (2026-12-14, on Ensonya's lead's look at the street band): at a quarter of the screen 5-sided limbs read as boxes and hung like slabs; at the local level, 12 to 70 pixels tall, 3 sides and an elbow ring are enough. The street body went from 666 to 844 triangles for it.
- **`room` before `fits`:** a figure is baked only for a level with a free range, so a full level costs no bake; a game can then hand a range down from its smallest holder to a bigger figure (Ensonya's `relevel`).

## Capes

Built 2026-12-15 for Ensonya RTS's cloaks (its `docs/research/2026-12-15-cloth-and-customization.md`), seen on its `dev/capes.html` (the cape lab). A cape is a piece on its own bone, `BONE.cape`, that swings, blows and keeps off the arms and legs under it in the cast's vertex stage, in one draw with everyone.

- **The piece** (`cape.ts`). `capePieces({ rings, arc, sides, bands, colour, lining })`: an arc of rings from the hem to the shoulders (`loft` with `arc`), its tallest gaps halved until `bands` (`capeRings`), each vertex's place on the cape in its `uv` (u across, v from 0 at the shoulders to 1 at the hem), which `template` keeps in `aBend`; and a lining, the same vertices wound and facing the other way, a shade darker if the outside has a colour of its own, or none (`lining: null`). `bake` writes a cape vertex's `aPivot` as the left shoulder's x and height and the left leg's line, and `aPrint` as the arms' length and girth (`capeFrameOf`), so the shader rebuilds the limbs it must clear; no crest prints on a cape.
- **The hook** (`CAPE_VERTEX`, given as `CastOptions.vertex`). Each cape vertex is brought into the upper body's frame and moved by its column, the line down the cape through it from the hang line at the shoulders, so a column swings whole and its triangles clear a limb however far apart its rows are (a local cape's are a metre apart). In order: the cape's motion swings the column; the column swings out until it clears the forearms and legs (5 samples a limb, columns within 29 degrees round a limb swing whole, then less); the vertex is pushed straight out from the body's middle off all 8 limbs (4 cm margin) and the back. A motion only swings a column out or round the body, never in through it and never slid forward round it, which is how a cape reaches an arm. `pushCape` is the same on the CPU, for a lab's count. The hook rebuilds the limbs as the cast poses them and as `limbsOf` (`limbs.ts`) does on the CPU: `test/limbs.test.ts` runs the shader's own text in a small interpreter and holds the three to the same limbs, every act, two builds.
- **The closed form** (`capeMotion`, in the hook per vertex): a trail of 0.45 radians a unit of stride, sway and bounce at the stride's rhythm, a ring after each start, stop or turn (`Actor.cloth`: -1, its time, and the change of velocity forward and sideways in the figure's frame; e^(-t/0.45) sin(5.5 t)), and wind from `uCapeWind` (where it blows, strength 0 to 1, gusts 0 to 1: 0 a still stage, 1 a stage that draws every frame) with the ground cover's gusts (`gustAt`; a test holds the two equal). Each vertex takes it by the square root of v. Nothing is written frame to frame but an event; `capeRestless(cloth, time)` says whether a still stage must keep drawing (2 s, `CAPE_SETTLE`).
- **The lattice** (near capes). With `cloth[0]` a row of `uCapeLattice` (`world/capes.ts`, `physics/cloth.ts`), each column turns from where it hung toward where the lattice has it, keeping its length (a hem swung forward at a stop, its forward part dropped, keeps no rise), read bilinearly from 4 by 4 points (`capeLatticeAt` on the CPU), and takes only the gait's sway of the closed form (`capeGait`); the collision is the same. `capeLattice(spec, build)` is the lattice's rest; `capeBodyOf` what it keeps off.
- **Measured** in the cape lab (60 s, 10 walkers, all 11 acts, about 600,000 limb samples a run): 0 samples more than 5 mm through, at strides 0 to 0.6, street and local, closed form and lattice, calm and in a 0.8 gale. The cloak before (a still arc) showed the arms through 42.6% of samples and the legs 18.6%. The one exception: the closed form at the local level, at a run in a 0.8 gale, shows an upper arm by up to 21 mm on 0.02% of samples (no row between the shoulders and the hem there).

## Ground cover

`GroundCover` (`ground-cover.ts`, 2026-12-14, for Ensonya RTS's street band): grass tufts, wildflowers, pebbles and stones scattered round the camera, every piece in two draws (plants, stones), a fixed count whatever the view.

```ts
const cover = new GroundCover(site, (hook, uniforms) => toon({ look, vertex: hook, uniforms: { ...myUniforms, ...uniforms } }).surface, {
  rings: [{ tile: 0.125, across: 17, ahead: 0.75, reach: 1.5, plants: 32, stones: 2 }, { tile: 0.4, across: 13, ahead: 2, reach: 4, plants: 24, stones: 6, scale: 1.6 }],
  seed, metre: 0.055, wind: myWind,
})
scene.add(cover.object)
cover.update(cameraPosition, cameraForward)   // each frame; cheap when nothing moved
cover.uniforms.uCoverSnow.value = snowDepth   // world units
```

- **Rings of tiles.** Each ring is a square window of tiles centred `ahead` of the camera along its view on the ground. A tile's slot is its position modulo the window, so the tile leaving one edge frees the slot the arriving one needs. A tile's pieces come from the seed and the tile alone: it is written once as it arrives (at most `budget` tiles an update, nearest first) and is the same when it comes back.
- **The site.** `CoverSite.at(x, z, spot)` says whether anything may grow at a point (not water, a floor, a wall) and fills in the chances of grass, flowers, pebbles and stones, the ground's height and colour, and how dry the grass is. Every spot takes the same random draws whatever the site answers, so a tile never depends on its neighbours.
- **Clumps.** The chance of grass is multiplied by a value noise about 4 metres across (`clumping`, default 0.6), so lawns have patches.
- **In the shader.** The hook places and sizes each piece from four per-instance vectors, turns it, and thins the pieces from `reach` in: each has a rank and shrinks away as the share kept, falling with distance, passes it. Plants sway with `uCoverWind` (x and z where it blows, strength 0 to 1) and shrink under `uCoverSnow`; a flower's head goes under any snow. A tuft is lit with a mostly upright normal, like the ground it grows from; stones by their faces. The material must carry `uTime` (a toon material does) and draw both sides.
- **Cost.** A tuft is its blades plus 4 head triangles (6 blades: 10), a stone 15. Ensonya's desktop cover is 13,304 tufts and 1,592 stones, 183,528 triangles, 0.3 ms of a frame; its phone cover 13,036 triangles (its `docs/ARCHITECTURE.md`, Budgets).

## Known gaps

- Ground cover takes one colour per piece from the site; a game whose ground is painted by other means (a place's stamped earth) must fold that into the colour it reports, or the tufts can differ from the ground under them.

- A cape's normals turn with its swing but not with the collision's radial push, so a cape bulging over an arm is lit as if it hung.
- Sitting leaves a robe's skirt upright about the hips. An elbow bends about the body's side-to-side axis only, so hands behind the back (`lean`) hang rather than fold across.
- `BatchedMesh` falls back to one draw per figure where `WEBGL_multi_draw` is missing (old Safari). Not yet measured on a real phone.
- Memory: every attribute is 32-bit floats, 84 bytes a vertex with 3 indices (the pivot gained an x for the shoulder, then `aBend` 8 bytes for knees and elbows); Ensonya's desktop cast reserves 413,504 vertices, 34.7 MB (31.4 MB before `aBend`; 367,200 vertices before fades, whose spare ranges are the difference). Colours, bones and shown bits fit in bytes, which would save about a fifth.
- Ink width is in object units, so it thins with distance in look-around. Constant pixel width needs the projection in the vertex program (sketched in the research doc, 7.2).
- The eye is a planar projection on a curved head, so close up its ring is a little angular; a curvature-corrected frame would round it.
- Bun poses on the CPU (one rig). A crowd of rabbits needs the research doc's motion-key texture and per-instance animation.
- The low tier's silhouette shows facets; at game size (about 40 px) they don't read.
