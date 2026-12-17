import { BoxGeometry, Vector3 } from 'three'
import { describe, expect, test } from 'vitest'
import { BONE, BUILD, deform, HAND, heightsOf, ITEM_SHOW, JOINT, type FigurePiece } from '../src/art/figure'
import { armFrameOf, carried, HandClips, handLayer, Hands, itemCode, MOTIONS, packHand, REACH, reachFor, SOCKETS, SWINGS, type Equipment } from '../src/art/hands'
import { frameOf, handAt, LIMB, limbsOf } from '../src/art/limbs'

const SWORD: Equipment = { hands: 1, hand: 'right', stow: 'hipL', size: 0.8, axis: 1.05, hold: 'ready', draw: MOTIONS.draw, put: MOTIONS.draw }
const BOOK: Equipment = { hands: 1, hand: 'left', stow: 'beltL', size: 0.25, axis: 0, hold: 'chest', draw: MOTIONS.quick, put: MOTIONS.quick }
const AXE: Equipment = { hands: 1, hand: 'right', stow: 'beltR', size: 0.3, axis: 1.05, hold: 'carry', draw: MOTIONS.quick, put: MOTIONS.quick }
const STAFF: Equipment = { hands: 2, hand: 'right', stow: 'back', size: 0.9, axis: Math.PI, hold: 'both', draw: MOTIONS.heavy, put: MOTIONS.heavy }
const ITEMS = [SWORD, BOOK, AXE, STAFF] as const

/** A figure's hands over a fresh row, and what its queue plays, step by step. */
function figure(holding: readonly Equipment[] = []) {
  const actor = { hands: [0, 0, 0, 0] as [number, number, number, number] }
  const clips = new HandClips(16)
  const hands = new Hands(actor, clips, ITEMS, holding)
  /** Runs the queue to its end from `now`, every 1/60 s: the events, and the steps' starts. */
  const run = (now: number) => {
    const events = []
    let t = now
    while (hands.busy && t < now + 30) {
      events.push(...hands.update(t))
      t += 1 / 60
    }
    events.push(...hands.update(t))
    return events
  }
  return { actor, clips, hands, run }
}

