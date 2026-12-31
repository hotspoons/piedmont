#include "frame.wgsl"
// What a lens spreads round whatever is very bright: the picture made smaller and smaller, and each size laid over the next larger one.
@group(1) @binding(0) var source: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }
/// four looks, each between four dots
fn four(uv: vec2f, by: f32) -> vec3f {
  let one = by / vec2f(textureDimensions(source));
  return 0.25 * (textureSampleLevel(source, held, uv + one, 0.0).rgb + textureSampleLevel(source, held, uv - one, 0.0).rgb + textureSampleLevel(source, held, uv + vec2f(one.x, -one.y), 0.0).rgb + textureSampleLevel(source, held, uv + vec2f(-one.x, one.y), 0.0).rgb);
}
/// only what is brighter than most things ever are, with a soft beginning
@fragment fn first(@builtin(position) p: vec4f) -> @location(0) vec4f {
  // (a quarter as wide: `first` takes sixteen dots together)
  let c = min(max(four(p.xy * 4.0 / vec2f(textureDimensions(source)), 1.0), vec3f(0)), vec3f(7));
  let most = max(c.r, max(c.g, c.b));
  let soft = clamp(most - 1.2 + 0.9, 0.0, 1.8);
  return vec4f(c * max(soft * soft / 3.6, most - 1.2) / max(most, 1e-4), 1);
}
/// A window or a lamp at night is hundreds of times as bright as what stands round it, and drawn as a few times: the picture stops at white. Spread over a hundred metres of water that is nothing, so here it has more of what it has.
fn as_lamp(c: vec3f) -> vec3f { let most = max(c.r, max(c.g, c.b)); return min(max(c, vec3f(0)) * (1.0 + 9.0 * frame.lamp.w * smoothstep(0.08, 0.5, most)), vec3f(24)); }
/// all of it a quarter as wide, for what mirrors it roughly (water.wgsl)
@fragment fn quarter(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let one = 1.0 / vec2f(textureDimensions(source)); let uv = p.xy * 4.0 * one; var c = vec3f(0);
  for (var i = 0; i < 4; i++) { let t = textureSampleLevel(source, held, uv + one * (vec2f(f32(i & 1), f32(i >> 1u)) * 2.0 - 1.0), 0.0);
    // (a star is no lamp, and is lost among the waves: stars.wgsl marks its dots)
    c += 0.25 * mix(as_lamp(t.rgb), clamp(t.rgb, vec3f(0), vec3f(0.02)), clamp((t.a - 1.0) * 4.0, 0.0, 1.0)); }
  return vec4f(c, 1);
}
@fragment fn less(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(four(p.xy * 2.0 / vec2f(textureDimensions(source)), 1.0), 1); }
/// nine dots of the smaller one, the near ones more; laid over what is there
@fragment fn more(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let uv = p.xy * 0.5 / vec2f(textureDimensions(source));
  return vec4f(four(uv, 0.75), 0.6);
}
