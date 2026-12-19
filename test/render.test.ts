import { PlaneGeometry, type ShaderMaterial, Vector3 } from 'three'
import { describe, expect, test } from 'vitest'
import { BoxGeometry } from 'three'
import { assemble } from '../src/art'
import { InstancedLayer, type LayerHost, SeatRig } from '../src/render'

/** A stage stand-in: a settable clock that records how long it was asked to keep rendering. */
function host(): LayerHost & { t: number; until: number } {
  const h = {
    t: 0,
    until: 0,
    uniforms: { uTime: { value: 0 } },
    now: () => h.t,
    wake: (until = 0) => {
      h.until = Math.max(h.until, until)
    },
  }
  return h
}

const SHADERS = { vertexShader: 'void main() {}', fragmentShader: 'void main() {}' }

describe('InstancedLayer', () => {
  test('sync mode draws exactly the items given, capped at capacity', () => {
    const layer = new InstancedLayer<{ x: number }, 'aPos'>(host(), {
      mode: 'sync',
      geometry: new PlaneGeometry(),
      capacity: 3,
      attributes: { aPos: 1 },
      ...SHADERS,
      write: (item, i, a) => a.aPos.setX(i, item.x),
    })
    layer.sync([{ x: 1 }, { x: 2 }])
    expect(layer.mesh.count).toBe(2)
    expect(Array.from(layer.attributes.aPos.array).slice(0, 2)).toEqual([1, 2])
    layer.sync([{ x: 1 }, { x: 2 }, { x: 3 }, { x: 4 }])
    expect(layer.mesh.count).toBe(3)
    layer.clear()
    expect(layer.mesh.count).toBe(0)
  })

  test('ring mode stamps start and duration, wraps when full, and keeps the stage awake until the last ends', () => {
    const h = host()
    const layer = new InstancedLayer<{ v: number }, 'aValue'>(h, {
      mode: 'ring',
      geometry: new PlaneGeometry(),
      capacity: 2,
      attributes: { aValue: 1 },
      ...SHADERS,
      write: (item, i, a) => a.aValue.setX(i, item.v),
    })
    const span = layer.mesh.geometry.getAttribute('aSpan')
    expect(span.getX(0)).toBeLessThan(-1000)
    h.t = 5
    layer.emit({ v: 1 }, 0.5)
    layer.emit({ v: 2 }, 2)
    layer.emit({ v: 3 }, 0.25, 6)
    expect([span.getX(0), span.getY(0)]).toEqual([6, 0.25])
    expect(layer.attributes.aValue.getX(0)).toBe(3)
    expect(h.until).toBe(7)
    expect(layer.mesh.count).toBe(2)
  })

  test('a ring emit keeps the stage awake to its end by default, and only asks for a frame with keepAwake false', () => {
    const calls: number[] = []
    const h = { ...host(), wake: (until = 0) => void calls.push(until) }
    const layer = new InstancedLayer<{ v: number }, 'aValue'>(h, {
      mode: 'ring',
      geometry: new PlaneGeometry(),
      capacity: 4,
      attributes: { aValue: 1 },
      ...SHADERS,
      write: (item, i, a) => a.aValue.setX(i, item.v),
    })
    layer.emit({ v: 1 }, 0.5, 3)
    layer.emit({ v: 2 }, 0.5, 3, { keepAwake: true })
    layer.emit({ v: 3 }, 0.5, 3, { keepAwake: false })
    expect(calls).toEqual([3.5, 3.5, 0])
    // The item is stamped all the same: it plays on whatever frames the stage draws.
    const span = layer.mesh.geometry.getAttribute('aSpan')
    expect([span.getX(2), span.getY(2)]).toEqual([3, 0.5])
    expect(layer.attributes.aValue.getX(2)).toBe(3)
  })

  test('the time uniform is the host\'s own object, so every layer animates on one clock', () => {
    const h = host()
    const layer = new InstancedLayer(h, { mode: 'sync', geometry: new PlaneGeometry(), capacity: 1, attributes: {}, ...SHADERS, write: () => {} })
    expect((layer.mesh.material as ShaderMaterial).uniforms['uTime']).toBe(h.uniforms.uTime)
  })

  test('a layer refuses the other mode\'s call', () => {
    const layer = new InstancedLayer(host(), { mode: 'sync', geometry: new PlaneGeometry(), capacity: 1, attributes: {}, ...SHADERS, write: () => {} })
    expect(() => layer.emit({}, 1)).toThrow(/ring-mode/)
  })
})

describe('ink normals', () => {
  test('meet at a box corner, so an outline pushed along them closes round it', () => {
    const g = assemble([{ geometry: new BoxGeometry(2, 2, 2), part: 0, color: '#fff' }])
    const pos = g.attributes.position!
    const ink = g.attributes.aInk!
    for (let i = 0; i < pos.count; i++) {
      // Every vertex of a box is a corner, shared by three faces: its ink normal points out along the diagonal.
      const expected = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.sign(v) / Math.sqrt(3))
      expect([ink.getX(i), ink.getY(i), ink.getZ(i)].map((v, k) => Math.abs(v - expected[k]!))).toEqual([expect.closeTo(0, 5), expect.closeTo(0, 5), expect.closeTo(0, 5)])
    }
  })
})

