import { BatchedMesh, Color, DataTexture, FloatType, RGBAFormat, type BufferGeometry, type IUniform, type ShaderMaterial, type Texture } from 'three'
import { DETAILS, HAND, ITEM_SHOW, JOINT, type Detail } from './figure'
import { GAIT, GAIT_GLSL } from './gait'
import { HandClips, HANDS_GLSL, REACH } from './hands'
import { ACT_FADE, posedTexel, raisesOf, RISE_SEAT, RISE_SECONDS, type ActFade, type PosedArms } from './limbs'
import { toon, type Hook, type ToonLook } from './toon'

/**
 * A cast: every figure in view, of every kind and at every level of detail, with everything they
 * wear and carry, drawn in one call. Each figure is baked into a range of one `BatchedMesh`
 * (`figure.ts` `bake`), so a goblin, an ogre and a dragon share a draw; the batch's multi-draw draws
 * each figure's own triangles and no more. What moves (where a figure stands, its gait, arms, head,
 * what it is doing) is a row of ten texels per figure, written each frame; the vertex shader poses
 * every vertex from its bone, its joint and its figure's row, and a game's vertex hook may move it
 * further (`CastOptions.vertex`: a cape's swing, `cape.ts`).
 *
 * Ranges are reserved by level and reused: a figure coming into view takes a free range of its
 * level, and changing level (walking toward the camera) moves it to a range of the other.
 *
 * With `CastOptions.fade`, nothing changes at once: a figure added fades in, one removed fades out
 * where it last stood, and one changing level is drawn at both for the fade, the new level's pixels
 * where the old's are not (a 4 by 4 dither, the same as `render/blend.ts`'s, by a fifth texel a
 * figure). Still one draw.
 *
 * A change of act eases in too, over `ACT_FADE` (0.25 s): Cast sees an actor's act change as it
 * writes the row, and keeps the act before and that act's own beat (the ninth texel's x and y; its z
 * is `Actor.wade`) and when it
 * changed (the fifth texel's w). The shader poses both acts while within the fade and mixes them;
 * a figure that keeps its act takes one compare more and draws as before.
 *
 * Arms a game poses itself (`Actor.posed`, from `reachTo`: a rower's hands on an oar or a crank) ride
 * in the tenth texel: each arm's elbow plus 1, 0 for an arm left to the act, and each arm's turn in;
 * a posed arm's raise rides where `armR` and `armL` do. The shader reads that texel only while the act
 * leaves the arms free, and a figure with none posed draws as before.
 */

/** A figure's state for a frame: where it stands, which way it faces, how it moves. */
export interface Actor {
  x: number
  y: number
  z: number
  heading: number
  /** Its size: 1 is the reference body, 1.7 tall. */
  scale: number
  /** Gait phase, radians; advance it by stride length so feet don't skate. */
  phase: number
  /** 0 standing to about 0.6 striding. */
  stride: number
  /**
   * Wading, 0 to 1 (`gaitLeg`'s `wade`): knees lifted high through each step, as through water and
   * reeds, growing with the pace. Optional, 0 when left out. Ease it as the ground changes: the act's
   * fade does not cover it.
   */
  wade?: number
  /**
   * Arms raised forward, radians. With no act, an arm bends at the elbow as it comes up, as one
   * reaching or lifting does: raised 0.4 it is in `carry`'s pose, and past 1.2 straight again.
   */
  armR: number
  armL: number
  /** The head turned from the body's heading, radians (left positive). */
  turn: number
  /**
   * The head lowered, radians (raised if negative), on top of what its act does: a person looking
   * down at their work, a creature's head down to the grass.
   */
  nod: number
  /**
   * A creature's head bent at the end of its neck, radians (lowered if positive), on top of `nod`
   * at the neck's root: a grazer's muzzle brought down to the grass. Only pieces given a joint there
   * bend (`FigurePiece.bend` as height and depth); a person ignores it.
   */
  poll: number
  /** What it is doing: an `ACTS` index the shader moves it by (0 nothing but the gait and arms). */
  act: number
  /**
   * A figure's own offset to the stage clock, seconds, so a crowd doesn't move in step: the shader
   * runs an act on `uTime + beat`, so nothing need be set frame to frame.
   */
  beat: number
  /** Optional pieces shown: a bit mask (`FigurePiece.shown`). */
  show: number
  /** The crest printed on its chest: a cell of the print atlas, or -1. */
  crest: number
  /** Its hips' height before scale, metres (`heightsOf`): the gait lowers the body by its arc. */
  hip: number
  /**
   * Four numbers for the game's vertex hook, its row's sixth texel (`cloth` in `CastOptions.vertex`):
   * how its cape moves (`cape.ts`). The cast only passes them on.
   */
  cloth: [number, number, number, number]
  /**
   * What its hands are doing (`hands.ts`): for the right hand then the left, its state packed
   * (`packHand`: the clip playing, the hold, what it holds before and after the clip's contact) and
   * when its clip began, stage seconds. A figure's `Hands` writes it; all 0 is empty hands.
   */
  hands: [number, number, number, number]
  /** Its arms' frame, built (`armFrameOf`): the shoulder's distance out and height, the upper arm's and forearm's lengths. The hands' reach is solved on it. */
  reach: [number, number, number, number]
  /**
   * Arms the game poses itself, to put a hand on a point it moves each frame (an oar's handle, a
   * crank's grip): each arm's raise, turn in and elbow, from `reachTo`. A posed arm's raise replaces
   * `armR` or `armL`; it is the game's as far as the act leaves the arms free (`none`, `idle`, `ride`
   * and the like), without the walk's swing, and a thing held in that hand still takes it over.
   * Optional; an arm left out, or all of it, is the act's as before (the row's tenth texel).
   */
  posed?: PosedArms | null
}

export const actor = (over: Partial<Actor> = {}): Actor => ({
  x: 0, y: 0, z: 0, heading: 0, scale: 1, phase: 0, stride: 0, armR: 0, armL: 0, turn: 0, nod: 0, poll: 0, act: 0, beat: 0, show: 0, crest: -1, hip: 0.86, cloth: [-1, 0, 0, 0], hands: [0, 0, 0, 0], reach: [...REACH], ...over,
})

/** The frame a figure is posed on: a person's, or a four-legged winged creature's. */
export type Frame = 'biped' | 'dragon'

/**
 * Motions by what a figure does, posed in the vertex shader on the stage clock plus `beat`
 * (`docs/modules/art.md`): the same numbers as `Actor.act`. A game picks one per figure per moment; `none` poses the arms and
 * head from `armR`, `armL` and `turn` alone.
 * - `idle`: breathing, the weight shifting, a slow look about.
 * - `hammer`: the right arm wound up slowly, elbow bent, and brought down fast, about a blow a second, bent to it.
 * - `carry`: forearms level under a load before the chest; the arms keep still as they walk.
 * - `pray`: forearms up, hands together before the chest, head bowed; now and then raised to the sky.
 * - `read`: a book held before the chest, head down, a page turned every six seconds or so.
 * - `hoe`: both arms raised slowly and brought down fast, bending at the chop.
 * - `look`: turning from side to side, a hand out now and then (a market).
 * - `sit`: on the ground, knees a little up and feet before, hands in the lap.
 * - `lean`: at ease, hands behind the back, leaning back a little, looking about.
 * - `talk`: a nod and a hand out as they speak, to whoever they face.
 * - `scratch`: a hand up to the side of the head, rubbing, the head tipped toward it.
 * - `sneeze`: once every 2.5 s, the head tips back as it builds, snaps forward with the body, a hand to the face, and comes back up.
 * - `thrust`: the weapon arm drawn back and driven forward, the body behind it, the off arm held before; a blow every 1.25 s.
 * - `shoot`: the left arm out with a bow, the right hand drawing to the cheek and loosing; a shot every 1.7 s.
 * - `cast`: both hands gathered before the chest, then thrown out forward; every 1.4 s.
 * - `fall`: crumpling at the knees and going over backward to lie on the ground, over 0.9 s from
 *   `uTime + beat` = 0, then lying still: a game sets `beat` to minus the clock when the figure falls.
 * - `guard`: the off arm across the body (a shield), the weapon arm ready, leaning in, watching.
 * - `reel`: struck, jolted back with the head snapping back and the guard thrown open, then back
 *   into the guard over 0.6 s from `uTime + beat` = 0, and holding it: a game sets `beat` to minus
 *   the clock when the blow lands, as for `fall`.
 * - `juggle`: the forearms up before the chest, each hand tossing in turn a little over twice a
 *   second, the head tipped up; the balls are the game's to draw.
 * - `tumble`: a 6 s turn: arms up, a cartwheel 1.6 m to the figure's right and one back, arms up,
 *   then a handstand held and back down, the whole body turned about a point over the hips.
 * - `ride`: on a seat (a cart's bench, a chair), thighs level and knees at a right angle, the hips
 *   at the knees' height and the feet on the figure's ground (a game sets `y` to the footboard or
 *   floor under the seat); the arms are left free, so the hands (`hands.ts`) hold, draw, throw and
 *   strike from the seat.
 * - `rise`: getting up from lying on the back, over `RISE_SECONDS` from `uTime + beat` = 0: the knees
 *   drawn up and the feet planted, sitting up with the hands beside the seat, the chest brought
 *   over the knees, up into a crouch over the feet, then standing, and holding it with the arms
 *   free. A game sets `beat` to minus the clock as the figure starts up, after `fall` (the change
 *   eases in, `ACT_FADE`), and may go on to `none` or `idle` once it stands.
 *
 * Appended only: a game stores these indices (`Actor.act`), so a new act goes on the end.
 */
