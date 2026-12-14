/**
 * Surfaces drawn by the shader, from world position, with no image files: brick courses and mortar,
 * ashlar, rubble, plaster with its wear, timber and planks with their grain, wooden shingles, slate,
 * thatch, clay tile and moonstone. Added for Ensonya's street level (2026-12-14): flat-shaded,
 * vertex-coloured kit geometry keeps its shapes, and up close the shader draws what each face is made
 * of over its colour.
 *
 * - Each vertex carries a surface code (`surfaceCode`, 0 for none), so one material and one draw call
 *   hold every surface: the code picks the pattern per fragment.
 * - Patterns lie on the face by its own normal: a wall's courses run level round it, a roof's rows run
 *   along its eaves and climb its slope, a flat top takes the ground's axes. Sizes are in metres, and
 *   the game says how many world units a metre is (`unit`), so a brick is a brick in any game.
 * - Up close a pattern is whole; as its cells shrink toward two pixels it fades to the face's own
 *   colour, measured on screen (`fwidth`), so it never shimmers and costs nothing far off. The
 *   patterns keep their average near 1, so the fade doesn't shift the colour.
 * - Light falls from above in every pattern: a course's mortar is shadowed under the brick above it,
 *   a shingle's lower course is shadowed under its butt, a pantile's crown catches the light.
 *
 * Use: put `SURFACE_GLSL` at file scope in a fragment shader, carry the code in a flat varying, and
 * call `surfaced(base, code, uv, px, world, N)` on the unlit colour before lighting, with `uv` and
 * `px` from `surfaceUV` and `surfacePixel` computed outside any branch (derivatives need every
 * fragment of a quad to run them).
 */
import { NOISE_GLSL } from './noise-glsl'

/**
 * What each surface is. Three are lime over a wall, differing in what shows where it has fallen away:
 * `plaster` the brick behind, `stucco` pale dressed stone, `limewash` nothing (it wears thin, never
 * through). A game picks by what its builders build in. Two are paving, for flat tops: `setts`, small
 * dressed stones in rows (a city's streets), and `flags`, large slabs (its squares and courts).
 */
export const SURFACES = ['brick', 'ashlar', 'rubble', 'plaster', 'timber', 'planks', 'shingles', 'slate', 'thatch', 'tile', 'moonstone', 'bark', 'stucco', 'limewash', 'setts', 'flags'] as const
export type Surface = (typeof SURFACES)[number]

/**
 * The code a vertex carries for a surface: two apart for each, the odd one with its grain across
 * (timber and planks lying level rather than standing; ignored by the rest). 0 is no surface.
 */
export function surfaceCode(surface: Surface, across = false): number {
  return (SURFACES.indexOf(surface) + 1) * 2 + (across ? 1 : 0)
}

/** The highest code `surfaceCode` gives: what a vertex attribute must hold. */
export const SURFACE_CODES = SURFACES.length * 2 + 1

