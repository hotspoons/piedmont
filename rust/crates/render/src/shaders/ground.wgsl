#include "spot.wgsl"
#include "bed.wgsl"
#include "puddles.wgsl"
#include "road_look.wgsl"
#include "shadow.wgsl"
#include "haze.wgsl"
#include "wood_floor.wgsl"
#include "deep.wgsl"
// The ground (terrainMaterial of world/scene.ts, FLOOR_PARS of flora/undergrowth.ts). From far off it is its
// photograph; near by the photograph only says what it is, and grass, litter and earth are painted.
struct V { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, /// how much of it is a stream's bed, and which kind
  @location(3) bed: f32, @location(4) @interpolate(flat, first) kind: f32 }
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f) -> V {
  let bed = u32(round(max(-n.w, 0.0) * 32767.0));
  return V(frame.clip * vec4f(p, 1), p, vec4f(n.xyz, max(n.w, 0.0)), uv, f32(bed % 1023u) / 1022.0, f32(bed / 1023u));
}

/// Open water past the map is painted one blue, bluer than any ground (bake/piedmont_bake/outer.py SEA): how much of a dot is that.
fn painted_sea(c: vec3f) -> f32 { return smoothstep(1.9, 3.2, c.b / max(c.r, 0.002)) * smoothstep(1.02, 1.22, c.b / max(c.g, 0.002)) * (1.0 - smoothstep(0.12, 0.2, c.b)); }

/// The shore of that water. The photograph has it in the squares of a land cover some ten metres wide, and in blocks: so it is looked at in nine places round about, and the line runs where half
/// of what is seen is water. Colour: what the land there looks like, without the water that is painted in it; w: how much of the dot is water. `texels`: of the photograph to a dot of the picture
fn far_shore(uv: vec2f, texels: f32) -> vec4f {
  let one = 1.0 / vec2f(textureDimensions(photo)); let level = max(log2(max(texels, 1e-3)), 1.0); let wide = 2.2 * exp2(level - 1.0);
  var wet = 0.0; var land = vec3f(0); var dry = 1e-4;
  for (var i = 0; i < 9; i++) {
    let o = vec2f(f32(i % 3) - 1.0, f32(i / 3) - 1.0); let much = 0.25 * (1.0 - 0.5 * abs(o.x)) * (1.0 - 0.5 * abs(o.y));
    let c = bright(textureSampleLevel(photo, held, uv + o * wide * one, level).rgb); let m = painted_sea(c);
    wet += much * m; land += much * (1.0 - m) * (1.0 - m) * c; dry += much * (1.0 - m) * (1.0 - m);
  }
  let soft = clamp(0.06 * texels, 0.05, 0.5);
  return vec4f(land / dry, smoothstep(0.5 - soft, 0.5 + soft, wet));
}

