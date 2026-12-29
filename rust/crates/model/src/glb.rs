//! Reads a .glb (`rig/glbtree.ts` and `glb.ts`). What the file says it holds is counted from its own table before
//! anything is read by it, every place it names is looked for inside the file, and an address to somewhere else is a
//! reason to refuse it.
use crate::{shape::{mirrors, times, turned_out, Node, Prim, Tree, M, ONE, V}, Pace};
use serde_json::Value;
use std::collections::HashMap;

/// What a file may hold. The web game allows a tenth of the triangles: it draws all of them, and here the coarser copies do.
#[derive(Clone, Copy, Debug)]
pub struct Limits { pub bytes: usize, pub table: usize, pub triangles: usize, pub corners: usize, pub nodes: usize, pub meshes: usize, pub materials: usize, pub images: usize, /** dots a side of a picture: a small file can say it is enormous */ pub side: u32 }
impl Default for Limits { fn default() -> Limits { Limits { bytes: 256 << 20, table: 16 << 20, triangles: 2_000_000, corners: 6_000_000, nodes: 8000, meshes: 4000, materials: 256, images: 96, side: 8192 } } }

/// A place in one of the pictures. `scale`, `turn`, `by`: how the picture is laid (KHR_texture_transform)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lies { pub image: usize, pub set: u8, pub by: [f32; 2], pub scale: [f32; 2], pub turn: f32 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cover { Whole, /** in holes, below so much of 255 */ Holes(u8), /** seen through */ Clear }
/// A material as glTF has it, in linear light. `clear`: how much light comes through it (KHR_materials_transmission)
#[derive(Clone, Debug)]
pub struct Material { pub name: String, pub colour: [f32; 4], pub metal: f32, pub rough: f32, pub glow: [f32; 3], pub bumps: f32, pub coat: f32, pub clear: f32, pub cover: Cover, pub both_sides: bool, pub base: Option<Lies>, pub how: Option<Lies>, pub normal: Option<Lies>, pub shade: Option<Lies>, pub glows: Option<Lies> }
impl Material { pub fn plain() -> Material { Material { name: String::new(), colour: [1.0; 4], metal: 0.0, rough: 0.6, glow: [0.0; 3], bumps: 1.0, coat: 0.0, clear: 0.0, cover: Cover::Whole, both_sides: false, base: None, how: None, normal: None, shade: None, glows: None } } }
/// `images`: a picture's bytes as they are in the file, not unpacked; `notes`: what was left out, in words
#[derive(Clone, Debug, Default)]
pub struct File { pub tree: Tree, pub materials: Vec<Material>, pub images: Vec<Vec<u8>>, pub triangles: usize, pub notes: Vec<String> }

