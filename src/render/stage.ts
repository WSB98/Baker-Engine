import { Color, NeutralToneMapping, OrthographicCamera, Scene, WebGLRenderer, type Camera, type Object3D, type ToneMapping } from 'three'
import { nearestAngle, oklchToLinear, progress, type Oklch, type Tween } from '../math'
import { divisor, due, FrameClock, prof, RefreshMeter } from '../runtime'

/** Camera angles in radians: pitch above the ground plane, yaw around the vertical axis. */
export interface CameraAngles {
  readonly pitch: number
  readonly yaw: number
}

const deg = (d: number) => (d * Math.PI) / 180

/** An isometric-style three-quarter view. */
export const ISO: CameraAngles = { pitch: deg(44), yaw: deg(-38) }
/** Straight down: the fixed-camera 2D mode. Not exactly 90 degrees, so the camera's up vector stays defined. */
export const TOP: CameraAngles = { pitch: deg(89.9), yaw: 0 }

export interface Point3 {
  readonly x: number
  readonly y: number
  readonly z: number
}

/**
 * A camera a stage can render through instead of its orthographic one (`Stage.setLook`): a head
 * turning on the spot (`LookRig`), a seat at a board (`SeatRig`).
 */
export interface CameraRig {
  readonly camera: Camera
  /** Where it looks right now, for things that face or fade by the view. */
  readonly angles: CameraAngles
  /** A drag, radians: the rig orbits or turns its head, whichever its convention is. */
  orbit(dYaw: number, dPitch: number): void
  /** The wheel or a pinch: in above 1, out below. Rigs that can't lean ignore it. */
  zoomBy?(factor: number): void
  /**
   * Place the camera for a frame: `dt` seconds since the last one (Infinity snaps), the canvas in CSS
   * pixels. Returns whether it's still moving, so the stage keeps drawing until it settles.
   */
  update(dt: number, width: number, height: number): boolean
}

export interface StageOptions {
  /** Highest device pixel ratio rendered at; 1 is cheap, 2 is crisp. Default 2. */
  readonly pixelRatioCap?: number
  /**
   * Keep the drawing buffer and mirror each frame into an <img> over the canvas, because headless
   * Chrome does not composite WebGL canvases into screenshots. Dev pages only: it costs a copy per frame.
   */
  readonly capture?: boolean
  readonly antialias?: boolean
  /** Clear color; null leaves the canvas transparent over the page. */
  readonly background?: Oklch | null
  readonly toneMapping?: ToneMapping
  /**
   * The clock everything on this stage animates by; pass one in to share it (with sound, say). Its
   * source must be `performance.now()` in seconds (the default) for frame timestamps to line up.
   */
  readonly clock?: FrameClock
  /** Frame rate while only ambient motion is on, as the nearest even fraction of the display's; 0 is the display's own rate. Default 30. */
  readonly ambientFps?: number
  /** The starting view. Default `ISO`. */
  readonly view?: CameraAngles
  /** The camera's pitch limits for `orbit`, radians. Default 35 degrees to `TOP`. */
  readonly pitch?: readonly [min: number, max: number]
  readonly zoom?: readonly [min: number, max: number]
  /** Seconds a camera glide takes. Default 0.6. */
  readonly glideSeconds?: number
  /** The point the camera orbits and looks at. Default the origin. */
  readonly target?: Point3
  /** The orthographic camera draws at least this far, world units: scenery beyond the fitted view. Default twice its distance from the target. */
  readonly far?: number
}

type Hook = (now: number) => void

/**
 * Draws a frame in place of `renderer.render(scene, camera)`: a post-process that renders the scene
 * into its own target and then draws to the canvas (`PostPipeline`). It owns the whole frame.
 */
export type Pipeline = (renderer: WebGLRenderer, scene: Scene, camera: Camera) => void

/** Profiler counter keys for each frame reason, built once per reason so a frame never allocates one. */
const WHY_KEYS = new Map<string, string>()
const whyKey = (why: string): string => {
  let key = WHY_KEYS.get(why)
  if (!key) WHY_KEYS.set(why, (key = `why:${why}`))
  return key
}

/**
 * Renderer, orthographic camera, and a render-on-demand loop. The loop runs only while something
 * is animating (`wake(until)`), or at a capped rate while ambient motion is on; otherwise it stops
 * and the GPU idles at zero frames. Everything on the stage reads one clock (`now()`, seconds), and
 * shaders read the same time through `uniforms.uTime`.
 *
 * Pacing: every rate (the ambient rate, a frame cap) is a whole divisor of the display's measured
 * refresh, so each rendered frame lasts the same number of refreshes. While the loop runs, `now()`
 * holds the frame's own timestamp, the moment the display shows. Every frame has a reason (`why`):
 * what woke it, so a readout can say why the stage is drawing and at what rate.
 */
