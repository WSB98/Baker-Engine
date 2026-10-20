import { BoxGeometry, Color, InstancedMesh, Matrix4, MeshBasicMaterial } from 'three'
import { LookRig, Stage } from '../src/render'
import { CentralPark, type ParkQuality } from '../src/scenes'

/**
 * The world layers' proving ground: Central Park around a stand-in 6x6 board, through the same
 * orthographic orbit a game uses, plus the look-around camera standing at the board's near edge.
 *   ?look            start in look-around       ?yaw=<deg> ?pitch=<deg>   camera angles (either mode)
 *   ?zoom=<z>        orthographic zoom          ?quality=low|mid|high
 *   ?still           backdrop holds still       ?t=<seconds>              freeze the stage clock (stills)
 *   ?seed=<n>        a different park           ?capture                  headless screenshots
 * window.baker exposes { stage, park, rig } for scripted checks.
 */
const params = new URLSearchParams(location.search)
const num = (key: string, fallback: number) => (params.has(key) ? Number(params.get(key)) : fallback)
const deg = (d: number) => (d * Math.PI) / 180
const SKY = [0.95, 0.03, 230] as const
const capture = params.has('capture')
if (capture) document.body.classList.add('capture')

const canvas = document.getElementById('stage') as HTMLCanvasElement
const stage = new Stage(canvas, {
  background: SKY,
  capture,
  view: { pitch: deg(num('pitch', 44)), yaw: deg(num('yaw', -38)) },
  zoom: [0.25, 6],
})
stage.fit(6 * 0.78)
stage.setZoom(num('zoom', 1))

// A stand-in board: the park is built around whatever a game puts at the origin.
const board = new InstancedMesh(new BoxGeometry(0.98, 0.12, 0.98).translate(0, -0.06, 0), new MeshBasicMaterial(), 36)
const m = new Matrix4()
for (let i = 0; i < 36; i++) {
  board.setMatrixAt(i, m.makeTranslation((i % 6) - 2.5, 0, Math.floor(i / 6) - 2.5))
  board.setColorAt(i, new Color((i % 6) + Math.floor(i / 6) & 1 ? '#f4efe4' : '#c9cfdc'))
}
stage.scene.add(board)

const viewable: string[] = []
const park = new CentralPark({
  seed: num('seed', 1),
  quality: (params.get('quality') as ParkQuality | null) ?? 'mid',
  sky: '#e3eefa',
  onViewable: (v) => viewable.push(`${v.id} ${(v.screenShare * 100).toFixed(1)}%`),
})
park.object.position.y = -0.13
stage.scene.add(park.object)
void park.fill().then(() => stage.wake())

const rig = new LookRig({ x: 0, y: 1.55, z: 6.2 }, { yaw: deg(num('yaw', 0)), pitch: deg(num('pitch', 14)) })
const lookButton = document.getElementById('look') as HTMLButtonElement
const setLook = (on: boolean) => {
  stage.setLook(on ? rig : null)
  lookButton.textContent = on ? 'Orbit the board' : 'Look around'
}
setLook(params.has('look'))
lookButton.onclick = () => setLook(stage.activeCamera === stage.camera)

const liveButton = document.getElementById('live') as HTMLButtonElement
const setLiving = (on: boolean) => {
  park.setLiveliness(on ? 'living' : 'still')
  stage.setAmbient(on)
  liveButton.textContent = on ? 'Still' : 'Living'
}
setLiving(!params.has('still'))
liveButton.onclick = () => setLiving(park.clock.liveliness === 'still')
;(document.getElementById('zoom') as HTMLButtonElement).onclick = () => stage.setZoom(stage.camera.zoom > 0.5 ? 0.3 : 1)

stage.onFrame((now) => park.update(now, stage.activeCamera, canvas.clientWidth / Math.max(1, canvas.clientHeight)))

let drag: { x: number; y: number } | null = null
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY }
  canvas.setPointerCapture(e.pointerId)
})
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return
  const [dx, dy] = [(e.clientX - drag.x) * 0.006, (e.clientY - drag.y) * 0.006]
  stage.orbit(-dx, dy)
  drag = { x: e.clientX, y: e.clientY }
})
canvas.addEventListener('pointerup', () => (drag = null))
canvas.addEventListener('wheel', (e) => stage.zoomBy(Math.exp(-e.deltaY * 0.0015)), { passive: true })
addEventListener('keydown', (e) => e.key.toLowerCase() === 'l' && setLook(stage.activeCamera === stage.camera))

const stats = document.getElementById('stats')!
let last = performance.now()
let frames = 0
stage.onRendered(() => {
  frames++
  const t = performance.now()
  if (t - last < 500) return
  const { calls, triangles } = stage.drawn
  stats.textContent = `${((frames * 1000) / (t - last)).toFixed(0)} fps  ${stage.renderMs.toFixed(1)} ms\n${calls} calls  ${(triangles / 1000).toFixed(1)}k tris\nviewable: ${viewable.slice(-3).join(', ') || 'none yet'}`
  last = t
  frames = 0
})

if (params.has('t')) stage.freeze(num('t', 0))
Object.assign(window, { baker: { stage, park, rig, viewable } })