const DAMAGED: &str = "The file is damaged";
fn bad<T>(what: &str) -> Result<T, String> { Err(format!("{DAMAGED}: {what}.")) }
fn word(b: &[u8], at: usize) -> Option<u32> { Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?)) }
fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] { v[k].as_array().map_or(&[], Vec::as_slice) }
/// a number of something in the file; null: it says none
fn place(v: &Value, of: usize, what: &str) -> Result<Option<usize>, String> {
    if v.is_null() { return Ok(None) }
    match v.as_u64() { Some(i) if (i as usize) < of => Ok(Some(i as usize)), _ => bad(&format!("it names {what} {v}, and there are {of}")) }
}
fn count(v: &Value, or: usize) -> Result<usize, String> { if v.is_null() { return Ok(or) } v.as_u64().filter(|n| *n < 1 << 40).map_or_else(|| bad(&format!("{v} is no number of bytes")), |n| Ok(n as usize)) }
fn numbers<const N: usize>(v: &Value, or: [f64; N]) -> Result<[f64; N], String> {
    if v.is_null() { return Ok(or) }
    let a = v.as_array().filter(|a| a.len() == N).ok_or_else(|| format!("{DAMAGED}: {N} numbers are wanted."))?;
    let mut o = or;
    for (o, v) in o.iter_mut().zip(a) { *o = v.as_f64().filter(|n| n.abs() < 1e12).ok_or_else(|| format!("{DAMAGED}: something in it is nowhere."))? }
    Ok(o)
}
/// move, turn (x y z w) and stretch as one matrix
pub fn placed(t: V, q: [f64; 4], s: V) -> M {
    let l = q.iter().map(|v| v * v).sum::<f64>().sqrt();
    let [x, y, z, w] = if l > 1e-9 { q.map(|v| v / l) } else { [0.0, 0.0, 0.0, 1.0] };
    [(1.0 - 2.0 * (y * y + z * z)) * s[0], 2.0 * (x * y + z * w) * s[0], 2.0 * (x * z - y * w) * s[0], 0.0,
     2.0 * (x * y - z * w) * s[1], (1.0 - 2.0 * (x * x + z * z)) * s[1], 2.0 * (y * z + x * w) * s[1], 0.0,
     2.0 * (x * z + y * w) * s[2], 2.0 * (y * z - x * w) * s[2], (1.0 - 2.0 * (x * x + y * y)) * s[2], 0.0, t[0], t[1], t[2], 1.0]
}
/// what each node is called in a vehicle file: its name where no other has it, its number otherwise
pub fn called(names: &[&str]) -> Vec<String> {
    let mut times: HashMap<&str, u32> = HashMap::new();
    for n in names { *times.entry(n).or_default() += 1 }
    names.iter().enumerate().map(|(i, n)| if !n.is_empty() && times[n] == 1 && n.chars().count() <= 80 && !n.starts_with('#') { (*n).into() } else { format!("#{i}") }).collect()
}
fn unpack64(s: &str) -> Option<Vec<u8>> {
    let (mut out, mut acc, mut n) = (Vec::with_capacity(s.len() / 4 * 3), 0u32, 0);
    for c in s.bytes() {
        let v = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' | b'-' => 62, b'/' | b'_' => 63, b'=' | b'\n' | b'\r' | b' ' => continue, _ => return None };
        acc = acc << 6 | u32::from(v);
        n += 6;
        if n >= 8 { n -= 8; out.push((acc >> n) as u8); acc &= (1 << n) - 1 }
    }
    Some(out)
}
/// what is written into the table itself; anything else is somewhere else, and nobody goes there
fn inside(uri: &str) -> Result<Vec<u8>, String> {
    let Some((_, d)) = uri.strip_prefix("data:").and_then(|u| u.split_once(";base64,")) else { return Err(format!("The model fetches \"{}\" from elsewhere. Export it as one .glb with everything inside.", uri.chars().filter(|c| !c.is_control()).take(60).collect::<String>())) };
    unpack64(d).ok_or_else(|| format!("{DAMAGED}: what is written into its table cannot be read."))
}

