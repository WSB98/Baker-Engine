import { describe, expect, test } from 'vitest'
import { field, gradient, shrinkWrap, type Prim } from '../src/art/sdf'
import { Rabbit, toonLook } from '../src/art'
import { BUN_BODY } from '../src/art/rabbit'

/** The gates from docs/research/creature-craft.md 2.3: outward winding, no folds, on the surface, deterministic. */
function audit(prims: readonly Prim[], segments: number, center: [number, number, number], radii: [number, number, number]) {
  const f = field(prims)
  const g = shrinkWrap(f, { segments, center, radii })
  const pos = g.attributes.position!.array
  const idx = g.index!.array
  let volume = 0
  let folds = 0
  let worst = 0
  for (let i = 0; i < pos.length; i += 3) worst = Math.max(worst, Math.abs(f(pos[i]!, pos[i + 1]!, pos[i + 2]!)))
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t]! * 3, idx[t + 1]! * 3, idx[t + 2]! * 3]
    const A = [pos[a]!, pos[a + 1]!, pos[a + 2]!]
    const B = [pos[b]!, pos[b + 1]!, pos[b + 2]!]
    const C = [pos[c]!, pos[c + 1]!, pos[c + 2]!]
    const u = [B[0]! - A[0]!, B[1]! - A[1]!, B[2]! - A[2]!]
    const v = [C[0]! - A[0]!, C[1]! - A[1]!, C[2]! - A[2]!]
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!]
    volume += (A[0]! * (B[1]! * C[2]! - B[2]! * C[1]!) - A[1]! * (B[0]! * C[2]! - B[2]! * C[0]!) + A[2]! * (B[0]! * C[1]! - B[1]! * C[0]!)) / 6
    const m = [(A[0]! + B[0]! + C[0]!) / 3, (A[1]! + B[1]! + C[1]!) / 3, (A[2]! + B[2]! + C[2]!) / 3]
    const gr = gradient(f, m[0]!, m[1]!, m[2]!)
    if (n[0]! * gr[0] + n[1]! * gr[1] + n[2]! * gr[2] <= 0) folds++
  }
  return { volume, folds, worst, triangles: idx.length / 3, hash: Array.from(pos.slice(0, 30)).join(',') }
}

const BLOB: Prim[] = [
  { kind: 'ellipsoid', at: [0, 0.3, -0.1], r: [0.3, 0.3, 0.3], blend: 0 },
  { kind: 'ellipsoid', at: [0, 0.65, 0.15], r: [0.22, 0.2, 0.2], blend: 0.12 },
  { kind: 'bump', at: [0.12, 0.6, 0.25], radius: 0.1, amount: 0.03 },
]

describe('shrinkWrap', () => {
  test('a fused two-blob body meshes outward, unfolded, on the surface, deterministically', () => {
    const a = audit(BLOB, 12, [0, 0.45, 0.02], [0.4, 0.5, 0.45])
    expect(a.triangles).toBe(12 * 12 * 12)
    expect(a.volume).toBeGreaterThan(0)
    expect(a.folds).toBe(0)
    expect(a.worst).toBeLessThan(0.01)
    expect(audit(BLOB, 12, [0, 0.45, 0.02], [0.4, 0.5, 0.45]).hash).toBe(a.hash)
  })
})

describe('Rabbit', () => {
  test("Bun's body meshes clean at every tier", () => {
    for (const n of [8, 12, 17]) {
      const a = audit(BUN_BODY.prims, n, [...BUN_BODY.center], [...BUN_BODY.radii])
      expect({ n, folds: a.folds, ok: a.volume > 0 && a.worst < 0.01 }).toEqual({ n, folds: 0, ok: true })
    }
  })

  test('stays within the triangle budget per tier', () => {
    const look = toonLook()
    const mid = new Rabbit(look, { quality: 'mid' }).triangles
    const low = new Rabbit(look, { quality: 'low' }).triangles
    expect(mid).toBeLessThanOrEqual(2800)
    expect(low).toBeLessThanOrEqual(1400)
  })
})
