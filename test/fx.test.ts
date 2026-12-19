import { createHash } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { burstAt, Bursts, DistantLights, fadeGlsl, FADING, houseDice, houseSeedAt, LENS_DEPTHS, lensShift, levelShare, lightAwake, lightCrackle, lightLevel, lightLevels, lightOn, lightSeed, lightSeedAt, mergeLights, relaxStep, SEEDS, shareByHour, switchGlsl, SWITCHING, windowAt, type Burst, type LightPoint } from '../src/fx'

const still = { x: 0, y: 0, z: 0 }
const drop: Burst = { x: 0, y: 5, z: 0, vx: 2, vy: 0, vz: 0, size: 0.1, color: [1, 1, 1], kind: 'dot' }

describe('bursts', () => {
  test('an emit keeps the stage awake to its end unless told not to', () => {
    const calls: number[] = []
    const host = { now: () => 2, wake: (until = 0) => void calls.push(until), uniforms: { uTime: { value: 0 } } }
    const bursts = new Bursts(host, { capacity: 4, gravity: 1 })
    bursts.emit(drop, 1)
    bursts.emit(drop, 1, 2, { keepAwake: false })
    expect(calls).toEqual([3, 0])
  })

  test('start where they are born and fall under gravity, slowed by drag to a terminal speed', () => {
    expect(burstAt(drop, 0, still)).toEqual([0, 5, 0])
    const a = burstAt(drop, 1, still)
    const b = burstAt(drop, 2, still)
    expect(a[1]).toBeLessThan(5)
    expect(b[1]).toBeLessThan(a[1])
    // Late in a fall, a second covers gravity over drag (9.8 / 1.5).
    const late = burstAt(drop, 20, still)[1] - burstAt(drop, 21, still)[1]
    expect(late).toBeCloseTo(9.8 / 1.5, 3)
    // Sideways, drag spends the start's speed: it drifts v0 / k at most.
    expect(burstAt(drop, 30, still)[0]).toBeCloseTo(2 / 1.5, 3)
  })

  test('drift with the wind as much as they take of it, and never sink below their floor', () => {
    const wind = { x: 1, y: 0, z: -0.5 }
    const flake: Burst = { ...drop, vx: 0, windiness: 1, drag: 3 }
    const leaf: Burst = { ...flake, windiness: 0.2 }
    expect(burstAt(flake, 10, wind)[0]).toBeGreaterThan(burstAt(leaf, 10, wind)[0])
    expect(burstAt(flake, 10, wind)[2]).toBeLessThan(0)
    expect(burstAt({ ...drop, floor: 1 }, 10, still)[1]).toBe(1)
  })
})

describe('the lens layer', () => {
  test('a turn slides every depth alike; a move slides the nearest most', () => {
    const turn = lensShift({ right: 0, up: 0 }, { right: 0.1, up: 0 }, 0.6)
    expect(new Set(turn.map(([x]) => x.toFixed(9))).size).toBe(1)
    const move = lensShift({ right: 1, up: 0.5 }, { right: 0, up: 0 }, 0.6)
    expect(move.map(([x]) => x)).toEqual([...move.map(([x]) => x)].sort((a, b) => b - a))
    expect(move[0]![0] / move[2]![0]).toBeCloseTo(LENS_DEPTHS[2] / LENS_DEPTHS[0], 6)
    expect(lensShift({ right: 0, up: 0 }, { right: 0, up: 0 }, 0.6)).toEqual(LENS_DEPTHS.map(() => [0, 0]))
  })
})

describe('the painted field', () => {
  test("its window holds the point in its middle, its corner on whole texels", () => {
    const w = windowAt(10.3, -4.7, 24, 512)
    const texel = 24 / 512
    expect(Math.abs(w.x0 + 12 - 10.3)).toBeLessThanOrEqual(texel / 2 + 1e-9)
    expect(Math.abs(w.z0 + 12 + 4.7)).toBeLessThanOrEqual(texel / 2 + 1e-9)
    expect((w.x0 / texel) % 1).toBeCloseTo(0, 6)
  })

  test('a fine field relaxes at once; a byte field saves small relaxes up into whole steps', () => {
    expect(relaxStep(0, 0.001, true)).toEqual({ apply: 0.001, owed: 0 })
    let owed = 0
    let applied = 0
    for (let k = 0; k < 100; k++) {
      const s = relaxStep(owed, 0.001, false)
      owed = s.owed
      applied += s.apply
      expect(Math.round(s.apply * 255 * 1e6) / 1e6 % 1).toBe(0)
    }
    expect(applied + owed).toBeCloseTo(0.1, 9)
    expect(applied).toBeGreaterThan(0.09)
  })
})

