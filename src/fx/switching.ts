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

/**
 * How lights fade as they change, in place of a sputter: seconds to come on and to go out, at least
 * and at most, each light its own length between. Keep both under the shortest `Switching.period`,
 * or the next change cuts a fade short.
 */
export interface Fading {
  readonly fadeIn: readonly [number, number]
  readonly fadeOut: readonly [number, number]
}

/** A lamp or candle lit in half a second to three, put out or turned down in one to six. */
export const FADING: Fading = { fadeIn: [0.5, 3], fadeOut: [1, 6] }

/** A light's own salts beside its period (3), phase (5) and crackle (7): its two fades, and its turn among its house's lights. */
const FADE_IN = 9
const FADE_OUT = 11
const TURN = 13
/** The house's own salt for its bedtime (`houseDice`). */
const BED = 1

const ease = (k: number): number => k * k * (3 - 2 * k)

/** A light's own fade, seconds: coming on, or going out. */
function fadeSeconds(seed: number, on: boolean, fading: Fading): number {
  const [shortest, longest] = on ? fading.fadeIn : fading.fadeOut
  return Math.max(MIN_PERIOD, shortest + lightDice(seed, on ? FADE_IN : FADE_OUT) * (longest - shortest))
}

/**
 * How lit a light is, 0 to 1, that is lit while `share` is above its `die` (0 up to 1), when the share
 * moves `rate` a second: the share passed the die `(share - die) / rate` seconds ago, so the light has
 * faded that far in or out over its own length. A share held still switches it at once.
 */
function crossed(seed: number, die: number, share: number, rate: number, fading: Fading): number {
  if (rate > 0) return share <= die ? 0 : ease(Math.min(1, (share - die) / (rate * fadeSeconds(seed, true, fading))))
  if (rate < 0) return share >= die ? 1 : 1 - ease(Math.min(1, (die - share) / (-rate * fadeSeconds(seed, false, fading))))
  return share > die ? 1 : 0
}

/**
 * How lit a light is at `t` seconds, 0 to 1: `lightOn`'s states, the same lights lit at the same
 * times, but each change a fade of the light's own length (`Fading`) in place of a sputter. `rate` is
 * how fast `share` moves, a second (a game's share of windows lit falling through the night): a light
 * the moving share passes fades as well, rather than snapping. The same as `lightLevel` in `fadeGlsl`.
 */
export function lightLevel(seed: number, share: number, rate: number, t: number, switching: Switching = SWITCHING, fading: Fading = FADING): number {
  if (share >= 1) return 1
  if (share <= 0 && rate >= 0) return 0
  const [shortest, longest] = switching.period
  const period = Math.max(MIN_PERIOD, shortest + lightDice(seed, 3) * (longest - shortest))
  const u = t / period + lightDice(seed, 5)
  const slot = Math.floor(u)
  const into = (u - slot) * period
  const now = crossed(seed, lightDice(seed, mod(slot, SLOTS) + OWN), share, rate, fading)
  const was = crossed(seed, lightDice(seed, mod(slot - 1, SLOTS) + OWN), share, rate, fading)
  if (now === was) return now
  return was + (now - was) * ease(Math.min(1, into / fadeSeconds(seed, now > was, fading)))
}

/**
 * A light's seed in a house: like `lightSeedAt`, the copy's own by where it stands, but its first die
 * is the house's alone, from where the house stands (`x`, `z`), so every light in one house shares it
 * (`houseDice`), and its second die is the light's own within the house. Pass the house's place, not
 * the light's. The same as `houseSeedAt` in `fadeGlsl`.
 */
export function houseSeedAt(seed: number, x: number, z: number): number {
  const ix = Math.floor(x * 8 + 0.3719)
  const iz = Math.floor(z * 8 + 0.3719)
  const a = Math.floor((seed + 0.5) / P)
  const b = seed - a * P
  const house = cube(mod(ix * 31 + iz * 17 + 3, P))
  const own = cube(mod(cube(mod(a + 11, P)) * 5 + b * 3 + ix * 13 + iz * 29 + house + 5, P))
  return house * P + own
}

/** A die of a light's house alone, 0 up to 1: its seed's first die, which `houseSeedAt` makes the house's. */
export function houseDice(seed: number, salt: number): number {
  return lightDice(Math.floor((seed + 0.5) / P) * P, salt)
}

/** How far apart a house's rooms go to bed, as a share of all houses: at a quarter of the houses an hour, about 12 minutes of the game's day. */
const SPREAD = 0.05

/**
 * How awake a light's house is, 0 to 1, when `awake` of all houses are up and that share moves `rate`
 * a second (falling as a town goes to bed, rising as it wakes). A house is up while `awake` is above
 * its own die (`houseDice`), so as the share falls the houses go dark one by one and stay dark; each
 * light in it takes its turn up to `spread` of the share either way, so the rooms go out one after
 * another, each fading over its own length (`Fading`). The same as `lightAwake` in `fadeGlsl`.
 */
