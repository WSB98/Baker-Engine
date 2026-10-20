/** A point on the ground plane, world units (x right, z toward the default camera). */
export interface Point2 {
  readonly x: number
  readonly z: number
}

/**
 * A walkable network: paths through a park, corridors in a dungeon, lanes in a town. Hand-authored
 * graphs beat grids and navmeshes for ambient walkers: a few dozen nodes, paths that look designed
 * because they were, and a search that costs microseconds.
 */
export interface PathGraph {
  readonly nodes: readonly Point2[]
  readonly edges: readonly (readonly [a: number, b: number])[]
}

export const distance = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.z - b.z)

/** Each node's neighbors, built once per graph; `findPath` takes it so repeated searches don't rebuild it. */
export function adjacency(graph: PathGraph): readonly (readonly number[])[] {
  const out: number[][] = graph.nodes.map(() => [])
  for (const [a, b] of graph.edges) {
    out[a]!.push(b)
    out[b]!.push(a)
  }
  return out
}

/** The node closest to a point. */
export function nearestNode(graph: PathGraph, p: Point2): number {
  let best = 0
  let bestD = Infinity
  graph.nodes.forEach((n, i) => {
    const d = distance(n, p)
    if (d < bestD) [best, bestD] = [i, d]
  })
  return best
}

/**
 * A* from node to node: the node indices along the shortest path, both ends included, or null when
 * `to` can't be reached. A linear open list is faster than a heap at park-graph sizes (under ~200 nodes).
 */
export function findPath(graph: PathGraph, from: number, to: number, links = adjacency(graph)): number[] | null {
  const { nodes } = graph
  const goal = nodes[to]!
  const cost = new Float64Array(nodes.length).fill(Infinity)
  const came = new Int32Array(nodes.length).fill(-1)
  const open = new Set([from])
  const closed = new Uint8Array(nodes.length)
  cost[from] = 0
  while (open.size) {
    let current = -1
    let best = Infinity
    for (const n of open) {
      const f = cost[n]! + distance(nodes[n]!, goal)
      if (f < best) [current, best] = [n, f]
    }
    if (current === to) {
      const path = [to]
      while (path[0] !== from) path.unshift(came[path[0]!]!)
      return path
    }
    open.delete(current)
    closed[current] = 1
    for (const next of links[current]!) {
      if (closed[next]) continue
      const g = cost[current]! + distance(nodes[current]!, nodes[next]!)
      if (g < cost[next]!) {
        cost[next] = g
        came[next] = current
        open.add(next)
      }
    }
  }
  return null
}
