//! The whole of it: from a file's bytes to what a card draws and a vehicle drives with. Whatever turns or steers by itself
//! is a joint, and the triangles are sorted by joint and material; a vehicle file says which part is what, so one that was
//! put right by hand is made the same way as one that was found here a moment ago.
use crate::{arms::{Rig, Rigged}, coarse::coarser, find::{find, Found, Told}, from::{vehicle, Wish}, glb::{read, File, Limits, Material}, shape::*, skin::{skins, Look, Picture, Unpack}, split::{faces, fitted, share, Cut, Cylinder}, words::{marked, Mark}, Pace};
use serde_json::Value;
use std::collections::HashMap;

/// A corner as the card has it, 36 bytes. `uv`, `uv2`: its two places on pictures. The fourth of `n`: what it is on (`words::Mark`); `tint`: roots of the light, as in every shape here
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point { pub at: [f32; 3], pub n: [i8; 4], pub uv: [f32; 2], pub uv2: [f32; 2], pub tint: [u8; 4] }
/// What a part goes with. A wheel's corners are in its own space: from its middle, its axle to the right (z). `Still` is
/// what hangs by a wheel and does not turn, in the same space; the bars' are from the middle of the front wheel, unturned.
/// `Driver` is somebody who came with the model, who can be left out of the picture where one looks through his eyes.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, PartialOrd, Ord)]
pub enum Joint { Body, Driver, Bars, Wheel(u8), Still(u8) }
/// from the nearest to the furthest
pub const LEVELS: usize = 4;
/// how many triangles a whole vehicle may have at each
pub const TRIANGLES: [usize; LEVELS] = [400_000, 40_000, 8_000, 1_000];
/// `levels`: from which of `Model::idx` and how many; `look`: of `Model::looks`
#[derive(Clone, Debug)]
pub struct Part { pub joint: Joint, pub look: usize, pub levels: [(u32, u32); LEVELS] }
/// What somebody is told of it: what was worked out, what was guessed, what was not found, and what was round and is no wheel
#[derive(Clone, Debug, Default)]
pub struct Says { pub sure: f64, pub wheels: Vec<String>, pub notes: Vec<String>, pub doubts: Vec<String>, pub missing: Vec<String>, pub passed: Vec<(String, String)> }
/// A named node with nothing in it, there to say where something is: `at` in the vehicle's space, m, and how it is turned
/// (x y z w); one that nobody turned in the model has no turn here, whichever way the file lies.
#[derive(Clone, Debug, PartialEq)]
pub struct Spot { pub name: String, pub at: V, pub turn: [f64; 4] }
/// so many are kept
const SPOTS: usize = 256;
/// `def`: its vehicle file; `rig`: how its wheels hang; both are none for a thing that does not drive. `bounds`: least and most, m
#[derive(Clone, Debug)]
pub struct Model { pub points: Vec<Point>, pub idx: Vec<u32>, pub parts: Vec<Part>, pub looks: Vec<Look>, pub pictures: Vec<Picture>, pub bounds: [[f32; 3]; 2], pub triangles: usize, pub def: Option<Value>, pub rig: Option<Rigged>, pub spots: Vec<Spot>, pub says: Says }
impl Model {
    /// where a named node with nothing in it stands and how it is turned, wheels as they rest: `eye.driver` is where the driver looks from
    pub fn point(&self, name: &str) -> Option<(V, [f64; 4])> { self.spots.iter().find(|s| s.name.eq_ignore_ascii_case(name)).map(|s| (s.at, s.turn)) }
    /// everything in it that goes by itself, each once
    pub fn joints(&self) -> Vec<Joint> { self.parts.iter().map(|p| p.joint).collect::<std::collections::BTreeSet<_>>().into_iter().collect() }
    /// how much of the card it takes, bytes
    pub fn weight(&self) -> usize { self.points.len() * size_of::<Point>() + self.idx.len() * 4 + self.pictures.iter().map(Picture::weight).sum::<usize>() }
}

