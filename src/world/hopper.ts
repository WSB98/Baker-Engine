import type { Rolls } from '../kernel'
import { lerp, nearestAngle, smoothstep } from '../math'
import { chainSeconds, hopChain, type Point2 } from '../nav'
import { idlePose, REST, type Rabbit, type RabbitPose } from '../art'
import { prof } from '../runtime'
import { between } from './spawner'

export interface HopperOptions {
  /** Where the rabbit may go: true inside the lawn it roams. */
  readonly allowed: (p: Point2) => boolean
  /**
   * Where the rabbit can be seen right now (inside a camera's view, clear of what covers it): bursts
   * that stay in sight are chosen first, and out of sight it heads back into view.
   */
  readonly seen?: (p: Point2) => boolean
  /** Somewhere in sight to head back toward when it's lost from view: where it started, say. */
  readonly home?: Point2
  readonly rolls: Rolls
  /** World units per hop, and seconds per hop. */
  readonly hop?: { readonly length: number; readonly height: number; readonly seconds: number }
  readonly scale?: number
}

/**
 * A rest carries the pose it landed in, fading into idle life from `since`; a burst turns from the
 * heading it sat at (`turn`) to the one it hops along.
 */
type Plan =
  | { kind: 'rest'; until: number; since: number; landed: RabbitPose | null }
  | { kind: 'hops'; start: number; count: number; from: Point2; heading: number; turn: number }

/**
 * Seconds over which sitting fades into a burst's first crouch, and a landing into sitting: idle life
 * (a look about, a breath, an ear flick) must not snap away when a hop starts, or snap back when it ends.
 */
const FADE = { in: 0.08, out: 0.25 } as const
/** Share of a hop over which the rabbit turns to its new heading: the crouch, before it leaves the ground. */
const TURN = 0.24

function mixPose(a: RabbitPose, b: RabbitPose, w: number): RabbitPose {
  const out = { ...a } as Record<keyof RabbitPose, number>
  for (const key of Object.keys(a) as (keyof RabbitPose)[]) out[key] = lerp(a[key], b[key], w)
  return out
}

/**
 * A rabbit's life: sit and look around for a few seconds, then a burst of hops toward somewhere new,
 * then sit again. Each burst is closed-form from its start, so frame drops and frame-rate caps never
 * change where the rabbit lands.
 */
export class Hopper {
  private plan: Plan = { kind: 'rest', until: 0, since: 0, landed: null }
  private at: Point2
  private heading = 0
  /** Sitting tight: no new runs start (a backdrop going still lets the last one land, then holds). */
  private stay = false
  private readonly hop: { length: number; height: number; seconds: number }
  private readonly seed: number

  constructor(
    readonly rabbit: Rabbit,
    start: Point2,
    private readonly o: HopperOptions,
  ) {
    this.at = start
    // Apex about 0.6 sitting heights and a 0.5 s hop: creature-craft.md's timing.
    this.hop = { length: 0.6, height: 0.55, seconds: 0.5, ...o.hop }
    this.seed = between(o.rolls, 0, 100)
    rabbit.object.scale.setScalar(o.scale ?? 1)
  }

  get position(): Point2 {
    return this.at
  }

  /** Stay sitting (no new runs) while on; a run already under way finishes. */
  sit(on: boolean): void {
    this.stay = on
  }

  /** Seconds from `now` until the rabbit sits still: its run landed, and the landing faded into sitting. */
  restsIn(now: number): number {
    const plan = this.plan
    if (plan.kind === 'hops') return Math.max(0, plan.start + chainSeconds(plan.count, this.hop.seconds) - now) + FADE.out
    return plan.landed ? Math.max(0, plan.since + FADE.out - now) : 0
  }

  update(now: number): void {
    const { object } = this.rabbit
    if (this.plan.kind === 'rest' && now >= this.plan.until && !this.stay) this.plan = this.nextBurst(now)
    const plan = this.plan
    const life = idlePose(now, this.seed)
    if (plan.kind === 'rest') {
      const settled = plan.landed ? smoothstep(Math.min(1, (now - plan.since) / FADE.out)) : 1
      this.rabbit.apply(settled < 1 ? mixPose(plan.landed!, life, settled) : life)
      object.position.set(this.at.x, 0, this.at.z)
      object.rotation.y = this.heading
      return
    }
    const run = hopChain(now - plan.start, plan.count, this.hop.seconds)
    // The face keeps living mid-hop: blinks and twitches don't wait for the rabbit to sit.
    const hop: RabbitPose = { ...REST, ...run.pose, blink: life.blink, twitch: life.twitch }
    if (run.done) {
      this.at = this.along(plan, plan.count)
      this.plan = { kind: 'rest', until: now + between(this.o.rolls, 0.4, 1.6), since: now, landed: hop }
      this.update(now)
      return
    }
    const p = this.along(plan, run.hops)
    const into = now - plan.start
    this.rabbit.apply(into < FADE.in ? mixPose(life, hop, smoothstep(into / FADE.in)) : hop)
    object.position.set(p.x, run.pose.lift * this.hop.height * (this.o.scale ?? 1), p.z)
    object.rotation.y = lerp(plan.turn, plan.heading, smoothstep(Math.min(1, into / (TURN * this.hop.seconds))))
  }

  private along(plan: Extract<Plan, { kind: 'hops' }>, hops: number): Point2 {
    const d = hops * this.hop.length * (this.o.scale ?? 1)
    return { x: plan.from.x + Math.sin(plan.heading) * d, z: plan.from.z + Math.cos(plan.heading) * d }
  }

  /**
   * Pick a burst whose every hop stays inside the allowed area. In sight, it must stay in sight; out of
   * sight, it hops back into view if one burst gets it there, else heads for `home`, else wanders. Sit
   * a little longer if none does.
   */
  private nextBurst(now: number): Plan {
    const { allowed, seen, home } = this.o
    const homeward = home && Math.atan2(home.x - this.at.x, home.z - this.at.z)
    type Try = readonly [from: number, turn: number, keep: (p: Point2, last: boolean) => boolean]
    const tries: readonly Try[] = !seen
      ? [[this.heading, 1.6, allowed]]
      : seen(this.at)
        ? [[this.heading, Math.PI, (p) => allowed(p) && seen(p)]]
        : [
            [this.heading, Math.PI, (p, last) => allowed(p) && (!last || seen(p))],
            ...(homeward === undefined ? [] : [[homeward, 0.7, allowed] satisfies Try]),
            [this.heading, 1.6, allowed],
          ]
    for (const [from, turn, keep] of tries) {
      for (let attempt = 0; attempt < 16; attempt++) {
        // The short way round from where it sits, so the turn in the crouch is never the long way.
        const heading = nearestAngle(this.heading, from + between(this.o.rolls, -turn, turn))
        const count = Math.round(between(this.o.rolls, 1, 5))
        const plan = { kind: 'hops' as const, start: now, count, from: this.at, heading, turn: this.heading }
        let ok = true
        for (let i = 1; i <= count && ok; i++) ok = keep(this.along(plan, i), i === count)
        if (ok) {
          this.heading = heading
          prof.mark('bun.hop')
          return plan
        }
      }
    }
    return { kind: 'rest', until: now + 1, since: now, landed: null }
  }
}