export const ACTS = ['none', 'idle', 'hammer', 'carry', 'pray', 'read', 'hoe', 'look', 'sit', 'lean', 'talk', 'scratch', 'sneeze', 'thrust', 'shoot', 'cast', 'fall', 'guard', 'reel', 'juggle', 'tumble', 'ride', 'rise'] as const
export type Act = (typeof ACTS)[number]

const ROWS = 10
/** A figure that has never changed act: its change, far enough back that no fade is under way. */
const NEVER = -1e6

/**
 * `levelHidden(fade, frag)`: whether a pixel of a figure at `fade` is left out. A copy of
 * `render/blend.ts` `LEVEL_FADE_GLSL`, as `art` may not import `render` (`test/cast.test.ts` holds
 * them equal), under the same guard so a shader holding both defines it once. A figure at `t` keeps
 * the pixels one at `-(1 - t)` leaves out, and no others.
 */
export const FIGURE_FADE_GLSL = /* glsl */ `
  #ifndef LEVEL_FADE
  #define LEVEL_FADE
  float levelBayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float levelDither(vec2 frag) { return levelBayer2(0.5 * frag) * 0.25 + levelBayer2(frag) + 0.03125; }
  bool levelHidden(float fade, vec2 frag) {
    float d = levelDither(frag);
    return fade >= 0.0 ? d >= fade : d < 1.0 + fade;
  }
  #endif`

const HEAD = /* glsl */ `
  #include <batching_pars_vertex>
  attribute float aBone;
  attribute vec3 aPivot;
  attribute vec3 aBend;
  attribute float aShow;
  attribute vec2 aPrint;
  uniform highp sampler2D uRows;
  uniform highp sampler2D uHandClips;
  varying vec2 vPrint;
  varying float vCrest;
  flat varying float vFigureFade;
  flat varying float vFigureShow;
  flat varying float vPieceShow;
  mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
  mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
  mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
  ${GAIT_GLSL}
  ${HANDS_GLSL}`

/**
 * The pose. Rows: 0 place (x, y, z, heading), 1 gait (scale, phase, stride, frame), 2 arms (right,
 * left, head turn, crest), 3 act (act, beat, show, hip height), 4 fade, nod and poll, 5 the vertex hook's
 * own (`Actor.cloth`), 6 the hands, 7 the arm frame, 8 the act before, its beat, and wading. An act (`ACTS`) sets
 * the arms' raise, their turn in toward the middle and the elbows' bend, the head's turn and nod, the
 * upper body's bend and lean about the hips, and for sitting the legs forward, the knees bent and the
 * hips down, on the clock `uTime + beat`. A limb first bends at its knee or elbow (`aBend`: what is
 * below it, and part of what is near it), then each vertex turns about its joint (`aPivot`: an arm's
 * about its shoulder), the upper body then about the hips, and the figure is set in the world. A
 * vertex whose `aShow` bit is off collapses to the feet.
 *
 * The walk: a leg swings from the hip and folds at the knee as it comes forward, most early in its
 * swing and straight again before the heel strikes, so the foot clears the ground; the body sinks
 * as the legs spread, twice a stride; the arms swing against the legs, bent more at the elbow going
 * forward, and the shoulders turn with them while the head keeps looking ahead.
 *
 * The arms', legs' and body's numbers are worked out for every vertex, before any is moved, so a
 * game's vertex hook (`hook`, spliced in after the body's turn about the hips) can rebuild where the
 * limbs are: a cape kept off them (`cape.ts`). A creature leaves them at rest.
 */
const poseOf = (hook: string) => /* glsl */ `
  int id = 0;
  #ifdef USE_BATCHING
    id = int(getIndirectIndex(gl_DrawID));
  #endif
  vec4 place = texelFetch(uRows, ivec2(0, id), 0);
  vec4 gait = texelFetch(uRows, ivec2(1, id), 0);
  vec4 arms = texelFetch(uRows, ivec2(2, id), 0);
  vec4 act = texelFetch(uRows, ivec2(3, id), 0);
  vec4 more = texelFetch(uRows, ivec2(4, id), 0);
  vec4 cloth = texelFetch(uRows, ivec2(5, id), 0);
  vec4 hands = texelFetch(uRows, ivec2(6, id), 0);
  vec4 reach = texelFetch(uRows, ivec2(7, id), 0);
  vFigureFade = more.x;
  vFigureShow = act.z;
  // A carried item's copy is not a show bit (hands.ts): its piece reads as shown always.
  vPieceShow = aShow < ${ITEM_SHOW - 0.5} ? aShow : 0.0;
  vec3 pivot = aPivot;
  // A person's legs from the gait (gait.ts): each thigh's swing forward, knee's bend and ankle's, the
  // right leg half a cycle on from the left; the arms' swing for the shoulders. A creature's as before.
  vec3 legR = vec3(0.0), legL = vec3(0.0);
  float swing = sin(gait.y) * gait.z;
  // Standing, both are nothing. Wading (texel 8's z) lifts the knees; fetched only for a figure on the move.
  if (gait.w < 0.5 && gait.z > 0.0) {
    float wade = texelFetch(uRows, ivec2(8, id), 0).z;
    legR = gaitLeg(gait.y + 3.1415927, gait.z, wade);
    legL = gaitLeg(gait.y, gait.z, wade);
    swing = gaitSwing(gait.y, gait.z);
  }
  mat3 R = mat3(1.0);
  mat3 T = mat3(1.0);
  int bone = int(aBone + 0.5);
  // A pole drawn two ways (FigurePiece.stance): its rest stance's bend share rides in aBend.y as 2
  // more, its levelled stance (held, so all of it turns with the forearm) as 4. The levelled one is
  // drawn in the fighting acts (thrust, fall, guard, reel), the rest one in every other.
  float share = aBend.y;
  float stance = 0.0;
  if (aBend.y > 1.5) {
    stance = aBend.y > 3.5 ? 2.0 : 1.0;
    share = stance > 1.5 ? 1.0 : aBend.y - 2.0;
  }
  int acting = int(act.x + 0.5);
  float fighting = gait.w < 0.5 && (acting == 13 || acting == 16 || acting == 17 || acting == 18) ? 1.0 : 0.0;
  float sink = 0.0;
  // The bend at the limb's knee or elbow, radians: positive takes what is below it back.
  float flex = 0.0;
  // A running foot's turn at the ankle, radians, toes up (gait.ts): flat on the ground in its stance.
  float ankle = 0.0;
  // The hands (hands.ts): each arm's share of the walk's swing, its wrist's turn (a held item turned
  // at the grip as it leaves or enters its socket), and what it holds now (an index + 1, or 0).
  float looseR = 1.0, looseL = 1.0, wristR = 0.0, wristL = 0.0, heldR = 0.0, heldL = 0.0;
  float wrist = 0.0;
  float raiseR = arms.x, raiseL = arms.y, inR = 0.0, inL = 0.0;
  // Elbows bent, radians: the forearm forward and up from the upper arm.
  float elbowR = 0.0, elbowL = 0.0;
  float yaw = arms.z, nod = 0.0, bend = 0.0, lean = 0.0, legs = 0.0, knees = 0.0;
  // 1 where the arms swing with the walk; 0 for an act that holds them.
  float free = 1.0;
  // The shoulders' turn with the arm swinging forward.
  float twist = 0.0;
  // The whole figure turned over backward about its feet, radians (falling): after the hook, as the
  // hips' sink is, so a cape is worked out on the body standing and goes over with it.
  float lie = 0.0;
  // A tumbler's whole body turned about a point a little over the hips, where its hands and feet are
  // as far as each other (tumble): sideways (a cartwheel) and over forward (a handstand), radians,
  // and how far along its own x it has wheeled, metres. After the hook, as lying is.
  float spin = 0.0, flip = 0.0, slide = 0.0;
  if (gait.w < 0.5) {
    // The act's pose (actPose, ACT_GLSL). While the figure is within ${ACT_FADE} s of changing act
    // (texel 4's w, when Cast saw it change), the act before it (texel 8: that act and its own beat)
    // is posed too and eased into this one, so a change never snaps; a figure that keeps its act
    // never takes the second call.
    float raiseR0 = raiseR, raiseL0 = raiseL, inR0 = inR, inL0 = inL, elbowR0 = elbowR, elbowL0 = elbowL;
    float yaw0 = yaw, nod0 = nod, bend0 = bend, lean0 = lean, legs0 = legs, knees0 = knees;
    float sink0 = sink, free0 = free, lie0 = lie, spin0 = spin, flip0 = flip, slide0 = slide;
    actPose(int(act.x + 0.5), uTime + act.y, act, raiseR, raiseL, inR, inL, elbowR, elbowL, yaw, nod, bend, lean, legs, knees, sink, free, lie, spin, flip, slide);
    float since = uTime - more.w;
    if (since < ${ACT_FADE.toFixed(2)}) {
      vec4 was = texelFetch(uRows, ivec2(8, id), 0);
      actPose(int(was.x + 0.5), uTime + was.y, vec4(was.x, was.y, act.z, act.w), raiseR0, raiseL0, inR0, inL0, elbowR0, elbowL0, yaw0, nod0, bend0, lean0, legs0, knees0, sink0, free0, lie0, spin0, flip0, slide0);
      float k = smoothstep(0.0, ${ACT_FADE.toFixed(2)}, since);
      raiseR = mix(raiseR0, raiseR, k); raiseL = mix(raiseL0, raiseL, k); inR = mix(inR0, inR, k); inL = mix(inL0, inL, k);
      elbowR = mix(elbowR0, elbowR, k); elbowL = mix(elbowL0, elbowL, k); yaw = mix(yaw0, yaw, k); nod = mix(nod0, nod, k);
      bend = mix(bend0, bend, k); lean = mix(lean0, lean, k); legs = mix(legs0, legs, k); knees = mix(knees0, knees, k);
      sink = mix(sink0, sink, k); free = mix(free0, free, k); lie = mix(lie0, lie, k); spin = mix(spin0, spin, k);
      flip = mix(flip0, flip, k); slide = mix(slide0, slide, k);
    }
${poseRest(hook)}`