/// how a wheel hangs down when nothing is under it, for one whose file does not say
const DROOP: f64 = 0.08;
/// A vehicle from a stranger's file. An error is for whoever dropped it, in plain words.
pub async fn make(bytes: &[u8], wish: &Wish, told: &Told, budget: usize, unpack: &Unpack, pace: &Pace) -> Result<Model, String> {
    let mut file = read(bytes, &Limits::default(), pace).await?;
    let all = pieces(&file.tree, pace).await;
    let found = find(&file.tree, &all, told, pace).await;
    let (def, why) = vehicle(&file.tree, &found, wish)?;
    let mut m = remake(&mut file, all, &def, budget, unpack, pace).await?;
    let Found { sure, wheels, notes, doubts, passed, .. } = found;
    let had = std::mem::take(&mut m.says);
    m.says = Says { sure, wheels: wheels.iter().map(|w| format!("Axle {}, {}: {:.2} m across, {:.0}% sure: {}.", w.axle + 1, ["left", "middle", "right"][w.side as usize], w.is.radius * 2.0, w.sure * 100.0, w.why)).collect(), notes: file.notes.drain(..).chain(notes).chain(why).chain(had.notes).collect(), doubts, missing: had.missing, passed };
    Ok(m)
}
/// The same from a file and a vehicle file that goes with it, which somebody may have changed.
pub async fn again(bytes: &[u8], def: &Value, budget: usize, unpack: &Unpack, pace: &Pace) -> Result<Model, String> {
    let mut file = read(bytes, &Limits::default(), pace).await?;
    let all = pieces(&file.tree, pace).await;
    remake(&mut file, all, def, budget, unpack, pace).await
}
/// a number of a vehicle file that makes sense
fn number(v: &Value, or: f64) -> f64 { v.as_f64().filter(|v| v.is_finite() && v.abs() < 1e7).unwrap_or(or) }
fn fit_of(v: &Value) -> Fit { Fit { up: v["up"].as_str().and_then(Up::called).unwrap_or(Up::Y), turn: number(&v["turn"], 0.0), scale: number(&v["scale"], 1.0).clamp(1e-6, 1e6), middle: [0, 1, 2].map(|i| number(&v["middle"][i], 0.0)) } }

/// a turn as four numbers (x y z w), from the three axes of it
fn turned([x, y, z]: [V; 3]) -> [f64; 4] {
    let q = [1.0 + x[0] - y[1] - z[2], 1.0 - x[0] + y[1] - z[2], 1.0 - x[0] - y[1] + z[2], 1.0 + x[0] + y[1] + z[2]];
    let k = (1..4).fold(0, |b, k| if q[k] > q[b] { k } else { b });
    let (a, b, c) = (y[2] - z[1], z[0] - x[2], x[1] - y[0]);
    let (d, e, f) = (y[0] + x[1], z[0] + x[2], z[1] + y[2]);
    let v = [[q[0], d, e, a], [d, q[1], f, b], [e, f, q[2], c], [a, b, c, q[3]]][k];
    let l = v.iter().map(|v| v * v).sum::<f64>().sqrt();
    v.map(|v| v / l)
}
/// the three axes of a place without what stretches them; a mirrored one is turned as its first two axes are
fn axes(m: &M) -> [V; 3] { let x = unit([m[0], m[1], m[2]]); let z = unit(cross(x, [m[4], m[5], m[6]])); [x, cross(z, x), z] }
/// the named nodes with nothing in them and nothing on them
fn spots(t: &Tree, m: &M) -> Vec<Spot> {
    let mut bears = vec![false; t.nodes.len()];
    for n in &t.nodes { if let Some(p) = n.parent { bears[p] = true } }
    let fit = axes(m);
    t.nodes.iter().enumerate().filter(|(i, n)| !bears[*i] && n.prims.is_empty() && !n.name.is_empty()).take(SPOTS).map(|(_, n)| {
        let w = times(m, &n.world);
        let own = axes(&w);
        // (as it is turned in the model, seen from the vehicle: turn it back as the file lies, then as the node says)
        let turn = [0, 1, 2].map(|c| std::array::from_fn(|r| (0..3).map(|k| own[k][r] * fit[k][c]).sum::<f64>()));
        Spot { name: n.name.clone(), at: [w[12], w[13], w[14]], turn: turned(turn) }
    }).filter(|s| s.at.iter().chain(&s.turn).all(|v| v.is_finite())).collect()
}
/// somebody who sits in it, and not his seat or his door
fn somebody(name: &str) -> bool {
    let l = name.to_ascii_lowercase();
    let mut w = l.split(|c: char| !c.is_ascii_alphabetic()).filter(|w| !w.is_empty());
    matches!(w.next(), Some("driver" | "rider" | "pilot")) && w.all(|w| matches!(w, "head" | "body" | "helmet" | "hair" | "mesh" | "figure"))
}

