#include "walls.wgsl"
// A plain house's faces: siding, foundation, shingles, and everything that is hung on its walls, each one pane of two
// triangles (visuals/facadeproc.ts from `cover`, visuals/windows.ts from `joinery`).
/// `own`: the wall's own number, 0 to 1, and before the point what it is made of (the view crate's walls.rs): 0 siding, or brick where it is that red; 1 brick, 2 vinyl siding, 3 clapboard,
/// 4 concrete block, 5 panels of concrete, 6 corrugated metal, 7 cut stone, 8 boards and battens, 9 painted brick, 10 painted block
fn siding(f0: Face, m: vec2f, w: vec2f, wall: vec4f, own: f32, lift: f32, up: vec3f) -> Face {
  var f = f0; var c = f.colour; let n = f0.n; let code = u32(own); let id = fract(own); let px = max(w.x, w.y);
  var paint = select(0.0, 1.0, code == 2u || code == 3u || code > 7u); var boards = false;
  switch (code) {
    case 1u: { c = brick(c, m, w); }
    case 4u: { c = cinder(c, m, w, 1.0); }
    case 5u: { c = precast(c, m, w); }
    case 7u: { c = ashlar(c, m, w, vec2f(0.62, 0.3), 0.012) * (1.0 + (noise(m * 9.0) - 0.5) * 0.24 * (1.0 - smoothstep(0.02, 0.1, px))); }
    case 9u: { let row = floor(m.y / 0.075); c *= 1.0 - 0.2 * max(joint(m.y, 0.075, 0.011, w.y), joint(m.x + odd(row) * 0.1075, 0.215, 0.011, w.x)); }
    case 10u: { c = cinder(c, m, w, 0.25); }
    case 6u: {
      // ribs every twenty centimetres, a lap every metre, a screw on every rib, and rust that runs down from both
      let t = normalize(cross(vec3f(0, 1, 0), n) + vec3f(1e-6, 0, 0)); let seen = 1.0 - smoothstep(0.03, 0.1, w.x); let turn = m.x / 0.2 * 2.0 * PI;
      f.n = normalize(n + t * sin(turn) * 0.42 * seen); c *= 1.0 - 0.16 * seen * (0.5 - 0.5 * cos(turn));
      c *= 1.0 - 0.3 * joint(m.x, 1.0, 0.012, w.x);
      let old = amount(RUST); let streak_ = noise(vec2f(m.x * 5.0, m.y * 0.35) + id * 41.0) * 0.6 + noise(m * vec2f(13, 3)) * 0.4;
      let foot = 1.0 - smoothstep(0.0, 0.5 + old, lift);
      let r = clamp(smoothstep(0.86 - 0.5 * old, 1.0 - 0.36 * old, streak_ + 0.25 * foot), 0.0, 1.0);
      c = mix(c, mix(vec3f(0.16, 0.062, 0.026), vec3f(0.27, 0.125, 0.055), noise(m * 17.0)), r * 0.85);
      f.metal = 0.45 * (1.0 - r); f.rough = mix(0.5, 0.95, r);
    }
    case 8u: {
      // a board's width of forty centimetres and a lath over every joint
      let e = abs(fract(m.x / 0.4 + 0.5) - 0.5) * 0.4; let lath = share(e, 0.025, w.x); let seen = 1.0 - smoothstep(0.02, 0.1, w.x);
      c *= (1.0 + (pick(floor(m.x / 0.4 + 0.5) + id * 50.0) - 0.5) * 0.16 * (1.0 - lath)) * (1.0 - 0.4 * share(e - 0.031, 0.007, w.x)) * (1.0 + 0.07 * lath);
      c *= 1.0 + (noise(m * vec2f(60, 2.5)) - 0.5) * 0.24 * (1.0 - smoothstep(0.004, 0.02, w.x)) * seen; boards = true;
    }
    default: {
      if (code == 0u && c.r > c.b * 1.9) { c = brick(c, m, w); }
      else {
        // lap siding; the shade under each board is averaged over the dot, or it breaks into dashes
        let each = select(0.125, 0.1, code == 3u); let edge = select(0.1, 0.14, code == 3u);
        let seen = 1.0 - smoothstep(0.02, 0.09, w.y); let fy = max(w.y, 0.006);
        let a = vec2f(m.y - 0.5 * fy, m.y + 0.5 * fy) / each; let e = floor(a) + clamp((fract(a) - (1.0 - edge)) / edge, vec2f(0), vec2f(1));
        c *= 1.0 - 0.45 * clamp((e.y - e.x) * edge * each / fy, 0.0, 1.0);
        c *= 1.0 + (pick(floor(m.y / each) + floor(m.x / 3.6) * 17.0) - 0.5) * select(0.07, 0.12, code == 3u) * seen;
        // (vinyl hangs loose and waves a little, wood is brushed)
        if (code == 2u) { f.rough = 0.62; f.n = normalize(n + up * (noise(m * vec2f(0.9, 7.0)) - 0.5) * 0.05); }
        if (code == 3u) { c *= 1.0 + (noise(m * vec2f(3, 160)) - 0.5) * 0.14 * (1.0 - smoothstep(0.002, 0.008, w.y)); }
        f.n = normalize(f.n - up * 0.1 * seen); boards = true;
      }
      if (code == 0u) { paint = select(1.0, 0.0, c.r > c.b * 1.7); }
    }
  }
  // painted boards up the corners of a wall; a gable has no height of its own
  if (boards && wall.z > 0.5 && wall.y > 1.4) {
    let edge = min(wall.x, wall.y - wall.x); let board = share(edge, 0.12, w.x);
    c = mix(c, vec3f(0.74, 0.74, 0.71), board) * (1.0 - 0.35 * share(edge - 0.13, 0.012, w.x));
    f.n = normalize(mix(f.n, n, board));
  }
  c *= 1.0 - 0.14 * noise(m * vec2f(0.5, 0.3) + id * 30.0);
  f.colour = weathered(c, m, wall.z, lift, id, w, n, paint);
  return f;
}
/// from the ground to the first floor: brick, painted block, or poured and stained
fn footing(c0: vec3f, m: vec2f, w: vec2f, high: f32, lift: f32, id: f32) -> vec3f {
  var c = c0;
  if (c.r > c.b * 1.6) { c = brick(c, m, w); }
  else if (id > 0.5) { c *= 1.0 - 0.3 * max(joint(m.y, 0.2, 0.012, w.y), joint(m.x + odd(floor(m.y / 0.2)) * 0.2, 0.4, 0.012, w.x)); }
  else { c *= 1.0 - 0.12 * joint(m.y, 0.6, 0.01, w.y); }
  c *= 1.0 - 0.22 * noise(m * vec2f(1.3, 0.5) + id * 30.0) - 0.08 * noise(m * 6.0);
  let damp = amount(WALLS); let stain = noise(m * vec2f(1.7, 0.5) + id * 9.0) * 0.5 + noise(m * vec2f(5, 1.3)) * 0.3 + noise(m * 11.0) * 0.2;
  c *= mix(vec3f(1), vec3f(0.7, 0.68, 0.6), damp);
  c = mix(c, c * vec3f(0.5, 0.5, 0.41), damp * smoothstep(0.28, 0.8, stain) * 0.8);
  c = mix(c, vec3f(0.108, 0.084, 0.058), damp * 0.75 * (1.0 - smoothstep(0.03, 0.16 + 0.5 * stain * damp, lift)));
  // the wall above stands a finger proud
  return c * (1.0 - 0.45 * share(high - m.y, 0.05, w.y));
}
/// sheets with lapped seams, and stains where the water stands
fn flat_roof(c0: vec3f, m: vec2f, px: f32) -> vec3f {
  let stain = noise(m * 0.09) * 0.6 + noise(m * 0.37 + 4.0) * 0.4;
  var c = c0 * (0.72 + 0.5 * stain) * (1.0 - 0.28 * joint(m.x, 3.0, 0.08, px));
  c *= mix(0.92 + 0.16 * pick2(floor(m * 22.0)), 1.0, smoothstep(0.01, 0.05, px));
  let old = amount(ROOFS); let pond = smoothstep(0.6 - 0.22 * old, 0.72 - 0.18 * old, stain);
  c = mix(c, vec3f(0.062, 0.056, 0.046), pond * old * 0.7);
  c = mix(c, vec3f(0.2, 0.185, 0.155), pond * (1.0 - pond) * 4.0 * old * 0.4);
  return mix(c, vec3f(0.05, 0.068, 0.024), old * smoothstep(0.78 - 0.16 * old, 0.84 - 0.12 * old, stain) * smoothstep(0.4, 0.6, noise(m * 2.7)) * 0.8);
}
/// Sheets of metal that run up a roof: with a seam that stands every forty centimetres, or corrugated.
fn tin(c0: vec3f, m: vec2f, w: vec2f, id: f32, waves: bool) -> vec3f {
  let seen = 1.0 - smoothstep(0.03, 0.1, w.x); var c = c0 * (0.94 + 0.12 * noise(m * vec2f(0.5, 0.2) + id * 9.0));
  if (waves) { c *= (1.0 + 0.2 * seen * cos(m.x / 0.2 * 2.0 * PI)) * (1.0 - 0.25 * joint(m.x, 1.0, 0.015, w.x)); }
  else { let e = (fract(m.x / 0.42) - 0.5) * 0.42; c *= (1.0 + 0.35 * share(e, 0.012, w.x)) * (1.0 - 0.45 * share(e - 0.03, 0.018, w.x)); }
  let old = amount(RUST); let run = noise(vec2f(m.x * 4.0, m.y * 0.3) + id * 17.0) * 0.6 + noise(m * vec2f(9, 2.5)) * 0.4;
  return mix(c, mix(vec3f(0.15, 0.06, 0.026), vec3f(0.25, 0.115, 0.05), noise(m * 11.0)), smoothstep(0.84 - 0.5 * old, 1.0 - 0.36 * old, run) * 0.85);
}
/// Courses of 14 cm up the slope and tabs of 30 cm. `own`: the roof's own number, 0 to 1, and before the point what it is: 0 shingles in two layers, 1 in three tabs, 2 slate, 3 metal with standing seams, 4 corrugated
fn shingles(c0: vec3f, m: vec2f, w: vec2f, own: f32, n: vec3f) -> vec3f {
  let code = u32(own); let id = fract(own);
  // from below it is the eaves: painted boards, with the shade of the joints between them
  if (n.y < 0.0) { return vec3f(0.6, 0.595, 0.565) * (1.0 - 0.35 * joint(m.x, 0.3, 0.006, w.x)) * (1.0 - 0.3 * amount(WALLS) * noise(m * vec2f(1.1, 2.3) + id * 7.0)); }
  if (code > 2u) { return tin(c0, m, w, id, code == 4u); }
  let seen = 1.0 - smoothstep(0.03, 0.12, max(w.x, w.y)); let row = floor(m.y / 0.14); let u = m.x / select(0.3, 0.25, code == 2u) + select(pick(row) * 5.0, odd(row) * 0.5, code > 0u); let tab = vec2f(floor(u), row);
  var c = c0 * (1.0 + (pick2(tab) - 0.5) * select(0.55, 0.22, code == 1u) * seen) * (1.0 - 0.4 * seen * (1.0 - smoothstep(0.0, 0.2, fract(m.y / 0.14)))) * (0.86 + 0.28 * noise(m * vec2f(0.6, 0.25)));
  // the slots between tabs, and slates that are no two of one colour
  if (code > 0u) { let wide = select(0.3, 0.25, code == 2u); c *= 1.0 - 0.5 * share((0.5 - abs(fract(u) - 0.5)) * wide, 0.005, w.x) * (1.0 - smoothstep(0.02, 0.08, w.x)); }
  if (code == 2u) { c *= mix(vec3f(1), mix(vec3f(0.86, 0.92, 1.12), vec3f(1.16, 0.98, 0.94), pick2(tab + 9.0)), seen); }
  // the black streaks of every pale roof in a damp country, on the slope that dries last, and moss after them
  let old = amount(ROOFS); let north = 1.0 - smoothstep(-0.5, 0.35, n.z);
  let run = noise(vec2f(m.x * 0.9, m.y * 0.1) + id * 21.0) * 0.6 + noise(vec2f(m.x * 3.1, m.y * 0.24)) * 0.4;
  c *= 1.0 - 0.62 * old * (0.35 + 0.65 * north) * smoothstep(0.6 - 0.24 * old, 0.92 - 0.22 * old, run);
  let tuft = noise(m * vec2f(1.3, 1.6) + 31.0) * 0.55 + noise(m * 7.0) * 0.45;
  c = mix(c, mix(vec3f(0.042, 0.05, 0.02), vec3f(0.074, 0.082, 0.034), noise(m * 23.0)), north * old * smoothstep(0.86 - 0.34 * old, 0.94 - 0.3 * old, tuft) * 0.85);
  return mix(c, vec3f(0.026), step(pick2(tab + 3.0), 0.05 * old * old) * 0.75 * seen);
}

