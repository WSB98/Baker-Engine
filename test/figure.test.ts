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

  test('a creature keeps its own frame: a dragon is built about a metre tall, its build ignored', () => {
    const t = template(figurePieces({ frame: 'dragon' }, 'local'))
    const g = bake([t], { ...BUILD, legs: 0.5 }, GREY, true)
    expect(top(g)).toBeGreaterThan(0.9)
    expect(top(g)).toBeLessThan(1.2)
  })
})
