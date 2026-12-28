#include "cloudset.wgsl"
// Where cloud is and how thick (visuals/clouds.ts, SHAPES and DECKS): shared by the picture and the shade on the ground.
@group(1) @binding(1) var shape: texture_3d<f32>;
@group(1) @binding(2) var detail: texture_3d<f32>;
@group(1) @binding(3) var fields: texture_2d<f32>;
/// the cells: how much tower, its top / 18 km, how much anvil, rain
@group(1) @binding(4) var storms: texture_2d<f32>;
@group(1) @binding(5) var tiled: sampler;
const FIELD = 48000.0;
const SHAPE = 3200.0;
const DETAIL = 400.0;
const EARTH2 = 1.27e7;
const REACH = 65000.0;

fn field(p: vec2f) -> vec4f { return textureSampleLevel(fields, tiled, p, 0.0); }
fn lump(p: vec3f) -> vec2f { return textureSampleLevel(shape, tiled, p, 0.0).rg; }
fn fine(p: vec3f) -> vec4f { return textureSampleLevel(detail, tiled, p, 0.0); }
fn storm_map(p: vec2f) -> vec4f { return textureSampleLevel(storms, held, (p - told.storm_at.xy) * told.storm_at.z + 0.5, 0.0); }
/// metres the air has moved, which whoever looks says first
var<private> wind: vec2f;

// of what the last body() found: how tall it stands, how far up it the place is, and how much of it is above, m
var<private> body_tall: f32;
var<private> body_up: f32;
var<private> body_over: f32;
var<private> sheet_tall: f32;
// an edge is no sharper than this, m: the march would step over it, now here now there
var<private> blunt: f32;
// of the last density(): how low a storm's floor hangs there, 0 to 1
var<private> hangs: f32;

// p.xz in the world, p.y metres above the ground. What stands here before the edges are cut: x how many metres inside
// the heap or the tower, y inside the sheet, z how far up it, 0 to 1, w the anvil, 0 to 1. The floor is not in it:
// density() cuts that last, straight across
fn body(p: vec3f) -> vec4f {
  let a = p.xz - wind;
  var b = vec4f(0);
  let heap = told.heap; let sheet = told.sheet; let broken = told.own.x;
  body_tall = 1000.0; sheet_tall = 1000.0; body_up = 1000.0; body_over = 0.0;
  let heaped = heap.z > 0.0 && p.y > heap.x && p.y < heap.y;
  let sheeted = sheet.z > 0.0 && p.y > sheet.x && p.y < sheet.y;
  // Outlines on the map are round: pushed about by smooth noise they are not, and a side bulges and leans in as it
  // climbs instead of standing like a post
  var bent = vec2f(0);
  if (heaped || sheeted) { bent = (fine(vec3f(a.x, p.y, a.y) / 4800.0 + 0.2).gb - 0.5) * 700.0; }
  if (heaped) {
    let up = p.y - heap.x;
    let f = field((a + bent - told.wind.zw * up) / FIELD);
    let inside = f.x - told.own.y;
    if (inside > 0.0) {
      body_tall = clamp(f.z, 80.0, heap.y - heap.x);
      b.x = max(min(inside, (body_tall - up) * 0.8), 0.0);
      b.z = clamp(up / body_tall, 0.0, 1.0);
      body_up = up; body_over = max(body_tall - up, 0.0) * heap.w * min(1.0, inside / 250.0);
    }
  }
  if (sheeted) {
    // eight oktas leave no hole, even where the map is lowest. A broken one is cells a mile or so across, thick in
    // the middle and thin or open between; all of them on one floor
    let up = p.y - sheet.x; let deep = sheet.y - sheet.x;
    let f = field((a + bent * broken) / FIELD + 0.13);
    let even = (f.y - 1.0 + sheet.z) / mix(0.45, 0.25, sheet.z) + 0.6 * smoothstep(0.9, 1.0, sheet.z);
    let k = clamp(mix(even, (f.w - 1.0 + sheet.z) / 0.5, broken), 0.0, 1.0);
    if (k > 0.0) {
      // (thin at its rim, or a deck on its way in stands about in walls)
      let tall = deep * mix((0.62 + 0.38 * f.y) * mix(0.2, 1.0, smoothstep(0.0, 0.5, k)), 0.25 + 0.75 * k, broken);
      sheet_tall = tall;
      b.y = max(min(k * mix(1500.0, 900.0, broken), (tall - up) * 0.8), 0.0);
      if (b.y > b.x) { b.z = clamp(up / tall, 0.0, 1.0); body_up = up; body_over = max(tall - up, 0.0) * sheet.w * k; }
    }
  }
  // (a height is written for as far round a cell as its outline can be pushed: none, and nothing stands near)
  if (told.storm_at.w > 0.5 && p.y > told.storm.x && p.y < told.storm.y && storm_map(p.xz).g > 0.02) {
    // The map has plain ovals: their outline is pushed about, and differently at each height, or a storm's walls would
    // stand like a building's. By smooth noise only; a push with detail finer than itself hangs in threads
    var q = vec3f(a.x, p.y, a.y);
    var push = (fine(q / 24000.0 + 0.3).gb - 0.5) * 4600.0;
    q.y -= told.own.z;
    push += (fine(q / 9600.0).gb - 0.5) * 3000.0;
    push += (fine(q / 3200.0).gb - 0.5) * 1000.0;
    let s = storm_map(p.xz + push);
    let top = s.g * 18000.0;
    if (s.r > 0.004) {
      // several turrets, the middle one highest; and it leans in as it climbs
      let turret = field(a / FIELD + 0.61).g;
      let tall = max((top - told.storm.x) * mix(0.45, 1.0, smoothstep(0.0, 0.6, s.r)) * mix(0.82, 1.08, turret), 300.0);
      let up = p.y - told.storm.x; let z = up / tall;
      let v = smoothstep(0.0, 0.42, s.r - 0.1 * z) * clamp(1.0 - pow(z, 6.0), 0.0, 1.0);
      if (v * 1000.0 > b.x) { b.x = v * 1000.0; b.z = clamp(z, 0.0, 1.0); body_tall = tall; body_up = up; body_over = max(tall - up, 0.0) * heap.w * v; }
    }
    if (s.b > 0.004) {
      // air that can rise no farther runs out flat: thick over the tower, a thin sheet at its far end
      let deep = 900.0 + 2000.0 * s.b; let z = (p.y - top + deep) / deep;
      b.w = smoothstep(0.0, 0.5, s.b) * smoothstep(0.0, 0.5, z) * (1.0 - smoothstep(0.8, 1.0, z));
    }
  }
  return b;
}

