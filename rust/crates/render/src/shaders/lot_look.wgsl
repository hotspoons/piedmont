#include "stuff.wgsl"
// What years of cars leave on a car park (the lots of visuals/pavement.ts): `asphalt` of road_look.wgsl asks it last, for `c` of a lot.
/// `Lay::road` of a lot is metres east and south, so that what lies here stays where it is whoever looks
fn lot_worn(c0: vec3f, v: Lay, d: Dot) -> vec3f {
  var c = c0; let at = v.road.xy; let px = d.px; let st = d.st;
  if (px >= 0.6) { return c; }
  let spill = amount(STAINS); let grit = amount(GRIT); let sprout = amount(JOINTS);
  let seen = 1.0 - smoothstep(0.008, 0.03, px);
  if (seen > 0.0) {
    // chips of stone, bits of leaf and twig
    let g = at * 5.5; let id = floor(g); let h = hash2(id); let k = hash2(id + 19.0); let turn = k.x * 6.28;
    let q = mat2x2f(cos(turn), sin(turn), -sin(turn), cos(turn)) * (fract(g) - 0.5 - (h - 0.5) * 0.6); let leaf = step(0.4, h.y);
    let on = within(mix(max(abs(q.x) + 0.5 * abs(q.y), 1.1 * abs(q.y)), length(q * vec2f(1, 2.4)), leaf) - mix(0.03, mix(0.09, 0.15, leaf), k.y * k.y), px * 5.5) * step(h.x, 0.02 + 0.22 * grit * grit) * seen;
    c = mix(c, mix(vec3f(0.17, 0.163, 0.15) * (0.55 + 0.9 * k.x), mix(vec3f(0.16, 0.085, 0.04), vec3f(0.24, 0.17, 0.09), k.x), leaf), on);
  }
  // Each bay has its drip where engines stood, a few of them black, no two alike: a ragged heart, the drops that fell beside it, and what soaked out round them.
  let bay = vec2f(2.75, 2.6); let bi = floor(at / bay); let bh = hash2(bi + 3.0); let bd = (fract(at / bay) - 0.5 - 0.35 * (bh - 0.5)) * bay;
  let n1 = noise(at * 6.0); let n2 = mix(0.5, noise(at * 21.0), 1.0 - smoothstep(0.02, 0.06, px));
  let r = length(bd * mix(vec2f(1, 0.6), vec2f(0.65, 1), bh.y)) + (n1 - 0.5) * 0.42 + (n2 - 0.5) * 0.16;
  let heart = 1.0 - smoothstep(0.03 + 0.13 * bh.y, 0.09 + 0.17 * bh.y, r); let soak = 1.0 - smoothstep(0.1, 0.34 + 0.4 * bh.y, r);
  let dg = at / 0.13; let di = floor(dg);
  let drops = step(hash(di + 5.0), 0.3 * (1.0 - smoothstep(0.2, 0.75, length(bd)))) * within(length(fract(dg) - 0.5) - 0.12 - 0.2 * hash(di), px / 0.13);
  let drip = step(bh.x, 0.2 + 0.55 * spill) * max(max(heart * 0.9, drops * 0.7), soak * 0.3) * (0.35 + 0.65 * spill);
  c = mix(c, vec3f(0.021, 0.02, 0.019), drip); rough = mix(rough, 0.55, drip * 0.7);
  // and years of feet, tyres and spilt drinks between them
  let film = noise(at * 0.4 + 9.0) * 0.55 + noise(at * 1.7) * 0.3 + n1 * 0.15;
  c *= 1.0 - 0.36 * spill * smoothstep(0.42, 0.72, film);
  c = mix(c, vec3f(0.135, 0.126, 0.108) * (0.8 + 0.4 * st.r), 0.45 * grit * smoothstep(0.56, 0.86, 1.0 - film));
  // somebody has turned too fast
  let ti = floor(at / 27.0); let th = hash2(ti + 71.0);
  if (th.x < 0.1 + 0.45 * spill) {
    let q = (fract(at / 27.0) - 0.5) * 27.0; let far = length(q - (th - 0.5) * 9.0) - 4.5 - 3.0 * th.y;
    let arc = smoothstep(-0.2, 0.7, sin(atan2(q.y, q.x) + th.y * 6.28));
    c = mix(c, vec3f(0.017), max(line(far, 0.1, px), line(far - 1.5, 0.1, px)) * arc * (0.55 + 0.45 * d.m2.g) * 0.5 * spill);
  }
  // green where there is a crack to root in: tufts along it, frayed, with bare lengths between
  let tuft = smoothstep(0.42, 0.62, noise(at * 9.0) * 0.6 + n2 * 0.4);
  let root = tuft * line((d.m2.b - 0.012) * 0.55, (0.006 + 0.026 * sprout) * (0.3 + 1.1 * n2), px * 0.8) * smoothstep(0.8 - 0.42 * sprout, 0.96 - 0.34 * sprout, d.m1.g + 0.25 * d.m2.a);
  c = mix(c, mix(vec3f(0.036, 0.062, 0.015), vec3f(0.085, 0.1, 0.034), d.m2.a) * (0.6 + 0.8 * st.r), root * 0.85); rough = mix(rough, 1.0, root);
  return c;
}
