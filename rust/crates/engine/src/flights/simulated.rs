//! Air traffic nobody has seen, but that could be (`flights/simulated.ts`): arrivals and departures on the real runways
//! round a place, airliners crossing high up, light aircraft and helicopters low. A function of place and moment alone:
//! the clock may jump, two players see the same, and flying on brings other fields and never another sky. It is not a
//! timetable: nobody's line, number or registration is in it.
//!
//! Every flight is worked out once as a row of reports, like the ones a transponder sends, and flown by the same `Track`.
use super::{airports::{metres, Airport, Airports, Size}, kinds::{Kind, Kinds, Sort}, track::{turn_by, Report, Track, LAT_M}, Craft};
use std::{collections::{BTreeMap, BTreeSet}, f64::consts::{PI, TAU}, sync::Arc};

const HOUR: f64 = 3_600_000.0;
/// m: arrivals begin and departures end this far from their field, crossings from their middle
const REACH: f64 = 150_000.0;
const ACROSS: f64 = 330_000.0;
/// m: a field farther off than this is over the horizon
const FIELDS: f64 = 170_000.0;
/// degrees: the squares of the world that crossings belong to
const SQUARE: f64 = 4.0;
/// share of a busy hour's movements at an hour of the day
const DAY: [f64; 24] = [0.12, 0.06, 0.04, 0.04, 0.08, 0.3, 0.75, 0.95, 1.0, 0.95, 0.9, 0.9, 0.9, 0.92, 0.95, 1.0, 1.0, 1.0, 0.98, 0.92, 0.8, 0.65, 0.45, 0.25];

type Mix = &'static [(&'static str, f64)];
// what flies, roughly, over a busy coast; elsewhere a guess
const NARROW: Mix = &[("b738", 9.0), ("b38m", 7.0), ("a320", 8.0), ("a321", 8.0), ("a319", 6.0), ("b739", 6.0), ("b737", 5.0), ("a321n", 4.0), ("a223", 4.0), ("a320n", 4.0), ("b39m", 3.0), ("b752", 3.0), ("b763", 2.0), ("e75", 6.0), ("crj9", 5.0), ("crj7", 4.0), ("e170", 1.0), ("b712", 1.0), ("a221", 1.0)];
const WIDE: Mix = &[("b772", 4.0), ("b77w", 4.0), ("b789", 4.0), ("b788", 3.0), ("a359", 3.0), ("a333", 2.0), ("a339", 2.0), ("b763", 2.0), ("b748", 1.5), ("a35k", 1.0), ("a388", 1.0), ("a343", 0.5)];
const HELI: Mix = &[("ec35", 3.0), ("b06", 2.0), ("r44", 2.0), ("a139", 1.0)];
const LIGHT: Mix = &[("c172", 6.0), ("p28a", 5.0), ("be58", 1.0), ("pc12", 0.5)];
const BUSINESS: Mix = &[("c56x", 3.0), ("cl35", 3.0), ("glf6", 2.0), ("lj45", 2.0), ("hdjt", 0.5), ("b350", 1.0)];
const ANY: Mix = &[("c172", 3.0), ("p28a", 3.0), ("b350", 2.0), ("c56x", 2.0), ("cl35", 2.0), ("pc12", 2.0), ("be58", 1.0), ("r44", 1.0)];
const MILITARY: Mix = &[("c17", 2.0), ("c130", 2.0), ("h60", 3.0), ("k35r", 1.0), ("fighter", 1.0), ("glf6", 1.0)];

/// small, quick and the same everywhere
struct Dice(u32);
impl Dice {
    fn new(name: &str, more: [i64; 3]) -> Dice {
        let mut h = 2_166_136_261u32;
        for b in name.bytes().chain(more.iter().flat_map(|m| m.to_le_bytes())) { h = (h ^ u32::from(b)).wrapping_mul(16_777_619) }
        Dice(h)
    }
    fn roll(&mut self) -> f64 {
        self.0 = (self.0 ^ self.0 >> 15).wrapping_mul(2_246_822_507).wrapping_add(0x9e37_79b9);
        let x = (self.0 ^ self.0 >> 13).wrapping_mul(3_266_489_909);
        f64::from(x ^ x >> 16) / 4_294_967_296.0
    }
    fn pick<T: Copy>(&mut self, of: &[(T, f64)]) -> T {
        let mut n = self.roll() * of.iter().map(|o| o.1).sum::<f64>();
        for (v, w) in of { n -= w; if n < 0.0 { return *v } }
        of[0].0
    }
}

/// where one lands or starts: the threshold, its height, the way the runway runs, clockwise from north, and how long it is
#[derive(Clone, Copy, Debug)]
pub struct Strip { pub lon: f64, pub lat: f64, pub alt: f64, pub way: f64, pub length: f64 }

