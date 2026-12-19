import { bilinear, blur, distanceInside, smoothstep } from './field'
import { billow, fbm, gradient, hash, ridged } from './noise'

/**
 * Seeded heightfield terrain, fitted to a map of terrain classes. The game says which class covers
 * each point (`classAt`) and gives a recipe per class; this builds one continuous height grid where
 * every class keeps its own character and the classes blend into each other without seams. Then
 * stamps shape particular places, erosion settles the slopes, and the coast is held where the map
 * draws it.
 *
 * Pure and deterministic: no clock, no ambient randomness. The same spec gives the same heights.
 * Knows nothing of hexes, factions or any game: built for Ensonya RTS and moved into Baker
 * (2026-12-13) once its land had settled (docs/modules/terrain.md).
 */

export type NoiseKind = 'fbm' | 'ridged' | 'billow'

export interface NoiseLayer {
  readonly kind: NoiseKind
  /** Height of the layer's swing, world units. */
  readonly amplitude: number
  /** Size of the layer's largest features, world units. */
  readonly wavelength: number
  readonly octaves: number
  readonly gain?: number
  readonly lacunarity?: number
  /** Domain warp: how far, in world units, the sample point is pushed by a second noise. Bends ridges and shores. */
  readonly warp?: number
  /** Ridged only: the power each crest is raised to, a whole number. Default 2. */
  readonly sharpness?: number
}

export interface Recipe {
  /** Height of the class's ground before relief, world units. */
  readonly base: number
  readonly layers: readonly NoiseLayer[]
  /**
   * Height gained per world unit of distance into the class's own area, up to `max`: a range climbs
   * to a massif in its middle; a lone mountain hex stays low.
   */
  readonly rise?: { readonly perUnit: number; readonly max: number }
  /**
   * Cut the land's height into benches `step` high where this class lies (by its blend weight), as
   * layered rock weathers: each band rises in a cliff over `cliff` of it (0 to 1; smaller is sheerer)
   * and lies nearly flat over the rest, so a slope becomes ledges and a summit a flat-topped mesa.
   * The ledges' heights wander across the land by up to `wander` of a step, so they never ring a
   * peak at one level like contour lines.
   */
  readonly terrace?: { readonly step: number; readonly cliff: number; readonly wander: number }
  /**
   * The steepest slope this class's ground holds, rise over run, before thermal erosion
   * (`TerrainSpec.erosion`) slumps it; the erosion's own `talus` when absent. Hard rock stands in cliffs.
   */
  readonly talus?: number
  /** The share of the rain (`TerrainSpec.rain`) that falls on this class, 0 to 1; all of it when absent. Deserts are dry. */
  readonly rain?: number
}

/** How much of a terrace band's height its bench climbs; its cliff climbs the rest. */
const BENCH_RISE = 0.12
/** How far apart the terrace ledges' rises and dips lie across the land, world units. */
const TERRACE_WANDER = 7

/**
 * A per-class number blended per sample by the classes' weights, `fallback` for a class without
 * one; null when no class has one, so a land without any costs nothing.
 */
function blendOf(recipes: readonly Recipe[], weights: readonly Float32Array[], count: number, of: (r: Recipe) => number | undefined, fallback: number): Float32Array | null {
  if (recipes.every((r) => of(r) === undefined)) return null
  const out = new Float32Array(count)
  recipes.forEach((r, c) => {
    const w = weights[c]!
    const own = of(r) ?? fallback
    for (let k = 0; k < count; k++) out[k] = out[k]! + w[k]! * own
  })
  return out
}

/** A height cut into benches and cliffs (`Recipe.terrace`). */
export function terraced(h: number, step: number, cliff: number): number {
  const f = h / step
  const n = Math.floor(f)
  const t = f - n
  const bench = 1 - cliff
  const g = t < bench ? (BENCH_RISE * t) / bench : BENCH_RISE + ((1 - BENCH_RISE) * (t - bench)) / cliff
  return (n + g) * step
}

/** How a flatten stamp picks its height. */
export type FlattenTo =
  | { readonly mode: 'absolute'; readonly height: number }
  /** The mean height inside the stamp's radius. */
  | { readonly mode: 'mean' }
  /** Partway up a slope: `fraction` of the way from the lowest to the highest point within `reach`. */
  | { readonly mode: 'shelf'; readonly fraction: number; readonly reach: number }

/** Brushes applied after the noise, like an editor's landscape tools. Positions and sizes in world units. */
export type Stamp =
  | { readonly kind: 'flatten'; readonly x: number; readonly z: number; readonly radius: number; readonly falloff: number; readonly to: FlattenTo }
  /**
   * A crater: a flat floor `depth` below the local mean (0 keeps it at the mean), walled by a rim
   * `rim` above the floor that falls away outside over `wall`.
   */
  | { readonly kind: 'crater'; readonly x: number; readonly z: number; readonly radius: number; readonly wall: number; readonly rim: number; readonly depth: number }
  /** A plateau: the area lifted `raise` above its mean, keeping a little of its relief, with cliffs `edge` wide. */
  | { readonly kind: 'plateau'; readonly x: number; readonly z: number; readonly radius: number; readonly edge: number; readonly raise: number }
  /**
   * A channel cut along a path of points, its bed `depth` below sea level, `width` across the bed,
   * its banks rising to the land over `bank`; `closed` joins the last point to the first (a moat, a
   * ring river). The one stamp that makes water inland: the coast rule leaves its bed below the sea.
   */
  | { readonly kind: 'carve'; readonly path: readonly (readonly [number, number])[]; readonly closed?: boolean; readonly width: number; readonly bank: number; readonly depth: number }
  /**
   * A pit: a hole whose floor lies `depth` below the land's mean round it, its outline bent by
   * `rough` (0 a circle, 0.3 ragged) and its walls falling over `wall`. Unlike a crater it heaps no
   * rim (a `rim` stamp adds one) and it may sink below the sea and stay dry: the sea fills it only
   * where it reaches it (the coast rule's flood). `hard` is the steepest slope its walls hold through
   * erosion (rise over run), so they stand as cliffs.
   */
  | { readonly kind: 'pit'; readonly x: number; readonly z: number; readonly radius: number; readonly wall: number; readonly depth: number; readonly rough?: number; readonly hard?: number }
  /**
   * A scar: a gouge along a path, `depth` below the land's own surface (not below the sea, as
   * `carve` is), `width` across its floor, its sides rising over `bank`. Like a pit it may sink below
   * the sea and stay dry. `rough` breaks its floor up, as a fissure's.
   */
  | { readonly kind: 'scar'; readonly path: readonly (readonly [number, number])[]; readonly closed?: boolean; readonly width: number; readonly bank: number; readonly depth: number; readonly rough?: number; readonly hard?: number }
  /** A rim: spoil heaped `height` along a path (`closed` rings a pit), `width` across its crest, falling away over `bank`. */
  | { readonly kind: 'rim'; readonly path: readonly (readonly [number, number])[]; readonly closed?: boolean; readonly width: number; readonly bank: number; readonly height: number; readonly rough?: number }
  /**
   * A ramp: a way cut into the land and built out from it along a path, level across and at an even
   * grade along, `width` across its floor, its sides easing into the land over `bank`. It runs from
   * the land's height at its first point to the land's at its last, as the stamps before it left them
   * (`ends` gives the two heights instead), by distance along the path: a road wound up a plateau's
   * side, or switchbacks, climbs evenly however the ground under it lies.
   */
  | { readonly kind: 'ramp'; readonly path: readonly (readonly [number, number])[]; readonly width: number; readonly bank: number; readonly ends?: readonly [number, number] }
  /**
   * A road's bed, cut and filled: the land along a path, level across `width` and easing into the land
   * over `bank`, at the land's own height along it (as the stamps before left it) wherever that is
   * gentle enough, and eased where it is steeper than `most` (rise over run) by moving earth from the
   * high side to the low, so a spur is cut and the neck beside it filled with what came out. Its two
   * ends stay at the land's height, so the road meets the land; where they lie further apart in
   * height than `most` allows, it runs at an even grade between them.
   */
  | { readonly kind: 'grade'; readonly path: readonly (readonly [number, number])[]; readonly width: number; readonly bank: number; readonly most: number }

