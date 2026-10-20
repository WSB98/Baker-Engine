# Creature Craft: Cute Characters Built in Code

Oct 19, 2026 · research snapshot

How to make small, cute, high-quality creatures and crowd figures **entirely in code** for a Three.js `WebGLRenderer` scene: no Blender, no imported models. It starts from the house style already shipped (Loaf, `dev/loaf.ts`, and Churn's piece kit, `churn/src/client/pieces/`). It recommends one pipeline for creatures such as a rabbit, a dog, a pigeon, or a duck, and specifies a Dutch rabbit as the first one.

This is a proposal, not a locked decision. Nothing here has been built or measured yet. Where it disagrees with [`../ARCHITECTURE.md`](../ARCHITECTURE.md), ARCHITECTURE wins. Library versions, API shapes, and web sources are as of the date above. Per the engine's "extract, don't design" rule, a creature kit starts in a dev page or a game and moves into the engine only once a second user needs it (see [Where this lives](#where-this-lives-in-the-engine)).

Contents:
1. [The house style, as parameters](#1-the-house-style-as-parameters)
2. [Building organic forms in code](#2-building-organic-forms-in-code)
3. [Cute shape language](#3-cute-shape-language)
4. [The Dutch rabbit](#4-the-dutch-rabbit)
5. [Rabbit hop locomotion](#5-rabbit-hop-locomotion)
6. [Mii-style crowd figures](#6-mii-style-crowd-figures)
7. [Toon shading and outlines at scale](#7-toon-shading-and-outlines-at-scale)
8. [Workflow for agents](#8-workflow-for-agents)
9. [Recommended pipeline](#9-recommended-pipeline)
10. [Reference library](#10-reference-library)
11. [Sources](#11-sources)

---

## 1. The house style, as parameters

Loaf is the quality bar. Read as a recipe, its look comes down to a few choices. A new creature should reuse each of them, not reinvent it.

| Ingredient | Loaf (`dev/loaf.ts`) | Carry over to creatures |
|---|---|---|
| Silhouette | One superellipse outline (crown exponent 2.6, undercut 2), extruded with a bevel, then vertex-deformed (the middle rises more than the ends) | One fused body silhouette with a single strong idea (the loaf's mushroom crown, the rabbit's round haunch). Squarer-than-round curves (superellipse) read as soft but designed |
| Normals | `mergeVertices` before `computeVertexNormals`, so normals are smooth everywhere, including across the bevel | Smooth normals everywhere. For SDF-built bodies, take normals from the SDF gradient (section 2) |
| Diffuse | One terminator, `smoothstep(-0.1, 0.22, N·L)`: blurred just enough to read as painted | Same terminator band. It is the main house signature |
| Shadow color | `base * uShade`, with shade a warm tint (`#b76e5c`), never a gray multiply | A per-creature warm (or hue-shifted) shade tint |
| Fake contact AO | `col *= mix(0.78, 1.0, smoothstep(0.0, 0.22, y))`: darker toward the base | The same, measured from the creature's feet |
| Rim | `pow(1 - N·V, 2.5)`, smoothstepped 0.35 to 0.75, at 0.28 strength, stronger on the lit side | Same. It separates the body from the board at small sizes |
| Specular | One hard anime highlight, `step(0.55, pow(N·H, 40) * bakeNoise)`, only on the glossy crown | One hard highlight on eyes and noses (wet), and none on fur. Fur gets a broad soft sheen at most |
| Surface noise | Two octaves of value noise in object space (scales 9 and 23) break up the bake | The same noise, at low amplitude, to break up coat color and marking edges |
| Outline | Inverted hull: back faces pushed out along the normal by 0.022 object units, in a warm dark ink (`#3b1d0e`) | Inverted hull in an ink that is a dark of the creature's own hue, never pure black |
| Face | Flat decals on the flat loaf end: rubber-hose eyes (ink ring, cream white, pie-cut pupil, a screen glint), heavy lids with an ink edge, tapered brush strokes for the mouth | The same face vocabulary. Creature heads are curved, so the face is painted in the shader or wrapped onto the surface (section 4.5) |
| Motion | Breathing squash and stretch about the base on a seamless 3 s loop (`y +3.5%`, `xz -1.8%`), a slow look-around, a blink at a fixed moment | The same loop discipline: everything is a function of `t mod LOOP`, so `?t=` stills and `frame(t)` captures are exact |
| Tooling | `?t=`, `?capture`, `?yaw=`, `?pitch=`, `?fit=`, `?bare`, `?face=` variants kept for comparison | The same URL contract on every creature page (section 8) |

Churn's piece kit adds the other half of the style: **construction as data**. A spec becomes forms, then geometry, then one material. Every vertex carries `aShape = (part, trim, h)`, so one `onBeforeCompile` vertex patch can hop, squash, lean, and wobble any piece. Motions are a table (`MOTIONS` in `motion.ts`) that generates the GLSL constants, so the CPU (sound timing) and GPU agree. LOD is a construction parameter (quality tiers), not a second asset. A creature kit should keep all four: specs as data, per-vertex part tags, a motion table as the single source, and LOD by construction.

Palette (Churn `docs/design-system.md`): ivory `oklch(0.97 0.015 90)`, parchment, pale gold `oklch(0.84 0.11 88)`, deep navy `oklch(0.18 0.04 260)`. Two rules bind creatures:
- **Gold is reserved** for tier, power, and reward. No creature coat or prop is gold.
- **Team colors are perspective-relative bands**: self is `oklch(0.77 0.09 245)`, rival is `oklch(0.6 0.13 35)`. A creature that is not a team unit keeps its coat low in chroma so it never reads as a team, and a creature that *is* a team unit takes the team tint per instance, the way pieces do.

Whites on creatures are the house ivory, not `#ffffff`.

---

## 2. Building organic forms in code

### 2.1 The candidates

| Technique | How it works | Triangles | Normals | Outline behavior | Verdict for cute creatures |
|---|---|---|---|---|---|
| **Lathe** (`LatheGeometry`) | Revolve a 2D profile around an axis | Exact control (segments × profile points); Churn's pieces fit 640 tris at `low` | Smooth if the profile is smooth; seams only at sharp profile points | Clean hull, since the surface is closed and smooth | Only radially symmetric parts: a duck's body seen from above, a pot-bellied torso, eyes, coins. Too limited for a whole animal |
| **Extruded superellipse** (Loaf) | A 2D outline extruded with a bevel, then vertex-deformed | A few hundred to ~2k | Smooth after `mergeVertices`; the bevel carries the curvature | Excellent; Loaf proves it | Great for "object" characters (bread, a box, a book). Animals need roundness in all three axes, which extrusion lacks |
| **Loft** (Churn `loft()`) | Superellipse rings along a spine, each with width, depth, tilt, and exponent | Rings × segments × 2; a whole tube body is 24 × 20 ≈ 1k tris | Smooth along and around the tube; caps need care | Clean, except where a strongly bent spine makes rings cross on the inner side of the bend (the neck) | Proven in this codebase (knight head, the whole armory). Good for single-tube shapes: ears, a bill, a tail, a pigeon body, limbs |
| **Deformed subdivided sphere or capsule** ("sculpt" by radial basis displacement) | Start from an icosphere or cube-sphere; push vertices by a sum of smooth bumps `Σ φ(|p − cᵢ| / rᵢ) · dᵢ` | Fixed by the base: a cube-sphere at 12 segments per face is 1,728 tris, at 16 it is 3,072 | Must be recomputed after displacing; fine if the base is dense enough | Clean, being one closed genus-0 surface | Good for one blob with bumps (cheeks, haunch). Poor for an elongated body with a big head: the base sphere stretches and triangles smear |
| **SDF + marching cubes** (three's `MarchingCubes` addon) | Sample a scalar field on a grid; triangulate the iso-surface | Uniform, set by the grid: no adaptivity, many tiny triangles on flat areas | From the field gradient (good) | Clean when closed, but the topology changes whenever the field moves, so a runtime-animated blob's outline crawls | The addon is a metaball toy. Its field lives in a fixed unit cube, `maxPolyCount` defaults to 10,000, and a maintainer warns it maxes out past about ten balls. It re-polygonizes on the CPU each update. Fine for slime or lava-lamp effects; wrong for characters |
| **SDF + surface nets** (build once) | One vertex per surface-crossing grid cell, at the average of its edge crossings; quads between them | Uniform, about 2 per crossing edge; a creature-sized blob at a 28³ grid is roughly 3–6k tris | From the SDF gradient at each vertex (exact and smooth) | Clean; one watertight surface | Robust for any shape and topology. More even and cheaper than marching cubes. MIT-licensed JS exists (`isosurface` by M. Lysenko, the author of the 0fps series), though it is small enough to write |
| **Metaballs** | A sum of falloff fields, thresholded | As marching cubes | From the field | As marching cubes | Smooth blending, but awkward to control: falloff constants are hard to guess, and blobs swell into each other. Polynomial smooth-min over real SDFs gives the same fusing with exact control of the blend band |
| **Catmull-Clark / Loop subdivision** | Author a coarse cage; subdivide it smooth | ×4 per level | Smooth | Clean | three.js removed `SubdivisionModifier` in r125. `three-subdivide` (MIT, Loop scheme, 2022) exists but is lightly maintained. Authoring a cage as vertex lists in code is the hardest thing here for an agent to reason about |
| **Raymarched SDF** (no mesh: Inigo Quilez's Shadertoy characters) | March rays through the SDF in a fragment shader | None | Exact | Outlines come from the march itself | The most beautiful results (see section 3), but each pixel costs the whole SDF. It cannot instance hundreds of creatures and does not compose with a rasterized board. Use it for learning shapes, not for shipping |

### 2.2 Authoring in SDF, meshing once

The strongest combination for creatures: **author the body as a signed distance function, then mesh it once at build time.** Authoring in SDF means:
- A body is a short list of primitives (ellipsoids and capsules) joined by a smooth minimum whose `k` is the fillet radius. An agent can read and edit a list like `{ ellipsoid at (0, 0.3, -0.1) radii (0.32, 0.30, 0.34), blend 0.12 }`, and the result is predictable.
- Sculpt bumps live **in the SDF**, not on the mesh: `d -= amount · φ(|p − c| / r)`. Normals stay exact, because they always come from the field's gradient.
- The field doubles as a query: "which primitive dominates here" (the smooth-min blend factor) can be baked per vertex as a region weight for markings and motion.

Quilez's polynomial smooth min (an algorithm, so MIT under his site's terms, unlike his Shadertoy artworks, which are copyrighted). Ellipsoids have no exact distance, so use his bound version: it has the right zero set, which is all meshing needs.

```ts
// Pure TS, runs at build time. k is the blend band in world units.
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
// Bound ellipsoid distance (Quilez, "ellipsoids"): exact zero set, approximate distance elsewhere.
const sdEllipsoid = (p: V3, r: V3) => {
  const k0 = len(div(p, r))
  const k1 = len(div(p, mul(r, r)))
  return (k0 * (k0 - 1)) / k1
}
const sdCapsule = (p: V3, a: V3, b: V3, r: number) => {
  const pa = sub(p, a), ba = sub(b, a)
  const h = clamp(dot(pa, ba) / dot(ba, ba), 0, 1)
  return len(sub(pa, scale(ba, h))) - r
}

type Prim =
  | { readonly kind: 'ellipsoid'; readonly at: V3; readonly r: V3; readonly blend: number }
  | { readonly kind: 'capsule'; readonly a: V3; readonly b: V3; readonly r: number; readonly blend: number }
  /** A sculpt brush: positive inflates, negative dents. Wendland falloff, so it ends exactly at radius. */
  | { readonly kind: 'bump'; readonly at: V3; readonly radius: number; readonly amount: number }

const wendland = (q: number) => (q >= 1 ? 0 : (1 - q) ** 4 * (4 * q + 1))

function bodySdf(prims: readonly Prim[], p: V3): number {
  let d = Infinity
  for (const s of prims) {
    if (s.kind === 'bump') d -= s.amount * wendland(len(sub(p, s.at)) / s.radius)
    else {
      const di = s.kind === 'ellipsoid' ? sdEllipsoid(sub(p, s.at), s.r) : sdCapsule(p, s.a, s.b, s.r)
      d = d === Infinity ? di : smin(d, di, s.blend)
    }
  }
  return d
}
```

(Bumps must come after the shapes they sculpt in the list. The polynomial smin is order-dependent, so keep primitive order stable when tuning.)

### 2.3 Meshing: a projected cube-sphere, with surface nets as the fallback

Two ways to turn that field into a mesh within a budget:

**A. Shrink-wrap a cube-sphere (primary).** Start from a cube-sphere (a `BoxGeometry` with `n` segments per side, merged and normalized), scaled to the body's bounding ellipsoid. Then alternate two steps about 20 times:
1. **Project** each vertex onto the surface: `p -= d(p) · ∇d(p)`. Clamp the step, since the bound ellipsoid distance overshoots far from the surface.
2. **Relax**: move each vertex toward the average of its neighbors, minus the normal component (tangential Laplacian smoothing), so triangles spread evenly instead of bunching on the convex areas.

Why this one:
- The triangle count is exact and chosen up front (`6 · n² · 2`).
- The topology is identical for every creature built from the same `n`, so LOD tiers are just different `n`, like Churn's radial segments.
- The mesh is genus-0 and watertight, which suits the inverted hull.

It fails on deep concavities and thin protrusions. That is acceptable, because those (ears, legs, a tail, a bill) are separate rigid parts anyway: they need their own pivots to animate (section 5). Keep the smin blend at the neck generous (`k` ≥ 0.1 body heights) so the crease is shallow enough to wrap. A test must catch folds (below).

**B. Surface nets (fallback).** For a body that is not roughly star-shaped (a dog lying curled up), mesh with naive surface nets on a grid sized to the budget. Then run one projection pass onto the true surface and take gradient normals. It is robust for any shape, but its triangles are uniform rather than placed where curvature is, and its count is only roughly predictable.

Either way, **normals come from the SDF gradient**: central differences, 6 field evaluations per vertex. For 3k vertices and about 15 primitives that is under a million cheap operations, a few milliseconds at build time. This one choice is the biggest quality lever at low triangle counts. The terminator band of the toon shader reads the smooth gradient, not the facets, so a 1.7k-triangle body shades like a 20k one. The silhouette edge still shows polygons, so spend triangles where the silhouette curves fastest.

```ts
function gradient(f: (p: V3) => number, p: V3, e = 1e-3): V3 {
  return normalize([
    f([p[0] + e, p[1], p[2]]) - f([p[0] - e, p[1], p[2]]),
    f([p[0], p[1] + e, p[2]]) - f([p[0], p[1] - e, p[2]]),
    f([p[0], p[1], p[2] + e]) - f([p[0], p[1], p[2] - e]),
  ])
}
```

**Gates, in the spirit of `churn/test/pieces.test.ts`:**
- Signed volume is positive (outward winding).
- Every face normal agrees with the SDF gradient at its centroid (`dot > 0`), so there are no folds.
- The largest vertex `|d|` after projection is under 1% of body height.
- The triangle count is within the tier budget.
- The build is deterministic: the same spec gives the same hash.

### 2.4 Parts and attributes

Every creature geometry is one merged `BufferGeometry` (one draw per species and tier, instanced) whose vertices carry:

| Attribute | Size | Meaning |
|---|---|---|
| `position`, `normal` | 3, 3 | Body space: +z forward (nose), +y up, origin on the ground between the feet |
| `aPart` | 1 | 0 body, 1 ear L, 2 ear R, 3 foreleg L, 4 foreleg R, 5 hind foot L, 6 hind foot R, 7 tail, 8 nose: the motion shader's switch |
| `aRegion` | 4 | Baked weights: head, haunch, belly, muzzle (from the smin blend factors), plus `h` (normalized height), for markings and the spine bend |
| `aOutlineNormal` | 3 | Smoothed normal for the hull. It equals `normal` on SDF bodies, and is averaged per position on hard-edged parts |

Pivots (ear bases, hips, shoulders, the neck) are per species, not per vertex: a uniform array `uPivot[9]`, indexed by `aPart`. Per-instance state follows Churn: `aAnim = (start, motion, amplitude, seed)` and `aStyle`, plus the coat (section 4).

### 2.5 Recommendation for small cute creatures

**SDF-authored body (ellipsoids, capsules, smin, sculpt bumps) → build-time shrink-wrapped cube-sphere (surface nets as fallback) → SDF-gradient normals → rigid appendages as lofts and ellipsoids, each its own part → one merged, instanced geometry → Loaf's toon shader with procedural markings → inverted-hull outline.**

| Creature | Body primitives (fused) | Rigid parts | Signature feature (the one thing that reads at 40 px) | Target tris (`mid`) |
|---|---|---|---|---|
| Rabbit | Haunch ellipsoid, chest ellipsoid, head ellipsoid (large), two cheek bumps, muzzle bump | 2 ears (flattened lofts), 2 forelegs (capsules), 2 hind feet (long ellipsoids), tail (sphere), nose | Upright ears and a round haunch | 2,000–2,800 |
| Dog | Torso capsule, chest ellipsoid, head ellipsoid, snout capsule | 2 ears (floppy lofts), 4 legs (capsules), curled tail (loft), nose | Snout and tail curl | 2,400–3,200 |
| Pigeon | Teardrop body (2 ellipsoids), puffed chest bump, small head | Beak (loft), 2 feet, tail fan (flattened loft), 2 folded wings (flattened ellipsoids) | Puffed chest and a head that bobs | 1,600–2,200 |
| Duck | Boat-shaped body (an ellipsoid flattened underneath with a negative bump), head ellipsoid on a short neck capsule | Bill (flat loft), 2 feet, tail tuft | Flat bill and flat back; waddle roll | 1,600–2,200 |

A `low` tier halves `n` and the loft segments, landing near 700–1,000 triangles. That is Churn's per-piece ballpark (640 at `low`), so a creature can stand on the board beside pieces.

---

## 3. Cute shape language

### 3.1 Why things read as cute

Konrad Lorenz's *Kindchenschema* ("baby schema", 1943) names the traits that make adults rate a face as cute and want to care for it: a large head relative to the body, a round face, a high, protruding forehead, large eyes set low, a small nose and mouth, and short, thick limbs. Glocker and colleagues (2009) tested it experimentally on photographs. Infant faces digitally edited toward the schema (forehead length, eye size, nose and mouth size) were consistently rated cuter and drew stronger caretaking motivation. (Lorenz's politics are a matter of record. The empirical finding stands on the later studies.)

Translated into geometry rules:

| Rule | Number to start from | Why |
|---|---|---|
| Head to body | Head height 0.8 to 1.2 × body height (chibi) | The single strongest cue. Animal Crossing's original villagers are short and big-headed. Sakurai kept that build for Smash's Villager, since New Leaf's taller, slimmer proportions looked wrong next to Mario |
| Eyes low on the head | The eye centers at 40–45% of head height, measured from the chin | A high forehead equals youth. Loaf's eyes sit at 0.39 of its 1.14 height. On a rabbit the "forehead" runs up into the ears |
| Eyes wide apart | 1 to 1.5 eye-widths between them | Wide-set eyes read as young and gentle; close-set eyes read as alert or predatory |
| Eyes big, simple | Eye height 18–25% of head height; one glint | Detail in the eye reads as realism. One highlight reads as life |
| Small mouth and nose | Nose under 10% of head width; the mouth a short stroke | A small lower face pushes the eyes' share up |
| Round, no corners | Superellipse exponent 2 to 2.6 on every main mass | Loaf's crown is 2.6: soft but deliberate. Avoid true spheres for the body, since they read as balls, not animals |
| Short limbs | Legs 15–25% of body height, thick at the base | Short, stubby limbs read as young. They also hide gait complexity (good for code animation) |
| Mass low | The widest point in the lower half of the body | Reads as stable and huggable; it is also where the squash bulges |
| One silhouette idea | One feature that names the species | Pikmin's leaf (below); the CEDEC 2020 Animal Crossing talk: villagers start as a silhouette just detailed enough to identify the animal, then texture, then detail |

### 3.2 References and what each teaches

- **Animal Crossing** (Nintendo). Silhouette first, then texture and detail, then personality and actions (CEDEC 2020, the art director Koji Takahashi and the villager designer Asako Shibata). Faces are simple shapes on large heads; the variety comes from silhouette and texture, not geometry detail. Lesson: one body plan per species, with variety from a few parameters and a coat.
- **Mii** (Nintendo, Wii, 2006). The editor deliberately has few parts. Miyamoto described packing as much as possible into tiny save data ("one more bit could accommodate 16 more new pieces"). Iwata noted a realistically proportioned Mii was impossible, which is why Wii Fit used separate trainer models. Lesson for crowds: few parts, combinatorial variety, a stylized body that never tries to be realistic (section 6).
- **Pikmin** (Nintendo). The leaf on the head was picked from Junji Morii's sketches. Morii guessed that, since the character is tiny, it needed something to help it stand out visually. Morii also cited Tim Burton: not only cute, but with some eeriness or emotional weight. Lesson: at small screen sizes, one high-contrast silhouette feature (the leaf) does more than any face detail. For a rabbit that is its ears; for a duck, its bill.
- **Inigo Quilez's SDF characters.** *Happy Jumping* (Shadertoy `Xds3zN`, 2019; a six-hour live-coded making-of) and *Painting a Selfie Girl* (2020, winner of a Revision 4 KB graphics competition). They show how far ellipsoids, capsules, and smooth min go: squash and stretch done by scaling the domain with volume kept, limbs as capsules between moving points, everything a function of time. **License:** the artworks are copyrighted (his site: code that implements an artwork is the artwork). Watch and learn the techniques (the MIT-licensed algorithm articles: smin, ellipsoids, distance functions), but never port the shader's shapes or numbers.
- **Ooblets** (Glumberland, 2020). Often cited for twee, low-poly creature cuteness where the world and its creatures share one design language. No primary art talk was found for this snapshot, so it is a mood reference only.
- **Sanrio and Miffy.** Miffy (Dick Bruna; rights held by Mercis) is the canonical minimal rabbit: dot eyes, a cross mouth, always seen face-on. **Reference only, never a source.** The cautionary tale: Mercis sued Sanrio over Cathy, Hello Kitty's rabbit friend, and a Dutch court halted Cathy products in Benelux before a 2011 settlement. Our rabbit must not converge on that look. Keep its own identity through Loaf's rubber-hose face vocabulary (inked eye whites, pie-cut pupils, heavy lids), three-quarter views, the Dutch coat pattern, and short Dutch ears. Never use a cross-shaped mouth on a white, dot-eyed, front-facing rabbit.

### 3.3 Faces: the house vocabulary on creatures

Loaf already chose a face language (the `?face=rubber|sleepy|devil|kawaii` comparison). Creatures should speak it, scaled to the species:
- **Rubber-hose eyes** for hero and creature close-ups: an ink ring, an ivory white, a pie-cut pupil, a glint, a heavy lid with an ink edge.
- **Sleepy or kawaii eyes** (solid dark ovals with one glint) at crowd scale, where an eye is a few pixels and the pie cut would vanish.
- Mouth and nose are tapered brush strokes (Loaf's `stroke()`). A rabbit's "y" nose-mouth is two strokes and a small nose pad.

---

## 4. The Dutch rabbit

### 4.1 The breed

| Trait | Standard (ARBA unless noted) | Note |
|---|---|---|
| Body | Compact, well rounded (ARBA); compact, cobby, rounded (BRC) | Already a cute proportion: almost a ball with a head |
| Weight | Seniors 3.5–5.5 lb, ideal 4.5 lb (ARBA); 4.5–5 lb ideal (BRC) | A small breed |
| Ears | Short, stocky, well furred (ARBA); short and strong, not pointed, fairly broad at the base (BRC) | Short, broad ears: good for silhouette, and distinct from long-eared cartoon rabbits |
| Scoring | Markings are 50 of 100 points | The pattern *is* the breed |
| Colors (ARBA) | Black, blue, chocolate, chinchilla, gray, steel, tortoise; Wikipedia also lists lilac and golden yellow | ARBA's own page says seven. The two lists disagree, so check the current Standard of Perfection before claiming an exact list |
| Colors (BRC) | Black, blue, steel grey, brown grey, pale grey, tortoiseshell, chocolate, yellow | The Tri-Coloured Dutch is a separate breed |

**The markings** (Wikipedia's summary of the ARBA and BRC descriptions; the full official standard was not read for this snapshot):
- **Blaze:** an even wedge of white running up the face, wider at the nose, tapering between the eyes. Its edges are made by the cheeks.
- **Cheeks:** rounded patches of color on each side of the face, around the eyes, joining the colored ears.
- **Ears:** fully colored.
- **Neck marking:** a white wedge on the back of the head, between and behind the ears.
- **Saddle:** a straight line just behind the shoulders, where the white front meets the colored rear.
- **Undercut:** the saddle line continued underneath, across the belly.
- **Front:** everything ahead of the saddle (chest, shoulders, forelegs, front feet) is white.
- **Hindquarters:** colored.
- **Stops:** the hind feet are white from the toes to about one third of the foot's length.

### 4.2 Reference photos

Wikimedia Commons, reference only. Nothing here ships. If any image is ever shown publicly (a devlog comparison), its license terms apply, and under the project's rules any file under `assets/` needs a `SOURCE.md`. The pages were read as text only: the coat colors and poses below come from the titles and captions, not from viewing the images.

| File | Author, date | License | Why |
|---|---|---|---|
| [American Grand Champion Dutch Rabbit.jpg](https://commons.wikimedia.org/wiki/File:American_Grand_Champion_Dutch_Rabbit.jpg) | Bunnybri, 2007 | GFDL 1.2+ or CC BY-SA 3.0/2.5/2.0/1.0 (reuser's choice) | Captioned "showing correct marking pattern": the canonical marking reference (Wikipedia's lead image) |
| [Dutch rabbit.jpg](https://commons.wikimedia.org/wiki/File:Dutch_rabbit.jpg) | Sahrazad, 2007 | Public domain | A pet rabbit; the Czech caption says "Dutch dwarf rabbit", so its proportions may not be breed-typical |
| [Holländerkaninchen in Freilaufgehege.JPG](https://commons.wikimedia.org/wiki/File:Holl%C3%A4nderkaninchen_in_Freilaufgehege.JPG) | M. Falk, 2004 | Public domain | A Dutch rabbit in a free-range enclosure: a natural posture |
| [Dutch rabbit grey white.jpg](https://commons.wikimedia.org/wiki/File:Dutch_rabbit_grey_white.jpg) | Celeusta, 2017 | CC BY-SA 4.0 | A grey variety (per its title) |
| [Rabbit - Hollander 01.jpg](https://commons.wikimedia.org/wiki/File:Rabbit_-_Hollander_01.jpg) | Pomptidom, 2016 | CC BY-SA 4.0 | Outdoors among daisies |

More files: the Commons media search for "Dutch rabbit" (`commons.wikimedia.org/w/index.php?search=Dutch+rabbit&title=Special:MediaSearch&type=image`).

### 4.3 Proportions for the stylized rabbit

Body space units: sitting height 1.0, +z forward.

| Part | Spec (start here, tune by eye) |
|---|---|
| Haunch | Ellipsoid at `(0, 0.30, -0.12)`, radii `(0.34, 0.30, 0.34)`: the widest, lowest mass |
| Chest | Ellipsoid at `(0, 0.36, 0.10)`, radii `(0.24, 0.26, 0.22)`, blend 0.14 |
| Head | Ellipsoid at `(0, 0.70, 0.18)`, radii `(0.27, 0.24, 0.25)`, blend 0.12. Head height ≈ 0.48, about the body's height: the chibi ratio |
| Cheeks | Two bumps at `(±0.15, 0.62, 0.30)`, radius 0.14, amount 0.04: the cobby, puffy face |
| Muzzle | A bump at `(0, 0.62, 0.40)`, radius 0.10, amount 0.03 |
| Ears | Flattened lofts from `(±0.09, 0.88, 0.10)`, length 0.30 (Dutch: short), width 0.12 at the base tapering to 0.08, rounded tips (superellipse n 2.2), splayed 12° out, tilted 10° back |
| Eyes | On the head's side-front at about 45% of head height, `(±0.17, 0.72, 0.33)`; the eye height 0.10 |
| Forelegs | Capsules from the chest down to `(±0.10, 0.03, 0.18)`, radius 0.05 |
| Hind feet | Long ellipsoids flat on the ground at `(±0.17, 0.035, -0.02)`, radii `(0.06, 0.035, 0.16)`: plantigrade at rest, so the white stops show |
| Tail | Sphere at `(0, 0.22, -0.44)`, radius 0.08 |

### 4.4 Markings as a procedural mask

There are no textures: the pattern is a function of body-space position, evaluated per fragment. It costs nothing in memory, stays crisp at any zoom, and every rabbit can vary its own marking edges from a per-instance seed. Each marking is a signed distance (negative inside, colored), so edges anti-alias with `fwidth` and wobble with the Loaf noise.

```glsl
// Varyings from the vertex shader: vBody = body-space position (before motion, so markings ride the deformation),
// vPart = aPart, vSeed = per-instance seed. NOISE from loaf.ts.
uniform vec3 uCoat, uCoatShade, uWhite, uInnerEar;
float edge(float d) { float w = fwidth(d) * 0.75; return smoothstep(-w, w, d); }   // 0 inside (colored), 1 outside

float coatMask(vec3 p, float part, float seed) {
  float wob = (noise(p * 14.0 + seed * 17.0) - 0.5) * 0.03;              // fur edges, never vector-perfect
  if (part == 1.0 || part == 2.0) return 0.0;                            // ears: colored
  if (part == 5.0 || part == 6.0) {                                      // hind feet: white stops on the front third
    float toe = 0.14;                                                    // the toe's z in foot space (spec)
    return edge(p.z - (toe - 0.32 * 0.33) + wob);                        // white forward of one third
  }
  if (part == 3.0 || part == 4.0) return 1.0;                            // forelegs: white
  // Saddle and undercut: one plane behind the shoulders, leaning back toward the belly.
  float saddle = dot(p - vec3(0.0, 0.30, 0.00), normalize(vec3(0.0, -0.25, 1.0)));
  float white = edge(saddle + wob);                                      // white in front, colored behind
  // Cheeks: an ellipsoid round each eye, reaching back and up to the ear base; colored.
  vec3 q = vec3(abs(p.x), p.y, p.z);                                     // mirror: one cheek serves both sides
  float cheek = length((q - vec3(0.15, 0.72, 0.24)) / vec3(0.16, 0.16, 0.20)) - 1.0;
  white = min(white, edge(cheek + wob));
  // The blaze is what the cheeks leave: keep it an even wedge by pushing the cheeks off the center line.
  float blaze = abs(p.x) - mix(0.07, 0.025, smoothstep(0.58, 0.80, p.y));
  white = max(white, (1.0 - edge(blaze)) * step(0.2, p.z));             // front of the face only
  return white;
}

void main() {
  float m = coatMask(vBody, vPart, vSeed);
  vec3 coat = mix(uCoat, uCoatShade, smoothstep(0.35, 0.0, vBody.y) * 0.5);  // darker low on the haunch
  vec3 base = mix(coat, uWhite, m);
  // Inner ear: forward-facing side of an ear, inside a smaller ellipse.
  // ... then Loaf's toon: terminator, warm shade, rim, AO; the specular only on the nose and eyes.
}
```

Notes:
- **Evaluate in rest space.** Pass the pre-deformation position as `vBody`, so the pattern rides the squash and the spine bend instead of sliding through the body.
- **The neck wedge comes free.** The cheek ellipsoids stop at the ear bases, so the back of the head stays white.
- **Tortoise** is two colors: an orange coat (`oklch(0.70 0.11 62)`) shading to a dark smoky brown (`oklch(0.42 0.05 45)`) on the ears, the cheeks' rims, and the lower haunch. Drive that with a second mask term (`aRegion` haunch weight × low `y`) instead of a flat `uCoatShade`.
- **Steel and chinchilla** are ticked coats. Add a fine noise between two values of the coat (scale ~40) at low contrast. At game zoom that reads as texture, not noise.
- **Edge quality:** `fwidth` keeps edges one pixel wide at any zoom. The wobble keeps them organic. The mask goes into the base color *before* lighting, so markings shade with the body.

**Coat palette** (OKLCH, the engine's color space; whites are the house ivory, and every chroma stays below the team bands'):

| Coat | Main | Shade (toon shadow tint multiplies this) | Ink |
|---|---|---|---|
| White areas (all) | `oklch(0.96 0.015 90)` | `oklch(0.80 0.03 60)` | the coat's ink |
| Black | `oklch(0.27 0.01 50)` (a warm near-black, so the ink stays darker) | `oklch(0.20 0.015 40)` | `oklch(0.14 0.02 40)` |
| Blue | `oklch(0.55 0.02 255)` | `oklch(0.42 0.03 260)` | `oklch(0.22 0.03 260)` |
| Chocolate | `oklch(0.42 0.05 45)` | `oklch(0.32 0.05 35)` | `oklch(0.18 0.03 35)` |
| Tortoise | `oklch(0.70 0.11 62)` | `oklch(0.42 0.05 45)` | `oklch(0.24 0.04 40)` |
| Gray (agouti) | `oklch(0.57 0.03 70)` | `oklch(0.44 0.03 60)` | `oklch(0.22 0.02 50)` |

A blue coat at chroma 0.02 sits well below the self team band (0.09). A tortoise coat at hue 62 stays off the gold hue (88) and away from the rival band's chroma.

### 4.5 The face on a curved head

Loaf's decals are flat `ShapeGeometry` on a flat end. A rabbit's head is curved. Two options:

1. **Painted in the fragment shader (recommended for instanced creatures).** Project body-space positions onto each eye's local plane (`uv = (p - eyeCenter) · (tangent, bitangent) / eyeSize`). Evaluate the eye as 2D SDFs there: the ink ring, the white, the pupil (a circle minus a wedge: `atan(uv.y, uv.x)` against a half-angle), a glint rectangle, and the lid as a half-plane with an ink line. Blinks and gaze are per-instance attributes, so a hundred rabbits blink independently in one draw. The cost is a handful of ALU per fragment on the head region only, gated by `aRegion.head`.
2. **Wrapped decals (for heroes).** Build Loaf's decal shapes, then project each decal vertex onto the head along the eye's normal by SDF projection. Draw them with polygon offset. This keeps Loaf's exact geometry but adds meshes and draws per creature, which is fine for one mascot and wrong for a crowd.

---

## 5. Rabbit hop locomotion

### 5.1 How real rabbits move

- **Slow travel is a "lazy hop":** forefeet placed one after another, then both hind feet swung forward together and set down beside or ahead of the forefeet.
- **Running is a half-bound or bound.** Both hind feet push off nearly together. After an aerial phase, the forefeet land one slightly after the other. The spine then flexes and the hind feet swing forward *past* the forefeet, landing ahead of them. That is why rabbit tracks show the two big hind prints ahead of the small front ones.
- **The back arches at speed.** Bertram and Gutmann (2009) describe the high-speed half-bound rabbits and hares use as a flexed-back gait: the spine arches strongly, as in a cheetah's gallop, with the hindlimbs contacting nearly together. They also describe a slower, stiff-backed, hindlimb-initiated variant (the jackrabbit).
- **Digitigrade in motion, plantigrade at rest.** A 2022 kinematics study (six New Zealand White rabbits) found rabbits move digitigrade, on their toes. Sitting, the long hind foot lies flat, which is when the white stops show. The heel should lift as the hop begins.
- **No timing data found.** This snapshot found no published stride duration or frequency for domestic rabbits (the 2022 authors note quantitative hindlimb data are scarce). The timings below are design choices, matched to Churn's 0.5 s `hop`, not biology.

### 5.2 The stylized hop: keys

A cartoon hop keeps the real gait's order (hind push, forefeet first down, hind feet land ahead) and exaggerates the classic principles: anticipation, stretch at launch, a tuck in the air (a ball reads cutest), follow-through on the ears, a held squash on landing, then the settle. Squash keeps volume: `sxz = 1 / sqrt(sy)`. One animation-school note worth keeping: a one-frame squash reads too fast, so hold it for 3–4 frames at 60 fps.

Hop of **0.5 s**. `k` is the fraction of the hop. Lift is the fraction of the peak height (stylized peak ≈ 0.6 sitting heights). Forward is the fraction of the travel distance. Pitch is nose up (+) or down (−), in degrees. Arch is spine bend: + extended (long, hollow back), − flexed (round). Ears are degrees about the ear base: + forward, − back.

| k | t (s) | Phase | sy | Lift | Forward | Pitch | Arch | Hind feet | Forefeet | Ears |
|---|---|---|---|---|---|---|---|---|---|---|
| 0.00 | 0.00 | Rest (sitting) | 1.00 | 0 | 0 | 0 | 0 | flat (plantigrade) | planted | 0 |
| 0.12 | 0.06 | Anticipation: crouch | 0.86 | −0.04 | 0.01 | −6 | −0.3 | heels start to lift | planted | +5 |
| 0.18 | 0.09 | Deepest crouch | 0.80 | −0.06 | 0.03 | −8 | −0.4 | on toes, loaded | planted | +8 |
| 0.26 | 0.13 | Launch: feet leave | 1.16 | 0.15 | 0.12 | +12 | +0.4 | extended back 40° | reach forward 25° | −10 |
| 0.46 | 0.23 | Apex: tuck | 0.96 | 1.00 | 0.50 | 0 | −0.1 | tucked under, +20° | tucked | −25 (max trail) |
| 0.64 | 0.32 | Forefeet touch | 1.05 | 0.20 | 0.88 | −10 | −0.2 | swinging forward +35° | planted (L then R, 0.02 apart) | −12 |
| 0.72 | 0.36 | Hind feet land ahead: squash | 0.80 | −0.04 | 1.00 | −4 | −0.4 | planted ahead of forefeet | planted | +18 (whip) |
| 0.78 | 0.39 | Squash held | 0.82 | −0.03 | 1.00 | −2 | −0.3 | planted | planted | +12 |
| 0.86 | 0.43 | Rebound | 1.05 | 0 | 1.00 | +2 | +0.1 | flattening | planted | −6 |
| 0.94 | 0.47 | Settle | 0.98 | 0 | 1.00 | 0 | 0 | flat | planted | +3 |
| 1.00 | 0.50 | Rest | 1.00 | 0 | 1.00 | 0 | 0 | flat | planted | 0 |

- **Ballistics.** Between launch (0.26) and touchdown (0.70), use a true parabola for lift, `4u(1 − u)` with `u = (k − 0.26) / 0.44`, and linear forward travel. Constant horizontal speed in the air is what makes a hop look physical. Churn's piece `hop` uses a sine bump, which is fine for chess pieces; a living creature reads better on the parabola.
- **Chaining hops.** For continuous travel, cut each hop's settle into the next hop's crouch (skip `k` 0.86 to 1.0 and 0.0 to 0.12). The period becomes about 0.38 s, and the rabbit never fully stops.

### 5.3 Idle behaviors

| Behavior | Spec | Basis |
|---|---|---|
| Breathing | Loaf's loop: `sy` ±2.5%, `sxz` ∓1.2%, about 1.5 s per breath, phase per instance | House style |
| Nose twitch | Bursts of 3–6 twitches at about 3 Hz, then a pause of 1–4 s. Calm rabbits twitch slowly or stop; alert ones twitch fast. A twitch scales the nose and muzzle region (`aPart` 8 plus `aRegion` muzzle) by `y` 0.9, `z` 1.05 | Reported rates are 20 to 120 per minute or more, slowing or stopping when relaxed (pet-care and vet-authored sources, not peer-reviewed) |
| Ear flick | One ear (seeded) rotates −25° in 0.08 s and springs back with one overshoot over 0.3 s, every 3–8 s | Follow-through vocabulary |
| Ear swivel | Both ears turn ±20° about their vertical axis toward a "sound" (a per-instance target), held 1–2 s | Rabbits orient their ears independently |
| Blink | Lids close over 0.06 s, open over 0.1 s, every 2–5 s, seeded; occasionally a double blink | Loaf's blink, randomized |
| Grooming (2.5 s) | Rear up onto the haunch (pitch +25°, `sy` 1.08) over 0.3 s. Forelegs come up to the face. Four wipes over the face at 3 Hz (forelegs ±15° in sync). One ear pulled down (−60°) and two strokes along it. Settle over 0.3 s | Body care (grooming and scratching) is about 20% of a caged rabbit's time budget and resting about 59% (Acta Agriculturae Slovenica, 2011): grooming earns a place as the main active idle |
| Loaf sit | Feet tucked fully under (hind feet hidden), body `sy` 0.9, eyes half-lidded | The rabbit "loaf" pose: a nod to the mascot |

### 5.4 Driving it without a skeleton

Everything is stateless in the vertex shader: a function of `uTime` and per-instance `aAnim`, as in Churn's `churnDeform`. Nothing runs per frame on the CPU, so hundreds of rabbits hop in one draw.

**1. Keys as data, baked to a texture.** Author the table above in TypeScript, as Churn's `MOTIONS` is authored. At build time, sample every channel (`sy`, lift, forward, pitch, arch, hind, fore, ears) at 64 steps per motion into a float `DataTexture`: one row per motion, one texel column per sample, with channels packed in RGBA pairs. The shader samples it with `k` as the coordinate. The same TS table answers CPU questions (when a foot lands, for the sound), so the two cannot drift: the same single-source rule as Churn's `MOTIONS` → `motionGlsl()`.

```ts
// One source for every channel of every motion; keys are [k, value], interpolated with smoothstep.
export const RABBIT_MOTIONS = {
  hop: {
    duration: 0.5,
    sy:   [[0, 1], [0.18, 0.8], [0.26, 1.16], [0.46, 0.96], [0.64, 1.05], [0.72, 0.8], [0.78, 0.82], [0.86, 1.05], [0.94, 0.98], [1, 1]],
    ears: [[0, 0], [0.18, 8], [0.26, -10], [0.46, -25], [0.64, -12], [0.72, 18], [0.86, -6], [0.94, 3], [1, 0]],
    // lift and forward are analytic (ballistic) between launch and touchdown; pitch, arch, feet as above
  },
} as const
export const footfalls = (m: keyof typeof RABBIT_MOTIONS) => /* the k of each contact, for the mixer */ []
```

**2. Rigid parts rotate about their pivots.** Ears, forelegs, hind feet, and the tail are rigid, selected by `aPart`, each rotating about `uPivot[aPart]`.

**3. The body bends by weight, not bones.** The spine arch rotates each body vertex in the `yz` plane by an angle proportional to its `z` distance from the body center. The head nods by rotating vertices about the neck pivot with a weight `smoothstep(zNeck0, zNeck1, p.z) · aRegion.head`. This is the same idea as Churn's lean weighted by `h²`, and it bends smoothly with no skeleton.

**4. Follow-through without state.** A spring needs memory, and a stateless shader has none. A delayed copy of the driving curve reads the same: an ear's angle is the keyed value plus a lagged term from the body's own vertical velocity sampled 0.05 s earlier. The keyed ear column above already bakes this in; the lag term adds it to *any* motion for free, including idles.

```glsl
vec3 rotX(vec3 p, vec3 pivot, float a) { p -= pivot; float c = cos(a), s = sin(a); p.yz = mat2(c, s, -s, c) * p.yz; return p + pivot; }
vec4 key(float motion, float k, float pair) { return texture2D(uKeys, vec2(k, (motion * 4.0 + pair + 0.5) / uKeyRows)); }

vec3 rabbitDeform(vec3 p) {
  float t = uTime - aAnim.x;
  float motion = aAnim.y;
  float k = clamp(t / uDuration[int(motion)], 0.0, 1.0);
  vec4 a = key(motion, k, 0.0);            // sy, lift, forward, pitch
  vec4 b = key(motion, k, 1.0);            // arch, hind, fore, ears
  float part = aPart;
  if (part == 1.0 || part == 2.0) p = rotX(p, uPivot[int(part)], radians(b.w) - 0.6 * uLagGain * liftVelocity(t - 0.05));
  if (part == 5.0 || part == 6.0) p = rotX(p, uPivot[int(part)], radians(b.y));
  if (part == 3.0 || part == 4.0) p = rotX(p, uPivot[int(part)], radians(b.z));
  if (part == 0.0) p = rotX(p, uBodyCenter, b.x * (p.z - uBodyCenter.z));   // spine arch: the angle grows along the body
  p.y *= a.x; p.xz *= inversesqrt(a.x);                                // squash, volume kept
  p = rotX(p, uHaunchPivot, radians(a.w));                             // whole-body pitch about the haunch
  p.y += a.y * uPeak; p.z += a.z * uTravel;                            // travel (or let instanceMatrix carry it)
  return p;
}
```

(A sketch of the structure, not final math: the arch should also carry the appendages attached to the body, by bending their pivots, before they rotate. Use GLSL3's `texture` if the project standardizes on it.)

**What moves the instance.** The world position from square to square stays on the CPU, in `instanceMatrix` written once per move, as Churn's pieces do. The shader only adds the in-hop arc. That keeps picking and bounds correct (Churn's "a moved piece stays pickable" test).

---

## 6. Mii-style crowd figures

### 6.1 The figure

The simplest clean figure that reads small: no neck, no fingers, no face detail beyond eyes. Proportions are a design choice for legibility at 30–60 px tall, not measurements of Nintendo's Mii.

| Part | Shape | Size (figure height 1.0) | Tris (`mid` / `low`) |
|---|---|---|---|
| Head | Sphere, slightly wide (superellipsoid 2.2) | Diameter 0.36, about 2.8 heads tall overall | 160 / 60 |
| Hair | One of 6–8 cap shapes: SDF-trimmed sphere shells or lofts merged in the geometry, chosen per instance by hiding the others (scale to 0) | — | 60–120 / 30 |
| Torso | Capsule, a slight pear (wider at the hips) | 0.30 tall, 0.24 wide | 120 / 48 |
| Arms | Capsules hanging from shoulder pivots | 0.28 long, radius 0.04 | 2 × 48 / 2 × 16 |
| Hands | Spheres ("mittens"), no fingers | Radius 0.055 | 2 × 40 / 2 × 12 |
| Legs | Short capsules from hip pivots | 0.22 long, radius 0.05 | 2 × 48 / 2 × 16 |
| Feet | Small ellipsoids, toes forward | 0.08 long | 2 × 24 / 2 × 8 |
| **Total** | | | **about 650 / 250** |

Eyes are the sleepy or kawaii style (section 3.3), painted in the shader on the head's front. At crowd scale, a face is two dark ovals and maybe a mouth stroke.

`aPart` per vertex: 0 torso, 1 head, 2 arm, 3 leg, 4 hair (with the style index in a second channel), 5 prop. **Left and right need no separate IDs:** `sign(position.x)` says which side a limb is on, and pivots mirror.

### 6.2 Walk cycle in the vertex shader

Per-instance attributes:
- `aGait = (phase0, cadence Hz, stride rad, pose)`
- `aLook = (skin, shirt, pants, hair)`: rows in a small palette texture, so a figure is four bytes of identity
- `aHair = (style, -, -, -)`
- `aPrint` (an ad layer, or −1)
- `aAnim` for one-shot poses

Position and heading are in `instanceMatrix`. Everything shares one `uTime`, so a crowd of any size is one draw (two with a hull).

```glsl
attribute float aPart;            // per vertex
attribute vec4 aGait;             // per instance: phase0, cadence (Hz), stride (rad), pose id
uniform float uTime;
uniform vec3 uHip, uShoulder;     // pivots for the +x side; mirrored by sign(position.x)
uniform float uBob, uSway;

vec3 swingX(vec3 p, vec3 pivot, float a) { p -= pivot; float c = cos(a), s = sin(a); p.yz = mat2(c, s, -s, c) * p.yz; return p + pivot; }

vec3 walk(vec3 p) {
  float ph = 6.2831853 * (aGait.x + uTime * aGait.y);
  float side = sign(position.x);                     // +1 one side, -1 the other
  float s = sin(ph);
  if (aPart == 3.0) p = swingX(p, uHip * vec3(side, 1, 1), side * s * aGait.z);               // legs
  if (aPart == 2.0) p = swingX(p, uShoulder * vec3(side, 1, 1), -side * s * aGait.z * 0.7);   // arms oppose legs
  // Highest when the legs pass each other, lowest at contact: twice per stride.
  p.y += uBob * 0.5 * (1.0 + cos(2.0 * ph));
  p.x += uSway * s;                                  // weight shifts over the stance foot
  if (aPart == 1.0 || aPart == 4.0) p.y += uBob * 0.25 * cos(2.0 * ph - 0.6);   // the head lags a touch
  return p;
}
```

**Poses** are branches on `aGait.w` (or a one-shot `aAnim` that overrides the walk while it plays). Divergence is cheap when most of a crowd shares a pose.
- **Dog walking.** The leash arm is held forward and down (−0.5 rad from vertical, no swing), and the other arm swings at half amplitude. The cadence matches the dog's: the owner instance stores its dog's offset (`vec3`). A third instanced mesh, the leash (a thin ribbon), reads both positions from the same attribute and sags in a parabola (`sag ∝ slack²`), so owner, dog, and leash stay one record. The dog is a creature from section 2 with a trot: diagonal leg pairs in phase, at twice the bob frequency.
- **Frisbee throw** (one-shot, 0.6 s). Wind up: torso yaw −40° and the throwing arm across the chest (0.25 s). Release: the torso unwinds to +30° and the arm extends out flat (0.12 s). Follow-through: the arm keeps going, then drops (0.23 s). The disc is its own instanced layer flying a parametric curve (a lift arc plus a slight curve) and spinning in its own shader, spawned by `emit` in Baker's ring mode.
- **Frisbee catch** (one-shot, 0.5 s). A crouch (`sy` 0.9), a jump with both arms up (+160°) and a stretch (`sy` 1.1), a land squash, arms down. Time the disc's ring-mode span so its end meets the hands at the apex.

### 6.3 Variety and printed shirts

- **Color:** `aLook` indexes palette rows for skin, shirt, pants, and hair, about 12 skins × 16 shirts × 8 pants × 10 hairs, all in OKLCH with low chroma except accent shirts. Shirts must never look like team colors or the reserved gold.
- **Shape:** the hair style index scales unchosen hair meshes to zero (Churn's "hidden by scaling" trick, as in `fall`). Height and girth vary per instance in `instanceMatrix` (±8% height, ±10% width), never by more, or figures stop reading as one family.
- **Printed ads on shirts:** a `sampler2DArray` (three's `DataArrayTexture`, or a compressed array texture), one layer per ad, selected by `aPrint`. An array beats an atlas here: mip levels cannot bleed between neighboring tiles, and the layer index needs no UV math. The print's UV comes from the torso's front in figure space, with no mesh UVs at all: `uv = (vBody.xy - rectMin) / rectSize`, used only where the torso normal faces forward and inside the rect. The print is multiplied into the shirt color before lighting, so it shades and outlines with the body.
- **Ad content** must be original or licensed, under the same rule as every asset (a `SOURCE.md` for any third-party image).

### 6.4 Budget

| Count | `mid` tris (×2 vertex work with hull) | `low` | Draws |
|---|---|---|---|
| 100 figures | 65k | 25k | 1 (+1 hull) |
| 500 figures | 325k | 125k | 1 (+1 hull) |

For phones, use the `low` tier, and fade or drop the hull below about 24 px figure height, where a 1 px line overwhelms the figure. Draw calls stay flat whatever the count. As in Churn, vertex work is the real cost, and the figures should share the board's render-on-demand rule: the crowd's walk keeps the stage awake only while it is on screen and ambient motion is on.

---

## 7. Toon shading and outlines at scale

### 7.1 Shading

Loaf's fragment shader is already the right toon model: one blurred terminator, a warm shade tint, a rim, fake contact AO, and an optional hard specular. For creatures and crowds, it should become **one shared GLSL chunk** (`toon(base, N, L, V, params)`) used by both `ShaderMaterial`s and `onBeforeCompile` patches. The key light direction is a shared uniform matching the scene's key light, not a per-page constant. Roystan's widely used toon tutorial reaches the same structure (Blinn-Phong with step filters, a rim only on the lit side), which is a good sign the house recipe is standard, not idiosyncratic.

### 7.2 Outlines: the options

| Method | How | Cost | Catches | Misses | On an ortho isometric camera |
|---|---|---|---|---|---|
| **Inverted hull** (Loaf; three's `OutlineEffect` is this, WebGL only) | Draw back faces again, pushed out along smoothed normals, in ink | One extra draw per mesh family (instanced: one per family, whatever the count) and twice the vertex work | Silhouettes against anything behind | Creases with no depth gap, and contact lines where two objects touch. Hard edges split the hull unless a smoothed normal is used | Excellent. With orthographic projection, a clip-space offset gives an exactly constant pixel width at any zoom (below) |
| **Screen-space depth + normal edges** (a post pass) | Render normals (and depth); a full-screen pass finds discontinuities | Fixed per pixel, independent of scene complexity; needs a normal render target (MRT or a second pass) and AA | Every silhouette and crease, intersections, contact lines | Fine detail gets noisy, and line width is constant only in pixels. Thresholds need tuning | Good: ortho depth is linear, so one depth threshold works across the whole screen |
| **Screen-space surface IDs** (Omar Shehata, 2022) | Each surface gets an ID attribute, rendered to a buffer; edges where IDs change | As above | Exactly the lines you choose to author (part boundaries) | Nothing unauthored | Very good for a stylized scene; the author controls every line |
| **Jump flood** (Ben Golus) | Flood-fill distance from silhouettes in log₂ passes | Several full-screen passes | Very wide, perfectly even outlines | Interior lines | For selection glows and thick hero outlines, not every object |
| **No outline, rim only** | The rim term separates the form | Free | — | All lines | Fine at tiny sizes (distant crowds), where any line is too heavy |

**Constant-pixel hull for an orthographic camera** (instanced):

```glsl
uniform float uWidthPx;     // e.g. 1.5 at crowd scale, 2.5 for a hero
uniform vec2 uViewport;     // drawing-buffer size in pixels
attribute vec3 aOutlineNormal;
void main() {
  vec3 p = creatureDeform(position);                                     // the same deformation as the body pass
  mat4 mv = modelViewMatrix * instanceMatrix;
  vec4 clip = projectionMatrix * mv * vec4(p, 1.0);
  vec3 n = normalize(mat3(mv) * aOutlineNormal);                         // uniform scale assumed
  vec2 dir = (projectionMatrix * vec4(n, 0.0)).xy;
  float len2 = dot(dir, dir);
  if (len2 > 1e-8) clip.xy += dir * inversesqrt(len2) * uWidthPx * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}
```

The hull pass must run **the same deformation function** as the body pass. That is one more reason to keep motion in one GLSL function both materials include. Otherwise the outline lags the squash.

### 7.3 Recommendation

- **Characters and creatures: inverted hull**, constant pixel width, ink as a dark of the creature's own hue, from a smoothed outline normal. Instanced as a second `InstancedMesh` that shares the body's geometry and `instanceMatrix` attribute: two draws per species whatever the count. The fused body (section 2) is what keeps this clean. Separate parts that interpenetrate get a crease line where the hull of one pokes out of the other. That is wanted at an ear base (it reads as an inked overlap) and unwanted at a neck, which is why head and body are one surface.
- **Whole-scene toon look (later):** a surface-ID or depth+normal post pass, if and when the engine grows a post-processing stage. Baker has none today (Churn's bloom is "planned, not built"), so that is an ARCHITECTURE decision, not a creature-kit detail. It would replace hulls everywhere at a fixed per-pixel cost and add contact lines between creatures and the board.
- **Distant crowds:** hull off below about 24 px figure height; the rim term carries the form.
- **Hard surfaces** (Churn's pieces, props) keep their current lit look. Mixing outlined creatures with unoutlined pieces is a style call for the user, to test in a dev page before deciding.

---

## 8. Workflow for agents

### 8.1 The dev page contract

Every code-built creature gets a dev page (`dev/rabbit.html` beside `dev/loaf.html`) with Loaf's URL contract plus creature controls:

| Param | Meaning |
|---|---|
| `?t=<s>` | Freeze at a moment of the loop (stills) |
| `?capture` | Transparent background; `window.frame(t)` renders one frame and returns a PNG data URL (Loaf's hook) |
| `?yaw=` `?pitch=` `?fit=` `?cy=` | Framing; `?view=iso` for the game camera exactly |
| `?bare` | The creature alone |
| `?coat=black\|blue\|chocolate\|tortoise\|gray` | The coat |
| `?motion=hop\|groom\|flick\|idle` and `?pose=hop:0.46` | Play a motion, or freeze one at a fraction `k` |
| `?turntable` | A slow spin (one turn per loop), for silhouette checks |
| `?quality=low\|mid\|high` | The tier, with a triangle and draw-call readout |
| `?grid=8` | Many instances with seeded variety, as a crowd |
| `?compare=loaf` | Loaf rendered beside it, same lighting, same scale, same camera |
| `?mask` | The marking mask shown as flat black and white (debugging the pattern) |
| `?flat` | Silhouette only: the body in solid ink (does the shape read?) |
| `?variant=<name>` | Kept alternatives (as Loaf keeps `?face=`), so comparisons can be re-rendered |

### 8.2 The loop

1. **Change one thing.** Shape constants live in a table at the top of the file, like Loaf's `BASE_W`, `CROWN_Y`. Change one row, then look.
2. **Render deterministic stills**, not live screenshots. Use `tools/shot.ts` with `frames:` (it awaits the page's `frame(t)`, so captures are exact and alpha-preserving):
   `node tools/shot.ts dev/rabbit.html --size 512x512 --do wait:1500 --do frames:shots/rabbit-hop,0,0.5,16`
   gives a 16-frame contact sheet of one hop. Read the PNGs afterward. Use `PORT=` to avoid a dev server the user is running, and Windows paths (not `/c/...`) for outputs.
3. **Look at the key poses**, not just the rest pose: `?pose=hop:0.18` (crouch), `0.26` (launch), `0.46` (apex), `0.72` (squash). Most creature failures hide in the extremes: a stretched ear clipping the head, a squash that loses volume, markings sliding.
4. **Silhouette test:** `?flat&turntable` at 64 px. If the species is not obvious from the black shape at every yaw, fix the shape before the shading.
5. **Side-by-side with Loaf:** `?compare=loaf`. Same terminator softness, same rim strength, same ink weight. If the creature looks flatter or noisier than Loaf, it is not done.
6. **Game camera:** `?view=iso&grid=8` at the zoom the game uses. Cute at 512 px and mush at 48 px is a fail.
7. **Record what was decided** in the creature's doc section (rejected variants included, as Loaf's comment records its face choice), so the next agent does not retry them.

### 8.3 "Does it look as good as Loaf?" checklist

Shape:
- [ ] Reads as its species from the flat silhouette at 64 px, at any yaw
- [ ] Head to body about 1:1; eyes at 40–45% of head height, wide set
- [ ] Every main mass is rounded (superellipse 2–2.6); no accidental cones, flats, or pinches
- [ ] One signature feature (ears, bill, snout) dominates the silhouette

Surface:
- [ ] No faceting in the terminator band at `mid` (gradient normals working)
- [ ] One soft terminator; the shadow side is a warm tint, not gray
- [ ] Rim visible on the lit side; specular only on eyes, nose, and gloss
- [ ] Marking edges crisp at 1× and 2× (`fwidth`), lightly organic (noise), and riding the body in motion
- [ ] Coat and white values sit in the palette (ivory whites; no gold; no team-like chroma)

Line:
- [ ] Outline continuous: no gaps at part joins or hard edges, no hull poking through thin parts
- [ ] Constant pixel width across zoom; the ink is a dark of the creature's hue
- [ ] No crease line at the neck (one fused surface); intended overlap lines at ear bases only

Face:
- [ ] Sits on the surface: no swimming or sliding when the head turns or squashes
- [ ] Blinks (every 2–5 s, seeded) and the glint stays put
- [ ] Does not resemble a protected character (section 3.2: no Miffy convergence)

Motion:
- [ ] Squash keeps volume (`sx · sy · sz ≈ 1`); squash held 3–4 frames on landing
- [ ] Anticipation before every big move; ears follow through and settle
- [ ] The loop is seamless: `frame(0)` equals `frame(LOOP)`, pixel for pixel
- [ ] Never frozen for long at idle (breathing, blinks, twitches), yet the stage sleeps when ambient motion is off; reduced motion respected

Budget:
- [ ] Triangles within the tier (rabbit `mid` ≤ 2,800; `low` ≤ 1,000), and one draw per species plus one hull
- [ ] Build time per species under 20 ms; deterministic (same spec, same hash)
- [ ] Gates green: outward winding, no folds, projection error under 1%

---

## 9. Recommended pipeline

```
SPEC (data, TS)        primitives (ellipsoids, capsules, sculpt bumps) + appendages (lofts, ellipsoids)
     |                 + pivots + eye placements + coat regions; all in body space, sitting height 1
BODY SDF (pure)        smooth-min union; bumps inside the field; region weights from blend factors
     |
MESH (build once)      cube-sphere shrink-wrap: project p -= d·∇d, tangential relax, ×20; n by quality tier
     |                 (surface nets fallback); normals = ∇d; gates: winding, folds, error, budget
PARTS                  appendage lofts/ellipsoids, tagged aPart; merged into one BufferGeometry
     |                 attributes: aPart, aRegion, aOutlineNormal
MATERIAL               one ShaderMaterial: deform(p) [motion keys texture + rigid pivots + spine bend]
     |                 + toon chunk (Loaf) + procedural coat mask + shader-painted face
OUTLINE                second InstancedMesh, same geometry and instanceMatrix, hull shader with the same deform(p),
     |                 constant pixel width
LAYER                  one instanced family per species and tier; per instance: aAnim, coat, seed, blink;
                       position in instanceMatrix, written on game events only
```

1. Prove it with the rabbit in a dev page (`dev/rabbit.html`), against the checklist, with Loaf beside it.
2. Measure: triangles, build time, and frame cost with `?grid=64`.
3. Then the dog (four legs, trot) to stress the shrink-wrap on a longer body, and the pigeon (head bob) to stress the region-weighted bend.
4. Only after two creatures share it, extract the SDF mesher and the toon and hull chunks (section below).

**Why this pipeline over the others:**
- Lofts and lathes cannot make a rounded animal in one surface.
- Runtime marching cubes and metaballs re-polygonize and crawl.
- Subdivision cages are hard to author in code.
- Raymarching cannot be instanced into a rasterized board.

SDF authoring keeps specs short and editable as data. Build-time meshing gives a fixed, budgeted, outline-friendly surface. Gradient normals give Loaf-grade shading at a fifth of the triangles.

### Where this lives in the engine

Per ARCHITECTURE's "extract, don't design" rule:
- The creature kit starts as a dev page (and, if a game wants a rabbit, in that game). It enters the engine only when a game uses it and a second user exists.
- When it does, the SDF evaluation and meshing are pure math (no DOM, no time, no randomness) and could live in `math`. Their output type is a Three `BufferGeometry`, though, which puts the adapter in `render`.
- The toon chunk, the hull material, and the motion-key baking belong in `render`.
- Two gaps to raise then, not now:
  - `InstancedLayer` has no notion of a second pass sharing a family's instance attributes (the hull).
  - The engine has no post-processing stage (the screen-space outline option).
- Both are ARCHITECTURE decisions for the user.

---

## 10. Reference library

**Forms and SDF**
- [Quilez: smooth minimum](https://iquilezles.org/articles/smin): the polynomial smin (k is the blend band) used for fusing body parts. Algorithm code, MIT per his site.
- [Quilez: 3D distance functions](https://iquilezles.org/articles/distfunctions): every primitive and operator, marked exact or bound.
- [Quilez: ellipsoid distance](https://iquilezles.org/articles/ellipsoids): why there is no exact ellipsoid SDF and which bound to use.
- [Quilez: live coding sessions](https://www.iquilezles.org/live): *Happy Jumping* (6 h making-of) and others. Watch for technique; the artworks are copyrighted.
- [Happy Jumping on Shadertoy](https://www.shadertoy.com/view/Xds3zN): a cute SDF creature squashing on a bouncy floor. Reference only; do not port.
- [Happy Jumping making-of video](https://www.youtube.com/watch?v=Cfe5UQ-1L9Q): composition, shape, and color decisions explained step by step.
- [three.js MarchingCubes docs](https://threejs.org/docs/pages/MarchingCubes.html) and [example](https://threejs.org/examples/webgl_marchingcubes.html): the runtime metaball addon and its limits (`maxPolyCount` 10,000).
- [three.js forum: MarchingCubes volume size](https://discourse.threejs.org/t/change-the-size-of-marchingcubes-meta-balls-volume/59706): the unit-cube field and the "about ten balls" ceiling.
- [isosurface (Mikola Lysenko)](https://github.com/mikolalysenko/isosurface): `surfaceNets(dims, potential, bounds)` in JS; MIT. A reference implementation of surface nets.
- [0fps: Smooth voxel terrain, part 2](https://0fps.net/2012/07/12/smooth-voxel-terrain-part-2/): the clearest explanation of surface nets versus marching cubes.
- [three-subdivide](https://github.com/stevinz/three-subdivide): Loop subdivision for BufferGeometry; MIT, lightly maintained.
- [three.js forum: Geometry removed in r125](https://discourse.threejs.org/t/three-geometry-will-be-removed-from-core-with-r125/22401): why `SubdivisionModifier` is gone.

**Cute design**
- [Glocker et al., Baby schema in infant faces](https://repository.upenn.edu/cog_neuro_pubs/11): the experimental basis for the cute proportions.
- [Sakurai on Villager and Isabelle proportions](https://nintendowire.com/news/2018/09/26/sakurai-discusses-isabelles-inclusion-in-smash-ultimate-character-reveals-and-more-in-latest-famitsu-column/): short versus tall Animal Crossing builds, and why the short one stayed.
- [Animal Crossing villagers at CEDEC 2020](https://mynintendonews.com/2020/09/06/nintendo-discussed-how-they-created-animal-crossing-new-horizons-villagers/): silhouette, texture, detail, personality, actions, in that order.
- [Animal Crossing World on the CEDEC concept art](https://animalcrossingworld.com/2020/09/animal-crossing-new-horizons-beta-screenshots-concept-art-show-off-early-development-designs/): the talk's speakers and early art.
- [Ask the Developer: Pikmin 4, part 1](https://www.nintendo.com/us/whatsnew/ask-the-developer-vol-10-pikmin-4-part-1/): why a tiny character needs one standout feature (the leaf).
- [Iwata Asks: Wii Channels (Mii)](https://iwataasks.nintendo.com/interviews/wii/wii_channels/0/3) and [Wii Fit](https://iwataasks.nintendo.com/interviews/wii/wii_fit/3/2): the Mii's few-parts philosophy and its stylized limits.
- [Toon Boom: character proportions](https://learn.toonboom.com/modules/characterdesign/topic/character-proportions): heads-tall conventions for cartoony builds.
- [Miffy (Wikipedia)](https://en.wikipedia.org/wiki/Miffy): the Mercis v. Sanrio (Cathy) case. Read before designing any rabbit face.
- [Mercis v. Punt.nl](https://globalfreedomofexpression.columbia.edu/cases/the-case-of-mercis-c-s-v-punt-nl/): how actively the Miffy rights are enforced.

**Dutch rabbit** (images: reference only, licenses as listed)
- [Dutch rabbit (Wikipedia)](https://en.wikipedia.org/wiki/Dutch_rabbit): markings, colors, weights, ear and body type (ARBA and BRC).
- [ARBA breed page](https://arba.net/?p=12420): ARBA's own weight limit and variety list.
- [American Grand Champion Dutch Rabbit](https://commons.wikimedia.org/wiki/File:American_Grand_Champion_Dutch_Rabbit.jpg): the correct marking pattern. GFDL 1.2+ or CC BY-SA 1.0–3.0.
- [Dutch rabbit.jpg](https://commons.wikimedia.org/wiki/File:Dutch_rabbit.jpg): a pet; captioned as a dwarf. Public domain.
- [Holländerkaninchen in Freilaufgehege](https://commons.wikimedia.org/wiki/File:Holl%C3%A4nderkaninchen_in_Freilaufgehege.JPG): a natural posture. Public domain.
- [Dutch rabbit grey white](https://commons.wikimedia.org/wiki/File:Dutch_rabbit_grey_white.jpg): a grey variety. CC BY-SA 4.0.
- [Rabbit - Hollander 01](https://commons.wikimedia.org/wiki/File:Rabbit_-_Hollander_01.jpg): outdoors. CC BY-SA 4.0.

**Locomotion and behavior**
- [Bertram and Gutmann 2009, J. R. Soc. Interface](https://pmc.ncbi.nlm.nih.gov/articles/PMC2696142/): the flexed-back half-bound of rabbits and hares versus the stiff-backed variant.
- [Rabbit hindlimb kinematics (PeerJ 2022)](https://peerj.com/articles/13611): rabbits move digitigrade; quantitative data are scarce.
- [A closer look at rabbit tracks](https://toknowtheland.com/blog/acloserlookatrabbittracks): hind prints land ahead of the fore prints.
- [Nature guide: leaps and bounds](https://theworldlink.com/sports/outdoors/nature-guide-journal-leaps-and-bounds-learn-animal-locomotion/article_3bd53aa2-7871-11e0-8ad8-001cc4c002e0.html): the forefeet-then-hindfeet bounding sequence in plain words.
- [Petplan: rabbit behaviour explained](https://www.petplan.co.uk/pet-information/rabbit/advice/rabbit-behaviour-explained/): nose twitching (vet-authored), for idle rates.
- [Time budget of caged rabbits (Acta Agriculturae Slovenica 2011)](https://doaj.org/article/16ee20163c6d4a69bdde46baab75a975): resting about 59%, body care about 20%.
- [The 12 principles of animation (UIC course notes)](https://www.evl.uic.edu/datsoupi/251_15/docs/12AnimationPrinciples.pdf): squash with volume kept, anticipation, follow-through.
- [Toronto CSC418 animation notes](https://www.dgp.toronto.edu/~patrick/csc418/notes/tutorial11.pdf): keyframing and the principles, an academic summary.

**Crowds**
- [GPU Gems 3, ch. 2: Animated crowd rendering](https://developer.nvidia.com/gpugems/GPUGems3/gpugems3_ch02.html): the classic instanced-crowd design (animation in textures, per-instance frame offsets).
- [three.js forum: one draw call, massive crowd](https://discourse.threejs.org/t/one-draw-call-massive-crowd-performance-engineering-in-three-js/89928): a single-`InstancedMesh` crowd in three, with vertex-shader LOD.
- [luma.gl animated crowd docs](https://luma.gl/docs/api-reference/gltf/gltf-crowd-usage): how rigid versus skinned parts batch, a useful contrast.

**Toon and outlines**
- [three.js OutlineEffect](https://threejs.org/docs/pages/OutlineEffect.html): the built-in inverted hull (WebGL only; per-material `userData.outlineParameters`).
- [three.js OutlinePass](https://threejs.org/docs/pages/OutlinePass.html): the built-in screen-space selection outline.
- [Omar Shehata: better outlines with surface IDs](https://omar-shehata.medium.com/better-outline-rendering-using-surface-ids-with-webgl-e13cdab1fd94): authored lines as a post pass, with three.js code.
- [three.js forum: full outlines as a post process](https://discourse.threejs.org/t/how-to-render-full-outlines-as-a-post-process-tutorial/22674): the depth+normal predecessor.
- [Ben Golus: the quest for very wide outlines](https://bgolus.medium.com/the-quest-for-very-wide-outlines-ba82ed442cd9): from inverted hull to jump flood; the best survey of outline costs.
- [Kodeco: UE4 toon outlines](https://www.kodeco.com/92-unreal-engine-4-toon-outlines-tutorial): the trade-offs of hull versus post (fixed per-pixel cost, constant width).
- [Unity discussion: hull misses concave edges](https://discussions.unity.com/t/toon-outline-for-selected-edges-in-vr/858814): why hulls need a depth gap.
- [Guilty Gear Xrd art talk, GDC 2015](https://www.gdcvault.com/play/1022031/) and [Arc System Works' page](https://www.arcsystemworks.com/guilty-gear-xrd-art-talk-at-game-developers-conference-2015/): the reference for authored cel shading on 3D characters (an English handout is linked there).
- [Roystan: toon shader](https://roystan.net/articles/toon-shader/): a step-filtered Blinn-Phong with a lit-side rim, the same structure as Loaf's.

---

## 11. Sources

Read for this snapshot, in the order used. Local files were read without changes.

- Local:
  - `Baker-Engine/dev/loaf.ts`
  - `Baker-Engine/docs/ARCHITECTURE.md`
  - `Baker-Engine/src/render/instanced-layer.ts`
  - `Baker-Engine/tools/shot.ts`
  - `churn/docs/pieces.md`
  - `churn/docs/design-system.md`
  - `churn/src/client/pieces/` (`spec.ts`, `motion.ts`, `material.ts`, `build.ts`)
- https://en.wikipedia.org/wiki/Dutch_rabbit
- https://arba.net/?p=12420 (via search summary)
- https://commons.wikimedia.org/wiki/File:American_Grand_Champion_Dutch_Rabbit.jpg
- https://commons.wikimedia.org/wiki/File:Dutch_rabbit.jpg
- https://commons.wikimedia.org/wiki/File:Holl%C3%A4nderkaninchen_in_Freilaufgehege.JPG
- https://commons.wikimedia.org/wiki/File:Dutch_rabbit_grey_white.jpg
- https://commons.wikimedia.org/wiki/File:Rabbit_-_Hollander_01.jpg
- https://commons.wikimedia.org/w/index.php?search=Dutch+rabbit&title=Special:MediaSearch&type=image
- https://pmc.ncbi.nlm.nih.gov/articles/PMC2696142/
- https://peerj.com/articles/13611
- https://toknowtheland.com/blog/acloserlookatrabbittracks
- https://theworldlink.com/sports/outdoors/nature-guide-journal-leaps-and-bounds-learn-animal-locomotion/article_3bd53aa2-7871-11e0-8ad8-001cc4c002e0.html
- https://www.petplan.co.uk/pet-information/rabbit/advice/rabbit-behaviour-explained/
- https://doaj.org/article/16ee20163c6d4a69bdde46baab75a975
- https://www.evl.uic.edu/datsoupi/251_15/docs/12AnimationPrinciples.pdf
- https://www.dgp.toronto.edu/~patrick/csc418/notes/tutorial11.pdf
- https://iquilezles.org/articles/smin
- https://iquilezles.org/articles/distfunctions
- https://iquilezles.org/articles/ellipsoids
- https://www.iquilezles.org/live
- https://www.shadertoy.com/view/Xds3zN
- https://www.youtube.com/watch?v=Cfe5UQ-1L9Q
- https://threejs.org/docs/pages/MarchingCubes.html
- https://threejs.org/examples/webgl_marchingcubes.html
- https://discourse.threejs.org/t/change-the-size-of-marchingcubes-meta-balls-volume/59706
- https://github.com/mikolalysenko/isosurface
- https://0fps.net/2012/07/12/smooth-voxel-terrain-part-2/
- https://github.com/stevinz/three-subdivide
- https://discourse.threejs.org/t/three-geometry-will-be-removed-from-core-with-r125/22401
- https://repository.upenn.edu/cog_neuro_pubs/11
- https://nintendowire.com/news/2018/09/26/sakurai-discusses-isabelles-inclusion-in-smash-ultimate-character-reveals-and-more-in-latest-famitsu-column/
- https://mynintendonews.com/2020/09/06/nintendo-discussed-how-they-created-animal-crossing-new-horizons-villagers/
- https://animalcrossingworld.com/2020/09/animal-crossing-new-horizons-beta-screenshots-concept-art-show-off-early-development-designs/
- https://www.nintendo.com/us/whatsnew/ask-the-developer-vol-10-pikmin-4-part-1/
- https://iwataasks.nintendo.com/interviews/wii/wii_channels/0/3
- https://iwataasks.nintendo.com/interviews/wii/wii_fit/3/2
- https://learn.toonboom.com/modules/characterdesign/topic/character-proportions
- https://aiptcomics.com/2020/07/20/ooblets-first-impressions/
- https://en.wikipedia.org/wiki/Miffy
- https://globalfreedomofexpression.columbia.edu/cases/the-case-of-mercis-c-s-v-punt-nl/
- https://developer.nvidia.com/gpugems/GPUGems3/gpugems3_ch02.html
- https://discourse.threejs.org/t/one-draw-call-massive-crowd-performance-engineering-in-three-js/89928
- https://luma.gl/docs/api-reference/gltf/gltf-crowd-usage
- https://threejs.org/docs/pages/OutlineEffect.html
- https://threejs.org/docs/pages/OutlinePass.html
- https://omar-shehata.medium.com/better-outline-rendering-using-surface-ids-with-webgl-e13cdab1fd94
- https://discourse.threejs.org/t/how-to-render-full-outlines-as-a-post-process-tutorial/22674
- https://bgolus.medium.com/the-quest-for-very-wide-outlines-ba82ed442cd9
- https://www.kodeco.com/92-unreal-engine-4-toon-outlines-tutorial
- https://discussions.unity.com/t/toon-outline-for-selected-edges-in-vr/858814
- https://www.gdcvault.com/play/1022031/
- https://www.arcsystemworks.com/guilty-gear-xrd-art-talk-at-game-developers-conference-2015/
- https://roystan.net/articles/toon-shader/

**Not verified in this snapshot:**
- The Commons images were read as text pages, not viewed.
- The official ARBA Standard of Perfection text was not read; the ARBA and Wikipedia color lists disagree.
- No rabbit stride timings were found in the literature.
- The Guilty Gear handout and the full Ben Golus article were not read in full.
- No code in this document has been compiled or run. The sketches show structure and are to be proven in `dev/rabbit.html`.