export function lightAwake(seed: number, awake: number, rate: number, fading: Fading = FADING, spread = SPREAD): number {
  const die = houseDice(seed, BED) * (1 - spread) + lightDice(seed, TURN) * spread
  return crossed(seed, die, awake, rate, fading)
}

/**
 * A share by the hour of the day: `points` are hours (0 to 24, in order) and shares between them,
 * joined in straight lines and running on from the last to the first round midnight. Returns the share
 * at `hour` and how fast it moves there, per hour: what `lightLevel` and `lightAwake` take, the rate
 * times hours a second. Made for how many of a town are up at each hour.
 */
export function shareByHour(points: readonly (readonly [number, number])[], hour: number): { readonly share: number; readonly perHour: number } {
  const h = ((hour % 24) + 24) % 24
  let k = points.findIndex(([at]) => at > h)
  if (k < 0) k = 0
  const [toAt, to] = points[k]!
  const [fromAt, from] = points[(k - 1 + points.length) % points.length]!
  const span = (toAt - fromAt + 24) % 24 || 24
  const perHour = (to - from) / span
  return { share: from + perHour * (((h - fromAt + 24) % 24)), perHour }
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

/**
 * The GLSL for the fading sums: `lightLevel(seed, share, rate, t)`, `houseSeedAt(seed, xz)`,
 * `houseDice(seed, salt)` and `lightAwake(seed, awake, rate)`, the same as the TypeScript. It calls
 * `switchGlsl`'s functions, so it goes after them, given the same switching.
 */
export function fadeGlsl(switching: Switching = SWITCHING, fading: Fading = FADING, spread = SPREAD): string {
  const [shortest, longest] = switching.period
  const seconds = ([least, most]: readonly [number, number], salt: number) => `${f(least)} + lightDice(seed, ${f(salt)}) * ${f(most - least)}`
  return /* glsl */ `
  float lightEase(float k) { return k * k * (3.0 - 2.0 * k); }
  float lightFadeSeconds(float seed, bool on) {
    return max(${f(MIN_PERIOD)}, on ? ${seconds(fading.fadeIn, FADE_IN)} : ${seconds(fading.fadeOut, FADE_OUT)});
  }
  float lightCrossed(float seed, float die, float share, float rate) {
    if (rate > 0.0) return share <= die ? 0.0 : lightEase(min(1.0, (share - die) / (rate * lightFadeSeconds(seed, true))));
    if (rate < 0.0) return share >= die ? 1.0 : 1.0 - lightEase(min(1.0, (die - share) / (-rate * lightFadeSeconds(seed, false))));
    return share > die ? 1.0 : 0.0;
  }
  float lightLevel(float seed, float share, float rate, float t) {
    if (share >= 1.0) return 1.0;
    if (share <= 0.0 && rate >= 0.0) return 0.0;
    float period = max(${f(MIN_PERIOD)}, ${f(shortest)} + lightDice(seed, 3.0) * ${f(longest - shortest)});
    float u = t / period + lightDice(seed, 5.0);
    float slot = floor(u);
    float into = (u - slot) * period;
    float now = lightCrossed(seed, lightDice(seed, lightMod(slot, ${f(SLOTS)}) + ${f(OWN)}), share, rate);
    float was = lightCrossed(seed, lightDice(seed, lightMod(slot - 1.0, ${f(SLOTS)}) + ${f(OWN)}), share, rate);
    if (now == was) return now;
    return was + (now - was) * lightEase(min(1.0, into / lightFadeSeconds(seed, now > was)));
  }
  float houseSeedAt(float seed, vec2 at) {
    vec2 i = floor(at * 8.0 + 0.3719);
    float a = floor((seed + 0.5) / ${f(P)});
    float b = seed - a * ${f(P)};
    float house = lightCube(lightMod(i.x * 31.0 + i.y * 17.0 + 3.0, ${f(P)}));
    float own = lightCube(lightMod(lightCube(lightMod(a + 11.0, ${f(P)})) * 5.0 + b * 3.0 + i.x * 13.0 + i.y * 29.0 + house + 5.0, ${f(P)}));
    return house * ${f(P)} + own;
  }
  float houseDice(float seed, float salt) { return lightDice(floor((seed + 0.5) / ${f(P)}) * ${f(P)}, salt); }
  float lightAwake(float seed, float awake, float rate) {
    float die = houseDice(seed, ${f(BED)}) * ${f(1 - spread)} + lightDice(seed, ${f(TURN)}) * ${f(spread)};
    return lightCrossed(seed, die, awake, rate);
  }`
}
