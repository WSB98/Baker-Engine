import { CylinderGeometry } from 'three'
import { describe, expect, test } from 'vitest'
import { bake, BONE, BUILD, DETAILS, figurePieces, heightsOf, JOINT, ROLES, template, trianglesOf, type Colours, type FigurePlan } from '../src/art/figure'

const GREY: Colours = Object.fromEntries(ROLES.map((r) => [r, [0.5, 0.5, 0.5]])) as unknown as Colours
const HUMAN: FigurePlan = { ears: 'round' }
const top = (g: ReturnType<typeof bake>) => {
  const p = g.attributes.position!
  let most = -Infinity
  for (let i = 0; i < p.count; i++) most = Math.max(most, p.getY(i))
  return most
}

describe('figures', () => {
  test('one description, four levels, each within its triangle budget', () => {
    const t = Object.fromEntries(DETAILS.map((d) => [d, trianglesOf(template(figurePieces(HUMAN, d)))]))
    expect(t.far).toBeLessThan(60)
    expect(t.local).toBeGreaterThan(70)
    expect(t.local).toBeLessThan(200)
    // Street holds round 6-sided limbs, shoulder caps and hands with fingers: about 850 before clothes.
    expect(t.street).toBeGreaterThan(450)
    expect(t.street).toBeLessThan(950)
    // Portrait refines every ring: a seventh arm ring, rounding the shoulder, took it to about 2,640;
    // its own face (`face.ts`: lids, nose, lips, hair as locks) to about 2,850, under 4,000 dressed.
    expect(t.portrait).toBeGreaterThan(1500)
    expect(t.portrait).toBeLessThan(3000)
  })

  test('every level of every plan stands 1.7 tall on the ground, more or less', () => {
    const plans: FigurePlan[] = [HUMAN, { face: 'muzzle', horns: 'swept', hair: 'none' }, { face: 'beak', wings: 'feathered', hair: 'none' }, { beard: 'full', ears: 'long', tusks: true, tail: true }]
    for (const plan of plans) {
      for (const d of DETAILS) {
        const g = bake([template(figurePieces(plan, d))], BUILD, GREY)
        const p = g.attributes.position!
        let low = Infinity
        for (let i = 0; i < p.count; i++) low = Math.min(low, p.getY(i))
        expect(low, `${d}`).toBeGreaterThan(-0.01)
        expect(low, `${d}`).toBeLessThan(0.11)
        expect(top(g), `${d}`).toBeGreaterThan(1.68)
        expect(top(g), `${d}`).toBeLessThan(2.0)
      }
    }
  })

  test("a build moves the body: short legs lower the head, a big head rides higher, the gear's joints follow", () => {
    const t = template(figurePieces(HUMAN, 'street'))
    const dwarf = { ...BUILD, legs: 0.75, girth: 1.3, shoulders: 1.15 }
    expect(top(bake([t], dwarf, GREY))).toBeLessThan(top(bake([t], BUILD, GREY)) - 0.15)
    expect(heightsOf(dwarf).hip).toBeCloseTo(0.86 * 0.75)
    const g = bake([t], { ...BUILD, head: 1.3 }, GREY)
    const bone = g.attributes.aBone!
    const pivot = g.attributes.aPivot!
    for (let i = 0; i < bone.count; i++) if (bone.getX(i) === BONE.head) expect(pivot.getY(i)).toBeCloseTo(1.45)
    // Each arm turns about its own shoulder, set out as wide as the build's shoulders.
    const broad = bake([t], { ...BUILD, shoulders: 1.2 }, GREY)
    for (let i = 0; i < broad.attributes.aBone!.count; i++) {
      const b = broad.attributes.aBone!.getX(i)
      if (b === BONE.armR || b === BONE.armL) expect(broad.attributes.aPivot!.getX(i)).toBeCloseTo((b === BONE.armR ? -1 : 1) * JOINT.shoulderX * 1.2)
    }
  })

  test('limbs bend at the knee and elbow: below takes all of it, above none, a held piece all', () => {
    const shareAt = (g: ReturnType<typeof bake>, bone: number, y: number): number[] => {
      const out: number[] = []
      const p = g.attributes.position!
      for (let i = 0; i < p.count; i++) if (g.attributes.aBone!.getX(i) === bone && Math.abs(p.getY(i) - y) < 1e-4) out.push(g.attributes.aBend!.getY(i))
      return out
    }
    for (const d of ['local', 'street'] as const) {
      const g = bake([template(figurePieces(HUMAN, d))], BUILD, GREY)
      // The ankle's ring takes the whole bend, the hip's none; the local level keeps a ring at the knee.
      expect(Math.min(...shareAt(g, BONE.legR, 0.1))).toBe(1)
      expect(Math.max(...shareAt(g, BONE.legR, 0.88))).toBe(0)
      expect(shareAt(g, BONE.legL, 0.44).length).toBeGreaterThan(0)
      // The elbow's ring bends half, so the joint keeps its volume; the wrist all, the shoulder none.
      for (const s of shareAt(g, BONE.armR, 1.15)) expect(s).toBeCloseTo(0.5)
      expect(Math.min(...shareAt(g, BONE.armL, 0.9))).toBe(1)
      expect(Math.max(...shareAt(g, BONE.armL, 1.392))).toBe(0)
    }
    // The torso and head bend nowhere.
    const g = bake([template(figurePieces(HUMAN, 'street'))], BUILD, GREY)
    for (let i = 0; i < g.attributes.aBone!.count; i++) if (g.attributes.aBone!.getX(i) === BONE.torso) expect(g.attributes.aBend!.getY(i)).toBe(0)
    // A haft held in the hand reaches far above the elbow and still turns with the forearm.
    const haft = new CylinderGeometry(0.015, 0.015, 1.6, 4, 1, true).translate(-0.2, 0.9, 0.05)
    const held = bake([template([{ geometry: haft, bone: BONE.armR, colour: 'metal', held: true }])], BUILD, GREY)
    for (let i = 0; i < held.attributes.aBend!.count; i++) expect(held.attributes.aBend!.getY(i)).toBe(1)
    // The knee moves with the build: short legs, a low knee.
    const short = bake([template(figurePieces(HUMAN, 'street'))], { ...BUILD, legs: 0.75 }, GREY)
    const knee = (geometry: ReturnType<typeof bake>) => {
      for (let i = 0; i < geometry.attributes.aBone!.count; i++) if (geometry.attributes.aBone!.getX(i) === BONE.legR && geometry.attributes.aBend!.getY(i) > 0) return geometry.attributes.aBend!.getX(i)
      return Number.NaN
    }
    expect(knee(g)).toBeCloseTo(JOINT.knee)
    expect(knee(short)).toBeCloseTo(JOINT.knee * 0.75)
    // A dragon's legs give their own knees, low on their short legs.
    const dragon = bake([template(figurePieces({ frame: 'dragon' }, 'local'))], BUILD, GREY, true)
    for (let i = 0; i < dragon.attributes.aBone!.count; i++) {
      const b = dragon.attributes.aBone!.getX(i)
      if (b >= BONE.legR && b <= BONE.armL && dragon.attributes.aBend!.getY(i) > 0) expect(dragon.attributes.aBend!.getX(i)).toBeLessThan(0.25)
    }
  })

  test("a joint sits at its pivot's depth, or where a creature's piece puts it: a head at its neck's end", () => {
    // A person's knees and elbows: the joint's depth is the limb's turned pivot's, as before it was carried.
    const g = bake([template(figurePieces(HUMAN, 'street'))], { ...BUILD, shoulders: 1.2 }, GREY)
    for (let i = 0; i < g.attributes.aBend!.count; i++) {
      if (g.attributes.aBend!.getY(i) > 0) expect(g.attributes.aBend!.getZ(i)).toBe(g.attributes.aPivot!.getZ(i))
    }
    // A grazer's head held whole, bending at the end of a neck reaching forward from its pivot.
    const head = new CylinderGeometry(0.05, 0.05, 0.2, 4, 1, true).translate(0, 0.5, 0.8)
    const neck = new CylinderGeometry(0.06, 0.06, 0.6, 4, 1, true).translate(0, 0.8, 0.5)
    const beast = bake([template([
      { geometry: neck, bone: BONE.head, colour: 'skin', pivot: [0.9, 0.3] },
      { geometry: head, bone: BONE.head, colour: 'skin', pivot: [0.9, 0.3], bend: [0.6, 0.72], held: true },
    ])], BUILD, GREY, true)
    const bend = beast.attributes.aBend!
    const neckVertices = neck.attributes.position!.count
    for (let i = 0; i < bend.count; i++) {
      if (i < neckVertices) expect(bend.getY(i)).toBe(0)
      else expect([bend.getX(i), bend.getY(i), bend.getZ(i)]).toEqual([Math.fround(0.6), 1, Math.fround(0.72)])
    }
  })

  test('a creature keeps its own frame: a dragon is built about a metre tall, its build ignored', () => {
    const t = template(figurePieces({ frame: 'dragon' }, 'local'))
    const g = bake([t], { ...BUILD, legs: 0.5 }, GREY, true)
    expect(top(g)).toBeGreaterThan(0.9)
    expect(top(g)).toBeLessThan(1.2)
  })
})
