//! Where the sun and the moon are: `visuals/sun.ts` (NOAA's solar position) and the moon of `visuals/celestial.ts` (Meeus,
//! abridged). `ms` is a time in UTC, since 1970. Directions are the scene's: x east, y up, z south.
use std::f64::consts::PI;

/// degrees over the horizon with the air's bending, and clockwise from north
pub fn sun(ms: f64, lat: f64, lon: f64) -> (f64, f64) {
    let (s, c, r) = (|d: f64| d.to_radians().sin(), |d: f64| d.to_radians().cos(), 1f64.to_radians());
    let t = (ms / 86_400_000.0 + 2_440_587.5 - 2_451_545.0) / 36_525.0;
    let l0 = (280.46646 + t * (36_000.76983 + t * 0.0003032)) % 360.0;
    let m = 357.52911 + t * (35_999.05029 - 0.0001537 * t);
    let e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    let centre = s(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) + s(2.0 * m) * (0.019993 - 0.000101 * t) + s(3.0 * m) * 0.000289;
    let omega = 125.04 - 1934.136 * t;
    let long = l0 + centre - 0.00569 - 0.00478 * s(omega);
    let seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
    let tilt = 23.0 + (26.0 + seconds / 60.0) / 60.0 + 0.00256 * c(omega);
    let dec = (s(tilt) * s(long)).asin();
    let y = (tilt / 2.0).to_radians().tan().powi(2);
    // minutes the sun is ahead of the clock
    let ahead = 4.0 * (y * s(2.0 * l0) - 2.0 * e * s(m) + 4.0 * e * y * s(m) * c(2.0 * l0) - 0.5 * y * y * s(4.0 * l0) - 1.25 * e * e * s(2.0 * m)) / r;
    let solar = ((ms / 60_000.0).rem_euclid(1440.0) + ahead + 4.0 * lon + 1440.0) % 1440.0;
    let hour = if solar / 4.0 < 0.0 { solar / 4.0 + 180.0 } else { solar / 4.0 - 180.0 };
    let la = lat.to_radians();
    let zenith = (la.sin() * dec.sin() + la.cos() * dec.cos() * c(hour)).clamp(-1.0, 1.0).acos();
    let up = 90.0 - zenith.to_degrees();
    let te = up.to_radians().tan();
    let bent = if up > 85.0 { 0.0 } else if up > 5.0 { 58.1 / te - 0.07 / te.powi(3) + 0.000086 / te.powi(5) } else if up > -0.575 { 1735.0 + up * (-518.2 + up * (103.4 + up * (-12.79 + up * 0.711))) } else { -20.772 / te };
    let wide = la.cos() * zenith.sin();
    let round = if wide.abs() > 1e-9 {
        let a = ((la.sin() * zenith.cos() - dec.sin()) / wide).clamp(-1.0, 1.0).acos().to_degrees();
        if hour > 0.0 { (a + 180.0) % 360.0 } else { (540.0 - a) % 360.0 }
    } else if lat > 0.0 { 180.0 } else { 0.0 };
    (up + bent / 3600.0, round)
}
pub fn way(up: f64, round: f64) -> [f64; 3] { let ((s, h), (e, n)) = (up.to_radians().sin_cos(), round.to_radians().sin_cos()); [h * e, s, -h * n] }
/// degrees the stars have turned over a place
fn turned(ms: f64, lon: f64) -> f64 { let d = ms / 86_400_000.0 + 2_440_587.5 - 2_451_545.0; let t = d / 36_525.0; (280.46061837 + 360.98564736629 * d + 0.000387933 * t * t - t * t * t / 38_710_000.0 + lon).rem_euclid(360.0) }
/// From the stars' own frame (x to where the sun stands when spring begins, z to the pole) to the scene's: three rows, east, up and south.
pub fn stars(ms: f64, lat: f64, lon: f64) -> [[f64; 3]; 3] {
    let ((s, c), (sp, cp)) = (turned(ms, lon).to_radians().sin_cos(), lat.to_radians().sin_cos());
    [[-s, c, 0.0], [cp * c, cp * s, sp], [sp * c, sp * s, -cp]]
}
/// which way the moon is, and how much of it is lit
pub fn moon(ms: f64, lat: f64, lon: f64) -> ([f64; 3], f64) {
    let jd = ms / 86_400_000.0 + 2_440_587.5;
    let t = (jd - 2_451_545.0) / 36_525.0;
    let s = |d: f64| d.to_radians().sin();
    let (m, mp, d, f) = (357.5291 + 35_999.0503 * t, 134.963 + 477_198.8676 * t, 297.8502 + 445_267.1115 * t, 93.272 + 483_202.0175 * t);
    let l = (218.316 + 481_267.8813 * t + 6.289 * s(mp) + 1.274 * s(2.0 * d - mp) + 0.658 * s(2.0 * d) + 0.214 * s(2.0 * mp) - 0.186 * s(m) - 0.114 * s(2.0 * f)).to_radians();
    let b = (5.128 * s(f) + 0.281 * s(mp + f) - 0.278 * s(f - mp) - 0.173 * s(2.0 * d - f)).to_radians();
    let eps = (23.439 - 0.0000004 * (jd - 2_451_545.0)).to_radians();
    let ra = (l.sin() * eps.cos() - b.tan() * eps.sin()).atan2(l.cos());
    let dec = (b.sin() * eps.cos() + b.cos() * eps.sin() * l.sin()).asin();
    let seen = (280.46646 + 36_000.76983 * t + 0.0003032 * t * t).to_radians() + (1.914602 - 0.004817 * t).to_radians() * s(m) + 0.019993f64.to_radians() * s(2.0 * m);
    let lit = (1.0 - b.cos() * (l - seen).cos()) / 2.0;
    // from the stars' frame to the place's: the hour of the stars there, and its latitude
    let (h, la) = (turned(ms, lon).to_radians() - ra.rem_euclid(2.0 * PI), lat.to_radians());
    ([-dec.cos() * h.sin(), la.sin() * dec.sin() + la.cos() * dec.cos() * h.cos(), -(la.cos() * dec.sin() - la.sin() * dec.cos() * h.cos())], lit)
}
