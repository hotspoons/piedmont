//! One aircraft's way through the air, from reports some seconds apart: smooth between two of them, and carried on by its
//! own speed and turn after the last (`flights/track.ts`). Degrees, metres above the sea, radians clockwise from north, seconds.
use std::f64::consts::{PI, TAU};

/// metres to a degree of latitude
pub const LAT_M: f64 = 111_200.0;
/// s that a turn is believed to go on after the last word of it, and a climb
const TURN_ON: f64 = 14.0;
const CLIMB_ON: f64 = 40.0;

/// `ms` since 1970; `speed` over the ground and `climb`, m/s
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Report { pub ms: f64, pub lon: f64, pub lat: f64, pub alt: f64, pub speed: f64, pub track: f64, pub climb: f64, pub ground: bool }
/// where it is at a moment; `turn`: clockwise, radians a second
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pose { pub lon: f64, pub lat: f64, pub alt: f64, pub speed: f64, pub track: f64, pub climb: f64, pub turn: f64, pub ground: bool }

/// from one way to another by the shorter side
pub fn turn_by(a: f64, b: f64) -> f64 { let d = (b - a) % TAU; if d > PI { d - TAU } else if d < -PI { d + TAU } else { d } }
/// from 0 to `d` with these slopes at the ends: the value, its slope and its bend at t
fn cubic(d: f64, m0: f64, m1: f64, t: f64) -> [f64; 3] {
    let (c, k) = (3.0 * d - 2.0 * m0 - m1, m0 + m1 - 2.0 * d);
    [t * (m0 + t * (c + t * k)), m0 + t * (2.0 * c + 3.0 * t * k), 2.0 * c + 6.0 * k * t]
}

