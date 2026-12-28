//! What follows from what, in air: `weather/relations.ts`. Textbook relations, so no map needs numbers of its own.
use super::{Air, Cell, Kind, Layer};

pub(super) fn mix(a: f64, b: f64, t: f64) -> f64 { a + (b - a) * t }
pub(super) fn smooth(lo: f64, hi: f64, v: f64) -> f64 { let t = ((v - lo) / (hi - lo)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }
/// 1 at the middle, falling away over `width`
pub(super) fn bump(v: f64, middle: f64, width: f64) -> f64 { (-((v - middle) / width).powi(2)).exp() }

/// height above the ground where air lifted off it turns to cloud (Espy)
pub fn condensation(temperature: f64, dew: f64) -> f64 { (125.0 * (temperature - dew)).max(0.0) }
/// hPa of water vapour that air can hold (Bolton 1980)
pub fn vapour(t: f64) -> f64 { 6.112 * ((17.67 * t) / (t + 243.5)).exp() }
/// 0 to 1
pub fn humidity(temperature: f64, dew: f64) -> f64 { (vapour(dew) / vapour(temperature)).clamp(0.0, 1.0) }
/// where the troposphere ends and anvils spread
pub(super) fn tropopause(lat: f64, summer: f64) -> f64 { 8300.0 + 8300.0 * lat.to_radians().cos().powi(2) + (summer - 0.5) * 1800.0 * lat.abs().to_radians().sin() }

/// Lifts air off the ground: the energy it gains, J/kg, and the height where it stops. `lapse`: how fast the air round it cools above its cloud base, K a km.
pub(super) fn lift(temperature: f64, dew: f64, lapse: f64, ceiling: f64) -> (f64, f64) {
    const STEP: f64 = 250.0;
    let base = condensation(temperature, dew);
    let mut parcel = temperature - 0.0098 * base;
    let (mut around, mut cape, mut top, mut z) = (parcel, 0.0, base, base);
    while z < ceiling + 1500.0 {
        let (k, p) = (parcel + 273.15, 1013.0 * (-z / 8000.0).exp());
        let e = vapour(parcel).min(p * 0.4);
        let w = (0.622 * e) / (p - e);
        let wet = (9.81 * (1.0 + (2.5e6 * w) / (287.0 * k))) / (1005.0 + (2.5e6 * 2.5e6 * w * 0.622) / (287.0 * k * k));
        parcel -= wet * STEP;
        if z < ceiling { around -= (lapse / 1000.0) * STEP }
        let push = (9.81 * (parcel - around)) / (around + 273.15);
        if push > 0.0 { cape += push * STEP; top = z + STEP } else if cape > 0.0 { break }
        z += STEP;
    }
    (cape * 0.6, top)
}
/// how far one can see, metres: damp swells the haze, and what falls stops light (Atlas 1953 for rain)
pub fn sight(rh: f64, rain: f64, kind: Kind) -> f64 {
    let haze = 0.1 * (1.0 - rh.clamp(0.0, 0.995)).powf(-0.55);
    let falling = if rain <= 0.0 { 0.0 } else { match kind { Kind::Snow => 1.6 * rain.powf(0.8), Kind::Sleet => 0.5 * rain.powf(0.63), _ => 0.24 * rain.powf(0.63) } };
    3912.0 / (haze + falling)
}
/// what reaches the ground, from the temperature there and of the warmest air on the way down
pub(super) fn rain_kind(ground: f64, aloft: f64) -> Kind {
    if ground > 2.0 { Kind::Rain } else if aloft < 0.0 { if ground < 1.0 { Kind::Snow } else { Kind::Sleet } } else if ground > 0.5 { Kind::Rain } else if aloft > 2.0 { Kind::Ice } else { Kind::Sleet }
}
/// rain at a point under the cells, mm an hour
pub fn rain_under(cells: &[Cell], x: f64, z: f64) -> f64 { cells.iter().filter(|c| c.rain > 0.0).map(|c| c.rain * (-((x - c.x).powi(2) + (z - c.z).powi(2)) / (0.8 * c.radius).powi(2)).exp()).sum() }

/// How much of the clear sky is shut off on a day so grey, looking `up` degrees over the horizon: the rim closes first,
/// for along it one looks under miles of cloud.
pub fn shut_off(grey: f64, up: f64) -> f64 { let over = grey.powf(2.5); over + (over.max(smooth(0.25, 0.85, grey)) - over) * (-up.max(0.0) / 9.0).exp() }

/// How much of a grey day it is, 0 to 1. A third of the sky in heaps is a fine day; it is the sheets that shut it. For
/// an eye `h` metres up, only what is over it.
pub fn overcast(air: &Air, cells: &[Cell], x: f64, z: f64, h: f64) -> f64 {
    let deep = |l: &Layer| (l.top - l.base.max(h)).max(0.0);
    let shut = |cover: f64, depth: f64, from: f64| smooth(from, 1.0, cover) * (1.0 - (-0.25 * depth).exp());
    let mut open = 1.0 - shut(air.heaps.cover, deep(&air.heaps) * air.heaps.extinction, 0.45);
    open *= 1.0 - shut(air.low.cover, deep(&air.low) * air.low.extinction, 0.35);
    open *= 1.0 - 0.8 * shut(air.mid.cover, deep(&air.mid) * air.mid.extinction * 2.0, 0.35);
    // ice is a veil the sun comes through; what is as thick as altostratus up there shuts the sky as that does
    let veil = deep(&air.high) * air.high.extinction;
    open *= 1.0 - (0.3 + 0.6 * smooth(1.0, 3.0, veil)) * shut(air.high.cover, veil * 2.0, 0.5);
    for c in cells.iter().filter(|c| h <= c.top) {
        let d = (x - c.x).hypot(z - c.z);
        open *= 1.0 - 0.95 * c.tower * (1.0 - smooth(c.radius * 0.7, c.radius * 2.0, d));
        open *= 1.0 - 0.45 * c.anvil * (1.0 - smooth(c.radius * 2.0, c.radius * 4.5, d));
    }
    0.95 * (1.0 - open)
}
/// How much of what falls on the ground falls past an eye `h` metres above it, 0 to 1: all of it under the cloud, less
/// and less up through it, and none over its top.
pub fn falling_at(air: &Air, cells: &[Cell], x: f64, z: f64, h: f64) -> f64 {
    let through = |base: f64, top: f64| 1.0 - smooth(base + (top - base) * 0.35, top, h);
    let shower = rain_under(cells, x, z);
    let steady = (air.rain - shower).max(0.0);
    if steady + shower <= 0.0 { return 1.0 }
    let deck = [&air.low, &air.mid, &air.heaps, &air.high].into_iter().find(|l| l.cover > 0.2);
    let sum = steady * deck.map_or_else(|| 1.0 - smooth(1500.0, 3000.0, h), |d| through(d.base, d.top)) + cells.iter().map(|c| rain_under(&[*c], x, z) * through(c.base, c.top)).sum::<f64>();
    (sum / (steady + shower)).clamp(0.0, 1.0)
}
