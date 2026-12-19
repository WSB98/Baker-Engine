/**
 * Relief for the surfaces (`surfaces.ts`): the shape of what a face is made of, as a normal the light
 * can catch, with no image files. Added for Ensonya's street level (2026-12-18): the surfaces drew
 * courses and joints as colour only, so the light saw each face as flat; now a brick's arris, a
 * shingle's butt, a plank's seam and a pantile's crown turn toward or away from the sun.
 *
 * - **From the same cells as the colour.** Each pattern's cell (its block, course, board or stone) is
 *   found as `surfacedWorn` finds it, and the height's slope worked out in it analytically: a block's
 *   face rounds down to its joint, a shingle is a wedge with its butt standing proud of the course
 *   below, a pantile is round across, a stone is domed. One evaluation and no texture; thatch and
 *   plaster, whose shape is noise, take one or two more samples of it.
 * - **Fading with the pattern.** The slope fades as the colour does (a quarter to a half of a cell a
 *   pixel) and returns early past that, so it never shimmers, costs one branch far off, and a level's
 *   hand-over shows no change in it. A rounded edge is at least 1.5 pixels wide, so its slope eases as
 *   the camera backs off rather than aliasing.
 * - **Light over the bands, not instead of them.** A toon terminator is a step, and tilting a normal on
 *   a face well inside it moves nothing. `reliefLit` brightens or darkens the lit colour by how much
 *   more or less the relief faces the light (and the sky) than the face itself, so an arris facing
 *   the sun catches it and a joint under a course darkens, in shade as in light, while the face's
 *   bands, and so every silhouette, stay the geometry's.
 *
 * Use: put `RELIEF_GLSL` after `SURFACE_GLSL` (it uses its `sfJoint`, `sfCell` and the noise), then
 * with the same `uv` and `px` as the colour, `vec3 R = surfaceRelief(code, uv, px, N);` and, once the
 * colour is lit, `col = reliefLit(col, N, R, uLight, strength);`. Heights are in metres, as `uv` is.
 */