struct Reader<'a> { g: &'a Value, buffers: Vec<std::borrow::Cow<'a, [u8]>>, most: Limits }
impl<'a> Reader<'a> {
    fn view(&self, i: usize) -> Result<(&[u8], usize), String> {
        let v = &list(self.g, "bufferViews")[i];
        let b = &self.buffers[place(&v["buffer"], self.buffers.len(), "buffer")?.unwrap_or(0).min(self.buffers.len().saturating_sub(1))];
        let (from, long, step) = (count(&v["byteOffset"], 0)?, count(&v["byteLength"], 0)?, count(&v["byteStride"], 0)?);
        if step > 252 { return bad("the steps in it are too long") }
        Ok((b.get(from..from + long).ok_or_else(|| "The file is cut short.".to_string())?, step))
    }
    /// the numbers of an accessor, `n` for each of what it counts
    async fn read(&self, i: usize, kinds: &[&str], pace: &Pace) -> Result<(Vec<f32>, usize), String> {
        let a = &list(self.g, "accessors")[i];
        let kind = a["type"].as_str().unwrap_or("");
        if !kinds.contains(&kind) { return bad(&format!("numbers of the kind {kind} stand where they do not belong")) }
        let n = match kind { "SCALAR" => 1, "VEC2" => 2, "VEC3" => 3, "VEC4" => 4, "MAT4" => 16, _ => return bad("it has numbers of no kind that there is") };
        let (many, code) = (count(&a["count"], 0)?, a["componentType"].as_u64().unwrap_or(0));
        let (wide, most) = match code { 5120 => (1, 127.0), 5121 => (1, 255.0), 5122 => (2, 32767.0), 5123 => (2, 65535.0), 5125 => (4, 0.0), 5126 => (4, 0.0), _ => return bad("it has numbers of no kind that there is") };
        if many > self.most.corners { return Err(format!("The model has a list of {many} corners; the most is {}.", self.most.corners)) }
        if !a["sparse"].is_null() { return Err("Some of the model is written down as changes to something else (sparse accessors), which is not read here. Export it again without them.".into()) }
        let mut out = Vec::with_capacity(many * n);
        let Some(v) = place(&a["bufferView"], list(self.g, "bufferViews").len(), "view")? else { out.resize(many * n, 0.0); return Ok((out, n)) };
        let ((raw, step), from) = (self.view(v)?, count(&a["byteOffset"], 0)?);
        let step = if step > 0 { step } else { n * wide };
        if many > 0 && from + (many - 1) * step + n * wide > raw.len() { return Err("The file is cut short.".into()) }
        let k = if a["normalized"] == true && most > 0.0 { 1.0 / most } else { 1.0f32 };
        for i in 0..many {
            let at = from + i * step;
            for c in 0..n {
                let b = &raw[at + c * wide..];
                out.push(match code { 5126 => f32::from_le_bytes([b[0], b[1], b[2], b[3]]), 5125 => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32, 5123 => f32::from(u16::from_le_bytes([b[0], b[1]])) * k, 5122 => (f32::from(i16::from_le_bytes([b[0], b[1]])) * k).max(if k < 1.0 { -1.0 } else { f32::MIN }), 5121 => f32::from(b[0]) * k, _ => (f32::from(b[0] as i8) * k).max(if k < 1.0 { -1.0 } else { f32::MIN }) });
            }
            if i % 4096 == 4095 { pace.did(4096).await }
        }
        Ok((out, n))
    }
    /// the same of whole numbers: a float has only 24 bits
    async fn whole(&self, i: usize, below: usize, pace: &Pace) -> Result<Vec<u32>, String> {
        let a = &list(self.g, "accessors")[i];
        let (many, wide) = (count(&a["count"], 0)?, match a["componentType"].as_u64() { Some(5121) => 1, Some(5123) => 2, Some(5125) => 4, _ => return bad("its triangles are written in no numbers that there are") });
        if a["type"] != "SCALAR" { return bad("its triangles are no list of corners") }
        if many > self.most.triangles * 3 { return Err(format!("The model has {} triangles in one mesh; the most is {}.", many / 3, self.most.triangles)) }
        if !a["sparse"].is_null() { return Err("Some of the model is written down as changes to something else (sparse accessors), which is not read here. Export it again without them.".into()) }
        let Some(v) = place(&a["bufferView"], list(self.g, "bufferViews").len(), "view")? else { return bad("its triangles are nowhere") };
        let ((raw, step), from) = (self.view(v)?, count(&a["byteOffset"], 0)?);
        let step = if step > 0 { step } else { wide };
        if many > 0 && from + (many - 1) * step + wide > raw.len() { return Err("The file is cut short.".into()) }
        let mut out = Vec::with_capacity(many);
        for i in 0..many {
            let b = &raw[from + i * step..];
            let c = match wide { 1 => u32::from(b[0]), 2 => u32::from(u16::from_le_bytes([b[0], b[1]])), _ => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) };
            if c as usize >= below { return bad(&format!("a triangle has corner {c} of {below}")) }
            out.push(c);
            if i % 8192 == 8191 { pace.did(8192).await }
        }
        Ok(out)
    }
}
fn trios<const N: usize>(v: &[f32]) -> Vec<[f32; N]> { v.chunks_exact(N).map(|c| c.try_into().unwrap()).collect() }