#[derive(Default)]
pub struct Simulated { pub crafts: BTreeMap<String, Craft>, done: BTreeSet<String>, slot: Option<(i64, i64, [i64; 2])> }
impl Simulated {
    /// What flies at a moment round a place; new flights are looked for every ten seconds of the clock. `wind`: where it comes from at the ground, clockwise from north
    pub fn tick(&mut self, ms: f64, at: [f64; 2], fields: &Airports, kinds: &Kinds, wind: f64, amount: f64) {
        let slot = ((ms / 10_000.0).floor() as i64, (amount * 1000.0) as i64, at.map(|v| (v * 10.0).floor() as i64));
        if self.slot == Some(slot) { return }
        // the clock has jumped, or there is to be more or less: what was up is somewhere else
        if self.slot.is_some_and(|s| (s.0 - slot.0).abs() > 60 || s.1 != slot.1) { self.crafts.clear(); self.done.clear() }
        self.slot = Some(slot);
        self.crafts.retain(|_, c| ms <= c.until);
        // (what is over is known by its hour: no list grows for as long as somebody plays)
        let crafts = &self.crafts;
        self.done.retain(|id| crafts.contains_key(id));
        let hour = (ms / HOUR).floor() as i64;
        for h in hour - 1..=hour + 1 {
            let local = (h + (at[0] / 15.0).round() as i64).rem_euclid(24) as usize;
            let busy = DAY[local] * amount;
            for f in fields.near(at, FIELDS) { self.movements(f, kinds, h, busy, ms, wind) }
            self.crossings(at, kinds, h, 25.0 * busy + 3.0 * amount, ms)
        }
        // (whoever has flown on leaves them behind)
        self.crafts.retain(|_, c| c.track.at(ms).is_some_and(|p| metres(at, [p.lon, p.lat]) < ACROSS * 1.4));
        let crafts = &self.crafts;
        self.done.retain(|id| crafts.contains_key(id));
    }
    fn keep(&mut self, id: String, ms: f64, [from, until]: [f64; 2], make: impl FnOnce() -> Option<(Arc<Kind>, Vec<Report>)>) {
        if ms < from - 15_000.0 || ms > until || self.done.contains(&id) { return }
        let Some((kind, reports)) = make() else { return };
        let until = until.min(reports.last().map_or(until, |r| r.ms));
        self.done.insert(id.clone());
        self.crafts.insert(id, Craft { kind, track: Track::new(reports), from, until });
    }
    fn crossings(&mut self, at: [f64; 2], kinds: &Kinds, h: i64, n: f64, ms: f64) {
        let (x, y) = ((at[0] / SQUARE).floor() as i64, (at[1] / SQUARE).floor() as i64);
        for (i, j) in (x - 1..=x + 1).flat_map(|i| (y - 1..=y + 1).map(move |j| (i, j))) {
            let n = n.round() as i64;
            for k in 0..n {
                let mut r = Dice::new("over", [i << 20 | j & 0xf_ffff, h, k]);
                let mid = (h as f64 + (k as f64 + r.roll()) / n as f64) * HOUR;
                let place = [(i as f64 + r.roll()) * SQUARE, ((j as f64 + r.roll()) * SQUARE).clamp(-85.0, 85.0)];
                if metres(at, place) > ACROSS * 1.4 { continue }
                let half = ACROSS / 230.0 * 1000.0;
                self.keep(format!("x{i}.{j}.{h}.{k}"), ms, [mid - half, mid + half], || crossing(&mut r, kinds, place, mid));
            }
        }
    }
    fn movements(&mut self, f: &Airport, kinds: &Kinds, h: i64, busy: f64, ms: f64, wind: f64) {
        let per = match f.size { Size::Heliport => 0.25, Size::Large if f.airline => 26.0, _ if f.airline => 5.0, _ if f.military => 1.6, Size::Small => 1.2, _ => 2.5 };
        let want = per * busy;
        let n = want.floor() as i64 + i64::from(Dice::new(&f.id, [h, -1, 0]).roll() < want.fract());
        if n == 0 || f.size != Size::Heliport && f.runways.is_empty() { return }
        // landings and starts take turns, so that nobody meets on the runway
        for i in 0..n * 2 {
            let (lands, mut r) = (i % 2 == 0, Dice::new(&f.id, [h, i, 0]));
            let at = (h as f64 + (i as f64 + 0.2 + r.roll() * 0.35) / (n * 2) as f64) * HOUR;
            let [before, after] = if lands { [1_700_000.0, 60_000.0] } else { [25_000.0, 1_500_000.0] };
            self.keep(format!("{}.{h}.{i}", f.id), ms, [at - before, at + after], || {
                let id = if f.size == Size::Heliport { r.pick(HELI) } else if f.military { r.pick(MILITARY) } else if !f.airline { r.pick(if f.size == Size::Small { LIGHT } else { ANY }) }
                    else if r.roll() > 0.93 { r.pick(BUSINESS) } else if f.size == Size::Large && f.runways.iter().any(|w| w.length > 2700.0) && r.roll() < 0.06 { r.pick(WIDE) } else { r.pick(NARROW) };
                let kind = kinds.get(id)?.clone();
                let strip = if kind.rotor.is_some() { Strip { lon: f.lon, lat: f.lat, alt: f.elev, way: r.roll() * TAU, length: 60.0 } } else { runway(f, &kind, lands, wind)? };
                // from and to one of eight corners, as the ways round a big field go
                let bearing = ((r.roll() * 8.0).floor() * 45.0 + 12.0 + r.roll() * 14.0).to_radians();
                let way = if lands { arrival(&strip, at, bearing, &kind) } else { departure(&strip, at, bearing, &kind) };
                Some((kind, way))
            })
        }
    }
}

