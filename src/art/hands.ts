import { DataTexture, FloatType, Matrix4, RGBAFormat } from 'three'
import { BONE, deform, HAND, ITEM_SHOW, JOINT, type Build, type FigurePiece } from './figure'

/**
 * Hands: what a figure carries, where it rides when put away, and how it is drawn, put away, thrown or
 * swung, layered over whatever the legs and the act are doing (`docs/modules/art.md`, "Hands"; the
 * research is `docs/research/2026-12-17-animation-foundation.md`, sections 5 and 6).
 *
 * - **Sockets** (`SOCKETS`): fixed places on the body where a thing rides: a hip scabbard each side, a
 *   belt each side, the back. The hands are the other two.
 * - **Equipment** (`Equipment`): an item as data: one hand or two, which hand, its socket, how far it
 *   is pulled out, which way it points in the hand, how it is held, and its draw and put-away motions.
 * - **Clips** (`HandClips`): a hand's motion as two grip targets and their times, played in the cast's
 *   vertex shader on the stage clock and solved by two-bone IK for each body, so a dwarf reaches a
 *   dwarf's hip. The item changes place (socket to hand) at the clip's contact, on the GPU.
 * - **The queue** (`Hands`): `equip(item)` frees what must be freed first, then draws; `unequip()`
 *   puts away; `play(swing)` throws or strikes. It writes a figure's row when a step starts, and only then.
 *
 * Everything is in the right hand's frame (a person facing +z, the right arm at -x) and mirrored for
 * the left: a left-hand item's targets have their x negated.
 */

export type Hand = 'right' | 'left'
export type Vec3 = readonly [number, number, number]

/**
 * Where a thing rides when it is not in hand, in the reference body (`figure.ts`): `at`, where its
 * grip sits; `turn`, about x then z (radians), how it lies once its long axis has been turned straight
 * down (positive z swings its lower end toward +x, the figure's left); `out`, the way a hand pulls it
 * out (a unit vector), for the right hand. The left hand's pull is mirrored.
 */
export const SOCKETS = {
  /**
   * A scabbard on the left hip, the hilt forward and the blade down and back: a right-handed sword's.
   * Outside the hip and splayed out from the leg (0.3 rad), 0.7 rad back: a metre of blade then
   * clears the thighs and shins of a long-legged build and a short, broad one at every pace up to a
   * sprint, by 4 cm (`test/hands.test.ts`). Nearer the body it cut through the leg in mid-stride.
   */
  hipL: { at: [0.2, 0.96, 0.02], turn: [0.7, 0.3], out: [-0.4, 0.6, 0.69] },
  hipR: { at: [-0.2, 0.96, 0.02], turn: [0.7, -0.3], out: [0.4, 0.6, 0.69] },
  /** Hung at the belt on the hip's side, flat to it: a book, a wand, a mace by its loop. */
  beltL: { at: [0.205, 0.9, 0.02], turn: [0.1, 0.05], out: [-0.15, 0.6, 0.79] },
  beltR: { at: [-0.205, 0.9, 0.02], turn: [0.1, -0.05], out: [0.15, 0.6, 0.79] },
  /** Across the back, the grip behind the right shoulder and the long end down to the left hip. */
  back: { at: [-0.17, 1.28, -0.17], turn: [0.1, 0.45], out: [0.05, 0.95, 0.3] },
} as const satisfies Record<string, { readonly at: Vec3; readonly turn: readonly [number, number]; readonly out: Vec3 }>
export type Socket = keyof typeof SOCKETS

/**
 * How a thing is held while the hand is otherwise free (walking, standing): the arm's raise, turn in
 * and elbow (radians), and how much of the walk's swing it keeps. `both`: a two-handed thing held
 * across the body, the left hand on it too. An act that owns the arms (a thrust, a guard) poses them
 * its own way with the thing in hand.
 */
export const HOLDS = {
  none: { arm: [0, 0, 0], swing: 1 },
  carry: { arm: [0.05, 0, 0.15], swing: 0.6 },
  ready: { arm: [0.4, 0.12, 0.75], swing: 0.15 },
  both: { arm: [0.45, 0.4, 1.05], swing: 0 },
  chest: { arm: [0.3, 0.25, 0.85], swing: 0 },
} as const satisfies Record<string, { readonly arm: Vec3; readonly swing: number }>
export type Hold = keyof typeof HOLDS
const HOLD_NAMES = Object.keys(HOLDS) as Hold[]
/** The left arm's own pose for a two-handed hold, its hand on the haft above the right's. */
const BOTH_LEFT: Vec3 = [0.55, 0.45, 1.15]

