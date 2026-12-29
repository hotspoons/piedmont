//! Zones: a bounded piece of a map and how busy its roads are (`game/world/zones.ts`, `zones-ecs.ts`), and where the cars of
//! it go (`game/traffic/trafficplan.ts`). How busy is vehicles per kilometre and lane and no chance: the drivers make the queue
//! themselves. A map without zones, on which somebody has asked for zones, has no traffic. All of it is data in and data out.
use piedmont_core::jsmath::Rng;
use serde_json::Value;

type P = [f64; 2];
/// how busy, 0 an empty road to 1 where nothing moves; with a most above it, chosen between the two once for a game
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Busy { pub density: f64, pub most: Option<f64>, /** the share of drivers who stop for a red light */ pub obey: Option<f64>, /** against the limit */ pub speed: Option<f64> }
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Zone { pub id: String, pub name: String, /** metres east and north */ pub ring: Vec<P>, pub busy: Option<Busy> }

/// the levels a density is called by, and their colours on a map
pub const LEVELS: [(&str, &str, f64, u32); 5] = [("clear", "Clear", 0.05, 0x2f_a84f), ("light", "Light", 0.3, 0xd8_c33f), ("heavy", "Heavy", 0.55, 0xe0_812f), ("slow", "Slow", 0.8, 0xcf_3b2f), ("jammed", "Jammed", 1.0, 0x8a_1f1a)];
/// vehicles per kilometre and lane on an empty road, and where nothing moves
pub const FREE: f64 = 6.0;
pub const JAM: f64 = 140.0;
/// who drives where nobody says how
pub const DRIVERS: [f64; 2] = [0.97, 1.0];

fn unit(n: f64) -> f64 { if n.is_finite() { n.clamp(0.0, 1.0) } else { 0.0 } }
/// which level is nearest
pub fn level(density: f64) -> usize { let d = unit(density); (0..LEVELS.len()).fold(0, |b, i| if (LEVELS[i].2 - d).abs() < (LEVELS[b].2 - d).abs() { i } else { b }) }
/// its colour, between those of the levels on either side
pub fn tint(density: f64) -> u32 {
    let d = unit(density);
    // (below the first level the web takes the last colour with nothing of it: the first one's)
    let i = (0..LEVELS.len() - 1).find(|i| d >= LEVELS[*i].2 && d <= LEVELS[i + 1].2);
    let (a, b) = i.map_or((LEVELS[0], LEVELS[0]), |i| (LEVELS[i], LEVELS[i + 1]));
    let t = if b.2 - a.2 > 1e-6 { (d - a.2) / (b.2 - a.2) } else { 0.0 };
    [16, 8, 0].iter().fold(0, |c, s| { let v = |c: u32| f64::from(c >> s & 255); c | ((v(a.3) + (v(b.3) - v(a.3)) * t).round() as u32) << s })
}
/// Vehicles per kilometre and lane: with the square, for the difference is felt where there are few.
pub fn per_km(density: f64) -> f64 { let d = unit(density); FREE + (JAM - FREE) * d * d }
/// how many on so many metres of road with so many lanes
pub fn cars(metres: f64, lanes: f64, density: f64) -> u32 { if metres > 0.0 && lanes > 0.0 { (metres / 1000.0 * lanes * per_km(density)).round() as u32 } else { 0 } }
impl Busy {
    /// how busy it is this time
    pub fn roll(&self, rand: &mut dyn FnMut() -> f64) -> f64 { let (lo, hi) = self.span(); if hi <= lo { lo } else { lo + (hi - lo) * rand() } }
    fn span(&self) -> (f64, f64) { let lo = unit(self.density); (lo, self.most.map_or(lo, unit)) }
    /// what it will do, in a sentence
    pub fn say(&self) -> String {
        let (lo, hi) = self.span();
        let mut out = if hi > lo { format!("{} to {}: {:.0} to {:.0} cars a kilometre in each lane, chosen when the world starts", LEVELS[level(lo)].1, LEVELS[level(hi)].0, per_km(lo), per_km(hi)) } else { format!("{}: {:.0} cars a kilometre in each lane", LEVELS[level(lo)].1, per_km(lo)) };
        if let Some(o) = self.obey { out += &format!(" · {:.0}% stop for a red", unit(o) * 100.0) }
        if let Some(s) = self.speed { out += &format!(" · {s:.2}× the limit") }
        out
    }
}
fn size(ring: &[P]) -> f64 { (0..ring.len()).map(|i| { let (a, b) = (ring[i], ring[(i + 1) % ring.len()]); a[0] * b[1] - b[0] * a[1] }).sum::<f64>().abs() / 2.0 }
fn inside(ring: &[P], [x, y]: P) -> bool { let n = ring.len(); (0..n).filter(|i| { let (a, b) = (ring[*i], ring[(i + n - 1) % n]); (a[1] > y) != (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] }).count() % 2 == 1 }

