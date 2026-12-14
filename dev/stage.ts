import { BoxGeometry, IcosahedronGeometry, PlaneGeometry, Vector3 } from 'three'
import { Mixer, PLATE, scale, type Rand, type Recipe } from '../src/audio'
import { roll, seedRng, type Rolls } from '../src/kernel'
import { oklchToLinear, type Oklch } from '../src/math'
import { InstancedLayer, ISO, pickGround, rayAt, Stage, TOP } from '../src/render'
import { Bursts, LensLayer } from '../src/fx'

/**
 * The render layer's dev page: a Stage with three InstancedLayers, one per mode and use.
 *   tiles   sync mode, opaque: an 8x8 checkered floor in one draw call
 *   orbs    sync mode, opaque: bobbing on the shared clock while ambient motion is on
 *   bursts  ring mode, transparent: a ring that spreads where you click, animated on the GPU
 * Presets: ?view=top  ?zoom=1.5  ?freeze=<seconds>  ?still (ambient off)  ?capture (headless screenshots)
 *          ?weather=rain|snow (the fx layer: the lens, and splashes in rain)
 */
const params = new URLSearchParams(location.search)
const SIZE = 8
const PALETTE = {
  sky: [0.95, 0.03, 230],
  light: [0.95, 0.012, 85],
  dark: [0.72, 0.03, 250],
  gold: [0.84, 0.11, 88],
  azure: [0.64, 0.16, 250],
  rose: [0.66, 0.15, 20],
} as const satisfies Record<string, Oklch>
const linear = (c: Oklch) => new Vector3(...oklchToLinear(c))

const stage = new Stage(document.getElementById('stage') as HTMLCanvasElement, { background: PALETTE.sky, capture: params.has('capture') })
stage.fit(SIZE * 0.78)

const tiles = new InstancedLayer<{ x: number; z: number; dark: boolean }, 'aPos' | 'aShade'>(stage, {
  mode: 'sync',
  geometry: new BoxGeometry(0.96, 0.2, 0.96),
  capacity: SIZE * SIZE,
  attributes: { aPos: 3, aShade: 1 },
  uniforms: { uLight: { value: linear(PALETTE.light) }, uDark: { value: linear(PALETTE.dark) } },
  material: { transparent: false, depthWrite: true },
  vertexShader: /* glsl */ `
    attribute vec3 aPos;
    attribute float aShade;
    varying float vLight;
    varying float vShade;
    void main() {
      vLight = 0.7 + 0.3 * dot(normal, normalize(vec3(0.4, 1.0, 0.3)));
      vShade = aShade;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position + aPos, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uLight;
    uniform vec3 uDark;
    varying float vLight;
    varying float vShade;
    void main() {
      gl_FragColor = vec4(mix(uLight, uDark, vShade) * vLight, 1.0);
      #include <colorspace_fragment>
    }`,
  write: (t, i, a) => {
    a.aPos.setXYZ(i, t.x, 0, t.z)
    a.aShade.setX(i, t.dark ? 1 : 0)
  },
})

const ORB_COLORS = [PALETTE.gold, PALETTE.azure, PALETTE.rose]
const orbs = new InstancedLayer<{ x: number; z: number; phase: number; color: number }, 'aOrb'>(stage, {
  mode: 'sync',
  geometry: new IcosahedronGeometry(0.24, 2),
  capacity: 16,
  attributes: { aOrb: 4 },
  uniforms: { uAmbient: stage.uniforms.uAmbient, uPalette: { value: ORB_COLORS.map(linear) } },
  material: { transparent: false, depthWrite: true },
  vertexShader: /* glsl */ `
    attribute vec4 aOrb;
    uniform float uTime;
    uniform float uAmbient;
    uniform vec3 uPalette[3];
    varying vec3 vColor;
    varying vec3 vNormal;
    void main() {
      float y = 0.5 + 0.15 * sin(uTime * 2.0 + aOrb.z) * uAmbient;
      vNormal = normalize(normalMatrix * normal);
      vColor = uPalette[int(aOrb.w + 0.5)];
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position + vec3(aOrb.x, y, aOrb.y), 1.0);
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vColor;
    varying vec3 vNormal;
    void main() {
      float light = 0.55 + 0.45 * max(dot(normalize(vNormal), normalize(vec3(0.3, 0.8, 0.5))), 0.0);
      gl_FragColor = vec4(vColor * light, 1.0);
      #include <colorspace_fragment>
    }`,
  write: (o, i, a) => a.aOrb.setXYZW(i, o.x, o.z, o.phase, o.color),
})