/**
 * A motion's three spans, seconds: reaching to where the hand takes hold, moving with it, and settling
 * into the pose after. A draw reaches the socket, takes the thing there, and pulls it out; a put-away
 * brings it to the socket's mouth, pushes it in and lets go there.
 */
export interface Motion {
  readonly reach: number
  readonly move: number
  readonly settle: number
}
export const MOTIONS = {
  quick: { reach: 0.22, move: 0.18, settle: 0.22 },
  draw: { reach: 0.3, move: 0.25, settle: 0.3 },
  heavy: { reach: 0.45, move: 0.4, settle: 0.4 },
} as const satisfies Record<string, Motion>

/** An item as a figure carries it: the data the queue and the clips need. */
export interface Equipment {
  /** One hand, or two (held in the right, the left joining it). */
  readonly hands: 1 | 2
  readonly hand: Hand
  readonly stow: Socket
  /** How far a draw pulls it before it is clear, metres. */
  readonly size: number
  /** Which way its long axis points from the grip as held at rest, radians from straight down toward forward: a blade 30 degrees below forward is 1.05, an upright staff pi, a book 0. */
  readonly axis: number
  readonly hold: Hold
  readonly draw: Motion
  readonly put: Motion
}

/**
 * A one-shot motion of the hand over what it holds: from `from` to `to` (right-hand frame, reference
 * metres), the moment it lets go or lands (`at`, a share of the motion), and whether the thing leaves
 * the hand there (a throw) or stays (a strike).
 */
export interface Swing {
  readonly from: Vec3
  readonly to: Vec3
  readonly motion: Motion
  readonly at: number
  readonly lets: boolean
}
export const SWINGS = {
  /** Wound back over the shoulder and flung forward and up, let go two thirds of the way. */
  throw: { from: [-0.28, 1.62, -0.22], to: [-0.08, 1.5, 0.52], motion: { reach: 0.35, move: 0.16, settle: 0.35 }, at: 0.62, lets: true },
  /** Drawn back to the hip and driven out ahead at chest height: a lance, a pole, a spear. */
  strike: { from: [-0.24, 1.02, -0.12], to: [-0.1, 1.24, 0.58], motion: { reach: 0.3, move: 0.12, settle: 0.4 }, at: 0.9, lets: false },
} as const satisfies Record<string, Swing>

/** The reference arm, from `figure.ts`: the right shoulder's joint, the elbow's height and the grip. */
const SHOULDER: Vec3 = [-JOINT.shoulderX, JOINT.shoulder, 0]
const GRIP: Vec3 = [-HAND.x, HAND.y, HAND.z]
/** The forearm's lean forward at rest from the elbow to the grip, radians: the grip is before the elbow. */
const TILT = Math.atan2(HAND.z, JOINT.elbow - HAND.y)

/**
 * A figure's arm frame, built, for `Actor.reach`: the shoulder's distance out from the middle and its
 * height, the upper arm's length, and the forearm's from the elbow to the grip.
 */
export function armFrameOf(b: Build): [shoulderX: number, shoulderY: number, upper: number, fore: number] {
  const at = (x: number, y: number, z: number) => {
    const out = [0, 0, 0]
    deform(b, BONE.armR, x, y, z, out)
    return out
  }
  const shoulder = at(SHOULDER[0], SHOULDER[1], 0)
  const elbow = at(SHOULDER[0], JOINT.elbow, 0)
  const grip = at(GRIP[0], GRIP[1], GRIP[2])
  return [-shoulder[0]!, shoulder[1]!, shoulder[1]! - elbow[1]!, Math.hypot(elbow[1]! - grip[1]!, grip[2]!)]
}
/** The reference body's arm frame: an actor's `reach` until a game gives its own. */
export const REACH = armFrameOf({ legs: 1, torso: 1, girth: 1, shoulders: 1, hips: 1, head: 1, arms: 1, belly: 0 })

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/**
 * Two-bone IK for the right arm as the cast poses it (a raise forward about x, a turn in about the
 * vertical, the elbow's bend forward in the same plane): the raise, turn and elbow that put the grip
 * at `q` (right-hand frame, the figure's own space, built) for an arm frame `f` (`armFrameOf`). The
 * arm's plane holds the shoulder and the target and faces forward, so a target behind is reached with
 * the arm swung back; it turns less as the target comes over or under the shoulder, where any plane
 * reaches it. A target out of reach is reached toward. `GLSL` is the same.
 */
