/**
 * Spawners: places in the world that act now and then on whoever comes near. A crowd member who
 * throws a cabbage at a passing cart, an archer on a wall, a hawker who steps out, a well a villager
 * stops at. Each spawner stands at a point with a `reach`; when it is ready and a target is within
 * reach (and, if `ahead`, coming toward it), it fires: the game is told which spawner and which
 * target, and does the deed (a `Throws.launch`, a line of dialogue). Then it waits a seeded time
 * between `wait[0]` and `wait[1]` seconds, so a crowd's throws never fall into a beat.
 *
 * `chance` thins it: a ready spawner with a target fires on a seeded draw, once a step, at that
 * chance a second. Pure and deterministic: every draw is from the seeded stream it is given.
 */

export interface SpawnerSpot {
  readonly x: number
  readonly y: number
  readonly z: number
  /** Seconds until it may act. */
  wait: number
}

export interface SpawnerTarget {
  readonly x: number
  readonly z: number
  /** The target's velocity, for `ahead`; default still. */
  readonly vx?: number
  readonly vz?: number
}

export interface SpawnerOptions {
  /** How near a target must be, the game's units. */
  readonly reach: number
  /** Seconds between acts, drawn evenly between the two. */
  readonly wait: readonly [number, number]
  /** Chance a second a ready spawner with a target acts. Default 1 (at once). */
  readonly chance?: number
  /** Only targets coming toward the spawner (closing), so a throw meets them rather than chases. */
  readonly ahead?: boolean
  /** At most this many acts a step across all spawners, so a crowd never volleys. Default 1. */
  readonly most?: number
}

export interface SpawnerFire {
  readonly spawner: number
  readonly target: number
}

export class Spawners {
  readonly spots: SpawnerSpot[]

  constructor(
    spots: readonly { readonly x: number; readonly y: number; readonly z: number }[],
    readonly options: SpawnerOptions,
    private readonly rand: () => number,
  ) {
    // Each starts part-way through its wait, so they don't all wake together.
    this.spots = spots.map((s) => ({ x: s.x, y: s.y, z: s.z, wait: this.draw() * this.rand() }))
  }

  /**
   * One step. `allowed(target)` lets the game rule targets out (a finished racer, an ally). Fires
   * are written to `out`, nearest target per spawner, at most `most` a step.
   */
  step(dt: number, targets: readonly SpawnerTarget[], allowed: (target: number) => boolean = () => true, out: SpawnerFire[] = []): SpawnerFire[] {
    out.length = 0
    const o = this.options
    const most = o.most ?? 1
    const chance = Math.min(1, (o.chance ?? Infinity) * dt)
    const reach2 = o.reach * o.reach
    for (let i = 0; i < this.spots.length; i++) {
      const s = this.spots[i]!
      if (s.wait > 0) {
        s.wait = Math.max(0, s.wait - dt)
        continue
      }
      if (out.length >= most) continue
      let best = -1
      let near = reach2
      for (let k = 0; k < targets.length; k++) {
        const t = targets[k]!
        const dx = t.x - s.x
        const dz = t.z - s.z
        const d2 = dx * dx + dz * dz
        if (d2 > near || !allowed(k)) continue
        if (o.ahead && dx * (t.vx ?? 0) + dz * (t.vz ?? 0) >= 0) continue
        near = d2
        best = k
      }
      if (best < 0) continue
      if (this.rand() >= chance) continue
      out.push({ spawner: i, target: best })
      s.wait = this.draw()
    }
    return out
  }

  private draw(): number {
    const [a, b] = this.options.wait
    return a + (b - a) * this.rand()
  }
}