/// the letters of signs, and the map's logos
@group(1) @binding(0) var letter_sheet: texture_2d<f32>;
@group(1) @binding(1) var logo_sheet: texture_2d<f32>;
/// Ink on a board or on siding. An edge is as sharp as the picture lets it be; where strokes thin out far off, more of them counts as ink, so that a word stays one.
fn lettered(f0: Face, kind: vec4f, uv: vec2f, gx: vec2f, gy: vec2f, m: vec2f, w: vec2f, wall: vec4f, up: vec3f) -> Face {
  var f = f0;
  if (kind.w >= 0.0) { f = siding(f0, m, w, wall, kind.w, m.y, up); }
  f.rough = 0.55;
  var ink: vec3f; var a: f32;
  if (kind.x > 28.5) { let c = textureSampleGrad(logo_sheet, held, uv, gx, gy); ink = c.rgb * 0.62; a = c.a; }
  else {
    let c = textureSampleGrad(letter_sheet, held, uv, gx, gy).r; let size = vec2f(textureDimensions(letter_sheet));
    let dots = max(length(gx * size), length(gy * size));
    a = clamp((c - 0.5 + clamp(dots * 0.05, 0.0, 0.2)) * clamp(1.0 / max(dots, 1e-3), 1.0, 5.0) + 0.5, 0.0, 1.0);
    let n = u32(kind.y); ink = vec3f(f32(n >> 16u), f32((n >> 8u) & 255u), f32(n & 255u)) / 255.0; ink *= ink;
  }
  // (less than the page gives them: brighter, a red or a blue name is a blur in its own bloom)
  f.colour = mix(f.colour, ink, a); f.glow = ink * a * kind.z * frame.lamp.w * 0.55;
  return f;
}

