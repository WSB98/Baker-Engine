import { Plane, Raycaster, Vector2, Vector3, type Camera } from 'three'

/** A ray from the camera through a point on the canvas (client coordinates, as pointer events give them). */
export function rayAt(camera: Camera, canvas: HTMLCanvasElement, clientX: number, clientY: number, raycaster = new Raycaster()): Raycaster {
  const rect = canvas.getBoundingClientRect()
  const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
  raycaster.setFromCamera(ndc, camera)
  return raycaster
}

const GROUND = new Plane(new Vector3(0, 1, 0), 0)

/**
 * Where a ray meets the horizontal plane at height `y`, or null if it never does. Picking the
 * floor is one plane test, not a raycast against every tile mesh.
 */
export function pickGround(ray: Raycaster, y = 0): Vector3 | null {
  GROUND.constant = -y
  return ray.ray.intersectPlane(GROUND, new Vector3())
}