/// one of them as it is now: `target` and `rate` are where it is going and how much of it in a second, 0 at once
#[derive(Clone, Debug)]
struct Live { zone: Zone, lo: P, hi: P, size: f64, density: f64, target: f64, rate: f64 }
/// The zones of a map. The smallest that a place is in counts there.
#[derive(Clone, Debug, Default)]
pub struct Zones { all: Vec<Live>, /** another number whenever one of them is busier or clearer than it was */ pub stamp: u32 }
impl Zones {
    /// `rand`: what chooses between least and most; without it, it is the least
    pub fn new(zones: Vec<Zone>, mut rand: Option<&mut dyn FnMut() -> f64>) -> Self {
        let all = zones.into_iter().filter(|z| z.ring.len() >= 3).map(|zone| {
            let (lo, hi) = zone.ring.iter().fold(([f64::MAX; 2], [f64::MIN; 2]), |(l, h), p| ([l[0].min(p[0]), l[1].min(p[1])], [h[0].max(p[0]), h[1].max(p[1])]));
            let density = zone.busy.as_ref().map_or(0.0, |b| match &mut rand { Some(r) => b.roll(*r), None => unit(b.density) });
            Live { lo, hi, size: size(&zone.ring), density, target: density, rate: 0.0, zone }
        }).collect();
        Zones { all, stamp: 0 }
    }
    pub fn len(&self) -> usize { self.all.len() }
    pub fn is_empty(&self) -> bool { self.all.is_empty() }
    /// each with how busy it is now
    pub fn list(&self) -> impl Iterator<Item = (&Zone, f64)> { self.all.iter().map(|l| (&l.zone, l.density)) }
    fn at(&self, p: P) -> Option<&Live> { self.all.iter().filter(|l| (0..2).all(|k| p[k] >= l.lo[k] && p[k] <= l.hi[k]) && inside(&l.zone.ring, p)).reduce(|a, b| if b.size < a.size { b } else { a }) }
    /// how busy it is at a place; 0 outside of all of them
    pub fn density(&self, p: P) -> f64 { self.at(p).map_or(0.0, |l| l.density) }
    /// the share of drivers who stop for a red light there, and how fast they go against the limit
    pub fn drivers(&self, p: P) -> [f64; 2] { let b = self.at(p).and_then(|l| l.zone.busy.as_ref()); [b.and_then(|b| b.obey).unwrap_or(DRIVERS[0]), b.and_then(|b| b.speed).unwrap_or(DRIVERS[1])] }
    /// Asks one to become busier or clearer within so many seconds. False: there is none of that name.
    pub fn trigger(&mut self, id: &str, density: f64, seconds: f64) -> bool {
        let Some(l) = self.all.iter_mut().find(|l| l.zone.id == id) else { return false };
        l.target = unit(density);
        l.rate = if seconds > 0.0 { (l.target - l.density).abs() / seconds } else { 0.0 };
        true
    }
    pub fn step(&mut self, dt: f64) {
        for l in self.all.iter_mut().filter(|l| l.density != l.target) {
            let by = l.rate * dt;
            l.density = if l.rate <= 0.0 { l.target } else if l.target > l.density { l.target.min(l.density + by) } else { l.target.max(l.density - by) };
            self.stamp = self.stamp.wrapping_add(1);
        }
    }
    /// What a document says, what is wrong with it, and what is odd about it.
    pub fn read(doc: &Value) -> (Vec<Zone>, Vec<String>, Vec<String>) {
        let (mut out, mut bad, mut odd): (Vec<Zone>, Vec<String>, Vec<String>) = (vec![], vec![], vec![]);
        let mut seen = std::collections::BTreeSet::new();
        for (i, v) in doc["zones"].as_array().into_iter().flatten().enumerate() {
            let id = v["id"].as_str().unwrap_or_default().to_string();
            let who = if id.is_empty() { format!("zones[{i}]") } else { format!("zone \"{id}\"") };
            let before = bad.len();
            if id.is_empty() { bad.push(format!("{who} has no id")) } else if !seen.insert(id.clone()) { bad.push(format!("{who} is used twice")) }
            if v["kind"] != "traffic" { bad.push(format!("{who} has kind {}; it must be one of traffic", v["kind"])) }
            let ring: Vec<P> = v["polygon"].as_array().into_iter().flatten().filter_map(|p| Some([p[0].as_f64()?, p[1].as_f64()?])).collect();
            if ring.len() < 3 { bad.push(format!("{who} needs at least three points")) } else if size(&ring) < 1.0 { odd.push(format!("{who} encloses less than a square metre, so nothing will ever be inside it")) }
            let t = &v["traffic"];
            if !t.is_object() { bad.push(format!("{who} is a traffic zone with no traffic on it")) }
            let n = |k: &str| t.get(k).map(|v| v.as_f64().unwrap_or(f64::NAN));
            let part = |n: f64| (0.0..=1.0).contains(&n);
            let b = Busy { density: n("density").unwrap_or(f64::NAN), most: n("densityMax"), obey: n("obeyRate"), speed: n("speedFactor") };
            if t.is_object() {
                if !part(b.density) { bad.push(format!("{who} density must be between 0 and 1")) }
                if let Some(m) = b.most { if !part(m) { bad.push(format!("{who} densityMax must be between 0 and 1")) } else if m < b.density { bad.push(format!("{who} densityMax {m} is below density {} — the swing has no room", b.density)) } }
                if b.obey.is_some_and(|o| !part(o)) { bad.push(format!("{who} obeyRate must be between 0 and 1")) }
                if let Some(s) = b.speed { if s.is_nan() || s <= 0.0 { bad.push(format!("{who} speedFactor must be a positive number")) } else if !(0.4..=1.6).contains(&s) { odd.push(format!("{who} speedFactor {s} is past anything a population of drivers does")) } }
            }
            if bad.len() == before { out.push(Zone { id, name: v["name"].as_str().unwrap_or_default().into(), ring, busy: Some(b) }) }
        }
        (out, bad, odd)
    }
}