/**
 * Every act's pose (`ACTS`), the body of the shader's `actPose` (`ACT_GLSL`): what it sets of the arms,
 * the head's turn and nod, the body's bend and lean, the legs, the hips' sink, whether the arms swing
 * free, and what turns the whole body, on the act's own clock `b` (the stage's plus its beat).
 */
const ACT_CHAIN = /* glsl */ `
    // A slow look about, two waves out of step so it never quite repeats.
    float about = 0.5 * sin(b * 0.23) + 0.25 * sin(b * 0.61 + 1.3);
    if (what == 0) {
      // An arm raised forward bends at the elbow as it comes up, as one reaching or lifting does:
      // raised 0.4 it holds a load before the chest (carry's pose); past 1.2 it is straight again.
      elbowR = 0.95 * smoothstep(0.0, 0.4, raiseR) * (1.0 - smoothstep(0.6, 1.2, raiseR));
      elbowL = 0.95 * smoothstep(0.0, 0.4, raiseL) * (1.0 - smoothstep(0.6, 1.2, raiseL));
    } else if (what == 1) {
      // Each figure breathes at its own rate (0.85 to 1.15 of the base, from its beat), and each
      // 7.5 s spell, picked by a golden-ratio step from the last (exact enough in 32 bits for the
      // limbs' CPU copy to agree), eases into a gesture and back out: hands clasped before them
      // (15% of spells), arms folded (15%), a hand to the chin (10%), a look down (20%).
      float r = 0.85 + 0.3 * fract(act.y * 0.618), s = b / 7.5, f = fract(s);
      float g = fract((s - f) * 0.618 + act.y * 0.37), e = smoothstep(0.0, 0.15, f) * (1.0 - smoothstep(0.75, 0.9, f));
      yaw += about; bend = 0.02 * sin(b * 1.4 * r); lean = 0.025 * sin(b * 0.31);
      raiseR += 0.05 * sin(b * 0.9 * r); raiseL += 0.05 * sin(b * 0.9 * r + 1.0);
      elbowR = 0.12; elbowL = 0.12;
      if (g > 0.8) nod += 0.3 * e;
      else if (g > 0.4) {
        vec3 to = g > 0.55 ? vec3(0.45, 1.9, 0.6) : vec3(0.15, 0.5, 0.35);
        vec3 toR = g > 0.7 ? vec3(0.75, 2.3, 0.45) : to;
        raiseL = mix(raiseL, to.x, e); elbowL = mix(elbowL, to.y, e); inL = mix(inL, to.z, e);
        raiseR = mix(raiseR, toR.x, e); elbowR = mix(elbowR, toR.y, e); inR = mix(inR, toR.z, e);
      }
    } else if (what == 2) {
      // Wound up with the elbow bent, the hammer behind the head; the arm straightens into the blow,
      // each blow raised 0.85 to 1.15 as high, stepping by the golden ratio blow to blow.
      float k = fract(b * 0.9);
      float up = (k < 0.7 ? smoothstep(0.0, 0.7, k) : 1.0 - smoothstep(0.7, 0.8, k)) * (0.85 + 0.3 * fract((b * 0.9 - k) * 0.618 + act.y * 0.37));
      raiseR = 0.4 + 1.8 * up; elbowR = 0.25 + 0.75 * up;
      raiseL = 0.45; elbowL = 0.75; inL = 0.3;
      bend = 0.1 + 0.12 * (1.0 - up); nod = 0.35; free = 0.0;
    } else if (what == 3) {
      // Forearms level under a load held before the chest, the hands at its sides.
      raiseR = 0.4; raiseL = 0.4; elbowR = 0.95; elbowL = 0.95; inR = 0.12; inL = 0.12;
      bend = -0.04; nod = 0.1; free = 0.0;
    } else if (what == 4) {
      // Forearms up, hands meeting before the chest (the hand 0.39 out from the shoulder, turned in by
      // as much as the shoulder is wide); now and then raised straight to the sky.
      float sky = smoothstep(0.2, 0.9, sin(b * 0.21));
      raiseR = mix(0.3, 2.6, sky); raiseL = raiseR; elbowR = mix(1.5, 0.1, sky); elbowL = elbowR;
      inR = mix(0.54, 0.08, sky); inL = inR; nod = mix(0.35, -0.4, sky); free = 0.0;
    } else if (what == 5) {
      float page = fract(b * 0.16);
      float turnPage = smoothstep(0.0, 0.08, page) * (1.0 - smoothstep(0.08, 0.18, page));
      raiseR = 0.3; elbowR = 0.8; raiseL = 0.3 + 0.3 * turnPage; elbowL = 0.8 + 0.2 * turnPage;
      inR = 0.25; inL = 0.25 - 0.2 * turnPage; nod = 0.42; yaw += 0.1 * about; free = 0.0;
    } else if (what == 6) {
      // Straight arms at the chop, so the blade meets the ground as before; bent at the top, each
      // blow lifted a little more or less than the last, as the hammer's.
      float k = fract(b * 0.9);
      float up = (k < 0.75 ? k / 0.75 : 1.0 - (k - 0.75) / 0.25) * (0.85 + 0.3 * fract((b * 0.9 - k) * 0.618 + act.y * 0.37));
      raiseR = 0.3 + 1.4 * up; raiseL = raiseR; elbowR = 0.35 * up; elbowL = elbowR;
      bend = 0.08 + 0.25 * (1.0 - up); nod = 0.3; free = 0.0;
    } else if (what == 7) {
      yaw += 1.1 * about; raiseR = max(0.0, sin(b * 0.6) - 0.6) * 2.0; elbowR = 0.4 * raiseR;
    } else if (what == 8) {
      // On the ground, thighs a little above level and knees bent so the feet rest before; hands in the lap.
      legs = 1.75; knees = 0.65; sink = act.w - 0.13; bend = -0.12;
      raiseR = 0.3; raiseL = 0.3; elbowR = 0.7; elbowL = 0.7; inR = 0.3; inL = 0.3;
      yaw += 0.6 * about; nod = 0.15; free = 0.0;
    } else if (what == 9) {
      // Hands behind the back: an arm pointing back turns in the other way.
      raiseR = -0.35; raiseL = -0.35; elbowR = 0.25; elbowL = 0.25; inR = -0.35; inL = -0.35;
      bend = -0.04; lean = 0.035; yaw += about; free = 0.0;
    } else if (what == 10) {
      // A hand out as they speak, the forearm raised.
      float speak = smoothstep(0.2, 0.9, sin(b * 0.7));
      raiseR = 0.45 * speak * (0.7 + 0.3 * sin(b * 3.1)); elbowR = 0.12 + 0.8 * speak; inR = 0.25 * speak;
      elbowL = 0.12;
      nod = 0.06 + 0.07 * sin(b * 2.3); yaw += 0.12 * sin(b * 0.4);
    } else if (what == 11) {
      // The upper arm up and out to the side, the forearm folded back so the hand is at the side of
      // the head, rubbing a few times a second; the head tips toward it.
      float rub = sin(b * 14.0);
      raiseR = 2.6 + 0.05 * rub; inR = -0.6; elbowR = 2.4 + 0.12 * rub;
      elbowL = 0.12; yaw += 0.12; nod = 0.08; lean = -0.06; free = 0.0;
    } else if (what == 12) {
      // Builds over 1.5 s of its 2.5 s (the head back), snaps forward in 0.15 s, and comes back up.
      float k = fract(b * 0.4);
      float build = smoothstep(0.0, 0.6, k) * (1.0 - smoothstep(0.6, 0.66, k));
      float snap = smoothstep(0.6, 0.66, k) * (1.0 - smoothstep(0.72, 1.0, k));
      nod = -0.32 * build + 0.5 * snap; bend = -0.05 * build + 0.16 * snap;
      raiseR = 0.9 * snap; elbowR = 1.7 * snap; inR = 0.45 * snap;
      elbowL = 0.12; free = 0.0;
    } else if (what == 13) {
      // Drawn back (the elbow folded, the hand at the hip), driven out straight with a lunge, and back.
      // Each figure at its own pace (1.1 to 1.4 s a thrust) and each thrust high or low, stepping by the
      // golden ratio, so a rank never thrusts as one; the off arm brings its shield or the haft forward
      // with the blow. A crouch: the thighs forward by half the knees' bend and the hips
      // lowered by as much as that shortens the legs, so the feet stay planted.
      float r = 0.72 + 0.18 * fract(act.y * 0.618), s = b * r, k = fract(s);
      float aim = fract((s - k) * 0.618 + act.y * 0.37);
      float draw = smoothstep(0.0, 0.55, k) * (1.0 - smoothstep(0.55, 0.65, k));
      float drive = smoothstep(0.55, 0.65, k) * (1.0 - smoothstep(0.8, 1.0, k));
      float crouch = 0.25 + 0.3 * drive;
      raiseR = 0.35 - 0.45 * draw + (0.95 + 0.4 * aim) * drive; elbowR = 0.9 + 0.7 * draw - 0.8 * drive; inR = 0.15;
      raiseL = 0.5 + 0.2 * drive; elbowL = 0.95 - 0.2 * drive; inL = 0.3;
      legs = 0.5 * crouch; knees = crouch; sink = act.w * (1.0 - cos(0.5 * crouch));
      bend = 0.06 - 0.06 * draw + 0.18 * drive; nod = 0.12 - 0.08 * drive; free = 0.0;
    } else if (what == 14) {
      // Each shot (1.7 s): the string hand back to the quiver at the hip for an arrow and up to the bow
      // to nock it; drawn to the cheek and held; loosed back past it, the bow arm dipping after the
      // shot. Knees a little bent, the weight back.
      float k = fract(b * 0.6);
      float reach = smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.12, 0.22, k));
      float draw = smoothstep(0.25, 0.55, k) * (1.0 - smoothstep(0.75, 0.8, k));
      float loose = smoothstep(0.75, 0.8, k) * (1.0 - smoothstep(0.85, 1.0, k));
      raiseL = 1.5 - 0.15 * loose; elbowL = 0.05; inL = 0.2;
      raiseR = 1.45 - 1.75 * reach - 0.25 * loose; elbowR = 0.3 + 0.4 * reach + 2.0 * draw + 1.6 * loose; inR = 0.3 - 0.6 * reach;
      legs = 0.1; knees = 0.2; sink = act.w * (1.0 - cos(0.1));
      yaw += 0.15; nod = -0.05 + 0.1 * reach; bend = -0.02; lean = -0.03; free = 0.0;
    } else if (what == 15) {
      // Each casting (1.4 s): the hands gathered before the chest, the head bowed and the knees bent;
      // raised to the face as the body straightens and leans back; thrown out forward and apart, open,
      // the body following; then down again.
      float k = fract(b * 0.7);
      float gather = smoothstep(0.0, 0.3, k) * (1.0 - smoothstep(0.35, 0.5, k));
      float lift = smoothstep(0.35, 0.5, k) * (1.0 - smoothstep(0.58, 0.64, k));
      float thrown = smoothstep(0.6, 0.68, k) * (1.0 - smoothstep(0.85, 1.0, k));
      float crouch = 0.3 * gather;
      raiseR = 0.3 + 0.4 * gather + 1.1 * lift + 1.1 * thrown; raiseL = raiseR;
      elbowR = 0.4 + 0.9 * gather + 0.9 * lift - 0.35 * thrown; elbowL = elbowR;
      inR = 0.5 * gather + 0.3 * lift - 0.25 * thrown; inL = inR;
      legs = 0.5 * crouch; knees = crouch; sink = act.w * (1.0 - cos(0.5 * crouch));
      nod = 0.25 * gather - 0.2 * lift - 0.05 * thrown; bend = 0.05 * gather - 0.1 * lift + 0.14 * thrown; free = 0.0;
    } else if (what == 16) {
      // From the moment it falls (b = 0): struck back, the head snapping back; the knees give and the
      // body doubles over; then it goes over backward and lies on the ground. Lying, by the figure (its
      // beat, the moment it fell): one arm flung back over the head onto the ground and angled out (the
      // shoulder has no swing out to the side, so a raise past straight up is how an arm lies out), the
      // other along the body, the head turned to the flung arm's side, the knees drawn up or the legs
      // out. It never stands again.
      float k = clamp(b / 0.9, 0.0, 1.0);
      float v = fract(act.y * 0.618);
      float outR = v < 0.5 ? 0.0 : 1.0, up = fract(v * 2.0);
      float struck = smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.08, 0.3, k));
      float crumple = smoothstep(0.05, 0.35, k) * (1.0 - smoothstep(0.5, 1.0, k));
      float down = smoothstep(0.5, 1.0, k);
      knees = 1.2 * crumple + (0.15 + 0.7 * up) * down; legs = 0.35 * up * down; sink = 0.3 * crumple;
      bend = 0.25 * crumple - 0.12 * struck;
      // Lying on the back, an arm whose upper arm and forearm come to a half turn (2.7 and 0.44) lies
      // flat beyond the head, and one straight down the side (0.05, its elbow straightened) flat along
      // it: what is in the hand lies on the ground with it.
      raiseR = 0.6 * crumple + 0.25 * struck + down * mix(0.05, 2.7, outR); elbowR = 0.3 + down * mix(-0.3, 0.14, outR); inR = down * mix(0.1, -0.45, outR);
      raiseL = 0.6 * crumple + 0.25 * struck + down * mix(2.7, 0.05, outR); elbowL = 0.3 + down * mix(0.14, -0.3, outR); inL = down * mix(-0.45, 0.1, outR);
      nod = 0.2 * crumple - 0.15 * down - 0.35 * struck; yaw += mix(-0.5, 0.5, outR) * down;
      lie = 1.5707963 * smoothstep(0.15, 0.85, k); free = 0.0;
    } else if (what == 17 || what == 18) {
      // Ready: the off arm across the body, the weapon arm low and forward, crouched (as the thrust's)
      // and leaning in, up on the feet, the weight moving side to side, watching; now and then (every
      // 2.6 to 3.4 s by the figure) a feint with the weapon.
      float r = 0.85 + 0.3 * fract(act.y * 0.618);
      float f = fract(b * 0.33 * r + 0.5);
      float feint = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.06, 0.16, f));
      float crouch = 0.3 + 0.05 * sin(b * 2.4 * r);
      raiseL = 0.75; elbowL = 1.2; inL = 0.45;
      raiseR = 0.55 + 0.45 * feint; elbowR = 1.0 - 0.5 * feint; inR = 0.1;
      legs = 0.5 * crouch; knees = crouch; sink = act.w * (1.0 - cos(0.5 * crouch));
      bend = 0.12 + 0.015 * sin(b * 1.3) + 0.06 * feint; lean = 0.04 * sin(b * 0.9 * r);
      nod = 0.05; yaw += 0.15 * sin(b * 0.35); free = 0.0;
      if (what == 18) {
        // Struck (from b = 0): jolted back in an eighth of a second, the head snapping back, the guard
        // thrown open and the knees giving a little; then back into the guard over half a second. The
        // feint's clock starts half a cycle on, so none comes with the blow.
        float k = clamp(b / 0.62, 0.0, 1.0);
        float hit = smoothstep(0.0, 0.2, k) * (1.0 - smoothstep(0.2, 1.0, k));
        raiseL -= 0.3 * hit; elbowL -= 0.5 * hit; inL -= 0.35 * hit;
        raiseR += 0.3 * hit; elbowR -= 0.4 * hit; inR -= 0.3 * hit;
        bend -= 0.25 * hit; nod -= 0.4 * hit; knees += 0.3 * hit;
      }
    } else if (what == 19) {
      // Three balls (a game draws them, or none): the forearms up before the chest, each hand tossing
      // in turn a little over twice a second, the head tipped up to follow them.
      float tossR = max(0.0, sin(b * 7.0)), tossL = max(0.0, sin(b * 7.0 + 3.14159));
      raiseR = 0.35 + 0.3 * tossR; raiseL = 0.35 + 0.3 * tossL;
      elbowR = 1.25 - 0.3 * tossR; elbowL = 1.25 - 0.3 * tossL; inR = 0.25; inL = 0.25;
      nod = -0.3 + 0.05 * sin(b * 3.5); bend = -0.03; free = 0.0;
    } else if (what == 20) {
      // A 6 s turn, by the figure's beat: arms up to the crowd; a cartwheel one way and one back;
      // arms up again; over into a handstand, the knees bent a little, held, and back down.
      float k = fract(b / 6.0 + fract(act.y * 0.618));
      float there = smoothstep(0.1, 0.3, k), back = smoothstep(0.4, 0.6, k);
      float hand = smoothstep(0.68, 0.76, k) * (1.0 - smoothstep(0.9, 0.97, k));
      raiseR = 2.6; raiseL = 2.6; elbowR = 0.1; elbowL = 0.1; inR = -0.2; inL = -0.2;
      knees = 0.25 * hand; nod = -0.1; free = 0.0;
      spin = 6.2831853 * (there - back); slide = 1.6 * (there - back); flip = 3.1415927 * hand;
    } else if (what == 21) {
      // On a seat (a cart's bench, a chair): the thighs level and the knees at a right angle, the hips
      // lowered to the knees' height, so the feet stay on the figure's ground (a cart's footboard) as
      // on a chair; the legs scale alike above and below the knee, so this holds for every build. The
      // arms stay free for the hands (hands.ts) and what they hold; a slow look about.
      legs = 1.5707963; knees = 1.5707963; sink = act.w * ${(1 - JOINT.knee / JOINT.hip).toFixed(5)}; bend = -0.04; nod = 0.05; yaw += 0.3 * about;
    } else if (what == 22) {
      // Getting up from lying on the back (b = 0) over RISE_SECONDS, as a person does: the knees drawn
      // up, the feet sliding in and planting; sitting up, the trunk curling up about the hips while
      // the seat stays down and the hands push beside it; the chest brought forward over the knees,
      // the seat sliding nearer the feet; the hips up and over the feet into a crouch only as the
      // weight comes onto them; standing. Worked from where the hips go, seen from the planted feet
      // (in hips' heights, the seat at the back's depth, the lift lie brings): the body's turn about
      // the feet is the hips' angle from them, the sink what brings the hips to them, the legs a
      // two-bone reach from the hips to the feet, and the bend at the hips what holds the trunk at
      // its own angle against the turn.
      float k = clamp(b / ${RISE_SECONDS.toFixed(2)}, 0.0, 1.0);
      float draw = smoothstep(0.0, 0.3, k), sit = smoothstep(0.12, 0.45, k), over = smoothstep(0.4, 0.68, k);
      float up = smoothstep(0.55, 0.86, k), stand = smoothstep(0.76, 1.0, k);
      if (k < 1.0) {
        float H = act.w, seat = ${RISE_SEAT.toFixed(2)};
        vec2 hip = vec2(seat + (0.6 * H - seat) * up + 0.4 * H * stand, H * (-1.0 + 0.28 * draw + 0.32 * over + 0.3 * up + 0.1 * stand));
        float trunk = 3.1415927 - 1.2707963 * sit - 0.6 * over + 0.3 * stand;
        float l = 1.5707963;
        for (int i = 0; i < 4; i++) l = clamp(atan(max(hip.x - seat * l / 1.5707963, 1e-9), hip.y) - 1.5707963, 0.0, 1.5707963);
        // The ankle: lying, along the ground from the turn's pivot; drawn in, planted over it.
        float lifted = seat * l / 1.5707963, d = length(vec2(hip.x - lifted, hip.y)), a = H * ${(JOINT.ankle / JOINT.hip).toFixed(5)};
        vec2 ankle = mix(vec2(seat, -a), vec2(a, 0.0), draw) - vec2(lifted, 0.0);
        vec2 v = vec2(cos(l) * ankle.x - sin(l) * ankle.y - d, sin(l) * ankle.x + cos(l) * ankle.y);
        float thigh = H * ${(1 - JOINT.knee / JOINT.hip).toFixed(5)}, shin = H - thigh - a, D = min(H - a, length(v));
        knees = acos(clamp((D * D - thigh * thigh - shin * shin) / (2.0 * thigh * shin), -1.0, 1.0));
        legs = max(0.0, atan(v.x, v.y) + acos(clamp((thigh * thigh + D * D - shin * shin) / (2.0 * thigh * D), -1.0, 1.0)) + 1.5707963);
        sink = H - d; bend = 1.5707963 + l - trunk; lie = l;
      }
      // The hands push beside the seat as the trunk comes up, then reach forward as it comes over.
      float push = sit * (1.0 - over), reach = over * (1.0 - stand);
      nod = 0.15 * reach;
      // Standing, the arms come to none's: as the game holds them, bent as they are raised.
      raiseR = mix(1.0 * reach - 0.3 * push, raiseR, stand); inR = -0.25 * push;
      raiseL = mix(1.0 * reach - 0.3 * push, raiseL, stand); inL = -0.25 * push;
      elbowR = mix(0.3 * reach + 0.15 * push, 0.95 * smoothstep(0.0, 0.4, raiseR) * (1.0 - smoothstep(0.6, 1.2, raiseR)), stand);
      elbowL = mix(0.3 * reach + 0.15 * push, 0.95 * smoothstep(0.0, 0.4, raiseL) * (1.0 - smoothstep(0.6, 1.2, raiseL)), stand);
      free = stand;
    }`