export interface TerrainSpec {
  /** The area covered, world units, centered on the origin. */
  readonly width: number
  readonly depth: number
  /** Distance between samples, world units. */
  readonly spacing: number
  readonly seed: number
  /** One recipe per class, indexed by class. */
  readonly recipes: readonly Recipe[]
  /** The class covering a point, as an index into `recipes`. */
  classAt(x: number, z: number): number
  /** Bends class borders by a low noise so coasts and range edges don't follow the map's grid. */
  readonly edgeWarp?: { readonly amplitude: number; readonly wavelength: number }
  /** How far, world units, one class blends into the next. */
  readonly blend: number
  /** The sea: its level, which classes are water, and the heights the coast is held to. */
  readonly sea: {
    readonly level: number
    readonly classes: readonly number[]
    readonly beach: number
    readonly shallow: number
    /**
     * Classes that are neither held under the water nor lifted out of it (added 2026-12-18): a marsh, a
     * fen, a reed swamp. A sample of one keeps its own height within `deepest` under the water line and
     * `highest` over it, so its hollows are shallow pools and its swells hummocks breaking the surface.
     * Land beside it is lifted to the beach height only as far as it is not wetland itself, so a marsh
     * runs into its shore without a step. Where a `ramp` stamp's way runs over a wetland above its
     * band, the band's top rises to the way there, so the ramp stands at its own height and its banks
     * no higher (a causeway across a marsh; added the same day); a way under the band is held to the
     * band's floor as any sample. Left out, every class is water or land as above.
     */
    readonly wetlands?: readonly Wetland[]
  }
  readonly stamps?: readonly Stamp[]
  /** Thermal erosion: slopes steeper than `talus` (height per unit) slump by `rate` of the excess each pass. */
  readonly erosion?: { readonly passes: number; readonly talus: number; readonly rate: number }
  /**
   * Hydraulic erosion (`flow`), run on the raw relief before any stamp, so places, craters and carved
   * rivers keep their exact shapes. Rain falls as droplets that run downhill and carve the land.
   */
  readonly rain?: Rain
}

/** A wetland class (`TerrainSpec.sea.wetlands`) and the band round the water line it is kept in, world units. */
export interface Wetland {
  readonly class: number
  readonly deepest: number
  readonly highest: number
}

/**
 * Rain for hydraulic erosion, after the droplet model of Beyer (2015). Each droplet runs downhill
 * with a little momentum for at most `life` steps of a sample each. It carries up to `capacity` times
 * its speed, water and the slope in soil: below that it picks soil up from the ground round it (a
 * brush `radius` samples wide), at `erode` of the shortfall; above it, it lays `deposit` of the
 * excess down where it stands. It loses `evaporate` of its water and `friction` of its speed each
 * step; once it all but stops, it lays what it still carries and is gone.
 */
export interface Rain {
  /** Droplets per land sample. */
  readonly droplets: number
  readonly life: number
  readonly inertia: number
  readonly capacity: number
  readonly erode: number
  readonly deposit: number
  readonly evaporate: number
  /** Speed lost each step, so a droplet stops on the flat. */
  readonly friction: number
  readonly radius: number
  /** Most a single step may cut or lay, world units: keeps a droplet from digging a pit. */
  readonly most: number
  /**
   * Samples on a side of the squares the rain falls in apart, for a land that is edited and must
   * change only near the edit. Each square's droplets start from its own samples (seeded by the
   * sample, not by a count over the whole land) and run one after another on their own copy of the
   * land as it stood before the rain, so they still cut into each other's gullies; what each square's
   * rain cut and laid is then added to the land. A change to the land then changes the rain's work
   * only in the squares whose droplets reach it, and only as far as those droplets run: at most
   * `tile` plus twice a droplet's reach (`life` plus `radius`) samples from the change.
   * Left out, every droplet falls in one seeded order over the whole land, each on what the ones
   * before it left, and a change anywhere changes the rain everywhere after it.
   */
  readonly tile?: number
}

export interface Terrain {
  readonly nx: number
  readonly nz: number
  readonly spacing: number
  /** World position of sample (0, 0). */
  readonly x0: number
  readonly z0: number
  readonly heights: Float32Array
  /** Each class's blend weight per sample, 0 to 1, summing to 1: colouring and scatter read these. */
  readonly weights: readonly Float32Array[]
  readonly seaLevel: number
  /**
   * Samples below the sea level that stay dry, 1 each: the floors of pits and scars the sea does not
   * reach. Null when there are none. Whatever draws water must leave these dry.
   */
  readonly hollows?: Uint8Array | null
  /**
   * How erosion aged the land, world units per sample: what rain and slumping `cut` away (gullies,
   * scoured faces) and what they `laid` down (fans, talus at a slope's foot, silted hollows). Shading
   * reads these to show old ground. Null when the spec has neither rain nor erosion.
   */
  readonly wear?: { readonly cut: Float32Array; readonly laid: Float32Array } | null
}