describe('the hands queue', () => {
  test('a sword drawn from empty hands: one step, the contact at the reach, held ready after', () => {
    const { actor, clips, hands, run } = figure()
    hands.equip(SWORD)
    expect(hands.holds('right', true)).toBe(SWORD)
    expect(hands.holds('right')).toBe(null)
    hands.update(10)
    const draw = clips.drawOf(SWORD)
    expect(actor.hands).toEqual([packHand(draw, 'ready', 0, 1), 10, packHand(0, 'none', 0, 0), 0])
    const events = run(10)
    const { seconds, contact } = clips.timesOf(draw)
    expect(events).toEqual([{ kind: 'contact', hand: 'right', item: SWORD, at: 10 + contact * seconds }])
    expect(contact * seconds).toBeCloseTo(MOTIONS.draw.reach, 5)
    expect(hands.holds('right')).toBe(SWORD)
    expect(actor.hands).toEqual([packHand(0, 'ready', 1, 1), 0, packHand(0, 'none', 0, 0), 0])
  })

  test('a book taken in the left hand while the sword stays in the right', () => {
    const { actor, clips, hands, run } = figure([SWORD])
    hands.equip(BOOK)
    hands.update(0)
    expect(actor.hands[0]).toBe(packHand(0, 'ready', 1, 1))
    expect(actor.hands[2]).toBe(packHand(clips.drawOf(BOOK), 'chest', 0, 2))
    expect(run(0).map((e) => e.item)).toEqual([BOOK])
    expect([hands.holds('right'), hands.holds('left')]).toEqual([SWORD, BOOK])
  })

  test('a second one-handed thing for the same hand puts the first away, then draws', () => {
    const { clips, hands, run } = figure([SWORD, BOOK])
    hands.equip(AXE)
    const events = run(0)
    expect(events.map((e) => e.item)).toEqual([SWORD, AXE])
    // The axe's draw starts where the sword's put-away ends.
    expect(events[1]!.at - events[0]!.at).toBeCloseTo(clips.timesOf(clips.putOf(SWORD)).seconds * (1 - clips.timesOf(clips.putOf(SWORD)).contact) + MOTIONS.quick.reach, 5)
    expect([hands.holds('right'), hands.holds('left')]).toEqual([AXE, BOOK])
  })

  test('a two-handed thing puts both hands\' things away at once, then draws', () => {
    const { actor, clips, hands, run } = figure([SWORD, BOOK])
    hands.equip(STAFF)
    hands.update(0)
    // Both put away in one step, together.
    expect(actor.hands[0]).toBe(packHand(clips.putOf(SWORD), 'ready', 1, 0))
    expect(actor.hands[2]).toBe(packHand(clips.putOf(BOOK), 'chest', 2, 0))
    expect(actor.hands[1]).toBe(0)
    expect(actor.hands[3]).toBe(0)
    // The book's quick put-away lets go of it before the sword is in.
    expect(run(0).map((e) => e.item)).toEqual([BOOK, SWORD, STAFF])
    expect([hands.holds('right'), hands.holds('left')]).toEqual([STAFF, null])
    expect(actor.hands[0]).toBe(packHand(0, 'both', 4, 4))
  })

  test('a one-handed thing for the left puts a two-handed one away first', () => {
    const { hands, run } = figure([STAFF])
    hands.equip(BOOK)
    expect(run(0).map((e) => e.item)).toEqual([STAFF, BOOK])
    expect([hands.holds('right'), hands.holds('left')]).toEqual([null, BOOK])
  })

  test('equipping what is in hand, or will be, queues nothing', () => {
    const { hands } = figure([SWORD])
    hands.equip(SWORD)
    expect(hands.busy).toBe(false)
    hands.equip(AXE)
    hands.equip(AXE)
    hands.update(0)
    hands.update(100)
    hands.update(200)
    expect(hands.busy).toBe(false)
    expect(hands.holds('right')).toBe(AXE)
  })

  test('unequip puts both away together; a throw lets go at its moment', () => {
    const { clips, hands, run } = figure([SWORD, BOOK])
    hands.unequip()
    const away = run(0)
    expect(away.map((e) => [e.kind, e.hand])).toEqual([['contact', 'left'], ['contact', 'right']])
    // One step, both hands starting together: each lets go at its own put-away's end of the move.
    expect(away[1]!.at - away[0]!.at).toBeCloseTo(MOTIONS.draw.reach + MOTIONS.draw.move - MOTIONS.quick.reach - MOTIONS.quick.move, 1)
    expect([hands.holds('right'), hands.holds('left')]).toEqual([null, null])
    hands.equip(AXE)
    hands.play(SWINGS.throw)
    const events = run(5)
    const thrown = events.find((e) => e.kind === 'release')!
    expect(thrown.item).toBe(AXE)
    const { seconds, contact } = clips.timesOf(clips.swingOf(SWINGS.throw, 'right'))
    expect(contact).toBeGreaterThan(SWINGS.throw.motion.reach / seconds)
    expect(hands.holds('right')).toBe(null)
  })

  test('a swing told when to land lets go then: the rules lead, the arm follows', () => {
    const { hands, run } = figure([AXE])
    hands.play(SWINGS.throw, 'right', { lands: 0.3 })
    const [thrown] = run(2).filter((e) => e.kind === 'release')
    // The queue starts on the first update, at 2; frames are 1/60 s apart.
    expect(thrown!.at).toBeCloseTo(2.3, 5)
    const slow = figure([AXE])
    slow.hands.play(SWINGS.throw, 'right', { lands: 0.9 })
    expect(slow.run(0).find((e) => e.kind === 'release')!.at).toBeCloseTo(0.9, 5)
  })

  test('an item not carried is an error', () => {
    const { hands } = figure()
    expect(() => hands.equip({ ...SWORD })).toThrow()
  })
})

