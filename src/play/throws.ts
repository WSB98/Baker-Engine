/**
 * Things thrown on arcs: a cabbage from the crowd, a turnip from a cart, an archer's arrow. Each is a
 * closed-form ballistic arc (gravity only: what is thrown in a game flies a second or two, where drag
 * changes little that a player can see), launched to come down where a moving target will be after
 * the flight (`aimThrow`: the target's velocity times the flight time), stepped on the game's fixed
 * step and swept against every target's upright cylinder between one step and the next, so a fast
 * throw never passes through. It hits, lands, or runs out of life.
 *
 * `physics` `flight.ts`'s baked flights stay for things that bounce and come to rest; these are for
 * things that hit. Pure and deterministic.
 */

export interface Thrown<Kind extends string> {
  readonly kind: Kind
  /** Who threw it, the game's own index (-1 the crowd, the world): it can't hit its thrower early on. */
  readonly from: number
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  /** Seconds in the air. */
  t: number
  readonly radius: number
}

/** A body that can be hit: an upright cylinder from `y` up `height`, of `radius`. */
export interface ThrowTarget {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly radius: number
  readonly height: number
}

export type ThrowEnd<Kind extends string> =
  | { readonly how: 'hit'; readonly thrown: Thrown<Kind>; readonly target: number; readonly x: number; readonly y: number; readonly z: number }
  | { readonly how: 'land'; readonly thrown: Thrown<Kind>; readonly x: number; readonly y: number; readonly z: number }
  | { readonly how: 'lost'; readonly thrown: Thrown<Kind> }

export interface ThrowsOptions {
  /** Units a second squared, downward. */
  readonly gravity: number
  /** Seconds a throw can't hit the one who threw it. Default 0.25. */
  readonly grace?: number
  /** Seconds before a throw that never comes down is dropped. Default 6. */
  readonly life?: number
}

/**
 * The launch velocity that brings a throw from `from` to where a target at `at` moving at
 * (`vx`, `vz`) will be after `seconds`, under `gravity`.
 */
export function aimThrow(
  from: { readonly x: number; readonly y: number; readonly z: number },
  at: { readonly x: number; readonly y: number; readonly z: number; readonly vx?: number; readonly vz?: number },
  seconds: number,
  gravity: number,
): { vx: number; vy: number; vz: number } {
  const tx = at.x + (at.vx ?? 0) * seconds
  const tz = at.z + (at.vz ?? 0) * seconds
  return { vx: (tx - from.x) / seconds, vy: (at.y - from.y) / seconds + 0.5 * gravity * seconds, vz: (tz - from.z) / seconds }
}

export class Throws<Kind extends string> {
  readonly flying: Thrown<Kind>[] = []

  constructor(readonly options: ThrowsOptions) {}

  launch(kind: Kind, from: number, at: { readonly x: number; readonly y: number; readonly z: number }, velocity: { readonly vx: number; readonly vy: number; readonly vz: number }, radius: number): Thrown<Kind> {
    const t: Thrown<Kind> = { kind, from, x: at.x, y: at.y, z: at.z, vx: velocity.vx, vy: velocity.vy, vz: velocity.vz, t: 0, radius }
    this.flying.push(t)
    return t
  }

  /**
   * One step: every throw moves along its arc and is swept against the targets (the first hit along
   * its path counts) and the ground; what ended is written to `ended`, oldest throw first.
   */
  step(dt: number, targets: readonly ThrowTarget[], ground: (x: number, z: number) => number, ended: ThrowEnd<Kind>[] = []): ThrowEnd<Kind>[] {
    ended.length = 0
    const g = this.options.gravity
    const grace = this.options.grace ?? 0.25
    const life = this.options.life ?? 6
    let keep = 0
    for (const p of this.flying) {
      const x0 = p.x
      const y0 = p.y
      const z0 = p.z
      p.t += dt
      p.x += p.vx * dt
      p.z += p.vz * dt
      p.y += p.vy * dt - 0.5 * g * dt * dt
      p.vy -= g * dt
      let end: ThrowEnd<Kind> | null = null
      let first = Infinity
      for (let i = 0; i < targets.length; i++) {
        if (i === p.from && p.t < grace) continue
        const k = sweep(x0, z0, p.x, p.z, targets[i]!, p.radius)
        if (k === null || k >= first) continue
        const y = y0 + (p.y - y0) * k
        const tg = targets[i]!
        if (y < tg.y - p.radius || y > tg.y + tg.height + p.radius) continue
        first = k
        end = { how: 'hit', thrown: p, target: i, x: x0 + (p.x - x0) * k, y, z: z0 + (p.z - z0) * k }
      }
      if (!end) {
        const floor = ground(p.x, p.z)
        if (p.y <= floor && p.vy < 0) end = { how: 'land', thrown: p, x: p.x, y: floor, z: p.z }
        else if (p.t > life) end = { how: 'lost', thrown: p }
      }
      if (end) ended.push(end)
      else this.flying[keep++] = p
    }
    this.flying.length = keep
    return ended
  }

  clear(): void {
    this.flying.length = 0
  }
}

/** Where along the segment (0 to 1) a ball of `radius` first touches the target's circle, or null. */
function sweep(x0: number, z0: number, x1: number, z1: number, t: ThrowTarget, radius: number): number | null {
  const r = t.radius + radius
  const dx = x1 - x0
  const dz = z1 - z0
  const fx = x0 - t.x
  const fz = z0 - t.z
  const c = fx * fx + fz * fz - r * r
  if (c <= 0) return 0
  const a = dx * dx + dz * dz
  if (a < 1e-12) return null
  const b = 2 * (fx * dx + fz * dz)
  const disc = b * b - 4 * a * c
  if (disc < 0) return null
  const k = (-b - Math.sqrt(disc)) / (2 * a)
  return k >= 0 && k <= 1 ? k : null
}
