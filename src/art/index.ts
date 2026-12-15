export {
  CAPE_AXIS_Z,
  CAPE_LATTICE,
  CAPE_MARGIN,
  CAPE_MOTION,
  CAPE_SETTLE,
  CAPE_VERTEX,
  capeBodyOf,
  capeGait,
  capeLattice,
  capeLatticeAt,
  capeMotion,
  capePieces,
  capeRestless,
  capeRings,
  gustAt,
  pushCape,
  type CapeSpec,
  type CapeWearer,
  type CapeWind,
} from './cape'
export { ACTS, actor, Cast, rgbOf, type Act, type Actor, type CastOptions, type Frame } from './cast'
export { crowdArt, type CrowdArt, type Species } from './crowd'
export { faceFrom, PLAIN_FACE, type Face } from './face'
export { GroundCover, stoneGeometry, tuftGeometry, type CoverRgb, type CoverRing, type CoverSite, type CoverSpot, type GroundCoverOptions } from './ground-cover'
export {
  bake,
  blob,
  BODY,
  BONE,
  BUILD,
  capeFrameOf,
  deform,
  DETAILS,
  FACE,
  figurePieces,
  HAND,
  heightsOf,
  JOINT,
  loft,
  ROLES,
  template,
  trianglesOf,
  verticesOf,
  type Bone,
  type Build,
  type CapeFrame,
  type Colours,
  type Detail,
  type FigurePiece,
  type FigurePlan,
  type Rgb,
  type Ring,
  type Role,
  type Template,
} from './figure'
export { apply, frameOf, LIMB, limbsOf, mul, transpose, type Capsule, type Frame3, type Gait, type Limbs, type Mat3, type Vec3 } from './limbs'
export { COATS, groomPose, idlePose, PART, Rabbit, REST, type Coat, type RabbitOptions, type RabbitPose, type RabbitQuality } from './rabbit'
export { assemble, ellipsoid, hinge, Rig, type Binding, type Piece } from './rig'
export { field, gradient, shrinkWrap, type Field, type Prim, type V3, type WrapOptions } from './sdf'
export { toon, toonLook, type Hook, type ToonLook, type ToonOptions } from './toon'
