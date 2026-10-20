import { Color, NeutralToneMapping, OrthographicCamera, Scene, WebGLRenderer, type Camera, type ToneMapping } from 'three'
import { nearestAngle, oklchToLinear, progress, type Oklch, type Tween } from '../math'
import { FrameClock } from '../runtime'
import type { LookRig } from './look'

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
  /** The clock everything on this stage animates by; pass one in to share it (with sound, say). */
  readonly clock?: FrameClock
  /** Frame rate while only ambient motion is on. Default 30. */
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
}

type Hook = (now: number) => void

/**
 * Renderer, orthographic camera, and a render-on-demand loop. The loop runs only while something
 * is animating (`wake(until)`), or at a capped rate while ambient motion is on; otherwise it stops
 * and the GPU idles at zero frames. Everything on the stage reads one clock (`now()`, seconds), and
 * shaders read the same time through `uniforms.uTime`.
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

  private readonly before = new Set<Hook>()
  private readonly after = new Set<Hook>()
  private readonly options: Required<Omit<StageOptions, 'clock' | 'background' | 'toneMapping' | 'capture' | 'antialias'>>
  private readonly resizer: ResizeObserver
  private readonly mirror: HTMLImageElement | null
  private running = false
  private busyUntil = 0
  private ambient = false
  private frameCap = 0
  private lastFrame = 0
  private view: CameraAngles
  private glideTo: (Tween & { from: CameraAngles; to: CameraAngles; zoomFrom: number; zoomTo: number }) | null = null
  private radius = 4
  private spin = 0
  private spun = 0
  private shift = 0
  private shiftTo: (Tween & { from: number; to: number }) | null = null
  private look: LookRig | null = null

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
    }
    this.clock = clock
    this.view = this.options.view
    this.renderer = new WebGLRenderer({ canvas, antialias, alpha: background === null, powerPreference: 'high-performance', preserveDrawingBuffer: capture })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, pixelRatioCap))
    this.renderer.toneMapping = toneMapping
    if (background) this.scene.background = new Color(...oklchToLinear(background))
    this.mirror = capture ? canvas.parentElement!.insertBefore(new Image(), canvas.nextSibling) : null
    if (this.mirror) this.mirror.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none'
    this.resizer = new ResizeObserver(() => this.resize())
    this.resizer.observe(canvas)
    this.resize()
  }

  now(): number {
    return this.clock.now()
  }

  /** Pins the clock (deterministic captures, pause, scrubbing); null resumes real time. */
  freeze(at: number | null): void {
    this.clock.freeze(at)
    this.wake()
  }

  /** Render at least one frame, and keep rendering until `until` on the stage clock. */
  wake(until = 0): void {
    this.busyUntil = Math.max(this.busyUntil, until)
    if (this.running) return
    this.running = true
    this.renderer.setAnimationLoop(() => this.tick())
  }

  /** Runs before each frame renders, with the stage clock: where tweens move things. Returns its remover. */
  onFrame(hook: Hook): () => void {
    this.before.add(hook)
    return () => this.before.delete(hook)
  }

  /** Runs after each rendered frame: metrics, captures. Returns its remover. */
  onRendered(hook: Hook): () => void {
    this.after.add(hook)
    return () => this.after.delete(hook)
  }

  /** Ambient motion (idle sways, drifting light) keeps a low frame rate going even when nothing else animates. */
  setAmbient(on: boolean): void {
    this.ambient = on
    this.uniforms.uAmbient.value = on ? 1 : 0
    this.wake()
  }

  setPixelRatioCap(cap: number): void {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, cap))
    this.resize()
  }

  /** The most frames per second rendered while busy; 0 is the display's own rate. */
  setFrameCap(fps: number): void {
    this.frameCap = fps
    this.wake()
  }

  /** Draw calls and triangles in the last rendered frame. */
  get drawn(): { calls: number; triangles: number } {
    const { calls, triangles } = this.renderer.info.render
    return { calls, triangles }
  }

  /** At zoom 1 the view's shorter side spans a circle of this radius (world units) around the target. */
  fit(radius: number): void {
    this.radius = radius
    this.resize()
  }

  setZoom(zoom: number): void {
    const [min, max] = this.options.zoom
    this.camera.zoom = Math.min(max, Math.max(min, zoom))
    this.frustum()
    this.wake()
  }

  zoomBy(factor: number): void {
    this.setZoom(this.camera.zoom * factor)
  }

  /** Camera angles right now, turntable spin included. */
  get angles(): CameraAngles {
    return { pitch: this.view.pitch, yaw: this.view.yaw + this.spun }
  }

  /** Glide (or jump) to a view and zoom, turning the short way round. */
  setView(to: CameraAngles, { zoom = this.camera.zoom, animate = true }: { zoom?: number; animate?: boolean } = {}): void {
    this.view = { pitch: this.view.pitch, yaw: this.view.yaw + this.spun }
    this.spun = 0
    const target = { pitch: to.pitch, yaw: nearestAngle(this.view.yaw, to.yaw) }
    if (!animate) {
      this.view = target
      this.glideTo = null
      this.setZoom(zoom)
      return
    }
    const start = this.now()
    this.glideTo = { start, seconds: this.options.glideSeconds, from: this.view, to: target, zoomFrom: this.camera.zoom, zoomTo: zoom }
    this.wake(start + this.options.glideSeconds)
  }

  /**
   * Render through a perspective look-around camera instead of the orthographic one; null goes back.
   * While it's set, `orbit` turns its head. The orthographic camera keeps its own view meanwhile.
   */
  setLook(rig: LookRig | null): void {
    this.look = rig
    this.wake()
  }

  /** The camera frames are rendered through right now: the look-around rig's while set, else the orthographic one. */
  get activeCamera(): Camera {
    return this.look?.camera ?? this.camera
  }

  /** Turn the camera around its target by a drag (or the look-around camera's head). Pitch stays inside the limits. */
  orbit(dYaw: number, dPitch: number): void {
    if (this.look) {
      // Grab the world: the head turns with the drag, where an orbit swings the camera against it.
      this.look.turn(-dYaw, -dPitch)
      this.wake()
      return
    }
    const [min, max] = this.options.pitch
    this.glideTo = null
    this.view = { yaw: this.view.yaw + dYaw, pitch: Math.min(max, Math.max(min, this.view.pitch + dPitch)) }
    this.wake()
  }

  /** Circle the target at `rate` radians per second; 0 stops, keeping the angle reached. Off under reduced motion. */
  turn(rate: number): void {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.view = { ...this.view, yaw: this.view.yaw + this.spun }
    this.spun = 0
    this.spin = still ? 0 : rate
    this.wake()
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
      this.wake()
      return
    }
    const start = this.now()
    this.shiftTo = { start, seconds: this.options.glideSeconds, from: this.shift, to: fraction }
    this.wake(start + this.options.glideSeconds)
  }

  /** Stop rendering and release the GPU context, observers, and the capture mirror. */
  dispose(): void {
    this.renderer.setAnimationLoop(null)
    this.running = false
    this.resizer.disconnect()
    this.before.clear()
    this.after.clear()
    this.mirror?.remove()
    this.renderer.dispose()
    // dispose() frees Three's resources but keeps the context; browsers cap live WebGL contexts per page.
    this.renderer.forceContextLoss()
  }

  private tick(): void {
    const now = this.now()
    const busy = now < this.busyUntil || this.spin !== 0 || this.shiftTo !== null
    // A frozen clock can't move anything, so one frame says it all; anything that changes the
    // scene while frozen (a sync, an orbit, a new freeze time) wakes the stage for another.
    if (this.clock.isFrozen || (!busy && !this.ambient)) {
      this.render(now)
      this.renderer.setAnimationLoop(null)
      this.running = false
      return
    }
    if (!busy && now - this.lastFrame < 1 / this.options.ambientFps) return
    // Under a cap, skip display frames that come sooner than it allows.
    if (this.frameCap && now - this.lastFrame < 1 / this.frameCap - 0.002) return
    this.render(now)
  }

  private render(now: number): void {
    // Frame gaps past a tenth of a second (a hidden tab, a stall) don't fling the camera round.
    this.spun += this.spin * Math.min(0.1, Math.max(0, now - this.lastFrame))
    this.lastFrame = now
    this.uniforms.uTime.value = now
    if (this.shiftTo) {
      const { from, to } = this.shiftTo
      this.shift = from + (to - from) * progress(this.shiftTo, now)
      if (now >= this.shiftTo.start + this.shiftTo.seconds) this.shiftTo = null
      this.frustum()
    }
    for (const hook of this.before) hook(now)
    if (this.glideTo) {
      const e = progress(this.glideTo, now)
      const { from, to, zoomFrom, zoomTo } = this.glideTo
      this.view = { pitch: from.pitch + (to.pitch - from.pitch) * e, yaw: from.yaw + (to.yaw - from.yaw) * e }
      this.camera.zoom = zoomFrom + (zoomTo - zoomFrom) * e
      this.frustum()
      if (now >= this.glideTo.start + this.glideTo.seconds) this.glideTo = null
    }
    this.place()
    const { clientWidth: w, clientHeight: h } = this.canvas
    this.look?.update(w / Math.max(1, h))
    const start = performance.now()
    this.renderer.render(this.scene, this.activeCamera)
    this.renderMs = performance.now() - start
    this.frames++
    if (this.mirror) this.mirror.src = this.canvas.toDataURL()
    for (const hook of this.after) hook(now)
  }

  private place(): void {
    const { pitch, yaw } = this.angles
    const { target } = this.options
    // Far enough that nothing in a scene this size is clipped; an orthographic view doesn't change with distance.
    const d = Math.max(30, this.radius * 6)
    this.camera.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * d, target.y + Math.sin(pitch) * d, target.z + Math.cos(yaw) * Math.cos(pitch) * d)
    // Looking straight down, "up" on screen is the far side as seen from this yaw.
    if (pitch > 1.5) this.camera.up.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    else this.camera.up.set(0, 1, 0)
    this.camera.lookAt(target.x, target.y, target.z)
    this.camera.far = d * 2
    this.camera.updateProjectionMatrix()
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.frustum()
    this.wake()
  }

  /** Half the view's height in world units at zoom 1, so the fitted circle shows on a portrait screen too. */
  private halfHeight(): number {
    const { clientWidth: w, clientHeight: h } = this.canvas
    return this.radius / Math.min(1, w / h)
  }

  private frustum(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    const aspect = w / h
    const half = this.halfHeight()
    // Three zooms about the frustum's center, so the shift is divided by the zoom to stay a true fraction of the view.
    const shift = (this.shift * 2 * half * aspect) / this.camera.zoom
    Object.assign(this.camera, { left: -half * aspect - shift, right: half * aspect - shift, top: half, bottom: -half, near: 0.1 })
    this.camera.updateProjectionMatrix()
  }
}