/// What the ground of a shore is made of, wet, and all of its colours: brown mud, clay with rust in it, and sand where the water has washed that out. The one place for a region with other ground.
/// `px`: metres to a dot; `above`: how high it lies over the water, m, under it less than 0
fn shore_soil(p: vec3f, n: vec3f, px: f32, above: f32) -> vec3f {
  let w = p.xz; let dry = smoothstep(-0.03, 0.08, above);
  let clay = smoothstep(0.45, 0.75, noise(w * 0.13 + 61.0) * 0.6 + noise(w * 0.7 + 17.0) * 0.4);
  let sand = smoothstep(0.56, 0.7, noise(w * 0.17 + 23.0) * 0.6 + noise(w * 0.9 + 35.0) * 0.4);
  // (where the region has its own rust in it, it needs no more)
  let more = 1.0 - min(1.0, 2.0 * frame.beds[2].a);
  let mud = stream_bed(p, n, px, 0.6, 0.0) * mix(vec3f(1.0), mix(vec3f(1.12, 0.98, 0.84), vec3f(1.4, 1.03, 0.74), clay * dry), more);
  return mix(mud, stream_bed(p, n, px, 0.6, 1.0) * vec3f(0.74, 0.7, 0.6), 0.6 * sand * dry);
}
/// The mud of a shore, with what the water left on it. `told`: how high it lies over its pond, as its corners have it; `floor_`: the litter that lies there
fn shore(p: vec3f, n: vec3f, px: f32, told: f32, floor_: vec3f) -> vec3f {
  let w = p.xz;
  let near_ = 1.0 - smoothstep(0.02, 0.12, px);
  let stood = over_water(p, told); var mud = shore_soil(p, n, px, stood);
  // (leaves lie about on all that is dry, in heaps and thinly)
  mud = mix(mud, floor_, 0.85 * smoothstep(0.44, 0.6, noise(w * 0.45 + 88.0) * 0.55 + noise(w * 1.9 + 12.0) * 0.45) * smoothstep(0.02, 0.12, stood));
  // what the water left on it: lines of twigs and leaves along its edge, pebbles, and hollows that stay dark
  let drift = smoothstep(0.5, 0.72, noise(w * 1.3 + 6.0) * 0.45 + noise(vec2f(over_water(p, told) * 22.0, noise(w * 0.4) * 5.0)) * 0.55);
  // (only as far up and down as it laps)
  mud = mix(mud, floor_ * 0.8, 0.9 * drift * smoothstep(-0.3, -0.05, stood) * (1.0 - smoothstep(0.5, 0.8, stood)));
  let hollow = noise(w * 4.3) * 0.5 + noise(w * 11.0) * 0.3 + noise(w * 27.0) * 0.2; mud *= mix(1.0, 0.62 + 0.76 * smoothstep(0.25, 0.7, hollow), near_);
  // (in some places many, of every size, and in others none)
  let many = smoothstep(0.42, 0.75, noise(w * 0.21 + 77.0) * 0.6 + noise(w * 0.8 + 13.0) * 0.4);
  for (var i = 0; i < 3; i++) {
    let q = (w + 0.03 * vec2f(noise(w * 17.0), noise(w * 17.0 + 9.0))) * vec3f(5.0, 11.0, 21.0)[i]; let cell = floor(q); let stone = hash(cell + f32(i) * 19.0); let h = hash2(cell + 3.0);
    var d = fract(q) - 0.3 - 0.4 * h; d.x *= 0.7 + 0.8 * fract(stone * 91.0); let r = 0.1 + 0.2 * fract(stone * 23.0);
    let on = step(1.0 - 0.2 * many, stone) * (1.0 - smoothstep(r * 0.8, r, length(d))) * near_;
    mud = mix(mud, mix(vec3f(0.09, 0.072, 0.052), vec3f(0.18, 0.145, 0.1), fract(stone * 57.0)) * (0.7 + 0.5 * clamp(0.5 - d.y / r, 0.0, 1.0)), on * 0.9);
  }
  return mud;
}

