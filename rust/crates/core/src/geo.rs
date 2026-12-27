//! The ellipsoid, and a tile's place on it: `geo/wgs84.ts`, `geo/pyramid.ts` and the forward half of
//! `geo/raster.ts` in the shared engine.
use crate::jsmath::{cos, sin};

pub const WGS84_A: f64 = 6378137.0;
pub const WGS84_F: f64 = 1.0 / 298.257223563;
pub const WGS84_E2: f64 = WGS84_F * (2.0 - WGS84_F);
pub(crate) const DEG: f64 = core::f64::consts::PI / 180.0;

pub fn geodetic_to_ecef(lon: f64, lat: f64, h: f64) -> [f64; 3] {
    let (la, lo) = (lat * DEG, lon * DEG);
    let (sl, cl) = (sin(la), cos(la));
    let n = WGS84_A / (1.0 - WGS84_E2 * sl * sl).sqrt();
    [(n + h) * cl * cos(lo), (n + h) * cl * sin(lo), (n * (1.0 - WGS84_E2) + h) * sl]
}

/// a local tangent frame: metres east, north and up of a point on the Earth
#[derive(Clone, Copy, Debug)]
pub struct Anchor { pub ecef: [f64; 3], pub e: [f64; 3], pub n: [f64; 3], pub u: [f64; 3] }
impl Anchor {
    pub fn new(lon: f64, lat: f64, h: f64) -> Self {
        let (la, lo) = (lat * DEG, lon * DEG);
        let (sla, cla, slo, clo) = (sin(la), cos(la), sin(lo), cos(lo));
        Anchor { ecef: geodetic_to_ecef(lon, lat, h), e: [-slo, clo, 0.0], n: [-sla * clo, -sla * slo, cla], u: [cla * clo, cla * slo, sla] }
    }
    pub fn to_local(&self, lon: f64, lat: f64, h: f64) -> [f64; 3] {
        let p = geodetic_to_ecef(lon, lat, h);
        let (dx, dy, dz) = (p[0] - self.ecef[0], p[1] - self.ecef[1], p[2] - self.ecef[2]);
        [self.e, self.n, self.u].map(|a| a[0] * dx + a[1] * dy + a[2] * dz)
    }
}

/// a tile of the geographic quadtree: (west, south, east, north) in degrees
pub fn tile_bounds(z: u32, x: u32, y: u32) -> [f64; 4] {
    let (cols, rows) = (f64::from(1u32 << (z + 1)), f64::from(1u32 << z));
    let (x, y) = (f64::from(x), f64::from(y));
    [-180.0 + (x * 360.0) / cols, 90.0 - ((y + 1.0) * 180.0) / rows, -180.0 + ((x + 1.0) * 360.0) / cols, 90.0 - (y * 180.0) / rows]
}

/// where a tile's pixels stand: four corners and what lies between them
#[derive(Clone, Copy)]
pub struct TileFrame { pub bounds: [f64; 4], pub anchor: Anchor }
impl TileFrame {
    /// `u` west to east, `v` north to south, each 0 to 1
    pub fn to_enu(&self, u: f64, v: f64, h: f64) -> [f64; 3] {
        let [w, s, e, n] = self.bounds;
        let (fu, fv) = (u.clamp(0.0, 1.0), (1.0 - v).clamp(0.0, 1.0));
        // (the last lattice cell is also the first: floor(1) is held at 0)
        let (w0, w1, w2, w3) = ((1.0 - fv) * (1.0 - fu), (1.0 - fv) * fu, fv * (1.0 - fu), fv * fu);
        self.anchor.to_local(w * w0 + e * w1 + w * w2 + e * w3, s * w0 + s * w1 + n * w2 + n * w3, h)
    }
}
