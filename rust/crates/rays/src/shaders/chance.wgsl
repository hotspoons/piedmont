// Numbers nobody could have guessed, and directions out of them.
var<private> dice: u32 = 0u;
/// the dot, and how many numbers it has had
var<private> dot_id: u32 = 0u;
var<private> had: u32 = 0u;
/// the parts after the point of the roots of the first primes, as parts of 2^32
var<private> steps: array<u32, 32> = array(1779033703u, 3144134277u, 1013904242u, 2773480762u, 1359893119u, 2600822924u, 528734635u, 1541459225u, 3418070365u, 1654270250u, 2438529370u, 355462360u, 1731405415u, 2394180231u, 3675008525u, 1203062813u, 2925498710u, 3479995859u, 796084093u, 1830299338u, 2336478295u, 3814765974u, 474308610u, 1863934769u, 3645816497u, 214214161u, 639484402u, 1477814206u, 1891102055u, 2706455657u, 1157183029u, 1913507325u);
fn mixed(v: u32) -> u32 { let s = v * 747796405u + 2891336453u; let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
/// A number from 0 to 1. The first of a path go in even steps from one picture to the next, from another beginning in every dot, so that they fill what there is to
/// fill sooner than chance does; the rest nobody could have guessed (PCG, O'Neill 2014).
fn roll() -> f32 {
  let k = had; had++;
  if (k < 32u) { return f32((mixed(dot_id ^ mixed(k)) + told.seed * steps[k]) >> 8u) / 16777216.0; }
  dice = dice * 747796405u + 2891336453u; let w = ((dice >> ((dice >> 28u) + 4u)) ^ dice) * 277803737u; return f32(((w >> 22u) ^ w) >> 8u) / 16777216.0;
}
/// one nobody could have guessed, that takes none of the even ones: for what is asked now more and now less often
fn chance_() -> f32 { dice = dice * 747796405u + 2891336453u; let w = ((dice >> ((dice >> 28u) + 4u)) ^ dice) * 277803737u; return f32(((w >> 22u) ^ w) >> 8u) / 16777216.0; }
/// two directions beside `n`, at right angles (Duff and others 2017)
fn beside(n: vec3f) -> mat3x3f { let s = select(-1.0, 1.0, n.z >= 0.0); let a = -1.0 / (s + n.z); let b = n.x * n.y * a; return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n); }
fn round_disc() -> vec2f { let r = sqrt(roll()); let a = 2.0 * PI * roll(); return r * vec2f(cos(a), sin(a)); }
fn over(n: vec3f) -> vec3f { let q = round_disc(); return normalize(beside(n) * vec3f(q, sqrt(max(1.0 - dot(q, q), 0.0)))); }
