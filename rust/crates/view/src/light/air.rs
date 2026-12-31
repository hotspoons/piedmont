//! The air, computed: `visuals/atmosphere.ts`. Rayleigh, Mie and ozone through a shell round the earth, one bounce along
//! the ray and the rest as a series (Hillaire 2020). Out of one sum come the dome, the sun's colour, the sky's light
//! and the haze's colour, so they agree. The sun's irradiance over the air is 1.
use std::f64::consts::PI;

pub type Rgb = [f64; 3];
/// km: the ground and the top of the air
const RG: f64 = 6360.0;
const RT: f64 = 6460.0;
const RAYLEIGH: Rgb = [5.802e-3, 13.558e-3, 33.1e-3];
const RAYLEIGH_H: f64 = 8.0;
const MIE_S: f64 = 3.996e-3;
const MIE_A: f64 = 0.444e-3;
const MIE_H: f64 = 1.2;
const MIE_G: f64 = 0.78;
const OZONE: Rgb = [0.65e-3, 1.881e-3, 0.085e-3];
const EYE: f64 = 0.1;
pub const SKY: [usize; 2] = [48, 32];
const T: [usize; 2] = [64, 24];

pub fn luminance(c: Rgb) -> f64 { 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
/// along a ray from radius r, whose way up has the cosine mu, to the sphere of radius `to`
fn sphere(r: f64, mu: f64, to: f64) -> f64 { let d = r * r * (mu * mu - 1.0) + to * to; if d < 0.0 { -1.0 } else { -r * mu + d.sqrt() } }
fn grounded(r: f64, mu: f64) -> bool { mu < 0.0 && r * r * (mu * mu - 1.0) + RG * RG >= 0.0 }
fn extinction(h: f64, mie: f64) -> Rgb {
    let (dr, dm, oz) = ((-h / RAYLEIGH_H).exp(), (-h / MIE_H).exp() * mie * (MIE_S + MIE_A), (1.0 - (h - 25.0).abs() / 15.0).max(0.0));
    [0, 1, 2].map(|c| RAYLEIGH[c] * dr + dm + OZONE[c] * oz)
}
/// one amount of haze (1 clean air, 2 to 4 a humid summer), and how much light comes through it which way
struct Air { mie: f64, through: Vec<f32> }
impl Air {
    fn new(mie: f64) -> Self {
        let mut through = vec![0f32; T[0] * T[1] * 3];
        for j in 0..T[1] {
            let h = (j as f64 / (T[1] - 1) as f64).powi(2) * (RT - RG);
            for i in 0..T[0] {
                let x = i as f64 / (T[0] - 1) as f64 * 2.0 - 1.0;
                let (mu, r) = (x.signum() * x * x, RG + h);
                if grounded(r + 1e-3, mu) { continue }
                const N: usize = 40;
                let (len, mut t0, mut sum) = (sphere(r, mu, RT).max(0.0), 0.0, [0.0; 3]);
                for k in 0..N {
                    let t1 = len * ((k + 1) as f64 / N as f64).powi(2);
                    let t = (t0 + t1) / 2.0;
                    let e = extinction((r * r + t * t + 2.0 * r * mu * t).sqrt() - RG, mie);
                    for c in 0..3 { sum[c] += e[c] * (t1 - t0) }
                    t0 = t1;
                }
                for c in 0..3 { through[(j * T[0] + i) * 3 + c] = (-sum[c]).exp() as f32 }
            }
        }
        Air { mie, through }
    }
    fn through(&self, h: f64, mu: f64) -> Rgb {
        let x = mu.signum() * mu.abs().sqrt();
        let fx = ((x * 0.5 + 0.5) * (T[0] - 1) as f64).clamp(0.0, T[0] as f64 - 1.001);
        let fy = ((h.max(0.0) / (RT - RG)).sqrt() * (T[1] - 1) as f64).clamp(0.0, T[1] as f64 - 1.001);
        let (i, j) = (fx as usize, fy as usize);
        let (u, v, a) = (fx - i as f64, fy - j as f64, (j * T[0] + i) * 3);
        let at = |o: usize| f64::from(self.through[o]);
        let b = a + T[0] * 3;
        [0, 1, 2].map(|c| (at(a + c) * (1.0 - u) + at(a + 3 + c) * u) * (1.0 - v) + (at(b + c) * (1.0 - u) + at(b + 3 + c) * u) * v)
    }
}

pub struct Model {
    /// `SKY` by three: along, the way round from the sun, 0 to half a turn; down the rows, the root of the way from the horizon to overhead
    pub table: Vec<f32>,
    /// the sun's light on what faces it, and the sky's on level ground
    pub sun: Rgb, pub sky: Rgb,
    pub zenith: Rgb,
    /// just over the horizon, on the sun's side and on the other
    pub toward: Rgb, pub away: Rgb,
}
/// the sky near the ground for a sun `degrees` up
pub fn sky(degrees: f64, mie: f64) -> Model {
    let (air, albedo) = (Air::new((mie * 20.0).round() / 20.0), 0.15);
    let mie_s = mie * MIE_S;
    let (sy, sx) = degrees.to_radians().sin_cos();
    let mut table = vec![0f32; SKY[0] * SKY[1] * 3];
    let r0 = RG + EYE;
    // the disc is half a degree across, so it sets over a few minutes and not at once
    let up = ((degrees + 0.85) / 0.6).clamp(0.0, 1.0);
    let sun = air.through(EYE, sy).map(|v| v * up);
    const N: usize = 24;
    let g = MIE_G;
    for j in 0..SKY[1] {
        let (vy, vh) = ((j as f64 / (SKY[1] - 1) as f64).powi(2) * PI / 2.0).sin_cos();
        let len = sphere(r0, vy, RT);
        for i in 0..SKY[0] {
            let vx = vh * (i as f64 / (SKY[0] - 1) as f64 * PI).cos();
            let cos = vx * sx + vy * sy;
            let pr = 3.0 / (16.0 * PI) * (1.0 + cos * cos);
            let pm = 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + cos * cos) / ((2.0 + g * g) * (1.0 + g * g - 2.0 * g * cos).max(1e-4).powf(1.5));
            let (mut tr, mut l, mut t0) = ([1.0; 3], [0.0; 3], 0.0);
            for k in 0..N {
                let t1 = len * ((k + 1) as f64 / N as f64).powf(2.4);
                let (t, dt) = ((t0 + t1) / 2.0, t1 - t0);
                t0 = t1;
                let (y, x, z2) = (r0 + vy * t, vx * t, (vh * vh - vx * vx) * t * t);
                let r = (y * y + x * x + z2).sqrt();
                let (h, mu) = (r - RG, (y * sy + x * sx) / r);
                let e = extinction(h, air.mie);
                let s = if grounded(r, mu) { [0.0; 3] } else { air.through(h, mu) };
                let (dr, dm) = ((-h / RAYLEIGH_H).exp(), (-h / MIE_H).exp() * mie_s);
                // light that has bounced more than once comes from everywhere
                let ms = 0.5 * (mu * 1.6 + 0.32).clamp(0.0, 1.0) * (1.0 + albedo) / (4.0 * PI);
                for c in 0..3 {
                    let a = 1.0 - (-e[c] * 11.0).exp();
                    let m = ms * a / (1.0 - 0.62 * a) + ms * 0.35 * s[c];
                    let q = RAYLEIGH[c] * dr * (s[c] * pr + m) + dm * (s[c] * pm + m);
                    let x = (-e[c] * dt).exp();
                    l[c] += tr[c] * q * (1.0 - x) / e[c];
                    tr[c] *= x;
                }
            }
            for c in 0..3 { table[(j * SKY[0] + i) * 3 + c] = l[c] as f32 }
        }
    }
    let at = |i: usize, j: usize, c: usize| f64::from(table[(j * SKY[0] + i) * 3 + c]);
    let whole = [0, 1, 2].map(|c| (0..SKY[1] - 1).map(|j| {
        let a = |j: usize| ((j as f64 / (SKY[1] - 1) as f64).powi(2) * PI / 2.0).sin().powi(2);
        let row: f64 = (0..SKY[0] - 1).map(|i| (at(i, j, c) + at(i + 1, j, c) + at(i, j + 1, c) + at(i + 1, j + 1, c)) / 4.0).sum();
        (a(j + 1) - a(j)) / 2.0 * (row / (SKY[0] - 1) as f64) * 2.0 * PI
    }).sum());
    // about a degree and a half up
    let side = |from: usize| [0, 1, 2].map(|c| (0..SKY[0] / 2).map(|i| at(i + from, 4, c)).sum::<f64>() / (SKY[0] / 2) as f64);
    Model { sun, sky: whole, zenith: [0, 1, 2].map(|c| at(0, SKY[1] - 1, c)), toward: side(0), away: side(SKY[0] / 2), table }
}
