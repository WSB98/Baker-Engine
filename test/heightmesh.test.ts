import { Mesh, PerspectiveCamera, ShaderMaterial, Vector2, type BufferGeometry } from 'three'
import { describe, expect, test } from 'vitest'
import { toon, toonLook } from '../src/art'
import { generateTerrain, heightAt, type Terrain } from '../src/terrain'
import { createHeightMesh, HEIGHT_MORPH, type HeightMeshOptions } from '../src/world'
// Moved from Ensonya RTS with the mesh (2026-12-14), which shades it with its own board, roads and shore.

const land: Terrain = generateTerrain({
  width: 60,
  depth: 40,
  spacing: 0.5,
  seed: 3,
  recipes: [
    { base: -1, layers: [] },
    { base: 1, layers: [{ kind: 'ridged', amplitude: 3, wavelength: 6, octaves: 4 }] },
  ],
  classAt: (x) => (x < -20 ? 0 : 1),
  blend: 2,
  sea: { level: 0, classes: [0], beach: 0.05, shallow: 0.2 },
})

const look = toonLook()
const grey = (_x: number, _z: number, out: number[], at: number) => out.splice(at, 3, 0.5, 0.5, 0.5)
const options = (ranges: readonly number[] = [8, 40], field: Terrain = land): HeightMeshOptions => ({
  field,
  heightAt: (x, z) => heightAt(field, x, z),
  colorAt: grey,
  tilesX: 2,
  tilesZ: 2,
  cells: 8,
  ranges,
  material: (_level, morph) => toon({ look, vertexColors: true, vertex: HEIGHT_MORPH, uniforms: { ...morph } }).surface,
})

const mesh = (ranges: readonly number[] = [8, 40]) => createHeightMesh(options(ranges))

const cameraAt = (x: number, y: number, z: number): PerspectiveCamera => {
  const c = new PerspectiveCamera(60, 1, 0.1, 500)
  c.position.set(x, y, z)
  c.lookAt(x, 0, z - 1)
  c.updateMatrixWorld()
  return c
}

const tiles = (m: ReturnType<typeof mesh>): Mesh[] => m.group.children.filter((o): o is Mesh => o instanceof Mesh)

/** Whether any triangle of these tiles (skirts included) lies over a point, seen from above. */
const covered = (shown: readonly Mesh[], x: number, z: number): boolean =>
  shown.some((tile) => {
    const pos = tile.geometry.getAttribute('position')
    const index = tile.geometry.getIndex()!
    for (let k = 0; k < index.count; k += 3) {
      const tri = [index.getX(k), index.getX(k + 1), index.getX(k + 2)].map((v) => [pos.getX(v), pos.getZ(v)] as const)
      const side = (p: readonly [number, number], q: readonly [number, number]) => (q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0])
      const s = [side(tri[0]!, tri[1]!), side(tri[1]!, tri[2]!), side(tri[2]!, tri[0]!)]
      // A skirt stands on edge: from above it covers no area, only its own edge line.
      const area = Math.abs((tri[1]![0] - tri[0]![0]) * (tri[2]![1] - tri[0]![1]) - (tri[1]![1] - tri[0]![1]) * (tri[2]![0] - tri[0]![0]))
      if (area > 1e-9 && (s.every((d) => d >= -1e-9) || s.every((d) => d <= 1e-9))) return true
    }
    return false
  })

