//! Weather made up from a place's climate: `weather/simulated.ts` and `weather/climate.ts`. Seeded, the same for the
//! same place and moment, and any moment can be asked for on its own.
//!
//! Three sizes of thing. Fronts cross every few days: warm and damp ahead, a band of rain, clear cold air behind. A day
//! warms and cools, and its heat sends up cumulus. And where lifted air has the energy, cells grow into storms, rain
//! out and die inside an hour or two.
use super::{relations::*, wind_at, Air, Cell, Kind, Layer, Wind};
use std::{collections::HashMap, f64::consts::PI};

type Year = [f64; 12];
/// a place's ordinary year, twelve months of means: temperature, its daily highest and lowest, dew point, pressure, wind, the bearing it comes from, rain in mm a day, share of cloud
#[derive(Clone, Copy, Debug)]
pub struct Climate { pub t: Year, pub hi: Year, pub lo: Year, pub dew: Year, pub p: Year, pub wind: Year, pub from: Year, pub rain: Year, pub cloud: Year }
impl Climate {
    /// a lowland place at this latitude, neither coast nor desert: good to a few degrees
    pub fn guess(lat: f64) -> Self {
        let far = lat.abs();
        let (mean, swing) = (27.5 - 0.0085 * far * far, (0.33 * far).min(20.0));
        // warmest a month after midsummer, on either side of the equator
        let warm: Year = std::array::from_fn(|m| (((m as f64 - if lat >= 0.0 { 6.6 } else { 0.6 }) * PI) / 6.0).cos());
        let t = warm.map(|w| mean + swing * w);
        let wet = if far < 12.0 { 6.0 } else if far < 30.0 { 2.2 } else if far < 60.0 { 2.9 } else { 1.2 };
        Climate {
            t, hi: t.map(|v| v + 5.5), lo: t.map(|v| v - 5.5), dew: std::array::from_fn(|m| t[m] - 5.5 - 0.8 * warm[m]), p: warm.map(|w| 1015.0 - w), wind: warm.map(|w| 3.6 - 0.8 * w),
            // the trades, the westerlies, the polar easterlies
            from: [if far < 28.0 { if lat >= 0.0 { 60.0 } else { 120.0 } } else if far < 62.0 { 250.0 } else { 70.0 }; 12],
            rain: warm.map(|w| wet * (1.0 + 0.25 * w)), cloud: warm.map(|w| if far > 30.0 { 0.6 - 0.05 * w } else { 0.5 }),
        }
    }
}
/// a month's numbers at a moment of the year, straight between the middles of the months; `of` 0 to 12
fn monthly(v: &Year, of: f64) -> f64 { let m = (of - 0.5).rem_euclid(12.0); let i = (m.floor() as usize).min(11); v[i] + (v[(i + 1) % 12] - v[i]) * (m - i as f64) }
fn bearing(v: &Year, of: f64) -> f64 { let r = v.map(f64::to_radians); (monthly(&r.map(f64::sin), of).atan2(monthly(&r.map(f64::cos), of)).to_degrees() + 360.0) % 360.0 }
/// the month, from 0, the day of it and the hour, UTC
fn date(ms: f64) -> (f64, f64, f64) {
    let (day, hour) = ((ms / 86_400_000.0).floor(), (ms.rem_euclid(86_400_000.0) / 3_600_000.0).floor());
    let z = day as i64 + 719_468;
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    (((mp + 2) % 12) as f64, (doy - (153 * mp + 2) / 5 + 1) as f64, hour)
}

const HOUR: f64 = 3_600_000.0;
/// hours from one front to the next, on average; and how fast they come, m/s, and which way
const SLOT: f64 = 100.0;
const FRONT: [f64; 3] = [0.94, 0.34, 11.0];
/// the lattice cells are born on: metres, and minutes; and how far off they are kept
const GRID: f64 = 21_000.0;
const BIRTH: f64 = 30.0;
const REGION: f64 = 80_000.0;