/** Independent noise streams per class, layer and purpose. */
const salt = (seed: number, cls: number, layer: number, purpose: number): number => (seed | 0) + cls * 7919 + layer * 104729 + purpose * 1299709

function relief(recipe: Recipe, cls: number, seed: number, x: number, z: number): number {
  let h = 0
  recipe.layers.forEach((layer, k) => {
    let px = x / layer.wavelength
    let pz = z / layer.wavelength
    if (layer.warp) {
      const w = layer.warp / layer.wavelength
      const wx = gradient(px * 0.5, pz * 0.5, salt(seed, cls, k, 2))
      const wz = gradient(px * 0.5 + 17.3, pz * 0.5 - 9.1, salt(seed, cls, k, 3))
      px += wx * w
      pz += wz * w
    }
    const o = { octaves: layer.octaves, gain: layer.gain, lacunarity: layer.lacunarity }
    const s = salt(seed, cls, k, 1)
    switch (layer.kind) {
      case 'fbm':
        h += fbm(px, pz, s, o) * layer.amplitude
        break
      case 'ridged':
        h += ridged(px, pz, s, o, layer.sharpness ?? 2) * layer.amplitude
        break
      case 'billow':
        h += billow(px, pz, s, o) * layer.amplitude
        break
      default: {
        const unreachable: never = layer.kind
        return unreachable
      }
    }
  })
  return h
}

/** Mean, lowest and highest height inside a disc, from the samples in it. */
function survey(t: { heights: Float32Array; nx: number; nz: number; spacing: number; x0: number; z0: number }, x: number, z: number, radius: number) {
  const { nx, nz, spacing, x0, z0, heights } = t
  const r = Math.ceil(radius / spacing)
  const ci = Math.round((x - x0) / spacing)
  const cj = Math.round((z - z0) / spacing)
  let sum = 0
  let n = 0
  let lo = Infinity
  let hi = -Infinity
  for (let j = Math.max(0, cj - r); j <= Math.min(nz - 1, cj + r); j++) {
    for (let i = Math.max(0, ci - r); i <= Math.min(nx - 1, ci + r); i++) {
      const dx = (i - ci) * spacing
      const dz = (j - cj) * spacing
      if (dx * dx + dz * dz > radius * radius) continue
      const h = heights[j * nx + i]!
      sum += h
      n++
      if (h < lo) lo = h
      if (h > hi) hi = h
    }
  }
  return n ? { mean: sum / n, lo, hi } : { mean: 0, lo: 0, hi: 0 }
}

function flattenTarget(t: Parameters<typeof survey>[0], x: number, z: number, radius: number, to: FlattenTo): number {
  switch (to.mode) {
    case 'absolute':
      return to.height
    case 'mean':
      return survey(t, x, z, radius).mean
    case 'shelf': {
      const { lo, hi } = survey(t, x, z, to.reach)
      return lo + (hi - lo) * to.fraction
    }
    default: {
      const unreachable: never = to
      return unreachable
    }
  }
}

/**
 * `land` is each sample's share of land, 0 to 1 (one minus its water weight): a stamp's effect is
 * scaled by it, so a crater rim or a pad near the shore fades out toward the water instead of
 * standing a wall in the sea that the coast rule would then cut off sheer.
 */
/** Distance from a point to a path of segments. */
function toPath(x: number, z: number, path: readonly (readonly [number, number])[], closed: boolean): number {
  let best = Infinity
  const n = closed ? path.length : path.length - 1
  for (let k = 0; k < n; k++) {
    const [ax, az] = path[k]!
    const [bx, bz] = path[(k + 1) % path.length]!
    const dx = bx - ax
    const dz = bz - az
    const l = dx * dx + dz * dz
    const u = l > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l)) : 0
    // sqrt, not hypot: hypot may round differently across engines, and terrain must match everywhere.
    const ex = x - ax - dx * u
    const ez = z - az - dz * u
    best = Math.min(best, Math.sqrt(ex * ex + ez * ez))
  }
  return best
}

/**
 * A channel: every sample near the path drops toward the bed, never rises. Not scaled by the land
 * share, so a channel runs out into the sea at full depth instead of leaving a bar at its mouth.
 * Samples it takes below the sea are marked `wet`, for the coast rule.
 *
 * The profile is bed, lip, bank: a flat bed at least one sample across, a lip rising to just under
 * the water line, then the bank up to the land. The water's width is the bed and the lip whatever
 * the land's height, so a stream through mountains stays one stream instead of a string of ponds.
 */
function carve(t: { heights: Float32Array; nx: number; nz: number; spacing: number; x0: number; z0: number }, s: Extract<Stamp, { kind: 'carve' }>, level: number, wet: Uint8Array): void {
  const { nx, nz, spacing, x0, z0, heights } = t
  const core = Math.max(s.width / 2, spacing * 0.75)
  const lip = spacing * 0.4
  const brim = level - 0.02
  const reach = core + lip + s.bank
  const xs = s.path.map((p) => p[0])
  const zs = s.path.map((p) => p[1])
  const i0 = Math.max(0, Math.floor((Math.min(...xs) - reach - x0) / spacing))
  const i1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) + reach - x0) / spacing))
  const j0 = Math.max(0, Math.floor((Math.min(...zs) - reach - z0) / spacing))
  const j1 = Math.min(nz - 1, Math.ceil((Math.max(...zs) + reach - z0) / spacing))
  const bed = level - s.depth
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const d = toPath(x0 + i * spacing, z0 + j * spacing, s.path, s.closed ?? false)
      if (d > reach) continue
      const at = j * nx + i
      const h = heights[at]!
      const shaped = d <= core + lip ? bed + (brim - bed) * smoothstep(core, core + lip, d) : brim + (h - brim) * smoothstep(core + lip, reach, d)
      if (shaped < h) heights[at] = shaped
      if (heights[at]! < level) wet[at] = 1
    }
  }
}

/**
 * What the digging stamps leave for the steps after them: which samples they dug (`deep`, which the
 * coast rule may leave below the sea) and the slope each sample's walls hold (`hold`, rise over run,
 * 0 where no stamp asks), which erosion respects.
 */
