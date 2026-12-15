import { NeutralToneMapping, WebGLRenderer } from 'three'

/**
 * One offscreen renderer for every still picture a game's UI draws (a portrait, a sheet of frames),
 * made on first use and kept. A fresh renderer per picture means a new WebGL context with every
 * shader compiled again: Churn measured 107 ms of frozen page for one turntable that way. Jobs queue
 * for it one at a time, and between them its canvas shrinks to a pixel, so it holds no big buffers.
 *
 * A job sizes the canvas, draws (several cells with `setViewport` and `setScissor` if it likes) and
 * reads the result back once (`domElement.toDataURL`, or `createImageBitmap(domElement)`). The
 * page's own Stage is never involved, so an idle stage stays idle while a picture is painted.
 */

/** What the painter needs of a renderer: a test can hand it a stand-in. */
export interface Paintable {
  setSize(width: number, height: number, updateStyle?: boolean): void
  dispose(): void
}

/** A transparent, antialiased renderer at pixel ratio 1 whose drawing survives the frame, so it can be read back. */
export function offscreenRenderer(): WebGLRenderer {
  const renderer = new WebGLRenderer({ canvas: document.createElement('canvas'), alpha: true, antialias: true, preserveDrawingBuffer: true })
  renderer.toneMapping = NeutralToneMapping
  renderer.setClearColor(0x000000, 0)
  renderer.setPixelRatio(1)
  return renderer
}

export class Painter<R extends Paintable> {
  private renderer: R | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private disposed = false

  /** `make` builds the renderer on the first job. */
  constructor(private readonly make: () => R) {}

  /** Runs a job when the ones before it are done. A job that throws rejects its own promise only. */
  paint<T>(job: (renderer: R) => T | Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('The painter was disposed.'))
    const run = this.queue.then(async () => {
      this.renderer ??= this.make()
      try {
        return await job(this.renderer)
      } finally {
        this.renderer.setSize(1, 1, false)
      }
    })
    this.queue = run.catch(() => {})
    return run
  }

  /** Frees the renderer once the jobs already queued are done; jobs asked for after this reject. */
  dispose(): Promise<void> {
    this.disposed = true
    return this.queue.then(() => {
      this.renderer?.dispose()
      this.renderer = null
    })
  }
}

/** A painter on `offscreenRenderer`: what a game's UI wants. */
export const webglPainter = (): Painter<WebGLRenderer> => new Painter(offscreenRenderer)
