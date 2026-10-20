import { DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three'
import type { CrowdArt } from '../art'

/** One crowd member's state for a frame: where it stands, which way it faces, and how it moves. */
export interface Member {
  x: number
  y: number
  z: number
  heading: number
  /** Gait phase, radians; advance it by stride length so feet don't skate. */
  phase: number
  stride: number
  armR: number
  armL: number
  /** Palette picks for color slots 0 to 3. */
  look: readonly [number, number, number, number]
  /** Ad atlas cell on the shirt, or -1. */
  ad: number
  scale: number
}

export const member = (look: Member['look'], over: Partial<Member> = {}): Member => ({
  x: 0, y: 0, z: 0, heading: 0, phase: 0, stride: 0, armR: 0, armL: 0, look, ad: -1, scale: 1, ...over,
})

/**
 * One species of crowd as one instanced draw (two with the ink outline): the CPU writes a matrix and a
 * pose per member per frame (a few dozen floats each), and the vertex shader animates the limbs.
 * Members past `count` aren't drawn, so a pool can grow and shrink without reallocating.
 */
export class Crowd {
  readonly object = new Group()
  readonly members: Member[] = []
  private readonly meshes: InstancedMesh[]
  private readonly pose: InstancedBufferAttribute
  private readonly look: InstancedBufferAttribute
  private readonly ad: InstancedBufferAttribute
  private readonly m = new Matrix4()
  private readonly q = new Quaternion()
  private readonly p = new Vector3()
  private readonly s = new Vector3()
  private readonly up = new Vector3(0, 1, 0)

  constructor(art: CrowdArt, readonly capacity: number) {
    const g = art.geometry
    this.pose = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage)
    this.look = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
    this.ad = new InstancedBufferAttribute(new Float32Array(capacity).fill(-1), 1)
    g.setAttribute('aPose', this.pose)
    g.setAttribute('aLook', this.look)
    g.setAttribute('aAd', this.ad)
    this.meshes = [art.surface, art.ink].flatMap((material) => {
      if (!material) return []
      const mesh = new InstancedMesh(g, material, capacity)
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.count = 0
      // Members roam the whole world; bounds from the rest pose would cull them wrongly.
      mesh.frustumCulled = false
      return [mesh]
    })
    this.object.add(...this.meshes)
  }

  add(m: Member): Member {
    if (this.members.length >= this.capacity) throw new Error('Crowd is full')
    this.members.push(m)
    return m
  }

  remove(m: Member): void {
    const i = this.members.indexOf(m)
    if (i >= 0) this.members.splice(i, 1)
  }

  /** Upload this frame's members. Looks and ads are rewritten too: a handful of floats, and it keeps pooling simple. */
  sync(): void {
    const n = this.members.length
    this.members.forEach((mb, i) => {
      this.q.setFromAxisAngle(this.up, mb.heading)
      this.m.compose(this.p.set(mb.x, mb.y, mb.z), this.q, this.s.setScalar(mb.scale))
      for (const mesh of this.meshes) mesh.setMatrixAt(i, this.m)
      this.pose.setXYZW(i, mb.phase, mb.stride, mb.armR, mb.armL)
      this.look.setXYZW(i, ...mb.look)
      this.ad.setX(i, mb.ad)
    })
    for (const mesh of this.meshes) {
      mesh.count = n
      mesh.instanceMatrix.needsUpdate = true
    }
    this.pose.needsUpdate = this.look.needsUpdate = this.ad.needsUpdate = true
  }
}
