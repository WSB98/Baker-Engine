# art: characters and creatures built in code

**Three.js** (imports `nav`, `math`). Added 2026-10-19. Seen on `dev/rabbit.html` and `dev/park.html`. The research behind it is `docs/research/creature-craft.md`.

| File | What |
|---|---|
| `toon.ts` | `toonLook()` (one light, shadow color, rim, distance fog, time, shared by every material on a stage) and `toon(options)`: the house toon surface plus its inverted-hull ink outline, running one vertex program (rig pose, hooks, instancing) so the outline follows every animation. `smoothInk` pushes the outline along `aInk` (from `assemble`) so it stays closed round hard edges; leave it off where a hook turns `n` (the crowd's limbs) |
| `sdf.ts` | Bodies as signed distance functions: `field(prims)` fuses ellipsoids and capsules with Quilez's smooth minimum and sculpts with bumps; `gradient`; `shrinkWrap` meshes the zero set once at build time by projecting and relaxing a cube-sphere (exactly 12 n^2 triangles), with normals from the field |
| `rig.ts` | `assemble(pieces)` merges a character's pieces into one geometry with `color`, `aPart`, `aBlend`, `aSlot`, and `aInk` (each normal averaged with every normal at its spot: a box corner's points along its diagonal); a piece binds to one part or, per vertex, to two (`Binding`); `ellipsoid`; `Rig` (a `uPose` matrix per part, posed on the CPU); `hinge` |
| `rabbit.ts` | **Bun**, the studio's Dutch rabbit: an SDF body on three bones, rigid ears, legs, feet and tail, the breed's markings as a shader mask, a rubber-hose face painted in the shader, `apply(pose)`, `idlePose(t, seed)`, `groomPose(k)`, five coats, three quality tiers |
| `crowd.ts` | `crowdArt(species)`: Mii-simple people, dogs and ducks for instanced crowds, limbs swung in the vertex shader from `aPose`, colors picked from a palette by `aLook`, a shirt print from the ad atlas by `aAd` |

## Contracts

- **Hooks.** `toon({ vertex, fragment })` splices GLSL. In the vertex stage the body edits object-space `p` and `n` after the rig pose. In the fragment stage `body` edits `base` before lighting and can read `vObj` (object space before posing, so markings ride their part), `vPart`, `vWorld`, `vColor`; `after` edits `col` after lighting, for unlit paint (Bun's eyes and nose, like Loaf's flat decals).
- **Rig blending.** Each vertex follows `uPose[aPart]`, blended toward `uPose[aBlend.x]` by `aBlend.y`: two bones per vertex, enough to bend a fused body at the neck and the spine without a seam.
- **Part numbering.** `vPart` is interpolated across triangles, so bones that share a surface need neighbouring numbers. Bun's body bones are 0, 1, 2 and its rigid parts start at 3. (Numbering the head 1 and the chest 9 once drew a jagged seam round the neck, where triangles between them passed through the limbs' ranges.)
- **Draw calls.** A hero character is one geometry: 2 draws (surface and ink) however many parts it has. A crowd species is 2 draws however many members.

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

## Known gaps

- Ink width is in object units, so it thins with distance in look-around. Constant pixel width needs the projection in the vertex program (sketched in the research doc, 7.2).
- The eye is a planar projection on a curved head, so close up its ring is a little angular; a curvature-corrected frame would round it.
- Bun poses on the CPU (one rig). A crowd of rabbits needs the research doc's motion-key texture and per-instance animation.
- The low tier's silhouette shows facets; at game size (about 40 px) they don't read.
