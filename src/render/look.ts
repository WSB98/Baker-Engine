import { PerspectiveCamera } from 'three'
import type { CameraAngles, CameraRig, Point3 } from './stage'

const deg = (d: number) => (d * Math.PI) / 180

export interface LookOptions {
  /** Vertical field of view, degrees. Default 62: wide enough to feel present, narrow enough not to warp the board. */
  readonly fov?: number
  /** Pitch limits, radians, positive looking down. Default 40 degrees up to 60 down. */
  readonly pitch?: readonly [up: number, down: number]
  readonly far?: number
}

/**
 * A perspective camera standing at one spot and turning its head: "standing in the middle of the
 * room". Orthographic views show a board fairly; this shows the world around it. A stage renders through
 * it while it's set (`Stage.setLook`), and drags turn it instead of orbiting.
 */
export class LookRig implements CameraRig {
  readonly camera: PerspectiveCamera
  yaw: number
  pitch: number
  private readonly limits: readonly [number, number]

  constructor(
    public eye: Point3,
    { yaw = Math.PI, pitch = deg(18) }: { yaw?: number; pitch?: number } = {},
    { fov = 62, pitch: limits = [deg(-40), deg(60)], far = 600 }: LookOptions = {},
  ) {
    this.camera = new PerspectiveCamera(fov, 1, 0.05, far)
    this.limits = limits
    this.yaw = yaw
    this.pitch = pitch
  }

  /** Turn the head by a drag; pitch stays within the limits. */
  turn(dYaw: number, dPitch: number): void {
    const [up, down] = this.limits
    this.yaw += dYaw
    this.pitch = Math.min(down, Math.max(up, this.pitch + dPitch))
  }

  get angles(): CameraAngles {
    return { pitch: this.pitch, yaw: this.yaw }
  }

  /** A drag grabs the world: the head turns with it, where an orbit would swing the camera against it. */
  orbit(dYaw: number, dPitch: number): void {
    this.turn(-dYaw, -dPitch)
  }

  /** Place and aim the camera for a canvas this size. Yaw 0 looks toward -z. It never eases, so it's never still moving. */
  update(_dt: number, width: number, height: number): boolean {
    const { camera, eye } = this
    camera.aspect = width / Math.max(1, height)
    camera.position.set(eye.x, eye.y, eye.z)
    const c = Math.cos(this.pitch)
    camera.lookAt(eye.x - Math.sin(this.yaw) * c, eye.y - Math.sin(this.pitch), eye.z - Math.cos(this.yaw) * c)
    camera.updateProjectionMatrix()
    return false
  }
}