const bursts = new InstancedLayer<{ at: Vector3; color: Oklch }, 'aAt' | 'aColor'>(stage, {
  mode: 'ring',
  geometry: new PlaneGeometry(2, 2),
  capacity: 32,
  attributes: { aAt: 3, aColor: 3 },
  renderOrder: 1,
  vertexShader: /* glsl */ `
    attribute vec3 aAt;
    attribute vec3 aColor;
    attribute vec2 aSpan;
    uniform float uTime;
    varying vec2 vUv;
    varying float vT;
    varying vec3 vColor;
    void main() {
      vT = (uTime - aSpan.x) / aSpan.y;
      vUv = position.xy;
      vColor = aColor;
      float r = 0.3 + 1.4 * clamp(vT, 0.0, 1.0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(aAt + vec3(position.x * r, 0.12, -position.y * r), 1.0);
    }`,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    varying float vT;
    varying vec3 vColor;
    void main() {
      if (vT < 0.0 || vT > 1.0) discard;
      float r = length(vUv);
      float ring = smoothstep(0.7, 0.88, r) * (1.0 - smoothstep(0.9, 1.0, r));
      gl_FragColor = vec4(vColor, ring * (1.0 - vT));
      #include <colorspace_fragment>
    }`,
  write: (b, i, a) => {
    a.aAt.setXYZ(i, b.at.x, b.at.y, b.at.z)
    a.aColor.setXYZ(i, ...oklchToLinear(b.color))
  },
})
stage.scene.add(tiles.mesh, orbs.mesh, bursts.mesh)

const square = (n: number) => n - (SIZE - 1) / 2
tiles.sync(Array.from({ length: SIZE * SIZE }, (_, i) => ({ x: square(i % SIZE), z: square(Math.floor(i / SIZE)), dark: (i % SIZE) % 2 === Math.floor(i / SIZE) % 2 })))
const placement: Rolls = { rng: seedRng(Number(params.get('seed') ?? 7)) }
orbs.sync(Array.from({ length: 6 }, (_, i) => ({ x: square(roll(placement, SIZE)), z: square(roll(placement, SIZE)), phase: i * 1.3, color: i % 3 })))

/** A struck plate, pitched by where on the floor it was struck: a one-entry sound palette. */
const deg = scale(293.66, [0, 2, 4, 7, 9])
const sounds = {
  chime: (rand: Rand, degree: number): Recipe => ({
    layers: [{ kind: 'strike', strike: { f: deg(degree), ratios: PLATE, life: 0.9, force: 0.6 + 0.3 * rand(), pos: 0.2 + 0.3 * rand(), peak: 0.5, contact: 2600 } }],
    send: 0.3,
  }),
}
const mixer = new Mixer({ sounds, storageKey: 'baker-dev-sound', gaps: { chime: 30 } })
mixer.install()

const canvas = stage.canvas
let drag: { x: number; y: number } | null = null
canvas.addEventListener('contextmenu', (e) => e.preventDefault())
canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 2 || e.button === 1) {
    drag = { x: e.clientX, y: e.clientY }
    canvas.setPointerCapture(e.pointerId)
    return
  }
  const hit = pickGround(rayAt(stage.camera, canvas, e.clientX, e.clientY), 0.1)
  if (!hit || Math.abs(hit.x) > SIZE / 2 || Math.abs(hit.z) > SIZE / 2) return
  bursts.emit({ at: hit, color: ORB_COLORS[Math.floor(Math.random() * ORB_COLORS.length)]! }, 0.7)
  mixer.play('chime', Math.round(hit.x + SIZE / 2) + Math.round(SIZE / 2 - hit.z))
})
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return
  stage.orbit(-(e.clientX - drag.x) * 0.008, (e.clientY - drag.y) * 0.008)
  drag = { x: e.clientX, y: e.clientY }
})
canvas.addEventListener('pointerup', () => (drag = null))
canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  stage.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
}, { passive: false })

const $ = (id: string) => document.getElementById(id)!
let ambient = !params.has('still')
const ambientButton = $('ambient')
const setAmbient = (on: boolean) => {
  ambient = on
  stage.setAmbient(on)
  ambientButton.textContent = on ? 'Ambient off' : 'Ambient on'
}
$('iso').onclick = () => stage.setView(ISO, { zoom: 1 })
$('top').onclick = () => stage.setView(TOP)
ambientButton.onclick = () => setAmbient(!ambient)
setAmbient(ambient)

if (params.get('view') === 'top') stage.setView(TOP, { animate: false })
if (params.has('zoom')) stage.setZoom(Number(params.get('zoom')))
if (params.has('freeze')) stage.freeze(Number(params.get('freeze')))

/** Render on demand makes the frame rate the interesting number: 0 when idle, ~30 ambient, display rate while animating. */
const stats = $('stats')
let last = { frames: 0, at: performance.now() }
setInterval(() => {
  const now = performance.now()
  const fps = ((stage.frames - last.frames) * 1000) / (now - last.at)
  last = { frames: stage.frames, at: now }
  const { calls, triangles } = stage.drawn
  stats.textContent = `${fps < 0.5 ? 'idle' : `${fps.toFixed(0)} fps`} | ${calls} draw calls | ${triangles} triangles | ${stage.renderMs.toFixed(2)} ms`
}, 500)

/**
 * The fx layer (`?weather=rain` or `?weather=snow`): rain or snow through the lens, and in rain, rings
 * where drops land on the floor from a `Bursts` pool. Ambient motion keeps it falling.
 */
const weather = params.get('weather')
let fx: { lens: LensLayer; splashes: Bursts } | null = null
if (weather === 'rain' || weather === 'snow') {
  const lens = new LensLayer(stage.uniforms.uTime)
  const splashes = new Bursts(stage, { capacity: 200, gravity: 9.8 })
  stage.scene.add(lens.mesh, splashes.mesh)
  fx = { lens, splashes }
  let owed = 0
  let last = stage.now()
  stage.onFrame(() => {
    const now = stage.now()
    lens.update(stage.camera, weather, 0.9, weather === 'rain' ? [0.55, 0.6, 0.72] : [1, 1, 1], { x: 1.5, y: 0, z: 0 })
    owed += (now - last) * (weather === 'rain' ? 60 : 0)
    last = now
    for (; owed >= 1; owed--) {
      const x = (Math.random() - 0.5) * SIZE
      const z = (Math.random() - 0.5) * SIZE
      splashes.emit({ x, y: 0.11, z, vx: 0, vy: 0, vz: 0, floor: 0.11, size: 0.12, grow: 3, color: [0.35, 0.42, 0.6], alpha: 0.7, kind: 'ring', windiness: 0 }, 0.45, now)
    }
  }, 'weather')
  setAmbient(true)
}

if (import.meta.env.DEV) Object.assign(window, { baker: { stage, tiles, orbs, bursts, mixer, fx } })
