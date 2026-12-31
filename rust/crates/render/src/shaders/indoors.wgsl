// What is in a room (world/interiors/interiors.ts): the sun where it comes in, the room's lamps, and as much of the day as
// comes round the corner; nothing that falls from the sky lies on it.
fn indoors(colour: vec3f, n: vec3f, rough: f32, at: vec3f, sun: f32) -> vec3f {
  indoor = true;
  let day = dot(from_sky(vec3f(0, 1, 0)), vec3f(0.2126, 0.7152, 0.0722));
  let round = (0.95 * day + 0.02) * vec3f(1.02, 1, 0.96) * (0.88 + 0.12 * n.y + 0.09 * n.x * n.x);
  return lit(Surface(colour, n, rough, 0.0, 0.0), at, sun) + colour * (round + lamps_round(at) * (0.9 + 0.1 * n.y + 0.08 * n.x * n.x));
}
fn room_hash(p: vec2f) -> f32 { let c = p - 4093.0 * floor(p / 4093.0); var q = fract(vec3f(c.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn room_noise(p: vec2f) -> f32 {
  let i = floor(p); var f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(room_hash(i), room_hash(i + vec2f(1, 0)), f.x), mix(room_hash(i + vec2f(0, 1)), room_hash(i + 1.0), f.x), f.y);
}
/// 1 on a line at every whole number, `wide` to each side, and never thinner than a dot, `w`, without going pale
fn room_line(x: f32, wide: f32, w: f32) -> f32 { let d = abs(fract(x + 0.5) - 0.5); return (1.0 - smoothstep(wide, wide + w, d)) * clamp(wide * 3.0 / w, 0.0, 1.0); }
/// `kind`: 1 planks, 2 tiles, 3 carpet, 4 concrete; `p`: metres along the way it is laid and across, `d` a dot in those
fn room_floor(kind: u32, p: vec2f, d: vec2f) -> f32 {
  let px = max(d.x, d.y);
  if (kind == 1u) {
    let row = floor(p.y / 0.125); let u = p.x / 1.35 + room_hash(vec2f(row, 3));
    let tone = room_hash(vec2f(row, floor(u))); let grain = room_noise(vec2f(p.x * 3.0 + tone * 40.0, p.y * 90.0));
    let near = 1.0 - smoothstep(0.03, 0.12, px);
    return (1.0 + near * ((tone - 0.5) * 0.34 + (grain - 0.5) * 0.16)) * (1.0 - 0.5 * near * max(room_line(p.y / 0.125, 0.012, d.y / 0.125), room_line(u, 0.0015, d.x / 1.35)));
  }
  if (kind == 2u) {
    let q = p / 0.45; let near = 1.0 - smoothstep(0.1, 0.4, px);
    return (1.0 + near * (room_hash(floor(q)) - 0.5) * 0.1) * (1.0 - 0.28 * max(room_line(q.x, 0.008, d.x / 0.45), room_line(q.y, 0.008, d.y / 0.45)));
  }
  if (kind == 3u) { return 1.0 + (1.0 - smoothstep(0.004, 0.02, px)) * (room_noise(p * 160.0) - 0.5) * 0.4 + (room_noise(p * 1.7) - 0.5) * 0.08; }
  return (0.92 + 0.16 * room_noise(p * 0.9) + 0.06 * (room_noise(p * 7.0) - 0.5)) * (1.0 - 0.35 * max(room_line(p.x / 3.0, 0.0015, d.x / 3.0), room_line(p.y / 3.0, 0.0015, d.y / 3.0)));
}
