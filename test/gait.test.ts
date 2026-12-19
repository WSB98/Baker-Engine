import { describe, expect, test } from 'vitest'
import { GAIT, gaitDrop, gaitLeg } from '../src/art'

/** How far a leg's ankle is below the hips, metres, on the reference leg (`GAIT`). */
const ankleBelow = ([thigh, knee]: readonly number[]) => (GAIT.hip - GAIT.knee) * Math.cos(thigh!) + (GAIT.knee - GAIT.ankle) * Math.cos(thigh! - knee!)

const PHASES = Array.from({ length: 96 }, (_, k) => (k / 96) * Math.PI * 2)
const PACES = [0.1, 0.3, 0.6, 0.75, 0.9, 1.15, 1.4]

describe('wading (gait.ts `wade`, 2026-12-18)', () => {
  test('at 0, and standing still, a leg is exactly as without it', () => {
    for (const stride of [0, ...PACES]) for (const psi of PHASES) expect(gaitLeg(psi, stride, 0)).toEqual(gaitLeg(psi, stride))
    for (const psi of PHASES) expect(gaitLeg(psi, 0, 1)).toEqual(gaitLeg(psi, 0))
  })

  test('the leg on the ground is untouched, so the hips sit as they did and the planted foot stays put', () => {
    for (const stride of PACES) {
      for (const phase of PHASES) {
        const legs = (wade: number) => [gaitLeg(phase + Math.PI, stride, wade), gaitLeg(phase, stride, wade)] as const
        const [dry, wet] = [legs(0), legs(1)]
        // Through its stance (cos psi at or under 0) a leg is the same.
        for (const [side, psi] of [[0, phase + Math.PI], [1, phase]] as const) if (Math.cos(psi) <= 0) expect(wet[side]).toEqual(dry[side])
        const drop = (l: typeof dry) => gaitDrop(phase, stride, GAIT.hip, l[0], l[1])
        expect(drop(wet)).toBeCloseTo(drop(dry), 9)
        // The lowest foot is no lower (nothing goes into the ground), and neither foot is lower than it was.
        const lowest = (l: typeof dry) => Math.max(ankleBelow(l[0]), ankleBelow(l[1]))
        expect(lowest(wet)).toBeLessThanOrEqual(lowest(dry) + 1e-9)
        for (const side of [0, 1]) expect(ankleBelow(wet[side]!)).toBeLessThanOrEqual(ankleBelow(dry[side]!) + 1e-9)
      }
    }
  })

  test('the swinging foot comes high: a stroll wading lifts it a third of a leg more through its swing', () => {
    /** The most the foot is lifted over a swing, metres. */
    const most = (stride: number, wade: number) => Math.max(...PHASES.map((psi) => ankleBelow(gaitLeg(psi, stride, 0)) - ankleBelow(gaitLeg(psi, stride, wade))))
    const lifted = most(0.3, 1)
    expect(lifted).toBeGreaterThan(GAIT.hip / 3)
    // Half wading lifts it less; a slower step less, growing with the pace to 0.3; walking and running fast, as high.
    expect(most(0.3, 0.5)).toBeLessThan(lifted * 0.65)
    expect(most(0.1, 1)).toBeLessThan(lifted * 0.5)
    for (const stride of [0.6, 0.9, 1.4]) expect(most(stride, 1)).toBeGreaterThan(GAIT.hip / 3)
    // The knee comes up: the thigh raised past its walk's at a quarter of the swing.
    expect(gaitLeg(Math.PI / 4, 0.3, 1)[0] - gaitLeg(Math.PI / 4, 0.3)[0]).toBeCloseTo(GAIT.wade.thigh, 6)
    // At the heel's strike the leg reaches out as it would: no lift.
    for (const [a, b] of gaitLeg(Math.PI / 2, 0.3, 1).map((v, k) => [v, gaitLeg(Math.PI / 2, 0.3)[k]!])) expect(a).toBeCloseTo(b!, 12)
  })
})