describe('SeatRig', () => {
  const board = [-3, 3].flatMap((x) => [-3, 3].map((z) => ({ x, y: 0, z })))
  const seat = () => new SeatRig({ pivot: { x: 0, y: 0, z: 0 }, frame: board })
  const screen = (rig: SeatRig, p: { x: number; y: number; z: number }, w: number, h: number) => {
    const v = new Vector3(p.x, p.y, p.z).project(rig.camera)
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h }
  }

  test('frames the points inside the free area, as near as they fit, centered', () => {
    const rig = seat()
    const insets = { top: 90, right: 230, bottom: 150, left: 40 }
    rig.frame(1400, 820, insets)
    rig.update(Infinity)
    const pts = board.map((p) => screen(rig, p, 1400, 820))
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(insets.left - 0.5)
      expect(p.x).toBeLessThanOrEqual(1400 - insets.right + 0.5)
      expect(p.y).toBeGreaterThanOrEqual(insets.top - 0.5)
      expect(p.y).toBeLessThanOrEqual(820 - insets.bottom + 0.5)
    }
    // Tight: some point touches an edge of the free area.
    const slack = Math.min(...pts.flatMap((p) => [p.x - insets.left, 1400 - insets.right - p.x, p.y - insets.top, 820 - insets.bottom - p.y]))
    expect(slack).toBeLessThan(2)
    // The points' outline is centered in the free area, so the slack is even on every side.
    const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)]
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo((40 + 1400 - 230) / 2, 0)
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo((90 + 820 - 150) / 2, 0)
  })

  test('a narrow screen sits further back', () => {
    const wide = seat()
    wide.frame(1400, 820)
    wide.update(Infinity)
    const tall = seat()
    tall.frame(400, 820)
    tall.update(Infinity)
    expect(tall.camera.position.length()).toBeGreaterThan(wide.camera.position.length() * 1.5)
  })

  test('inputs ease in, settle exactly, and stay within the limits', () => {
    const rig = seat()
    rig.frame(1400, 820)
    rig.update(Infinity)
    rig.turn(10, -10)
    expect(rig.update(1 / 60)).toBe(true)
    const first = rig.angles.yaw
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan((75 * Math.PI) / 180)
    for (let i = 0; i < 240; i++) rig.update(1 / 60)
    expect(rig.settling).toBe(false)
    expect(rig.angles.yaw).toBeCloseTo((75 * Math.PI) / 180, 6)
    expect(rig.angles.pitch).toBeCloseTo((-10 * Math.PI) / 180, 6)
    rig.home()
    for (let i = 0; i < 240; i++) rig.update(1 / 60)
    expect(rig.angles.yaw).toBe(0)
  })

  test('circling frames every angle of the turn, and home is the short way back', () => {
    const rig = seat()
    rig.frame(1400, 820)
    const still = rig.homeEye.length()
    rig.circle(1)
    rig.frame(1400, 820)
    expect(rig.homeEye.length()).toBeGreaterThan(still)
    for (let i = 0; i < 60 * 20; i++) rig.update(1 / 60)
    expect(rig.angles.yaw).toBeGreaterThan(19)
    rig.circle(0)
    rig.home()
    const from = rig.angles.yaw
    expect(Math.abs(from)).toBeLessThanOrEqual(Math.PI + 1e-9)
    for (let i = 0; i < 240; i++) rig.update(1 / 60)
    expect(rig.angles.yaw).toBe(0)
  })

  test('a free area too small to frame in is ignored, not fitted at any cost', () => {
    const rig = seat()
    rig.frame(800, 846)
    const open = rig.homeEye.length()
    rig.frame(800, 846, { top: 0, right: 0, bottom: 0, left: 780 })
    expect(rig.homeEye.length()).toBeCloseTo(open, 6)
  })

  test('the showcase can fit more than play does', () => {
    const table = board.map((p) => ({ x: p.x * 1.6, y: p.y, z: p.z * 1.6 }))
    const rig = new SeatRig({ pivot: { x: 0, y: 0, z: 0 }, frame: board, showcase: table })
    rig.frame(1400, 820)
    const still = rig.homeEye.length()
    rig.circle(1)
    rig.frame(1400, 820)
    const wide = rig.homeEye.length()
    const plain = seat()
    plain.circle(1)
    plain.frame(1400, 820)
    expect(wide).toBeGreaterThan(plain.homeEye.length() * 1.3)
    // Sitting still, play's framing is unchanged.
    rig.circle(0)
    rig.frame(1400, 820)
    expect(rig.homeEye.length()).toBeCloseTo(still, 6)
  })
})