export class Stage {
  readonly scene = new Scene()
  readonly camera = new OrthographicCamera()
  readonly renderer: WebGLRenderer
  readonly clock: FrameClock
  /** Shared by every material on the stage: time in seconds, and 1 while ambient motion is on. */
  readonly uniforms = { uTime: { value: 0 }, uAmbient: { value: 0 } }
  /** Frames rendered so far, and how long the last one took to submit, ms: a metrics readout's source. */
  frames = 0
  renderMs = 0
  /** Why the last frame was drawn: a `wake` reason, `turn`, `shift`, `rig`, `ambient`, `settle` or `frozen`. */
  why = 'start'

  private readonly before = new Map<Hook, string>()
  private readonly after = new Set<Hook>()
  private readonly options: Required<Omit<StageOptions, 'clock' | 'background' | 'toneMapping' | 'capture' | 'antialias'>>
  private readonly resizer: ResizeObserver
  private readonly mirror: HTMLImageElement | null
  private readonly meter = new RefreshMeter()
  private running = false
  private rendering = false
  private busyUntil = 0
  private busyWhy = 'wake'
  /** A `wake` with nothing to wait for asked for a frame: drawn on the next refresh the cap allows, whatever the ambient rate. */
  private dirty: string | null = null
  /** The last frame was busy: the first one after it is drawn at once, so an animation's end never waits on the ambient rate. */
  private wasBusy = false
  private rigMoving = false
  private ambient = false
  private ambientFps: number
  private frameCap = 0
  /** Stage-clock time of the last rendered frame, and its animation-frame timestamp, seconds. */
  private lastFrame = 0
  private lastVsync = -Infinity
  private size = { width: 0, height: 0, ratio: 0 }
  private pixelRatioCap: number
  /** Canvas pixels per drawing-buffer pixel: a post pass with a low internal resolution sets it (`setBufferScale`). */
  private bufferScale = 1
  private view: CameraAngles
  private glideTo: (Tween & { from: CameraAngles; to: CameraAngles; zoomFrom: number; zoomTo: number }) | null = null
  private radius = 4
  private spin = 0
  private spun = 0
  private shift = 0
  private shiftTo: (Tween & { from: number; to: number }) | null = null
  private look: CameraRig | null = null
  private pipeline: Pipeline | null = null

  constructor(
    readonly canvas: HTMLCanvasElement,
    { pixelRatioCap = 2, capture = false, antialias = true, background = null, toneMapping = NeutralToneMapping, clock = new FrameClock(), ...rest }: StageOptions = {},
  ) {
    this.options = {
      pixelRatioCap,
      ambientFps: rest.ambientFps ?? 30,
      view: rest.view ?? ISO,
      pitch: rest.pitch ?? [deg(35), TOP.pitch],
      zoom: rest.zoom ?? [0.5, 6],
      glideSeconds: rest.glideSeconds ?? 0.6,
      target: rest.target ?? { x: 0, y: 0, z: 0 },
      far: rest.far ?? 0,
    }
    this.clock = clock
    this.ambientFps = this.options.ambientFps
    this.view = this.options.view
    this.pixelRatioCap = pixelRatioCap
    this.renderer = new WebGLRenderer({ canvas, antialias, alpha: background === null, powerPreference: 'high-performance', preserveDrawingBuffer: capture })
    this.renderer.setPixelRatio(this.displayRatio)
    this.renderer.toneMapping = toneMapping
    if (background) this.scene.background = new Color(...oklchToLinear(background))
    this.mirror = capture ? canvas.parentElement!.insertBefore(new Image(), canvas.nextSibling) : null
    if (this.mirror) this.mirror.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;image-rendering:pixelated'
    this.resizer = new ResizeObserver(() => this.resize())
    this.resizer.observe(canvas)
    this.resize()
  }

  now(): number {
    return this.clock.now()
  }

  /** The display's refresh rate, as measured from the frames the loop has seen; 60 until it has run. */
  get refreshHz(): number {
    return this.meter.hz
  }

  /** Pins the clock (deterministic captures, pause, scrubbing); null resumes real time. */
  freeze(at: number | null): void {
    this.clock.freeze(at)
    this.wake(0, 'freeze')
  }