/// The table of a file and what comes after it, if it is a .glb that can be read here at all.
fn open(bytes: &[u8], most: &Limits) -> Result<(Value, usize), String> {
    let mb = |n: usize| (n as f64 / 1048576.0 * 10.0).round() / 10.0;
    if bytes.len() > most.bytes { return Err(format!("The model is {} MB; the most is {} MB.", mb(bytes.len()), mb(most.bytes))) }
    if bytes.len() < 20 || word(bytes, 0) != Some(0x4654_6c67) { return Err("This is not a .glb file. In Blender: File, Export, glTF 2.0, format glTF Binary.".into()) }
    if word(bytes, 4) != Some(2) { return Err("This is an old .glb: export it again as glTF 2.0.".into()) }
    let long = word(bytes, 12).unwrap_or(0) as usize;
    if word(bytes, 16) != Some(0x4e4f_534a) || long > bytes.len() - 20 { return Err("The file is cut short.".into()) }
    if long > most.table { return Err(format!("The table of the model is {} MB; the most is {} MB.", mb(long), mb(most.table))) }
    let g: Value = serde_json::from_slice(&bytes[20..20 + long]).map_err(|_| format!("{DAMAGED}: its table cannot be read."))?;
    if !g.is_object() { return bad("its table is empty") }
    Ok((g, 20 + long))
}
fn material(g: &Value, m: &Value, images: usize, notes: &mut Vec<String>) -> Result<Material, String> {
    let f = |v: &Value, or: f64| v.as_f64().filter(|v| v.is_finite()).unwrap_or(or) as f32;
    let mut lies = |t: &Value| -> Result<Option<Lies>, String> {
        let Some(i) = place(&t["index"], list(g, "textures").len(), "texture")? else { return Ok(None) };
        let tex = &list(g, "textures")[i];
        let webp = &tex["extensions"]["EXT_texture_webp"]["source"];
        let Some(image) = place(if webp.is_null() { &tex["source"] } else { webp }, images, "picture")? else {
            let said = "A picture of it is of a kind that is not read here, and is left out: use PNG, JPEG or WebP.".to_string();
            if !notes.contains(&said) { notes.push(said) }
            return Ok(None)
        };
        let k = &t["extensions"]["KHR_texture_transform"];
        let two = |v: &Value, or: [f64; 2]| numbers(v, or).map(|v| v.map(|v| v as f32));
        Ok(Some(Lies { image, set: k["texCoord"].as_u64().or(t["texCoord"].as_u64()).unwrap_or(0).min(9) as u8, by: two(&k["offset"], [0.0; 2])?, scale: two(&k["scale"], [1.0; 2])?, turn: f(&k["rotation"], 0.0) }))
    };
    let (p, e) = (&m["pbrMetallicRoughness"], &m["extensions"]);
    let old = &e["KHR_materials_pbrSpecularGlossiness"];
    let shines = f(&e["KHR_materials_emissive_strength"]["emissiveStrength"], 1.0).clamp(0.0, 1000.0);
    let clear = f(&e["KHR_materials_transmission"]["transmissionFactor"], 0.0).clamp(0.0, 1.0);
    let mut o = Material {
        name: m["name"].as_str().unwrap_or("").chars().take(200).collect(), colour: numbers(&p["baseColorFactor"], [1.0; 4])?.map(|v| v.clamp(0.0, 1.0) as f32), metal: f(&p["metallicFactor"], 1.0).clamp(0.0, 1.0), rough: f(&p["roughnessFactor"], 1.0).clamp(0.0, 1.0),
        glow: numbers(&m["emissiveFactor"], [0.0; 3])?.map(|v| v.clamp(0.0, 1.0) as f32 * shines), bumps: f(&m["normalTexture"]["scale"], 1.0).clamp(-8.0, 8.0), coat: f(&e["KHR_materials_clearcoat"]["clearcoatFactor"], 0.0).clamp(0.0, 1.0), clear,
        cover: match m["alphaMode"].as_str() { Some("BLEND") => Cover::Clear, Some("MASK") => Cover::Holes((f(&m["alphaCutoff"], 0.5).clamp(0.0, 1.0) * 255.0) as u8), _ => Cover::Whole },
        both_sides: m["doubleSided"] == true, base: lies(&p["baseColorTexture"])?, how: lies(&p["metallicRoughnessTexture"])?, normal: lies(&m["normalTexture"])?, shade: lies(&m["occlusionTexture"])?, glows: lies(&m["emissiveTexture"])?,
    };
    // (an older way to say it: its colour, and how smooth it is)
    if p.is_null() && old.is_object() { (o.colour, o.metal, o.rough, o.base) = (numbers(&old["diffuseFactor"], [1.0; 4])?.map(|v| v.clamp(0.0, 1.0) as f32), 0.0, 1.0 - f(&old["glossinessFactor"], 1.0).clamp(0.0, 1.0), lies(&old["diffuseTexture"])?) }
    // what lets light through and does not say how much it covers
    if clear > 0.3 && o.cover == Cover::Whole { o.cover = Cover::Clear; o.colour[3] *= 1.0 - 0.85 * clear }
    Ok(o)
}