/// The end to land on or to start from: against the wind, long enough, and starts beside the landings where there is a second.
pub fn runway(f: &Airport, k: &Kind, lands: bool, wind: f64) -> Option<Strip> {
    let need = match k.sort { Sort::Airliner | Sort::Military => 1700.0, Sort::Light | Sort::Glider => 400.0, _ => 1300.0 };
    let mut ends: Vec<(f64, usize, Strip)> = vec![];
    for (i, w) in f.runways.iter().enumerate().filter(|w| w.1.length >= need) {
        for [p, q] in [[w.ends[0], w.ends[1]], [w.ends[1], w.ends[0]]] {
            let up = p.lat.to_radians().cos();
            let way = ((q.lon - p.lon) * up).atan2(q.lat - p.lat);
            let inset = if lands { p.inset / LAT_M } else { 0.0 };
            ends.push(((way - wind).cos() + (w.length / 3000.0).min(1.0) * 0.5, i, Strip { lon: p.lon + inset * way.sin() / up, lat: p.lat + inset * way.cos(), alt: p.alt, way, length: w.length - if lands { p.inset } else { 0.0 } }))
        }
    }
    ends.sort_by(|a, b| b.0.total_cmp(&a.0));
    let best = ends.first()?;
    Some(if lands { best.2 } else { ends.iter().find(|e| e.1 != best.1 && e.0 > best.0 - 0.8).unwrap_or(best).2 })
}

fn crossing(r: &mut Dice, kinds: &Kinds, at: [f64; 2], mid: f64) -> Option<(Arc<Kind>, Vec<Report>)> {
    let id = if r.roll() < 0.12 { r.pick(BUSINESS) } else if r.roll() < 0.2 { r.pick(WIDE) } else { r.pick(NARROW) };
    let k = kinds.get(id)?.clone();
    // most ways lie along a few directions
    let way = (r.pick(&[(45.0, 3.0), (225.0, 3.0), (80.0, 1.0), (260.0, 1.0), (10.0, 1.0), (190.0, 1.0)]) + (r.roll() - 0.5) * 24.0f64).to_radians();
    // east on odd thousands of feet, west on even ones
    let level = ((k.ceiling.min(12_500.0) / 304.8 - r.roll() * 5.0) / 2.0).floor() * 2.0 + f64::from(u8::from(way.sin() > 0.0));
    let (v, up) = (k.cruise * (0.97 + r.roll() * 0.06), at[1].to_radians().cos());
    let half = ACROSS / v + 60.0;
    let n = (half / 30.0).ceil() as i32;
    let reports = (0..=n).map(|i| { let s = -half + f64::from(i) * 60.0; Report { ms: mid + s * 1000.0, lon: at[0] + way.sin() * v * s / (LAT_M * up), lat: at[1] + way.cos() * v * s / LAT_M, alt: level * 304.8, speed: v, track: way, climb: 0.0, ground: false } }).collect();
    Some((k, reports))
}

/// radians a second in a turn at a speed: three degrees a second, or 25 degrees of bank, whichever is gentler
fn rate(v: f64) -> f64 { 3f64.to_radians().min(9.81 * 25f64.to_radians().tan() / v.max(20.0)) }
/// a speed for a height on the way up or down: no more than 250 knots under 10,000 ft
fn pace(k: &Kind, above: f64, home: f64) -> f64 {
    let (slow, low) = (k.vref * 1.05, k.cruise.min(129.0));
    let near = slow + (low.min(k.vref * 1.75) - slow) * ((home - 7000.0) / 14_000.0).clamp(0.0, 1.0);
    if above < 3000.0 { (near + (low - near) * (above / 3000.0).min(1.0)).min(low) } else { low + (k.cruise - low) * ((above - 3000.0) / (k.ceiling - 3000.0).max(1000.0)).min(1.0) }
}
const DT: f64 = 5.0;