describe('height mesh', () => {
  test('splits tiles near the camera and keeps far ones whole', () => {
    const levels = (m: ReturnType<typeof mesh>) => new Set(tiles(m).filter((t) => t.visible).map((t) => t.name))
    const m = mesh()
    m.update(cameraAt(0, 120, 60))
    expect(levels(m)).toEqual(new Set(['terrain:2']))
    m.update(cameraAt(5, 6, 5))
    expect(levels(m).has('terrain:0')).toBe(true)
    expect(levels(m).has('terrain:2')).toBe(false)
  })

  test('with a budget, a split builds a few tiles an update, the coarser one standing in, until it is the same', () => {
    const shown = (m: ReturnType<typeof mesh>) => tiles(m).filter((t) => t.visible).map((t) => `${t.name}@${t.position.x},${t.position.z},${t.geometry.boundingSphere!.center.x},${t.geometry.boundingSphere!.center.z}`).sort()
    const whole = mesh()
    const budgeted = createHeightMesh({ ...options(), budget: 2 })
    for (const m of [whole, budgeted]) m.update(cameraAt(0, 120, 60))
    whole.update(cameraAt(5, 6, 5))
    budgeted.update(cameraAt(5, 6, 5))
    expect(budgeted.stats.pending).toBeGreaterThan(0)
    let updates = 1
    while (budgeted.stats.pending && updates < 50) {
      budgeted.update(cameraAt(5, 6, 5))
      updates++
    }
    expect(budgeted.stats.pending).toBe(0)
    expect(updates).toBeGreaterThan(1)
    expect(shown(budgeted)).toEqual(shown(whole))
  })

  test("a tile with every vertex slid lies on its parent: odd vertices take their even neighbours' mean", () => {
    const m = mesh()
    m.update(cameraAt(5, 6, 5))
    for (const tile of tiles(m)) {
      const g: BufferGeometry = tile.geometry
      const pos = g.getAttribute('position')
      const morph = g.getAttribute('aMorph')
      // The grid comes first: (cells + 1) squared vertices, row by row.
      const stride = 9
      for (let j = 0; j <= 8; j++) {
        for (let i = 0; i <= 8; i++) {
          const v = j * stride + i
          if (!(i & 1) && !(j & 1)) {
            expect(morph.getX(v)).toBeCloseTo(pos.getY(v), 5)
            continue
          }
          const a = (j - (j & 1)) * stride + (i - (i & 1))
          const b = (j + (j & 1)) * stride + (i + (i & 1))
          expect(morph.getX(v)).toBeCloseTo((pos.getY(a) + pos.getY(b)) / 2, 5)
        }
      }
    }
  })

  test('vertices sit on the terrain', () => {
    const m = mesh()
    m.update(cameraAt(0, 120, 60))
    for (const tile of tiles(m)) {
      const pos = tile.geometry.getAttribute('position')
      for (let v = 0; v < 81; v++) expect(pos.getY(v)).toBeCloseTo(heightAt(land, pos.getX(v), pos.getZ(v)), 5)
    }
  })

  test('refuses ranges too close together to slide without a pop', () => {
    expect(() => mesh([10, 25])).toThrow(/too close/)
  })

  test('refuses an odd number of cells: a slide targets every other vertex', () => {
    expect(() => createHeightMesh({ ...options(), cells: 5 })).toThrow(/even/)
  })

  test('makes one material a level, each sliding over its own span inside its range, the roots never', () => {
    const made: [number, Vector2][] = []
    const m = createHeightMesh({
      ...options(),
      material: (level, morph) => {
        made.push([level, morph.uMorph!.value as Vector2])
        return new ShaderMaterial()
      },
    })
    expect(made.map(([level]) => level)).toEqual([0, 1, 2])
    const [fine, mid, roots] = made.map(([, slide]) => slide)
    // Each level is fully slid just inside its own range; the next starts past the finer range.
    expect(fine!.y).toBeLessThan(8)
    expect(mid!.y).toBeLessThan(40)
    expect(mid!.x).toBeGreaterThan(8)
    expect(roots!.x).toBeGreaterThan(1e8)
    // Two numbers still in a shader's 32-bit floats: the slide divides by their difference.
    expect(Math.fround(roots!.y) - Math.fround(roots!.x)).toBeGreaterThan(0)
    m.dispose()
  })

  test('a coarse tile keeps every quad over dry ground, so cutting the water there never opens a hole', () => {
    // Deep sea with a spit of land one sample wide: narrower than a root tile's cell (2.5 samples).
    const heights = new Float32Array(land.heights.length).fill(-1)
    const spit = 37
    for (let j = 0; j < land.nz; j++) heights[j * land.nx + spit] = 0.2
    const sea: Terrain = { ...land, heights }
    const m = createHeightMesh(options([8, 40], sea))
    m.update(cameraAt(0, 120, 60))
    const roots = tiles(m).filter((t) => t.visible)
    expect(roots.every((t) => t.name === 'terrain:2')).toBe(true)
    for (let j = 0; j < land.nz; j += 3) expect(covered(roots, land.x0 + spit * land.spacing, land.z0 + j * land.spacing), `row ${j}`).toBe(true)
  })

  test('a dry hollow below the sea is ground: its quads are built', () => {
    const heights = new Float32Array(land.heights.length).fill(-1)
    const hollows = new Uint8Array(land.heights.length)
    const pit = 41
    for (let j = 0; j < land.nz; j++) hollows[j * land.nx + pit] = 1
    const m = createHeightMesh(options([8, 40], { ...land, heights, hollows }))
    m.update(cameraAt(0, 120, 60))
    const shown = tiles(m).filter((t) => t.visible)
    for (let j = 0; j < land.nz; j += 3) expect(covered(shown, land.x0 + pit * land.spacing, land.z0 + j * land.spacing), `row ${j}`).toBe(true)
    // Away from it, the deep sea is not built.
    expect(covered(shown, land.x0 + 10 * land.spacing, land.z0 + 10 * land.spacing)).toBe(false)
  })

  test("takes each vertex's colour from the game's sampler, and its coarser neighbours' mean to slide to", () => {
    const m = createHeightMesh({ ...options(), colorAt: (x, _z, out, at) => out.splice(at, 3, x, 0, 1) })
    m.update(cameraAt(0, 120, 60))
    const tile = tiles(m).find((t) => t.visible)!
    const pos = tile.geometry.getAttribute('position')
    const color = tile.geometry.getAttribute('color')
    const toward = tile.geometry.getAttribute('aMorphColor')
    for (let v = 0; v < 81; v++) {
      expect(color.getX(v)).toBeCloseTo(pos.getX(v), 5)
      expect(color.getZ(v)).toBe(1)
    }
    // Vertex 1 lies between vertices 0 and 2 along the first row.
    expect(toward.getX(1)).toBeCloseTo((pos.getX(0) + pos.getX(2)) / 2, 5)
  })

  test('builds nothing wholly under the sea', () => {
    const m = mesh()
    m.update(cameraAt(-25, 40, 30))
    for (const tile of tiles(m)) {
      const pos = tile.geometry.getAttribute('position')
      let above = false
      for (let v = 0; v < 81; v++) if (pos.getY(v) > land.seaLevel - 0.3) above = true
      expect(above).toBe(true)
    }
  })

  test('finest names the finest quads: the roots split twice, cells a side', () => {
    const m = mesh()
    const width = (land.nx - 1) * land.spacing
    expect(m.finest.x).toBe(land.x0)
    expect(m.finest.z).toBeCloseTo(width / 2 / 4 / 8, 9)
  })
})