// Light lost a metre. The noise does not cut a shape out of the body, it is taken FROM it: lumps upon lumps on top,
// sharp against the sky; rags at the rim and underneath, coming in from nothing.
// look 0 for the light's own steps, 1 with the small lumps, 2 with the smallest
fn density(p: vec3f, b: vec4f, look: i32) -> f32 {
  var q = vec3f(p.x - wind.x, p.y - told.own.z, p.z - wind.y);
  let broken = told.own.x;
  // high up it boils in lumps; low down it is drawn out into rags
  let lumpy = smoothstep(0.08, 0.45, b.z);
  if (look > 0) { q += (fine(q / (DETAIL * 2.0)).gba * 2.0 - 1.0) * mix(90.0, 22.0, lumpy); }
  let big = lump(q / SHAPE);
  var n = 1.0 - big.r; let rag = big.g;
  // a storm's lumps are the size of a whole fair-weather cloud
  hangs = 0.5;
  if (body_tall > 2500.0 || b.w > 0.0) {
    let vast = lump(q / (SHAPE * 3.0));
    n = mix(n, 1.0 - vast.r, 0.62);
    hangs = 1.0 - smoothstep(0.3, 0.7, vast.g * 0.5 + rag * 0.5);
  }
  var m = 0.5; var r = 0.5;
  if (look > 0) {
    m = 1.0 - fine(q / DETAIL).r;
    r = lump(q.zxy * 5.0 / SHAPE).g;
    if (look > 1) {
      m = m * 0.64 + 0.36 * (1.0 - fine(q * 4.0 / DETAIL).r);
      r = r * 0.7 + 0.3 * lump(q.yzx * 23.0 / SHAPE).g;
    }
  }
  let torn = rag * 0.62 + r * 0.38; let lumps = n * 0.7 + m * 0.3;
  // the height where the damp in rising air turns to drops is the same for all of them: one floor, a few tens of
  // metres of rags under it
  var s = 0.0;
  if (b.x > 0.0) {
    // (never so big a bite that it goes through: what is thin would be gone, and leave the thick standing as posts)
    let bite = select(min(300.0, 60.0 + body_tall * 0.55), 700.0, body_tall > 2500.0);
    let inside = b.x - bite * max(mix(torn, lumps, lumpy) - 0.12, 0.0);
    s += told.heap.w * smoothstep(0.0, max(mix(130.0, 45.0, lumpy), blunt), inside) * smoothstep(0.0, 1.0, (body_up - 110.0 * torn * torn - select(0.0, 420.0 * (1.0 - hangs), body_tall > 2500.0)) / 60.0) * mix(0.25 + 1.1 * torn, 1.0, lumpy);
  }
  if (b.y > 0.0) {
    // a sheet that covers everything is only thicker and thinner; one in pieces is torn
    let inside = b.y - min(mix(150.0, 330.0, broken), sheet_tall * 0.7) * max(mix(torn, lumps, lumpy * 0.7) - 0.12, 0.0);
    s += told.sheet.w * smoothstep(0.0, max(mix(160.0, 90.0, broken), blunt), inside) * smoothstep(0.0, 1.0, (body_up - 130.0 * torn * torn) / mix(150.0, 70.0, broken)) * mix(0.25 + 1.1 * torn, 1.0, lumpy);
  }
  if (b.w > 0.0) {
    // ice, drawn out by the wind up there: fibres, and no lumps
    let cut = n * 0.4 + m * 0.18;
    s += 0.007 * smoothstep(cut, cut + 0.75, b.w);
  }
  return s;
}
// altocumulus in rows of small lumps, or an even altostratus: how much there is at a place, 0 to 1
fn mid_deck(at: vec2f) -> f32 {
  let a = at - told.mid_at.xy;
  let f = field(a / FIELD + 0.29).g;
  let k = clamp((f - 1.0 + told.mid.z) / 0.3 + 0.8 * smoothstep(0.85, 1.0, told.mid.z), 0.0, 1.0);
  if (k <= 0.0) { return 0.0; }
  let n = lump(vec3f(a / 3000.0, 0.31).xzy).r * 0.62 + lump(vec3f(a.yx / 1200.0, 0.72).xzy).r * 0.38;
  return mix(k, smoothstep(0.62 - 0.3 * k, 1.02 - 0.3 * k, n) * smoothstep(0.0, 0.5, k), told.mid_at.z);
}