/**
 * The shader's act chain as a function (`ACT_CHAIN`), in the vertex head beside the gait's and the
 * hands': each output `inout`, so a second call can pose the act before (`poseOf`).
 */
const ACT_GLSL = /* glsl */ `
  // acts: begin
  void actPose(int what, float b, vec4 act, inout float raiseR, inout float raiseL, inout float inR, inout float inL, inout float elbowR, inout float elbowL, inout float yaw, inout float nod, inout float bend, inout float lean, inout float legs, inout float knees, inout float sink, inout float free, inout float lie, inout float spin, inout float flip, inout float slide) {
${ACT_CHAIN}
  }
  // acts: end`

/** The pose after the act: the walk, the hands, the limbs' turns, the hook, the sink and the place. */
const poseRest = (hook: string) => /* glsl */ `
    // Arms the game poses (Actor.posed, the tenth texel: each elbow plus 1, 0 for an arm left to the
    // act, and each turn in; the raise in texel 2): as far as the act leaves the arms free, a posed arm
    // is the game's, without the walk's bend and swing, so its hand comes to the point the game worked
    // out (reachTo). Read only where the arms are free; a figure with none posed draws as before.
    float poseR = 0.0, poseL = 0.0;
    if (free > 0.0) {
      vec4 posed = texelFetch(uRows, ivec2(9, id), 0);
      if (posed.x > 0.5) {
        poseR = free;
        raiseR = mix(raiseR, arms.x, free); inR = mix(inR, posed.z, free); elbowR = mix(elbowR, posed.x - 1.0, free);
      }
      if (posed.y > 0.5) {
        poseL = free;
        raiseL = mix(raiseL, arms.y, free); inL = mix(inL, posed.w, free); elbowL = mix(elbowL, posed.y - 1.0, free);
      }
    }
    // Walking, the arms bend a little at the elbow, more as each comes forward; running, near a right
    // angle. A run leans the body in and the head comes back up to look ahead.
    elbowR += free * (1.0 - poseR) * gaitElbow(gait.y, gait.z, 1.0) * (1.0 - min(1.0, abs(raiseR)));
    elbowL += free * (1.0 - poseL) * gaitElbow(gait.y, gait.z, -1.0) * (1.0 - min(1.0, abs(raiseL)));
    float stoop = gaitLean(gait.z);
    bend += stoop;
    nod -= ${GAIT.look.toFixed(2)} * stoop;
    // The hands (hands.ts), over the act and the gait: each arm held in its held thing's pose as far as
    // the act leaves it free, and a clip's reach over that; the left joins a two-handed hold in the
    // right as the right's reach lets go.
    vec4 nowR = handNow(hands.x, hands.y);
    vec4 nowL = handNow(hands.z, hands.w);
    float holdR = nowR.y > 0.5 ? handDecode(hands.x).y : 0.0;
    float both = holdR > 2.5 && holdR < 3.5 ? 1.0 - nowR.z : 0.0;
    float holdL = nowL.y > 0.5 ? handDecode(hands.z).y : both > 0.0 ? 3.0 : 0.0;
    vec4 armR = handArm(vec3(raiseR, inR, elbowR), hands.x, nowR, holdR, free, false, act.w, reach);
    vec4 armL = handArm(vec3(raiseL, inL, elbowL), hands.z, nowL, holdL, free * (nowL.y > 0.5 ? 1.0 : both), true, act.w, reach);
    raiseR = armR.x; inR = armR.y; elbowR = armR.z; looseR = armR.w * free * (1.0 - poseR);
    raiseL = armL.x; inL = armL.y; elbowL = armL.z; looseL = armL.w * free * (1.0 - poseL);
    wristR = nowR.w; wristL = nowL.w; heldR = nowR.y; heldL = nowL.y;
    twist = 0.2 * swing * free;
    if (bone == 1 || bone == 2) {
      // Each leg on its own phase (gait.ts), turned forward by the act's legs (sitting, a crouch).
      vec3 leg = bone == 1 ? legR : legL;
      R = rotX(-leg.x - legs);
      flex = knees + leg.y;
      ankle = leg.z;
    } else if (bone == 3 || bone == 4) {
      float raise = bone == 3 ? raiseR : raiseL;
      // Turned in toward the middle about the shoulder's upright: the right arm (at -x) toward +x.
      float turnIn = bone == 3 ? inR : -inL;
      R = rotY(turnIn) * rotX((bone == 3 ? -swing : swing) * 0.9 * (bone == 3 ? looseR : looseL) * (1.0 - min(1.0, abs(raise))) - raise);
      // A held copy of a carried item turns at the wrist.
      if (aShow > ${ITEM_SHOW - 0.5}) wrist = bone == 3 ? wristR : wristL;
      flex = -(bone == 3 ? elbowR : elbowL);
    } else if (bone == 5) {
      // Looking ahead as the shoulders turn.
      R = rotY(yaw - twist) * rotX(nod + more.y);
    } else if (bone == 6) {
      R = rotY(0.25 * sin(uTime * 1.7 + gait.y));
    } else if (bone == 7 || bone == 8) {
      R = rotY((bone == 7 ? -1.0 : 1.0) * 0.06 * sin(uTime * 1.1 + act.y));
    }
    // The upper body bends, leans and turns about the hips, carrying the arms and head with it.
    if (bone != 1 && bone != 2) T = rotX(bend) * rotZ(lean) * rotY(twist);
  } else {
    // A four-legged creature. At a stride under 0.3 it walks, each leg a quarter of a stride after the
    // last (hind right, fore right, hind left, fore left); over 0.4 it trots, the diagonal pairs
    // together; between, the one becomes the other. A leg folds below its knee as it comes forward.
    // The neck sways, nods with the walk and goes down by the actor's nod; the tail swings slowly; the wings
    // breathe at the shoulder.
    if (bone >= 1 && bone <= 4) {
      float trot = smoothstep(0.3, 0.4, gait.z);
      // A larger offset moves a leg sooner, so each fore leg sits a quarter stride behind its own side's
      // hind leg (3/2 pi and 1/2 pi), and the trot brings each to its diagonal partner (pi and 0).
      float offset = bone == 1 ? 0.0 : bone == 2 ? 3.1415927 : bone == 3 ? mix(4.712389, 3.1415927, trot) : mix(1.5707963, 0.0, trot);
      float leg = gait.y + offset;
      R = rotX(sin(leg) * gait.z);
      float u = max(0.0, -cos(leg + 0.35));
      flex = 1.5 * gait.z * u * sqrt(u);
    }
    else if (bone == 5) {
      R = rotY(arms.z + 0.12 * sin(uTime * 0.6 + act.y)) * rotX(more.y + 0.06 * sin(uTime * 0.9 + act.y) + 0.15 * gait.z * sin(2.0 * gait.y));
      // The head at the neck's end, where its pieces bend (FigurePiece.bend as height and depth): Actor.poll.
      flex = more.z;
    }
    else if (bone == 6) R = rotY(0.3 * sin(uTime * 0.8 + act.y + gait.y * 0.5));
    else if (bone == 7 || bone == 8) R = rotZ((bone == 7 ? 1.0 : -1.0) * 0.08 * sin(uTime * 0.7 + act.y));
  }
  if (wrist != 0.0) {
    // About the grip, below the elbow as far as the reference hand is (figure.ts HAND), in the arm's own plane.
    vec3 grip = vec3(0.0, aBend.x - (pivot.y - aBend.x) * ${((JOINT.elbow - HAND.y) / (JOINT.shoulder - JOINT.elbow)).toFixed(5)}, aBend.z + ${HAND.z.toFixed(5)});
    mat3 W = rotX(-wrist);
    p = W * (p - grip) + grip;
    n = W * n;
  }
  if (ankle != 0.0) {
    // The foot turns at the ankle (built 0.1 of 0.86 up the leg): the shoe whole, its top part way.
    float at = act.w * ${(GAIT.ankle / GAIT.hip).toFixed(5)};
    mat3 A = rotX(-ankle * (1.0 - smoothstep(at, at + 0.04, p.y)));
    vec3 joint = vec3(0.0, at, aBend.z);
    p = A * (p - joint) + joint;
    n = A * n;
  }
  if (share > 0.0 && flex != 0.0) {
    vec3 joint = vec3(0.0, aBend.x, aBend.z);
    mat3 F = rotX(flex * share);
    p = F * (p - joint) + joint;
    n = F * n;
  }
  p = R * (p - pivot) + pivot;
  n = R * n;
  vec3 hips = vec3(0.0, act.w, 0.0);
  p = T * (p - hips) + hips;
  n = T * n;
  ${hook}
  p.y -= sink;
  // The body sinks by what the planted leg as posed lacks of standing, so its foot stays down; a run
  // rises between its stances (gait.ts). A creature by its legs' arc.
  p.y -= gait.w < 0.5 ? gaitDrop(gait.y, gait.z, act.w, legR, legL) : act.w * (1.0 - cos(swing));
  if (lie > 0.0) {
    // Over backward about the feet, lifted by the back's depth so it lies on the ground, not in it.
    mat3 L = rotX(-lie);
    p = L * p;
    n = L * n;
    p.y += ${RISE_SEAT.toFixed(2)} * lie / 1.5707963;
  }
  if (spin != 0.0 || flip != 0.0 || slide != 0.0) {
    // Hands raised reach about 2.35 hips' heights up: turned about half that, they meet the ground
    // where the feet stood.
    vec3 c = vec3(0.0, 1.17 * act.w, 0.0);
    mat3 W = rotZ(spin) * rotX(flip);
    p = W * (p - c) + c;
    n = W * n;
    p.x += slide;
  }
  if (aShow > ${ITEM_SHOW - 0.5}) {
    // A carried item's copy (hands.ts): the one in a hand while that hand holds it, the stowed one
    // while neither does.
    float code = aShow - ${ITEM_SHOW.toFixed(1)};
    float item = floor(code / 4.0) + 1.0;
    float copy = code - 4.0 * (item - 1.0);
    bool there = copy < 0.5 ? abs(heldR - item) > 0.5 && abs(heldL - item) > 0.5 : abs((copy < 1.5 ? heldR : heldL) - item) < 0.5;
    if (!there) p = vec3(0.0);
  } else if (aShow > 0.5 && (int(act.z + 0.5) & int(aShow + 0.5)) == 0) p = vec3(0.0);
  if (stance > 0.5 && abs(stance - 1.0 - fighting) > 0.5) p = vec3(0.0);
  float c = cos(place.w), s = sin(place.w);
  mat3 H = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  p = place.xyz + H * (p * gait.x);
  n = H * n;
  // A cape's and a hem's aPrint hold their figure's frame (figure.ts bake), not a crest's square.
  vPrint = bone == 9 || bone == 10 ? vec2(-9.0) : aPrint;
  vCrest = arms.w;`