interface Digs {
  readonly deep: Uint8Array
  readonly hold: Float32Array
}

/** A stamp's own noise stream, from where it stands: two stamps never share one, and nothing else is needed to seed it. */
const stampSalt = (seed: number, x: number, z: number): number => (seed | 0) + Math.round(x * 997) * 31 + Math.round(z * 991) * 7919

function applyStamp(
  t: { heights: Float32Array; nx: number; nz: number; spacing: number; x0: number; z0: number },
  s: Extract<Stamp, { kind: 'flatten' | 'crater' | 'plateau' | 'pit' }>,
  land: Float32Array,
  seed: number,
  digs: Digs | null,
): void {
  const { nx, nz, spacing, x0, z0, heights } = t
  const rough = s.kind === 'pit' ? (s.rough ?? 0) : 0
  const reach = s.kind === 'flatten' ? s.radius + s.falloff : s.kind === 'crater' || s.kind === 'pit' ? s.radius * (1 + rough) + s.wall : s.radius + s.edge
  const own = stampSalt(seed, s.x, s.z)
  let target: number
  switch (s.kind) {
    case 'flatten':
      target = flattenTarget(t, s.x, s.z, s.radius, s.to)
      break
    case 'crater':
    case 'pit':
      target = survey(t, s.x, s.z, s.radius).mean - s.depth
      break
    case 'plateau':
      target = survey(t, s.x, s.z, s.radius).mean + s.raise
      break
    default: {
      const unreachable: never = s
      return unreachable
    }
  }
  const mean = s.kind === 'plateau' ? target - s.raise : 0
  const r = Math.ceil(reach / spacing)
  const ci = Math.round((s.x - x0) / spacing)
  const cj = Math.round((s.z - z0) / spacing)
  for (let j = Math.max(0, cj - r); j <= Math.min(nz - 1, cj + r); j++) {
    for (let i = Math.max(0, ci - r); i <= Math.min(nx - 1, ci + r); i++) {
      const dx = x0 + i * spacing - s.x
      const dz = z0 + j * spacing - s.z
      const d = Math.sqrt(dx * dx + dz * dz)
      if (d > reach) continue
      const at = j * nx + i
      const h = heights[at]!
      let shaped: number
      switch (s.kind) {
        case 'flatten': {
          const k = 1 - smoothstep(s.radius, s.radius + s.falloff, d)
          shaped = h + (target - h) * k
          break
        }
        case 'crater': {
          // The floor, then a wall rising to the rim crest a third of the way out, then falling away.
          const crest = s.radius + s.wall * 0.35
          if (d <= crest) {
            shaped = target + s.rim * smoothstep(s.radius, crest, d)
          } else {
            const fade = 1 - smoothstep(crest, s.radius + s.wall, d)
            shaped = Math.max(h, h + (target + s.rim - h) * fade)
          }
          break
        }
        case 'plateau': {
          const k = 1 - smoothstep(s.radius, s.radius + s.edge, d)
          // Keep a third of the old relief on top, so the plateau isn't a table.
          const lifted = target + (h - mean) * 0.35
          shaped = h + (lifted - h) * k
          break
        }
        case 'pit': {
          const px = x0 + i * spacing
          const pz = z0 + j * spacing
          // The edge wanders in and out with a noise over the land, so the outline is ragged, not round.
          const edge = s.radius * (1 + rough * gradient(px / (s.radius * 0.7), pz / (s.radius * 0.7), own))
          // The floor is broken a little too: a tenth of the depth, in lumps half the radius across.
          const floor = target + s.depth * 0.1 * rough * 3 * gradient(px / (s.radius * 0.5) + 7.3, pz / (s.radius * 0.5) - 3.1, own + 1)
          shaped = d <= edge ? floor : floor + (h - floor) * smoothstep(edge, edge + s.wall, d)
          shaped = Math.min(shaped, h)
          if (digs && shaped < h) {
            digs.deep[at] = 1
            if (s.hard !== undefined) digs.hold[at] = Math.max(digs.hold[at]!, s.hard)
          }
          break
        }
        default: {
          const unreachable: never = s
          return unreachable
        }
      }
      heights[at] = h + (shaped - h) * land[at]!
    }
  }
}

/**
 * A scar (a gouge below the land's own surface) or a rim (spoil heaped above it) along a path: the
 * full depth or height across `width`, easing to nothing over `bank` either side. Scaled by the land
 * share like the radial stamps, so neither reaches into the sea.
 */
function pathStamp(
  t: { heights: Float32Array; nx: number; nz: number; spacing: number; x0: number; z0: number },
  s: Extract<Stamp, { kind: 'scar' | 'rim' }>,
  land: Float32Array,
  seed: number,
  digs: Digs | null,
): void {
  const { nx, nz, spacing, x0, z0, heights } = t
  const core = Math.max(s.width / 2, spacing * 0.5)
  const reach = core + s.bank
  const rough = s.rough ?? 0
  const [fx, fz] = s.path[0]!
  const own = stampSalt(seed, fx, fz)
  const xs = s.path.map((p) => p[0])
  const zs = s.path.map((p) => p[1])
  const i0 = Math.max(0, Math.floor((Math.min(...xs) - reach - x0) / spacing))
  const i1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) + reach - x0) / spacing))
  const j0 = Math.max(0, Math.floor((Math.min(...zs) - reach - z0) / spacing))
  const j1 = Math.min(nz - 1, Math.ceil((Math.max(...zs) + reach - z0) / spacing))
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const px = x0 + i * spacing
      const pz = z0 + j * spacing
      const d = toPath(px, pz, s.path, s.closed ?? false)
      if (d > reach) continue
      const at = j * nx + i
      const h = heights[at]!
      // Full along the core, easing out over the bank; `rough` lets the amount wander by a noise along it.
      const k = (1 - smoothstep(core, reach, d)) * (1 + rough * gradient(px / (core * 4 + 0.5), pz / (core * 4 + 0.5), own))
      const by = s.kind === 'scar' ? -s.depth * k : s.height * k
      heights[at] = h + by * land[at]!
      if (s.kind === 'scar' && digs && by < 0) {
        digs.deep[at] = 1
        if (s.hard !== undefined) digs.hold[at] = Math.max(digs.hold[at]!, s.hard)
      }
    }
  }
}

/**
 * A ramp (`Stamp` ramp): every sample near the path drawn to the way's height at the nearest point
 * along it, fully over its floor and easing out over its banks, by the land share as the other
 * stamps are. Where two legs of a switchback pass near each other, the nearer leg holds the sample.
 */