/// a road cars are put on: `at` is a place so many metres along it, east and north
pub struct Chain<'a> { pub length: f64, /** of both ways together */ pub lanes: f64, pub two_way: bool, pub at: &'a dyn Fn(f64) -> P }
/// where one goes: which of the chains, how far along the chain, which lane of its own way from the middle, whether against it, and how busy it is there
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Slot { pub chain: usize, pub s: f64, pub lane: usize, pub back: bool, pub density: f64 }
/// `most` of them; `jitter`: how far one is from where it would be if all were as far apart, of that distance; `least`: m of a road that is one
#[derive(Clone, Copy, Debug)]
pub struct Plan { pub most: usize, pub jitter: f64, pub least: f64 }
impl Default for Plan { fn default() -> Self { Plan { most: 2000, jitter: 0.35, least: 30.0 } } }
/// how many lanes each way has: one at least, for a road of one lane still goes both ways
pub fn each_way(lanes: f64) -> usize { ((if lanes.is_finite() { lanes } else { 2.0 }) / 2.0).floor().max(1.0) as usize }
/// Where the cars go: as far apart as the density at each says, and a little off. Of too many as large a share is kept everywhere.
pub fn plan(chains: &[Chain], zones: &Zones, rand: &mut dyn FnMut() -> f64, how: Plan) -> Vec<Slot> {
    let mut out = vec![];
    let jitter = how.jitter.clamp(0.0, 0.5);
    for (chain, c) in chains.iter().enumerate().filter(|c| c.1.length > how.least) {
        let (lanes, ways): (usize, &[bool]) = if c.two_way { (each_way(c.lanes), &[false, true]) } else { (c.lanes.round().max(1.0) as usize, &[false]) };
        for &back in ways { for lane in 0..lanes {
            let mut s = rand() * 40.0;
            while s < c.length {
                let density = zones.density((c.at)(s));
                if density <= 0.0 { s += 1000.0 / per_km(0.0); continue }
                let gap = 1000.0 / per_km(density);
                let at = s + gap * jitter * (rand() * 2.0 - 1.0);
                if at > 0.0 && at < c.length { out.push(Slot { chain, s: at, lane, back, density }) }
                s += gap
            }
        } }
    }
    thin(&mut out, how.most);
    out
}
/// every so many-th of them, all over, until there are `most`
fn thin(v: &mut Vec<Slot>, most: usize) {
    if v.len() <= most { return }
    let (keep, mut sum) = (most as f64 / v.len() as f64, 0.0);
    v.retain(|_| { sum += keep; let k = sum >= 1.0; if k { sum -= 1.0 } k })
}
/// At most `most` of them: where it is busiest all stay, up to three in five, and the quieter places have what is left. So a jam is one on a map with
/// more roads than there are cars for.
pub fn densest(mut all: Vec<Slot>, most: usize) -> Vec<Slot> {
    if all.len() <= most { return all }
    all.sort_by(|a, b| b.density.total_cmp(&a.density));
    let mut out: Vec<Slot> = vec![];
    while !all.is_empty() && out.len() < most {
        let same = all.iter().take_while(|s| s.density == all[0].density).count();
        let mut some: Vec<Slot> = all.drain(..same).collect();
        // (in the middle of a town one zone could want them all: something is left for everywhere else)
        let room = most - out.len();
        thin(&mut some, if all.is_empty() { room } else { (room * 3).div_ceil(5) });
        out.append(&mut some)
    }
    out
}
/// the dice of a seed, as the web has them
pub fn dice(seed: u32) -> impl FnMut() -> f64 { let mut r = Rng::new(seed); move || r.next() }