const PRINT_HEAD = /* glsl */ `
  uniform sampler2D uAds;
  uniform vec2 uAdGrid;
  varying vec2 vPrint;
  varying float vCrest;
  flat varying float vFigureFade;
  // For a game's fragment hook: the figure's show bits (\`Actor.show\`), and the bit its piece is shown
  // under (\`FigurePiece.shown\`, 0 for always), so what a figure carries can change how the rest looks.
  flat varying float vFigureShow;
  flat varying float vPieceShow;
  ${FIGURE_FADE_GLSL}`

/**
 * A figure fading leaves out its share of the dither; then a crest on the chest: the figure's cell
 * of the print atlas, its middle square (cells are 2:1).
 */
const PRINT = /* glsl */ `
  if (levelHidden(vFigureFade, gl_FragCoord.xy)) discard;
  if (vCrest > -0.5 && vPrint.x > 0.0 && vPrint.x < 1.0 && vPrint.y > 0.0 && vPrint.y < 1.0) {
    vec2 cell = vec2(mod(vCrest, uAdGrid.x), floor(vCrest / uAdGrid.x));
    vec2 at = vec2((cell.x + 0.25 + vPrint.x * 0.5) / uAdGrid.x, 1.0 - (cell.y + 1.0 - vPrint.y) / uAdGrid.y);
    vec4 print = texture2D(uAds, at);
    base = mix(base, print.rgb, print.a);
  }`