describe('reaching', () => {
  // The arm as the cast poses it: the upper arm turned down to forward by `raise` in a plane turned in
  // by `turn`, the forearm a further `elbow` and its own lean forward (the grip is before the elbow).
  const TILT = Math.atan2(HAND.z, JOINT.elbow - HAND.y)
  const along = (a: number, turn: number) => [Math.sin(turn) * Math.sin(a), -Math.cos(a), Math.cos(turn) * Math.sin(a)]
  const gripOf = (f: readonly number[], [raise, turn, elbow]: readonly number[]) => {
    const up = along(raise!, turn!)
    const fore = along(raise! + elbow! + TILT, turn!)
    return [-f[0]! + f[2]! * up[0]! + f[3]! * fore[0]!, f[1]! + f[2]! * up[1]! + f[3]! * fore[1]!, f[2]! * up[2]! + f[3]! * fore[2]!]
  }

  for (const [name, f] of [
    ['reference', REACH],
    ['broad and long-armed', armFrameOf({ ...BUILD, girth: 1.3, arms: 1.15, shoulders: 1.2 })],
  ] as const) {
    test(`two-bone IK puts the grip on the target in reach: ${name}`, () => {
      for (const q of [
        [-0.25, 1.0, 0.3],
        [0.1, 0.95, 0.15],
        [-0.15, 1.6, -0.2],
        [-0.3, 1.1, -0.25],
        [0.05, 1.25, 0.4],
        [-0.2, 0.9, 0.02],
      ] as const) {
        const got = gripOf(f, reachFor(q, f))
        // Within a few millimetres: right under the shoulder the arm's plane turns less (any plane nearly reaches there).
        for (let k = 0; k < 3; k++) expect(Math.abs(got[k]! - q[k]!), `${q} ${k}`).toBeLessThan(0.003)
      }
    })
  }

  test('out of reach, the arm points at the target, all but straight', () => {
    const q = [-0.2, 1.4, 1.5] as const
    const [raise, , elbow] = reachFor(q, REACH)
    // The reach stops a millimetre short, so the elbow keeps a little bend and never locks.
    expect(elbow + TILT).toBeLessThan(0.15)
    expect(raise + (elbow + TILT) / 2).toBeCloseTo(Math.atan2(1.5, -(1.4 - REACH[1])), 1)
  })

  test('the hand layer holds an arm in its hold, and a clip leaves the swing to the walk after', () => {
    const clips = new HandClips(4)
    const draw = clips.drawOf(SWORD)
    const arms = { raiseR: 0, inR: 0, elbowR: 0.2, raiseL: 0, inL: 0, elbowL: 0.2 }
    const held = handLayer(arms, [packHand(0, 'ready', 1, 1), 0, 0, 0], REACH, JOINT.hip, 1, 0, clips)
    expect([held.raiseR, held.inR, held.elbowR]).toEqual([0.4, 0.12, 0.75])
    expect(held.looseR).toBeCloseTo(0.15)
    expect([held.raiseL, held.looseL, held.heldR, held.heldL]).toEqual([0, 1, 1, 0])
    // An act that owns the arms (free 0) keeps them its own way.
    expect(handLayer(arms, [packHand(0, 'ready', 1, 1), 0, 0, 0], REACH, JOINT.hip, 0, 0, clips).raiseR).toBe(0)
    // At the socket, the arm reaches the sword's hilt, the swing let go of, the sword not yet in hand.
    const { seconds, contact } = clips.timesOf(draw)
    const at = contact * seconds - 0.001
    const reaching = handLayer(arms, [packHand(draw, 'ready', 0, 1), 0, 0, 0], REACH, JOINT.hip, 1, at, clips)
    expect(reaching.looseR).toBeLessThan(0.01)
    expect(reaching.heldR).toBe(0)
    expect(handLayer(arms, [packHand(draw, 'ready', 0, 1), 0, 0, 0], REACH, JOINT.hip, 1, at + 0.002, clips).heldR).toBe(1)
    const ik = reachFor(SOCKETS.hipL.at, REACH)
    expect(reaching.raiseR).toBeCloseTo(ik[0], 2)
    expect(reaching.inR).toBeCloseTo(ik[1], 2)
  })

  test('handAt is the fist in the world: by the figure\'s scale, heading and place', () => {
    const f = frameOf(BUILD)
    const still = { phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: 0, beat: 0, hip: JOINT.hip, x: 0, y: 0, z: 0, heading: 0, scale: 1 }
    const at = handAt(still, f, 0, null, 'right')
    // Hanging at the right side (-x), about the hips' height.
    expect(at[0]).toBeLessThan(-0.15)
    expect(at[1]).toBeGreaterThan(0.6)
    expect(at[1]).toBeLessThan(0.9)
    // Turned a quarter to face +x and moved, at half the size: the right side is then +z.
    const moved = handAt({ ...still, x: 10, y: 2, z: -4, heading: Math.PI / 2, scale: 0.5 }, f, 0, null, 'right')
    expect(moved[0]).toBeCloseTo(10 + at[2] * 0.5, 5)
    expect(moved[1]).toBeCloseTo(2 + at[1] * 0.5, 5)
    expect(moved[2]).toBeCloseTo(-4 - at[0] * 0.5, 5)
    // Drawing a sword, the hand is at the left hip at the clip's contact.
    const clips = new HandClips(4)
    const draw = clips.drawOf(SWORD)
    const { seconds, contact } = clips.timesOf(draw)
    const reaching = handAt({ ...still, hands: [packHand(draw, 'ready', 0, 1), 0, 0, 0] }, f, contact * seconds, clips, 'right')
    expect(reaching[0]).toBeGreaterThan(0)
  })

  test('handAt takes off the hips\' sink as the shader does: a rider\'s fist is down by the knees\' height (the cart race, 2026-12-17)', () => {
    const f = frameOf(BUILD)
    const rider = { phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: 21, beat: 0, hip: JOINT.hip, x: 0, y: 1, z: 0, heading: 0, scale: 0.9 }
    const limbs = limbsOf(rider, f, 0)
    // The hips dropped from 0.86 m to the knees' 0.48 m: 0.38 m, before the figure's scale.
    expect(limbs.sink).toBeCloseTo(JOINT.hip - JOINT.knee, 5)
    const fist = limbs.capsules[LIMB.foreR]!.b
    expect(handAt(rider, f, 0, null, 'right')[1]).toBeCloseTo(1 + (fist[1] - (JOINT.hip - JOINT.knee)) * 0.9, 5)
    // Walking, the walk's drop of a few centimetres comes off too.
    const walking = limbsOf({ ...rider, act: 0, stride: 0.6, phase: 0.8 }, f, 0)
    expect(walking.sink).toBeGreaterThan(0.005)
    expect(walking.sink).toBeLessThan(0.08)
  })

  test('a two-handed hold takes the left arm too', () => {
    const held = handLayer({ raiseR: 0, inR: 0, elbowR: 0, raiseL: 0, inL: 0, elbowL: 0 }, [packHand(0, 'both', 4, 4), 0, 0, 0], REACH, JOINT.hip, 1, 0, null)
    expect(held.raiseL).toBeCloseTo(0.55)
    expect(held.looseL).toBe(0)
  })
})

