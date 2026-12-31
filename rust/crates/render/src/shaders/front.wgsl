#include "walls.wgsl"
// The front of a larger building, all of it described: bays and storeys, how deep the glass sits, and what is behind it
// (visuals/facadeproc.ts). Styles: 0 brick, 1 limestone, 2 bands, 3 curtain wall, 4 a deep grid, 5 shops, 6 sheds, 7 car decks.
/// an open floor behind the glass: lights in the ceiling, desks, a wall 9 m in; `a`: light given off
fn office(p: vec2f, d: vec3f, storey: f32, id: f32, lit_: f32, px: f32) -> vec4f {
  let high = storey - 0.75; let tz = 9.0 / d.z; let ty = (select(0.0, high, d.y > 0.0) - p.y) / select(d.y, 1e-4, abs(d.y) < 1e-4);
  let t = min(tz, max(ty, 0.0)); let h = vec3f(p, 0) + d * t; let back = tz <= ty; let up = d.y >= 0.0; let night = frame.lamp.w;
  var c: vec3f;
  if (back) {
    c = mix(vec3f(0.55, 0.52, 0.47), vec3f(0.42, 0.46, 0.5), pick(id + 3.0));
    if (h.y < 2.2 && pick2(vec2f(floor(h.x / 1.6), id)) > 0.62) { c *= 0.55; }
    if (h.y < 1.05 + 0.25 * pick2(vec2f(floor(h.x / 0.9), id + 5.0))) { c = mix(c, vec3f(0.13, 0.13, 0.14), 0.55); }
  } else if (up) {
    let w = max(px * (1.0 + 0.3 * t) / max(abs(d.y), 0.08), 0.02); let g = abs(fract(h.xz / 2.4) - 0.5) * 2.4;
    c = vec3f(0.62) + vec3f(1, 0.97, 0.9) * mix(clamp((0.6 - g.x) / w + 0.5, 0.0, 1.0) * clamp((0.16 - g.y) / w + 0.5, 0.0, 1.0), 0.07, smoothstep(0.5, 1.6, w)) * mix(0.25, 3.0, lit_);
  } else { c = vec3f(0.2, 0.19, 0.18); }
  let who = pick(id * 1.9 + 11.0 + floor(p.x / 7.0) * 0.61);
  let lamp = select(select(vec3f(0.82, 0.92, 1), vec3f(1, 0.9, 0.74), who > 0.35), vec3f(1, 0.72, 0.42), who > 0.72);
  c *= mix(vec3f(1), lamp * mix(0.35, 1.15, fract(who * 7.0)), lit_ * night);
  return vec4f(c / (1.0 + h.z * mix(0.55, 0.22, lit_)), lit_ * select(0.55, 1.0, back));
}
fn front(base: vec3f, size: vec4f, how: vec4f, hill_: vec2f, high: f32, m: vec2f, fw: vec2f, d: vec3f, far: f32, n: vec3f, t: vec3f, b: vec3f) -> Face {
  let kind = i32(how.x + 0.5); let seed = how.y; let wide = size.y; let tall = size.z; let s = clamp(size.x, 0.0, wide); let v = m.y; let px = max(fw.x, fw.y); let night = frame.lamp.w;
  var f = Face(base, n, 0.92, 0.0, 0.0, vec3f(0));
  if (wide <= 0.3) { return f; }
  // which bay, and which floor
  let low = v < how.z; let storey = select(1.0 + floor((v - how.z) / how.w), 0.0, low); let cell = select(how.w, how.z, low);
  let y = select(v - how.z - (storey - 1.0) * how.w, v, low); let over = step(how.z + floor((tall - how.z) / how.w + 0.02) * how.w, v);
  let shop = low && (kind == 5 || (kind != 1 && kind != 6 && kind != 7));
  var each = array(2.7 + seed, 3.4, 1.6, 1.5, 3.2 + 1.6 * fract(seed * 9.0), 4.2, 7.5, 8.5);
  var bay_wide = each[kind]; if (shop && kind != 5) { bay_wide = max(bay_wide * select(1.0, 3.0, kind == 2 || kind == 3), 3.0); }
  let corner = select(min(select(0.9, 0.7, kind == 2), wide * 0.18), 0.12, kind == 3);
  let inner = max(wide - 2.0 * corner, 0.4); bay_wide = inner / max(1.0, floor(inner / bay_wide + 0.5));
  let bu = (s - corner) / bay_wide; let bay = floor(bu); let x = (fract(bu) - 0.5) * bay_wide; let on_wall = step(corner, s) * step(s, wide - corner);
  // the opening in it: half as wide, its foot and head, and how far back the glass is
  var o = vec4f(bay_wide * 0.5 - 0.28, 1.05, cell - 0.55, 5);
  if (shop) { o = vec4f(bay_wide * 0.5 - select(0.22, 0.28, kind == 5), 0.45, min(cell - 1.05, 3.4), 0.32); }
  else if (kind == 0) { o = vec4f(min(bay_wide * 0.27, 0.95), 0.85, cell - 0.5, 0.17); }
  else if (kind == 1) { o = vec4f(min(bay_wide * 0.23, 0.8), 0.75, cell - 0.7, 0.36); }
  else if (kind == 2) { o = vec4f(bay_wide * 0.5, 1.0, cell - 0.45, 0.14); }
  else if (kind == 3) { o = vec4f(bay_wide * 0.5, 0.0, cell, 0.05); }
  else if (kind == 4) { o = vec4f(bay_wide * 0.5 - 0.32, 0.55, cell - 0.5, 0.55); }
  else if (kind == 5) { o = vec4f(min(bay_wide * 0.22, 0.85), 0.95, cell - 0.8, 0.15); }
  else if (kind == 6) { o = vec4f(1.8, 0.0, 3.9, 0.12); }
  let ow = o.x; var y0 = o.y; let y1 = o.z; let band = kind == 2 && !shop; let skin = kind == 3 && !shop; let through = band || skin; let door = kind == 6;
  var has = on_wall * (1.0 - over) * step(y0 + 0.4, y1);
  let id = pick2(vec2f(bay + seed * 91.0, storey + wide));
  if (door) { has *= step(12.0, wide) * step(0.72, pick(bay * 3.1 + seed * 50.0 + wide)) * f32(low); }
  if (kind == 5 && low) { has *= step(4.0, wide); }
  if (low && !shop && kind != 6 && kind != 7) { y0 += 0.35; }
  if (shop && pick(bay * 7.3 + seed * 31.0 + wide) > 0.72) { y0 = 0.04; }
  // nothing opens into the ground: a sill keeps a hand above the hill, and an opening with no room left is wall
  let hill = hill_.x + hill_.y * ((bay + 0.5) * bay_wide + corner - s) + abs(hill_.y) * bay_wide * 0.5 - (high - y);
  if (hill > y0 - 0.02) { y0 = hill + 0.3; has *= select(step(y0 + 0.75, y1), 0.0, door); }
  // what share of the dot is opening, and its mean once a whole bay is a dot or two
  var oy = clamp((y - y0) / fw.y + 0.5, 0.0, 1.0) * clamp((y1 - y) / fw.y + 0.5, 0.0, 1.0); var ox = select(share(x, ow, fw.x), 1.0, through);
  ox = mix(ox, min(2.0 * ow / bay_wide, 1.0), smoothstep(0.35, 0.9, fw.x / bay_wide)); oy = mix(oy, (y1 - y0) / cell, smoothstep(0.35, 0.9, fw.y / cell));
  let open = ox * oy * has;

  var wall = base; var relief = 0.0;
  let dirt = noise(m * vec2f(0.35, 0.16) + seed * 40.0) * 0.6 + noise(m * vec2f(1.9, 0.5) + 9.0) * 0.4;
  if (kind == 0 || (kind == 5 && base.r > base.b * 1.7)) { wall = brick(base, m, fw); }
  else if (kind == 1) { wall = ashlar(base, m, fw, select(vec2f(1.1, 0.42), vec2f(1.3, 0.62), low), select(0.008, 0.035, low)); }
  else if (kind == 6) { wall = base * (1.0 + sin(m.x * 20.94) * (1.0 - smoothstep(0.06, 0.18, fw.x)) * 0.09); relief = cos(m.x * 20.94) * 0.35 * (1.0 - smoothstep(0.04, 0.14, fw.x)); }
  else { wall = base * (0.94 + 0.12 * noise(m * 5.0) * (1.0 - smoothstep(0.1, 0.4, px))); }
  if (kind == 2 || kind == 4) { wall *= 1.0 - 0.5 * max(joint(s - corner, bay_wide * select(1.0, 2.0, kind == 2), 0.02, fw.x), joint(y - select(0.0, y0, kind == 2), cell, 0.025, fw.y)); }
  if ((kind == 0 || kind == 1 || kind == 5) && !shop) {
    // sills, lintels, and a course at each floor
    let near = share(x, ow + 0.13, fw.x) * has; let sill = near * share(y - (y0 - 0.07), 0.07, fw.y); let head = near * share(y - (y1 + 0.11), 0.11, fw.y);
    let cut = select(base * 1.12, mix(base * 1.25, vec3f(0.38, 0.35, 0.28), step(0.35, fract(seed * 13.0))), kind == 0);
    wall = mix(wall, cut, max(sill, head * step(0.3, fract(seed * 5.0) + f32(kind == 1)))) * (1.0 - 0.4 * near * share(y - (y0 - 0.21), 0.06, fw.y));
    wall = mix(wall, cut, 0.8 * share(y, 0.09, fw.y) * f32(!low) * select(step(0.6, fract(seed * 17.0)), 1.0, kind == 1));
  }
  if (kind != 3 && kind != 6) { wall = mix(wall, base * 1.14, 0.5 * over); }
  if (shop) {
    let sign_ = clamp((y - y1 - 0.12) / fw.y + 0.5, 0.0, 1.0) * clamp((y1 + 0.82 - y) / fw.y + 0.5, 0.0, 1.0);
    let paint = mix(vec3f(0.07, 0.08, 0.09), mix(vec3f(0.16, 0.05, 0.04), vec3f(0.04, 0.1, 0.09), step(0.5, fract(seed * 23.0))), step(0.45, fract(seed * 11.0)));
    wall = mix(wall, select(base * 0.72, paint, kind == 5), sign_ * on_wall);
  }
  wall *= 1.0 - 0.2 * dirt * select(1.0, 0.3, kind == 3);
  wall *= 1.0 - 0.16 * noise(vec2f(m.x * 3.1, m.y * 0.22) + seed * 17.0) * (1.0 - smoothstep(0.0, 2.6, tall - v));
  wall *= mix(0.68, 1.0, smoothstep(0.0, 0.9, v + 0.35 * dirt - 0.2));
  if (kind != 3) { wall = weathered(wall, m, tall, select(v, high - hill_.x, hill_.x > -5000.0), seed, fw, n, select(select(0.0, 0.8, kind == 5 && base.r <= base.b * 1.7), 0.35, kind == 6)); }
  if (kind == 6) {
    let r = amount(RUST); let line_ = abs(fract(m.y / 1.5) - 0.5) * 1.5;
    let eaten = noise(m * vec2f(1.7, 0.9) + seed * 7.0) * 0.5 + noise(m * vec2f(7, 1.4)) * 0.3 + 0.24 * (1.0 - smoothstep(0.0, 1.1, m.y)) + 0.12 * (1.0 - smoothstep(0.0, 0.25, line_));
    wall = mix(wall, mix(vec3f(0.075, 0.03, 0.014), vec3f(0.18, 0.072, 0.026), noise(m * 13.0)), r * smoothstep(0.86 - 0.36 * r, 0.98 - 0.32 * r, eaten) * 0.85);
  }

  // what one sees in the opening
  var inside = wall; var glass = 0.0; var metal = 0.0; var glow = vec3f(0); var bent = vec3f(0); var grime = 0.0;
  if (open > 0.003) {
    let close = 1.0 - smoothstep(0.1, 0.3, px); let deep = o.w * select(close, 1.0, kind == 7); let q = vec2f(x, y) + d.xy / d.z * deep;
    let e = select(d.xy, vec2f(1e-4), abs(d.xy) < vec2f(1e-4));
    let tx = select((select(-ow, ow, d.x > 0.0) - x) / e.x, 1e5, through); let ty = (select(y0, y1, d.y > 0.0) - y) / e.y;
    let jamb = select(step(min(tx, ty), deep / d.z) * close, 0.0, kind == 7); let side = tx <= ty;
    // the sun, from the glass back out through the opening
    var shade = 0.0; let l = vec3f(dot(frame.lamp.xyz, t), dot(frame.lamp.xyz, b), dot(frame.lamp.xyz, n));
    if (l.z > 0.02 && kind != 7) { let k = q + l.xy / l.z * deep; let soft = 0.02 + px; shade = close * (1.0 - select(share(k.x, ow, soft), 1.0, through) * clamp((k.y - y0) / soft + 0.5, 0.0, 1.0) * clamp((y1 - k.y) / soft + 0.5, 0.0, 1.0)); }
    let gone = smoothstep(130.0, 260.0, far);
    if (kind == 7) {
      let k = clamp(min((select(0.0, cell - 0.25, d.y > 0.0) - y) / e.y * d.z, 14.0) / 14.0, 0.0, 1.0);
      inside = base * mix(0.55, 0.05, sqrt(k)) * select(1.0, 0.8, d.y > 0.0); glow = vec3f(1, 0.93, 0.78) * 0.3 * (1.0 - k) * night;
    } else if (door) { inside = mix(vec3f(0.42, 0.42, 0.4), base * 0.6, step(0.5, fract(id * 7.0))) * (1.0 - 0.45 * joint(y, 0.55, 0.05, fw.y)) * (1.0 - 0.5 * shade); }
    else {
      let uv = vec2f(select(clamp(q.x / (2.0 * ow) + 0.5, 0.0, 1.0), fract(q.x / bay_wide + 0.5), through), clamp((q.y - y0) / (y1 - y0), 0.0, 1.0)); let p = vec2f(q.x + bay * bay_wide, q.y);
      var r: vec4f;
      if (shop) { r = office(p, d, cell + 0.3, floor(bay / 2.0) + seed * 100.0, step(0.25, pick(floor(bay / 2.0) + seed * 9.0)), px); r = vec4f(r.rgb * select(vec3f(1), vec3f(1.25, 1.08, 0.86), fract(seed * 3.0) >= 0.4), r.a); }
      else if (kind == 0 || (kind == 4 && fract(seed * 29.0) > 0.8)) { r = vec4f(0.12, 0.13, 0.14, 0); if (gone < 0.999) { r = room(uv, id * 1000.0, vec2f(2.0 * ow, y1 - y0), d, px / (2.0 * ow)); } r.a = max(r.a, step(1.0 - LIT, id) * gone); }
      else {
        r = office(p, d, cell, storey + seed * 100.0, step(1.0 - LIT, pick(storey * 5.3 + seed * 77.0 + floor(bay / 4.0) * 3.0)), px);
        var drop = pick(id * 91.0 + bay * 0.37); drop = drop * drop * 0.9;
        r = mix(r, vec4f(vec3f(0.5, 0.49, 0.45) * (0.85 + 0.15 * step(0.5, fract(q.y * 14.0)) * close), r.a * 0.45), smoothstep(1.0 - drop - 0.01 - fw.y, 1.0 - drop + 0.01, uv.y) * step(0.12, drop) * 0.9);
      }
      r = vec4f(mix(vec3f(dot(r.rgb, vec3f(0.3, 0.6, 0.1))), r.rgb, mix(0.55, 1.0, night)), r.a); r = vec4f(mix(r.rgb, mix(vec3f(0.1, 0.12, 0.14), r.rgb, 0.4), gone), r.a);
      let g = fract(seed * 19.0); var tint = vec3f(0.82, 0.86, 0.85);
      if (kind == 3) { tint = select(select(vec3f(0.52, 0.44, 0.34), vec3f(0.5, 0.56, 0.56), g > 0.33), vec3f(0.42, 0.55, 0.6), g > 0.66); } else if (kind == 2) { tint = select(vec3f(0.6, 0.66, 0.66), vec3f(0.52, 0.47, 0.4), g > 0.5); }
      var bar: f32;
      if (skin) { bar = max(share(fract(bu + 0.5) * bay_wide - bay_wide * 0.5, 0.035, fw.x), share(min(y, cell - y), 0.03, fw.y)); }
      else if (band) { bar = share(abs(fract(q.x / bay_wide + 0.5) - 0.5) * bay_wide - bay_wide * 0.5, 0.04, fw.x); }
      else {
        bar = max(clamp((0.055 - min(ow - abs(q.x), min(q.y - y0, y1 - q.y))) / px + 0.5, 0.0, 1.0), select(share(q.x, 0.025, fw.x), share(q.y - (y0 + y1) * 0.5, 0.03, fw.y), kind == 0));
        if (kind == 1) { bar = max(bar, share(q.y - mix(y0, y1, 0.68), 0.03, fw.y)); }
        if (shop) { bar = max(bar, share(q.y - (y1 - 0.55), 0.03, fw.y)); }
      }
      bar *= 1.0 - smoothstep(0.1, 0.4, px);
      let dark = fract(seed * 37.0); var frame_ = select(vec3f(0.24, 0.24, 0.235), vec3f(0.06, 0.055, 0.05), dark > 0.5);
      if (kind == 0) { frame_ = select(vec3f(0.05, 0.06, 0.06), vec3f(0.52, 0.51, 0.47), dark > 0.4); } else if (kind == 3) { frame_ = base; }
      // a curtain wall hides its floors behind dark glass
      let slab = select(0.0, 1.0 - clamp((y - 0.85) / fw.y + 0.5, 0.0, 1.0) * clamp((cell - 0.35 - y) / fw.y + 0.5, 0.0, 1.0), skin);
      let seen = mix(r.rgb * tint * select(0.24, 0.6, shop), tint * 0.1, slab) * (1.0 - 0.55 * shade);
      glow = r.rgb * tint * r.a * (1.0 - slab) * (night * select(0.62, 1.3, shop) + (1.0 - night) * select(0.05, 0.22, shop)) * (1.0 - bar);
      inside = mix(seen, frame_ * (1.0 - 0.5 * shade), bar); glass = 1.0 - bar;
      metal = select(select(0.0, 0.3, kind == 2), 0.55, kind == 3); inside = mix(inside, tint * 0.62, metal * glass);
      let edge = select(1.0 - min(1.0, min(ow - abs(q.x), min(q.y - y0, y1 - q.y)) * 3.2), 0.0, through);
      grime = amount(GLASS) * clamp(0.2 + 0.45 * edge + 0.5 * (noise(vec2f(q.x * 6.0, q.y * 0.9) + id * 90.0) - 0.3) + 0.2 * id, 0.0, 1.0) * glass;
      inside = mix(inside, vec3f(0.15, 0.143, 0.125) * (1.0 - 0.8 * night), grime * 0.75); glow *= 1.0 - 0.4 * grime;
      let returned = select(select(base, wall * 0.95, kind == 2 || kind == 4), base * 0.9, kind == 0) * select(1.0, 0.65, d.y >= 0.0 && !side);
      inside = mix(inside, returned, jamb); glass *= 1.0 - jamb; metal *= glass; glow *= 1.0 - jamb;
      bent = jamb * select(vec3f(0, select(1.0, -1.0, d.y > 0.0), 0), vec3f(select(1.0, -1.0, d.x > 0.0), 0, 0), side);
    }
  }
  f.colour = mix(wall, inside, open); f.glass = glass * open; f.metal = metal * open; f.glow = glow * open; f.rough = mix(0.92, 0.07 + 0.3 * grime, f.glass);
  // no pane is quite flat, which is what breaks up what it mirrors
  let lean = (vec2f(pick(id * 57.0), pick(id * 83.0)) - 0.5) * 0.022 * f.glass; f.n = n + t * (lean.x + relief * (1.0 - open)) + b * lean.y;
  if (dot(abs(bent), vec3f(1)) * open > 0.5) { f.n = t * bent.x + b * bent.y + n * 0.05; }
  return f;
}