export interface CastOptions {
  /** How many figures of each level at once, and the most vertices a figure of that level may have. */
  readonly slots: Partial<Readonly<Record<Detail, { readonly count: number; readonly vertices: number }>>>
  /** The print atlas crests come from, and its grid. */
  readonly prints?: Texture | null
  readonly grid?: readonly [number, number]
  /**
   * More to splice into the vertex stage: `head` after the cast's own declarations, `body` once every
   * vertex is posed in the figure's own space (`p` and `n`, after the upper body's turn `T` about
   * `hips`, before the sink and the world's placement), with the pose's numbers in scope: `bone`,
   * `gait`, `act`, `swing`, `twist`, `raiseR`, `raiseL`, `inR`, `inL`, `elbowR`, `elbowL`, `free`,
   * `legs`, `knees`, and `cloth` (`Actor.cloth`). A cape's motion (`cape.ts`).
   */
  readonly vertex?: Hook
  /**
   * More to splice into the fragment stage (a game's lighting), and its uniforms (both stages'). It can
   * read `vFigureShow`, the figure's show bits (`Actor.show`), and `vPieceShow`, the bit its piece is
   * shown under (`FigurePiece.shown`, 0 for always), both as floats.
   */
  readonly fragment?: Hook
  readonly uniforms?: Readonly<Record<string, IUniform>>
  /**
   * Seconds a figure takes to fade in, out, or from one level to another; 0 (the default) changes
   * at once. With a fade, each level reserves an eighth more ranges for figures in flight.
   */
  readonly fade?: number
  /** The hands' clips its figures play (`hands.ts`): one table a cast, shared by every figure in it. */
  readonly hands?: HandClips
}

