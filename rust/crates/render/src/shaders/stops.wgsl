/// how wide the small picture is
const MAP_W = 256.0;
/// brightness in stops, held inside what a neighbourhood can be: the sun's disc is not one
fn stops(c: vec3f) -> f32 { return clamp(log2(max(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1e-5)), -10.0, 3.0); }