describe('distant lights', () => {
  // A street of lit windows, two kinds, and a lamp, along x.
  const street: LightPoint[] = Array.from({ length: 40 }, (_, k) => ({
    x: k * 0.07,
    y: 0.2 + (k % 3) * 0.1,
    z: (k % 2) * 0.3,
    color: [1, 0.5 + (k % 4) * 0.1, 0.2] as const,
    weight: 1 + (k % 2),
    size: 0.04,
    kind: k % 2,
    facing: [0, 0, 1] as const,
    standIn: true,
  }))

  test('a merge keeps every kind\'s light, and each point sits among the lights it holds', () => {
    for (const cell of [0.1, 0.25, 1, 4]) {
      const merged = mergeLights(street, cell)
      for (const kind of [0, 1]) {
        const sum = (list: readonly LightPoint[]) => list.filter((l) => l.kind === kind).reduce((s, l) => s + (l.weight ?? 1), 0)
        expect(sum(merged)).toBeCloseTo(sum(street), 9)
      }
      for (const m of merged) {
        expect(m.facing).toBeUndefined()
        expect(m.standIn).toBe(true)
        // Its middle is in its own cell, which holds lights of its kind.
        expect(street.some((l) => l.kind === m.kind && Math.floor(l.x / cell) === Math.floor(m.x / cell) && Math.floor(l.z / cell) === Math.floor(m.z / cell))).toBe(true)
      }
    }
    // One cell holds the whole street: a point per kind at its light-weighted middle.
    const one = mergeLights(street, 100)
    expect(one).toHaveLength(2)
    const odd = street.filter((l) => l.kind === 1)
    expect(one.find((l) => l.kind === 1)!.x).toBeCloseTo(odd.reduce((s, l) => s + l.x, 0) / odd.length, 9)
    expect(one.find((l) => l.kind === 1)!.size).toBeCloseTo(0.04, 9)
  })

  test('the levels blend so their light adds to one at every distance, finest near, coarsest far', () => {
    const cells = [0.25, 1, 4]
    const levels = lightLevels(street, cells, 0.08)
    const kinds = [...new Set(levels.map((l) => `${l.spacing},${l.finer}`))].map((k) => k.split(',').map(Number) as [number, number])
    expect(kinds).toHaveLength(cells.length + 1)
    for (let pixels = 0.5; pixels < 3000; pixels *= 1.07) {
      const total = kinds.reduce((s, [spacing, finer]) => s + levelShare(spacing, finer, pixels), 0)
      expect(total).toBeCloseTo(1, 9)
    }
    expect(levelShare(0.08, 0, 1000)).toBe(1)
    expect(levelShare(1e9, 4, 0.1)).toBe(1)
    // Each light appears once at the finest level.
    expect(levels.filter((l) => l.finer === 0)).toHaveLength(street.length)
  })

  test('refuses cells too close for its fade, and switches kinds and moving lights in one buffer', () => {
    expect(() => new DistantLights({ time: { value: 0 }, cells: [0.25, 0.3] })).toThrow(/too close/)
    const lights = new DistantLights({ time: { value: 0 }, moving: 4, cells: [0.25, 1] })
    lights.setLights(street)
    const points = lightLevels(street, [0.25, 1], 0.25 / 3).length
    expect(lights.counts).toEqual({ lights: street.length, points, moving: 0 })
    expect(lights.mesh.visible).toBe(false)
    lights.setKinds([1])
    expect(lights.mesh.visible).toBe(true)
    lights.setMoving([{ x: 1, y: 1, z: 1, color: [1, 1, 1], size: 0.1, kind: 2 }, ...street.slice(0, 9)])
    expect(lights.counts.moving).toBe(4)
    expect(lights.mesh.geometry.drawRange.count).toBe(points + 4)
    expect(lights.mesh.geometry.getAttribute('position').getX(points)).toBe(1)
    lights.setKinds([0, 0])
    expect(lights.mesh.visible).toBe(false)
    // A kind lit but none of it on draws nothing either.
    lights.setKinds([1, 1], [0, 0])
    expect(lights.mesh.visible).toBe(false)
    lights.dispose()
  })

  test('a merged point keeps a seed of its own lights', () => {
    const seeded = street.map((l, k) => ({ ...l, seed: lightSeed(k) }))
    for (const m of mergeLights(seeded, 0.25)) expect(seeded.some((l) => l.seed === m.seed && l.kind === m.kind)).toBe(true)
  })

  test('without fading or sleeping, the points are drawn exactly as before those came (2026-12-17)', () => {
    const sha = (s: string) => createHash('sha256').update(s).digest('hex')
    const plain = new DistantLights({ time: { value: 0 } })
    const dimmed = new DistantLights({ time: { value: 0 }, switching: { period: [10, 30], sputter: 0.5 }, dim: { head: 'uniform float uDim;', amount: 'uDim' } })
    // The shaders' sums as they were, before `fading` and `sleeping` were added.
    expect([plain.mesh.material.vertexShader, dimmed.mesh.material.vertexShader, plain.mesh.material.fragmentShader].map(sha)).toEqual([
      '7c862751a9a0869d7b84a77b027db3ea350a07256ef503194eb9abfeafc02658',
      'e0bbc3215b7185655a0e0bb7e78d33a3a43c6968262622bdcfb217fdcfdd6c39',
      '0a10e1bd733ab0acd15b3b4b48b6082139a0439727239c87c4f09068c284920f',
    ])
    expect(Object.keys(plain.mesh.material.uniforms).sort()).toEqual(['uClose', 'uFlicker', 'uHandover', 'uKinds', 'uLook', 'uMaxPoint', 'uRule', 'uScreen', 'uShares', 'uSizes', 'uTime'])
    plain.dispose()
    dimmed.dispose()
  })

  test('with fading the points fade as the glass does, and sleeping kinds go to bed by the share of houses up', () => {
    expect(() => new DistantLights({ time: { value: 0 }, sleeping: [1] })).toThrow(/fading/)
    const lights = new DistantLights({ time: { value: 0 }, fading: FADING, sleeping: [1, 3] })
    const { vertexShader, uniforms } = lights.mesh.material
    // The same sums as the game's glass (`fadeGlsl`), each light by its kind's rate, sleeping or not.
    expect(vertexShader).toContain(fadeGlsl(undefined, FADING))
    expect(vertexShader).toContain('lightLevel(seed, share, rate, uTime) * (sleeps ? lightAwake(seed, uAwake.x, uAwake.y) : 1.0)')
    expect(vertexShader).toContain('switched(aShape.w, uShares[kind], aColor.w, merged, uRates[kind], uSleeps[kind] > 0.5)')
    expect(vertexShader).not.toContain('lightOn(seed, share, uTime)')
    expect([...(uniforms.uSleeps!.value as Float32Array)]).toEqual([0, 1, 0, 1, 0, 0, 0, 0])
    lights.setLights(street)
    lights.setKinds([1, 1], [1, 0.4], [0, -0.01])
    expect([...(uniforms.uRates!.value as Float32Array)].slice(0, 3)).toEqual([0, expect.closeTo(-0.01), 0])
    lights.setAwake(0.3, -0.002)
    expect(uniforms.uAwake!.value.toArray()).toEqual([0.3, -0.002])
    // A share fallen to nothing still draws, while its lights fade out; held there, nothing.
    lights.setKinds([0, 1], [0, 0], [0, -0.01])
    expect(lights.mesh.visible).toBe(true)
    lights.setKinds([0, 1], [0, 0])
    expect(lights.mesh.visible).toBe(false)
    lights.dispose()
  })
})

