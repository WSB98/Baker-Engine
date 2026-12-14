import { BatchedMesh, Box3, BufferGeometry, Color, Float32BufferAttribute, Mesh, Object3D, PerspectiveCamera, ShaderMaterial, Vector3, Vector4 } from 'three'
import { describe, expect, test } from 'vitest'
import { BlendLOD, fadeByObject, fadeOf, fadesByInstance, InstanceFades, LEVEL_INSTANCE_GLSL, LevelFade, levelFaded, screenShare, setFade, setInstanceFade } from '../src/render'

/** The 4 by 4 Bayer threshold `LEVEL_FADE_GLSL` computes, for a pixel's centre. */
const bayer2 = (x: number, y: number) => {
  const fx = Math.floor(x)
  const fy = Math.floor(y)
  const v = 0.5 * fx + 0.75 * fy * fy
  return v - Math.floor(v)
}
const dither = (x: number, y: number) => bayer2(0.5 * x, 0.5 * y) * 0.25 + bayer2(x, y) + 0.03125
const hidden = (fade: number, x: number, y: number) => {
  const d = dither(x, y)
  return fade >= 0 ? d >= fade : d < 1 + fade
}

describe('level blending', () => {
  test('the dither is 16 thresholds, one each, inside (0, 1)', () => {
    const cells = Array.from({ length: 16 }, (_, k) => dither((k % 4) + 0.5, Math.floor(k / 4) + 0.5))
    expect(new Set(cells).size).toBe(16)
    expect(Math.min(...cells)).toBeGreaterThan(0)
    expect(Math.max(...cells)).toBeLessThan(1)
    // The pattern repeats every 4 pixels.
    expect(dither(5.5, 6.5)).toBe(dither(1.5, 2.5))
  })

  test('a level coming in and its partner going out keep every pixel exactly once', () => {
    for (const t of [0, 0.1, 0.33, 0.5, 0.77, 1]) {
      let kept = 0
      for (let k = 0; k < 16; k++) {
        const x = (k % 4) + 0.5
        const y = Math.floor(k / 4) + 0.5
        const a = !hidden(t, x, y)
        const b = !hidden(-(1 - t), x, y)
        expect(a !== b || t === 1 || t === 0).toBe(true)
        if (a) kept++
      }
      expect(Math.abs(kept / 16 - t)).toBeLessThanOrEqual(1 / 16)
    }
    // 1 and -1 both show everything.
    for (let k = 0; k < 16; k++) {
      expect(hidden(1, k % 4, Math.floor(k / 4))).toBe(false)
      expect(hidden(-1, k % 4, Math.floor(k / 4))).toBe(false)
    }
  })

  test('levels follow the share with hysteresis, and hand over by time', () => {
    const f = new LevelFade({ edges: [0.1, 0.04], hysteresis: 0.1, seconds: 0.4 })
    f.step(0.2, 0.016)
    expect([f.level, f.fading]).toEqual([0, false])
    // Past the first edge: a fade to level 1 begins.
    f.step(0.099, 0.1)
    expect(f.level).toBe(1)
    expect(f.from).toBe(0)
    expect(f.fadeOf(1)).toBeGreaterThan(0)
    expect(f.fadeOf(0)).toBeLessThan(0)
    expect(f.fadeOf(2)).toBe(0)
    // Its two shares (the incoming one's fade, the outgoing one's less its sign) sum to one.
    expect(f.fadeOf(1) - f.fadeOf(0)).toBeCloseTo(1)
    f.step(0.099, 0.4)
    expect([f.level, f.fading, f.fadeOf(1), f.fadeOf(0)]).toEqual([1, false, 1, 0])
    // Back past the edge, but not by the hysteresis: it stays.
    f.step(0.105, 0.1)
    expect(f.level).toBe(1)
    f.step(0.112, 0.1)
    expect(f.level).toBe(0)
  })

  test('turning back mid-fade runs the same fade backwards, and a third level waits', () => {
    const f = new LevelFade({ edges: [0.1, 0.04], seconds: 1 })
    f.step(0.2, 0)
    f.step(0.08, 0.3)
    const at = f.fadeOf(1)
    f.step(0.2, 0)
    expect(f.level).toBe(0)
    expect(f.from).toBe(1)
    // Each keeps the share it had: level 0 still shows 1 - at, level 1 at.
    expect(f.fadeOf(0)).toBeCloseTo(1 - at, 5)
    expect(f.fadeOf(1)).toBeCloseTo(-at, 5)
    const g = new LevelFade({ edges: [0.1, 0.04], seconds: 1 })
    g.step(0.2, 0)
    g.step(0.08, 0.5)
    g.step(0.01, 0.2)
    expect([g.level, g.from]).toEqual([1, 0])
    g.step(0.01, 1)
    expect(g.fading).toBe(false)
    g.step(0.01, 0.1)
    expect([g.level, g.from]).toEqual([2, 1])
  })

  test('a frozen clock snaps, and the first step places without a fade', () => {
    const f = new LevelFade({ edges: [0.1] })
    expect(f.step(0.01, 0.016)).toBe(false)
    expect(f.level).toBe(1)
    expect(f.step(0.5, Infinity)).toBe(false)
    expect([f.level, f.fadeOf(0), f.fadeOf(1)]).toEqual([0, 1, 0])
  })

  test('the share of the screen falls with distance through a perspective lens', () => {
    const camera = new PerspectiveCamera(30, 1, 0.1, 100)
    camera.updateProjectionMatrix()
    // A unit 18 away in a 30 degree lens covers 1 / (2 * 18 * tan 15 degrees) of the height.
    expect(screenShare(1, 18, camera)).toBeCloseTo(1 / (2 * 18 * Math.tan(Math.PI / 12)), 6)
    expect(screenShare(1, 36, camera)).toBeCloseTo(screenShare(1, 18, camera) / 2, 6)
  })

  test('an area changes level the same from every bearing round a place near its edge', () => {
    const area = new Box3(new Vector3(-10, 0, -10), new Vector3(10, 2, 10))
    const camera = new PerspectiveCamera(30, 1, 0.1, 500)
    camera.updateProjectionMatrix()
    const edges = [screenShare(1, 18, camera), screenShare(1, 60, camera)]
    const place = new Vector3(8, 0, 0)
    const levels = Array.from({ length: 8 }, (_, k) => {
      const lod = new BlendLOD(area, 1, { edges }).addLevel(new Object3D()).addLevel(new Object3D()).addLevel(new Object3D())
      lod.updateMatrixWorld()
      const a = (k / 8) * Math.PI * 2
      camera.position.set(place.x + Math.sin(a) * 10, 7, place.z + Math.cos(a) * 10)
      camera.updateMatrixWorld()
      lod.update(camera, Infinity)
      return lod.level
    })
    expect(new Set(levels)).toEqual(new Set([0]))
  })

  test('levels are shown and hidden as their fades say, and their meshes carry the fade', () => {
    const lod = new BlendLOD(new Box3(new Vector3(-1, 0, -1), new Vector3(1, 1, 1)), 1, { edges: [0.1], seconds: 1 })
    const near = new Object3D().add(new Mesh())
    const far = new Object3D().add(new Mesh())
    lod.addLevel(near).addLevel(far)
    lod.updateMatrixWorld()
    const camera = new PerspectiveCamera(30, 1, 0.1, 500)
    camera.position.set(0, 0, 3)
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
    lod.update(camera, 0)
    expect([near.visible, far.visible]).toEqual([true, false])
    camera.position.set(0, 0, 40)
    camera.updateMatrixWorld()
    expect(lod.update(camera, 0.5)).toBe(true)
    expect([near.visible, far.visible]).toEqual([true, true])
    expect(fadeOf(far.children[0]!)).toBeGreaterThan(0)
    expect(fadeOf(near.children[0]!)).toBeLessThan(0)
    lod.update(camera, 1)
    expect([near.visible, far.visible]).toEqual([false, true])
    expect(fadeOf(far.children[0]!)).toBe(1)
  })

  test('things that come and go on their own ease in and out, and a frozen clock snaps', () => {
    const fades = new InstanceFades(2, 0.4)
    expect(fades.step(0, true, 0.1)).toBeGreaterThan(0)
    expect(fades.step(0, true, 0.1)).toBeLessThan(1)
    expect(fades.fading(0)).toBe(true)
    expect(fades.step(0, true, 1)).toBe(1)
    // Settled, it stays settled frame after frame.
    for (let k = 0; k < 3; k++) expect(fades.step(0, true, 1 / 60)).toBe(1)
    expect(fades.fading(0)).toBe(false)
    expect(fades.step(0, false, 0.2)).toBeCloseTo(0.5, 6)
    expect(fades.step(0, false, Infinity)).toBe(0)
    // An instance past the count grows the store.
    expect(fades.step(9, true, Infinity)).toBe(1)
    expect(fades.step(1, false, 0.1)).toBe(0)
  })

  test("an instance's fade rides its batch colour's alpha, the colour kept, and hides it at 0", () => {
    const mesh = new BatchedMesh(2, 3, 0)
    const g = mesh.addGeometry(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)))
    const a = mesh.addInstance(g)
    mesh.setColorAt(a, new Color(0.2, 0.4, 0.6))
    setInstanceFade(mesh, a, 0.3)
    const c = mesh.getColorAt(a, new Vector4())
    expect([c.x, c.y, c.z, c.w].map((v) => +v.toFixed(5))).toEqual([0.2, 0.4, 0.6, 0.3])
    expect(mesh.getVisibleAt(a)).toBe(true)
    setInstanceFade(mesh, a, 0)
    expect(mesh.getVisibleAt(a)).toBe(false)
    setInstanceFade(mesh, a, 1)
    expect(mesh.getColorAt(a, new Vector4()).w).toBe(1)
    expect(LEVEL_INSTANCE_GLSL).toContain('getBatchingColor(getIndirectIndex(gl_DrawID)).a')
  })

  test("with instances, a material also discards by the instance's fade, after its main", () => {
    const faded = levelFaded('void main() {\n  gl_FragColor = vec4(1.0);\n}', true)
    expect(faded).toContain('flat varying float vLevelInstance;')
    expect(faded.indexOf('levelMain();')).toBeLessThan(faded.indexOf('levelHidden(vLevelInstance'))
    expect(levelFaded('void main() {}')).not.toContain('vLevelInstance')
    const each = fadeByObject(new ShaderMaterial({ fragmentShader: 'void main() {}' }), { instances: true })
    const whole = fadeByObject(new ShaderMaterial({ fragmentShader: 'void main() {}' }))
    expect([fadesByInstance(each), fadesByInstance(whole), fadesByInstance([whole, each])]).toEqual([true, false, true])
  })

  test('a material fades by the object it draws, its main run whole before the discard', () => {
    const source = 'varying float v;\nvoid main() {\n  gl_FragColor = vec4(v);\n}'
    const faded = levelFaded(source)
    expect(faded).toContain('void levelMain() {\n  gl_FragColor')
    expect(faded.indexOf('levelMain();')).toBeLessThan(faded.indexOf('discard'))
    expect(faded.match(/void main\(\)/g)?.length).toBe(1)
    const material = fadeByObject(new ShaderMaterial({ fragmentShader: source }))
    expect(fadeByObject(material)).toBe(material)
    const mesh = new Mesh()
    setFade(mesh, 0.25)
    material.onBeforeRender(null!, null!, null!, null!, mesh, null!)
    expect(material.uniforms['uLevelFade']!.value).toBe(0.25)
    expect(material.uniformsNeedUpdate).toBe(true)
    material.uniformsNeedUpdate = false
    setFade(mesh, 1)
    material.onBeforeRender(null!, null!, null!, null!, mesh, null!)
    expect(material.uniforms['uLevelFade']!.value).toBe(1)
  })
})