export function reachFor(q: Vec3, f: readonly number[]): [raise: number, turn: number, elbow: number] {
  const dx = q[0] + f[0]!
  const dy = q[1] - f[1]!
  const dz = q[2]
  const h = Math.hypot(dx, dz)
  const side = dz < 0 ? -1 : 1
  const turn = Math.atan2(side * dx, Math.abs(dz) + 1e-5) * smoothstep(0.02, 0.12, h)
  const u = dx * Math.sin(turn) + dz * Math.cos(turn)
  const a = f[2]!
  const b = f[3]!
  const l = Math.min(a + b - 0.001, Math.max(Math.abs(a - b) + 0.001, Math.hypot(u, dy)))
  let phi = Math.atan2(u, -dy)
  // Up and behind the shoulder is reached over the top, not round the back.
  if (phi < -Math.PI / 2) phi += 2 * Math.PI
  const shoulder = Math.acos(Math.min(1, Math.max(-1, (a * a + l * l - b * b) / (2 * a * l))))
  const elbow = Math.PI - Math.acos(Math.min(1, Math.max(-1, (a * a + b * b - l * l) / (2 * a * b)))) - TILT
  return [phi - shoulder, turn, elbow]
}

/** A reference point (right-hand frame) moved to a figure's build, from its hips' height and arm frame. */
export function builtPoint(p: Vec3, hip: number, f: readonly number[]): Vec3 {
  const wide = f[0]! / JOINT.shoulderX
  const y = p[1] < JOINT.hip ? (p[1] * hip) / JOINT.hip : hip + ((p[1] - JOINT.hip) * (f[1]! - hip)) / (JOINT.shoulder - JOINT.hip)
  return [p[0] * wide, y, p[2] * wide]
}

/** A socket for a hand: its grip, pull and turn in that hand's (mirrored for the left) right-hand frame. */
function socketFor(socket: Socket, hand: Hand): { at: Vec3; out: Vec3; turn: readonly [number, number] } {
  const s = SOCKETS[socket]
  return hand === 'right' ? s : { at: [-s.at[0], s.at[1], s.at[2]], out: [-s.out[0], s.out[1], s.out[2]], turn: [s.turn[0], -s.turn[1]] }
}

/** Where a thing's long axis points once stowed (right-hand frame): straight down, turned by the socket. */
function stowedAxis(turn: readonly [number, number]): Vec3 {
  // (0, -1, 0) turned about x by the first (back), then about z by the second (out).
  return [Math.cos(turn[0]) * Math.sin(turn[1]), -Math.cos(turn[0]) * Math.cos(turn[1]), -Math.sin(turn[0])]
}

/**
 * The clips a cast plays, three texels each in a float texture (`uHandClips`): the first grip target
 * and the time it is reached (a share of the clip), the second and the time it is reached, and the
 * contact (when the thing changes place), the clip's seconds, and the wrist's turn at each target.
 * Clip 0 is none. A clip is made once per item and hand and reused by every figure.
 */
export class HandClips {
  readonly texture: DataTexture
  /** The clips' numbers, for the CPU copies (`limbsOf`, `handAt`). */
  readonly data: Float32Array
  private readonly made = new Map<string, number>()
  private count = 1

  constructor(readonly capacity = 64) {
    this.data = new Float32Array(capacity * 3 * 4)
    this.texture = new DataTexture(this.data, 3, capacity, RGBAFormat, FloatType)
    this.texture.needsUpdate = true
  }

  /** The clip drawing `e` from its socket into its hand. */
  drawOf(e: Equipment): number {
    return this.of(`draw:${keyOf(e)}`, () => {
      const s = socketFor(e.stow, e.hand)
      const pulled = add(s.at, s.out, Math.min(e.size, 0.55))
      return { from: s.at, to: pulled, motion: e.draw, contact: 'from', wrist: [wristAt(s, e), 0] }
    })
  }

  /** The clip putting `e` away from its hand into its socket. */
  putOf(e: Equipment): number {
    return this.of(`put:${keyOf(e)}`, () => {
      const s = socketFor(e.stow, e.hand)
      const mouth = add(s.at, s.out, Math.min(e.size, 0.55))
      return { from: mouth, to: s.at, motion: e.put, contact: 'to', wrist: [0, wristAt(s, e)] }
    })
  }

