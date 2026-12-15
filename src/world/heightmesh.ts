import { Box3, BufferAttribute, BufferGeometry, Float32BufferAttribute, Frustum, Group, Matrix4, Mesh, Vector2, Vector3, Vector4, type Camera, type IUniform, type Material } from 'three'
import type { Hook } from '../art'
import type { HeightField } from '../nav'

/**
 * A heightfield drawn as tiles in a quadtree, in the manner of CDLOD (Strugar, 2010):
 * - every root tile is a grid of `cells` by `cells` quads; near the camera a tile splits into four
 *   children with the same grid over a quarter of the area, so detail doubles per level;
 * - each vertex slides its height, normal and colour toward the next coarser level as its distance
 *   from the camera grows, finishing before that coarser level takes over. A fully slid tile is
 *   exactly its parent, so switching levels moves nothing on screen and neighbours at different
 *   levels meet without cracks. Short skirts round each tile hide any rounding gap left.
 * - Normals and colours come from the full-detail field at every level, so a coarse tile still shades
 *   like the land it stands for.
 *
 * Tiles are built when first needed and kept. Triangles wholly under the sea are never built, but a
 * quad over any full-detail dry ground (or a dry hollow) is always kept, however deep its coarse
 * corners lie, so a game that cuts the water by the full-detail shoreline never opens a hole.
 *
 * How the land is shaded is the game's: it makes each level's material (`HeightMeshOptions.material`),
 * whose vertex stage runs `HEIGHT_MORPH`, and gives the colour at every point. Built for Ensonya RTS
 * and moved here on 2026-12-14 (`docs/modules/world.md`, "Height mesh").
 */

/**
 * The land's samples, as `nav`'s roads take them (Baker terrain's `Terrain` is one), with its dry
 * hollows: samples below the sea that stay dry, 1 each, kept as ground.
 */
export interface LandField extends HeightField {
  readonly hollows?: ArrayLike<number> | null
}

export interface HeightMeshOptions {
  /**
   * The samples: their grid is the mesh's extent, their lowest and highest bound each tile, and a
   * quad is left out only when no sample in it is dry.
   */
  readonly field: LandField
  /** The height between samples (`terrain`'s `heightAt`, say): vertices and normals are read from it. */
  readonly heightAt: (x: number, z: number) => number
  /** The land's colour at a point, linear RGB, written to `out` from `at`: the vertex colour, `color`. */
  readonly colorAt: (x: number, z: number, out: number[], at: number) => void
  /** Root tiles across and down. */
  readonly tilesX: number
  readonly tilesZ: number
  /** Quads along each side of every tile, at every level. */
  readonly cells: number
  /**
   * Camera distance, world units, inside which a tile at each level splits into the finer level:
   * `ranges[0]` for the finest. The number of levels below the roots is `ranges.length`.
   */
  readonly ranges: readonly number[]
  /**
   * The material for one level's tiles, made once a level: `level` 0 is the finest and
   * `ranges.length` the roots. Its vertex stage runs `HEIGHT_MORPH` (a toon vertex hook, or the same
   * GLSL with `p`, `n` and `vColor` declared before it) and its uniforms include `morph`'s, which say
   * where this level's vertices slide. The mesh owns it from then on and disposes it.
   */
  readonly material: (level: number, morph: Readonly<Record<string, IUniform>>) => Material
  /** How deep a skirt hangs, world units. */
  readonly skirt?: number
  /**
   * The most tiles one update builds when it splits a tile, beyond any it must have to draw at all;
   * a split it can't afford draws the coarser tile until a later update. Every tile at once when
   * left out.
   */
  readonly budget?: number
}

export interface HeightMesh {
  readonly group: Group
  /** Pick each tile's level for this camera. Call once a frame, after the camera moves. */
  update(camera: Camera): void
  /**
   * Tiles drawn and tiles built so far, from the last update, and splits it put off for the
   * `budget`: while any are, another update is wanted.
   */
  readonly stats: { drawn: number; built: number; pending: number }
  /**
   * The finest level's quads: x and z of the grid's corner, then a quad's width and depth, world
   * units. Each quad is cut on its (x0, z0) to (x1, z1) diagonal, so its two triangles part from the
   * bilinear field between samples; anything that must meet the ground as drawn follows them.
   */
  readonly finest: Vector4
  dispose(): void
}

