//! From the wheels of a model to a vehicle that drives (`rig/rigfrom.ts`): an ordinary vehicle file, every number of which
//! can be changed afterwards. Nothing in it is measured but the places and sizes of the wheels and the body; the rest is
//! what a vehicle of that sort and size usually has, and `why` says so.
use crate::{arms::{arms_for, Axle, Hang, Rig, RigWheel}, find::{Found, Layout, Wheel}, shape::{Tree, Up, V}, split::Cylinder};
use serde_json::{json, Value};

/// `gltf`: where the model is, for the file; `firm`: 0 soft and high, 1 stiff and low; `mass`: kg
#[derive(Clone, Debug)]
pub struct Wish { pub id: String, pub name: String, pub gltf: String, pub layout: Option<Layout>, pub firm: f64, pub mass: Option<f64> }
impl Wish { pub fn new(id: &str, name: &str, gltf: &str) -> Wish { Wish { id: id.into(), name: name.into(), gltf: gltf.into(), layout: None, firm: 0.5, mass: None } } }

fn r(n: f64, k: f64) -> f64 { (n * k).round() / k + 0.0 }
fn r3(n: f64) -> f64 { r(n, 1000.0) }
fn mean(l: impl Iterator<Item = f64>) -> f64 { let (s, n) = l.fold((0.0, 0.0), |(s, n), v| (s + v, n + 1.0)); if n > 0.0 { s / n } else { 0.0 } }
struct Sort { dense: f64, least: f64, most: f64, watts: f64, word: &'static str }
/// kilograms for a cubic metre of its box, the least and the most, and watts for a kilogram
fn sort(l: Layout) -> Sort {
    let s = |dense, least, most, watts, word| Sort { dense, least, most, watts, word };
    match l { Layout::Car => s(124.0, 350.0, 4500.0, 73.0, "a car"), Layout::Truck => s(105.0, 1800.0, 60000.0, 24.0, "a truck"), Layout::Atv => s(160.0, 120.0, 1200.0, 90.0, "an ATV"), Layout::Trike => s(115.0, 60.0, 1200.0, 60.0, "a three-wheeler"), Layout::Motorcycle => s(200.0, 130.0, 500.0, 200.0, "a motorcycle"), Layout::Bicycle => s(0.0, 90.0, 90.0, 3.0, "a bicycle") }
}
/// the axles, with what usually holds the wheels of such a vehicle
fn axles(t: &Tree, wheels: &[Wheel], layout: Layout, firm: f64, low: f64) -> Vec<Axle> {
    let mut groups: Vec<Vec<&Wheel>> = vec![vec![]; wheels.iter().map(|w| w.axle).max().unwrap_or(0) + 1];
    for w in wheels { groups[w.axle].push(w) }
    groups.retain(|g| !g.is_empty());
    for g in &mut groups { g.sort_by(|a, b| a.is.at[2].total_cmp(&b.is.at[2])) }
    let x = |g: &[&Wheel]| mean(g.iter().map(|w| w.is.at[0]));
    let (first, count) = (x(&groups[0]), groups.len());
    let long = first - x(&groups[count - 1]);
    // a long lorry steers with every axle in its front third
    let steered: Vec<bool> = groups.iter().enumerate().map(|(i, g)| i == 0 || count > 3 && first - x(g) < long * 0.34).collect();
    let still: Vec<f64> = groups.iter().zip(&steered).filter(|g| !g.1).map(|g| x(g.0)).collect();
    let line = mean(still.iter().copied());
    groups.iter().enumerate().map(|(i, g)| {
        let (radius, room) = (g.iter().map(|w| w.is.radius).fold(0.0, f64::max), g.iter().filter_map(|w| w.room).fold(f64::INFINITY, f64::min));
        let (pair, front, w) = (g.len() > 1, i == 0, g[0].is);
        use {Hang::*, Layout::*};
        let hang = match layout { Bicycle => Fixed, Motorcycle => if front { Fork } else { Swingarm }, Truck => Beam, _ if !pair => if front { Fork } else { Swingarm }, Layout::Atv if !front => Swingarm, Trike if !front => Beam, _ => Arms };
        let usual = match layout { Motorcycle => 0.12, Layout::Atv => 0.16, Truck => 0.11, Trike => 0.08, _ => radius * 0.28 };
        // no further than the wing over it, nor the road under the body
        let bump = if hang == Fixed { 0.0 } else { (usual * (1.45 - firm * 0.9)).min(if room > 0.02 { room * 0.95 } else { f64::INFINITY }).min(if low > 0.03 { (low * 0.85).max(0.03) } else { f64::INFINITY }).clamp(0.02, 0.4) };
        let out = if pair { (g[0].is.at[2].abs() + g[g.len() - 1].is.at[2].abs()) / 2.0 } else { 0.0 };
        let share = if !steered[i] { 0.0 } else if front || still.is_empty() { 1.0 } else { r(((x(g) - line) / (first - line)).clamp(0.1, 1.0), 100.0) };
        let own = (hang == Arms).then(|| arms_for(out, radius, g.iter().map(|q| q.is.width).fold(f64::INFINITY, f64::min), out * (3.8 - firm)));
        let caster: f64 = match hang { Arms if front => if layout == Car { 6.0 } else { 4.0 }, Fork => if layout == Trike { 20.0 } else { 25.0 }, Fixed if front => 18.0, Beam if share > 0.0 => 4.0, _ => 0.0 };
        let names = |l: &[usize]| l.iter().map(|n| t.nodes[*n].name_in_file.clone()).collect();
        Axle {
            steer: share, hang, bump: r3(bump), caster: caster.to_radians(), toe: 0.0, camber: if hang == Arms && layout == Car { (-0.5 - (firm * 10.0).round() / 10.0).to_radians() } else { 0.0 },
            upper: own.map(|o| o.0), lower: own.map(|o| o.1),
            pivot: (hang == Swingarm).then(|| [r3(w.at[0] + if front { -1.0 } else { 1.0 } * (radius * 1.75).min(long * 0.42)), r3(w.at[1] + radius * 0.22)]),
            wheels: g.iter().map(|q| RigWheel { is: Cylinder { at: q.is.at.map(r3), radius: r3(q.is.radius), width: r3(q.is.width), axis: q.is.axis }, turns: names(&q.turns), still: names(&q.still), cut: q.cut }).collect(),
        }
    }).collect()
}
/// The whole vehicle, and what was assumed, in words. There must be two axles of wheels: else none, and why.
pub fn vehicle(t: &Tree, f: &Found, o: &Wish) -> Result<(Value, Vec<String>), String> {
    let Some(layout) = o.layout.or(f.layout).filter(|_| f.wheels.iter().any(|w| w.axle > 0)) else { return Err(f.doubts.join(" ")) };
    let (mut why, sort, firm, [length, width, height]) = (vec![], sort(layout), o.firm.clamp(0.0, 1.0), f.size);
    let axles = axles(t, &f.wheels, layout, firm, f.clearance);
    let (first, last) = (&axles[0].wheels, &axles[axles.len() - 1].wheels);
    let x = |l: &[RigWheel]| mean(l.iter().map(|w| w.is.at[0]));
    let (radius, base) = (mean(axles.iter().flat_map(|a| &a.wheels).map(|w| w.is.radius)), x(first) - x(last));
    let pairs: Vec<f64> = axles.iter().filter(|a| a.wheels.len() > 1).map(|a| a.wheels[a.wheels.len() - 1].is.at[2] - a.wheels[0].is.at[2]).collect();
    let track = if pairs.is_empty() { 0.2 } else { mean(pairs.into_iter()) };
    use Layout::*;
    let bars = matches!(layout, Motorcycle | Bicycle | Atv | Trike);
    let filled = length * if bars { width.min(if layout == Motorcycle { 0.62 } else { 1.15 }) } else { width } * height;
    let mass = o.mass.filter(|m| *m > 0.0).unwrap_or((filled * sort.dense).clamp(sort.least, sort.most)).round();
    why.push(format!("It is set up as {}.", sort.word));
    if o.mass.is_none() { why.push(format!("Its weight is a guess from its size: {mass} kg.")) }
    // low and wide is quick
    let quick = if layout != Car { 1.0 } else if height < 1.25 { 2.5 } else if height < 1.38 { 1.5 } else { 1.0 };
    let rig = Rig { layout: layout.name().into(), ackermann: if layout == Truck { 0.9 } else { 0.6 }, ahead: if f.ahead.abs() > 0.04 { f.ahead } else { 0.0 }, bars: if bars { f.bars.iter().map(|b| t.nodes[*b].name_in_file.clone()).collect() } else { vec![] }, axles };
    let mut model = json!({ "gltf": o.gltf, "turn": f.fit.turn, "scale": format!("{:.7e}", f.fit.scale).parse::<f64>().unwrap_or(f.fit.scale), "middle": f.fit.middle.map(|v| r(v, 1e4)) });
    if f.fit.up != Up::Y { model["up"] = json!(f.fit.up.name()) }
    if !f.leave.is_empty() { model["leave_out"] = f.leave.iter().take(400).map(|n| json!(t.nodes[*n].name_in_file)).collect() }
    let seat: V = f.seat.filter(|s| s[1] > radius && s[1] < height * 1.02).map_or([r3(-base * 0.1), r3((height * 0.75).min(0.85)), 0.0], |s| [s[0], s[1].min(1.1), 0.0]);
    let two = |v: f64| r(v, 100.0);
    let mut def = json!({ "vehicle": 1, "id": o.id, "name": o.name, "tab": true, "mass": mass, "size": { "length": two(length), "width": two(width), "height": two(height) }, "model": model, "rig": rig.write() });
    // (a place somebody named in the model: from there one looks out, and what of the model is round it is seen)
    let (named, wrong) = crate::places::places(t, f);
    why.extend(wrong);
    if let Some((_, at)) = named.iter().find(|p| p.0 == "eye.driver") { def["cockpit"] = json!({ "eye": at }); why.push("Whoever drives looks out from the place the model calls eye.driver.".into()) }
    let mut put = |k: &str, v: Value| { def[k] = v };
    if matches!(layout, Motorcycle | Bicycle | Trike) {
        let z = if layout == Trike { width * 0.3 } else { 0.03 };
        put("lamps", json!({ "head": [two(length / 2.0 - 0.1), two((height * 0.62).clamp(radius, radius.max(1.1))), two(z)], "tail": [two(-length / 2.0 + 0.08), two((height * 0.58).clamp(radius, radius.max(1.1))), two(z)] }));
        put("extends", json!(match layout { Bicycle => "bicycle", Trike => "tricycle", _ => "motorcycle" }));
        put("class", json!("bike"));
        put("paints", Value::Null);
        put("seats", json!([{ "at": seat, "pose": "astride" }]));
        put("movement", if layout == Trike { json!({ "base": r3(base), "wheel": r3(radius), "lean": 0, "top": 24, "cruise": 15, "accel": 5, "brake": 8, "roll": 0.3, "grip": 7.5, "reverse": 2.5, "steer": 0.6 }) } else { json!({ "base": r3(base), "wheel": r3(radius) }) });
        why.push("It moves by the light vehicles' model, which cannot fall over and has no springs: its fork and its rear arm are drawn moving, and do not change how it drives.".into());
        return Ok((def, why))
    }
    /* ---- four wheels and more: the car model ---- */
    let (truck, atv) = (layout == Truck, layout == Atv);
    let (mut cg, safe) = (height * if truck { 0.37 } else if atv { 0.5 } else { 0.38 }, track / 2.0 / if atv { 1.02 } else { 1.2 });
    if cg > safe { cg = safe; why.push("Its weight is put lower than usual for its height, so that it does not fall over in a bend.".into()) }
    let bump = rig.axles.iter().map(|a| a.bump).fold(0.0, f64::max);
    let sag = (bump / 1.6).clamp(0.02, 0.12);
    let (stiff, travel) = (9.81 / (4.0 * sag), bump + sag);
    // the springs are given by how far they are to sink under the weight, and the dampers follow them. The body may roll:
    // the springs hold it, and not a rule that says it does not
    let mut over = json!({ "suspensionTravel": r3(travel), "suspensionRest": r3((travel + 0.08).max(0.28)), "suspensionStiffness": r(stiff, 10.0), "compression": two(stiff.sqrt() * 0.32), "relaxation": two(stiff.sqrt() * 0.4), "rollResist": if truck { 0.12 } else if atv { 0.2 } else { 0.06 } });
    if mass > 3000.0 { over["maxSuspensionForce"] = json!((mass * 9.81 * 1.5).round()) }
    let wide = |a: &Axle| (mean(a.wheels.iter().map(|w| w.is.width)) * 1000.0).round().clamp(40.0, 800.0);
    let tyres = [wide(&rig.axles[0]), wide(&rig.axles[rig.axles.len() - 1])];
    let drive = if atv { "awd" } else if truck || quick > 2.0 || tyres[1] > tyres[0] * 1.08 { "rwd" } else { "fwd" };
    let power = (mass * sort.watts * quick * if truck && mass < 4500.0 { 1.8 } else { 1.0 } / 1000.0).round().max(3.0);
    // where the weight is, along it: as much on every wheel, as near as that can be had with one place for it
    let middle = mean(rig.axles.iter().map(|a| x(&a.wheels)));
    let share = (0.5 + (middle - (x(&rig.axles[0].wheels) + x(&rig.axles[rig.axles.len() - 1].wheels)) / 2.0) / base).clamp(0.25, 0.75);
    let last_gear = |k: f64, r0: f64| two((k * radius / r0).clamp(1.5, 12.0));
    let brake = |k: f64| (k * mass * radius / 3.0).round();
    let engine = if truck { json!({ "power_kw": power, "final_drive": last_gear(4.3, 0.52), "brake_torque_nm": brake(6.5) }) }
        else if atv { json!({ "power_kw": power, "redline_rpm": 8000, "idle_rpm": 1300, "gears": [3.2, 2.1, 1.5, 1.15, 0.92], "final_drive": last_gear(9.4, 0.28), "brake_torque_nm": brake(9.0) }) }
        else { let mut e = json!({ "power_kw": power, "final_drive": last_gear(4.05, 0.33), "brake_torque_nm": brake(11.5) }); if quick > 2.0 { e["redline_rpm"] = json!(7800); e["idle_rpm"] = json!(850) } e };
    put("extends", json!(if truck { "plain-truck" } else { "everyday-car" }));
    put("class", json!(if truck { "truck" } else { "car" }));
    put("paints", Value::Null);
    if atv { put("icon", json!("m-atv")); put("enter", json!("Get on")); put("seats", json!([{ "at": seat, "pose": "astride" }])); put("camera", json!({ "back": 4.6, "up": 1.6, "look": 1, "eye": [two(seat[0] + 0.12), two(seat[1] + 0.75)] })) }
    put("movement", json!({ "wheelbase": r3(base), "track": r3(track), "wheelRadius": r3(radius), "cgHeight": r3(cg), "rideHeight": r3(f.clearance.clamp(0.05, (height * 0.35).max(0.05))), "weightFront": two(share), "drive": drive, "steer_deg": if truck { 38 } else if atv { 36 } else if quick > 2.0 { 32 } else { 35 }, "tyreFront_mm": tyres[0], "tyreRear_mm": tyres[1], "engine": engine, "handling": { "overrides": over } }));
    why.push(format!("Engine, brakes and springs are what {} of this size and weight usually has.", sort.word));
    Ok((def, why))
}