  /**
   * A one-shot swing in a hand (`SWINGS`). With `lands`, seconds, its reach and move are stretched or
   * shrunk alike so its moment (the release of a throw, a strike's blow) falls that long after it
   * starts: a game whose rules own the timing (a fixed-step sim's windup) leads, the arm follows.
   * One clip each hundredth of a second asked for.
   */
  swingOf(swing: Swing, hand: Hand, lands?: number): number {
    const m = swing.motion
    const k = lands && lands > 0 ? Math.round(lands * 100) / 100 / (m.reach + swing.at * m.move) : 1
    const motion = { reach: m.reach * k, move: m.move * k, settle: m.settle }
    return this.of(`swing:${swing.from.join()}:${swing.to.join()}:${hand}:${k.toFixed(4)}`, () => ({ from: mirrored(swing.from, hand), to: mirrored(swing.to, hand), motion, contact: swing.at, wrist: [0, 0] }))
  }

  /** A clip's seconds and contact (a share of it). */
  timesOf(clip: number): { readonly seconds: number; readonly contact: number } {
    return { seconds: this.data[clip * 12 + 9]!, contact: this.data[clip * 12 + 8]! }
  }

  private of(key: string, make: () => { from: Vec3; to: Vec3; motion: Motion; contact: 'from' | 'to' | number; wrist: readonly [number, number] }): number {
    const known = this.made.get(key)
    if (known !== undefined) return known
    if (this.count >= this.capacity) throw new Error(`HandClips: more than ${this.capacity - 1} clips`)
    const id = this.count++
    const c = make()
    const seconds = c.motion.reach + c.motion.move + c.motion.settle
    const t1 = c.motion.reach / seconds
    const t2 = (c.motion.reach + c.motion.move) / seconds
    const contact = c.contact === 'from' ? t1 : c.contact === 'to' ? t2 : mix(t1, t2, c.contact)
    // Back to the clip's own reference, right-hand frame: the item's hand is already folded into `from` and `to`.
    this.data.set([...c.from, t1, ...c.to, t2, contact, seconds, ...c.wrist], id * 12)
    this.made.set(key, id)
    this.texture.needsUpdate = true
    return id
  }
}

const keyOf = (e: Equipment) => `${e.hand}:${e.stow}:${e.size}:${e.axis}:${e.draw.reach},${e.draw.move},${e.draw.settle}:${e.put.reach},${e.put.move},${e.put.settle}`
const add = (a: Vec3, d: Vec3, k: number): Vec3 => [a[0] + d[0] * k, a[1] + d[1] * k, a[2] + d[2] * k]
const mirrored = (p: Vec3, hand: Hand): Vec3 => (hand === 'right' ? p : [-p[0], p[1], p[2]])

/**
 * The wrist's turn at the socket: what lays the thing in the hand along its stowed line, in the arm's
 * plane, as the reference body reaches the socket. Eased to nothing as it is pulled clear (a draw), or
 * from nothing as it goes in (a put-away), so the blade leaves and enters the scabbard along it.
 */
function wristAt(s: { at: Vec3; turn: readonly [number, number] }, e: Equipment): number {
  const [raise, turn, elbow] = reachFor(builtPoint(s.at, JOINT.hip, REACH), REACH)
  const d = stowedAxis(s.turn)
  const forward = d[0] * Math.sin(turn) + d[2] * Math.cos(turn)
  return wrap(Math.atan2(forward, -d[1]) - (raise + elbow + e.axis))
}

/**
 * Pack a hand's state for its row (`Actor.hands`): the clip playing (0 none), the hold, and the item
 * in the hand before the clip's contact and after it (an index in the figure's carried items plus 1;
 * 0 empty). The shader takes it apart (`handDecode`).
 */
export const packHand = (clip: number, hold: Hold, before: number, after: number): number => ((clip * 8 + HOLD_NAMES.indexOf(hold)) * 16 + before) * 16 + after

/** A held item's copies are told apart by `FigurePiece.item` (`figure.ts`): its index and where the copy is. */
export type Copy = 'stowed' | Hand
const COPY: Readonly<Record<Copy, number>> = { stowed: 0, right: 1, left: 2 }
/** The `aShow` code of a carried item's copy: over `ITEM_SHOW`, so a show bit never reads it (`figure.ts`). */
export const itemCode = (index: number, copy: Copy): number => ITEM_SHOW + index * 4 + COPY[copy]