describe('switching lights', () => {
  const seeds = Array.from({ length: 4000 }, (_, k) => lightSeed(k))

  test('seeds are whole, in range and spread; a copy is its own by where it stands', () => {
    for (const s of seeds) {
      expect(Number.isInteger(s)).toBe(true)
      expect(s).toBeGreaterThanOrEqual(0)
      expect(s).toBeLessThan(SEEDS)
    }
    expect(new Set(seeds).size).toBeGreaterThan(3900)
    // One model's light in a hundred houses: a hundred seeds.
    const copies = Array.from({ length: 100 }, (_, k) => lightSeedAt(seeds[7]!, (k % 10) * 0.6 - 40.2, Math.floor(k / 10) * 0.55 + 12.1))
    expect(new Set(copies).size).toBe(100)
    // In one place, every seed stays its own: no two lights of a copy share one.
    const here = seeds.slice(0, 500).map((s) => lightSeedAt(s, 3.1, -7.9))
    expect(new Set(here).size).toBe(new Set(seeds.slice(0, 500)).size)
    // The same in a sixteenth of a unit either side of an eighth: the copy's own place is taken in eighths.
    expect(lightSeedAt(seeds[3]!, 2.5, 1)).toBe(lightSeedAt(seeds[3]!, 2.5 + 1e-6, 1 - 1e-6))
  })

  test('about the share asked for is lit at any moment, every light changes now and then, sputtering as it does', () => {
    for (const share of [0.25, 0.5, 0.8]) {
      for (const t of [3, 100, 2000]) {
        const lit = seeds.reduce((s, seed) => s + lightOn(seed, share, t), 0) / seeds.length
        expect(Math.abs(lit - share)).toBeLessThan(0.04)
      }
    }
    expect(seeds.every((s) => lightOn(s, 1, 5) === 1 && lightOn(s, 0, 5) === 0)).toBe(true)
    // Over ten minutes nearly every light has been both lit and dark.
    const both = seeds.slice(0, 400).filter((seed) => {
      const states = new Set(Array.from({ length: 600 }, (_, k) => lightOn(seed, 0.5, k)))
      return states.size === 2
    })
    expect(both.length).toBeGreaterThan(390)
    // As one changes it blinks: in the first sputter after a change, both states show.
    const blinks = seeds.slice(0, 200).filter((seed) => {
      let last = lightOn(seed, 0.5, 0)
      for (let t = 0.05; t < 300; t += 0.05) {
        const now = lightOn(seed, 0.5, t)
        if (now !== last) {
          const after = Array.from({ length: 20 }, (_, k) => lightOn(seed, 0.5, t + k * SWITCHING.sputter / 20))
          return new Set(after).size === 2
        }
        last = now
      }
      return false
    })
    expect(blinks.length).toBeGreaterThan(150)
  })

  test('a crackle wavers about nothing, each light its own way', () => {
    const at = (seed: number) => Array.from({ length: 1000 }, (_, k) => lightCrackle(seed, k * 0.013))
    for (const seed of seeds.slice(0, 20)) {
      const values = at(seed)
      expect(Math.max(...values.map(Math.abs))).toBeLessThanOrEqual(1)
      expect(Math.abs(values.reduce((s, v) => s + v, 0) / values.length)).toBeLessThan(0.15)
    }
    expect(at(seeds[0]!)).not.toEqual(at(seeds[1]!))
  })

  test('the GLSL holds the same sums and the switching asked for', () => {
    const glsl = switchGlsl({ period: [10, 30], sputter: 0.5 })
    for (const name of ['lightDice', 'lightSeedAt', 'lightOn', 'lightCrackle']) expect(glsl).toContain(`float ${name}(`)
    expect(glsl).toContain('10.0 + lightDice(seed, 3.0) * 20.0')
    expect(glsl).toContain('into >= 0.5')
  })
})

