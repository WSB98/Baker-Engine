import { BufferAttribute, Color, Matrix4, SphereGeometry, type BufferGeometry, type IUniform } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** A vertex's rig binding: its part, and a second part it blends toward by `weight` (0 follows its own part only). */
export type Binding = readonly [part: number, other: number, weight: number]

/** One piece of a code-built character: its geometry, the rig part it moves with (or a binding per vertex), and its color. */
export interface Piece {
  readonly geometry: BufferGeometry
  readonly part: number | ((x: number, y: number, z: number) => Binding)
  readonly color: string
  /** Free per-vertex tag a shader can branch on (a figure's shirt vs. skin slot). Default 0. */
  readonly slot?: number
}

/**
 * Merges a character's pieces into one geometry carrying `color`, `aPart`, `aBlend` and `aSlot`, so the
 * whole body draws in one call per material however many pieces it has. Pieces are posed by part on the
 * GPU (`Rig`, or a crowd's vertex hook), which is how a hopping rabbit stays two draw calls.
 */
export function assemble(pieces: readonly Piece[]): BufferGeometry {
  const parts = pieces.map(({ geometry, part, color, slot = 0 }) => {
    const g = geometry.clone().deleteAttribute('uv')
    const n = g.attributes.position!.count
    if (!g.index) g.setIndex([...Array(n).keys()])
    const c = new Color(color)
    g.setAttribute('color', new BufferAttribute(new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]!), 3))
    const pos = g.attributes.position!
    const parts = new Float32Array(n)
    const blends = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) {
      const [a, b, w] = typeof part === 'number' ? [part, part, 0] : part(pos.getX(i), pos.getY(i), pos.getZ(i))
      parts[i] = a
      blends[i * 2] = b
      blends[i * 2 + 1] = w
    }
    g.setAttribute('aPart', new BufferAttribute(parts, 1))
    g.setAttribute('aBlend', new BufferAttribute(blends, 2))
    g.setAttribute('aSlot', new BufferAttribute(new Float32Array(n).fill(slot), 1))
    return g
  })
  const merged = mergeGeometries(parts)
  if (!merged) throw new Error('assemble: pieces have mismatched attributes')
  merged.computeBoundingSphere()
  return merged
}

/** A smooth ellipsoid: radii, center, and an optional tilt about x (radians, positive tips the top forward). */
export function ellipsoid(
  [rx, ry, rz]: readonly [number, number, number],
  [x, y, z]: readonly [number, number, number],
  { tilt = 0, roll = 0, segments = 12 }: { tilt?: number; roll?: number; segments?: number } = {},
): BufferGeometry {
  const g = new SphereGeometry(1, segments, Math.max(4, Math.round(segments * 0.75)))
  g.scale(rx, ry, rz)
  if (tilt) g.rotateX(tilt)
  if (roll) g.rotateZ(roll)
  g.translate(x, y, z)
  return g
}

/**
 * Per-part transforms for one character, as the `uPose` uniform its rig materials read. Hero characters
 * (a mascot, a boss) pose on the CPU each frame through this; crowds pose in a vertex hook instead.
 */
export class Rig {
  readonly uniforms: { readonly uPose: IUniform<Matrix4[]> }

  constructor(readonly parts: number) {
    this.uniforms = { uPose: { value: Array.from({ length: parts }, () => new Matrix4()) } }
  }

  pose(part: number): Matrix4 {
    return this.uniforms.uPose.value[part]!
  }

  reset(): void {
    for (const m of this.uniforms.uPose.value) m.identity()
  }
}

/** Rotate about a pivot: the matrix a limb, an ear or a head takes. `out` is overwritten and returned. */
export function hinge(out: Matrix4, pivot: readonly [number, number, number], rx: number, ry = 0, rz = 0): Matrix4 {
  const [x, y, z] = pivot
  return out
    .makeTranslation(x, y, z)
    .multiply(SCRATCH.makeRotationX(rx))
    .multiply(SCRATCH2.makeRotationY(ry))
    .multiply(SCRATCH3.makeRotationZ(rz))
    .multiply(SCRATCH4.makeTranslation(-x, -y, -z))
}

const SCRATCH = new Matrix4()
const SCRATCH2 = new Matrix4()
const SCRATCH3 = new Matrix4()
const SCRATCH4 = new Matrix4()