fn held_in(p: vec2f, h: vec2f, w: vec2f) -> f32 { return share(p.x, h.x, w.x) * share(p.y, h.y, w.y); }
var<private> lean: vec2f = vec2f(0);
/// a raised or sunk panel: the flat stays, the moulding round it leans
fn panel(c: vec3f, p: vec2f, h: vec2f, w: vec2f) -> vec3f {
  let seen = 1.0 - smoothstep(0.012, 0.05, max(w.x, w.y)); let rim = held_in(p, h, w) - held_in(p, h - 0.022, w); let e = abs(p) - h;
  lean += select(vec2f(0, -sign(p.y)), vec2f(-sign(p.x), 0), e.x > e.y) * rim * 0.45 * seen;
  return c * (1.0 - 0.22 * rim * seen);
}
/// `code`: 12 plain, 21 a pane, 22 a window in its frame, 23 a door, 24 a garage's, 25 a shutter, 26 a lamp, 27 one that is out
fn joinery(f0: Face, code: u32, wall: vec4f, w: vec2f, id: f32, at: vec3f, px: f32, d: vec3f, far: f32, t: vec3f, b: vec3f) -> Face {
  var f = f0; let base = f0.colour; let size = wall.zw; let m = wall.xy * size; let q = m - size * 0.5;
  let white = vec3f(0.78, 0.78, 0.75); var c = base; var glass = select(0.0, 1.0, code == 21u); var lamp = 0.0;
  if (code == 22u) {
    // two sashes over each other, or one light where it is wide; six over six on some houses
    let h = size * 0.5 - 0.085; let open = held_in(q, h, w); let wide = size.x > 1.45;
    var bars = max(select(share(q.y, 0.03, w.y), share(q.x, 0.03, w.x), wide), open - held_in(q, h - 0.04, w));
    let cell = vec2f(2.0 * h.x / select(3.0, 6.0, wide), h.y * 0.5); let g = abs(fract((q + h) / cell + 0.5) - 0.5) * cell;
    if (pick(floor(id / 8.0) + 4.0) > 0.45) { bars = max(bars, 0.95 * mix(max(share(g.x, 0.011, w.x), share(g.y, 0.011, w.y)), 0.12, smoothstep(0.03, 0.1, max(w.x, w.y)))); }
    glass = open * (1.0 - bars);
    c = white * (1.0 - 0.45 * share(q.y + size.y * 0.5 - 0.085, 0.012, w.y)) * mix(1.0, 0.82 * mix(1.0, 0.62, smoothstep(h.y - 0.16, h.y - 0.02, q.y)), open);
  } else if (code == 23u) {
    let h = size * 0.5 - vec2f(0.1, 0.05); let p = q + vec2f(0, 0.05); let leaf = held_in(p, h, w); let a = vec2f(abs(p.x) - h.x * 0.47, p.y + h.y); let pw = h.x * 0.34;
    c = panel(panel(base, a - vec2f(0, 0.42), vec2f(pw, 0.26), w), a - vec2f(0, 1.1), vec2f(pw, 0.34), w);
    glass = held_in(a - vec2f(0, 1.72), vec2f(pw, 0.15), w) * leaf;
    c = mix(c, vec3f(0.55, 0.42, 0.18), held_in(vec2f(p.x - h.x * 0.84, a.y - 0.92), vec2f(0.028), w)) * mix(1.0, 0.6, smoothstep(h.y - 0.12, h.y, p.y));
    c = mix(mix(white, c, leaf), vec3f(0.05), held_in(vec2f(p.x, a.y), vec2f(h.x, 0.02), w));
  } else if (code == 24u) {
    let h = size * 0.5 - vec2f(0.11, 0.055); let p = q + vec2f(0, 0.055); let leaf = held_in(p, h, w);
    let cell = vec2f(2.0 * h.x / max(4.0, floor(h.x * 2.0 / 0.62)), h.y * 0.5); let at_ = (p + h) / cell; let g = (fract(at_) - 0.5) * cell;
    if (at_.y > 3.0 && pick(id + 9.0) > 0.35) { glass = held_in(g, cell * 0.5 - vec2f(0.07, 0.11), w) * leaf; } else { c = panel(c, g, cell * 0.5 - vec2f(0.06, 0.08), w); }
    c = mix(white, c * (1.0 - 0.5 * share(abs(g.y) - cell.y * 0.5, 0.008, w.y)) * mix(1.0, 0.6, smoothstep(h.y - 0.2, h.y, p.y)), leaf);
  } else if (code == 25u) {
    // louvres between two stiles and three rails
    c *= mix(1.0, mix(0.72, 0.5 + 0.55 * fract(m.y / 0.045), 1.0 - smoothstep(0.01, 0.04, w.y)), held_in(q, size * 0.5 - 0.05, w) * (1.0 - share(q.y, 0.035, w.y)));
  } else if (code > 25u) {
    let pane = held_in(q + vec2f(0, 0.015), size * 0.5 - vec2f(0.02, 0.045), w) * (1.0 - share(q.x, 0.006, w.x));
    c = mix(vec3f(0.02), vec3f(0.42, 0.38, 0.3), pane); lamp = select(0.0, pane, code == 26u);
  }
  f.rough = 0.6; f.n = normalize(f0.n + t * lean.x + b * lean.y);
  if (code < 26u) {
    // its paint is as old as the wall's: a door's goes in chips, a porch's in sheets
    let worn = amount(PAINT); let damp = amount(WALLS); let hung = code > 21u; let j = select(vec2f(at.x + at.z, at.y), m, hung);
    var a = noise(j * select(vec2f(2.6, 3.4), vec2f(9, 13), hung) + id); let e = mix(0.5, noise(j * vec2f(21, 38) + id), 1.0 - smoothstep(0.01, 0.06, px));
    if (!hung) { a = a * 0.4 + 0.6 * noise(j * vec2f(8.3, 1.3) + id + 5.0); }
    // (on a pane's frame or a garage's door dirt is a film with streaks, and no patches: those are for a wall)
    let film = select(0.38 * smoothstep(0.35, 0.75, a), 0.12 * noise(j * vec2f(28, 2.2) + id), hung);
    c = mix(c, vec3f(dot(c, vec3f(0.3, 0.6, 0.1))) * 0.98, 0.35 * worn) * mix(vec3f(1), select(vec3f(0.8, 0.775, 0.7), vec3f(0.9, 0.885, 0.84), hung), damp) * (1.0 - damp * film);
    c = mix(c, vec3f(0.27, 0.245, 0.205) * (0.7 + 0.6 * e), smoothstep(0.88 - 0.28 * worn, 0.96 - 0.26 * worn, a * 0.42 + e * 0.58) * worn * 0.8);
  }
  if (glass > 0.0) {
    // past 150 m a room is a dot: the pane goes flat, and is lit as a whole
    let night = frame.lamp.w; let r = room(wall.xy, id, size, d, w.x / size.x); let on = step(1.0 - LIT, pick(id * 0.7 + 63.2));
    let seen = mix(r.rgb, mix(vec3f(0.012, 0.018, 0.026), vec3f(0.372, 0.33, 0.24), on * night), smoothstep(90.0, 170.0, far));
    var pane = seen * mix(0.55, 0.18, night * (1.0 - r.a));
    let e = min(m, size - m); let grime = amount(GLASS) * clamp(0.18 + 0.5 * (1.0 - min(1.0, min(e.x, e.y) * 3.4)) + 0.5 * (noise(vec2f(m.x * 7.0, m.y) + id) - 0.3), 0.0, 1.0);
    pane = mix(pane, vec3f(0.15, 0.143, 0.125) * (1.0 - 0.8 * night), grime * 0.7);
    c = mix(c, pane, glass); f.rough = mix(0.6, 0.12 + 0.3 * grime, glass); f.glass = glass;
    f.glow = r.rgb * glass * r.a * night * 2.2;
  }
  f.glow += vec3f(5, 3.5, 1.9) * lamp * frame.lamp.w; f.colour = c;
  return f;
}