  /**
   * Render at least one frame, and keep rendering until `until` on the stage clock. `why` names what
   * woke it (`piece`, `fx`, `input`): the reason frames are drawn, read back through `why` and the profiler.
   */
  wake(until = 0, why = 'wake'): void {
    if (until > this.busyUntil) {
      this.busyUntil = until
      this.busyWhy = why
    }
    // A hook asking for frames while one renders is already in one; only a change between frames is news.
    if (!this.rendering) this.dirty ??= why
    if (this.running) return
    this.running = true
    // Waking from idle, the first step is one display refresh, not the whole idle gap.
    this.lastFrame = Math.max(this.lastFrame, this.now() - this.meter.period)
    this.renderer.setAnimationLoop((ms) => this.tick(ms))
  }

  /**
   * Runs before each frame renders, after the camera has moved, with the stage clock: where tweens
   * move things. `name` is its profiler scope. Returns its remover.
   */
  onFrame(hook: Hook, name = 'hook'): () => void {
    this.before.set(hook, name)
    return () => this.before.delete(hook)
  }

  /** Runs after each rendered frame: metrics, captures. Returns its remover. */
  onRendered(hook: Hook): () => void {
    this.after.add(hook)
    return () => this.after.delete(hook)
  }

  /** Ambient motion (idle sways, drifting light, a living backdrop) keeps a low frame rate going even when nothing else animates. */
  setAmbient(on: boolean): void {
    this.ambient = on
    this.uniforms.uAmbient.value = on ? 1 : 0
    this.wake(0, 'ambient')
  }

  /** The ambient frame rate, as the nearest even fraction of the display's; 0 is the display's own rate. */
  setAmbientRate(fps: number): void {
    this.ambientFps = fps
    this.wake(0, 'ambient')
  }

  setPixelRatioCap(cap: number): void {
    this.pixelRatioCap = cap
    this.resize()
  }

  /** Device pixels per CSS pixel the stage draws for: the screen's, up to the cap. */
  get displayRatio(): number {
    return Math.min(devicePixelRatio, this.pixelRatioCap)
  }

  /**
   * Draw `scale` times coarser than `displayRatio`, letting the page upscale the canvas (CSS
   * `image-rendering: pixelated` keeps it crisp). A post pass with a low internal resolution sets this
   * so the drawing buffer *is* that resolution: no full-size buffer to fill, and, with hardware
   * acceleration off, no full-size frame for the browser to read back and composite (2026-11-18).
   */
  setBufferScale(scale: number): void {
    const s = scale >= 1 ? scale : 1
    if (s === this.bufferScale) return
    this.bufferScale = s
    this.resize()
  }

  /** The most frames per second rendered, as the nearest even fraction of the display's; 0 is the display's own rate. */
  setFrameCap(fps: number): void {
    this.frameCap = fps
    this.wake()
  }

  /** Draw calls and triangles in the last rendered frame. */
  get drawn(): { calls: number; triangles: number } {
    const { calls, triangles } = this.renderer.info.render
    return { calls, triangles }
  }

  /**
   * Compile every shader `object` needs before it's shown, off the frame where the browser can
   * (`KHR_parallel_shader_compile`), so its first frame doesn't stall on the compiler: add it to the
   * scene once this resolves. Defaults to the whole scene.
   */
  async warm(object: Object3D = this.scene): Promise<void> {
    await this.renderer.compileAsync(object, this.activeCamera, this.scene)
  }

  /** At zoom 1 the view's shorter side spans a circle of this radius (world units) around the target. */
  fit(radius: number): void {
    this.radius = radius
    this.frustum()
    this.wake(0, 'resize')
  }

  setZoom(zoom: number): void {
    const [min, max] = this.options.zoom
    this.camera.zoom = Math.min(max, Math.max(min, zoom))
    this.frustum()
    this.wake(0, 'zoom')
  }

  /** Zoom the orthographic camera, or lean the look rig in or out while one is set. */
  zoomBy(factor: number): void {
    if (this.look) {
      this.look.zoomBy?.(factor)
      this.wake(0, 'input')
      return
    }
    this.setZoom(this.camera.zoom * factor)
  }

  /** Camera angles right now: the look rig's while one is set, else the orthographic view's, turntable spin included. */
  get angles(): CameraAngles {
    if (this.look) return this.look.angles
    return { pitch: this.view.pitch, yaw: this.view.yaw + this.spun }
  }

