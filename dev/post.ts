import { BoxGeometry, Color, DirectionalLight, HemisphereLight, Mesh, MeshLambertMaterial, PlaneGeometry } from 'three'
import { roll, seedRng, type Rolls } from '../src/kernel'
import { oklchToLinear, type Oklch } from '../src/math'
import { LookRig, POST_DEFAULTS, PostPipeline, Stage, type PostFog, type PostOptions, type PostSettings } from '../src/render'

/**
 * The post pass's dev page: flat-shaded blocks and ramps receding down a long yard, seen standing in
 * it (a perspective LookRig) or from above (the stage's orthographic camera), through `PostPipeline`.
 *   ?preset=lethal   the whole look at once; the options below override it
 *   ?height=360 ?posterize=8 ?dither=0.6 ?outline=1 ?vignette=0.4 ?grain=0.2
 *   ?fog=1 (default range) or ?fog=<near>,<far>
 *   ?off             no post pass        ?ortho        the orthographic camera
 *   ?yaw=<deg> ?pitch=<deg>              ?fly          walk down the yard
 *   ?t=<seconds>     freeze the clock    ?seed=<n>     a different yard     ?capture  headless screenshots
 * window.baker exposes { stage, post, rig, setPost } for scripted checks.
 */
const params = new URLSearchParams(location.search)
const num = (key: string, fallback: number) => (params.has(key) ? Number(params.get(key)) : fallback)
const deg = (d: number) => (d * Math.PI) / 180
const capture = params.has('capture')
if (capture) document.body.classList.add('capture')

const PALETTE = {
  sky: [0.8, 0.035, 235],
  fog: [0.62, 0.03, 240],
  ground: [0.5, 0.025, 85],
  rust: [0.6, 0.11, 45],
  steel: [0.56, 0.045, 220],
  concrete: [0.74, 0.015, 90],
  hazard: [0.8, 0.15, 88],
} as const satisfies Record<string, Oklch>
const color = (c: Oklch) => new Color(...oklchToLinear(c))

const stage = new Stage(document.getElementById('stage') as HTMLCanvasElement, {
  background: PALETTE.sky,
  capture,
  target: { x: 0, y: 0, z: -14 },
  far: 400,
})
stage.fit(20)

const hemi = new HemisphereLight(color(PALETTE.sky), color(PALETTE.ground), 1.4)
const sun = new DirectionalLight(color([0.97, 0.03, 80]), 2.4)
sun.position.set(-6, 10, 4)
stage.scene.add(hemi, sun)

const materials = new Map<Oklch, MeshLambertMaterial>()
const material = (c: Oklch) => {
  let m = materials.get(c)
  if (!m) materials.set(c, (m = new MeshLambertMaterial({ color: color(c), flatShading: true })))
  return m
}
const unit = new BoxGeometry(1, 1, 1)
const block = (c: Oklch, w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0, turn = 0) => {
  const mesh = new Mesh(unit, material(c))
  mesh.scale.set(w, h, d)
  mesh.position.set(x, y, z)
  mesh.rotation.set(tilt, turn, 0)
  stage.scene.add(mesh)
}

/** The yard: walls of crates down both sides, ramps and steps in the lane between, every few metres to the horizon. */
const yard: Rolls = { rng: seedRng(num('seed', 3)) }
const pick = <T>(items: readonly T[]): T => items[roll(yard, items.length)]!
const ground = new Mesh(new PlaneGeometry(60, 320), material(PALETTE.ground))
ground.rotation.x = -Math.PI / 2
ground.position.z = -150
stage.scene.add(ground)
for (let z = 2; z > -300; z -= 6) {
  for (const side of [-1, 1]) {
    const h = 1 + roll(yard, 4)
    block(pick([PALETTE.rust, PALETTE.steel, PALETTE.concrete]), 2 + roll(yard, 2), h, 3 + roll(yard, 3), side * (5 + roll(yard, 3)), h / 2, z, 0, deg(roll(yard, 3) * 6 - 6))
  }
  switch (roll(yard, 4)) {
    case 0: // a ramp: a slab tipped up toward the far end
      block(PALETTE.hazard, 2.4, 0.3, 5, roll(yard, 5) - 2, 0.8, z - 2, deg(-18))
      break
    case 1: // steps
      for (let s = 0; s < 3; s++) block(PALETTE.concrete, 3, 0.4 * (s + 1), 1.2, -1 + roll(yard, 3), 0.2 * (s + 1), z - s * 1.2)
      break
    case 2: // a floating platform to jump for
      block(PALETTE.steel, 3, 0.4, 3, roll(yard, 7) - 3, 2.2 + roll(yard, 2), z - 1)
      break
    default:
      break
  }
}

const rig = new LookRig({ x: 0, y: 1.7, z: 6 }, { yaw: deg(num('yaw', 0)), pitch: deg(num('pitch', 4)) }, { fov: 75 })
const setOrtho = (on: boolean) => {
  stage.setLook(on ? null : rig)
  $('camera').textContent = on ? 'Perspective' : 'Orthographic'
}