@fragment fn fragment(v: V) -> @location(0) vec4f {
  let p = v.at; let n = normalize(v.n.xyz); let w = p.xz;
  let dx = dpdx(w); let dy = dpdy(w); let px = max(length(dx), length(dy));
  var shot = bright(textureSample(photo, held, v.uv).rgb);
  var low = bright(textureSampleBias(photo, held, v.uv, 2.5).rgb);
  // (open water past the map: the same as the sea near by is, whatever the photograph's blocks made of it, in every season)
  var sea = 0.0; let texel = vec2f(textureDimensions(photo)); let texels = max(length(dpdx(v.uv) * texel), length(dpdy(v.uv) * texel));
  if (v.n.w >= 0.75 && max(shot.b / max(shot.r, 0.002), low.b / max(low.r, 0.002)) > 1.2) {
    let there = far_shore(v.uv, texels); sea = there.w;
    // (what is blue on the land's side of the line is land)
    shot = mix(shot, there.rgb, painted_sea(shot)); low = mix(low, there.rgb, painted_sea(low));
  }
  let cover_ = textureSample(cover_map, held, v.uv); let m = paved(cared(cover_, w), low);
  let about = textureSampleBias(cover_map, held, v.uv, 3.0).r;
  let wide = textureSample(litter_map, repeated, TURN * w * 0.115 + 0.31).rgb;
  let far = distance(frame.eye.xyz, p);
  let bank = banked(spot_of(p, n, m, about, wide.g, far, px), p, select(9.0, over_water(p, v.n.w), v.n.w < 0.2)); let s = bank.spot;

  // near by the shadows of whatever stood there are taken out of the photograph
  var c = mix(shot, low * (0.82 + 0.36 * wide.g), (1.0 - smoothstep(70.0, 240.0, far)) * s.known) * frame.tint.rgb;
  // (a photograph's whitest is a gravel yard or a concrete pad, not snow: neither sends back more than some four tenths)
  let most = max(c.r, max(c.g, c.b)); c *= select(1.0, (0.3 + (most - 0.3) * 0.25) / most, most > 0.3);
  // (far off no tree stands on it, and a wood is what its photograph says)
  // where it is green it keeps its light and dark and takes the colour of the grass that stands on it
  let lum = dot(c, vec3f(0.3, 0.55, 0.15));
  let green = smoothstep(0.0, 0.16, (c.g - 0.5 * c.r - 0.5 * min(c.b, c.g)) / max(lum, 0.02));
  let near = s.known * (1.0 - smoothstep(180.0, 340.0, far));
  let patch_ = textureSample(litter_map, repeated, w * 0.023).g + 1.5 * textureSample(litter_map, repeated, vec2f(0.6 * w.x + 0.8 * w.y, 0.6 * w.y - 0.8 * w.x) * 0.09).g;
  let open = smoothstep(0.02, 0.5, s.grass);
  c = mix(c, frame.sward.rgb * (0.35 + 0.65 * clamp(lum / 0.16, 0.4, 1.8)) * (0.6 + 1.25 * patch_), select(0.85, 0.5, v.n.w > 0.2) * mix(green, max(green * 0.6, open), near));
  let litter = textureSample(litter_map, repeated, w * 0.42).rgb;
  let leaves = vec3f(1.55, 1.5, 1.45);
  var lean = vec3f(0);
  if (near > 0.0 && open > 0.0) {
    // the blades; the ground shows between them, in their shade
    let turf = painted(p, dx, dy, s.tall);
    let soil = mix(c, leaves * vec3f(0.05, 0.042, 0.03), 0.35) * mix(0.55, 1.0, smoothstep(8.0, 60.0, far));
    c = mix(c, mix(soil, turf.rgb * (0.75 + 0.25 * clamp(lum / 0.16, 0.5, 1.6)), 0.92 * turf.a), near * open);
    lean = turf_lean * near * open * turf.a;
  }
  if (s.earth > 0.0) {
    let fine = mix(0.5, noise(w * 31.0), 1.0 - smoothstep(0.01, 0.04, px));
    c = mix(c, mix(vec3f(0.088, 0.064, 0.042), vec3f(0.17, 0.13, 0.088), noise(w * 2.3 + 8.0) * 0.6 + 0.4 * fine) * (0.8 + 0.4 * fine), s.earth * near * 0.92);
  }
  // a field between its rows: clods, what the last harvest left, and it is paler where it has dried
  let bare = c; let till = tilled(cover_) * near;
  if (till > 0.0) {
    let sharp = 1.0 - smoothstep(0.015, 0.06, px);
    let clod = mix(0.5, noise(w * 9.0) * 0.55 + noise(w * 23.0) * 0.45, sharp);
    var soil = mix(vec3f(0.082, 0.057, 0.037), vec3f(0.185, 0.137, 0.092), clamp(0.55 * clod + 0.75 * (noise(w * 0.35) - 0.2), 0.0, 1.0)) * (0.7 + 0.6 * clod);
    soil = mix(soil, litter * vec3f(1.9, 1.75, 1.3), 0.45 * smoothstep(0.52, 0.72, noise(w * 1.9 + 4.0) * 0.6 + noise(w * 7.0) * 0.4) * sharp);
    c = mix(c, soil, till);
  }
  // From further off the rows run together, and none of the plants are drawn in the end: then it is the crop that is seen, and no earth
  let grown = tilled(cover_) * s.known; let crop = crop_of(cover_);
  if (grown * crop.w > 0.0) { c = mix(c, mix(crop.rgb * (0.86 + 0.28 * noise(w * 0.045)) * (0.7 + 0.3 * clamp(lum / 0.12, 0.5, 1.7)), bare, 0.3), grown * crop.w * smoothstep(18.0, 80.0, far)); }
  var floor_ = vec3f(0.05, 0.04, 0.03); if (s.litter * s.known > 0.004 || bank.mud > 0.0 || v.bed > 0.004) { floor_ = wood_floor(w, dx, dy, wide, patch_, px); }
  c = mix(c, floor_, min(1.0, s.litter) * s.known);
  if (v.bed > 0.004) {
    // (what falls from the trees lies on the bank too, here and there, down to where the water takes it)
    let lies = smoothstep(0.47, 0.56, noise(w * 0.45 + 88.0) * 0.35 + noise(w * 1.9 + 12.0) * 0.35 + noise(w * 7.0 + 5.0) * 0.3) * (1.0 - smoothstep(0.75, 0.97, v.bed)) * mix(0.4, 0.9, min(1.0, s.litter)) * s.known;
    c = mix(c, mix(stream_bed(p, n, px, v.bed, v.kind), floor_, lies), smoothstep(0.15, 0.6, v.bed + 0.25 * (noise(w * 1.7) - 0.5)));
  }
  // the shore of the sea and of ponds: mud and stones under it, and dark as far up as it laps
  if (bank.mud > 0.0) {
    // (from some way off one sees the reeds and not what they stand in)
    c = mix(c, shore(p, n, px, v.n.w, floor_), bank.mud * (1.0 - 0.8 * bank.reeds * smoothstep(14.0, 45.0, far)));
  }
  c *= 1.0 - 0.42 * bank.wet;
  // (earth drinks what falls: it is darker and does not shine)
  // (what lies over the blades has no blades)
  let blades = select(normalize(n + lean * (1.0 - till) * (1.0 - s.earth) * (1.0 - min(1.0, s.litter)) * (1.0 - bank.mud)), n, all(lean == vec3f(0)));
  var o = snowed(soaked(Surface(c, blades, mix(1.0, 0.5, bank.wet * bank.mud), 0.0, 1.0), frame.wet.x, 1.0), p);
  let town = towned(cover_) * (1.0 - smoothstep(180.0, 340.0, far));
  if (town > 0.0) {
    let f = town_floor(p, n, dx, dy, turned_of(textureLoad(cover_map, vec2i(v.uv * vec2f(textureDimensions(cover_map))), 0)));
    o = Surface(mix(o.colour, f.colour, town), normalize(mix(o.n, f.n, town)), mix(o.rough, f.rough, town), 0.0, 1.0);
  }
  let sun = sunlit(p, n); var out = lit(o, p, sun);
  if (sea > 0.0) { out = mix(out, far_water(normalize(frame.eye.xyz - p), sun), sea); }
  // (Land that its coarse heights would drown is told to the water: water.wgsl. What lies level down there was laid under the sea by the bake, whatever colour its photograph has.)
  return vec4f(hazed(out, p), select(1.0, 0.5, v.n.w >= 0.75 && sea < 0.5 && p.y < tide_at(w) + 0.5 && length(n.xz) > 0.004));
}