/// where each triangle goes: all of a node's together, or one by one where a wheel is cut out of it
struct Goes { node: Vec<Option<Joint>>, one: HashMap<(usize, usize), Vec<Joint>> }
async fn sorted(t: &Tree, all: Vec<Piece>, m: &M, rig: Option<&Rigged>, leave: &[&str], pace: &Pace) -> Goes {
    let mut said: HashMap<&str, Option<Joint>> = HashMap::new();
    if let Some(r) = rig {
        for b in &r.rig.bars { said.insert(b, Some(Joint::Bars)); }
        for i in 0..r.wheels.len() { let w = r.wheel(i).0; for n in &w.still { said.insert(n, Some(Joint::Still(i as u8))); } for n in &w.turns { said.insert(n, Some(Joint::Wheel(i as u8))); } }
    }
    for l in leave { said.insert(l, None); }
    // (a node stands after the one it hangs on)
    let (mut node, mut own): (Vec<Option<Joint>>, Vec<bool>) = (vec![], vec![]);
    for n in &t.nodes {
        let (j, o) = match (said.get(n.name_in_file.as_str()), n.parent) { (Some(j), _) => (*j, true), _ if somebody(&n.name) => (Some(Joint::Driver), true), (None, Some(p)) => (node[p], own[p]), _ => (Some(Joint::Body), false) };
        node.push(j);
        own.push(o)
    }
    let mut one = HashMap::new();
    let Some(r) = rig.filter(|r| (0..r.wheels.len()).any(|i| r.wheel(i).0.cut.is_some())) else { return Goes { node, one } };
    let wheels: Vec<(Cylinder, Option<Cut>)> = (0..r.wheels.len()).map(|i| { let w = r.wheel(i).0; (w.is, w.cut) }).collect();
    let round: Vec<Cylinder> = wheels.iter().map(|w| w.0).collect();
    let all: Vec<Piece> = fitted(&all, m, pace).await.into_iter().filter(|p| !own[p.node] || node[p.node] == Some(Joint::Bars)).collect();
    let mut put = |p: &Piece, tris: &[u32], j: Joint| { let prim = &t.prims[t.nodes[p.node].prims[p.prim]]; let l = one.entry((p.node, p.prim)).or_insert_with(|| vec![node[p.node].unwrap_or(Joint::Body); prim.idx.len() / 3]); for i in tris { l[*i as usize] = j } };
    if wheels.iter().any(|w| w.1 == Some(Cut::Parts)) {
        for (p, k) in all.iter().zip(share(t, &all, &round, pace).await) { if let Some((w, turns)) = k.filter(|k| wheels[k.0].1 == Some(Cut::Parts)) { put(p, &p.tris, if turns { Joint::Wheel(w as u8) } else { Joint::Still(w as u8) }) } }
    }
    if wheels.iter().any(|w| w.1 == Some(Cut::Faces)) {
        for p in &all { for (w, tris) in faces(t, m, p, &round, pace).await { if wheels[w].1 == Some(Cut::Faces) { put(p, &tris, Joint::Wheel(w as u8)) } } }
    }
    Goes { node, one }
}
/// the way each corner faces where the file does not say: with all the triangles that share it
async fn facing(p: &Prim, pace: &Pace) -> Vec<[f32; 3]> {
    let mut n = vec![[0.0f64; 3]; p.at.len()];
    for t in p.idx.chunks(3 * 2048) {
        for t in t.chunks_exact(3) { let q = [0, 1, 2].map(|k| wide(p.at[t[k] as usize])); let c = cross(sub(q[1], q[0]), sub(q[2], q[0])); for i in t { for k in 0..3 { n[*i as usize][k] += c[k] } } }
        pace.did(4096).await
    }
    n.into_iter().map(|v| unit(v).map(|v| v as f32)).collect()
}
/// from the vehicle's space to that of a joint: where it begins, and its three axes
fn space(j: Joint, rig: Option<&Rigged>) -> (V, [V; 3]) {
    let plain = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    match (j, rig) {
        (Joint::Wheel(i) | Joint::Still(i), Some(r)) => {
            let c = r.wheel(usize::from(i)).0.is;
            let Some(z) = c.axis else { return (c.at, plain) };
            let y = unit(cross(z, plain[0]));
            (c.at, [cross(y, z), y, z])
        }
        (Joint::Bars, Some(r)) => (r.wheel(0).0.is.at, plain),
        _ => ([0.0; 3], plain),
    }
}
struct Bin { idx: Vec<u32> }
async fn remake(file: &mut File, all: Vec<Piece>, def: &Value, budget: usize, unpack: &Unpack, pace: &Pace) -> Result<Model, String> {
    let (v, t) = (&def["model"], &file.tree);
    let m = fit_of(v).matrix();
    let rig = Rig::read(&def["rig"]).map(|r| Rigged::new(r, DROOP));
    let leave: Vec<&str> = v["leave_out"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let goes = sorted(t, all, &m, rig.as_ref(), &leave, pace).await;
    /* ---- the box of it, for what is in front and what behind ---- */
    let mut b = NOWHERE;
    for (i, n) in t.nodes.iter().enumerate() {
        if goes.node[i].is_none() { continue }
        let w = times(&m, &n.world);
        for p in &n.prims { for c in t.prims[*p].at.chunks(4096) { for q in c { grow(&mut b, through(&w, wide(*q))) } pace.did(c.len()).await } }
    }
    if !(len(sub(b.1, b.0)) > 0.0) { return Err("Nothing is left of the model: all of its parts are left out.".into()) }
    /* ---- the triangles by joint and material ---- */
    let (mut points, mut bins): (Vec<Point>, std::collections::BTreeMap<(Joint, usize), Bin>) = (vec![], Default::default());
    let (mut faced, mut seen): (HashMap<usize, Vec<[f32; 3]>>, std::collections::BTreeSet<u8>) = Default::default();
    // (what has no material has the last)
    let plain = file.materials.len();
    let long = b.1[0] - b.0[0];
    for (i, n) in t.nodes.iter().enumerate() {
        let Some(home) = goes.node[i] else { continue };
        let w = times(&m, &n.world);
        let (o, flip) = (turned_out(&w), if mirrors(&w) { -1.0 } else { 1.0 });
        for (k, p) in n.prims.iter().enumerate() {
            let q = &t.prims[*p];
            if q.n.is_empty() && !faced.contains_key(p) { faced.insert(*p, facing(q, pace).await); }
            let ns = if q.n.is_empty() { &faced[p] } else { &q.n };
            let own = goes.one.get(&(i, k));
            let (look, name) = (q.material.unwrap_or(plain), q.material.map_or("", |m| &t.materials[m]));
            let mark = marked(&[&n.name, n.parent.map_or("", |p| &t.nodes[p].name)], name);
            let glows = q.material.is_some_and(|m| file.materials[m].glow.iter().any(|g| *g > 0.0) || file.materials[m].glows.is_some());
            let clear = q.material.is_some_and(|m| file.materials[m].cover == crate::glb::Cover::Clear);
            // what each corner of the file became, by where it went
            let mut to: Vec<(Joint, Vec<u32>, (V, [V; 3]))> = vec![];
            for (f, tri) in q.idx.chunks_exact(3).enumerate() {
                let j = own.map_or(home, |o| o[f]);
                let s = to.iter().position(|t| t.0 == j).unwrap_or_else(|| { to.push((j, vec![u32::MAX; q.at.len()], space(j, rig.as_ref()))); to.len() - 1 });
                let (_, new, (from, axes)) = &mut to[s];
                let bin = bins.entry((j, look)).or_insert_with(|| Bin { idx: vec![] });
                for c in if flip < 0.0 { [0, 2, 1] } else { [0, 1, 2] } {
                    let c = tri[c] as usize;
                    if new[c] == u32::MAX {
                        let at = through(&w, wide(q.at[c]));
                        let f = [0, 1, 2].map(|r| flip * (0..3).map(|a| o[a][r] * f64::from(ns[c][a])).sum::<f64>());
                        let (f, d) = (unit(f), sub(at, *from));
                        // a lamp that does not say which: by the end it is at. What only glows is one near an end
                        let x = (at[0] - (b.0[0] + b.1[0]) / 2.0) / long;
                        let mark = match mark { Mark::Lamp => if x > 0.0 { Mark::Head } else { Mark::Tail }, Mark::Plain if glows && j == Joint::Body && x.abs() > 0.15 => if x > 0.0 { Mark::Head } else { Mark::Tail }, Mark::Plain if clear => Mark::Glass, Mark::Blink => if at[2] > 0.0 { Mark::Right } else { Mark::Left }, m => m };
                        seen.insert(mark as u8);
                        new[c] = points.len() as u32;
                        points.push(Point { at: axes.map(|a| dot(a, d) as f32), n: { let n = axes.map(|a| (dot(a, f) * 127.0).round() as i8); [n[0], n[1], n[2], mark as i8] }, uv: q.uv.get(c).copied().unwrap_or([0.0; 2]), uv2: q.uv2.get(c).copied().unwrap_or([0.0; 2]), tint: q.tint.get(c).copied().unwrap_or([255; 4]) })
                    }
                    bin.idx.push(new[c])
                }
                if f % 2048 == 2047 { pace.did(6144).await }
            }
            pace.did(q.idx.len() / 3 % 2048 + 50).await
        }
    }
    /* ---- and plainer copies of them ---- */
    let triangles = bins.values().map(|b| b.idx.len() / 3).sum::<usize>();
    let (mut idx, mut parts): (Vec<u32>, Vec<Part>) = (vec![], vec![]);
    let size = len(sub(b.1, b.0)) as f32;
    for ((joint, look), bin) in bins {
        let n = bin.idx.len() / 3;
        let (mut levels, mut last) = ([(0, 0); LEVELS], bin.idx);
        for (k, most) in TRIANGLES.into_iter().enumerate() {
            if triangles > most {
                // its share, and a wheel keeps enough to be round
                let most = ((most as f64 * n as f64 / triangles as f64) as usize).max(if matches!(joint, Joint::Wheel(_)) { 60 } else { 6 });
                last = coarser(&points, &last, most, size, pace).await
            }
            levels[k] = if k > 0 && levels[k - 1].1 as usize == last.len() { levels[k - 1] } else { idx.extend(&last); ((idx.len() - last.len()) as u32, last.len() as u32) }
        }
        parts.push(Part { joint, look, levels })
    }
    // what no copy has any more is let go
    if triangles > TRIANGLES[0] {
        let mut to = vec![u32::MAX; points.len()];
        let mut kept = vec![];
        for c in idx.chunks_mut(4096) { for i in c.iter_mut() { let o = *i as usize; if to[o] == u32::MAX { to[o] = kept.len() as u32; kept.push(points[o]) } *i = to[o] } pace.did(4096).await }
        points = kept
    }
    let mut says = Says::default();
    let has = |m: Mark| seen.contains(&(m as u8));
    if rig.is_some() {
        if !has(Mark::Head) { says.missing.push("No headlamps were found in it: its light comes from the front corners. Name a part or a material \"headlight\".".into()) }
        if !has(Mark::Tail) { says.missing.push("No tail lamps were found in it, so none light up when it brakes. Name a part or a material \"taillight\".".into()) }
        if !has(Mark::Left) && !has(Mark::Right) { says.missing.push("No indicators were found in it. Name a part or a material \"indicator\".".into()) }
        if !has(Mark::Glass) { says.missing.push("No glass was found in it.".into()) }
    }
    if triangles > TRIANGLES[0] { says.notes.push(format!("It has {triangles} triangles; {} of them are drawn when it is near.", parts.iter().map(|p| p.levels[0].1 as usize / 3).sum::<usize>())) }
    let spots = spots(&file.tree, &m);
    file.materials.push(Material::plain());
    let (looks, pictures, more) = skins(&file.materials, std::mem::take(&mut file.images), budget, unpack, pace).await;
    says.notes.extend(more);
    Ok(Model { points, idx, parts, looks, pictures, bounds: [b.0.map(|v| v as f32), b.1.map(|v| v as f32)], triangles, def: def.is_object().then(|| def.clone()).filter(|_| rig.is_some()), rig, spots, says })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_place_in_the_model_is_one_in_the_vehicle() {
        // a file that lies on its side, a hundred times too large, ahead along its -y: what nobody turned looks ahead
        let fit = Fit { up: Up::Z, turn: 0.7, scale: 0.01, middle: [3.0, 5.0, -2.0] }.matrix();
        let node = |name: &str, world: M| Node { name_in_file: name.into(), name: name.into(), parent: None, world, prims: vec![] };
        let a = 0.3f64;
        // turned about the axis of the file that is to the right in the vehicle: it looks up or down, and nowhere else
        let right = { let f = axes(&fit); [0, 1, 2].map(|c| f[c][2]) };
        let (s, c) = (a / 2.0).sin_cos();
        let t = Tree { nodes: vec![node("eye.driver", crate::glb::placed([10.0, 20.0, 30.0], [0.0, 0.0, 0.0, 1.0], [2.0; 3])), node("eye.2", crate::glb::placed([0.0; 3], [right[0] * s, right[1] * s, right[2] * s, c], [1.0; 3]))], ..Tree::default() };
        let l = spots(&t, &fit);
        assert!(l[0].turn.iter().zip([0.0, 0.0, 0.0, 1.0]).all(|(a, b)| (a - b).abs() < 1e-9), "{l:?}");
        let at = through(&fit, [10.0, 20.0, 30.0]);
        assert!(len(sub(l[0].at, at)) < 1e-9);
        assert!(l[1].turn.iter().zip([0.0, 0.0, s, c]).all(|(a, b)| (a - b).abs() < 1e-9), "{l:?}");
        assert!(somebody("Driver_Head.001") && somebody("rider") && !somebody("driver_seat") && !somebody("screwdriver"));
    }
}