/**
 * The vertex stage's slide toward the coarser level, as a toon vertex hook (`art/toon.ts`): reads
 * `aMorph`, `aMorphNormal`, `aMorphColor` and `uMorph`, and edits `p`, `n` and `vColor`. It leaves
 * `placed`, the vertex in world space before it slides, for whatever the game's own vertex code
 * appends after it (snow lying on the land, say).
 */
export const HEIGHT_MORPH: Required<Pick<Hook, 'head' | 'body'>> = {
  head: /* glsl */ `
    attribute float aMorph;
    attribute vec3 aMorphNormal;
    attribute vec3 aMorphColor;
    uniform vec2 uMorph;`,
  body: /* glsl */ `
    vec3 placed = (modelMatrix * vec4(p, 1.0)).xyz;
    float slide = clamp((distance(cameraPosition, placed) - uMorph.x) / (uMorph.y - uMorph.x), 0.0, 1.0);
    p.y = mix(p.y, aMorph, slide);
    n = normalize(mix(n, aMorphNormal, slide));
    vColor = mix(vColor, aMorphColor, slide);`,
}

/** The fraction of a level's range over which its vertices slide toward the coarser level. */
const MORPH_START = 0.62
const MORPH_END = 0.97
/** A vertex this far under the sea, world units, is sunk: a triangle of sunk vertices is not built. */
const SUNK = 0.3

interface Node {
  /** 0 is the finest; roots are `ranges.length`. */
  readonly level: number
  readonly x0: number
  readonly z0: number
  readonly x1: number
  readonly z1: number
  readonly box: Box3
  children: Node[] | null
  /** Undefined until built; null when the tile is all under the sea. */
  mesh: Mesh | null | undefined
}

/**
 * Where a level's vertices start and finish sliding. The finish comes just inside the level's own
 * range, so a tile is fully coarse before its parent takes over. The start comes after the finer
 * range plus this level's tile diagonal: a tile of this level split for the finer range has every
 * vertex within that distance, so none is mid-slide when the split happens, and nothing pops.
 */
function slideRange(o: HeightMeshOptions, level: number, diagonal: number): Vector2 {
  // Never slides. Far enough apart to stay two numbers in a shader's 32-bit floats (1e9 and 1e9 + 1
  // are one there, and the slide divides by their difference).
  if (level >= o.ranges.length) return new Vector2(1e9, 2e9)
  const range = o.ranges[level]!
  const finer = level > 0 ? o.ranges[level - 1]! + diagonal : 0
  const start = Math.max(range * MORPH_START, finer)
  const end = range * MORPH_END
  if (start >= end - 1) throw new Error(`height mesh: range ${range} at level ${level} is too close to the finer one for a smooth slide`)
  return new Vector2(start, end)
}

/** Normal of the full-detail field at a world point, across one sample either way. */
function normalAt(o: HeightMeshOptions, x: number, z: number, out: number[], at: number): void {
  const e = o.field.spacing
  const dx = (o.heightAt(x + e, z) - o.heightAt(x - e, z)) / (2 * e)
  const dz = (o.heightAt(x, z + e) - o.heightAt(x, z - e)) / (2 * e)
  const len = Math.sqrt(dx * dx + 1 + dz * dz)
  out[at] = -dx / len
  out[at + 1] = 1 / len
  out[at + 2] = -dz / len
}

/** Lowest and highest height inside a rectangle, from its samples. */
function heightRange(t: LandField, x0: number, z0: number, x1: number, z1: number): [number, number] {
  const i0 = Math.max(0, Math.floor((x0 - t.x0) / t.spacing))
  const i1 = Math.min(t.nx - 1, Math.ceil((x1 - t.x0) / t.spacing))
  const j0 = Math.max(0, Math.floor((z0 - t.z0) / t.spacing))
  const j1 = Math.min(t.nz - 1, Math.ceil((z1 - t.z0) / t.spacing))
  let lo = Infinity
  let hi = -Infinity
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const h = t.heights[j * t.nx + i]!
      if (h < lo) lo = h
      if (h > hi) hi = h
    }
  }
  return [lo, hi]
}

