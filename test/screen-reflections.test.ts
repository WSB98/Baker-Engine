import { readFileSync } from 'node:fs'
import { BoxGeometry, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, Scene, SRGBColorSpace, type Camera, type Vector2, type WebGLRenderer } from 'three'
import { describe, expect, test } from 'vitest'
import { ScreenReflections, screenRayGlsl, type Pipeline } from '../src/render'

const NO_ERROR = 0
const INVALID_OPERATION = 0x0502
const FRAMEBUFFER_COMPLETE = 0x8cd5
const FRAMEBUFFER_INCOMPLETE_ATTACHMENT = 0x8cd6

/** What a frame did, draw by draw: the camera's layers and whether each object could be seen. */
interface Drawn {
  readonly cameraMask: number
  readonly seen: readonly boolean[]
}

/** A GL object of the stand-in context: which kind, and whether it was deleted. */
interface Made {
  readonly kind: 'texture' | 'framebuffer'
  readonly id: number
  deleted: boolean
  size?: readonly [number, number]
  attached?: Made[]
}

/**
 * A renderer stand-in with no GPU. Its GL records what is made, bound and blitted, answers the blit with
 * `blitError` and the framebuffer's status with `status`; the renderer records draws and state resets.
 */
function fakeRenderer(watch: readonly Mesh[]) {
  const draws: Drawn[] = []
  const blits: number[] = []
  const made: Made[] = []
  const settings = { blitError: NO_ERROR, status: FRAMEBUFFER_COMPLETE, width: 640, height: 360, lost: false }
  const bound = { read: null as Made | null, draw: null as Made | null, texture: null as Made | null }
  let textureBinds = 0
  let resets = 0
  let pending = NO_ERROR
  const make = (kind: Made['kind']): Made => {
    const m: Made = { kind, id: made.length + 1, deleted: false }
    made.push(m)
    return m
  }
  const gl = {
    NO_ERROR,
    READ_FRAMEBUFFER: 1,
    DRAW_FRAMEBUFFER: 2,
    FRAMEBUFFER: 3,
    TEXTURE_2D: 4,
    COLOR_ATTACHMENT0: 5,
    DEPTH_STENCIL_ATTACHMENT: 6,
    RGBA8: 7,
    DEPTH24_STENCIL8: 8,
    LINEAR: 9,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 10,
    TEXTURE_MIN_FILTER: 11,
    TEXTURE_MAG_FILTER: 12,
    TEXTURE_WRAP_S: 13,
    TEXTURE_WRAP_T: 14,
    FRAMEBUFFER_COMPLETE,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x100,
    getError: () => {
      const e = pending
      pending = NO_ERROR
      return e
    },
    isContextLost: () => settings.lost,
    createTexture: () => make('texture'),
    createFramebuffer: () => make('framebuffer'),
    deleteTexture: (t: Made | null) => t && (t.deleted = true),
    deleteFramebuffer: (f: Made | null) => f && (f.deleted = true),
    bindTexture: (_target: number, t: Made | null) => {
      textureBinds++
      bound.texture = t
    },
    texStorage2D: (_target: number, _levels: number, _format: number, w: number, h: number) => {
      bound.texture!.size = [w, h]
    },
    texParameteri: () => {},
    bindFramebuffer: (target: number, f: Made | null) => {
      if (target !== gl.DRAW_FRAMEBUFFER) bound.read = f
      if (target !== gl.READ_FRAMEBUFFER) bound.draw = f
    },
    framebufferTexture2D: (_target: number, _at: number, _kind: number, t: Made) => {
      bound.draw!.attached = [...(bound.draw!.attached ?? []), t]
    },
    checkFramebufferStatus: () => settings.status,
    blitFramebuffer: (_a: number, _b: number, w: number) => {
      blits.push(w)
      pending = settings.blitError
    },
  }
  const renderer = {
    outputColorSpace: SRGBColorSpace,
    autoClear: true,
    info: { autoReset: true, reset: () => {} },
    domElement: new EventTarget(),
    getDrawingBufferSize: (v: Vector2) => v.set(settings.width, settings.height),
    getContext: () => gl,
    setRenderTarget: () => {},
    resetState: () => resets++,
    render: (_scene: Scene, camera: Camera) => {
      draws.push({ cameraMask: camera.layers.mask, seen: watch.map((m) => camera.layers.test(m.layers)) })
    },
  }
  return {
    renderer: renderer as unknown as WebGLRenderer,
    canvas: renderer.domElement,
    draws,
    blits,
    made,
    settings,
    bound,
    textureBinds: () => textureBinds,
    resets: () => resets,
  }
}