/// Down a slope of three degrees on the runway's own line, having come round to it from the side: worked out backwards from the threshold, where it is `at`.
pub fn arrival(end: &Strip, at: f64, bearing: f64, k: &Kind) -> Vec<Report> {
    let (up, rotor, small) = (end.lat.to_radians().cos(), k.rotor.is_some(), k.small());
    let (slope, line) = ((if rotor { 6.0 } else { 3.0f64 }).to_radians().tan(), if rotor { 900.0 } else if small { 2600.0 } else { 17_000.0 });
    let (mut e, mut n, mut alt, mut way, mut gone) = (0.0f64, 0.0f64, end.alt + if rotor { 0.0 } else { 15.0 }, end.way, 0.0);
    let top = end.alt + k.ceiling * if small || rotor { 0.7 } else { 0.55 };
    let put = |e: f64, n: f64, ms, alt, speed, track, climb, ground| Report { ms, lon: end.lon + e / (LAT_M * up), lat: end.lat + n / LAT_M, alt, speed, track, climb, ground };
    let (mut out, mut s) = (vec![], 0.0);
    while s <= 1700.0 && e.hypot(n) < REACH {
        let v = if rotor { k.cruise.min(3.0 + gone * 0.04) } else { pace(k, alt - end.alt, gone) };
        let sink = (if alt < top { v * slope } else { 0.0 }).min(if small { 3.5 } else { 11.0 });
        out.push(put(e, n, at - s * 1000.0, alt, v, way, -sink, false));
        // backwards: the nose turns away from the runway's line toward where it came from
        if gone > line { let most = rate(v) * DT; way += turn_by(way, bearing + PI).clamp(-most, most) }
        e -= way.sin() * v * DT;
        n -= way.cos() * v * DT;
        gone += v * DT;
        alt = top.min(alt + sink * DT);
        s += DT;
    }
    out.reverse();
    if rotor {
        let last = out[out.len() - 1];
        out.extend((1..=6).map(|i| Report { ms: at + f64::from(i) * 10_000.0, speed: 0.0, climb: 0.0, ground: true, alt: end.alt, ..last }));
        return out
    }
    // the flare, and the roll out
    (e, n) = (0.0, 0.0);
    let mut v = k.vref;
    for i in 1..=12 {
        let was = v;
        if i > 1 { v = (v - if small { 1.6 } else { 1.9 } * DT).max(if small { 4.0 } else { 9.0 }) }
        let go = ((was + v) / 2.0 * DT).min((end.length - 80.0 - e.hypot(n)).max(0.0));
        e += end.way.sin() * go;
        n += end.way.cos() * go;
        out.push(put(e, n, at + f64::from(i) * DT * 1000.0, end.alt, v, end.way, if i == 1 { -0.4 } else { 0.0 }, true));
    }
    out
}

/// The roll, up along the runway's line, then round to the way out; `at` is when it begins to roll.
pub fn departure(end: &Strip, at: f64, bearing: f64, k: &Kind) -> Vec<Report> {
    let (up, rotor, small) = (end.lat.to_radians().cos(), k.rotor.is_some(), k.small());
    let (go, push) = (k.vref * 1.12, if small { 1.6 } else if k.sort == Sort::Fighter { 5.0 } else { 2.1 });
    let (mut e, mut n, mut alt, mut way, mut v) = (0.0f64, 0.0f64, end.alt, end.way, 0.0);
    let put = |e: f64, n: f64, ms, alt, speed, track, climb, ground| Report { ms, lon: end.lon + e / (LAT_M * up), lat: end.lat + n / LAT_M, alt, speed, track, climb, ground };
    let mut out = vec![put(0.0, 0.0, at - 25_000.0, alt, 0.0, way, 0.0, true), put(0.0, 0.0, at, alt, 0.0, way, 0.0, true)];
    let mut s = DT;
    while s <= 1500.0 && e.hypot(n) < REACH {
        let (above, was) = (alt - end.alt, v);
        let on = above <= 0.0 && v < go && !rotor;
        v = if on { go.min(v + push * DT) } else { (if rotor { k.cruise } else { go.max(pace(k, above, 25_000.0)) }).min(v + if above < 450.0 { 0.35 } else { 0.9 } * DT) };
        let rise = if on || above >= k.ceiling { 0.0 } else if rotor { 4.0 } else { k.climb * if above < 30.0 { 0.6 } else { 1.0 - 0.55 * (above / k.ceiling).min(1.0) } };
        if above > if small { 200.0 } else if rotor { 40.0 } else { 480.0 } { let most = rate(v) * DT; way += turn_by(way, bearing).clamp(-most, most) }
        let far = (was + v) / 2.0 * DT;
        e += way.sin() * far;
        n += way.cos() * far;
        alt += rise * DT;
        out.push(put(e, n, at + s * 1000.0, alt, v, way, rise, on));
        s += DT;
    }
    out
}