function ramp(t: { heights: Float32Array; nx: number; nz: number; spacing: number; x0: number; z0: number }, s: Extract<Stamp, { kind: 'ramp' }>, land: Float32Array, built: Float32Array | null): void {
  const { nx, nz, spacing, x0, z0, heights } = t
  if (s.path.length < 2) return
  const core = Math.max(s.width / 2, spacing * 0.5)
  const reach = core + s.bank
  const at = distancesAlong(s.path)
  const length = at[at.length - 1]!
  const ground = (p: readonly [number, number]) => bilinear(heights, nx, nz, (p[0] - x0) / spacing, (p[1] - z0) / spacing)
  const [from, to] = s.ends ?? [ground(s.path[0]!), ground(s.path[s.path.length - 1]!)]
  nearPath(t, s.path, at, reach, (k, best, along) => {
    const way = length > 0 ? from + ((to - from) * along) / length : from
    heights[k] = heights[k]! + (way - heights[k]!) * (1 - smoothstep(core, reach, best)) * land[k]!
    if (built) built[k] = Math.max(built[k]!, way)
  })
}

/** Distance along a path to each of its points. */
function distancesAlong(path: readonly (readonly [number, number])[]): number[] {
  const at = [0]
  for (let k = 1; k < path.length; k++) {
    const dx = path[k]![0] - path[k - 1]![0]
    const dz = path[k]![1] - path[k - 1]![1]
    at.push(at[k - 1]! + Math.sqrt(dx * dx + dz * dz))
  }
  return at
}

/**
 * Calls `visit` with every sample within `reach` of a path (`at`, its distances along, from
 * `distancesAlong`): the sample's index, its distance from the path, and how far along the path its
 * nearest point lies. Where two legs pass near each other, the nearer holds the sample.
 */
function nearPath(
  t: { nx: number; nz: number; spacing: number; x0: number; z0: number },
  path: readonly (readonly [number, number])[],
  at: readonly number[],
  reach: number,
  visit: (k: number, best: number, along: number) => void,
): void {
  const { nx, nz, spacing, x0, z0 } = t
  const xs = path.map((p) => p[0])
  const zs = path.map((p) => p[1])
  const i0 = Math.max(0, Math.floor((Math.min(...xs) - reach - x0) / spacing))
  const i1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) + reach - x0) / spacing))
  const j0 = Math.max(0, Math.floor((Math.min(...zs) - reach - z0) / spacing))
  const j1 = Math.min(nz - 1, Math.ceil((Math.max(...zs) + reach - z0) / spacing))
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const px = x0 + i * spacing
      const pz = z0 + j * spacing
      // The nearest point of the path, and how far along it lies.
      let best = Infinity
      let along = 0
      for (let k = 0; k + 1 < path.length; k++) {
        const [ax, az] = path[k]!
        const [bx, bz] = path[k + 1]!
        const dx = bx - ax
        const dz = bz - az
        const l = dx * dx + dz * dz
        const u = l > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / l)) : 0
        const ex = px - ax - dx * u
        const ez = pz - az - dz * u
        // sqrt, not hypot: terrain must match everywhere (`toPath`).
        const d = Math.sqrt(ex * ex + ez * ez)
        if (d < best) [best, along] = [d, at[k]! + u * (at[k + 1]! - at[k]!)]
      }
      if (best > reach) continue
      visit(j * nx + i, best, along)
    }
  }
}

/**
 * A road's bed (`Stamp` grade): the land's profile along the path, read every half sample, eased
 * until no step of it is steeper than `most` by moving earth from the higher of the two points to
 * the lower, half each, as thermal erosion does (so what a spur loses fills the neck beside it); the
 * two ends are held and their neighbours take the whole move. The bed then draws every sample near
 * the path to its height at the nearest point along it, as a ramp's does.
 */
function grade(t: { heights: Float32Array; nx: number; nz: number; spacing: number; x0: number; z0: number }, s: Extract<Stamp, { kind: 'grade' }>, land: Float32Array): void {
  const { nx, nz, spacing, x0, z0, heights } = t
  if (s.path.length < 2) return
  const core = Math.max(s.width / 2, spacing * 0.5)
  const reach = core + s.bank
  const at = distancesAlong(s.path)
  const length = at[at.length - 1]!
  if (length <= 0) return
  // The profile, at points along the path no more than half a sample apart.
  const n = Math.max(2, Math.ceil(length / (spacing * 0.5)) + 1)
  const run = length / (n - 1)
  const bed = new Float64Array(n)
  let leg = 0
  for (let q = 0; q < n; q++) {
    const d = q * run
    while (leg < at.length - 2 && at[leg + 1]! < d) leg++
    const span = at[leg + 1]! - at[leg]!
    const u = span > 0 ? Math.min(1, (d - at[leg]!) / span) : 0
    const [ax, az] = s.path[leg]!
    const [bx, bz] = s.path[leg + 1]!
    bed[q] = bilinear(heights, nx, nz, (ax + (bx - ax) * u - x0) / spacing, (az + (bz - az) * u - z0) / spacing)
  }
  // No grade gentler than the ends' own can join them: then the bed runs evenly between them.
  const most = Math.max(s.most, Math.abs(bed[n - 1]! - bed[0]!) / length) * run
  // Each pass eases every step too steep; a few hundred settle a road's worth of points to well under
  // a millimetre of the limit, and the cap only guards a path thousands of points long.
  for (let pass = 0; pass < 20 * n; pass++) {
    let worst = 0
    for (let q = 0; q + 1 < n; q++) {
      const rise = bed[q + 1]! - bed[q]!
      const over = Math.abs(rise) - most
      if (over <= 0) continue
      worst = Math.max(worst, over)
      const move = Math.sign(rise) * over
      if (q === 0) bed[q + 1] = bed[q + 1]! - move
      else if (q + 1 === n - 1) bed[q] = bed[q]! + move
      else {
        bed[q] = bed[q]! + move / 2
        bed[q + 1] = bed[q + 1]! - move / 2
      }
    }
    if (worst < 1e-5) break
  }
  nearPath(t, s.path, at, reach, (k, best, along) => {
    const f = Math.min(n - 1, along / run)
    const q = Math.min(n - 2, Math.floor(f))
    const way = bed[q]! + (bed[q + 1]! - bed[q]!) * (f - q)
    heights[k] = heights[k]! + (way - heights[k]!) * (1 - smoothstep(core, reach, best)) * land[k]!
  })
}

