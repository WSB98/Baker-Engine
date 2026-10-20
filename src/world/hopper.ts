import type { Rolls } from '../kernel'
import { hopChain, type Point2 } from '../nav'
import { idlePose, REST, type Rabbit } from '../art'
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

type Plan = { kind: 'rest'; until: number } | { kind: 'hops'; start: number; count: number; from: Point2; heading: number }

/**
 * A rabbit's life: sit and look around for a few seconds, then a burst of hops toward somewhere new,
 * then sit again. Each burst is closed-form from its start, so frame drops and frame-rate caps never
 * change where the rabbit lands.
 */
export class Hopper {
  private plan: Plan = { kind: 'rest', until: 0 }
  private at: Point2
  private heading = 0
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

  update(now: number): void {
    const { object } = this.rabbit
    if (this.plan.kind === 'rest' && now >= this.plan.until) this.plan = this.nextBurst(now)
    const plan = this.plan
    if (plan.kind === 'rest') {
      this.rabbit.apply(idlePose(now, this.seed))
      object.position.set(this.at.x, 0, this.at.z)
      object.rotation.y = this.heading
      return
    }
    const run = hopChain(now - plan.start, plan.count, this.hop.seconds)
    if (run.done) {
      this.at = this.along(plan, plan.count)
      this.plan = { kind: 'rest', until: now + between(this.o.rolls, 0.4, 1.6) }
      this.update(now)
      return
    }
    const p = this.along(plan, run.hops)
    // The face keeps living mid-hop: blinks and twitches don't wait for the rabbit to sit.
    const life = idlePose(now, this.seed)
    this.rabbit.apply({ ...REST, ...run.pose, blink: life.blink, twitch: life.twitch })
    object.position.set(p.x, run.pose.lift * this.hop.height * (this.o.scale ?? 1), p.z)
    object.rotation.y = plan.heading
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
        const heading = from + between(this.o.rolls, -turn, turn)
        const count = Math.round(between(this.o.rolls, 1, 5))
        const plan = { kind: 'hops' as const, start: now, count, from: this.at, heading }
        let ok = true
        for (let i = 1; i <= count && ok; i++) ok = keep(this.along(plan, i), i === count)
        if (ok) {
          this.heading = heading
          prof.mark('bun.hop')
          return plan
        }
      }
    }
    return { kind: 'rest', until: now + 1 }
  }
}