/**
 * Index slots reserved a vertex. A smooth closed mesh has about two triangles a vertex (six indices),
 * but a figure is many small pieces, flat-shaded up close, whose vertices are split at every seam
 * and hard edge: measured 1.3 (a portrait) to 2.6 (a far figure) indices a vertex. The index buffer
 * is a quarter of a cast's memory, so it is reserved near that; `fits` refuses a figure over it.
 */
const INDICES_PER_VERTEX = 3

/**
 * Ranges a level reserves past its count, as a share of it, when figures fade: a figure changing
 * level or removed holds its range of the level it leaves for the fade, so a full level trading a
 * figure for another (one walking off, one toward the camera) needs one more for that time. Past
 * the spare, a figure waits for a fade to end (`room`).
 */
const FADE_SPARE = 1 / 8

/** A level of a figure being drawn: an instance of the batch, on a range of the level. */
interface Drawn {
  readonly detail: Detail
  readonly instance: number
  readonly range: number
}

/** A figure in the cast: its actor, its frame, the level it is drawn at, and the one it is leaving. */
interface Entry {
  readonly actor: Actor
  readonly frame: Frame
  drawn: Drawn
  /** How far it has faded in, 0 to 1; `leaving` is drawn where it is not. */
  fade: number
  leaving: Drawn | null
  /**
   * Which pixels the level it comes to takes: those under the dither (`fade` written as is), or,
   * turned back mid-fade, those over it, so each level keeps the pixels it had.
   */
  over: boolean
}

/** A figure's act now (`now`, and its beat as last written, `last`), the act before it and that act's beat, and when it changed. */
interface Changed {
  now: number
  last: number
  act: number
  beat: number
  since: number
}

/** A figure removed, fading out where it last stood: a copy of its actor, which the game may reuse. */
interface Ghost {
  readonly actor: Actor
  readonly frame: Frame
  readonly drawn: Drawn
  /** How much of it is still drawn, down to 0, on the dither's pixels over (-1) or under (1). */
  fade: number
  readonly side: -1 | 1
}

export class Cast {
  readonly mesh: BatchedMesh
  readonly material: ShaderMaterial
  private readonly rows: DataTexture
  private readonly free = new Map<Detail, number[]>()
  private readonly made = new Map<Detail, number>()
  /** Figures at each level now, not counting those leaving it. */
  private readonly live = new Map<Detail, number>()
  private readonly entries = new Map<Actor, Entry>()
  /** Each figure's act as last written, and the one before (`changed`): by actor, as a level change or a fade moves its rows. */
  private readonly acted = new WeakMap<Actor, Changed>()
  /** Whether this frame's clock is held (`sync` without a finite `dt`): changes of act snap. */
  private held = false
  private readonly ghosts: Ghost[] = []
  private readonly slots: CastOptions['slots']
  private readonly seconds: number

  constructor(look: ToonLook, options: CastOptions) {
    this.slots = options.slots
    this.seconds = Math.max(0, options.fade ?? 0)
    const capacity = DETAILS.reduce((sum, d) => sum + this.reserved(d), 0)
    const vertices = DETAILS.reduce((sum, d) => sum + this.reserved(d) * (options.slots[d]?.vertices ?? 0), 0)
    this.rows = new DataTexture(new Float32Array(capacity * ROWS * 4), ROWS, capacity, RGBAFormat, FloatType)
    this.rows.needsUpdate = true
    this.material = toon({
      look,
      vertexColors: true,
      ink: 0,
      vertex: { head: `${HEAD}\n${ACT_GLSL}\n${options.vertex?.head ?? ''}`, body: poseOf(options.vertex?.body ?? '') },
      fragment: { head: `${PRINT_HEAD}\n${options.fragment?.head ?? ''}`, body: `${PRINT}\n${options.fragment?.body ?? ''}`, after: options.fragment?.after ?? '' },
      uniforms: {
        uRows: { value: this.rows },
        uAds: { value: options.prints ?? null },
        uAdGrid: { value: options.grid ?? [4, 4] },
        // With no clips, an empty table: a clip of none plays nothing.
        uHandClips: { value: (options.hands ?? new HandClips(1)).texture },
        ...options.uniforms,
      },
    }).surface
    this.mesh = new BatchedMesh(capacity, vertices, vertices * INDICES_PER_VERTEX, this.material)
    // Figures roam the whole world and are posed in the shader: bounds from their rest poses would cull them wrongly.
    this.mesh.frustumCulled = false
    this.mesh.perObjectFrustumCulled = false
    this.mesh.sortObjects = false
    for (const d of DETAILS) {
      this.free.set(d, [])
      this.made.set(d, 0)
      this.live.set(d, 0)
    }
  }

  /** How many figures are in the cast, of every level: not those fading out after `remove`. */
  get count(): number {
    return this.entries.size
  }

  /**
   * Whether a level has room for one more figure: asked before baking one for it. Fewer figures at
   * it than its count, and a range free: with a fade, its last ranges may be held a moment by
   * figures fading out of it, and a figure waits for one rather than cut a fade short.
   */
  room(detail: Detail): boolean {
    const slot = this.slots[detail]
    return !!slot && this.live.get(detail)! < slot.count && (this.free.get(detail)!.length > 0 || this.made.get(detail)! < this.reserved(detail))
  }

  /** Whether a figure of `detail` has room, and its geometry is within the level's vertices. */
  fits(geometry: BufferGeometry, detail: Detail): boolean {
    return this.room(detail) && this.within(geometry, detail)
  }

  /** Adds a figure baked at `detail` (`figure.ts` `bake`); false, and nothing added, if it doesn't fit. */
  add(a: Actor, geometry: BufferGeometry, detail: Detail, frame: Frame = 'biped'): boolean {
    if (this.entries.has(a) || !this.fits(geometry, detail)) return false
    const e: Entry = { actor: a, frame, drawn: this.draw(detail, geometry), fade: this.seconds > 0 ? 0 : 1, leaving: null, over: false }
    this.entries.set(a, e)
    this.counted(detail, 1)
    this.show(e)
    return true
  }

  /**
   * A figure rebaked (another level, other gear): false, and the old kept, if the new doesn't fit.
   * Another level fades in over the old; sent back to the level it is leaving, the fade turns round
   * where it stands.
   */
  replace(a: Actor, geometry: BufferGeometry, detail: Detail): boolean {
    const e = this.entries.get(a)
    if (!e) return false
    if (detail === e.drawn.detail) {
      if (!this.within(geometry, detail)) return false
      this.mesh.setGeometryAt(e.drawn.range, geometry)
      return true
    }
    const back = e.leaving
    // Back to the level it is leaving takes no new range, only a place among that level's count.
    if (back?.detail === detail) {
      if (this.live.get(detail)! >= this.slots[detail]!.count || !this.within(geometry, detail)) return false
      this.counted(e.drawn.detail, -1)
      this.counted(detail, 1)
      this.mesh.setGeometryAt(back.range, geometry)
      e.leaving = e.drawn
      e.drawn = back
      e.fade = 1 - e.fade
      e.over = !e.over
      this.show(e)
      return true
    }
    if (!this.fits(geometry, detail)) return false
    this.counted(e.drawn.detail, -1)
    this.counted(detail, 1)
    // Under half way in (fading in after `add`, or to a third level mid-fade on a fast zoom crossing
    // two edges), the new level takes the pixels of the one it was coming to, and the fade goes on.
    // Past half way, the level it was coming to fades out from whole and the first level's share
    // goes to it. Either way at most half the pixels change at once. Cleared before drawing, so a
    // range freed for the new level is never this figure's own.
    if (e.fade < 0.5) {
      this.undraw(e.drawn)
      e.drawn = this.draw(detail, geometry)
      this.show(e)
      return true
    }
    if (back) this.undraw(back)
    e.leaving = null
    const from = e.drawn
    e.drawn = this.draw(detail, geometry)
    if (this.seconds > 0) {
      e.leaving = from
      e.fade = 0
    } else this.undraw(from)
    e.over = false
    this.show(e)
    return true
  }

