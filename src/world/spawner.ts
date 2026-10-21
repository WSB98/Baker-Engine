import { roll, type Rolls } from '../kernel'
import { smoothstep } from '../math'
import { findPath, adjacency, Route, type PathGraph } from '../nav'
import { member, type Crowd, type Member } from './crowd'

/** A seeded stream of rolls for world dressing: deterministic per seed, separate from any game's RNG. */
export const chance = (rolls: Rolls, p: number): boolean => roll(rolls, 10_000) < p * 10_000
export const between = (rolls: Rolls, lo: number, hi: number): number => lo + (roll(rolls, 10_000) / 10_000) * (hi - lo)
export const pick = <T>(rolls: Rolls, items: readonly T[]): T => items[roll(rolls, items.length)]!

export interface SpawnerOptions<T> {
  readonly capacity: number
  /** Mean seconds between spawns; each gap is drawn from 0.5x to 1.5x of it. */
  readonly every: number
  readonly rolls: Rolls
  /** Share of the pool spawned at once on the first update, already partway through their lives. Default 0.6. */
  readonly warm?: number
  /** `warm` asks for an entity already in progress, so a world opens populated rather than empty. */
  spawn(rolls: Rolls, now: number, warm: boolean): T | null
  /** True once an entity has finished (reached its exit, timed out) and should be released. */
  done(entity: T, now: number): boolean
  release(entity: T): void
}

/**
 * A fixed pool that spawns on a seeded schedule and releases what's finished. Driven by a clock, not by
 * frames: after a long gap (a hidden tab) it spawns at most a few at once instead of a flood.
 */
export class Spawner<T> {
  readonly live: T[] = []
  private next: number | null = null

  constructor(private readonly o: SpawnerOptions<T>) {}

  update(now: number): void {
    if (this.next === null) {
      for (let i = 0; i < Math.round(this.o.capacity * (this.o.warm ?? 0.6)); i++) {
        const e = this.o.spawn(this.o.rolls, now, true)
        if (e) this.live.push(e)
      }
      this.next = now + this.o.every
    }
    for (let i = this.live.length - 1; i >= 0; i--) {
      if (this.o.done(this.live[i]!, now)) {
        this.o.release(this.live[i]!)
        this.live.splice(i, 1)
      }
    }
    if (now - this.next > this.o.every * 4) this.next = now - this.o.every * 4
    while (now >= this.next && this.live.length < this.o.capacity) {
      const e = this.o.spawn(this.o.rolls, now, false)
      if (e) this.live.push(e)
      this.next += this.o.every * between(this.o.rolls, 0.5, 1.5)
    }
    if (this.live.length >= this.o.capacity) this.next = Math.max(this.next, now)
  }
}

/** Gait: one full cycle (two steps) per this many world units walked. */
const STRIDE_LENGTH = 1.25
/** A walker grows in over its first stretch of route and shrinks out over its last, rather than popping in at a gate. */
const ARRIVE = 2

/** A person or dog walking a route at a steady pace; `at` places it for any time without history. */
export interface Walker {
  readonly body: Member
  readonly route: Route
  readonly speed: number
  readonly start: number
  /** The walker's own size: its body's scale once it has fully arrived. */
  readonly size: number
}

const AT = { x: 0, z: 0, heading: 0 }

export function walk(w: Walker, now: number): void {
  const d = (now - w.start) * w.speed
  const p = w.route.at(d, AT)
  const grown = smoothstep(Math.min(1, Math.max(0, Math.min(d, w.route.length - d) / ARRIVE)))
  const body = w.body
  body.x = p.x
  body.z = p.z
  body.heading = p.heading
  body.phase = (d / STRIDE_LENGTH) * Math.PI * 2
  body.scale = w.size * grown
}

export interface PedestrianOptions {
  readonly crowd: Crowd
  readonly graph: PathGraph
  /** Nodes where walkers enter and leave the world. */
  readonly gates: readonly number[]
  readonly looks: () => Member['look']
  /** Ad atlas cells a shirt may print, and the share of walkers that wear one. */
  readonly ads?: { readonly cells: readonly number[]; readonly share: number }
  readonly speed?: readonly [number, number]
}

/** Passers-by: enter at a gate, take the shortest path to another, leave. */
export function pedestrians(o: PedestrianOptions & { capacity: number; every: number; rolls: Rolls }): Spawner<Walker> {
  const links = adjacency(o.graph)
  const [slow, fast] = o.speed ?? [1.0, 1.5]
  return new Spawner<Walker>({
    capacity: o.capacity,
    every: o.every,
    rolls: o.rolls,
    spawn: (rolls, now, warm) => {
      const from = pick(rolls, o.gates)
      const to = pick(rolls, o.gates.filter((g) => g !== from))
      const path = findPath(o.graph, from, to, links)
      if (!path || path.length < 2) return null
      // Walk a little off the path's center line, each walker on their own side, so crowds don't file.
      const side = between(rolls, -0.5, 0.5)
      const pts = path.map((n, i) => {
        const a = o.graph.nodes[path[Math.max(0, i - 1)]!]!
        const b = o.graph.nodes[path[Math.min(path.length - 1, i + 1)]!]!
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
        const node = o.graph.nodes[n]!
        return { x: node.x + ((b.z - a.z) / len) * side, z: node.z - ((b.x - a.x) / len) * side }
      })
      const ad = o.ads && chance(rolls, o.ads.share) ? pick(rolls, o.ads.cells) : -1
      const size = between(rolls, 0.92, 1.06)
      const body = o.crowd.add(member(o.looks(), { stride: 0.5, ad, scale: size }))
      const route = new Route(pts)
      const speed = between(rolls, slow, fast)
      const w = { body, route, speed, size, start: warm ? now - between(rolls, 0.1, 0.9) * (route.length / speed) : now }
      walk(w, now)
      return w
    },
    done: (w, now) => (now - w.start) * w.speed >= w.route.length,
    release: (w) => o.crowd.remove(w.body),
  })
}
