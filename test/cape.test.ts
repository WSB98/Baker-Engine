import { type DataTexture } from 'three'
import { describe, expect, test } from 'vitest'
import { CAPE_MOTION, CAPE_SETTLE, CAPE_STILL, CAPE_VERTEX, capeMotion, capePieces, capePush, capeRestless, capeRings, capeSeeds, pushCape, type CapeWearer, type CapeWind } from '../src/art/cape'
import { gustOf } from '../src/art/gust'
import { GUST_GLSL } from '../src/art/wind'
import { frameOf, limbsOf, type Gait, type Vec3 } from '../src/art/limbs'
import { actor, Cast } from '../src/art/cast'
import { bake, BONE, BUILD, capeFrameOf, deform, figurePieces, JOINT, ROLES, template, type Colours, type Ring } from '../src/art/figure'
import { toonLook } from '../src/art/toon'

const GREY: Colours =Object.fromEntries(ROLES.map((r) => [r, [0.5, 0.5, 0.5]])) as unknown as Colours
/** A cloak's rings, hem to shoulders, as a game gives them. */
const RINGS: readonly Ring[] = [
  { y: 0.42, rx: 0.29, rz: 0.2, z: -0.04 },
  { y: 1.15, rx: 0.265, rz: 0.165, z: -0.012 },
  { y: 1.39, rx: 0.25, rz: 0.135 },
  { y: 1.455, rx: 0.12, rz: 0.085 },
]
const spec = { rings: RINGS, arc: [0.27, 0.73] as const, sides: 10, bands: 6, colour: [0.4, 0.2, 0.1] as const }