  detailOf(a: Actor): Detail | null {
    return this.entries.get(a)?.drawn.detail ?? null
  }

  /** How much of a figure is drawn, 0 to 1: under 1 while it fades in (not while it changes level); 0 if not in the cast. */
  fadeOf(a: Actor): number {
    const e = this.entries.get(a)
    return !e ? 0 : e.leaving ? 1 : e.fade
  }

  /** Takes a figure out. With a fade it fades out where it stands, at the level showing most of it. */
  remove(a: Actor): void {
    const e = this.entries.get(a)
    if (!e) return
    this.entries.delete(a)
    this.counted(e.drawn.detail, -1)
    let kept = e.drawn
    let shown = this.shownOf(e, false)
    if (e.leaving) {
      if (e.fade < 0.5) {
        this.undraw(e.drawn)
        kept = e.leaving
        shown = this.shownOf(e, true)
      } else this.undraw(e.leaving)
    }
    const fade = Math.abs(shown)
    if (this.seconds === 0 || fade === 0) return this.undraw(kept)
    // Whole, it fades out on the pixels a figure fading in leaves: one put in its place crosses over.
    // The copy keeps `cloth` as it was: whatever the game's hook reads through it (a cape's lattice
    // row, `world/capes.ts`) must stay valid until the fade ends.
    const g: Ghost = { actor: { ...a, cloth: [...a.cloth], hands: [...a.hands], reach: [...a.reach] }, frame: e.frame, drawn: kept, fade, side: fade >= 1 || shown < 0 ? -1 : 1 }
    this.ghosts.push(g)
    this.write(g.actor, g.frame, kept.instance, g.side * g.fade)
  }

  /**
   * Moves the fades on by `dt` seconds and writes every figure's row for this frame: a few dozen
   * floats each, one upload. Without `dt` (or with Infinity, as a frozen clock gives) every fade ends.
   */
  sync(dt = Infinity): void {
    const step = this.seconds > 0 && Number.isFinite(dt) ? Math.max(0, dt) / this.seconds : Infinity
    this.held = !Number.isFinite(dt)
    for (const e of this.entries.values()) {
      e.fade = Math.min(1, e.fade + step)
      if (e.leaving && e.fade >= 1) {
        this.undraw(e.leaving)
        e.leaving = null
        e.over = false
      }
      this.show(e)
    }
    // Backward, as a figure done is swapped for the last.
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      const g = this.ghosts[i]!
      g.fade -= step
      if (g.fade > 0) this.write(g.actor, g.frame, g.drawn.instance, g.side * g.fade)
      else this.drop(i)
    }
    this.mesh.visible = this.entries.size + this.ghosts.length > 0
  }

  /** The triangles drawn now: every figure's own, both levels of one changing level, and those fading out. */
  get triangles(): number {
    const of = (d: Drawn): number => (this.mesh.getGeometryRangeAt(d.range)?.count ?? 0) / 3
    let n = 0
    for (const e of this.entries.values()) n += of(e.drawn) + (e.leaving ? of(e.leaving) : 0)
    for (const g of this.ghosts) n += of(g.drawn)
    return n
  }

  dispose(): void {
    this.mesh.dispose()
    this.material.dispose()
    this.rows.dispose()
  }

  /** Ranges a level reserves: its count, and with a fade a spare for figures in flight. */
  private reserved(detail: Detail): number {
    const count = this.slots[detail]?.count ?? 0
    return count + (this.seconds > 0 ? Math.ceil(count * FADE_SPARE) : 0)
  }

  private within(geometry: BufferGeometry, detail: Detail): boolean {
    const slot = this.slots[detail]
    return !!slot && geometry.attributes.position!.count <= slot.vertices && (geometry.index?.count ?? 0) <= slot.vertices * INDICES_PER_VERTEX
  }

  private counted(detail: Detail, by: number): void {
    this.live.set(detail, this.live.get(detail)! + by)
  }

  /**
   * The fade a level of a figure writes (`levelHidden`): its share of the pixels, positive for
   * those under the dither and negative for those over it. The level it comes to and the one it
   * leaves take the two sides, whichever way round `over` says.
   */
  private shownOf(e: Entry, leaving: boolean): number {
    const s = leaving ? e.fade - 1 : e.fade
    return e.over ? -s : s
  }

  /** Writes a figure's rows now, so an instance just made never draws the row its last user left. */
  private show(e: Entry): void {
    this.write(e.actor, e.frame, e.drawn.instance, this.shownOf(e, false))
    if (e.leaving) this.write(e.actor, e.frame, e.leaving.instance, this.shownOf(e, true))
  }

  /** Row `instance` of the texture: the actor's pose, and its fade (`shownOf`). */
  private write(a: Actor, frame: Frame, instance: number, fade: number): void {
    const was = this.changed(a)
    const data = this.rows.image.data as Float32Array
    data.set(
      [a.x, a.y, a.z, a.heading, a.scale, a.phase, a.stride, frame === 'dragon' ? 1 : 0, ...raisesOf(a), a.turn, a.crest, a.act, a.beat, a.show, a.hip, fade, a.nod, a.poll, was.since, ...a.cloth, ...a.hands, ...a.reach, was.act, was.beat, a.wade ?? 0, 0, ...posedTexel(a.posed)],
      instance * ROWS * 4,
    )
    this.rows.needsUpdate = true
  }

  /**
   * The fade from the act an actor had before, as its row says it now: give it as the actor's `was`
   * (`Gait.was`) for `handAt` or `limbsOf` to agree with what is drawn while a change eases in. Null
   * when the actor has never changed act, or its last change snapped.
   */
  actFadeOf(a: Actor): ActFade | null {
    const c = this.acted.get(a)
    return c && c.since !== NEVER ? { act: c.act, beat: c.beat, since: c.since } : null
  }

  /**
   * The act a figure had before its last change, and when that was (stage seconds), for the shader's
   * fade from one to the other (`ACT_FADE`): seen here, so no game need say. A first sight, and a
   * change while the clock is held (`sync` without a `dt`), start no fade: a held clock would hold it
   * half done. Only the act counts: a new beat alone (a second blow, a new fall) starts it afresh.
   */
  private changed(a: Actor): Changed {
    let c = this.acted.get(a)
    if (!c) this.acted.set(a, (c = { now: a.act, last: a.beat, act: 0, beat: 0, since: NEVER }))
    else if (c.now !== a.act) {
      if (this.held) Object.assign(c, { act: 0, beat: 0, since: NEVER })
      else Object.assign(c, { act: c.now, beat: c.last, since: (this.material.uniforms.uTime?.value as number | undefined) ?? 0 })
      c.now = a.act
    }
    c.last = a.beat
    return c
  }

  private draw(detail: Detail, geometry: BufferGeometry): Drawn {
    const range = this.range(detail, geometry)
    return { detail, range, instance: this.mesh.addInstance(range) }
  }

  private undraw(d: Drawn): void {
    this.mesh.deleteInstance(d.instance)
    this.free.get(d.detail)!.push(d.range)
  }

  /** Ends a figure's fade out, swapping the last into its place. */
  private drop(i: number): void {
    this.undraw(this.ghosts[i]!.drawn)
    this.ghosts[i] = this.ghosts[this.ghosts.length - 1]!
    this.ghosts.pop()
  }

  /** A free range of the level, rewritten with the geometry, or a new one reserved (`room` holds one is there). */
  private range(detail: Detail, geometry: BufferGeometry): number {
    const reused = this.free.get(detail)!.pop()
    if (reused !== undefined) {
      this.mesh.setGeometryAt(reused, geometry)
      return reused
    }
    const vertices = this.slots[detail]!.vertices
    this.made.set(detail, this.made.get(detail)! + 1)
    return this.mesh.addGeometry(geometry, vertices, vertices * INDICES_PER_VERTEX)
  }
}

/** Linear RGB from a CSS colour, for figure colours. */
export const rgbOf = (css: string): readonly [number, number, number] => {
  const c = new Color(css)
  return [c.r, c.g, c.b]
}