fn hash(seed: i32, a: i32, b: i32, c: i32) -> f64 {
    let m = i32::wrapping_mul;
    let mut h = (m(a, 0x27d4eb2d) ^ m(b, 0x165667b1) ^ m(c, 0x9e3779b1_u32 as i32) ^ m(seed.wrapping_add(1), 0x85ebca6b_u32 as i32)) as u32;
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a2d39);
    f64::from(h ^ (h >> 15)) / 4_294_967_296.0
}
#[derive(Clone, Copy)]
struct Birth { at: f64, x: f64, z: f64, v: [f64; 2], life: f64, radius: f64, base: f64, top: f64, rain: f64, flashes: f64 }
pub struct Simulated { climate: Climate, lat: f64, lon: f64, seed: i32, /** cells by the place and time they were born */ born: HashMap<(i32, i32, i32), Option<Birth>>, /** how many places are asked for in turn: as much more is kept */ pub places: usize }
struct Front { since: f64, strong: f64, wet: f64 }
impl Simulated {
    /// `place`: degrees east and north
    pub fn new([lon, lat]: [f64; 2], climate: Option<Climate>) -> Self { let r = |v: f64| (v * 20.0 + 0.5).floor() as i32; Simulated { climate: climate.unwrap_or_else(|| Climate::guess(lat)), lat, lon, seed: r(lat) * 7919 + r(lon), born: HashMap::new(), places: 1 } }
    /// wandering, -1 to 1, a new direction every `hours`
    fn wander(&self, id: i32, h: f64, hours: f64) -> f64 { let t = h / hours; let i = t.floor(); let f = t - i; 2.0 * mix(hash(self.seed, i as i32, id, 1), hash(self.seed, i as i32 + 1, id, 1), f * f * (3.0 - 2.0 * f)) - 1.0 }
    /// the last front and the next two: hours since each crossed here, negative for one still to come
    fn fronts(&self, h: f64) -> [Front; 3] {
        let k = (h / SLOT).floor() as i32;
        [k - 1, k, k + 1].map(|i| { let r = |n| hash(self.seed, i, n, 2); Front { since: h - (f64::from(i) + 0.25 + 0.5 * r(0)) * SLOT, strong: 0.35 + 0.65 * r(1), wet: 0.3 + 1.4 * r(2) } })
    }
    pub fn at(&self, x: f64, z: f64, ms: f64) -> Air {
        let c = &self.climate;
        let (month, day, hours) = date(ms);
        let month = month + (day - 1.0 + hours / 24.0) / 30.5;
        let m = |v: &Year| monthly(v, month);
        // weather arrives: what is here now was upwind a while ago
        let h = ms / HOUR - (x * FRONT[0] + z * FRONT[1]) / FRONT[2] / 3600.0;
        let hour = (ms / HOUR + self.lon / 15.0).rem_euclid(24.0);
        // 0 in the coldest month, 1 in the warmest, of this place
        let (lowest, highest) = (c.t.iter().copied().fold(f64::MAX, f64::min), c.t.iter().copied().fold(f64::MIN, f64::max));
        let summer = if highest - lowest > 3.0 { ((m(&c.t) - lowest) / (highest - lowest)).clamp(0.0, 1.0) } else { 0.8 };
        // fronts belong to the westerlies, and are half asleep in summer
        let zone = smooth(18.0, 38.0, self.lat.abs()) * mix(1.0, 0.55, summer);
        let (mut pressure, mut warm, mut damp) = (6.0 * self.wander(1, h, 60.0), 1.6 * self.wander(2, h, 40.0), 1.5 * self.wander(3, h, 30.0));
        let (mut turn, mut gale) = (35.0 * self.wander(4, h, 30.0), 0.25 * self.wander(5, h, 14.0));
        let (mut low, mut mid, mut high, mut steady, mut behind, mut near) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
        for f in self.fronts(h) {
            let (s, a) = (f.since, f.strong * zone);
            pressure += a * (-15.0 * bump(s, 0.0, 15.0) + 8.0 * bump(s, 40.0, 26.0));
            warm += a * (5.0 * bump(s, -12.0, 15.0) - 6.5 * bump(s, 22.0, 24.0));
            damp += a * (4.0 * bump(s, -8.0, 15.0) - 7.5 * bump(s, 24.0, 22.0));
            turn += a * (-75.0 * bump(s, -10.0, 14.0) + 65.0 * bump(s, 14.0, 18.0));
            gale += a * 1.3 * bump(s, 2.0, 12.0);
            high = high.max(a * 1.5 * bump(s, -26.0, 12.0));
            mid = mid.max(a * 1.6 * bump(s, -11.0, 9.0));
            low = low.max(a * 1.9 * f.wet.powf(0.4) * bump(s, 0.0, 9.0));
            behind = behind.max(a * 1.3 * bump(s, 15.0, 9.0));
            steady += a * f.wet * bump(s, -1.0, 5.0);
            near = near.max(a * bump(s, 0.0, 4.0));
        }
        // cloud that owes nothing to a front, about as much of it as the place has
        let cloudy = m(&c.cloud);
        low = low.max(smooth(1.0 - cloudy * 0.78, 1.12 - cloudy * 0.45, 0.5 + 0.5 * self.wander(6, h, 17.0))).clamp(0.0, 1.0);
        mid = mid.max(0.8 * smooth(1.0 - cloudy * 0.7, 1.2 - cloudy * 0.3, 0.5 + 0.5 * self.wander(7, h, 11.0))).clamp(0.0, 1.0);
        high = high.max(0.85 * smooth(0.95 - cloudy * 0.8, 1.2, 0.5 + 0.5 * self.wander(8, h, 13.0))).clamp(0.0, 1.0);
        // the day: coldest at dawn, warmest at three; a grey one hardly moves
        let range = (m(&c.hi) - m(&c.lo)).max(2.0) * (1.15 - 0.75 * low);
        let day = if (6.0..15.0).contains(&hour) { -(((hour - 6.0) / 9.0) * PI).cos() } else { ((if hour < 6.0 { hour + 9.0 } else { hour - 15.0 } / 15.0) * PI).cos() };
        let temperature = m(&c.t) + warm * mix(1.25, 0.6, summer) + (range / 2.0) * day;
        let dew = (temperature - 0.2).min(m(&c.dew) + damp * mix(1.3, 0.55, summer) + 0.4 * day);
        let rh = humidity(temperature, dew);
        // the sun has to have been at the ground for a while
        let heated = smooth(8.5, 12.5, hour) * (1.0 - smooth(17.0, 20.5, hour)) * (1.0 - 0.85 * low);
        let lapse = 6.35 + 0.45 * self.wander(9, h, 26.0) + 0.5 * near + 0.35 * behind;
        let ceiling = tropopause(self.lat, summer);
        let (cape, _) = lift(temperature, dew, lapse, ceiling);
        let from = (bearing(&c.from, month) + turn + 360.0) % 360.0;
        let speed = (m(&c.wind) * (1.0 + gale) * mix(0.75, 1.15, heated)).max(0.4);
        // aloft it backs into the west and blows harder, most of all in winter
        let west = if self.lat.abs() > 25.0 { 262.0 + 0.25 * turn } else { from };
        let jet = mix(34.0, 13.0, summer) * smooth(12.0, 40.0, self.lat.abs()) + 6.0;
        let short = ((west - from + 540.0) % 360.0) - 180.0;
        // the fronts' share of the rain that falls here, spread over the hours a front rains
        let front = m(&c.rain) * (SLOT / 24.0) * mix(0.95, 0.4, summer * smooth(15.0, 30.0, m(&c.t) + 8.0));
        let rain = smooth(0.4, 0.8, low) * if zone > 0.05 { (steady / 8.9) * front * mix(1.7, 3.4, summer) } else { 0.0 };
        let kind: Kind = rain_kind(temperature, temperature + 1.5 - 5.0 * behind + 3.5 * near + 2.0 * self.wander(10, h, 20.0));
        let base = condensation(temperature, dew).max(250.0);
        let low_base = ((base * 0.85 + 120.0).min(2200.0) - 250.0 * smooth(0.0, 1.5, rain)).max(120.0);
        let wind = |height, speed, k: f64| Wind { height, speed, from: if k == 0.0 { from } else { (from + short * k + 360.0) % 360.0 } };
        Air {
            temperature, dew, pressure: m(&c.p) + pressure, rain, kind, cape: cape * mix(0.2, 1.0, heated), visibility: sight(rh, rain, kind),
            winds: [wind(10.0, speed, 0.0), wind(1500.0, speed * 1.7 + 1.0, 0.25), wind(5500.0, speed * 0.9 + jet * 0.5, 0.75), wind(ceiling - 500.0, speed * 0.6 + jet, 1.0)],
            heaps: Layer { cover: (0.62 * smooth(0.32, 0.8, rh) + 0.12 * behind).clamp(0.0, 1.0) * heated, base, top: base + 450.0 + 1700.0 * smooth(50.0, 1500.0, cape), extinction: 0.034, broken: 1.0 },
            low: Layer { cover: low, base: low_base, top: low_base + mix(380.0, 1500.0, smooth(0.1, 1.5, rain)), extinction: 0.028, broken: (behind * 1.4 + heated * 0.5 + (1.0 - low) * 0.9 - 0.8 * near).clamp(0.0, 1.0) },
            mid: Layer { cover: mid, base: 3700.0, top: 3700.0 + mix(350.0, 1500.0, smooth(0.6, 1.0, mid) * smooth(0.1, 0.6, near)), extinction: 0.008, broken: 1.0 - smooth(0.5, 0.95, mid) },
            high: Layer { cover: high, base: ceiling * 0.72, top: ceiling * 0.72 + 900.0, extinction: 0.0009, broken: 1.0 - 0.8 * smooth(0.55, 1.0, high) },
        }
    }
    /// every cell within a map-sized region of the point
    pub fn cells(&mut self, x: f64, z: f64, ms: f64) -> Vec<Cell> {
        let minute = ms / 60_000.0;
        let last = (minute / BIRTH).floor() as i32;
        if self.born.len() > 3000 * self.places { self.born.clear() }
        // a cell may have come some way since it was born, up to this far
        let reach = REGION + 60_000.0;
        let on = |v: f64| (v / GRID).floor() as i32;
        let mut out = vec![];
        for k in last - 4..=last { for i in on(x - reach)..=on(x + reach) { for j in on(z - reach)..=on(z + reach) {
            let b = match self.born.get(&(k, i, j)) { Some(b) => *b, None => { let b = self.birth(k, i, j); self.born.insert((k, i, j), b); b } };
            let Some(b) = b else { continue };
            let age = (minute - b.at) / b.life;
            if age <= 0.0 || age >= 1.0 { continue }
            let s = (minute - b.at) * 60.0;
            let (cx, cz) = (b.x + b.v[0] * s, b.z + b.v[1] * s);
            if (cx - x).abs() > REGION || (cz - z).abs() > REGION { continue }
            // up in a third of its life, rains through the middle of it, and leaves its anvil behind
            let (grown, gone, deep) = (smooth(0.0, 0.34, age), smooth(0.68, 1.0, age), smooth(5000.0, 9000.0, b.top));
            out.push(Cell {
                x: cx, z: cz, radius: b.radius * mix(0.45, 1.0, grown), base: b.base, top: mix(b.base + 900.0, b.top, smooth(0.0, 0.42, age)), tower: grown * (1.0 - gone),
                anvil: deep * smooth(0.3, 0.6, age) * (1.0 - smooth(0.9, 1.0, age)), rain: b.rain * smooth(0.24, 0.42, age) * (1.0 - smooth(0.62, 0.9, age)), flashes: deep * b.flashes * smooth(0.3, 0.45, age) * (1.0 - smooth(0.6, 0.85, age)),
            });
        } } }
        out
    }
    fn birth(&self, k: i32, i: i32, j: i32) -> Option<Birth> {
        let r = |n: i32| hash(self.seed + n, k, i, j);
        let (at, x, z) = ((f64::from(k) + r(1)) * BIRTH, (f64::from(i) + r(2)) * GRID, (f64::from(j) + r(3)) * GRID);
        let air = self.at(x, z, at * 60_000.0);
        if air.cape < 200.0 { return None }
        // heat alone sends up a few; a front sends up a line of them
        let h = at / 60.0 - (x * FRONT[0] + z * FRONT[1]) / FRONT[2] / 3600.0;
        let front = self.fronts(h).iter().map(|f| f.strong * bump(f.since, -2.0, 2.6)).fold(f64::MIN, f64::max);
        let chance = smooth(150.0, 1900.0, air.cape) * (0.075 + 0.4 * front * smooth(18.0, 38.0, self.lat.abs())) * (monthly(&self.climate.rain, date(at * 60_000.0).0 + 0.5) / 3.0).clamp(0.15, 1.6);
        if r(4) > chance { return None }
        let (_, up) = lift(air.temperature, air.dew, 6.6, tropopause(self.lat, 0.8));
        let (strong, size) = (smooth(200.0, 2300.0, air.cape), 0.6 + 0.6 * r(5));
        let top = (up.min(tropopause(self.lat, 0.8)) * mix(0.55, 1.0, (strong * 0.8 + 0.4 * r(6)).clamp(0.0, 1.0))).max(air.heaps.base + 2500.0);
        Some(Birth { at, x, z, v: wind_at(&air, 4500.0).map(|v| v * 0.85), life: mix(55.0, 110.0, strong * r(7)), radius: mix(2200.0, 5600.0, strong) * size, base: air.heaps.base, top, rain: mix(12.0, 95.0, strong) * size, flashes: 6.0 * strong * size })
    }
}