describe('capes', () => {
  test('the tallest gaps are halved until the bands asked for, the rings given kept', () => {
    const rings = capeRings(RINGS, 6)
    // The 0.73 m from the hem to 1.15 halved, then each half; the 0.24 above it is then the tallest, but six are made.
    expect(rings.map((r) => r.y)).toEqual([0.42, 0.6025, 0.785, 0.9675, 1.15, 1.39, 1.455].map((y) => expect.closeTo(y, 6)))
    // Never fewer than the rings give.
    expect(capeRings(RINGS, 2)).toHaveLength(4)
  })

  test('a cape and its lining: the same vertices, wound and facing the other way, the lining a shade darker', () => {
    const [outside, inside] = capePieces(spec)
    expect(outside!.bone).toBe(BONE.cape)
    expect(inside!.bone).toBe(BONE.cape)
    expect(inside!.colour).toEqual([0.4 * 0.7, 0.2 * 0.7, 0.1 * 0.7].map((c) => expect.closeTo(c, 9)))
    const a = outside!.geometry
    const b = inside!.geometry
    expect(b.attributes.position!.array).toEqual(a.attributes.position!.array)
    expect(b.attributes.uv!.array).toEqual(a.attributes.uv!.array)
    // 10 sides by 6 bands, 120 triangles a side.
    expect(a.index!.count / 3).toBe(120)
    for (let i = 0; i < a.index!.count; i += 3) {
      expect([b.index!.getX(i), b.index!.getX(i + 1), b.index!.getX(i + 2)]).toEqual([a.index!.getX(i), a.index!.getX(i + 2), a.index!.getX(i + 1)])
    }
    // The outside faces away from the body (behind it, -z), the lining toward it.
    const n = a.attributes.normal!
    const middle = 3 * 11 + 5
    expect(n.getZ(middle)).toBeLessThan(-0.9)
    expect(b.attributes.normal!.getZ(middle)).toBeGreaterThan(0.9)
    // A colour role lines in the same role; null leaves it one-sided.
    expect(capePieces({ ...spec, colour: 'accent' })[1]!.colour).toBe('accent')
    expect(capePieces({ ...spec, lining: null })).toHaveLength(1)
  })

  test('each vertex knows its place on the cape: u across, v from 0 at the shoulders to 1 at the hem', () => {
    const g = capePieces(spec)[0]!.geometry
    const uv = g.attributes.uv!
    const p = g.attributes.position!
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getX(i)).toBeGreaterThanOrEqual(0)
      expect(uv.getX(i)).toBeLessThanOrEqual(1)
      expect(uv.getY(i)).toBeCloseTo((1.455 - p.getY(i)) / (1.455 - 0.42), 5)
    }
  })

  test('baked, a cape carries its place in aBend and its figure frame in aPivot and aPrint; nothing else moves', () => {
    const build = { ...BUILD, legs: 0.8, shoulders: 1.2, girth: 1.1, arms: 0.9 }
    const body = template(figurePieces({}, 'street'))
    const cape = template(capePieces(spec))
    const alone = bake([body], build, GREY)
    const caped = bake([body, cape], build, GREY)
    const n = alone.attributes.position!.count
    // The body's own vertices bake as they did without the cape.
    for (const name of ['position', 'normal', 'color', 'aBone', 'aPivot', 'aBend', 'aShow', 'aPrint']) {
      const size = alone.attributes[name]!.itemSize
      expect(Array.from(caped.attributes[name]!.array.slice(0, n * size))).toEqual(Array.from(alone.attributes[name]!.array))
    }
    const frame = capeFrameOf(build)
    const out = [0, 0, 0]
    deform(build, BONE.armL, JOINT.shoulderX, JOINT.shoulder, 0, out)
    expect([frame.shoulderX, frame.shoulderY]).toEqual([out[0], out[1]])
    expect(frame.legX).toBeCloseTo(JOINT.hipX * build.hips * build.girth, 9)
    const uv = capePieces(spec)[0]!.geometry.attributes.uv!
    for (let i = n; i < caped.attributes.position!.count; i++) {
      expect(caped.attributes.aBone!.getX(i)).toBe(BONE.cape)
      const k = (i - n) % uv.count
      expect([caped.attributes.aBend!.getX(i), caped.attributes.aBend!.getY(i)]).toEqual([Math.fround(uv.getX(k)), Math.fround(uv.getY(k))])
      expect(Array.from(caped.attributes.aPivot!.array.slice(i * 3, i * 3 + 3))).toEqual([frame.shoulderX, frame.shoulderY, frame.legX].map(Math.fround))
      expect(Array.from(caped.attributes.aPrint!.array.slice(i * 2, i * 2 + 2))).toEqual([frame.arms, frame.girth].map(Math.fround))
    }
  })

  test('a piece on the cape bone with no place on the cape is refused', () => {
    const [outside] = capePieces(spec)
    const bare = outside!.geometry.clone()
    bare.deleteAttribute('uv')
    expect(() => template([{ ...outside!, geometry: bare }])).toThrow(/uv/)
  })
})

