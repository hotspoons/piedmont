//! Vehicles made here and written as real .glb files, for tests and to try things with: a car, a motorcycle, a trike with
//! one wheel in front and one with two, a lorry; as a tidy maker would hand them over, and as people do.
use serde_json::{json, Value};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Sort { Car, Motorcycle, TrikeOneAhead, TrikeTwoAhead, Lorry }
pub const SORTS: [Sort; 5] = [Sort::Car, Sort::Motorcycle, Sort::TrikeOneAhead, Sort::TrikeTwoAhead, Sort::Lorry];
/// `named`: its parts say what they are; `unit`: how many of the file's are a metre; `z_up`: it lies on its back in the file; `one`: all of it is one mesh with one name
#[derive(Clone, Copy, Debug)]
pub struct Way { pub named: bool, pub unit: f64, pub z_up: bool, pub one: bool }
impl Default for Way { fn default() -> Way { Way { named: true, unit: 1.0, z_up: false, one: false } } }

type P = [f64; 3];
/// corners, and which way each faces: x ahead, y up, z right, m
#[derive(Clone, Default)]
struct Shape { at: Vec<P>, n: Vec<P>, idx: Vec<u32> }
impl Shape {
    fn quad(&mut self, q: [P; 4]) {
        let (a, b) = ([0, 1, 2].map(|k| q[1][k] - q[0][k]), [0, 1, 2].map(|k| q[2][k] - q[0][k]));
        let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let l = n.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-12);
        let f = self.at.len() as u32;
        self.at.extend(q);
        self.n.extend([n.map(|v| v / l); 4]);
        self.idx.extend([f, f + 1, f + 2, f, f + 2, f + 3])
    }
    /// a block whose upper face is drawn in by `front`, `back` and `side`
    fn block(mut self, lo: P, hi: P, [front, back, side]: P) -> Shape {
        let c = |x: bool, y: bool, z: bool| [if x { hi[0] - if y { front } else { 0.0 } } else { lo[0] + if y { back } else { 0.0 } }, if y { hi[1] } else { lo[1] }, if z { hi[2] - if y { side } else { 0.0 } } else { lo[2] + if y { side } else { 0.0 } }];
        let (f, t) = (false, true);
        for q in [[c(f, t, f), c(f, t, t), c(t, t, t), c(t, t, f)], [c(f, f, f), c(t, f, f), c(t, f, t), c(f, f, t)], [c(t, f, f), c(t, t, f), c(t, t, t), c(t, f, t)], [c(f, f, f), c(f, f, t), c(f, t, t), c(f, t, f)], [c(f, f, t), c(t, f, t), c(t, t, t), c(f, t, t)], [c(f, f, f), c(f, t, f), c(t, t, f), c(t, f, f)]] { self.quad(q) }
        self
    }
    fn cube(self, lo: P, hi: P) -> Shape { self.block(lo, hi, [0.0; 3]) }
    /// a ring about an axle across the vehicle, from one half-width to another and from `r0` out to `r1`
    fn ring(mut self, [x, y, z]: P, r0: f64, r1: f64, half: f64) -> Shape {
        const N: usize = 36;
        let on = |k: usize, r: f64, w: f64| { let a = k as f64 / N as f64 * std::f64::consts::TAU; [x + a.cos() * r, y + a.sin() * r, z + w] };
        for k in 0..N { let j = (k + 1) % N; for [(r, w), (s, v)] in [[(r1, -half), (r1, half)], [(r1, half), (r0, half)], [(r0, half), (r0, -half)], [(r0, -half), (r1, -half)]] { self.quad([on(k, r, w), on(j, r, w), on(j, s, v), on(k, s, v)]) } }
        self
    }
    fn joined(mut self, o: &Shape) -> Shape { let f = self.at.len() as u32; self.at.extend(&o.at); self.n.extend(&o.n); self.idx.extend(o.idx.iter().map(|i| i + f)); self }
}
struct Bit { name: String, look: &'static str, shape: Shape, at: P }
fn wheel(out: &mut Vec<Bit>, name: &str, at: P, r: f64, w: f64) {
    let o = [0.0; 3];
    let mut rim = Shape::default().ring(o, r * 0.56, r * 0.68, w * 0.46).ring(o, 0.0, r * 0.14, w * 0.3);
    for k in 0..5 {
        let (s, c) = (f64::from(k) / 5.0 * std::f64::consts::TAU).sin_cos();
        let b = Shape::default().cube([0.0, -r * 0.06, w * 0.1 * at[2].signum()], [r * 0.6, r * 0.06, w * 0.1 * at[2].signum() + w * 0.12]);
        let turn = |p: &P| [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
        rim = rim.joined(&Shape { at: b.at.iter().map(turn).collect(), n: b.n.iter().map(turn).collect(), idx: b.idx })
    }
    out.push(Bit { name: format!("Tyre_{name}"), look: "Rubber", shape: Shape::default().ring(o, r * 0.68, r, w / 2.0), at });
    out.push(Bit { name: format!("Rim_{name}"), look: "Alloy", shape: rim, at });
}
fn bits(sort: Sort) -> Vec<Bit> {
    let mut o = vec![];
    let mut put = |name: &str, look, shape| o.push(Bit { name: name.into(), look, shape, at: [0.0; 3] });
    let s = Shape::default;
    match sort {
        Sort::Car => {
            put("Body", "CarPaint", s().cube([-0.95, 0.24, -0.88], [0.98, 0.62, 0.88]).block([-2.05, 0.6, -0.88], [2.2, 0.92, 0.88], [0.25, 0.1, 0.08]).cube([-2.05, 0.3, -0.62], [-0.9, 0.62, 0.62]).cube([0.9, 0.3, -0.62], [2.2, 0.62, 0.62]).block([-1.0, 1.32, -0.6], [0.3, 1.36, 0.6], [0.02, 0.02, 0.02]));
            put("Windows", "Glass", s().block([-1.55, 0.92, -0.78], [0.95, 1.33, 0.78], [0.68, 0.5, 0.17]));
            for z in [-0.62, 0.62] {
                put("Headlight", "HeadlightGlass", s().cube([2.12, 0.66, z - 0.16], [2.215, 0.78, z + 0.16]));
                put("Taillight", "TaillightRed", s().cube([-2.065, 0.7, z - 0.18], [-2.0, 0.82, z + 0.18]));
                for (x, w) in [(2.12, 0.2), (-2.065, 0.22)] { put(if z < 0.0 { "Indicator_L" } else { "Indicator_R" }, "Orange", s().cube([x, 0.68, z + z.signum() * w - 0.03], [x + 0.08, 0.76, z + z.signum() * w + 0.03])) }
            }
            put("NumberPlate", "Plate", s().cube([-2.07, 0.5, -0.26], [-2.04, 0.61, 0.26]));
            for (n, x, z) in [("FL", 1.35, -0.78), ("FR", 1.35, 0.78), ("RL", -1.35, -0.78), ("RR", -1.35, 0.78)] { wheel(&mut o, n, [x, 0.33, z], 0.33, 0.22) }
        }
        Sort::Motorcycle => {
            put("Frame", "Metal", s().cube([-0.42, 0.34, -0.12], [0.38, 0.62, 0.12]).cube([-0.72, 0.29, -0.13], [-0.3, 0.34, -0.1]).cube([-0.72, 0.29, 0.1], [-0.3, 0.34, 0.13]));
            put("Tank", "Paint", s().block([-0.12, 0.62, -0.14], [0.42, 0.92, 0.14], [0.1, 0.14, 0.05]).block([-0.92, 0.72, -0.1], [-0.6, 0.86, 0.1], [0.0, 0.1, 0.03]));
            put("Seat", "Leather", s().cube([-0.75, 0.74, -0.13], [-0.1, 0.82, 0.13]));
            put("Fork", "Metal", s().cube([0.62, 0.3, -0.12], [0.67, 0.9, -0.09]).cube([0.62, 0.3, 0.09], [0.67, 0.9, 0.12]));
            put("Handlebar", "Metal", s().cube([0.46, 0.98, -0.38], [0.5, 1.02, 0.38]));
            put("Headlight", "HeadlightGlass", s().cube([0.66, 0.78, -0.09], [0.74, 0.93, 0.09]));
            put("Taillight", "TaillightRed", s().cube([-0.95, 0.74, -0.06], [-0.9, 0.8, 0.06]));
            wheel(&mut o, "Front", [0.72, 0.31, 0.0], 0.31, 0.12);
            wheel(&mut o, "Rear", [-0.7, 0.31, 0.0], 0.31, 0.17);
        }
        Sort::TrikeOneAhead | Sort::TrikeTwoAhead => {
            let two = sort == Sort::TrikeTwoAhead;
            put("Body", "Paint", if two { s().block([-0.6, 0.3, -0.33], [0.95, 0.62, 0.33], [0.4, 0.1, 0.06]).block([-0.62, 0.6, -0.25], [-0.2, 0.95, 0.25], [0.2, 0.0, 0.05]) } else { s().block([-0.75, 0.3, -0.36], [0.55, 0.66, 0.36], [0.2, 0.05, 0.05]).block([-0.75, 0.66, -0.36], [-0.35, 1.0, 0.36], [0.2, 0.0, 0.05]) });
            put("Handlebar", "Metal", s().cube([0.36, 0.9, -0.34], [0.4, 0.94, 0.34]).cube([0.36, 0.6, -0.03], [0.4, 0.92, 0.03]));
            put("Headlight", "HeadlightGlass", s().cube([if two { 0.86 } else { 0.5 }, 0.46, -0.1], [if two { 0.96 } else { 0.57 }, 0.58, 0.1]));
            put("Taillight", "TaillightRed", s().cube([-0.78, 0.7, -0.2], [-0.74, 0.76, 0.2]));
            if two { wheel(&mut o, "FL", [0.62, 0.27, -0.6], 0.27, 0.16); wheel(&mut o, "FR", [0.62, 0.27, 0.6], 0.27, 0.16); wheel(&mut o, "Rear", [-0.9, 0.3, 0.0], 0.3, 0.2) } else { wheel(&mut o, "Front", [0.88, 0.27, 0.0], 0.27, 0.12); wheel(&mut o, "RL", [-0.6, 0.27, -0.52], 0.27, 0.16); wheel(&mut o, "RR", [-0.6, 0.27, 0.52], 0.27, 0.16) }
        }
        Sort::Lorry => {
            put("Cab", "Paint", s().block([2.2, 0.75, -1.22], [4.2, 2.0, 1.22], [0.05, 0.0, 0.0]).block([2.2, 2.72, -1.2], [4.0, 2.9, 1.2], [0.1, 0.0, 0.05]).cube([2.2, 2.0, -1.22], [2.75, 2.74, 1.22]));
            put("Windscreen", "Glass", s().block([2.75, 2.0, -1.2], [4.15, 2.72, 1.2], [0.14, 0.0, 0.02]));
            put("Chassis", "Metal", s().cube([-4.0, 0.72, -0.42], [2.3, 1.05, 0.42]));
            put("Box", "White", s().cube([-4.1, 1.08, -1.25], [2.05, 3.5, 1.25]));
            for z in [-0.95, 0.95] { put("Headlight", "HeadlightGlass", s().cube([4.15, 0.95, z - 0.16], [4.22, 1.12, z + 0.16])); put("Taillight", "TaillightRed", s().cube([-4.14, 0.92, z - 0.2], [-4.08, 1.05, z + 0.2])) }
            for z in [-1.0, 1.0] { wheel(&mut o, if z < 0.0 { "FL" } else { "FR" }, [2.95, 0.5, z], 0.5, 0.3); for (k, x) in [-1.6, -2.95].into_iter().enumerate() { for i in [0.78, 1.1] { wheel(&mut o, &format!("R{}{k}", if z < 0.0 { "L" } else { "R" }), [x, 0.5, z * i], 0.5, 0.28) } } }
        }
    }
    o
}
/// colour, metal, roughness, glow, and how much of it covers
fn look(name: &str) -> Value {
    let (c, metal, rough, glow, a): (P, f64, f64, P, f64) = match name { "CarPaint" | "Paint" => ([0.42, 0.02, 0.03], 0.0, 0.32, [0.0; 3], 1.0), "Glass" => ([0.02, 0.03, 0.035], 0.0, 0.05, [0.0; 3], 0.55), "HeadlightGlass" => ([0.8, 0.82, 0.85], 0.1, 0.1, [0.6, 0.6, 0.55], 1.0), "TaillightRed" => ([0.45, 0.01, 0.01], 0.0, 0.2, [0.3, 0.0, 0.0], 1.0), "Orange" => ([0.7, 0.22, 0.01], 0.0, 0.25, [0.0; 3], 1.0), "Rubber" => ([0.018, 0.018, 0.018], 0.0, 0.9, [0.0; 3], 1.0), "Alloy" => ([0.72, 0.73, 0.75], 1.0, 0.28, [0.0; 3], 1.0), "Metal" => ([0.18, 0.18, 0.19], 0.8, 0.5, [0.0; 3], 1.0), "Leather" => ([0.03, 0.022, 0.018], 0.0, 0.7, [0.0; 3], 1.0), _ => ([0.75, 0.75, 0.73], 0.0, 0.55, [0.0; 3], 1.0) };
    let mut m = json!({ "name": name, "pbrMetallicRoughness": { "baseColorFactor": [c[0], c[1], c[2], a], "metallicFactor": metal, "roughnessFactor": rough }, "emissiveFactor": glow });
    if a < 1.0 { m["alphaMode"] = json!("BLEND") }
    m
}
pub fn glb(sort: Sort, way: Way) -> Vec<u8> {
    let bits = bits(sort);
    let mut looks: Vec<&str> = vec![];
    for b in &bits { if !looks.contains(&b.look) { looks.push(b.look) } }
    let (mut bin, mut views, mut lists): (Vec<u8>, Vec<Value>, Vec<Value>) = (vec![], vec![], vec![]);
    // glTF: right is -x, up is y, ahead is z; or lying on its back
    let axes = |p: P| { let q = [-p[2], p[1], p[0]]; if way.z_up { [q[0], -q[2], q[1]] } else { q } };
    let mut list = |b: Vec<u8>, kind: &str, code: u32, n: usize| { while bin.len() % 4 != 0 { bin.push(0) } views.push(json!({ "buffer": 0, "byteOffset": bin.len(), "byteLength": b.len() })); bin.extend(b); lists.push(json!({ "bufferView": views.len() - 1, "componentType": code, "count": n, "type": kind })); lists.len() - 1 };
    let mut mesh = |s: &Shape, look: usize| {
        let put = |v: &[P], k: f64| v.iter().flat_map(|p| axes(*p).map(|v| ((v * k) as f32).to_le_bytes())).flatten().collect::<Vec<u8>>();
        json!({ "attributes": { "POSITION": list(put(&s.at, way.unit), "VEC3", 5126, s.at.len()), "NORMAL": list(put(&s.n, 1.0), "VEC3", 5126, s.n.len()) }, "indices": list(s.idx.iter().flat_map(|i| i.to_le_bytes()).collect(), "SCALAR", 5125, s.idx.len()), "material": look })
    };
    let of = |l: &str| looks.iter().position(|k| *k == l).unwrap();
    let moved = |b: &Bit| Shape { at: b.shape.at.iter().map(|p| [0, 1, 2].map(|k| p[k] + b.at[k])).collect(), n: b.shape.n.clone(), idx: b.shape.idx.clone() };
    let (nodes, meshes): (Vec<Value>, Vec<Value>) = if way.one {
        let prims: Vec<Value> = looks.iter().enumerate().map(|(k, l)| mesh(&bits.iter().filter(|b| b.look == *l).fold(Shape::default(), |s, b| s.joined(&moved(b))), k)).collect();
        (vec![json!({ "name": "geometry_0", "mesh": 0 })], vec![json!({ "primitives": prims })])
    } else {
        bits.iter().enumerate().map(|(i, b)| { let mut n = json!({ "mesh": i, "translation": axes(b.at).map(|v| v * way.unit) }); n["name"] = if way.named { json!(b.name) } else { json!(format!("Object.{i:03}")) }; (n, json!({ "primitives": [mesh(&b.shape, of(b.look))] })) }).unzip()
    };
    let table = json!({ "asset": { "version": "2.0" }, "scene": 0, "scenes": [{ "nodes": (0..nodes.len()).collect::<Vec<_>>() }], "nodes": nodes, "meshes": meshes, "materials": looks.iter().enumerate().map(|(i, l)| { let mut m = look(l); if !way.named { m["name"] = json!(format!("Material.{i:03}")) } m }).collect::<Vec<_>>(), "accessors": lists, "bufferViews": views, "buffers": [{ "byteLength": bin.len() }] });
    whole(&table, &bin)
}
/// a .glb of a table and its bytes
pub fn whole(table: &Value, bin: &[u8]) -> Vec<u8> {
    let (mut t, mut b) = (table.to_string().into_bytes(), bin.to_vec());
    while t.len() % 4 != 0 { t.push(b' ') }
    while b.len() % 4 != 0 { b.push(0) }
    let mut o = b"glTF".to_vec();
    for v in [2, (28 + t.len() + b.len()) as u32, t.len() as u32, 0x4e4f_534a] { o.extend(v.to_le_bytes()) }
    o.extend(t);
    for v in [b.len() as u32, 0x004e_4942] { o.extend(v.to_le_bytes()) }
    o.extend(b);
    o
}