/**
 * A carried item's pieces twice: as held (the pieces as given, built at the hand's grip and `held`)
 * and as stowed (the same moved onto its socket and the torso), each tagged so the cast shows one or
 * the other by the hands' state. `index` is the item's place in the figure's carried list, under 16.
 * A pole's two stances are kept in hand; stowed, only its `rest` one.
 */
export function carried(pieces: readonly FigurePiece[], e: Equipment, index: number): FigurePiece[] {
  if (index < 0 || index > 14) throw new Error('carried: an item index from 0 to 14')
  const s = SOCKETS[e.stow]
  const grip: Vec3 = mirrored(GRIP, e.hand)
  // From the hand's grip, the long axis turned straight down, laid as the socket lays it, at its place.
  const m = new Matrix4()
    .makeTranslation(s.at[0], s.at[1], s.at[2])
    .multiply(new Matrix4().makeRotationZ(s.turn[1]))
    .multiply(new Matrix4().makeRotationX(s.turn[0] + e.axis))
    .multiply(new Matrix4().makeTranslation(-grip[0], -grip[1], -grip[2]))
  const held = pieces.map((p) => ({ ...p, item: { index, copy: e.hand } }))
  const stowed = pieces
    .filter((p) => p.stance !== 'levelled')
    .map(({ stance: _s, held: _h, bend: _b, pivot: _p, ...p }) => ({ ...p, geometry: p.geometry.clone().applyMatrix4(m), bone: BONE.torso, item: { index, copy: 'stowed' as const } }))
  return [...held, ...stowed]
}

/** What `Hands.update` reports: a thing changing place, or let go of by a throw. */
export interface HandEvent {
  readonly kind: 'contact' | 'release'
  readonly hand: Hand
  readonly item: Equipment | null
  /** Stage seconds it happens at. */
  readonly at: number
}

interface Step {
  readonly hand: Hand
  readonly clip: number
  readonly hold: Hold
  readonly before: number
  readonly after: number
  readonly kind: 'contact' | 'release' | null
  readonly item: Equipment | null
}

/**
 * A figure's hands: what each holds, and a queue of steps that change it, each step one or both hands
 * playing a clip at once. `equip` puts away what must go first (what is in the item's hand, or a
 * two-handed thing, or both hands' for a two-handed item) and then draws; a one-handed thing in the
 * other hand stays, so a sword and a book are held together. Call `update` each frame with the stage
 * clock: it writes the actor's `hands` as a step starts and ends, and returns what happened since.
 */
export class Hands {
  /** What each hand holds once every queued step is done: an index into `items` plus 1, or 0. */
  private readonly planned: [right: number, left: number] = [0, 0]
  private readonly now: [right: number, left: number] = [0, 0]
  private readonly queue: Step[][] = []
  private playing: { readonly steps: readonly Step[]; readonly start: number; readonly end: number; reported: boolean[] } | null = null

  constructor(
    private readonly actor: { hands: [number, number, number, number] },
    private readonly clips: HandClips,
    /** Everything the figure carries, in the order its copies were tagged (`carried`). */
    readonly items: readonly Equipment[],
    /** What is in hand at the start: items from the list, each in its own hand. */
    holding: readonly Equipment[] = [],
  ) {
    for (const e of holding) {
      const k = this.indexOf(e)
      this.planned[side(e.hand)] = this.now[side(e.hand)] = k
    }
    this.write(Number.NEGATIVE_INFINITY)
  }

  /** What a hand holds now, or will once the queue is done (`planned`). */
  holds(hand: Hand, planned = false): Equipment | null {
    const k = (planned ? this.planned : this.now)[side(hand)]
    return k ? this.items[k - 1]! : null
  }

  /** Whether anything is playing or queued. */
  get busy(): boolean {
    return this.playing !== null || this.queue.length > 0
  }

  /** Takes `e` in hand, putting away first only what must go. Nothing if it is already in hand once the queue is done. */
  equip(e: Equipment): void {
    const k = this.indexOf(e)
    const h = side(e.hand)
    if (this.planned[h] === k) return
    const away: Step[] = []
    const putAway = (hand: Hand) => {
      const j = this.planned[side(hand)]!
      if (!j) return
      const item = this.items[j - 1]!
      away.push({ hand, clip: this.clips.putOf(item), hold: item.hold, before: j, after: 0, kind: 'contact', item })
      this.planned[side(hand)] = 0
    }
    const right = this.holds('right', true)
    if (e.hands === 2) {
      putAway('right')
      putAway('left')
    } else {
      putAway(e.hand)
      // A two-handed thing in the right hand takes the left as well.
      if (right?.hands === 2) putAway('right')
    }
    if (away.length) this.queue.push(away)
    this.queue.push([{ hand: e.hand, clip: this.clips.drawOf(e), hold: e.hold, before: 0, after: k, kind: 'contact', item: e }])
    this.planned[h] = k
  }