describe('a cape kept off the limbs', () => {
  const [outside] = capePieces(spec)
  const pos = outside!.geometry.attributes.position!
  const nor = outside!.geometry.attributes.normal!
  const rest = Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)] as Vec3)
  const normals = Array.from({ length: nor.count }, (_, i) => [nor.getX(i), nor.getY(i), nor.getZ(i)] as Vec3)
  const down = Array.from({ length: pos.count }, (_, i) => outside!.geometry.attributes.uv!.getY(i))
  const across = Array.from({ length: pos.count }, (_, i) => outside!.geometry.attributes.uv!.getX(i))
  const frame = frameOf(BUILD)
  const cape = capeFrameOf(BUILD)
  const gait = (over: Partial<Gait> = {}): Gait => ({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: 0, beat: 0, hip: JOINT.hip, ...over })
  const pushAll = (g: Gait) => {
    const limbs = limbsOf(g, frame, 0)
    return rest.map((q, i) => pushCape(q, normals[i]!, [across[i]!, down[i]!], limbs, cape, g.hip))
  }
  const moved = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const outOf = (p: Vec3) => Math.hypot(p[0], p[2] + 0.02)

  test('a lattice swung forward at a stop: the hem pressed to the back keeps its length, not its rise', () => {
    const limbs = limbsOf(gait(), frame, 0)
    const hang = pushAll(gait())
    let checked = 0
    rest.forEach((q, i) => {
      if (down[i]! < 0.999 || Math.abs(q[0]) > 0.1) return
      // Swung 0.3 rad forward about the shoulders: forward and up, as the lattice moves a hem at a stop.
      const long = 1.455 - q[1]
      const shift: Vec3 = [0, long * (1 - Math.cos(0.3)), long * Math.sin(0.3)]
      const now = pushCape(q, normals[i]!, [across[i]!, 1], limbs, cape, JOINT.hip, CAPE_STILL, shift)
      // The forward part is dropped (it would part the cape over the limbs): the hem hangs where it
      // hung, not 4.6 cm higher.
      expect(Math.abs(now[1] - hang[i]![1]), `${q}`).toBeLessThan(0.005)
      checked++
    })
    expect(checked).toBeGreaterThan(0)
  })

  test('standing, it hangs as it was made, but for its edges standing off the upper arms', () => {
    const now = pushAll(gait())
    rest.forEach((q, i) => {
      // The edges hang within a few centimetres of the upper arm, nearer than the margin; a hanging
      // forearm is a centimetre inside the rest, within the column's own margin.
      expect(moved(q, now[i]!), `${q}`).toBeLessThan(Math.abs(q[0]) > 0.15 ? 0.05 : 0.005)
    })
  })

  test('an arm swung back swings the cape out over it, the columns round it with it, and nothing else', () => {
    const now = pushAll(gait({ armR: -0.8 }))
    const limbs = limbsOf(gait({ armR: -0.8 }), frame, 0)
    const fist = limbs.capsules[1]!.b
    // The hem behind the right hand (at -x) has swung past the fist's far side.
    const hem = rest.map((q, i) => ({ q, p: now[i]! })).filter(({ q }) => q[1] < 0.43 && q[0] < -0.1)
    const most = Math.max(...hem.map(({ p }) => outOf(p)))
    expect(most).toBeGreaterThan(outOf(fist) + limbs.capsules[1]!.radius)
    // The left side, half a turn round from the arm, hangs as it does standing still.
    const still = pushAll(gait())
    rest.forEach((q, i) => {
      if (q[0] > 0.2) expect(moved(still[i]!, now[i]!), `${q}`).toBeLessThan(1e-9)
    })
  })

  test('a heel kicked up behind lifts the hem over it rather than through it', () => {
    const g = gait({ stride: 0.6, phase: 2.2, act: 4 })
    const limbs = limbsOf(g, frame, 0)
    const ankle = limbs.capsules[5]!.b
    expect(outOf(ankle)).toBeGreaterThan(0.4)
    const now = pushAll(g)
    // A column at the ankle's own bearing round the body stands beyond it at the ankle's height or is lifted above it.
    const bearing = Math.atan2(ankle[0], -(ankle[2] + 0.02))
    const column = rest.map((q, i) => ({ q, p: now[i]! })).filter(({ q }) => Math.abs(Math.atan2(q[0], -(q[2] + 0.02)) - bearing) < 0.2 && q[1] < 0.43)
    expect(column.length).toBeGreaterThan(0)
    for (const { p } of column) expect(outOf(p) > outOf(ankle) || p[1] > ankle[1] + 0.05).toBe(true)
  })
})