/// Extensions a file may insist on, and nothing is lost of what is drawn, or as good as nothing.
const KNOWN: [&str; 14] = ["KHR_materials_unlit", "KHR_materials_clearcoat", "KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_ior", "KHR_materials_specular", "KHR_materials_sheen", "KHR_materials_emissive_strength", "KHR_materials_pbrSpecularGlossiness", "KHR_texture_transform", "KHR_mesh_quantization", "KHR_lights_punctual", "EXT_mesh_gpu_instancing", "EXT_texture_webp"];
/// deeper than this nothing hangs on anything
const DEEP: usize = 200;
const PACKED: &str = "The triangles of this model are packed";

pub async fn read(bytes: &[u8], most: &Limits, pace: &Pace) -> Result<File, String> {
    let (g, end) = open(bytes, most)?;
    let g = &g;
    let mut out = File::default();
    for x in list(g, "extensionsRequired").iter().filter_map(Value::as_str) {
        match x {
            "KHR_draco_mesh_compression" => return Err(format!("{PACKED} (Draco), and are not unpacked here. Export it again without compression.")),
            "EXT_meshopt_compression" | "KHR_meshopt_compression" => return Err(format!("{PACKED} (meshopt), and are not unpacked here. Export it again without compression.")),
            "KHR_texture_basisu" => out.notes.push("Its pictures are packed (KTX2), and are left out: it is drawn in its plain colours. Use PNG, JPEG or WebP.".into()),
            x if KNOWN.contains(&x) => {}
            x => out.notes.push(format!("It uses something that is not known here ({}): it may not look as it should.", x.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(60).collect::<String>())),
        }
    }
    let over = |n: usize, is: usize, what: &str| if n > is { Err(format!("The model has {n} {what}; the most is {is}.")) } else { Ok(()) };
    let (nodes, meshes, accessors) = (list(g, "nodes"), list(g, "meshes"), list(g, "accessors"));
    over(nodes.len(), most.nodes, "nodes")?;
    over(meshes.len(), most.meshes, "meshes")?;
    over(list(g, "images").len(), most.images, "pictures")?;
    over(list(g, "materials").len(), most.materials, "materials")?;
    /* ---- the bytes ---- */
    let bin: &[u8] = match (word(bytes, end), word(bytes, end + 4)) { (Some(n), Some(0x004e_4942)) => bytes.get(end + 8..end + 8 + n as usize).ok_or("The file is cut short.")?, _ => &[] };
    let mut r = Reader { g, buffers: vec![], most: *most };
    for (i, b) in list(g, "buffers").iter().enumerate() {
        r.buffers.push(match b["uri"].as_str() { Some(u) => inside(u)?.into(), None if i == 0 => bin.into(), None => return bad("it has bytes that are nowhere") });
        if r.buffers.iter().skip(1).map(|b| b.len()).sum::<usize>() > most.bytes { return bad("it is larger inside than out") }
    }
    if r.buffers.is_empty() { r.buffers.push(bin.into()) }
    for im in list(g, "images") {
        let b = match (im["uri"].as_str(), place(&im["bufferView"], list(g, "bufferViews").len(), "view")?) { (Some(u), _) => inside(u)?, (None, Some(v)) => r.view(v)?.0.to_vec(), _ => vec![] };
        out.images.push(b);
        pace.did(4000).await;
    }
    for m in list(g, "materials") { let m = material(g, m, out.images.len(), &mut out.notes)?; out.tree.materials.push(m.name.clone()); out.materials.push(m) }
    /* ---- the triangles, each mesh once ---- */
    let (mut made, mut corners): (Vec<Vec<(usize, Option<[usize; 2]>)>>, usize) = (vec![], 0);
    let used: std::collections::HashSet<u64> = nodes.iter().filter_map(|n| n["mesh"].as_u64()).collect();
    for (m, mesh) in meshes.iter().enumerate() {
        let mut own = vec![];
        if !used.contains(&(m as u64)) { made.push(own); continue }
        for p in list(mesh, "primitives") {
            let mode = p["mode"].as_u64().unwrap_or(4);
            if !(4..=6).contains(&mode) { let s = "It has lines or dots, which are left out.".to_string(); if !out.notes.contains(&s) { out.notes.push(s) } continue }
            if !p["extensions"]["KHR_draco_mesh_compression"].is_null() { return Err(format!("{PACKED} (Draco), and are not unpacked here. Export it again without compression.")) }
            let a = &p["attributes"];
            let at = |k: &str| place(&a[k], accessors.len(), "list");
            let Some(pos) = at("POSITION")? else { continue };
            let pos = trios::<3>(&r.read(pos, &["VEC3"], pace).await?.0);
            corners += pos.len();
            over(corners, most.corners, "corners")?;
            if pos.iter().flatten().any(|v| !v.is_finite() || v.abs() > 1e9) { return bad("some of its corners are nowhere") }
            pace.did(pos.len() / 8).await;
            let material = place(&p["material"], out.materials.len(), "material")?;
            let look = material.map(|m| &out.materials[m]);
            // (one set of places on pictures: that of its colours, or of whatever it has)
            let lies = look.and_then(|m| m.base.or(m.normal).or(m.how).or(m.glows));
            let set = lies.map_or(0, |l| l.set);
            let n = match at("NORMAL")? { Some(i) => trios::<3>(&r.read(i, &["VEC3"], pace).await?.0), None => vec![] };
            let uv = match at(&format!("TEXCOORD_{set}"))? { Some(i) => trios::<2>(&r.read(i, &["VEC2"], pace).await?.0), None => vec![] };
            let tint = match at("COLOR_0")? { Some(i) => { let (v, n) = r.read(i, &["VEC3", "VEC4"], pace).await?; v.chunks_exact(n).map(|c| [0, 1, 2, 3].map(|i| (c.get(i).copied().unwrap_or(1.0).clamp(0.0, 1.0).powf(if i < 3 { 1.0 / 2.2 } else { 1.0 }) * 255.0).round() as u8)).collect() } None => vec![] };
            let same = |l: usize| l == pos.len();
            let mut idx = match place(&p["indices"], accessors.len(), "list")? { Some(i) => r.whole(i, pos.len(), pace).await?, None => (0..pos.len() as u32).collect() };
            if mode > 4 { idx = (2..idx.len()).flat_map(|i| if mode == 6 { [idx[0], idx[i - 1], idx[i]] } else if i % 2 == 0 { [idx[i - 2], idx[i - 1], idx[i]] } else { [idx[i - 1], idx[i - 2], idx[i]] }).collect() }
            idx.truncate(idx.len() / 3 * 3);
            if idx.is_empty() { continue }
            let mut uv = if same(uv.len()) && uv.iter().flatten().all(|v| v.is_finite() && v.abs() < 1e5) { uv } else { vec![] };
            if let Some(l) = lies.filter(|l| (l.by, l.scale, l.turn) != ([0.0; 2], [1.0; 2], 0.0)) {
                let (s, c) = l.turn.sin_cos();
                for u in &mut uv { let q = [u[0] * l.scale[0], u[1] * l.scale[1]]; *u = [c * q[0] + s * q[1] + l.by[0], c * q[1] - s * q[0] + l.by[1]] }
            }
            let bones = match (at("JOINTS_0")?, at("WEIGHTS_0")?) { (Some(j), Some(w)) => Some([j, w]), _ => None };
            let q = Prim { n: if same(n.len()) && n.iter().flatten().all(|v| v.is_finite()) { n } else { vec![] }, tint: if same(tint.len()) { tint } else { vec![] }, uv, at: pos, idx, material };
            own.push((out.tree.prims.len(), bones));
            out.tree.prims.push(q);
        }
        made.push(own)
    }
    /* ---- the nodes, from the top ---- */
    let names: Vec<&str> = nodes.iter().map(|n| n["name"].as_str().unwrap_or("")).collect();
    let refs = called(&names);
    let mut child = vec![false; nodes.len()];
    for n in nodes { for c in list(n, "children") { if let Some(c) = place(c, nodes.len(), "node")? { child[c] = true } } }
    let scene = place(&g["scene"], list(g, "scenes").len(), "scene")?.or((!list(g, "scenes").is_empty()).then_some(0));
    let tops: Vec<usize> = match scene { Some(s) => list(&list(g, "scenes")[s], "nodes").iter().filter_map(|n| place(n, nodes.len(), "node").transpose()).collect::<Result<_, _>>()?, None => (0..nodes.len()).filter(|i| !child[*i]).collect() };
    let mut seen: HashMap<usize, usize> = HashMap::new();
    let mut skinned = vec![];
    let mut to_do: Vec<(usize, Option<usize>, M, usize)> = tops.iter().rev().map(|t| (*t, None, ONE, 0)).collect();
    while let Some((i, up, over_, deep)) = to_do.pop() {
        // (a node that hangs on itself, or on two)
        if deep > DEEP || seen.contains_key(&i) { continue }
        let n = &nodes[i];
        let own = if n["matrix"].is_null() { placed(numbers(&n["translation"], [0.0; 3])?, numbers(&n["rotation"], [0.0, 0.0, 0.0, 1.0])?, numbers(&n["scale"], [1.0; 3])?) } else { numbers(&n["matrix"], ONE)? };
        let (world, at) = (times(&over_, &own), out.tree.nodes.len());
        if world.iter().any(|v| !v.is_finite() || v.abs() > 1e12) { return bad("some of it is nowhere") }
        seen.insert(i, at);
        let mesh = place(&n["mesh"], meshes.len(), "mesh")?;
        let prims: Vec<usize> = mesh.map_or(vec![], |m| made[m].iter().map(|p| p.0).collect());
        let copies = &n["extensions"]["EXT_mesh_gpu_instancing"]["attributes"];
        let bends = !n["skin"].is_null() && mesh.is_some_and(|m| made[m].iter().any(|p| p.1.is_some()));
        out.tree.nodes.push(Node { name_in_file: refs[i].clone(), name: names[i].chars().take(400).collect(), parent: up, world, prims: if copies.is_object() || bends { vec![] } else { prims.clone() } });
        if bends { skinned.push((i, mesh.unwrap())) } else if copies.is_object() {
            let mut of = vec![];
            for (k, kind) in [("TRANSLATION", "VEC3"), ("ROTATION", "VEC4"), ("SCALE", "VEC3")] { of.push(match place(&copies[k], accessors.len(), "list")? { Some(a) => r.read(a, &[kind], pace).await?.0, None => vec![] }) }
            let many = (of[0].len() / 3).max(of[1].len() / 4).max(of[2].len() / 3);
            over(out.tree.nodes.len() + many, most.nodes, "nodes with their copies")?;
            for k in 0..many {
                let get = |l: &[f32], w: usize, or: f64| -> [f64; 4] { std::array::from_fn(|c| if c < w { l.get(k * w + c).map_or(or, |v| f64::from(*v)) } else { 0.0 }) };
                let (t, q, s) = (get(&of[0], 3, 0.0), if of[1].is_empty() { [0.0, 0.0, 0.0, 1.0] } else { get(&of[1], 4, 0.0) }, get(&of[2], 3, 1.0));
                let w = times(&world, &placed([t[0], t[1], t[2]], q, [s[0], s[1], s[2]]));
                if w.iter().any(|v| !v.is_finite() || v.abs() > 1e12) { return bad("some of it is nowhere") }
                out.tree.nodes.push(Node { name_in_file: format!("#{i}:{k}"), name: names[i].chars().take(400).collect(), parent: Some(at), world: w, prims: prims.clone() })
            }
        }
        for c in list(n, "children").iter().rev() { if let Some(c) = place(c, nodes.len(), "node")? { to_do.push((c, Some(at), world, deep + 1)) } }
        pace.did(400).await;
    }
    /* ---- what bends with bones hangs on them: each has the triangles that hold to it, where they are drawn ---- */
    if !skinned.is_empty() { out.notes.push("Parts of it bend with bones. Here each piece goes stiffly with the bone it holds to most.".into()) }
    for (i, mesh) in skinned {
        let Some(skin) = place(&nodes[i]["skin"], list(g, "skins").len(), "skin")? else { continue };
        let skin = &list(g, "skins")[skin];
        let joints = list(skin, "joints").iter().map(|j| place(j, nodes.len(), "node")).collect::<Result<Vec<_>, _>>()?;
        let back = match place(&skin["inverseBindMatrices"], accessors.len(), "list")? { Some(b) => r.read(b, &["MAT4"], pace).await?.0, None => vec![] };
        for (p, bones) in &made[mesh] {
            let own = out.tree.prims[*p].clone();
            let Some([j, w]) = bones else { continue };
            let ((j, _), (w, _)) = (r.read(*j, &["VEC4"], pace).await?, r.read(*w, &["VEC4"], pace).await?);
            if j.len() != own.at.len() * 4 || w.len() != j.len() { return bad("not every corner of it knows its bones") }
            let main = |v: u32| { let v = v as usize * 4; let k = (1..4).fold(0, |b, k| if w[v + k] > w[v + b] { k } else { b }); j[v + k] as usize };
            let mut by: std::collections::BTreeMap<usize, Vec<u32>> = Default::default();
            for t in own.idx.chunks_exact(3) { by.entry(main(t[0])).or_default().extend(t) }
            pace.did(own.idx.len()).await;
            for (j, idx) in by {
                let Some(at) = joints.get(j).copied().flatten().and_then(|n| seen.get(&n)).copied() else { continue };
                let m: M = back.get(j * 16..j * 16 + 16).map_or(ONE, |b| std::array::from_fn(|i| f64::from(b[i])));
                if m.iter().any(|v| !v.is_finite()) { return bad("some of its bones are nowhere") }
                let (mut new, mut to): (Prim, HashMap<u32, u32>) = (Prim { material: own.material, ..Prim::default() }, HashMap::new());
                let o = turned_out(&m);
                let flip = if mirrors(&m) { -1.0 } else { 1.0 };
                for v in idx {
                    let next = new.at.len() as u32;
                    let k = *to.entry(v).or_insert(next);
                    if k == next {
                        let v = v as usize;
                        let q = own.at[v].map(f64::from);
                        new.at.push(crate::shape::through(&m, q).map(|v| v as f32));
                        if let Some(n) = own.n.get(v) { new.n.push(std::array::from_fn(|c| (flip * (0..3).map(|a| o[a][c] * f64::from(n[a])).sum::<f64>()) as f32)) }
                        if let Some(u) = own.uv.get(v) { new.uv.push(*u) }
                        if let Some(t) = own.tint.get(v) { new.tint.push(*t) }
                    }
                    new.idx.push(k);
                }
                out.tree.nodes[at].prims.push(out.tree.prims.len());
                out.tree.prims.push(new);
            }
        }
    }
    out.triangles = out.tree.nodes.iter().flat_map(|n| &n.prims).map(|p| out.tree.prims[*p].idx.len() / 3).sum();
    over(out.triangles, most.triangles, "triangles")?;
    if out.triangles == 0 { return Err("There is nothing to see in the model: it has no triangles.".into()) }
    if !list(g, "animations").is_empty() { out.notes.push("It has movements of its own, which are not played: here it moves as it is driven.".into()) }
    Ok(out)
}