  /** Puts away what a hand holds (both, if none is named). */
  unequip(hand?: Hand): void {
    const steps: Step[] = []
    for (const h of hand ? [hand] : (['right', 'left'] as const)) {
      const j = this.planned[side(h)]!
      if (!j) continue
      const item = this.items[j - 1]!
      steps.push({ hand: h, clip: this.clips.putOf(item), hold: item.hold, before: j, after: 0, kind: 'contact', item })
      this.planned[side(h)] = 0
    }
    if (steps.length) this.queue.push(steps)
  }

  /**
   * A one-shot swing in a hand over what it holds; a throw lets the thing go at its moment. `lands`:
   * that moment this many seconds after the step starts (`HandClips.swingOf`); the step starts at the
   * next `update` if the hands are still, after what is queued if not (check `busy`).
   */
  play(swing: Swing, hand: Hand = 'right', options: { readonly lands?: number } = {}): void {
    const j = this.planned[side(hand)]!
    const item = j ? this.items[j - 1]! : null
    const after = swing.lets ? 0 : j
    this.queue.push([{ hand, clip: this.clips.swingOf(swing, hand, options.lands), hold: item?.hold ?? 'none', before: j, after, kind: swing.lets ? 'release' : null, item }])
    this.planned[side(hand)] = after
  }

  /** Moves the queue on to stage time `now`: starts the next step when the last ends, and reports what happened. */
  update(now: number): HandEvent[] {
    const events: HandEvent[] = []
    // A step queued while the hands were still starts now; one following another, where it ended.
    let from = now
    for (;;) {
      const p = this.playing
      if (p) {
        p.steps.forEach((s, i) => {
          const { contact, seconds } = this.clips.timesOf(s.clip)
          const at = p.start + contact * seconds
          if (!p.reported[i] && s.kind && now >= at) {
            p.reported[i] = true
            events.push({ kind: s.kind, hand: s.hand, item: s.item, at })
          }
        })
        if (now < p.end) return events
        for (const s of p.steps) this.now[side(s.hand)] = s.after
        this.playing = null
        from = p.end
        this.write(p.end)
      }
      const next = this.queue.shift()
      if (!next) return events
      const end = from + Math.max(...next.map((s) => this.clips.timesOf(s.clip).seconds))
      this.playing = { steps: next, start: from, end, reported: next.map(() => false) }
      for (const s of next) this.now[side(s.hand)] = s.before
      this.write(from)
    }
  }

  private indexOf(e: Equipment): number {
    const k = this.items.indexOf(e)
    if (k < 0) throw new Error('Hands: an item the figure does not carry')
    return k + 1
  }

  /** Writes both hands' packs: a playing step's clip, or the hold of what is in hand. */
  private write(start: number): void {
    const h = this.actor.hands
    for (const hand of ['right', 'left'] as const) {
      const step = this.playing?.steps.find((s) => s.hand === hand)
      const k = this.now[side(hand)]!
      const item = k ? this.items[k - 1]! : null
      const pack = step ? packHand(step.clip, step.hold, step.before, step.after) : packHand(0, item?.hold ?? 'none', k, k)
      h[side(hand) * 2] = pack
      h[side(hand) * 2 + 1] = step ? start : 0
    }
  }
}

const side = (hand: Hand): 0 | 1 => (hand === 'right' ? 0 : 1)

/** The arms as the act and the gait leave them: each one's raise, turn in and elbow (the cast's names). */
export interface Arms {
  raiseR: number
  inR: number
  elbowR: number
  raiseL: number
  inL: number
  elbowL: number
}

/**
 * What the hand layer leaves: the arms, each one's share of the walk's swing, its wrist's turn, and
 * what it holds now (an item's index plus 1, or 0).
 */
export interface ArmsHeld extends Arms {
  looseR: number
  looseL: number
  wristR: number
  wristL: number
  heldR: number
  heldL: number
}