describe('a cape in motion', () => {
  const still: CapeWind = [1, 0, 0, 0]
  const wearer = (over: Partial<CapeWearer> = {}): CapeWearer => ({ x: 0, z: 0, heading: 0, phase: 0, stride: 0, beat: 0, cloth: [-1, 0, 0, 0], ...over })

  test('standing in a calm it hangs; walking it trails behind, more the faster', () => {
    const calm = capeMotion(wearer(), 5, still)
    expect([...calm.gait, ...calm.wind, calm.ripple[0]]).toEqual([0, 0, 0, 0, 0])
    const walk = capeMotion(wearer({ stride: 0.3, phase: Math.PI / 4 }), 5, still).gait
    const run = capeMotion(wearer({ stride: 0.6, phase: Math.PI / 4 }), 5, still).gait
    expect(walk[1]).toBeLessThan(0)
    expect(run[1]).toBeLessThan(walk[1])
  })

  test('a stop throws it forward and it settles to under 1 cm at the hem within 2 s', () => {
    // Stopped from a walk of 1.4 m/s at 10 s.
    const stopped = wearer({ cloth: [-1, 10, -1.4, 0] })
    const swing = (t: number) => capeMotion(stopped, t, still).gait[1]
    const peak = Math.max(...Array.from({ length: 60 }, (_, i) => swing(10 + i / 60)))
    expect(peak).toBeGreaterThan(0.1)
    // A metre of cape: its hem moves the swing in radians, in metres.
    for (let t = 10 + CAPE_SETTLE; t < 14; t += 0.05) expect(Math.abs(swing(t))).toBeLessThan(0.01)
    expect(capeRestless(stopped.cloth, 11)).toBe(true)
    expect(capeRestless(stopped.cloth, 10 + CAPE_SETTLE)).toBe(false)
    expect(capeRestless(wearer().cloth, 0.5)).toBe(false)
  })

  test('the wind blows it downwind whichever way its wearer faces, and gusts only on a stage that draws', () => {
    const east: CapeWind = [1, 0, 0.6, 0]
    // Facing +z, east (+x) is the figure's own +x; turned a quarter to face +x, it blows from behind.
    // From the side it turns the cape round the body, and past the turn's most lifts it to leeward.
    const side = capeMotion(wearer(), 3, east)
    expect(side.yaw + side.wind[0]).toBeGreaterThan(0.3)
    expect(side.yaw).toBeGreaterThan(0.25)
    expect(Math.abs(side.wind[1])).toBeLessThan(1e-9)
    const behind = capeMotion(wearer({ heading: Math.PI / 2 }), 3, east)
    expect(Math.abs(behind.wind[0]) + Math.abs(behind.yaw)).toBeLessThan(1e-9)
    expect(behind.wind[1]).toBeGreaterThan(0.3)
    // Without gusts the push is steady; with them it follows the shared gust field where it stands,
    // read as early as the wearer's own lag.
    expect(capeMotion(wearer(), 3, east)).toEqual({ ...capeMotion(wearer(), 7, east), ripple: capeMotion(wearer(), 3, east).ripple })
    const gusty: CapeWind = [1, 0, 0.6, 1]
    const { lag } = capeSeeds(0)
    expect(capePush(wearer({ x: 2, z: 5 }), 3, gusty, 1, lag)).toBeCloseTo(0.6 * (1 + CAPE_MOTION.gust * gustOf(2, 5, 3 - lag, 1, 0)), 9)
    // In world units of 0.055 a metre, the same gust stands 0.055 as far off.
    expect(capePush(wearer({ x: 0.11, z: 0.275 }), 3, gusty, 0.055, lag)).toBeCloseTo(capePush(wearer({ x: 2, z: 5 }), 3, gusty, 1, lag), 9)
  })

  test("the shader's gusts are the shared field's", () => {
    expect(CAPE_VERTEX.head).toContain(GUST_GLSL)
    expect(CAPE_VERTEX.head).toContain('gustOf(place.xz / metre, uTime - lag, uCapeWind.xy)')
  })

  test('a swing moves the hem most and the shoulders not at all', () => {
    const [outside] = capePieces(spec)
    const pos = outside!.geometry.attributes.position!
    const nor = outside!.geometry.attributes.normal!
    const uv = outside!.geometry.attributes.uv!
    const limbs = limbsOf({ phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, act: 0, beat: 0, hip: JOINT.hip }, frameOf(BUILD), 0)
    const frame = capeFrameOf(BUILD)
    let hem = 0
    for (let i = 0; i < pos.count; i++) {
      const q: Vec3 = [pos.getX(i), pos.getY(i), pos.getZ(i)]
      const n: Vec3 = [nor.getX(i), nor.getY(i), nor.getZ(i)]
      const at = pushCape(q, n, [uv.getX(i), uv.getY(i)], limbs, frame, JOINT.hip)
      const blown = pushCape(q, n, [uv.getX(i), uv.getY(i)], limbs, frame, JOINT.hip, { ...CAPE_STILL, gait: [0, -0.4] })
      const moved = Math.hypot(blown[0] - at[0], blown[1] - at[1], blown[2] - at[2])
      if (q[1] > 1.38) expect(moved).toBe(0)
      if (q[1] < 0.43) hem = Math.max(hem, moved)
    }
    // A swing of 0.4 rad on about a metre of cape.
    expect(hem).toBeGreaterThan(0.3)
  })
})