  /** Glide (or jump) to a view and zoom, turning the short way round. An angle left out stays where it is (the yaw a turntable reached, say). */
  setView(to: Partial<CameraAngles>, { zoom = this.camera.zoom, animate = true }: { zoom?: number; animate?: boolean } = {}): void {
    this.view = { pitch: this.view.pitch, yaw: this.view.yaw + this.spun }
    this.spun = 0
    const target = { pitch: to.pitch ?? this.view.pitch, yaw: nearestAngle(this.view.yaw, to.yaw ?? this.view.yaw) }
    if (!animate) {
      this.view = target
      this.glideTo = null
      this.setZoom(zoom)
      return
    }
    const start = this.now()
    this.glideTo = { start, seconds: this.options.glideSeconds, from: this.view, to: target, zoomFrom: this.camera.zoom, zoomTo: zoom }
    this.wake(start + this.options.glideSeconds, 'glide')
  }

  /**
   * Render through a camera rig (a perspective look-around head, a seat at a board) instead of the
   * orthographic camera; null goes back. While it's set, `orbit` and `zoomBy` go to the rig and
   * `angles` reads it. The orthographic camera keeps its own view meanwhile.
   */
  setLook(rig: CameraRig | null): void {
    this.look = rig
    this.wake(0, 'look')
  }

  /**
   * Draw each frame through `draw` instead of rendering the scene straight to the canvas; null goes
   * back. One pipeline at a time: setting one replaces the last.
   */
  setPipeline(draw: Pipeline | null): void {
    this.pipeline = draw
    this.wake(0, 'pipeline')
  }

  get looking(): boolean {
    return this.look !== null
  }

  /** The camera frames are rendered through right now: the look rig's while set, else the orthographic one. */
  get activeCamera(): Camera {
    return this.look?.camera ?? this.camera
  }

  /** Turn the camera around its target by a drag (or the look rig, its way). Pitch stays inside the limits. */
  orbit(dYaw: number, dPitch: number): void {
    if (this.look) {
      this.look.orbit(dYaw, dPitch)
      this.wake(0, 'input')
      return
    }
    const [min, max] = this.options.pitch
    this.glideTo = null
    this.view = { yaw: this.view.yaw + dYaw, pitch: Math.min(max, Math.max(min, this.view.pitch + dPitch)) }
    this.wake(0, 'input')
  }

  /** Circle the target at `rate` radians per second; 0 stops, keeping the angle reached. Off under reduced motion. */
  turn(rate: number): void {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.view = { ...this.view, yaw: this.view.yaw + this.spun }
    this.spun = 0
    this.spin = still ? 0 : rate
    this.wake(0, 'turn')
  }

  /**
   * Slide the target sideways on screen by a fraction of the view's width (0.2 puts it right of
   * center), leaving a side free for UI. Shifts the frustum, not the camera, so the angle the scene
   * is seen from never changes.
   */
  setShift(fraction: number, animate = true): void {
    if (!animate) {
      this.shift = fraction
      this.shiftTo = null
      this.frustum()
      this.wake(0, 'shift')
      return
    }
    const start = this.now()
    this.shiftTo = { start, seconds: this.options.glideSeconds, from: this.shift, to: fraction }
    this.wake(start + this.options.glideSeconds, 'shift')
  }

  /** Stop rendering and release the GPU context, observers, and the capture mirror. */
  dispose(): void {
    this.stop()
    this.resizer.disconnect()
    this.before.clear()
    this.after.clear()
    this.mirror?.remove()
    this.renderer.dispose()
    // dispose() frees Three's resources but keeps the context; browsers cap live WebGL contexts per page.
    this.renderer.forceContextLoss()
  }

  /** What keeps the stage drawing at full rate right now, or null when nothing does. */
  private busy(now: number): string | null {
    if (now < this.busyUntil) return this.busyWhy
    if (this.spin !== 0) return 'turn'
    if (this.shiftTo) return 'shift'
    if (this.rigMoving) return 'rig'
    return null
  }

  private tick(ms: number): void {
    const t = ms / 1000
    const period = this.meter.sample(t)
    this.clock.hold(t)
    const now = this.now()
    const busy = this.busy(now)
    // A frozen clock can't move anything, so one frame says it all; anything that changes the
    // scene while frozen (a sync, an orbit, a new freeze time) wakes the stage for another.
    if (this.clock.isFrozen || (!busy && !this.ambient)) {
      this.render(now, this.clock.isFrozen ? 'frozen' : (this.dirty ?? 'settle'))
      // A frame can leave something moving (a rig easing toward a new framing): keep going.
      if (this.clock.isFrozen || !this.busy(now)) this.stop()
      return
    }
    // Busy frames, a requested one, and the first after busy ends come at the cap's rate; ambient ones at the slower of it and the ambient rate.
    const urgent = busy !== null || this.dirty !== null || this.wasBusy
    const hz = 1 / period
    const n = urgent ? divisor(hz, this.frameCap) : Math.max(divisor(hz, this.frameCap), divisor(hz, this.ambientFps))
    if (!due(t, this.lastVsync, n, period)) return
    this.lastVsync = t
    this.render(now, busy ?? this.dirty ?? (this.wasBusy ? 'settle' : 'ambient'))
  }