/**
 * The digging stamps' samples the open sea reaches: a flood from every water sample (the water
 * classes and carved channels) through dug samples lying below the sea level. A pit beside the
 * shore whose floor is below the sea, and whose lip is broken, fills; one behind a wall of land does not.
 */
function flooded(heights: Float32Array, nx: number, nz: number, level: number, isWater: (k: number) => boolean, deep: Uint8Array): Uint8Array {
  const reached = new Uint8Array(heights.length)
  const queue: number[] = []
  for (let k = 0; k < heights.length; k++) {
    if (isWater(k)) {
      reached[k] = 1
      queue.push(k)
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q]!
    const i = k % nx
    const j = (k - i) / nx
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const ni = i + di
      const nj = j + dj
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue
      const n = nj * nx + ni
      if (reached[n] || !deep[n] || heights[n]! >= level) continue
      reached[n] = 1
      queue.push(n)
    }
  }
  return reached
}

/**
 * Thermal erosion: each pass, every sample sheds `rate` of its height above the talus slope toward
 * its lower neighbours. Changes gather in a second buffer, so the result doesn't depend on scan order.
 * `talus`, when given, is each sample's own slope limit (`Recipe.talus`), in place of `e.talus`.
 */
function erode(heights: Float32Array, nx: number, nz: number, spacing: number, e: NonNullable<TerrainSpec['erosion']>, talus: Float32Array | null): void {
  const delta = new Float32Array(heights.length)
  const N = [1, -1, nx, -nx]
  for (let pass = 0; pass < e.passes; pass++) {
    delta.fill(0)
    for (let j = 1; j < nz - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const at = j * nx + i
        const h = heights[at]!
        const limit = (talus ? talus[at]! : e.talus) * spacing
        let total = 0
        for (const o of N) {
          const d = h - heights[at + o]!
          if (d > limit) total += d - limit
        }
        if (total <= 0) continue
        const moved = total * e.rate * 0.5
        delta[at] = delta[at]! - moved
        for (const o of N) {
          const d = h - heights[at + o]!
          if (d > limit) delta[at + o] = delta[at + o]! + (moved * (d - limit)) / total
        }
      }
    }
    for (let k = 0; k < heights.length; k++) heights[k] = heights[k]! + delta[k]!
  }
}

/**
 * A droplet's top speed: off a cliff it would otherwise come out so fast that friction takes its whole
 * life to stop it, and it would smear the mountain's soil across the plain beyond.
 */
const FASTEST_DROPLET = 2

/**
 * Heights a droplet runs over: the whole land, or a window of it (`Rain.tile`). `heights` holds the
 * window's samples row by row, `width` to a row, its first at sample (`i0`, `j0`) of the land.
 */
interface Field {
  readonly heights: Float32Array
  readonly width: number
  readonly i0: number
  readonly j0: number
}

/**
 * Hydraulic erosion (`Rain`): droplets fall on every land sample in a seeded order, run downhill and
 * carve gullies down the slopes, laying fans of soil where the land flattens. Positions are in
 * sample units; heights in world units. Only samples where `land` (0 sea to 1 land) is over a half
 * take rain, and each its `share` of it (0 to 1) when given.
 */
function flow(heights: Float32Array, nx: number, nz: number, spacing: number, land: Float32Array, sea: number, rain: Rain, seed: number, share: Float32Array | null): void {
  // The brush: every sample within `radius`, weighted by closeness, summing to 1.
  const r = rain.radius
  const brush: [number, number, number][] = []
  let total = 0
  for (let dj = -Math.ceil(r); dj <= Math.ceil(r); dj++) {
    for (let di = -Math.ceil(r); di <= Math.ceil(r); di++) {
      const w = r - Math.sqrt(di * di + dj * dj)
      if (w > 0) {
        brush.push([di, dj, w])
        total += w
      }
    }
  }
  for (const b of brush) b[2] /= total
  const salt = (seed | 0) ^ 0x7a1d
  // A sample takes rain at its share (`Recipe.rain`): a dry one is left out of the list droplets
  // start from by a seeded coin, so it gets that share of the droplets the others get.
  const cells: number[] = []
  for (let k = 0; k < heights.length; k++) {
    const i = k % nx
    const j = Math.floor(k / nx)
    if (land[k]! <= 0.5 || i <= r + 1 || j <= r + 1 || i >= nx - r - 2 || j >= nz - r - 2) continue
    if (share && hash(k, 4, salt) / 4294967296 >= share[k]!) continue
    cells.push(k)
  }
  const fall = (field: Field, x: number, z: number) => droplet(field, x, z, nx, nz, spacing, sea, rain, brush)
  if (rain.tile === undefined) {
    const whole: Field = { heights, width: nx, i0: 0, j0: 0 }
    const count = Math.round(cells.length * rain.droplets)
    for (let n = 0; n < count; n++) {
      const start = cells[hash(n, 1, salt) % cells.length]!
      fall(whole, (start % nx) + hash(n, 2, salt) / 4294967296, Math.floor(start / nx) + hash(n, 3, salt) / 4294967296)
    }
    return
  }
  // In squares: each square's droplets from its own samples, `droplets` a sample (the fraction by a
  // seeded coin), on a copy of the land before the rain wide enough that no droplet leaves it.
  const tile = Math.max(1, Math.round(rain.tile))
  const reach = Math.ceil(rain.life) + Math.ceil(r) + 2
  const across = Math.ceil(nx / tile)
  const squares = new Map<number, number[]>()
  for (const k of cells) {
    const key = Math.floor(Math.floor(k / nx) / tile) * across + Math.floor((k % nx) / tile)
    const list = squares.get(key)
    if (list) list.push(k)
    else squares.set(key, [k])
  }
  const before = heights.slice()
  const each = Math.floor(rain.droplets)
  const part = rain.droplets - each
  for (const key of [...squares.keys()].sort((a, b) => a - b)) {
    const ti = key % across
    const tj = Math.floor(key / across)
    const i0 = Math.max(0, ti * tile - reach)
    const j0 = Math.max(0, tj * tile - reach)
    const i1 = Math.min(nx, (ti + 1) * tile + reach)
    const j1 = Math.min(nz, (tj + 1) * tile + reach)
    const width = i1 - i0
    const window = new Float32Array(width * (j1 - j0))
    for (let j = j0; j < j1; j++) window.set(before.subarray(j * nx + i0, j * nx + i1), (j - j0) * width)
    const field: Field = { heights: window, width, i0, j0 }
    for (const k of squares.get(key)!) {
      const drops = each + (hash(k, 5, salt) / 4294967296 < part ? 1 : 0)
      for (let d = 0; d < drops; d++) fall(field, (k % nx) + hash(k, 6 + 2 * d, salt) / 4294967296, Math.floor(k / nx) + hash(k, 7 + 2 * d, salt) / 4294967296)
    }
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) {
        const k = j * nx + i
        heights[k] = heights[k]! + (window[(j - j0) * width + (i - i0)]! - before[k]!)
      }
    }
  }
}