/** Whether a rectangle holds any dry hollow (`LandField.hollows`): ground below the sea the sea doesn't reach. */
function hollowIn(t: LandField, x0: number, z0: number, x1: number, z1: number): boolean {
  const hollows = t.hollows
  if (!hollows) return false
  const i0 = Math.max(0, Math.floor((x0 - t.x0) / t.spacing))
  const i1 = Math.min(t.nx - 1, Math.ceil((x1 - t.x0) / t.spacing))
  const j0 = Math.max(0, Math.floor((z0 - t.z0) / t.spacing))
  const j1 = Math.min(t.nz - 1, Math.ceil((z1 - t.z0) / t.spacing))
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (hollows[j * t.nx + i]) return true
  return false
}

function makeNode(t: LandField, level: number, x0: number, z0: number, x1: number, z1: number, skirt: number): Node {
  const [lo, hi] = heightRange(t, x0, z0, x1, z1)
  return { level, x0, z0, x1, z1, box: new Box3(new Vector3(x0, lo - skirt, z0), new Vector3(x1, hi, z1)), children: null, mesh: undefined }
}

/**
 * One tile's grid. Odd vertices carry the height, normal and colour the next coarser grid has at
 * their spot: the mean of their two even neighbours along the edge or the diagonal they sit on.
 * Every quad splits along the same diagonal as its coarser parent, so a fully slid tile lies exactly
 * on its parent's triangles.
 */
