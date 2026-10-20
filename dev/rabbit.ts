import { CircleGeometry, Mesh, MeshBasicMaterial } from 'three'
import { COATS, groomPose, idlePose, Rabbit, REST, toonLook, type Coat, type RabbitPose, type RabbitQuality } from '../src/art'
import { hopChain, hopPose } from '../src/nav'
import { Stage } from '../src/render'

/**
 * Bun on a turntable, for iterating on the model and its motion the way Loaf was made
 * (docs/research/creature-craft.md, section 8).
 *   ?motion=hop|chain|idle|groom|rest   what plays; hop is one hop and a sit, chain a run of four
 *   ?pose=hop:0.46 | groom:0.4          freeze one motion at a fraction of it (stills of key poses)
 *   ?coat=blue|black|chocolate|tortoise|grey   ?quality=low|mid|high   ?ink=0 (no outline)
 *   ?yaw=<deg> ?pitch=<deg> ?fit=<radius>   ?turntable   ?t=<seconds> freeze the clock   ?capture
 *   ?travel   hop forward across the frame instead of in place
 * window.frame(t) renders the moment t and returns a PNG data URL (tools/shot.ts frames:).
 */
const params = new URLSearchParams(location.search)
const num = (key: string, fallback: number) => (params.has(key) ? Number(params.get(key)) : fallback)
const deg = (d: number) => (d * Math.PI) / 180
const capture = params.has('capture')
if (capture) document.body.classList.add('capture')

const canvas = document.getElementById('stage') as HTMLCanvasElement
const stage = new Stage(canvas, {
  capture,
  background: capture ? null : [0.94, 0.012, 200],
  view: { pitch: deg(num('pitch', 14)), yaw: deg(num('yaw', 35)) },
  target: { x: 0, y: num('cy', 0.55), z: 0 },
})
stage.fit(num('fit', 0.9))

const look = toonLook({ time: stage.uniforms.uTime, fog: '#ffffff', fogRange: [1000, 2000] })
const coat = (params.get('coat') ?? 'blue') as Coat
const quality = (params.get('quality') ?? 'mid') as RabbitQuality
const bun = new Rabbit(look, { coat: coat in COATS ? coat : 'blue', quality, ink: num('ink', 0.016) })
stage.scene.add(bun.object)
if (!capture) {
  const ground = new Mesh(new CircleGeometry(1.1, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: '#d5dfe2' }))
  ground.position.y = -0.002
  stage.scene.add(ground)
}

const [frozen, at] = (params.get('pose') ?? '').split(':')
let motion = frozen || params.get('motion') || 'hop'
let turning = false
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-pose]')) b.onclick = () => ((motion = b.dataset.pose!), stage.wake())
const turntable = (on: boolean) => stage.turn((turning = on) ? 0.6 : 0)
;(document.getElementById('turn') as HTMLButtonElement).onclick = () => turntable(!turning)
if (params.has('turntable')) turntable(true)

const HOP = 0.5
const HEIGHT = 0.55
const LENGTH = 0.6

function pose(now: number): { pose: RabbitPose; lift: number; forward: number } {
  const life = idlePose(now)
  if (frozen === 'hop') {
    const p = hopPose(Number(at ?? 0))
    return { pose: { ...REST, ...p }, lift: p.lift, forward: 0 }
  }
  if (frozen === 'groom') return { pose: groomPose(Number(at ?? 0)), lift: 0, forward: 0 }
  switch (motion) {
    case 'hop': {
      // One hop, then a short sit, so the landing settle reads.
      const k = (now / HOP) % 2
      const p = k < 1 ? hopPose(k) : { ...REST, advance: 1 }
      return { pose: { ...REST, ...p, blink: life.blink }, lift: p.lift, forward: p.advance }
    }
    case 'chain': {
      const t = now % 3.2
      const run = hopChain(t, 4, HOP)
      return { pose: { ...REST, ...run.pose, blink: life.blink }, lift: run.pose.lift, forward: run.done ? 4 : run.hops }
    }
    case 'groom':
      return { pose: groomPose((now % 3.5) / 2.5), lift: 0, forward: 0 }
    case 'idle':
      return { pose: life, lift: 0, forward: 0 }
    default:
      return { pose: REST, lift: 0, forward: 0 }
  }
}

stage.onFrame((now) => {
  const p = pose(now)
  bun.apply(p.pose)
  const travel = params.has('travel') ? (p.forward - 2) * LENGTH * 0.5 : 0
  bun.object.position.set(0, p.lift * HEIGHT, travel)
})

const readout = document.getElementById('readout')
if (readout) readout.textContent = `${bun.triangles} triangles, ${quality}`

Object.assign(window, {
  baker: { stage, bun },
  /** Render the moment `t` and hand back the frame. */
  frame: async (t: number) => {
    const done = new Promise<void>((resolve) => { const off = stage.onRendered(() => (off(), resolve())) })
    stage.freeze(t)
    await done
    return canvas.toDataURL('image/png')
  },
})
if (params.has('t')) stage.freeze(num('t', 0))
else stage.setAmbient(true)