/** A hand now: its clip's time (0 to 1, or -1 when none plays), what it holds, its clip's weight and its wrist's turn (`handNow`). */
function handNow(pack: number, start: number, time: number, c: Float32Array | undefined): [t: number, held: number, weight: number, wrist: number] {
  const d = decode(pack)
  if (d.clip < 1 || !c) return [-1, d.after, 0, 0]
  const o = d.clip * 12
  const t = (time - start) / c[o + 9]!
  if (t < 0 || t >= 1) return [-1, d.after, 0, 0]
  const t1 = c[o + 3]!
  const t2 = c[o + 7]!
  return [t, t < c[o + 8]! ? d.before : d.after, smoothstep(0, t1, t) * (1 - smoothstep(t2, 1, t)), mix(c[o + 10]!, c[o + 11]!, smoothstep(t1, t2, t))]
}

/** An arm taken toward its hold's pose by `k`, then toward its clip's reach by the clip's weight (`handArm`). */
function handArm(arm: Vec3, pack: number, now: readonly number[], hold: number, k: number, left: boolean, hip: number, f: readonly number[], c: Float32Array | undefined): [number, number, number, number] {
  let [raise, turn, elbow] = arm
  let loose = 1
  if (hold > 0) {
    const pose = left && hold === 3 ? BOTH_LEFT : HOLDS[HOLD_NAMES[hold]!].arm
    raise = mix(raise, pose[0], k)
    turn = mix(turn, pose[1], k)
    elbow = mix(elbow, pose[2], k)
    loose = mix(1, HOLDS[HOLD_NAMES[hold]!].swing, k)
  }
  const w = now[2]!
  if (w > 0 && c) {
    const o = decode(pack).clip * 12
    const s = smoothstep(c[o + 3]!, c[o + 7]!, now[0]!)
    const q: Vec3 = [mix(c[o]!, c[o + 4]!, s), mix(c[o + 1]!, c[o + 5]!, s), mix(c[o + 2]!, c[o + 6]!, s)]
    const ik = reachFor(builtPoint(q, hip, f), f)
    raise = mix(raise, ik[0], w)
    turn = mix(turn, ik[1], w)
    elbow = mix(elbow, ik[2], w)
    loose *= 1 - w
  }
  return [raise, turn, elbow, loose]
}

/**
 * The hand layer on the CPU, as `HANDS_GLSL` does it in the cast (`test/limbs.test.ts` holds them
 * equal): each arm taken toward the pose its held thing is held in, as far as the act leaves the
 * arms free (`free`, 0 where it owns them), then toward its clip's reach; the left joins a two-handed
 * hold in the right as the right's reach lets go. `hands` and `reach` are the actor's, `hip` its hips'
 * height, `time` the stage clock.
 */
export function handLayer(arms: Arms, hands: readonly number[], reach: readonly number[], hip: number, free: number, time: number, clips: HandClips | null): ArmsHeld {
  const c = clips?.data
  const nowR = handNow(hands[0]!, hands[1]!, time, c)
  const nowL = handNow(hands[2]!, hands[3]!, time, c)
  const holdR = nowR[1] > 0 ? decode(hands[0]!).hold : 0
  const both = holdR === 3 ? 1 - nowR[2] : 0
  const holdL = nowL[1] > 0 ? decode(hands[2]!).hold : both > 0 ? 3 : 0
  const r = handArm([arms.raiseR, arms.inR, arms.elbowR], hands[0]!, nowR, holdR, free, false, hip, reach, c)
  const l = handArm([arms.raiseL, arms.inL, arms.elbowL], hands[2]!, nowL, holdL, free * (nowL[1] > 0 ? 1 : both), true, hip, reach, c)
  return {
    raiseR: r[0], inR: r[1], elbowR: r[2], looseR: r[3],
    raiseL: l[0], inL: l[1], elbowL: l[2], looseL: l[3],
    wristR: nowR[3], wristL: nowL[3], heldR: nowR[1], heldL: nowL[1],
  }
}

const decode = (pack: number) => {
  const after = pack % 16
  let q = Math.floor(pack / 16)
  const before = q % 16
  q = Math.floor(q / 16)
  return { clip: Math.floor(q / 8), hold: q % 8, before, after }
}

const f = (v: number) => {
  const s = v.toFixed(5)
  return s.includes('.') ? s : `${s}.0`
}

/**
 * The hand layer in GLSL, for the cast's head: `handReach` (the IK), `handBuilt`, `handNow` (a hand's
 * clip time, what it holds, the clip's weight, the wrist) and `handArm` (an arm's pose and swing).
 * Reads `uTime` and the clips' texture, `uHandClips`. The pose that calls them is the cast's.
 */