/** A stage stand-in holding the pipeline it was given. */
function fakeStage() {
  const s = { pipeline: null as Pipeline | null, setPipeline: (p: Pipeline | null) => (s.pipeline = p) }
  return s
}

function world() {
  const scene = new Scene()
  const ground = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
  const water = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
  const glow = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ transparent: true }))
  scene.add(ground, water, glow)
  const camera = new PerspectiveCamera(30, 16 / 9, 0.1, 500)
  camera.updateMatrixWorld()
  return { scene, ground, water, glow, camera }
}

/** A running `ScreenReflections` on stand-ins, and a function drawing one frame. */
function running(onRefused?: () => void) {
  const w = world()
  const stage = fakeStage()
  const fake = fakeRenderer([w.ground, w.water, w.glow])
  const reflections = new ScreenReflections(stage, { late: [w.water], ...(onRefused ? { onRefused } : {}) })
  reflections.start()
  const frame = () => stage.pipeline!(fake.renderer, w.scene, w.camera)
  return { ...w, stage, fake, reflections, frame }
}

describe('ScreenReflections', () => {
  test('the scene first, then the copy, then the late objects, each object drawn once', () => {
    const { ground, water, glow, camera, fake, reflections, frame } = running()
    frame()
    expect(fake.draws).toHaveLength(2)
    // The ground in the first draw only; the water and anything transparent in the second only.
    expect(fake.draws[0]!.seen).toEqual([true, false, false])
    expect(fake.draws[1]!.seen).toEqual([false, true, true])
    expect(fake.blits).toEqual([640])
    // Between frames every object and the camera are on their own layers again: a raycast sees them all.
    for (const m of [ground, water, glow]) expect(m.layers.mask).toBe(1)
    expect(camera.layers.mask).toBe(1)
    expect(reflections.uniforms.uSceneEncoded.value).toBe(1)
    expect(reflections.uniforms.uSceneNearFar.value.toArray()).toEqual([0.1, 500])
  })

  test('the copy is two textures of its own, handed to three as external textures, sized with the drawing buffer', () => {
    const { fake, reflections, frame } = running()
    const { uSceneColor, uSceneDepth } = reflections.uniforms
    expect(uSceneColor.value.isExternalTexture).toBe(true)
    expect(uSceneDepth.value.isExternalTexture).toBe(true)
    frame()
    const [color, depth] = fake.made.filter((m) => m.kind === 'texture')
    const fbo = fake.made.find((m) => m.kind === 'framebuffer')!
    expect(uSceneColor.value.sourceTexture).toBe(color)
    expect(uSceneDepth.value.sourceTexture).toBe(depth)
    expect(fbo.attached).toEqual([color, depth])
    expect(color!.size).toEqual([640, 360])
    // A new drawing buffer size: new textures at it, the old ones freed.
    fake.settings.width = 1280
    fake.settings.height = 720
    frame()
    expect(color!.deleted && depth!.deleted && fbo.deleted).toBe(true)
    expect((uSceneColor.value.sourceTexture as unknown as Made).size).toEqual([1280, 720])
    expect(fake.blits).toEqual([640, 1280])
  })

  test("three's GL state is as it holds it: the canvas bound to read and draw, its cache reset only when the copy is made", () => {
    const { fake, frame } = running()
    frame()
    // Making the copy binds textures and a framebuffer three keeps a cache of: reset once.
    expect(fake.resets()).toBe(1)
    expect(fake.bound.texture).toBeNull()
    const binds = fake.textureBinds()
    for (let i = 0; i < 3; i++) frame()
    // A steady frame touches no texture unit, and leaves the canvas bound as three last bound it.
    expect(fake.resets()).toBe(1)
    expect(fake.textureBinds()).toBe(binds)
    expect(fake.bound.read).toBeNull()
    expect(fake.bound.draw).toBeNull()
  })

  test('a refused blit puts the stage back for good and says so once', () => {
    let told = 0
    const { fake, stage, reflections, frame } = running(() => told++)
    fake.settings.blitError = INVALID_OPERATION
    frame()
    expect(told).toBe(1)
    expect(stage.pipeline).toBeNull()
    expect(reflections.refused).toBe(true)
    expect(reflections.running).toBe(false)
    expect(reflections.start()).toBe(false)
    expect(stage.pipeline).toBeNull()
    // That frame still drew the water, as the caller now has it.
    expect(fake.draws).toHaveLength(2)
  })

  test('a framebuffer the context will not complete is refused the same way, the frame drawn whole', () => {
    let told = 0
    const { fake, stage, reflections, frame } = running(() => told++)
    fake.settings.status = FRAMEBUFFER_INCOMPLETE_ATTACHMENT
    frame()
    expect(told).toBe(1)
    expect(reflections.refused).toBe(true)
    expect(stage.pipeline).toBeNull()
    expect(fake.blits).toEqual([])
    expect(fake.draws).toHaveLength(1)
    expect(fake.draws[0]!.seen).toEqual([true, true, true])
  })

  test('only the first blit is checked: an error after it is not the blit refusing', () => {
    const { fake, reflections, frame } = running()
    frame()
    fake.settings.blitError = INVALID_OPERATION
    frame()
    expect(reflections.refused).toBe(false)
  })

  test('a lost context drops the copy; once restored the next frame makes it anew and checks its blit again', () => {
    let told = 0
    const { fake, reflections, frame } = running(() => told++)
    frame()
    const first = reflections.uniforms.uSceneColor.value.sourceTexture
    fake.settings.lost = true
    fake.canvas.dispatchEvent(new Event('webglcontextlost'))
    expect(reflections.uniforms.uSceneColor.value.sourceTexture).toBeNull()
    // Frames while it is lost are the stage's own, and no refusal: a lost context completes no framebuffer.
    fake.settings.status = 0
    const drawn = fake.draws.length
    frame()
    expect(fake.draws).toHaveLength(drawn + 1)
    expect(reflections.refused).toBe(false)
    expect(fake.made.filter((m) => m.kind === 'framebuffer')).toHaveLength(1)
    fake.settings.status = FRAMEBUFFER_COMPLETE
    fake.settings.lost = false
    fake.canvas.dispatchEvent(new Event('webglcontextrestored'))
    fake.settings.blitError = INVALID_OPERATION
    frame()
    expect(reflections.uniforms.uSceneColor.value.sourceTexture).not.toBe(first)
    expect(fake.made.filter((m) => m.kind === 'framebuffer')).toHaveLength(2)
    // The restored context refused the copy: checked again, so the stage's own frame is back.
    expect(told).toBe(1)
  })

  test('dispose frees the copy and stops watching the canvas', () => {
    const { fake, stage, reflections, frame } = running()
    frame()
    reflections.dispose()
    expect(stage.pipeline).toBeNull()
    expect(fake.made.every((m) => m.deleted)).toBe(true)
    expect(reflections.uniforms.uSceneColor.value.sourceTexture).toBeNull()
    // A restore after dispose makes nothing.
    fake.canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(fake.made).toHaveLength(3)
  })

  test('an orthographic camera draws the stage way', () => {
    const { scene, water } = world()
    const stage = fakeStage()
    const fake = fakeRenderer([water])
    new ScreenReflections(stage, { late: [water] }).start()
    stage.pipeline!(fake.renderer, scene, new OrthographicCamera())
    expect(fake.draws).toHaveLength(1)
    expect(fake.blits).toEqual([])
    expect(fake.made).toEqual([])
  })

  test('stop hands the frame back; starting twice sets it once', () => {
    const stage = fakeStage()
    let set = 0
    const counting = { setPipeline: (p: Pipeline | null) => (set++, stage.setPipeline(p)) }
    const reflections = new ScreenReflections(counting, { late: [] })
    reflections.start()
    reflections.start()
    expect(set).toBe(1)
    reflections.stop()
    expect(stage.pipeline).toBeNull()
    expect(reflections.running).toBe(false)
  })

  // The copy goes through public three APIs only, so a three upgrade cannot move what it reaches into.
  test("reaches into none of three's internals", () => {
    const source = readFileSync(new URL('../src/render/screen-reflections.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/__webgl|\.properties\b|initRenderTarget/)
  })
})

describe('screenRayGlsl', () => {
  test('marches the steps asked, reading depth with textureLod only', () => {
    const glsl = screenRayGlsl(12, 3)
    expect(glsl).toContain('i <= 12;')
    expect(glsl).toContain('j < 3;')
    expect(glsl).toContain('vec4 screenHit(vec3 p, vec3 r, float reach)')
    // A plain texture() in the loop makes D3D's compiler unroll it (0.24 to 0.74 ms, 2026-12-16).
    expect(glsl).not.toMatch(/\btexture\(/)
    expect(glsl).not.toMatch(/undefined|NaN/)
  })

  test('declares every uniform ScreenReflections feeds', () => {
    const glsl = screenRayGlsl()
    const reflections = new ScreenReflections(fakeStage(), { late: [] })
    for (const name of Object.keys(reflections.uniforms)) expect(glsl).toMatch(new RegExp(`uniform \\w+ ${name};`))
  })
})