export const SURFACE_GLSL = /* glsl */ `
${NOISE_GLSL}
  // A line's coverage, 0 to 1: a band of half-width h round distance 0, antialiased over a pixel px.
  float sfLine(float d, float h, float px) {
    return 1.0 - smoothstep(h - 0.5 * px, h + 0.5 * px, d);
  }
  float sfLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  // Mortar or a joint: toward a grey of the face's own lightness, lighter by k, and never darker than
  // lime mortar in shade (0.09 linear), so joints still read on soot-black or basalt stone.
  vec3 sfMortar(vec3 base, float k) { return mix(base, vec3(max(sfLum(base) * k + 0.02, 0.09)), 0.8); }

  // The face's own coordinates, metres: across the face level, and up it (along a roof's slope).
  // The way the face looks is taken to the nearest 64th of a turn: on a smooth-shaded curve (a round
  // tower, a trunk) the normal turns across the face, and coordinates taken along it would swing
  // metres a pixel (they are a dot product with a position thousands of metres out) and fade every
  // pattern away; rounded, they hold still across each sliver. A flat face keeps one direction. The
  // rounding is offset off the axes, so a wall square to them never flickers between two.
  vec2 surfaceUV(vec3 world, vec3 N, float unit) {
    vec3 p = world / unit;
    float level = length(N.xz);
    if (level < 0.2) return p.xz;
    float sfStep = 6.2831853 / 64.0;
    float turn = (floor(atan(N.z, N.x) / sfStep + 0.37) + 0.13) * sfStep;
    vec2 out2 = vec2(cos(turn), sin(turn));
    // Each wall's plane, to the half metre, shifts its pattern along the face: parallel walls (a
    // street's two sides, a house's front and back) showed one pattern, joint for joint, until
    // 2026-12-14. Offset off the half metres, as the turn is, so a plane never flickers between two.
    float plane = floor(dot(p.xz, out2) * 2.0 + 0.37);
    return vec2(dot(p.xz, vec2(-out2.y, out2.x)) + 97.0 * bakerHash(vec2(plane, turn * 10.0)), p.y / level);
  }
  // Metres a pixel spans on the face. Where the rounded direction changes between two pixels (each
  // 64th of a turn round a tower) the across coordinate jumps by metres, and the pixel read from it
  // faded every pattern in a thin vertical stripe there. A jump is far wider than the pixel up the
  // face, which is continuous, so the up measure stands in for it; a wall seen that edge-on is
  // beyond its patterns anyway.
  float surfacePixel(vec2 uv) {
    vec2 w = fwidth(uv);
    float across = w.x > max(8.0 * w.y, 0.5) ? w.y : w.x;
    return max(across, w.y);
  }

  // A joint's half-width, metres: its own, or at least 0.6 of a pixel, so a joint thinner than a pixel
  // still reads as a line from the street rather than averaging away. The pattern fades out before
  // the joints would fill its cells.
  float sfJoint(float hw, float px) { return max(hw, px * 0.6); }

  // Courses of blocks, each block its own tone, mortar between, the joint under each course in shadow.
  // size: block and course (joint included), metres; joint: its width; shift: each course's offset,
  // in blocks (a half for a running bond); wander: a further offset at random per course; bevel: how
  // much darker a block's dressed edge is than its face (0 for brick).
  vec3 sfCourses(vec3 base, vec2 uv, float px, vec2 size, float joint, float shift, float wander, float jitter, float mortarK, float bevel) {
    float row = floor(uv.y / size.y);
    float x = uv.x / size.x + shift * row + wander * bakerHash(vec2(row, 7.0));
    float col = floor(x);
    vec2 f = vec2(fract(x) * size.x, fract(uv.y / size.y) * size.y);
    float hw = sfJoint(joint * 0.5, px);
    float ex = min(f.x, size.x - f.x);
    float ey = min(f.y, size.y - f.y);
    float h = sfLine(ey, hw, px);
    float v = sfLine(ex, hw, px);
    float tone = 1.0 + (bakerHash(vec2(col, row)) - 0.5) * jitter;
    // A block's top edge catches the light; the joint beneath a block lies in its shadow.
    tone *= 1.0 + 0.05 * smoothstep(size.y - joint * 3.0, size.y - joint, f.y);
    // A dressed stone's edges are worn round, darker than its face, over 4 cm.
    tone *= 1.0 - bevel * (1.0 - smoothstep(hw, hw + 0.04, min(ex, ey)));
    vec3 block = base * tone * (1.0 - 0.06 * mortarK);
    vec3 mortar = sfMortar(base, mortarK) * mix(1.0, 0.72, step(f.y, size.y * 0.5) * h);
    return mix(block, mortar, max(h, v));
  }

  // Irregular stones: a stretched cell pattern, a joint where two cells meet.
  vec3 sfRubble(vec3 base, vec2 uv, float px, float stone) {
    vec2 q = uv / vec2(stone * 1.3, stone * 0.85);
    vec2 i = floor(q);
    vec2 f = fract(q);
    float d1 = 8.0;
    float d2 = 8.0;
    vec2 id = vec2(0.0);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 o = vec2(bakerHash(i + g), bakerHash(i + g + 17.0)) * 0.8 + 0.1;
        float d = length(g + o - f);
        if (d < d1) { d2 = d1; d1 = d; id = i + g; }
        else if (d < d2) d2 = d;
      }
    }
    float joint = sfLine(d2 - d1, sfJoint(0.09, px / stone), px / stone);
    float tone = 1.0 + (bakerHash(id) - 0.5) * 0.34;
    // Each stone rounded: darker toward its edge.
    tone *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 0.4, d2 - d1));
    return mix(base * tone, sfMortar(base, 1.25), joint);
  }

  // Grain along v: long streaks and fine lines.
  float sfGrain(vec2 g) {
    float streak = bakerNoise(vec2(g.x * 18.0, g.y * 0.8));
    float fine = bakerNoise(vec2(g.x * 70.0 + bakerNoise(g * 3.0) * 4.0, g.y * 2.0));
    return (streak - 0.5) * 0.14 + (fine - 0.5) * 0.1;
  }

  // Boards side by side, each its own tone, a dark seam between; across lays them level, lapped.
  vec3 sfPlanks(vec3 base, vec2 uv, float px, bool across) {
    vec2 g = across ? uv.yx : uv;
    float w = 0.2;
    float board = floor(g.x / w);
    float f = fract(g.x / w) * w;
    float seam = sfLine(min(f, w - f), sfJoint(0.006, px), px);
    float tone = 1.0 + (bakerHash(vec2(board, 3.0)) - 0.5) * 0.2 + sfGrain(vec2(g.x, g.y + board * 7.3));
    // Lapped boards: each one's lower edge shades the board under it.
    if (across) tone *= 1.0 - 0.14 * smoothstep(w * 0.7, w, w - f);
    return mix(base * tone, base * 0.45, seam);
  }

  // Overlapping courses up a roof: shingles, slate, tile. size: piece across, course up the slope.
  vec3 sfShingles(vec3 base, vec2 uv, float px, vec2 size, float jitter, float shadow) {
    float row = floor(uv.y / size.y);
    float x = uv.x / size.x + 0.5 * mod(row, 2.0) + 0.25 * bakerHash(vec2(row, 11.0));
    float col = floor(x);
    float fx = fract(x) * size.x;
    float fy = fract(uv.y / size.y);
    float tone = 1.0 + (bakerHash(vec2(col, row)) - 0.5) * jitter;
    // The course above overlaps this one: its butt shades the top of this course.
    tone *= 1.0 - shadow * smoothstep(0.62, 1.0, fy);
    float gap = sfLine(min(fx, size.x - fx), sfJoint(0.006, px), px);
    return mix(base * tone * (1.0 + shadow * 0.15), base * 0.5, gap * (1.0 - smoothstep(0.75, 1.0, fy)));
  }

  vec3 sfThatch(vec3 base, vec2 uv) {
    float straw = bakerNoise(vec2(uv.x * 22.0, uv.y * 1.6)) - 0.5;
    float fine = bakerNoise(vec2(uv.x * 60.0, uv.y * 3.0)) - 0.5;
    float fy = fract(uv.y / 0.34);
    float tone = 1.0 + straw * 0.22 + fine * 0.12;
    tone *= 1.0 - 0.16 * smoothstep(0.7, 1.0, fy);
    return base * tone * 1.02;
  }

  vec3 sfTile(vec3 base, vec2 uv) {
    vec2 size = vec2(0.22, 0.3);
    float row = floor(uv.y / size.y);
    float col = floor(uv.x / size.x);
    float fx = fract(uv.x / size.x);
    float fy = fract(uv.y / size.y);
    // A pantile's round: its crown lit, its trough dark.
    float round = sin(3.14159 * fx);
    float tone = 0.8 + 0.28 * round;
    tone *= 1.0 + (bakerHash(vec2(col, row)) - 0.5) * 0.12;
    tone *= 1.0 - 0.18 * smoothstep(0.7, 1.0, fy);
    return base * tone * 1.04;
  }

  // Lime over a wall: a mottle and weather streaks that read from across a street, the trowel's marks
  // up close, and patches fallen away to what is \`beneath\` (0 brick, 1 dressed stone, 2 nothing: a
  // limewash wears thin, never through), a broken rim round each. What shows is the lime's own colour
  // darkened (brick warmed too), so it sits in the wall's light; its courses fade out on their own
  // scale, the patch's shape much later. \`worn\`, 0 to 1, is how exposed this point is: 1 at a wall's
  // foot (splash and rising damp) and its corners (knocks), 0 in the open face. Lime fails there
  // first, so patches gather there, over a damp stain; 0 everywhere is the even wear of before.
  vec3 sfPlaster(vec3 base, vec2 uv, float px, float beneath, float worn) {
    float mottle = (bakerNoise(uv * 0.7) - 0.5) * 0.14 + (bakerNoise(uv * 2.3) - 0.5) * 0.08;
    float trowel = (bakerNoise(uv * 9.0) - 0.5) * 0.07 * (1.0 - smoothstep(0.02, 0.04, px));
    // Weather runs down a wall: streaks, longer than wide.
    float streak = (bakerNoise(vec2(uv.x * 3.0, uv.y * 0.25)) - 0.5) * 0.1;
    float w = clamp(worn, 0.0, 1.0);
    vec3 col = base * (1.0 + mottle + trowel + streak - 0.07 * w);
    // Wear: rare patches, about 2 m across and a few metres apart, and only up close (gone by a 3.5 cm
    // pixel, about the street band's middle distance): from further out a wall is whole. What shows
    // through is muted toward the plaster, so a patch reads as wear, not as a hole.
    float wear = bakerNoise(uv * 0.55 + 13.0) * 0.75 + bakerNoise(uv * 2.4) * 0.25 + 0.14 * w;
    float near = 1.0 - smoothstep(0.015, 0.035, px);
    // Limewash only thins, and like the rest only up close (it was shown at every distance until 2026-12-14).
    if (beneath > 1.5) return col * (1.0 - 0.06 * smoothstep(0.65, 0.8, wear) * near);
    float bare = smoothstep(0.8, 0.815, wear) * near;
    float rim = smoothstep(0.785, 0.8, wear) * (1.0 - bare) * near;
    vec3 under;
    if (beneath < 0.5) {
      vec3 brick = base * vec3(0.66, 0.44, 0.34);
      under = mix(sfCourses(brick, uv, px, vec2(0.225, 0.075), 0.011, 0.5, 0.0, 0.22, 1.25, 0.0), brick, smoothstep(0.019, 0.0375, px));
    } else {
      vec3 stone = base * vec3(0.8, 0.79, 0.76);
      under = mix(sfCourses(stone, uv, px, vec2(0.75, 0.38), 0.018, 0.0, 1.0, 0.2, 1.15, 0.1), stone, smoothstep(0.075, 0.15, px));
    }
    return mix(col * (1.0 - 0.06 * rim), mix(col, under, 0.6), bare);
  }

  vec3 sfMoonstone(vec3 base, vec2 uv, float px, vec3 world, vec3 N) {
    vec3 col = sfCourses(base, uv, px, vec2(0.9, 0.45), 0.006, 0.5, 0.0, 0.05, 1.08, 0.04);
    // Milky veins drifting through the stone.
    float vein = bakerNoise(uv * 1.2 + vec2(bakerNoise(uv * 0.6) * 3.0, 0.0));
    col *= 1.0 + 0.035 * (smoothstep(0.5, 0.62, vein) - smoothstep(0.62, 0.76, vein));
    // A pearly sheen toward the edges of what faces you, cool blue-violet.
    vec3 V = normalize(cameraPosition - world);
    col += vec3(0.05, 0.055, 0.1) * pow(1.0 - abs(dot(N, V)), 2.0);
    return col;
  }

  // A tree's bark. Dark bark: ridged plates about half a metre across between furrows that wander as
  // they climb, each broken across now and then. Pale bark (a birch's): smooth, with dark dashes
  // lying across it.
  vec3 sfBark(vec3 base, vec2 uv, float px) {
    if (sfLum(base) > 0.3) {
      vec2 q = vec2(uv.x / 0.6, uv.y / 0.26);
      vec2 cell = floor(q);
      vec2 f = fract(q);
      float on = step(0.55, bakerHash(cell));
      float dash = on * sfLine(abs(f.y - 0.5), 0.12, px / 0.26) * sfLine(abs(f.x - 0.5), 0.3 * bakerHash(cell + 3.0) + 0.1, px / 0.6);
      return mix(base * (1.0 + (bakerNoise(uv * vec2(1.6, 0.5)) - 0.5) * 0.08), base * 0.22, dash);
    }
    float w = 0.45;
    float x = uv.x / w + bakerNoise(vec2(uv.x * 1.1, uv.y * 0.5)) * 1.4;
    float plate = floor(x);
    float f = fract(x);
    float y = uv.y / 1.4 + bakerHash(vec2(plate, 5.0));
    float furrow = sfLine(min(f, 1.0 - f), 0.14, px / w);
    float crack = sfLine(abs(fract(y) - 0.5) * 1.1, 0.025, px / 1.4);
    float tone = 1.0 + (bakerHash(vec2(plate, floor(y))) - 0.5) * 0.24 + (bakerNoise(vec2(uv.x * 6.0, uv.y * 0.9)) - 0.5) * 0.14;
    // A plate's crown catches the light; its sides round down into the furrows.
    tone *= 0.9 + 0.2 * sin(3.14159 * f);
    return mix(base * tone * 1.06, base * 0.42, max(furrow, crack));
  }

  // The surface \`code\` names, drawn over \`base\`: whole up close, fading to \`base\` as its cells
  // near two pixels.
  // The size of each surface's cell, metres, by its order in SURFACES: a pattern fades out between a
  // quarter and a half of a cell a pixel (a brick course of 7.5 cm is gone once it spans 2 pixels).
  // Plaster's cell is its mottle's, not the brick behind it: the brick's courses fade on their own.
  float sfCell(float k) {
    return k < 1.5 ? 0.075 : k < 2.5 ? 0.3 : k < 3.5 ? 0.25 : k < 4.5 ? 0.3 : k < 5.5 ? 0.05 : k < 6.5 ? 0.15
      : k < 7.5 ? 0.12 : k < 8.5 ? 0.1 : k < 9.5 ? 0.1 : k < 10.5 ? 0.2 : k < 11.5 ? 0.4 : k < 12.5 ? 0.45
      : k < 13.5 ? 0.3 : k < 14.5 ? 0.3 : k < 15.5 ? 0.12 : 0.6;
  }

  // \`surfaced\` with how exposed the point is (\`worn\`, 0 to 1: a wall's foot and corners, see
  // sfPlaster): the lime surfaces wear there first. The game works it out, from its own geometry.
  vec3 surfacedWorn(vec3 base, float code, vec2 uv, float px, vec3 world, vec3 N, float worn) {
    float k = floor(code * 0.5 + 0.01);
    if (k < 1.0) return base;
    float cell = sfCell(k);
    if (px >= cell * 0.5) return base;
    bool across = fract(code * 0.5) > 0.25;
    vec3 col;
    if (k < 1.5) col = sfCourses(base, uv, px, vec2(0.225, 0.075), 0.011, 0.5, 0.0, 0.22, 1.3, 0.0);
    else if (k < 2.5) col = sfCourses(base, uv, px, vec2(0.75, 0.38), 0.018, 0.0, 1.0, 0.2, 1.15, 0.1);
    else if (k < 3.5) col = sfRubble(base, uv, px, 0.3);
    else if (k < 4.5) col = sfPlaster(base, uv, px, 0.0, worn);
    else if (k < 5.5) col = base * (1.0 + sfGrain(across ? uv.yx : uv));
    else if (k < 6.5) col = sfPlanks(base, uv, px, across);
    else if (k < 7.5) col = sfShingles(base, uv, px, vec2(0.16, 0.14), 0.24, 0.3);
    else if (k < 8.5) col = sfShingles(base, uv, px, vec2(0.24, 0.11), 0.1, 0.24);
    else if (k < 9.5) col = sfThatch(base, uv);
    else if (k < 10.5) col = sfTile(base, uv);
    else if (k < 11.5) col = sfMoonstone(base, uv, px, world, N);
    else if (k < 12.5) col = sfBark(base, uv, px);
    else if (k < 13.5) col = sfPlaster(base, uv, px, 1.0, worn);
    else if (k < 14.5) col = sfPlaster(base, uv, px, 2.0, worn);
    // Setts: 20 by 12 cm in a running bond, wide sandy joints, each stone's edges worn round and dark.
    else if (k < 15.5) col = sfCourses(base, uv, px, vec2(0.2, 0.12), 0.022, 0.5, 0.3, 0.34, 0.75, 0.3);
    // Flags: slabs about 85 by 60 cm, each course set off at random, fine joints, faces near even.
    else col = sfCourses(base, uv, px, vec2(0.85, 0.6), 0.012, 0.0, 1.0, 0.16, 0.9, 0.08);
    return mix(col, base, smoothstep(cell * 0.25, cell * 0.5, px));
  }
  vec3 surfaced(vec3 base, float code, vec2 uv, float px, vec3 world, vec3 N) {
    return surfacedWorn(base, code, uv, px, world, N, 0.0);
  }
`