describe('fading lights', () => {
  const seeds = Array.from({ length: 4000 }, (_, k) => lightSeed(k))
  const longest = Math.max(FADING.fadeIn[1], FADING.fadeOut[1])

  test('the same lights lit as switching, each change a fade of its own length', () => {
    for (const share of [0.25, 0.5, 0.8]) {
      const lit = seeds.reduce((s, seed) => s + lightLevel(seed, share, 0, 500), 0) / seeds.length
      expect(Math.abs(lit - share)).toBeLessThan(0.04)
    }
    expect(seeds.every((s) => lightLevel(s, 1, 0, 5) === 1 && lightLevel(s, 0, 0, 5) === 0)).toBe(true)
    // Settled, a fading light is lit exactly when a switching one is.
    let settled = 0
    for (const seed of seeds.slice(0, 300)) {
      for (let t = 0; t < 200; t += 7.3) {
        const a = lightLevel(seed, 0.5, 0, t)
        const b = lightOn(seed, 0.5, t)
        if (a === 0 || a === 1) {
          settled++
          if (lightOn(seed, 0.5, t + SWITCHING.sputter) === b) expect(a).toBe(b)
        }
      }
    }
    expect(settled).toBeGreaterThan(300 * 27 * 0.85)
    // Each change ramps without a jump, and the ramps take different times from light to light.
    const lengths: number[] = []
    let jump = 0
    // A twentieth of a second at a time: the quickest fade, half a second, eases at most 0.15 a step.
    for (const seed of seeds.slice(0, 60)) {
      let last = lightLevel(seed, 0.5, 0, 0)
      let start = -1
      for (let t = 0.05; t < 200; t += 0.05) {
        const now = lightLevel(seed, 0.5, 0, t)
        jump = Math.max(jump, Math.abs(now - last))
        if (start < 0 && now !== last && (last === 0 || last === 1)) start = t
        if (start >= 0 && (now === 0 || now === 1)) {
          lengths.push(t - start)
          break
        }
        last = now
      }
    }
    expect(jump).toBeLessThan(0.2)
    expect(lengths.length).toBeGreaterThan(50)
    expect(Math.max(...lengths)).toBeLessThanOrEqual(longest + 0.1)
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeGreaterThan(2)
  })

  test('a share that moves fades the lights it passes rather than snapping them', () => {
    // The share of windows lit falling a hundredth a second.
    const share = (t: number) => 0.6 - 0.01 * t
    let jump = 0
    for (const seed of seeds.slice(0, 100)) {
      let last = lightLevel(seed, share(0), -0.01, 0)
      for (let t = 0.05; t < 40; t += 0.05) {
        const now = lightLevel(seed, share(t), -0.01, t)
        jump = Math.max(jump, Math.abs(now - last))
        last = now
      }
    }
    expect(jump).toBeLessThan(0.2)
  })

  test('a house shares one die, its lights their own; a copy is its own by where it stands', () => {
    const house = (x: number, z: number) => seeds.slice(0, 12).map((s) => houseSeedAt(s, x, z))
    const one = house(3.1, -7.9)
    for (const s of one) {
      expect(Number.isInteger(s)).toBe(true)
      expect(s).toBeGreaterThanOrEqual(0)
      expect(s).toBeLessThan(SEEDS)
    }
    expect(new Set(one.map((s) => houseDice(s, 1))).size).toBe(1)
    expect(new Set(one).size).toBeGreaterThan(10)
    const houses = Array.from({ length: 200 }, (_, k) => house((k % 20) * 0.3 - 12.1, Math.floor(k / 20) * 0.35 + 4.2)[0]!)
    expect(new Set(houses.map((s) => houseDice(s, 1))).size).toBeGreaterThan(110)
  })

  test('houses go to bed one by one as the share awake falls, and stay dark', () => {
    const lights = Array.from({ length: 300 }, (_, k) => houseSeedAt(seeds[k % 8]!, Math.floor(k / 8) * 0.4 - 7.3, 2.6))
    for (const awake of [0.9, 0.5, 0.1]) {
      const up = lights.reduce((s, seed) => s + lightAwake(seed, awake, 0), 0) / lights.length
      expect(Math.abs(up - awake)).toBeLessThan(0.08)
    }
    // From 0.9 awake falling a hundredth a second: no light comes back on, none jumps.
    let rise = 0
    let drop = 0
    for (const seed of lights.slice(0, 100)) {
      let last = lightAwake(seed, 0.9, -0.01)
      for (let t = 0.05; t < 80; t += 0.05) {
        const now = lightAwake(seed, 0.9 - 0.01 * t, -0.01)
        rise = Math.max(rise, now - last)
        drop = Math.max(drop, last - now)
        last = now
      }
    }
    expect(rise).toBeLessThanOrEqual(1e-12)
    expect(drop).toBeLessThan(0.1)
    // A house's lights go out within the spread of each other: a twentieth of the houses.
    const when = (seed: number) => {
      for (let awake = 1; awake > 0; awake -= 0.002) if (lightAwake(seed, awake, 0) === 0) return awake
      return 0
    }
    for (let h = 0; h < 15; h++) {
      const times = lights.slice(h * 8, h * 8 + 8).map(when)
      expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(0.052)
    }
  })

  test('a share by the hour runs on round midnight', () => {
    const night = [[0, 0.4], [4, 0.1], [7, 1], [21, 1], [23, 0.6]] as const
    expect(shareByHour(night, 2).share).toBeCloseTo(0.25)
    expect(shareByHour(night, 2).perHour).toBeCloseTo(-0.075)
    expect(shareByHour(night, 22).share).toBeCloseTo(0.8)
    expect(shareByHour(night, 23.5).share).toBeCloseTo(0.5)
    expect(shareByHour(night, 23.5).perHour).toBeCloseTo(-0.2)
    expect(shareByHour(night, 24 + 2).share).toBeCloseTo(0.25)
  })

  test('the GLSL holds the same sums, after switching\'s', () => {
    const glsl = fadeGlsl({ period: [10, 30], sputter: 0.5 }, { fadeIn: [1, 2], fadeOut: [2, 5] }, 0.1)
    for (const name of ['lightLevel', 'houseSeedAt', 'houseDice', 'lightAwake']) expect(glsl).toContain(`float ${name}(`)
    expect(glsl).toContain('1.0 + lightDice(seed, 9.0) * 1.0')
    expect(glsl).toContain('2.0 + lightDice(seed, 11.0) * 3.0')
    expect(glsl).toContain('* 0.9 + lightDice(seed, 13.0) * 0.1')
    expect(glsl).not.toContain('float lightDice(')
  })
})