function buildTile(o: HeightMeshOptions, node: Node, material: Material): Mesh | null {
  const t = o.field
  const n = o.cells
  const skirt = o.skirt ?? 0.6
  const stride = n + 1
  const count = stride * stride
  const pos: number[] = new Array(count * 3)
  const nor: number[] = new Array(count * 3)
  const col: number[] = new Array(count * 3)
  const dx = (node.x1 - node.x0) / n
  const dz = (node.z1 - node.z0) / n
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const v = j * stride + i
      const x = node.x0 + i * dx
      const z = node.z0 + j * dz
      pos[v * 3] = x
      pos[v * 3 + 1] = o.heightAt(x, z)
      pos[v * 3 + 2] = z
      normalAt(o, x, z, nor, v * 3)
      o.colorAt(x, z, col, v * 3)
    }
  }
  const morph = new Float32Array(count)
  const morphNormal = new Float32Array(count * 3)
  const morphColor = new Float32Array(count * 3)
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const v = j * stride + i
      // The two even neighbours this vertex lies between on the coarser grid (itself when even).
      const oi = i & 1
      const oj = j & 1
      const a = (j - oj) * stride + (i - oi)
      const b = (j + oj) * stride + (i + oi)
      morph[v] = (pos[a * 3 + 1]! + pos[b * 3 + 1]!) / 2
      for (let c = 0; c < 3; c++) {
        morphNormal[v * 3 + c] = (nor[a * 3 + c]! + nor[b * 3 + c]!) / 2
        morphColor[v * 3 + c] = (col[a * 3 + c]! + col[b * 3 + c]!) / 2
      }
    }
  }

  const deep = t.seaLevel - SUNK
  const sunk = (v: number) => pos[v * 3 + 1]! < deep && morph[v]! < deep
  // A quad any full-detail ground in is dry stays whole: a game may cut the water away over it, so
  // the land must be there to show, however deep this level's coarse corners lie. A dry hollow (a pit
  // below the sea the sea doesn't reach) is dry ground too.
  const dryUnder = (i: number, j: number) => {
    const x0 = node.x0 + i * dx
    const z0 = node.z0 + j * dz
    return heightRange(t, x0, z0, x0 + dx, z0 + dz)[1] >= t.seaLevel || hollowIn(t, x0, z0, x0 + dx, z0 + dz)
  }
  const index: number[] = []
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * stride + i
      const b = a + 1
      const c = a + stride
      const d = c + 1
      const keep = dryUnder(i, j)
      // Diagonal a-d, the same in every quad at every level. Counter-clockwise seen from above.
      if (keep || !(sunk(a) && sunk(d) && sunk(b))) index.push(a, d, b)
      if (keep || !(sunk(a) && sunk(c) && sunk(d))) index.push(a, c, d)
    }
  }
  if (!index.length) return null

  // Skirts: each border edge gets a strip hanging below it, wound to face outward.
  const extra = (v: number): number => {
    const k = pos.length / 3
    pos.push(pos[v * 3]!, pos[v * 3 + 1]! - skirt, pos[v * 3 + 2]!)
    for (let c = 0; c < 3; c++) nor.push(nor[v * 3 + c]!)
    for (let c = 0; c < 3; c++) col.push(col[v * 3 + c]!)
    return k
  }
  const skirtMorph: number[] = []
  const skirtMorphNormal: number[] = []
  const skirtMorphColor: number[] = []
  const edges: [number[], readonly [number, number]][] = [
    [Array.from({ length: stride }, (_, i) => i), [0, -1]],
    [Array.from({ length: stride }, (_, i) => n * stride + i), [0, 1]],
    [Array.from({ length: stride }, (_, j) => j * stride), [-1, 0]],
    [Array.from({ length: stride }, (_, j) => j * stride + n), [1, 0]],
  ]
  for (const [line, out] of edges) {
    const low = line.map((v) => {
      const k = extra(v)
      skirtMorph.push(morph[v]! - skirt)
      for (let c = 0; c < 3; c++) skirtMorphNormal.push(morphNormal[v * 3 + c]!)
      for (let c = 0; c < 3; c++) skirtMorphColor.push(morphColor[v * 3 + c]!)
      return k
    })
    for (let s = 0; s < line.length - 1; s++) {
      const a = line[s]!
      const b = line[s + 1]!
      const a2 = low[s]!
      const b2 = low[s + 1]!
      if (sunk(a) && sunk(b)) continue
      // The face normal of (a, b, b2), by the right-hand rule, is (uz, 0, -ux) times the skirt's
      // depth, where u = b - a along the edge: wind the strip so it points outward.
      const ux = pos[b * 3]! - pos[a * 3]!
      const uz = pos[b * 3 + 2]! - pos[a * 3 + 2]!
      if (uz * out[0] - ux * out[1] > 0) index.push(a, b, b2, a, b2, a2)
      else index.push(a, b2, b, a, a2, b2)
    }
  }

  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new Float32BufferAttribute(col, 3))
  g.setAttribute('aMorph', new BufferAttribute(Float32Array.from([...morph, ...skirtMorph]), 1))
  g.setAttribute('aMorphNormal', new BufferAttribute(Float32Array.from([...morphNormal, ...skirtMorphNormal]), 3))
  g.setAttribute('aMorphColor', new BufferAttribute(Float32Array.from([...morphColor, ...skirtMorphColor]), 3))
  g.setIndex(index)
  g.computeBoundingSphere()
  const mesh = new Mesh(g, material)
  mesh.name = `terrain:${node.level}`
  // Tiles are culled by the quadtree's own frustum test, against boxes that include the slide.
  mesh.frustumCulled = false
  return mesh
}