describe('carried things', () => {
  // A blade's box, its middle at the right hand's grip.
  const blade = () => new BoxGeometry(0.03, 0.6, 0.03).translate(-HAND.x, HAND.y, HAND.z)
  const pieces: FigurePiece[] = [
    { geometry: blade(), bone: BONE.armR, colour: 'metal', held: true },
    { geometry: blade(), bone: BONE.armR, colour: 'metal', held: true, stance: 'levelled' },
  ]

  test('a thing is twice: as held in its hand, and stowed on the torso at its socket', () => {
    // The box hangs straight down from the grip and up above it: an axis of 0.
    const out = carried(pieces, { ...SWORD, axis: 0 }, 2)
    expect(out.filter((p) => p.item?.copy === 'right')).toHaveLength(2)
    const stowed = out.filter((p) => p.item?.copy === 'stowed')
    // A pole's levelled stance is never stowed.
    expect(stowed).toHaveLength(1)
    expect(stowed[0]!.bone).toBe(BONE.torso)
    expect(stowed[0]!.held).toBeUndefined()
    // Its grip is at the socket: the box's middle moved there, and its long axis turned down and back.
    stowed[0]!.geometry.computeBoundingBox()
    const box = stowed[0]!.geometry.boundingBox!
    const middle = box.getCenter(new Vector3())
    expect(middle.toArray().map((v) => +v.toFixed(5))).toEqual([...SOCKETS.hipL.at])
    expect(box.max.y - box.min.y).toBeGreaterThan(0.4)
    expect(itemCode(2, 'stowed')).toBe(ITEM_SHOW + 8)
    // The held copies are the pieces as given, untouched.
    expect(out[0]!.geometry).toBe(pieces[0]!.geometry)
  })

  test('a sheathed metre of blade clears the legs of every build at every pace, a sprint too', () => {
    // A longsword's scabbard, 3 cm thick, from 8 cm above the grip to a metre below it, held 30
    // degrees below forward (Ensonya's blades). A slender long-legged build and a short, broad,
    // paunchy one: the thigh swung back in a sprint and the broad hip are each the worst case.
    const BLADE = new BoxGeometry(0.03, 1.08, 0.03, 1, 27, 1).translate(0, -0.46, 0).rotateX(-1.05).translate(-HAND.x, HAND.y, HAND.z)
    const stowed = carried([{ geometry: BLADE, bone: BONE.armR, colour: 'metal', held: true }], SWORD, 0).find((p) => p.item?.copy === 'stowed')!
    const local = stowed.geometry.getAttribute('position')
    const builds = [BUILD, { ...BUILD, legs: 1.06, girth: 0.86 }, { ...BUILD, legs: 0.76, shoulders: 1.12, girth: 1.3, belly: 1 }]
    let least = Infinity
    for (const b of builds) {
      const hip = heightsOf(b).hip
      const f = frameOf(b)
      const out = [0, 0, 0]
      const points: number[][] = []
      for (let i = 0; i < local.count; i++) {
        deform(b, BONE.torso, local.getX(i), local.getY(i), local.getZ(i), out)
        points.push([out[0]!, out[1]! - hip, out[2]!])
      }
      for (const stride of [0, 0.6, 0.9, 1.4])
        for (let phase = 0; phase < Math.PI * 2; phase += 0.1) {
          const { torso: T, capsules } = limbsOf({ phase, stride, armR: 0, armL: 0, turn: 0, act: 0, beat: 0, hip }, f, 0)
          for (const [x, y, z] of points as [number, number, number][]) {
            const p = new Vector3(T[0]! * x + T[1]! * y + T[2]! * z, T[3]! * x + T[4]! * y + T[5]! * z + hip, T[6]! * x + T[7]! * y + T[8]! * z)
            for (const k of [LIMB.thighR, LIMB.shinR, LIMB.thighL, LIMB.shinL]) {
              const c = capsules[k]!
              const a = new Vector3(...c.a)
              const ab = new Vector3(...c.b).sub(a)
              const t = Math.min(1, Math.max(0, p.clone().sub(a).dot(ab) / ab.lengthSq()))
              least = Math.min(least, p.distanceTo(a.addScaledVector(ab, t)) - c.radius)
            }
          }
        }
    }
    // Centimetres of air between the scabbard's skin and the nearest leg.
    expect(least).toBeGreaterThan(0.02)
  })

  test('an index that does not fit a hand\'s pack is an error', () => {
    expect(() => carried(pieces, SWORD, 15)).toThrow()
  })
})