#[derive(Clone, Debug, Default)]
pub struct Track { pub reports: Vec<Report>, /** east, north and up, m, that the picture was off when a report came, and when */ slip: Option<[f64; 4]> }
impl Track {
    pub fn new(reports: Vec<Report>) -> Track { Track { reports, slip: None } }
    pub fn last(&self) -> Option<&Report> { self.reports.last() }
    /// a new report; `shown` is the moment on the screen, whose picture must not jump
    pub fn add(&mut self, r: Report, shown: f64) {
        let last = self.last().map(|l| l.ms);
        if last.is_some_and(|l| r.ms <= l + 200.0) { return }
        let was = last.filter(|l| shown > *l).and_then(|_| self.at(shown));
        self.reports.push(r);
        while self.reports.len() > 3 && self.reports[1].ms < shown { self.reports.remove(0); }
        self.slip = None;
        let (Some(was), Some(now)) = (was, self.at(shown)) else { return };
        let (e, n) = ((was.lon - now.lon) * LAT_M * now.lat.to_radians().cos(), (was.lat - now.lat) * LAT_M);
        // (further off than it can have been carried wrongly: it is somewhere else, and goes there)
        if e.hypot(n) < 4000.0 { self.slip = Some([e, n, was.alt - now.alt, shown]) }
    }
    /// none: nothing was ever heard of it
    pub fn at(&self, ms: f64) -> Option<Pose> {
        let mut p = self.pure(ms)?;
        if let Some([e, n, up, from]) = self.slip.filter(|s| ms >= s[3]) {
            let f = (-(ms - from) / 4000.0).exp();
            if f >= 0.01 { p.lon += e * f / (LAT_M * p.lat.to_radians().cos()); p.lat += n * f / LAT_M; p.alt += up * f }
        }
        Some(p)
    }
    fn pure(&self, ms: f64) -> Option<Pose> {
        let r = &self.reports;
        if r.is_empty() { return None }
        // (the last that is not later, or the first)
        let i = r.partition_point(|r| r.ms <= ms).saturating_sub(1);
        let a = &r[i];
        let Some(b) = r.get(i + 1).filter(|_| ms > a.ms) else { return Some(carried(a, i.checked_sub(1).map(|i| &r[i]), (ms - a.ms) / 1000.0)) };
        let long = (b.ms - a.ms) / 1000.0;
        let (t, k) = ((ms - a.ms) / 1000.0 / long, LAT_M * ((a.lat + b.lat) / 2.0).to_radians().cos());
        let (de, dn) = ((b.lon - a.lon) * k, (b.lat - a.lat) * LAT_M);
        let (gone, said) = (de.hypot(dn), (a.speed + b.speed) / 2.0 * long);
        // speeds that do not fit the way it made: a straight line at the pace it must have had
        let fits = gone > 1.0 && said > 0.0 && gone / said > 0.45 && gone / said < 1.6;
        let ve = |r: &Report| if fits { r.speed * long * r.track.sin() } else { de };
        let vn = |r: &Report| if fits { r.speed * long * r.track.cos() } else { dn };
        let (e, q, h) = (cubic(de, ve(a), ve(b), t), cubic(dn, vn(a), vn(b), t), cubic(b.alt - a.alt, a.climb * long, b.climb * long, t));
        let (east, north) = (e[1] / long, q[1] / long);
        let v = east.hypot(north);
        let moving = v > 4.0 && gone > 5.0;
        let up = b.alt - a.alt;
        Some(Pose {
            lon: a.lon + e[0] / k, lat: a.lat + q[0] / LAT_M,
            // (a height that swings past both ends is a climb that did not last)
            alt: a.alt + h[0].max(up.min(0.0) - 30.0).min(up.max(0.0) + 30.0),
            speed: v, track: if moving { east.atan2(north) } else { a.track + turn_by(a.track, b.track) * t }, climb: h[1] / long,
            ground: a.ground && b.ground, turn: if moving { (e[2] * north - east * q[2]) / (long * long * v * v) } else { 0.0 },
        })
    }
}
fn carried(a: &Report, before: Option<&Report>, s: f64) -> Pose {
    let since = before.map_or(0.0, |b| (a.ms - b.ms) / 1000.0);
    let w = before.filter(|_| since < 45.0 && !a.ground).map_or(0.0, |b| (turn_by(b.track, a.track) / since.max(1.0)).clamp(-0.05, 0.05));
    let bent = s.min(TURN_ON);
    let (end, on) = (a.track + w * bent, s - bent);
    let (mut e, mut n) = if w.abs() > 1e-4 { (a.speed / w * (a.track.cos() - end.cos()), a.speed / w * (end.sin() - a.track.sin())) } else { (a.speed * bent * a.track.sin(), a.speed * bent * a.track.cos()) };
    e += a.speed * on * end.sin();
    n += a.speed * on * end.cos();
    Pose { lon: a.lon + e / (LAT_M * a.lat.to_radians().cos()), lat: a.lat + n / LAT_M, alt: a.alt + a.climb * s.min(CLIMB_ON), speed: a.speed, track: end, climb: if s < CLIMB_ON { a.climb } else { 0.0 }, ground: a.ground, turn: if s < TURN_ON { w } else { 0.0 } }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_late_report_moves_nobody_at_once() {
        let r = |ms: f64, lon: f64| Report { ms, lon, lat: 39.0, alt: 3000.0, speed: 100.0, track: PI / 2.0, ..Default::default() };
        let mut t = Track::new(vec![r(0.0, -77.0)]);
        let was = t.at(20_000.0).unwrap();
        // it has gone 300 m further than it was thought to
        t.add(r(19_000.0, -77.0 + 2200.0 / (LAT_M * 39f64.to_radians().cos())), 20_000.0);
        let now = t.at(20_000.0).unwrap();
        assert!((was.lon - now.lon).abs() * LAT_M < 0.5, "{was:?} {now:?}");
        assert!((t.at(50_000.0).unwrap().lon - now.lon) * LAT_M * 39f64.to_radians().cos() > 3200.0);
        assert!(Track::default().at(0.0).is_none());
    }
}
