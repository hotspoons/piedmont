// The floor of a wood (`mixed_litter` of world/groundcover.ts): leaves over one another, in drifts and thin places, and between them earth, twigs and moss.
fn leafed(w: vec2f, dx: vec2f, dy: vec2f, k: f32) -> vec3f { return textureSampleGrad(litter_map, repeated, w * k, dx * k, dy * k).rgb; }
/// `wide`, `patch_`: the same picture read far apart, as the ground has them already; `px`: m to a dot
fn wood_floor(w: vec2f, dx: vec2f, dy: vec2f, wide: vec3f, patch_: f32, px: f32) -> vec3f {
  // the same leaves the other way up and larger: in one place these lie on top and in another those, so that it never shows its repeat
  let over = vec2f(0.8 * w.x - 0.6 * w.y, -0.6 * w.x - 0.8 * w.y); let ox = vec2f(0.8 * dx.x - 0.6 * dx.y, -0.6 * dx.x - 0.8 * dx.y); let oy = vec2f(0.8 * dy.x - 0.6 * dy.y, -0.6 * dy.x - 0.8 * dy.y);
  let kind = noise(w * 0.19 + 31.0) * 0.6 + noise(w * 0.83 + 7.0) * 0.4;
  let a = leafed(w, dx, dy, 0.42); let b = leafed(over + 0.37, ox, oy, 0.33);
  var c = mix(a, b, smoothstep(0.42, 0.58, kind + 0.25 * (b.g - a.g) / max(a.g + b.g, 0.02)));
  // (what fell in autumn fills the gaps between those with more of them)
  let full = frame.tint.w; c = mix(c, max(max(a, b), 0.8 * leafed(over * 1.13 + 0.71, ox * 1.13, oy * 1.13, 0.42)), 0.85 * full);
  // drifts are pale and dry, thin places dark and rotten; and from one tree to the next the leaves are others
  let deep_ = noise(w * 0.11 + 50.0) * 0.5 + noise(w * 0.47 + 3.0) * 0.32 + noise(w * 1.9) * 0.18;
  c *= vec3f(1.5, 1.47, 1.42) * (0.62 + 0.75 * patch_) * (0.7 + 0.9 * wide.g);
  let tree = noise(w * 0.07 + 90.0); c *= mix(vec3f(1.04, 0.98, 0.88), vec3f(0.93, 1.0, 1.02), smoothstep(0.3, 0.7, tree));
  let near_ = 1.0 - smoothstep(0.012, 0.05, px); let clod = mix(0.5, noise(w * 13.0) * 0.6 + noise(w * 37.0) * 0.4, near_);
  // earth where rain and feet have cleared it, with a leaf here and there left on it
  let bare = smoothstep(0.42, 0.3, deep_ + 0.2 * full + 0.5 * (dot(a, vec3f(0.4, 0.5, 0.1)) - 0.09));
  c = mix(c, mix(vec3f(0.03, 0.023, 0.016), vec3f(0.082, 0.062, 0.043), clod) * (0.75 + 0.5 * wide.g), 0.85 * bare);
  // moss, in cushions, where it is damp: nowhere much, and somewhere always
  let damp = noise(w * 0.09 + 140.0) * 0.55 + noise(w * 0.6 + 21.0) * 0.45;
  let moss = smoothstep(0.62, 0.72, damp - 0.05 * full + 0.16 * (clod - 0.5)) * (1.0 - 0.6 * smoothstep(0.4, 0.6, deep_));
  c = mix(c, mix(vec3f(0.028, 0.042, 0.012), vec3f(0.085, 0.115, 0.032), clod), 0.8 * moss);
  return c;
}