const LETHAL: PostOptions = { height: 360, posterize: 7, dither: 0.6, outline: 1, fog: { color: PALETTE.fog, near: 6, far: 70 }, vignette: 0.35, grain: 0.12 }
const fogParam = params.get('fog')
/** `1` is the default range, `<near>,<far>` a chosen one, `0` none. */
const fogFrom = (value: string): PostFog | null => {
  if (value === '0') return null
  const [near = 6, far = 70] = value.includes(',') ? value.split(',').map(Number) : []
  return { color: PALETTE.fog, near, far }
}
const fromUrl: PostOptions = {
  ...(params.get('preset') === 'lethal' ? LETHAL : {}),
  ...(params.has('height') && { height: num('height', 0) }),
  ...(params.has('posterize') && { posterize: num('posterize', 0) }),
  ...(params.has('dither') && { dither: num('dither', 0) }),
  ...(params.has('outline') && { outline: num('outline', 0) }),
  ...(params.has('vignette') && { vignette: num('vignette', 0) }),
  ...(params.has('grain') && { grain: num('grain', 0) }),
  ...(fogParam !== null && { fog: fogFrom(fogParam) }),
}

let settings: PostSettings = { ...POST_DEFAULTS, ...fromUrl }
let post: PostPipeline | null = null
const setPost = (on: boolean) => {
  if (on && !post) post = new PostPipeline(stage, settings)
  if (!on && post) {
    settings = post.options
    post.dispose()
    post = null
  }
  $('post').textContent = on ? 'Post off' : 'Post on'
}

/** The options a settings menu would offer, as sliders: one table, one loop. */
const SLIDERS = [
  ['height', 0, 720, 30],
  ['posterize', 0, 16, 1],
  ['dither', 0, 1, 0.05],
  ['outline', 0, 1, 0.05],
  ['vignette', 0, 1, 0.05],
  ['grain', 0, 1, 0.05],
] as const satisfies readonly (readonly [keyof PostOptions, number, number, number])[]
const controls = $('controls')
for (const [key, min, max, step] of SLIDERS) {
  const label = document.createElement('label')
  label.innerHTML = `<span>${key}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${settings[key]}"><output>${settings[key]}</output>`
  const input = label.querySelector('input')!
  input.oninput = () => {
    label.querySelector('output')!.textContent = input.value
    settings = { ...settings, [key]: Number(input.value) }
    post?.set({ [key]: Number(input.value) })
  }
  controls.append(label)
}
const fogLabel = document.createElement('label')
fogLabel.innerHTML = `<span>fog</span><input type="checkbox" ${settings.fog ? 'checked' : ''}>`
const fogBox = fogLabel.querySelector('input')!
fogBox.onchange = () => {
  const fog = fogBox.checked ? fogFrom('1') : null
  settings = { ...settings, fog }
  post?.set({ fog })
}
controls.append(fogLabel)

function $(id: string): HTMLElement {
  return document.getElementById(id)!
}
$('post').onclick = () => setPost(!post)
$('camera').onclick = () => setOrtho(stage.looking)

/** Walking down the yard and back keeps every frame moving: the test for pixels that crawl. */
let flying = false
const setFly = (on: boolean) => {
  flying = on
  stage.setAmbientRate(0)
  stage.setAmbient(on)
  $('fly').textContent = on ? 'Stop' : 'Fly'
}
stage.onFrame((now) => {
  if (!flying) return
  rig.eye = { x: Math.sin(now * 0.3) * 1.5, y: 1.7, z: 6 - ((now * 6) % 120) }
}, 'fly')
$('fly').onclick = () => setFly(!flying)

const canvas = stage.canvas
let drag: { x: number; y: number } | null = null
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY }
  canvas.setPointerCapture(e.pointerId)
})
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return
  stage.orbit(-(e.clientX - drag.x) * 0.006, (e.clientY - drag.y) * 0.006)
  drag = { x: e.clientX, y: e.clientY }
})
canvas.addEventListener('pointerup', () => (drag = null))
canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  stage.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
}, { passive: false })

setOrtho(params.has('ortho'))
setPost(!params.has('off'))
setFly(params.has('fly'))
if (params.has('t')) stage.freeze(num('t', 0))

const stats = $('stats')
let last = { frames: 0, at: performance.now() }
setInterval(() => {
  const now = performance.now()
  const fps = ((stage.frames - last.frames) * 1000) / (now - last.at)
  last = { frames: stage.frames, at: now }
  const { calls } = stage.drawn
  const size = post ? `${post.size.width}x${post.size.height} (x${post.size.scale})` : 'native'
  stats.textContent = `${fps < 0.5 ? 'idle' : `${fps.toFixed(0)} fps`} | ${calls} draws | ${stage.renderMs.toFixed(2)} ms\n${size}`
}, 500)

if (import.meta.env.DEV) Object.assign(window, { baker: { stage, get post() { return post }, rig, setPost } })