/** One droplet of `flow`'s, from (`x`, `z`) in the land's sample units, cutting and laying in `field`. */
function droplet(field: Field, x: number, z: number, nx: number, nz: number, spacing: number, sea: number, rain: Rain, brush: readonly (readonly [number, number, number])[]): void {
  const r = rain.radius
  const { heights, i0, j0 } = field
  const stride = field.width
  const indexOf = (i: number, j: number) => (j - j0) * stride + (i - i0)
  const height = (x: number, z: number) => {
    const i = Math.floor(x)
    const j = Math.floor(z)
    const u = x - i
    const v = z - j
    const k = indexOf(i, j)
    return (heights[k]! * (1 - u) + heights[k + 1]! * u) * (1 - v) + (heights[k + stride]! * (1 - u) + heights[k + stride + 1]! * u) * v
  }
  let dx = 0
  let dz = 0
  let speed = 1
  let water = 1
  let soil = 0
  for (let step = 0; step < rain.life; step++) {
    const i = Math.floor(x)
    const j = Math.floor(z)
    const u = x - i
    const v = z - j
    const k = indexOf(i, j)
    const h00 = heights[k]!
    const h10 = heights[k + 1]!
    const h01 = heights[k + stride]!
    const h11 = heights[k + stride + 1]!
    const gx = (h10 - h00) * (1 - v) + (h11 - h01) * v
    const gz = (h01 - h00) * (1 - u) + (h11 - h10) * u
    const here = (h00 * (1 - u) + h10 * u) * (1 - v) + (h01 * (1 - u) + h11 * u) * v
    dx = dx * rain.inertia - gx * (1 - rain.inertia)
    dz = dz * rain.inertia - gz * (1 - rain.inertia)
    // A square root, which every engine rounds alike: the land must be the same everywhere.
    const len = Math.sqrt(dx * dx + dz * dz)
    if (len < 1e-9) break
    dx /= len
    dz /= len
    x += dx
    z += dz
    if (x < r + 1 || z < r + 1 || x >= nx - r - 2 || z >= nz - r - 2) break
    const ahead = height(x, z)
    // At the water it is gone, soil and all: lakes and the sea keep the depths they were drawn with.
    if (ahead < sea) break
    const drop = ahead - here
    const capacity = Math.max(-drop, 0.01) * speed * water * rain.capacity
    if (soil > capacity || drop > 0) {
      // Uphill, it fills the hollow behind it (never more than the rise); else lays the excess.
      const laid = drop > 0 ? Math.min(drop, soil) : Math.min((soil - capacity) * rain.deposit, rain.most)
      soil -= laid
      heights[k] = h00 + laid * (1 - u) * (1 - v)
      heights[k + 1] = h10 + laid * u * (1 - v)
      heights[k + stride] = h01 + laid * (1 - u) * v
      heights[k + stride + 1] = h11 + laid * u * v
    } else {
      // Never cut deeper than the fall, or the droplet would dig a hole it can't leave.
      const cut = Math.min((capacity - soil) * rain.erode, -drop, rain.most)
      for (const [di, dj, w] of brush) {
        const b = k + dj * stride + di
        heights[b] = heights[b]! - cut * w
        soil += cut * w
      }
    }
    // Speed from the fall (in world units over sample steps: spacing turns it to a grade), less
    // friction, so a droplet on the flat slows and lays its load in a fan at the slope's foot
    // instead of carrying it across the plain.
    speed = Math.min(FASTEST_DROPLET, Math.sqrt(Math.max(0, speed * speed + (-drop / spacing) * 4)) * (1 - rain.friction))
    water *= 1 - rain.evaporate
    if (water < 0.01) break
    if (speed < 0.05) {
      const laid = Math.min(soil, rain.most)
      const at = indexOf(Math.floor(x), Math.floor(z))
      heights[at] = heights[at]! + laid
      break
    }
  }
}