  private stop(): void {
    this.renderer.setAnimationLoop(null)
    this.running = false
    this.wasBusy = false
    this.meter.pause()
    this.clock.hold(null)
  }

  private render(now: number, why: string): void {
    this.why = why
    this.dirty = null
    // Frame gaps past a tenth of a second (a hidden tab, a stall) don't fling the camera round.
    const dt = Math.min(0.1, Math.max(0, now - this.lastFrame))
    this.lastFrame = now
    prof.begin('update')
    this.spun += this.spin * dt
    this.uniforms.uTime.value = now
    if (this.shiftTo) {
      const { from, to } = this.shiftTo
      this.shift = from + (to - from) * progress(this.shiftTo, now)
      if (now >= this.shiftTo.start + this.shiftTo.seconds) this.shiftTo = null
      this.frustum()
    }
    if (this.glideTo) {
      const e = progress(this.glideTo, now)
      const { from, to, zoomFrom, zoomTo } = this.glideTo
      this.view = { pitch: from.pitch + (to.pitch - from.pitch) * e, yaw: from.yaw + (to.yaw - from.yaw) * e }
      this.camera.zoom = zoomFrom + (zoomTo - zoomFrom) * e
      this.frustum()
      if (now >= this.glideTo.start + this.glideTo.seconds) this.glideTo = null
    }
    this.place()
    // A frozen clock never advances, so a rig snaps to where it's going.
    this.rigMoving = this.look?.update(this.clock.isFrozen ? Infinity : dt, this.canvas.clientWidth, this.canvas.clientHeight) ?? false
    // The camera has moved before anything that projects through it (labels over the scene, viewability) runs.
    this.rendering = true
    try {
      for (const [hook, name] of this.before) {
        prof.begin(name)
        hook(now)
        prof.end(name)
      }
    } finally {
      this.rendering = false
    }
    prof.end('update')
    prof.begin('render')
    const start = performance.now()
    if (this.pipeline) this.pipeline(this.renderer, this.scene, this.activeCamera)
    else this.renderer.render(this.scene, this.activeCamera)
    this.renderMs = performance.now() - start
    prof.end('render')
    this.frames++
    this.wasBusy = this.busy(now) !== null
    if (prof.enabled) {
      prof.count(whyKey(why))
      prof.count('draws', this.renderer.info.render.calls)
      prof.frame()
    }
    if (this.mirror) this.mirror.src = this.canvas.toDataURL()
    for (const hook of this.after) hook(now)
  }

  private place(): void {
    const { pitch } = this.view
    const yaw = this.view.yaw + this.spun
    const { target } = this.options
    // Far enough that nothing in a scene this size is clipped; an orthographic view doesn't change with distance.
    const d = Math.max(30, this.radius * 6)
    this.camera.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * d, target.y + Math.sin(pitch) * d, target.z + Math.cos(yaw) * Math.cos(pitch) * d)
    // Looking straight down, "up" on screen is the far side as seen from this yaw.
    if (pitch > 1.5) this.camera.up.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    else this.camera.up.set(0, 1, 0)
    this.camera.lookAt(target.x, target.y, target.z)
    this.camera.far = Math.max(d * 2, this.options.far)
    this.camera.updateProjectionMatrix()
  }

  /** Size the drawing buffer to the canvas, only when its size or pixel ratio changed: a resize clears the buffer. */
  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas
    if (!width || !height) return
    const ratio = this.displayRatio / this.bufferScale
    const size = this.size
    if (width === size.width && height === size.height && ratio === size.ratio) return
    this.size = { width, height, ratio }
    if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(width, height, false)
    this.frustum()
    this.wake(0, 'resize')
  }

  /** Half the view's height in world units at zoom 1, so the fitted circle shows on a portrait screen too. */
  get halfHeight(): number {
    const { clientWidth: w, clientHeight: h } = this.canvas
    return this.radius / Math.min(1, w / h)
  }

  private frustum(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    const aspect = w / h
    const half = this.halfHeight
    // Three zooms about the frustum's center, so the shift is divided by the zoom to stay a true fraction of the view.
    const shift = (this.shift * 2 * half * aspect) / this.camera.zoom
    Object.assign(this.camera, { left: -half * aspect - shift, right: half * aspect - shift, top: half, bottom: -half, near: 0.1 })
    this.camera.updateProjectionMatrix()
  }
}