export const RELIEF_GLSL = /* glsl */ `
  // The slope of a smoothstep(a, a + w, e) at e, per metre of e.
  float rfRamp(float e, float a, float w) {
    float t = clamp((e - a) / w, 0.0, 1.0);
    return 6.0 * t * (1.0 - t) / w;
  }

  // Courses of blocks (sfCourses' cells): each block's face rounds down over \`bevel\` metres to a joint
  // \`depth\` deep. Only the nearer edge's slope, so a corner doesn't tilt twice.
  vec2 rfCourses(vec2 uv, float px, vec2 size, float joint, float shift, float wander, float depth, float bevel) {
    float row = floor(uv.y / size.y);
    float x = uv.x / size.x + shift * row + wander * bakerHash(vec2(row, 7.0));
    vec2 f = vec2(fract(x) * size.x, fract(uv.y / size.y) * size.y);
    float hw = sfJoint(joint * 0.5, px);
    float b = max(bevel, 1.5 * px);
    float ex = min(f.x, size.x - f.x);
    float ey = min(f.y, size.y - f.y);
    if (ex < ey) return vec2((f.x < size.x - f.x ? 1.0 : -1.0) * rfRamp(ex, hw, b) * depth, 0.0);
    return vec2(0.0, (f.y < size.y - f.y ? 1.0 : -1.0) * rfRamp(ey, hw, b) * depth);
  }

  // Irregular stones (sfRubble's cells), each domed: steeper toward its joint.
  vec2 rfRubble(vec2 uv, float stone) {
    vec2 cell = vec2(stone * 1.3, stone * 0.85);
    vec2 q = uv / cell;
    vec2 i = floor(q);
    vec2 f = fract(q);
    float d1 = 8.0;
    float d2 = 8.0;
    vec2 from = vec2(0.0);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 o = vec2(bakerHash(i + g), bakerHash(i + g + 17.0)) * 0.8 + 0.1;
        vec2 d = f - g - o;
        float l = length(d);
        if (l < d1) { d2 = d1; d1 = l; from = d; }
        else if (l < d2) d2 = l;
      }
    }
    vec2 out2 = from * cell;
    float l = length(out2);
    if (l < 1e-4) return vec2(0.0);
    return -out2 / l * (0.12 + 0.55 * (1.0 - smoothstep(0.0, 0.4, d2 - d1)));
  }

  // Boards side by side (sfPlanks): a V at each seam; laid across, lapped, each board a wedge whose
  // lower edge stands proud of the board below.
  vec2 rfPlanks(vec2 uv, float px, bool across) {
    vec2 g = across ? uv.yx : uv;
    float w = 0.2;
    float f = fract(g.x / w) * w;
    float s;
    if (across) {
      float t = 0.012;
      s = -t / w + t * rfRamp(f, 0.0, max(0.012, 1.5 * px));
    } else {
      float e = min(f, w - f);
      s = (f < w - f ? 1.0 : -1.0) * rfRamp(e, sfJoint(0.006, px), max(0.012, 1.5 * px)) * 0.006;
    }
    return across ? vec2(0.0, s) : vec2(s, 0.0);
  }

  // Overlapping courses up a slope (sfShingles' cells): each course a wedge thinning upward, its butt
  // a step \`t\` proud of the course below, a V between pieces in its lower part.
  vec2 rfLapped(vec2 uv, float px, vec2 size, float t) {
    float row = floor(uv.y / size.y);
    float x = uv.x / size.x + 0.5 * mod(row, 2.0) + 0.25 * bakerHash(vec2(row, 11.0));
    float fx = fract(x) * size.x;
    float fy = fract(uv.y / size.y) * size.y;
    float b = max(0.015, 1.5 * px);
    float up = -t / size.y + t * rfRamp(fy, 0.0, b);
    float e = min(fx, size.x - fx);
    float across = (fx < size.x - fx ? 1.0 : -1.0) * rfRamp(e, sfJoint(0.006, px), b) * t * 0.5 * (1.0 - smoothstep(0.75, 1.0, fy / size.y));
    return vec2(across, up);
  }

  // Pantiles (sfTile's cells): round across, courses lapped.
  vec2 rfTile(vec2 uv, float px) {
    vec2 size = vec2(0.22, 0.3);
    float fx = fract(uv.x / size.x);
    float fy = fract(uv.y / size.y) * size.y;
    float b = max(0.02, 1.5 * px);
    return vec2(0.035 * 3.14159 / size.x * cos(3.14159 * fx), -0.03 / size.y + 0.03 * rfRamp(fy, 0.0, b));
  }

  // Thatch (sfThatch): straw ridged along the slope, in courses 34 cm deep.
  vec2 rfThatch(vec2 uv, float px) {
    float n0 = bakerNoise(vec2(uv.x * 22.0, uv.y * 1.6));
    float n1 = bakerNoise(vec2((uv.x + 0.01) * 22.0, uv.y * 1.6));
    float fy = fract(uv.y / 0.34) * 0.34;
    return vec2((n1 - n0) * 0.9, -0.05 / 0.34 + 0.05 * rfRamp(fy, 0.0, max(0.03, 1.5 * px)));
  }

  // Lime over a wall: shallow lumps from the trowel and the wall behind.
  vec2 rfPlaster(vec2 uv) {
    float n0 = bakerNoise(uv * 2.3);
    return vec2(bakerNoise(uv * 2.3 + vec2(0.046, 0.0)) - n0, bakerNoise(uv * 2.3 + vec2(0.0, 0.046)) - n0) * 1.4;
  }

  // Bark (sfBark's dark plates): each plate's crown rounded between furrows. A birch's pale bark takes
  // the same faint ridges: the relief has no colour to tell the two apart by, and it reads as bark.
  vec2 rfBark(vec2 uv) {
    float w = 0.45;
    float x = uv.x / w + bakerNoise(vec2(uv.x * 1.1, uv.y * 0.5)) * 1.4;
    return vec2(0.05 * 3.14159 / w * cos(3.14159 * fract(x)), 0.0);
  }

  // The face's own axes in the world, as \`surfaceUV\` lays them: \`T\` across the face (uv.x), \`B\`
  // up it (uv.y), each a metre of uv a metre along it.
  void rfAxes(vec3 N, out vec3 T, out vec3 B) {
    if (length(N.xz) < 0.2) { T = vec3(1.0, 0.0, 0.0); B = vec3(0.0, 0.0, 1.0); return; }
    float sfStep = 6.2831853 / 64.0;
    float turn = (floor(atan(N.z, N.x) / sfStep + 0.37) + 0.13) * sfStep;
    T = vec3(-sin(turn), 0.0, cos(turn));
    B = normalize(vec3(0.0, 1.0, 0.0) - N * N.y);
  }

  // The relief's normal for surface \`code\` at \`uv\` on a face of normal \`N\`: \`N\` itself where the code
  // has no relief or its pattern has faded. \`uv\` and \`px\` are the colour's (surfaceUV, surfacePixel).
  vec3 surfaceRelief(float code, vec2 uv, float px, vec3 N) {
    float k = floor(code * 0.5 + 0.01);
    if (k < 1.0) return N;
    float cell = sfCell(k);
    if (px >= cell * 0.5) return N;
    bool across = fract(code * 0.5) > 0.25;
    vec2 g;
    if (k < 1.5) g = rfCourses(uv, px, vec2(0.225, 0.075), 0.011, 0.5, 0.0, 0.008, 0.012);
    else if (k < 2.5) g = rfCourses(uv, px, vec2(0.75, 0.38), 0.018, 0.0, 1.0, 0.014, 0.035);
    else if (k < 3.5) g = rfRubble(uv, 0.3);
    else if (k < 4.5) g = rfPlaster(uv);
    else if (k < 5.5) g = vec2(0.0);
    else if (k < 6.5) g = rfPlanks(uv, px, across);
    else if (k < 7.5) g = rfLapped(uv, px, vec2(0.16, 0.14), 0.02);
    else if (k < 8.5) g = rfLapped(uv, px, vec2(0.24, 0.11), 0.012);
    else if (k < 9.5) g = rfThatch(uv, px);
    else if (k < 10.5) g = rfTile(uv, px);
    else if (k < 11.5) g = rfCourses(uv, px, vec2(0.9, 0.45), 0.006, 0.5, 0.0, 0.006, 0.025);
    else if (k < 12.5) g = rfBark(uv);
    // Stucco and limewash: lime as plaster is, whatever lies under it.
    else if (k < 13.5) g = rfPlaster(uv);
    else if (k < 14.5) g = rfPlaster(uv);
    else if (k < 15.5) g = rfCourses(uv, px, vec2(0.2, 0.12), 0.022, 0.5, 0.3, 0.014, 0.03);
    else g = rfCourses(uv, px, vec2(0.85, 0.6), 0.012, 0.0, 1.0, 0.006, 0.02);
    g *= 1.0 - smoothstep(cell * 0.25, cell * 0.5, px);
    vec3 T;
    vec3 B;
    rfAxes(N, T, B);
    return normalize(N - g.x * T - g.y * B);
  }

  // A lit colour with the relief's light over it: brighter where the relief faces the light \`L\` (or
  // the sky) more squarely than the face, darker where less. \`strength\` 0 is no relief.
  vec3 reliefLit(vec3 col, vec3 N, vec3 R, vec3 L, float strength) {
    float key = clamp(dot(R - N, L), -0.5, 0.5);
    float sky = R.y - N.y;
    return col * max(1.0 + strength * (key + 0.35 * sky), 0.0);
  }
`