export function generateTerrain(spec: TerrainSpec): Terrain {
  const { spacing, seed, recipes } = spec
  const nx = Math.floor(spec.width / spacing) + 1
  const nz = Math.floor(spec.depth / spacing) + 1
  const x0 = -spec.width / 2
  const z0 = -spec.depth / 2
  const count = nx * nz
  const classes = new Uint8Array(count)
  const warp = spec.edgeWarp
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      let x = x0 + i * spacing
      let z = z0 + j * spacing
      if (warp) {
        x += gradient(x / warp.wavelength, z / warp.wavelength, salt(seed, 0, 0, 7)) * warp.amplitude
        z += gradient(x / warp.wavelength + 31.7, z / warp.wavelength - 12.9, salt(seed, 0, 0, 8)) * warp.amplitude
      }
      classes[j * nx + i] = spec.classAt(x, z)
    }
  }

  // Per class: a blurred mask (its blend weight) and, when it rises, the distance into its own area.
  const radius = spec.blend / spacing
  const weights: Float32Array[] = []
  const inside: (Float32Array | null)[] = []
  recipes.forEach((recipe, c) => {
    const mask = new Uint8Array(count)
    const soft = new Float32Array(count)
    let any = false
    for (let k = 0; k < count; k++) {
      if (classes[k] === c) {
        mask[k] = 1
        soft[k] = 1
        any = true
      }
    }
    weights.push(any ? blur(soft, nx, nz, radius) : soft)
    inside.push(any && recipe.rise ? distanceInside(mask, nx, nz) : null)
  })
  for (let k = 0; k < count; k++) {
    let sum = 0
    for (const w of weights) sum += w[k]!
    if (sum > 0) for (const w of weights) w[k] = w[k]! / sum
  }

  const heights = new Float32Array(count)
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i
      const x = x0 + i * spacing
      const z = z0 + j * spacing
      let h = 0
      recipes.forEach((recipe, c) => {
        const w = weights[c]![k]!
        if (w < 0.002) return
        let own = recipe.base + relief(recipe, c, seed, x, z)
        const depth = inside[c]
        // The rise is smoothed by the blend weight too, so it starts gently at the class's edge.
        if (recipe.rise && depth) own += Math.min(recipe.rise.max, bilinear(depth, nx, nz, i, j) * spacing * recipe.rise.perUnit)
        h += own * w
      })
      // Benches cut the blended height, not each class's own: cut first, a narrow range's ledges
      // would be averaged away by the land round it.
      recipes.forEach((recipe, c) => {
        const w = weights[c]![k]!
        const t = recipe.terrace
        if (!t || w <= 0.002) return
        const shift = gradient(x / TERRACE_WANDER, z / TERRACE_WANDER, salt(seed, c, 0, 9)) * t.wander * t.step
        h += (terraced(h + shift, t.step, t.cliff) - shift - h) * w
      })
      heights[k] = h
    }
  }

  const grid = { heights, nx, nz, spacing, x0, z0 }
  const water = new Set(spec.sea.classes)
  const land = new Float32Array(count).fill(1)
  for (const c of water) {
    const w = weights[c]
    if (w) for (let k = 0; k < count; k++) land[k] = land[k]! - w[k]!
  }
  const { level, beach, shallow } = spec.sea
  // What rain and slumping cut and laid, kept for shading old ground: the change each makes, split
  // into its losses and gains. Stamps run between them and are not wear.
  const wear = spec.rain || spec.erosion ? { cut: new Float32Array(count), laid: new Float32Array(count) } : null
  const worn = (run: () => void) => {
    if (!wear) return run()
    const before = heights.slice()
    run()
    for (let k = 0; k < count; k++) {
      const d = heights[k]! - before[k]!
      if (d < 0) wear.cut[k] = wear.cut[k]! - d
      else wear.laid[k] = wear.laid[k]! + d
    }
  }
  if (spec.rain) {
    const rain = spec.rain
    worn(() => flow(heights, nx, nz, spacing, land, level, rain, seed, blendOf(recipes, weights, count, (r) => r.rain, 1)))
  }
  const wet = new Uint8Array(count)
  const stamps = spec.stamps ?? []
  // Only a land with digging stamps pays for their marks.
  const digs: Digs | null = stamps.some((s) => s.kind === 'pit' || s.kind === 'scar') ? { deep: new Uint8Array(count), hold: new Float32Array(count) } : null
  // The height of the highest ramp's way over each sample, where a wetland's band would otherwise
  // press what it built back down: a causeway.
  const built = spec.sea.wetlands?.length ? new Float32Array(count).fill(-Infinity) : null
  for (const s of stamps) {
    if (s.kind === 'carve') carve(grid, s, level, wet)
    else if (s.kind === 'scar' || s.kind === 'rim') pathStamp(grid, s, land, seed, digs)
    else if (s.kind === 'ramp') ramp(grid, s, land, built)
    else if (s.kind === 'grade') grade(grid, s, land)
    else applyStamp(grid, s, land, seed, digs)
  }
  if (spec.erosion) {
    const erosion = spec.erosion
    let talus = blendOf(recipes, weights, count, (r) => r.talus, erosion.talus)
    // Walls a stamp hardened hold their own slope where it is steeper than the ground's.
    if (digs && digs.hold.some((v) => v > 0)) {
      const own = talus ?? new Float32Array(count).fill(erosion.talus)
      for (let k = 0; k < count; k++) own[k] = Math.max(own[k]!, digs.hold[k]!)
      talus = own
    }
    worn(() => erode(heights, nx, nz, spacing, erosion, talus))
  }

  // Each wetland class's band by class index, and how much of each sample is wetland.
  const bands = new Map((spec.sea.wetlands ?? []).map((b) => [b.class, b]))
  let marshy: Float32Array | null = null
  for (const c of bands.keys()) {
    const w = weights[c]
    if (!w) continue
    marshy ??= new Float32Array(count)
    for (let k = 0; k < count; k++) marshy[k] = marshy[k]! + w[k]!
  }
  // A wetland's pools are water as the sea is: a pit dug beside one fills.
  const pooled = (k: number) => bands.has(classes[k]!) && heights[k]! < level

  // Dug samples below the water line stay dry unless the sea reaches them; reached, they are water.
  let hollows: Uint8Array | null = null
  if (digs) {
    const reached = flooded(heights, nx, nz, level, (k) => water.has(classes[k]!) || wet[k] === 1 || pooled(k), digs.deep)
    for (let k = 0; k < count; k++) {
      if (!digs.deep[k] || heights[k]! >= level + beach) continue
      if (reached[k]) wet[k] = 1
      else (hollows ??= new Uint8Array(count))[k] = 1
    }
  }

  // Hold the coast where the map draws it: land above the water line, water below it. Carved
  // channels and flooded diggings are the exceptions whose beds stay under the water; dry hollows
  // keep the depth they were dug to. Wetland keeps to its band; land beside it eases down to it.
  for (let k = 0; k < count; k++) {
    const h = heights[k]!
    const band = bands.get(classes[k]!)
    if (water.has(classes[k]!)) heights[k] = Math.min(h, level - shallow)
    else if (wet[k]) heights[k] = Math.min(h, level - shallow * 0.5)
    else if (band) heights[k] = Math.max(level - band.deepest, Math.min(Math.max(level + band.highest, built?.[k] ?? -Infinity), h))
    else if (!hollows?.[k]) heights[k] = Math.max(h, marshy ? level + beach * (1 - marshy[k]!) : level + beach)
  }

  return { nx, nz, spacing, x0, z0, heights, weights, seaLevel: level, hollows, wear }
}

/** Height at a world point, bilinear between samples. */
export function heightAt(t: Terrain, x: number, z: number): number {
  return bilinear(t.heights, t.nx, t.nz, (x - t.x0) / t.spacing, (z - t.z0) / t.spacing)
}

/** Steepness at a world point: rise over run, 0 flat, 1 is 45 degrees. */
export function slopeAt(t: Terrain, x: number, z: number): number {
  const e = t.spacing
  const dx = (heightAt(t, x + e, z) - heightAt(t, x - e, z)) / (2 * e)
  const dz = (heightAt(t, x, z + e) - heightAt(t, x, z - e)) / (2 * e)
  return Math.sqrt(dx * dx + dz * dz)
}
