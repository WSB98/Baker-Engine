/**
 * Lights that switch on and off by themselves, and crackle: a lived-in town, where about the share a
 * game asks for of its windows are lit at any moment, each one changing now and then with a sputter
 * as it does, every lit one wavering like a candle or a spell.
 *
 * The same sums run in TypeScript (`lightOn`, `lightCrackle`) and in GLSL (`switchGlsl`), so a game's
 * glowing geometry, its distant points (`DistantLights`) and any light it throws from the CPU agree
 * on which lights are lit. Every sum is on whole numbers under 2^24, which a GPU's 32-bit floats and
 * JavaScript's doubles both hold exactly: a die is a cube modulo 251, a prime one more than 250,
 * which 3 does not divide, so cubing shuffles its faces.
 *
 * A light's seed is a whole number below `SEEDS`, two dice of 251 faces. A model drawn many times
 * (one house, a hundred copies) carries one seed per light; `lightSeedAt` makes each copy's its own
 * by where the copy stands.
 */
import { mod } from '../math'

const P = 251
/** How many seeds a light can have. */
export const SEEDS = P * P
/** The shortest period a light holds a state, seconds, whatever its switching asks. */
const MIN_PERIOD = 0.001
/** Salts below this are a light's own (its period, its phase, its crackle); its time slots take the rest. */
const OWN = 16
const SLOTS = P - OWN

export interface Switching {
  /** Seconds a light holds its state before it may change, at least and at most: each light its own. */
  readonly period: readonly [number, number]
  /** Seconds a light sputters for as it changes: blinking between its old state and its new. */
  readonly sputter: number
}

/** About half a minute a state, a second of sputter. */
export const SWITCHING: Switching = { period: [20, 60], sputter: 1.2 }

const cube = (x: number): number => mod(mod(x * x, P) * x, P)

/** A die's face, 0 to 250, for a seed and a salt. */
function face(seed: number, salt: number): number {
  const a = Math.floor((seed + 0.5) / P)
  const b = seed - a * P
  const h = cube(mod(a + salt * 13 + 1, P))
  return cube(mod(h * 5 + b + salt + 2, P))
}

/** A die for a seed and a salt (whole numbers), 0 up to 1: the same as `lightDice` in `switchGlsl`. */
export function lightDice(seed: number, salt: number): number {
  return face(seed, salt) / P
}

/** A seed from any whole number from 0 up to `SEEDS`, spread over every seed. */
export function lightSeed(n: number): number {
  const k = mod(Math.round(n), SEEDS)
  return face(k, 1) * P + face(k, 2)
}

/**
 * A copy's own seed: a model's light seed made the copy's by where the copy stands (world x and z),
 * the same as `lightSeedAt` in `switchGlsl`. Positions are taken in eighths of a unit, off any round
 * number, so a GPU's float and a double land in the same eighth.
 */
export function lightSeedAt(seed: number, x: number, z: number): number {
  const ix = Math.floor(x * 8 + 0.3719)
  const iz = Math.floor(z * 8 + 0.3719)
  const a = Math.floor((seed + 0.5) / P)
  const b = seed - a * P
  const a2 = cube(mod(a + ix * 31 + iz * 17 + 3, P))
  const b2 = cube(mod(b * 3 + ix * 13 + iz * 29 + a2 + 5, P))
  return a2 * P + b2
}

/**
 * Whether a light is lit at `t` seconds, 0 or 1, when `share` of its kind are lit: it holds each state
 * for its own period, from its own phase, drawing again each period whether it is lit, and sputters
 * for `sputter` seconds when that changes. A share of 1 or more is always lit.
 */
export function lightOn(seed: number, share: number, t: number, switching: Switching = SWITCHING): number {
  if (share >= 1) return 1
  if (share <= 0) return 0
  const [shortest, longest] = switching.period
  // A period of 0 divided by 0 below; a thousandth of a second is as fast as anything is drawn.
  const period = Math.max(MIN_PERIOD, shortest + lightDice(seed, 3) * (longest - shortest))
  const u = t / period + lightDice(seed, 5)
  const slot = Math.floor(u)
  const into = (u - slot) * period
  const now = lightDice(seed, mod(slot, SLOTS) + OWN) < share
  const was = lightDice(seed, mod(slot - 1, SLOTS) + OWN) < share
  if (now === was || into >= switching.sputter) return now ? 1 : 0
  // Sputtering: each sixteenth of a second shows the new state or the old, the new more often as it goes.
  const settled = lightDice(seed, mod(slot * 7 + Math.floor(into * 16), SLOTS) + OWN) < into / switching.sputter
  return (settled ? now : was) ? 1 : 0
}

