import { GUST } from './wind'

/**
 * `GUST_GLSL`'s field on the CPU (`wind.ts`), for a cape's lattice and the labs. A module of its own:
 * a game's first frame needs the GLSL (its trees and flags sway in it) but not this, which a bundler
 * then leaves out of that first download (0.1 kB in Ensonya's, 2026-12-15).
 *
 * The gust at a place (metres) and time (the stage clock, seconds), 0 a lull to 1 a gust's peak,
 * travelling toward (`toX`, `toZ`). The direction need not be a unit vector; none at all is north.
 */
export function gustOf(x: number, z: number, time: number, toX: number, toZ: number): number {
  const g = GUST
  const size = Math.hypot(toX, toZ)
  const [dx, dz] = size > 1e-5 ? [toX / size, toZ / size] : [0, 1]
  const along = x * dx + z * dz
  const across = -x * dz + z * dx
  const broad = 0.5 + 0.5 * Math.sin(g.broad * (along - g.broadSpeed * time) + g.bend * Math.sin(g.bendAcross * across + g.bendRate * time))
  const fine = 0.5 + 0.5 * Math.sin(g.fine * (along - g.fineSpeed * time) - g.fineAcross * across)
  return broad * broad * (1 - g.fineShare + g.fineShare * fine)
}