describe('the cast for capes', () => {
  const castOf = (vertex?: { head?: string; body?: string }) =>
    new Cast(toonLook(), { slots: { street: { count: 2, vertices: 4000 } }, ...(vertex ? { vertex } : {}) })

  test('a sixth texel a figure holds its cloth, -1 and zeros until a game sets it', () => {
    const c = castOf()
    const rows = (c.material.uniforms['uRows']!.value as DataTexture).image
    // Ten texels: the seventh and eighth are the hands' (hands.ts), the ninth the act before (a change's
    // fade) and wading, the tenth the arms a game poses.
    expect(rows.width).toBe(10)
    const a = actor()
    const b = actor({ cloth: [3, 12.5, -0.4, 0.2] })
    const g = bake([template(figurePieces({}, 'street'))], BUILD, GREY)
    expect(c.add(a, g, 'street')).toBe(true)
    expect(c.add(b, g.clone(), 'street')).toBe(true)
    const data = rows.data as Float32Array
    expect(Array.from(data.slice(20, 24))).toEqual([-1, 0, 0, 0])
    expect(Array.from(data.slice(40 + 20, 40 + 24))).toEqual([3, 12.5, -0.4, 0.2].map(Math.fround))
    // A figure fading out keeps its own copy, so a game reusing the actor moves no ghost.
    const faded = new Cast(toonLook(), { slots: { street: { count: 2, vertices: 4000 } }, fade: 0.3 })
    const d = actor({ cloth: [1, 2, 3, 4] })
    faded.add(d, g.clone(), 'street')
    faded.sync()
    faded.remove(d)
    d.cloth[0] = 9
    faded.sync(0.01)
    const again = (faded.material.uniforms['uRows']!.value as DataTexture).image.data as Float32Array
    expect(again[20]).toBe(1)
  })

  test("a game's vertex hook is spliced after the body's turn, with the pose's numbers declared before it", () => {
    const plain = castOf().material.vertexShader
    const shader = castOf({ head: 'uniform vec4 uWind;', body: 'p += cloth.xyz * 0.0;' }).material.vertexShader
    expect(shader).toContain('uniform vec4 uWind;')
    expect(shader).toContain('vec4 cloth = texelFetch(uRows, ivec2(5, id), 0)')
    const hook = shader.indexOf('p += cloth.xyz * 0.0;')
    expect(hook).toBeGreaterThan(shader.indexOf('p = T * (p - hips) + hips;'))
    expect(hook).toBeLessThan(shader.indexOf('p.y -= sink;'))
    // The limbs' numbers are declared outside the biped's branch, so the hook sees them.
    // Every `float` statement's names, comma lists included (`float raiseR = 0.0, raiseL = 0.0;`).
    const declared = (glsl: string) =>
      new Set([...glsl.matchAll(/\bfloat\s+([^;()]+);/g)].flatMap((m) => m[1]!.split(',').map((part) => part.trim().split(/[\s=]/)[0]!)))
    const branch = shader.indexOf('if (gait.w < 0.5) {')
    const main = shader.indexOf('void main()')
    const before = declared(shader.slice(main, branch))
    const after = declared(shader.slice(branch))
    for (const name of ['raiseR', 'raiseL', 'inR', 'inL', 'elbowR', 'elbowL', 'yaw', 'nod', 'bend', 'lean', 'free', 'twist', 'legs', 'knees']) {
      expect(before.has(name), name).toBe(true)
      expect(after.has(name), name).toBe(false)
    }
    // A cast without a hook is the same shader less the hook's lines.
    expect(shader.replace('uniform vec4 uWind;', '').replace('p += cloth.xyz * 0.0;', '')).toBe(plain)
    // No crest prints on a cape or a hem: their aPrint holds the frame.
    expect(plain).toContain('vPrint = bone == 9 || bone == 10 ? vec2(-9.0) : aPrint;')
  })
})