/** A light's crackle at `t` seconds, about -1 to 1: two slow waves and a jitter twelve times a second. */
export function lightCrackle(seed: number, t: number): number {
  const phase = lightDice(seed, 7) * 6.2832
  const jitter = lightDice(seed, mod(Math.floor(t * 12), SLOTS) + OWN)
  return 0.45 * Math.sin(t * 7.3 + phase) + 0.3 * Math.sin(t * 17.9 + 2.3 * phase) + 0.25 * (2 * jitter - 1)
}

const f = (x: number): string => (Number.isInteger(x) ? `${x}.0` : `${x}`)

/**
 * The GLSL for the same sums: `lightDice(seed, salt)`, `lightSeedAt(seed, xz)`,
 * `lightOn(seed, share, t)` and `lightCrackle(seed, t)`, for any shader stage. Pass the switching the
 * TypeScript side uses.
 */
export function switchGlsl(switching: Switching = SWITCHING): string {
  const [shortest, longest] = switching.period
  return /* glsl */ `
  // Whole numbers only, under 2^24: a division can land a hair off, so the remainder is put back in range.
  float lightMod(float x, float n) {
    float r = x - n * floor(x / n);
    return r >= n ? r - n : (r < 0.0 ? r + n : r);
  }
  float lightCube(float x) { return lightMod(lightMod(x * x, ${f(P)}) * x, ${f(P)}); }
  float lightFace(float seed, float salt) {
    float a = floor((seed + 0.5) / ${f(P)});
    float b = seed - a * ${f(P)};
    float h = lightCube(lightMod(a + salt * 13.0 + 1.0, ${f(P)}));
    return lightCube(lightMod(h * 5.0 + b + salt + 2.0, ${f(P)}));
  }
  float lightDice(float seed, float salt) { return lightFace(seed, salt) / ${f(P)}; }
  float lightSeedAt(float seed, vec2 at) {
    vec2 i = floor(at * 8.0 + 0.3719);
    float a = floor((seed + 0.5) / ${f(P)});
    float b = seed - a * ${f(P)};
    float a2 = lightCube(lightMod(a + i.x * 31.0 + i.y * 17.0 + 3.0, ${f(P)}));
    float b2 = lightCube(lightMod(b * 3.0 + i.x * 13.0 + i.y * 29.0 + a2 + 5.0, ${f(P)}));
    return a2 * ${f(P)} + b2;
  }
  float lightOn(float seed, float share, float t) {
    if (share >= 1.0) return 1.0;
    if (share <= 0.0) return 0.0;
    float period = max(${f(MIN_PERIOD)}, ${f(shortest)} + lightDice(seed, 3.0) * ${f(longest - shortest)});
    float u = t / period + lightDice(seed, 5.0);
    float slot = floor(u);
    float into = (u - slot) * period;
    float now = lightDice(seed, lightMod(slot, ${f(SLOTS)}) + ${f(OWN)}) < share ? 1.0 : 0.0;
    float was = lightDice(seed, lightMod(slot - 1.0, ${f(SLOTS)}) + ${f(OWN)}) < share ? 1.0 : 0.0;
    if (now == was || into >= ${f(switching.sputter)}) return now;
    float settled = lightDice(seed, lightMod(slot * 7.0 + floor(into * 16.0), ${f(SLOTS)}) + ${f(OWN)}) < into / ${f(switching.sputter)} ? 1.0 : 0.0;
    return settled > 0.5 ? now : was;
  }
  float lightCrackle(float seed, float t) {
    float phase = lightDice(seed, 7.0) * 6.2832;
    float jitter = lightDice(seed, lightMod(floor(t * 12.0), ${f(SLOTS)}) + ${f(OWN)});
    return 0.45 * sin(t * 7.3 + phase) + 0.3 * sin(t * 17.9 + 2.3 * phase) + 0.25 * (2.0 * jitter - 1.0);
  }`
}