#[cfg(test)]
mod tests {
    //! `test/zones.test.ts` and `test/trafficplan.test.ts` with their numbers
    use super::*;
    use serde_json::json;
    fn field(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> { vec![[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }
    fn zone(id: &str, ring: Vec<P>, busy: Busy) -> Zone { Zone { id: id.into(), name: id.into(), ring, busy: Some(busy) } }
    fn busy(density: f64) -> Busy { Busy { density, ..Busy::default() } }
    fn swing(density: f64, most: f64) -> Busy { Busy { density, most: Some(most), ..Busy::default() } }
    fn near(a: f64, b: f64) -> bool { (a - b).abs() < 5e-7 }
    #[test]
    fn inside_a_zone_it_counts_and_outside_there_is_nothing() {
        let z = Zones::new(vec![zone("town", field(0.0, 0.0, 100.0, 100.0), busy(0.8))], None);
        assert!(near(z.density([50.0, 50.0]), 0.8) && z.density([150.0, 50.0]) == 0.0 && Zones::default().density([0.0; 2]) == 0.0);
        let z = Zones::new(vec![zone("city", field(0.0, 0.0, 1000.0, 1000.0), busy(0.7)), zone("bypass", field(400.0, 400.0, 500.0, 500.0), busy(0.1))], None);
        assert!(near(z.density([10.0; 2]), 0.7) && near(z.density([450.0; 2]), 0.1));
        let z = Zones::new(vec![zone("lawless", field(0.0, 0.0, 10.0, 10.0), Busy { obey: Some(0.6), speed: Some(1.2), ..busy(0.5) })], None);
        assert_eq!((z.drivers([5.0; 2]), z.drivers([50.0; 2])), ([0.6, 1.2], [0.97, 1.0]));
        assert!(Zones::new(vec![zone("bad", vec![[0.0; 2], [1.0; 2]], busy(1.0))], None).is_empty());
    }
    #[test]
    fn it_swings_once_for_a_game() {
        for (b, r, d) in [(busy(0.9), 0.5, 0.9), (swing(0.2, 0.8), 0.0, 0.2), (swing(0.2, 0.8), 1.0, 0.8), (swing(0.2, 0.8), 0.5, 0.5), (swing(0.6, 0.3), 1.0, 0.6)] { assert!(near(b.roll(&mut || r), d), "{b:?}") }
        let of = |seed: Option<u32>| { let z = vec![zone("rush", field(0.0, 0.0, 100.0, 100.0), swing(0.0, 1.0))]; match seed { Some(s) => Zones::new(z, Some(&mut dice(s))), None => Zones::new(z, None) } };
        let a = of(Some(7));
        assert!(a.density([50.0; 2]) == a.density([51.0; 2]) && a.density([50.0; 2]) == of(Some(7)).density([50.0; 2]) && a.density([50.0; 2]) != of(Some(8)).density([50.0; 2]) && of(None).density([50.0; 2]) == 0.0);
    }
    #[test]
    fn a_density_is_a_number_of_cars_and_a_colour() {
        assert!(near(per_km(0.0), 6.0) && near(per_km(1.0), 140.0) && per_km(0.5) < 73.0);
        assert_eq!([cars(2000.0, 2.0, 1.0), cars(2000.0, 2.0, 0.0), cars(0.0, 2.0, 1.0), cars(2000.0, 0.0, 1.0)], [560, 24, 0, 0]);
        assert_eq!([level(0.0), level(1.0), level(0.55)].map(|i| LEVELS[i].0), ["clear", "jammed", "heavy"]);
        assert!(LEVELS.windows(2).all(|l| l[0].2 < l[1].2) && tint(0.05) == LEVELS[0].3 && tint(1.0) == LEVELS[4].3 && tint(0.0) == LEVELS[0].3);
        // half way from green to yellow
        assert_eq!(format!("{:06x}", tint(0.175)), "84b647");
        assert!(busy(1.0).say().starts_with("Jammed: 140 cars a kilometre") && swing(0.2, 0.9).say().contains("chosen when the world starts") && Busy { obey: Some(0.6), ..busy(0.5) }.say().contains("60% stop for a red"));
    }
    #[test]
    fn what_is_wrong_with_a_document() {
        let sq = json!([[0, 0], [1, 0], [1, 1], [0, 1]]);
        let (z, bad, _) = Zones::read(&json!({ "zones": [{ "id": "", "kind": "traffic", "polygon": sq, "traffic": { "density": 2 } }, { "id": "dup", "kind": "traffic", "polygon": sq, "traffic": { "density": 0.5, "densityMax": 0.2 } }, { "id": "dup", "kind": "weather", "polygon": sq, "traffic": { "density": 0.5 } }] }));
        let all = bad.join(" ");
        assert!(z.is_empty() && bad.len() >= 4 && ["has no id", "density must be between", "swing has no room", "used twice"].iter().all(|s| all.contains(s)), "{all}");
        let of = |s: f64| Zones::read(&json!({ "zones": [{ "id": "a", "kind": "traffic", "polygon": [[0, 0], [s, 0], [s, s], [0, s]], "traffic": { "density": 0.4 } }] }));
        let (good, tiny) = (of(100.0), of(0.5));
        assert!(good.1.is_empty() && good.2.is_empty() && good.0.len() == 1 && tiny.1.is_empty() && tiny.2.join(" ").contains("square metre"));
    }
    #[test]
    fn one_can_be_made_busier() {
        let build = || Zones::new(vec![zone("bridge", field(0.0, 0.0, 100.0, 100.0), busy(0.1)), zone("downtown", field(200.0, 0.0, 300.0, 100.0), busy(0.6))], None);
        let mut z = build();
        assert!(z.trigger("bridge", 1.0, 0.0) && near(z.density([50.0; 2]), 0.1));
        z.step(1.0 / 60.0);
        assert!(near(z.density([50.0; 2]), 1.0) && near(z.density([250.0, 50.0]), 0.6) && !z.trigger("nowhere", 1.0, 0.0));
        let mut z = build();
        z.trigger("bridge", 1.0, 10.0);
        z.step(1.0);
        assert!((0.1..0.3).contains(&z.density([50.0; 2])) && z.density([50.0; 2]) > 0.1);
        for _ in 0..20 { z.step(1.0) }
        assert!(near(z.density([50.0; 2]), 1.0));
        z.trigger("downtown", 1.0, 0.0);
        z.step(1.0 / 60.0);
        assert_eq!(cars(800.0, 2.0, z.density([250.0, 50.0])), 224);
    }
    /// straight roads to the east from the middle, so long and with so many lanes
    fn put(roads: &[(f64, f64)], ring: Vec<P>, density: f64, seed: u32, most: usize) -> Vec<Slot> {
        let at = |s: f64| [s, 0.0];
        let chains: Vec<Chain> = roads.iter().map(|r| Chain { length: r.0, lanes: r.1, two_way: true, at: &at }).collect();
        plan(&chains, &Zones::new(vec![zone("all", ring, busy(density))], None), &mut dice(seed), Plan { most, ..Plan::default() })
    }
    #[test]
    fn a_jam_keeps_its_cars() {
        let slot = |density: f64| Slot { chain: 0, s: 0.0, lane: 0, back: false, density };
        let all: Vec<Slot> = (0..1000).map(|i| slot(if i % 20 == 0 { 0.8 } else { 0.2 })).collect();
        let some = densest(all.clone(), 200);
        assert!(some.iter().filter(|s| s.density == 0.8).count() == 50 && (199..=200).contains(&some.len()));
        // and one that wants more than there are does not take them all
        let few = densest(all.clone(), 50);
        assert!((49..=50).contains(&few.len()) && (29..=30).contains(&few.iter().filter(|s| s.density == 0.8).count()));
        assert!(densest(all.clone(), 5000).len() == 1000 && densest(all, 0).is_empty());
    }
    #[test]
    fn cars_are_put_where_it_is_busy() {
        let wide = |x: f64| field(-100.0, -100.0, x, 100.0);
        let at = |s: f64| [s, 0.0];
        assert!(plan(&[Chain { length: 5000.0, lanes: 2.0, two_way: true, at: &at }], &Zones::default(), &mut dice(1), Plan::default()).is_empty());
        let (n, want) = (put(&[(1000.0, 2.0)], wide(2000.0), 0.5, 3, 2000).len() as f64, 2.0 * per_km(0.5));
        assert!(n > want * 0.8 && n < want * 1.2, "{n} {want}");
        assert!(put(&[(2000.0, 2.0)], wide(3000.0), 1.0, 5, 2000).len() > put(&[(2000.0, 2.0)], wide(3000.0), 0.05, 5, 2000).len() * 10);
        // where only half of a road is busy, the cars are on that half
        let half = put(&[(2000.0, 2.0)], field(0.0, -50.0, 1000.0, 50.0), 0.8, 11, 2000);
        assert!(half.len() > 10 && half.iter().all(|s| s.s <= 1010.0));
        // both ways and every lane
        let four = put(&[(1000.0, 4.0)], wide(3000.0), 0.6, 2, 2000);
        assert!([false, true].iter().all(|b| [0, 1].iter().all(|l| four.iter().any(|s| s.back == *b && s.lane == *l))) && four.iter().all(|s| s.lane < 2));
        assert_eq!([4.0, 1.0, 2.0].map(each_way), [2, 1, 1]);
        let two = put(&[(800.0, 2.0), (1200.0, 2.0)], wide(3000.0), 0.7, 4, 2000);
        assert!(two.iter().all(|s| s.s > 0.0 && s.s < [800.0, 1200.0][s.chain]) && [0, 1].iter().all(|c| two.iter().any(|s| s.chain == *c)));
        // too many are fewer everywhere, and not none at the end
        let most = put(&[(50_000.0, 2.0)], wide(100_000.0), 1.0, 6, 300);
        assert!(most.len() <= 300 && most.iter().any(|s| s.back && s.s > 45_000.0) && most.iter().any(|s| !s.back && s.s < 5000.0));
        assert!(put(&[(12.0, 2.0)], wide(3000.0), 1.0, 6, 2000).is_empty() && put(&[(1000.0, 2.0)], field(0.0, 200.0, 1000.0, 300.0), 1.0, 1, 2000).is_empty());
        let of = |seed| put(&[(1500.0, 2.0)], wide(3000.0), 0.5, seed, 2000);
        assert!(of(9) == of(9) && of(9) != of(10));
        // the web's for the same road and seed
        let nine = of(9);
        assert!(nine.len() == 118 && [19.972796962025317, 40.460546329113924, 63.74131341772151].iter().zip(&nine).all(|(a, b)| (a - b.s).abs() < 1e-9) && (nine[117].s - 1499.8838075949386).abs() < 1e-9);
    }
}