export function createHeightMesh(o: HeightMeshOptions): HeightMesh {
  // A tile's slide targets every other vertex, and its children start at its middle vertex.
  if (!Number.isInteger(o.cells) || o.cells < 2 || o.cells % 2) throw new Error(`height mesh: cells must be an even whole number, not ${o.cells}`)
  const t = o.field
  const skirt = o.skirt ?? 0.6
  const top = o.ranges.length
  const width = (t.nx - 1) * t.spacing
  const depth = (t.nz - 1) * t.spacing
  // A tile's diagonal at each level, with a margin for its height span.
  const diagonal = (level: number) => {
    const shrink = 2 ** (top - level)
    return Math.sqrt((width / o.tilesX / shrink) ** 2 + (depth / o.tilesZ / shrink) ** 2) + 2
  }
  const materials = Array.from({ length: top + 1 }, (_, level) => o.material(level, { uMorph: { value: slideRange(o, level, diagonal(level)) } }))
  const roots: Node[] = []
  for (let b = 0; b < o.tilesZ; b++) {
    for (let a = 0; a < o.tilesX; a++) {
      const x0 = t.x0 + (a / o.tilesX) * width
      const z0 = t.z0 + (b / o.tilesZ) * depth
      roots.push(makeNode(t, top, x0, z0, t.x0 + ((a + 1) / o.tilesX) * width, t.z0 + ((b + 1) / o.tilesZ) * depth, skirt))
    }
  }
  const group = new Group()
  group.name = 'terrain'
  const stats = { drawn: 0, built: 0, pending: 0 }
  let budget = 0
  const shown = new Set<Mesh>()
  const frustum = new Frustum()
  const viewProjection = new Matrix4()
  const eye = new Vector3()

  const meshOf = (node: Node): Mesh | null => {
    if (node.mesh === undefined) {
      node.mesh = buildTile(o, node, materials[node.level]!)
      stats.built++
      if (node.mesh) {
        node.mesh.visible = false
        group.add(node.mesh)
      }
    }
    return node.mesh
  }

  const childrenOf = (node: Node): Node[] => {
    if (!node.children) {
      const mx = (node.x0 + node.x1) / 2
      const mz = (node.z0 + node.z1) / 2
      const l = node.level - 1
      node.children = [
        makeNode(t, l, node.x0, node.z0, mx, mz, skirt),
        makeNode(t, l, mx, node.z0, node.x1, mz, skirt),
        makeNode(t, l, node.x0, mz, mx, node.z1, skirt),
        makeNode(t, l, mx, mz, node.x1, node.z1, skirt),
      ]
    }
    return node.children
  }

  const select = (node: Node, next: Set<Mesh>): void => {
    if (!frustum.intersectsBox(node.box)) return
    if (node.level > 0 && node.box.distanceToPoint(eye) < o.ranges[node.level - 1]!) {
      const children = childrenOf(node)
      const missing = children.filter((c) => c.mesh === undefined && frustum.intersectsBox(c.box))
      // Split when every child in view is built or can be now; else build what the budget allows
      // and this tile stands in for them, drawn at its own full detail (inside its range nothing on
      // it slides). One under the sea draws nothing, so it always splits.
      if (node.mesh === null || missing.length <= budget) {
        // A sea tile splits over budget: the budget runs out, never below zero, which would stop a
        // tile whose children are all built from splitting.
        budget = Math.max(0, budget - missing.length)
        for (const child of children) select(child, next)
        return
      }
      for (const child of missing.slice(0, Math.max(0, budget))) meshOf(child)
      budget = 0
      stats.pending++
    }
    const mesh = meshOf(node)
    if (mesh) next.add(mesh)
  }

  const shrink = 2 ** top * o.cells
  return {
    group,
    stats,
    finest: new Vector4(t.x0, t.z0, width / o.tilesX / shrink, depth / o.tilesZ / shrink),
    update(camera) {
      camera.updateMatrixWorld()
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      frustum.setFromProjectionMatrix(viewProjection)
      camera.getWorldPosition(eye)
      const next = new Set<Mesh>()
      budget = o.budget ?? Infinity
      stats.pending = 0
      for (const root of roots) select(root, next)
      for (const mesh of shown) if (!next.has(mesh)) mesh.visible = false
      for (const mesh of next) mesh.visible = true
      shown.clear()
      for (const mesh of next) shown.add(mesh)
      stats.drawn = next.size
    },
    dispose() {
      group.traverse((child) => {
        if (child instanceof Mesh) child.geometry.dispose()
      })
      for (const m of materials) m.dispose()
    },
  }
}