export const HANDS_GLSL = /* glsl */ `
  // hands.ts: begin
  vec4 handDecode(float pack) {
    float after = mod(pack, 16.0);
    float q = floor(pack / 16.0);
    float before = mod(q, 16.0);
    q = floor(q / 16.0);
    return vec4(floor(q / 8.0), mod(q, 8.0), before, after);
  }
  vec3 handReach(vec3 q, vec4 f) {
    float dx = q.x + f.x, dy = q.y - f.y, dz = q.z;
    float h = length(vec2(dx, dz));
    float side = dz < 0.0 ? -1.0 : 1.0;
    float turn = atan(side * dx, abs(dz) + 0.00001) * smoothstep(0.02, 0.12, h);
    float u = dx * sin(turn) + dz * cos(turn);
    float l = clamp(length(vec2(u, dy)), abs(f.z - f.w) + 0.001, f.z + f.w - 0.001);
    float phi = atan(u, -dy);
    if (phi < -1.5707963) phi += 6.2831853;
    float shoulder = acos(clamp((f.z * f.z + l * l - f.w * f.w) / (2.0 * f.z * l), -1.0, 1.0));
    float elbow = 3.1415927 - acos(clamp((f.z * f.z + f.w * f.w - l * l) / (2.0 * f.z * f.w), -1.0, 1.0)) - ${f(TILT)};
    return vec3(phi - shoulder, turn, elbow);
  }
  vec3 handBuilt(vec3 p, float hip, vec4 f) {
    float wide = f.x / ${f(JOINT.shoulderX)};
    float y = p.y < ${f(JOINT.hip)} ? p.y * hip / ${f(JOINT.hip)} : hip + (p.y - ${f(JOINT.hip)}) * (f.y - hip) / ${f(JOINT.shoulder - JOINT.hip)};
    return vec3(p.x * wide, y, p.z * wide);
  }
  // A hand now: its clip's time (0 to 1, or -1 when none plays), what it holds (before the clip's
  // contact, after it), the clip's weight and the wrist's turn.
  vec4 handNow(float pack, float start) {
    vec4 d = handDecode(pack);
    if (d.x < 0.5) return vec4(-1.0, d.w, 0.0, 0.0);
    int clip = int(d.x + 0.5);
    vec4 a = texelFetch(uHandClips, ivec2(0, clip), 0);
    vec4 b = texelFetch(uHandClips, ivec2(1, clip), 0);
    vec4 head = texelFetch(uHandClips, ivec2(2, clip), 0);
    float t = (uTime - start) / head.y;
    if (t < 0.0 || t >= 1.0) return vec4(-1.0, d.w, 0.0, 0.0);
    return vec4(t, t < head.x ? d.z : d.w, smoothstep(0.0, a.w, t) * (1.0 - smoothstep(b.w, 1.0, t)), mix(head.z, head.w, smoothstep(a.w, b.w, t)));
  }
  // An arm's raise, turn in, elbow and share of the walk's swing: the pose the act and the gait left,
  // taken toward its hold's by k, then toward its clip's reach by the clip's weight.
  vec4 handArm(vec3 arm, float pack, vec4 now, float hold, float k, bool left, float hip, vec4 f) {
    float loose = 1.0;
    if (hold > 0.5) {
      vec3 pose = left && hold > 2.5 && hold < 3.5 ? vec3(${BOTH_LEFT.map(f).join(', ')}) : ${HOLD_NAMES.slice(1).map((name, i) => `hold < ${f(i + 1.5)} ? vec3(${HOLDS[name].arm.map(f).join(', ')})`).join(' : ')} : vec3(0.0);
      float swing = ${HOLD_NAMES.slice(1).map((name, i) => `hold < ${f(i + 1.5)} ? ${f(HOLDS[name].swing)}`).join(' : ')} : 1.0;
      arm = mix(arm, pose, k);
      loose = mix(1.0, swing, k);
    }
    if (now.z > 0.0) {
      int clip = int(handDecode(pack).x + 0.5);
      vec4 a = texelFetch(uHandClips, ivec2(0, clip), 0);
      vec4 b = texelFetch(uHandClips, ivec2(1, clip), 0);
      vec3 q = mix(a.xyz, b.xyz, smoothstep(a.w, b.w, now.x));
      arm = mix(arm, handReach(handBuilt(q, hip, f), f), now.z);
      loose *= 1.0 - now.z;
    }
    return vec4(arm, loose);
  }
  // hands.ts: end`
