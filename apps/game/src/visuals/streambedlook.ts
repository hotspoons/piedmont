// What the ground is in and beside a stream (world/streambed.ts BEDS): mud, sand, gravel, or broken rock. Painted, not
// photographed: from the air it is all water and treetops.

/** goes with FLOOR_PARS (flora/undergrowth.ts), whose noise it uses. `bed`: how much of it, and which */
export const STREAM_BED = /* glsl */ `
varying vec2 vBed;
// stones of one size: how far into its own stone a place is (0 in the crack), and that stone's number
float bedDome;
vec2 bedStones(vec2 p) {
  vec2 i = floor(p), f = p - i;
  float a = 9.0, b = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)), c = i + g;
    // no sin() of a big number: kilometres from the middle of a map a graphics card gives every stone the same place
    vec2 w = mod(c, 1021.0), o = vec2(swardHash(w), swardHash(w + 57.3));
    float d = length(g + 0.03 + 0.94 * o - f);
    if (d < a) { b = a; a = d; id = o.x; } else if (d < b) b = d;
  }
  bedDome = 1.0 - 0.75 * a * a;
  return vec2(smoothstep(0.02, 0.3, b - a), id);
}
vec3 streamBed(vec3 wp, vec3 n, vec2 bed) {
  // a steep face is looked at from the side: its stones lie along it
  vec2 p = n.y > 0.6 ? wp.xz : vec2(wp.x + wp.z, wp.y * 1.6);
  float px = length(fwidth(p)), coarse = swardNoise(wp.xz * 0.37 + 11.0), fine = swardNoise(p * 9.0);
  vec3 mud = mix(vec3(0.075, 0.056, 0.038), vec3(0.13, 0.1, 0.07), coarse * 0.7 + 0.3 * fine);
  vec3 sand = mix(vec3(0.2, 0.16, 0.11), vec3(0.32, 0.27, 0.19), coarse * 0.6 + 0.4 * fine);
  // cobbles of a hand and of a head, gone to their mean where they are smaller than a pixel
  vec2 w = p + 0.05 * vec2(swardNoise(p * 7.0), swardNoise(p * 7.0 + 31.0));
  vec2 s = bedStones(w * 13.0); float sd = bedDome;
  vec2 t = bedStones(w * 5.0 + 3.7); float td = bedDome;
  // a cobble here and there among the pebbles, not a floor of them
  float big = step(0.62, t.y) * step(0.42, coarse);
  float near = 1.0 - smoothstep(0.015, 0.07, px);
  vec3 stone = mix(vec3(0.13, 0.125, 0.115), vec3(0.3, 0.27, 0.225), mix(0.45, 0.25 + 0.5 * mix(s.y, fract(t.y * 7.3), big), near));
  vec3 gravel = stone * mix(0.72, mix(0.35 + 0.65 * s.x * sd, (0.3 + 0.7 * t.x) * td, big), near);
  // slabs: big, grey, cracked, with moss where it is flat
  // (their joints wander, and most are filled: straight ones read as paving)
  vec2 q = p + 0.9 * vec2(swardNoise(p * 0.8 + 5.0), swardNoise(p * 0.8 + 23.0)) + 0.16 * vec2(swardNoise(p * 4.0), swardNoise(p * 4.0 + 9.0));
  vec2 r = bedStones(vec2(q.x * 0.42 + q.y * 0.16, q.y * 1.25 - q.x * 0.2));
  float joint = (1.0 - r.x) * smoothstep(0.35, 0.65, swardNoise(p * 0.6 + 70.0));
  vec3 rock = mix(vec3(0.105, 0.105, 0.1), vec3(0.23, 0.22, 0.2), 0.35 * r.y + 0.35 * coarse + 0.3 * fine) * (1.0 - 0.45 * joint);
  rock = mix(rock, vec3(0.06, 0.085, 0.03), 0.55 * smoothstep(0.55, 0.8, coarse) * smoothstep(0.7, 0.95, n.y));
  rock = mix(rock, gravel, smoothstep(0.35, 0.6, swardNoise(wp.xz * 0.9 + 40.0)) * 0.7);
  vec3 c = bed.y < 1.0 ? mix(mud, sand, bed.y) : bed.y < 2.0 ? mix(sand, gravel, bed.y - 1.0) : mix(gravel, rock, min(1.0, bed.y - 2.0));
  // wet to a little over the water
  return c * mix(1.0, 0.55, smoothstep(0.55, 1.0, bed.x));
}
`
