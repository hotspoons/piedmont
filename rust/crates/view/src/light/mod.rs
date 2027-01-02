//! The light of an hour: `applySky` and `daylight` of the web game's `main.ts` with the settings as they are shipped.
//! What the renderer gets is plain numbers (`Light`) and the sky as a small table.
//!
//! The exposure is folded into the light: a sunlit white is about 1, so that lamps and windows keep their places. The
//! share between sun and sky, which gives a scene its shape, is as the air makes it.
pub mod air;
pub use piedmont_engine::sun;
use air::{luminance, Model, Rgb};
use piedmont_engine::{looks::{day_there, season_on, Knob, Numbers}, weather::shut_off};
use piedmont_tune::{Row, Tuned};
use piedmont_render::{Light, Sky};
use std::{f64::consts::PI, sync::Arc};

/// a colour as it is written, sRGB, as light
pub fn hex(c: u32) -> Rgb { [16, 8, 0].map(|s| { let v = f64::from((c >> s) & 255) / 255.0; if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } }) }
fn step(v: f64, a: f64, b: f64) -> f64 { let t = ((v - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }
fn mix(a: Rgb, b: Rgb, t: f64) -> Rgb { [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * t) }
fn by(a: Rgb, k: f64) -> Rgb { a.map(|v| v * k) }
fn add(a: Rgb, b: Rgb) -> Rgb { [0, 1, 2].map(|i| a[i] + b[i]) }
fn v4(a: Rgb, w: f64) -> [f32; 4] { [a[0] as f32, a[1] as f32, a[2] as f32, w as f32] }

/// what a season does to the light: `visuals/season.ts`
#[derive(Clone, Copy, Debug)]
pub struct Season { /** the day of the year that stands for it */ pub day: f64, pub ground: u32, pub sky: u32, pub fog: f64, pub sun: (u32, f64), pub ambient: (u32, u32, f64), /** a blade's foot and its tip, how high rough grass stands, how dry it is and the share of it that is dead */ pub grass: (u32, u32, f64, f64, f64) }
impl Season {
    /// One of `SEASONS` at a time, ms UTC, and a place, degrees east and north: on the day it is there, if that is in it; whoever chose another season than the date's has the day that stands for it.
    pub fn on(which: usize, ms: f64, at: [f64; 2]) -> Season { let (s, d) = (SEASONS[which].1, day_there(ms, at)); if season_on(d) as usize == which { Season { day: d, ..s } } else { s } }
}
pub const SEASONS: [(&str, Season); 4] = [
    ("winter", Season { day: 20.0, ground: 0xc9c0b2, sky: 0xd6dde6, fog: 0.000035, sun: (0xfff4e2, 2.2), ambient: (0xdfe8f2, 0x8f8878, 1.05), grass: (0x5e6540, 0x949866, 0.2, 0.3, 0.58) }),
    ("spring", Season { day: 128.0, ground: 0xf2f7e6, sky: 0xcfdcec, fog: 0.000022, sun: (0xfff2dc, 2.1), ambient: (0xe6eef6, 0x7f7658, 0.82), grass: (0x587f38, 0x98b45e, 0.22, 0.12, 0.04) }),
    ("summer", Season { day: 220.0, ground: 0xfaf6ec, sky: 0xbfd2ea, fog: 0.000018, sun: (0xfff0d8, 2.0), ambient: (0xe9eef2, 0x7a6a50, 0.75), grass: (0x4c6b2e, 0x97a054, 0.46, 0.45, 0.0) }),
    ("autumn", Season { day: 298.0, ground: 0xf5e6cf, sky: 0xd2d9df, fog: 0.000028, sun: (0xffeacc, 1.95), ambient: (0xe4e8ec, 0x7d6c4e, 0.85), grass: (0x77803f, 0xc0b268, 0.34, 0.6, 0.2) }),
];
/// what the weather does to it: how shut the sky is, 0 to 1, the colour of what shuts it, and how much thicker the haze is
#[derive(Clone, Copy, Debug)]
pub struct Weather { pub grey: f64, pub tint: u32, pub fog: f64 }
impl Default for Weather { fn default() -> Self { Weather { grey: 0.0, tint: 0xffffff, fog: 1.0 } } }

/// the colour of a town's lamps together, some of them white by now and most not yet; as bright as 0.15
const TOWN: Rgb = [0.21, 0.144, 0.09];
/// A season's grass, and the tint of the ground, in a place where it is drier or greener than where they were drawn (`moveLook`):
/// toward standing straw over its own thatch, or toward spring.
fn moved(s: &Season, by: f64) -> (Rgb, Rgb, f64, f64, f64, Rgb) {
    let (cure, green, spring) = (by.clamp(0.0, 1.0), (-by).clamp(0.0, 1.0), SEASONS[1].1.grass);
    let (foot, tip, tall, dry, dead) = s.grass;
    let to = |c, straw, lush| mix(mix(hex(c), hex(straw), cure * 0.85), hex(lush), green * 0.8);
    (to(foot, 0xa8965f, spring.0), to(tip, 0xd8c68c, spring.1), tall * (1.0 + cure * 0.25 - green * 0.1), (dry + cure - green).clamp(0.0, 1.0), dead * (1.0 - green) * (1.0 - cure * 0.7),
        mix(mix(hex(s.ground), hex(0xfff0d2), cure * 0.5), hex(0xeef7e0), green * 0.5))
}
piedmont_tune::knobs! {
    /// how the light is made and the picture developed. A game may say otherwise (`engine/looks.rs`), and over that is what somebody turned.
    pub struct Film "light", "Lighting and color" in "day" {
        exposure: "Exposure", "x", [0.2, 4.0, 0.05], 1.35, "Brightness of the image, day and night.";
        contrast: "Contrast", "x", [0.5, 2.5, 0.05], 1.4, "Difference between light and dark. Weaker at night.";
        saturation: "Saturation", "x", [0.0, 2.5, 0.05], 1.2, "How strong colors are. 0 is gray.";
        sky_blue: "Sky blue", "", [0.0, 1.0, 0.05], 0.1, "Deepens the blue overhead without changing the ground.";
        white_balance: "White balance", "", [0.0, 1.0, 0.05], 0.7, "How much of the tint of daylight is removed. 0 keeps all of it.";
        local_light: "Shadow lift", "", [0.0, 1.0, 0.05], 0.2, "Brightens large dark areas during the day.";
        local_detail: "Local contrast", "", [0.0, 1.5, 0.05], 0.4, "How clearly objects stand out from their surroundings.";
        haze: "Haze", "x", [0.0, 10.0, 0.1], 1.0, "Thickness of the air, relative to season and weather. Sets how far you can see.";
        haze_high: "Haze height", "m", [50.0, 5000.0, 50.0], 900.0, "How high the haze layer reaches." in "high";
        sun_glow: "Sun glow", "", [0.0, 1.0, 0.05], 0.25, "How much the haze lights up around the sun." in "sun";
        low_sun: "Golden hour", "", [0.0, 1.0, 0.05], 1.0, "How strongly sunrise and sunset color the image." in "evening";
        night: "Night brightness", "", [0.0, 1.0, 0.01], 0.12, "Light left on a night without a moon." in "night";
        town: "City glow", "x", [0.0, 4.0, 0.1], 1.0, "Light from street lights that air and clouds send back. More also brightens the streets between them." in "night";
        moon: "Moonlight", "", [0.0, 1.0, 0.01], 0.06, "Light of a full moon, relative to the sun." in "moon";
        sky_light: "Sky light", "x", [0.0, 4.0, 0.1], 1.7, "Light that reaches the shade, day and night.";
    }
}
impl Film {
    fn of(n: &Numbers) -> Film {
        use Knob::*;
        Film { exposure: n[Exposure], contrast: n[Contrast], saturation: n[Saturation], sky_blue: n[SkyBlue], white_balance: n[WhiteBalance], local_light: n[LocalLight], local_detail: n[LocalDetail], haze_high: n[FogHeight], sun_glow: n[SunGlow], low_sun: n[LowSun], night: n[NightAmbient], moon: n[MoonLight], sky_light: n[SkyLight], ..Film::default() }
    }
}
/// the same, as somebody turns it: what a row comes with is what the game says just now
struct Turned<'a> { film: &'a mut Film, game: Film }
impl Tuned for Turned<'_> {
    fn id(&self) -> &'static str { self.film.id() }
    fn title(&self) -> &'static str { self.film.title() }
    fn rows(&self) -> &'static [Row] { Film::ROWS }
    fn get(&self, key: &str) -> Option<f64> { self.film.get(key) }
    fn set(&mut self, key: &str, v: f64) { self.film.set(key, v) }
    fn base(&self, r: &Row) -> f64 { self.game.get(r.key).unwrap_or(r.base) }
}
/// how much of what falls on level ground goes back up
const BOUNCE: Rgb = [0.13, 0.125, 0.085];

/// 0 to 1: how much of an evening, or an early morning, it is
fn low_sun(up: f64) -> f64 { (1.0 - step(up, 8.0, 26.0)) * step(up, -3.0, 2.0) }

struct Daylight { table: Vec<f32>, sun: Rgb, /** what there is of it above the clouds, and what the whole sky gives a cloud */ top: Rgb, dome: Rgb, sky: Rgb, ground: Rgb, zenith: Rgb, toward: Rgb, away: Rgb }
fn daylight(m: &Model, seen: &Model, up: f64, grey: f64, tint: Rgb) -> Daylight {
    let high = up.to_radians().sin().max(0.0);
    let total = add(by(m.sun, high), m.sky);
    // a wall that faces a low sun gets ten times what the ground does, and a camera sees both
    let wall = 0.15 * step(up, 0.0, 6.0) * (1.0 - step(up, 14.0, 34.0)) * (1.0 - grey);
    let lum = (luminance(total) + wall * luminance(m.sun)).max(1e-5);
    let level = (lum / 0.5).powf(0.34).min(1.08) * (1.0 - 0.3 * grey);
    // most of the way to neutral at midday, not at all at sunset
    let (k, plain, white) = (level * PI / lum, luminance(total).max(1e-5), 0.6 * step(up, 3.0, 28.0));
    let gain = total.map(|t| k * (plain / t.max(1e-5)).powf(white));
    let tl = luminance(tint).max(0.05);
    let cloudy = tint.map(|c| (0.35 * (c / tl) + 0.65) * level * 0.8);
    // a shut sky is brightest overhead, where the cloud is looked through the short way
    let dim = |up: f64| 1.0 - 0.2 * (-up / 9.0).exp();
    // (the clouds are drawn over it: in their gaps the sky is still blue, and only a shut one is grey. Its rim shuts first)
    let shown = |v: Rgb, over: f64, grey: f64| [0, 1, 2].map(|c| { let l = v[c] * gain[c]; l + (cloudy[c] * over - l) * grey });
    let (above, rim) = (shut_off(grey, 90.0), shut_off(grey, 0.0));
    let table = seen.table.chunks_exact(3).enumerate().flat_map(|(i, p)| {
        let row = (i / air::SKY[0]) as f64 / (air::SKY[1] - 1) as f64;
        shown([0, 1, 2].map(|c| f64::from(p[c])), dim(row * row * 90.0), shut_off(grey, row * row * 90.0)).map(|v| v as f32)
    }).collect();
    let sun = [0, 1, 2].map(|c| m.sun[c] * gain[c] * (1.0 - 0.94 * grey));
    let top = [0, 1, 2].map(|c| m.sun[c] * gain[c]);
    let (low, sky) = (low_sun(up), shown(m.sky, PI, grey));
    // with the sun low the rim of the sky is red and very bright, and there is little of it: a cloud sees the whole, which is blue then
    let (dome, whole) = (mix(shown(m.zenith, 1.0, above), shown(m.away, 1.0, above), 0.45), shown(m.sky, PI, above));
    let dome = mix(dome, by(whole, luminance(dome) / luminance(whole).max(1e-5)), low);
    // the shade is not blue alone: walls and ground throw back what is warm, and less of it when the sun is low
    let sky = by(mix(sky, [luminance(sky); 3], (0.68 - 0.3 * low) * (1.0 - grey)), 1.35 - 0.2 * low * (1.0 - grey));
    let ground = [0, 1, 2].map(|c| BOUNCE[c] * (sun[c] * high + sky[c]) / PI);
    // the light is the ground's, whoever looks at it; what the dome shows is the sky from here
    Daylight { table, sun, top, dome, sky, ground, zenith: shown(seen.zenith, 1.0, above), toward: shown(seen.toward, dim(0.0), rim), away: shown(seen.away, dim(0.0), rim) }
}

/// What falls on a cloud: toward the lamp, what a white wall facing it sends back above them, and what the sky and the ground do.
#[derive(Clone, Copy, Debug, Default)]
pub struct Lit { pub lamp: [f32; 4], pub sun: [f32; 4], pub sky: [f32; 4], pub ground: [f32; 4] }
/// The light, kept from picture to picture: the air is worked out again when the sun has moved enough to see.
pub struct Sun { pub season: Season, /** what a game may change (`engine/looks.rs`) */ pub look: Numbers, pub weather: Weather, pub film: Film, /** how a jet's flame looks */ pub burner: crate::flame::Burner, /** somebody has had `film` since the last picture */ turned: bool, /** how the grass here differs from what the season says, -1 greener to 1 dead (`engine/src/green.rs`) */ pub moved: f64, /** how many times the sky's own light the towns round about add to it, as high as the eye is */ pub town: f64, /** what a stroke of lightning adds at this moment */ pub flash: f64, /** what the last sky gave the clouds, and their storms */ pub lit: Lit, pub over: crate::clouds::Sky, model: Option<(f64, f64, Model)>, /** the sky from each height reached under that sun */ aloft: Vec<Option<Model>>, /** km: how high the eye was when the sky was last made for it */ high: f64, shut: f64, table: (f64, Arc<Vec<f32>>), stamp: u64, iris: f64 }
impl Default for Sun { fn default() -> Self { Sun { season: SEASONS[2].1, look: Numbers::default(), weather: Weather::default(), film: Film::default(), burner: Default::default(), turned: false, moved: 0.0, town: 0.0, flash: 0.0, lit: Lit::default(), over: Default::default(), model: None, aloft: vec![None; air::LEVELS.len()], high: f64::NAN, shut: f64::NAN, table: (f64::NAN, Arc::new(vec![])), stamp: 0, iris: 1.0 } } }
impl Sun {
    pub fn of(season: Season) -> Self { Sun { season, ..Default::default() } }
    /// its numbers, for whoever turns them before a picture; they are the game's again after it
    pub fn tuned(&mut self, game: &Numbers, f: &mut dyn FnMut(&mut dyn Tuned)) { let game = Film::of(game); (self.film, self.turned) = (game, true); f(&mut Turned { film: &mut self.film, game }); f(&mut self.burner) }
    /// what the game says of them, before a picture
    pub(crate) fn told(&mut self, game: Numbers) { self.look = game; if !std::mem::take(&mut self.turned) { self.film = Film::of(&game) } }
    /// `ms`: the time, UTC; `at`: degrees east and north; `look`: which way the picture is taken; `floor`: how high the ground is; `eye`: metres the eye is over the ground at the map's origin; `dt`: seconds since the last, or none for a picture on its own
    pub fn sky(&mut self, ms: f64, at: [f64; 2], look: Rgb, floor: f64, eye: f64, dt: Option<f64>) -> Sky {
        let (up, round) = sun::sun(ms, at[1], at[0]);
        let (dir, (moon, phase)) = (sun::way(up, round), sun::moon(ms, at[1], at[0]));
        let (w, s, k) = (self.weather, self.season, self.film);
        let mie = 3.6 + 1.6 * w.grey;
        if self.model.as_ref().is_none_or(|(u, m, _)| (u - up).abs() > if up < 12.0 { 0.08 } else { 0.25 } || (m - mie).abs() > 0.04) { self.model = Some((up, mie, air::sky(up, mie))); self.aloft = vec![None; air::LEVELS.len()]; self.stamp += 1 }
        let km = (eye / 1000.0).max(0.0);
        if self.high.is_nan() || air::sky_moved(self.high, km) { self.high = km; self.stamp += 1 }
        // (as is its greyness)
        if !((self.shut - w.grey).abs() < 0.012) { self.shut = w.grey; self.stamp += 1 }
        let ground = &self.model.as_ref().unwrap().2;
        let seen = air::aloft(self.high, ground, up, mie, &mut self.aloft);
        let l = daylight(ground, &seen, up, w.grey, hex(w.tint));
        // (the table's own small changes with the sun's height are not worth sending every time)
        if self.table.0 != self.stamp as f64 { self.table = (self.stamp as f64, Arc::new(l.table)) }
        // the light changes fastest right at the horizon
        let day = step(up, -6.0, 4.0);
        let (night, low, open) = (1.0 - day, low_sun(up), 1.0 - w.grey);
        // 0x05080f with its colour raised by 1.44
        let night_sky = [0.0000835, 0.0013948, 0.004777];
        let golden = (1.0 - (up - 4.0).abs() / 10.0).max(0.0) * day;
        // The light of the towns, as it was measured over the map: the air throws it back, warm and low in the sky, and a cloud
        // over it three times as much. Between two lamps it is what one sees by
        let town = by(TOWN, self.town * self.film.town * (1.0 + 2.0 * w.grey) * night);
        let season = hex(s.sky);
        let horizon = mix(mix(mix(season, hex(w.tint), w.grey), hex(0xe8a765), (golden * 0.45).min(0.9)), add(night_sky, by(town, 0.0075)), night * 0.985);
        let zenith = mix(mix(mix(season, hex(0x4f86d2), 0.55), hex(w.tint), w.grey), add(night_sky, by(town, 0.0022)), night * 0.99);
        // the lamp is the sun, and the moon once that is well down
        let mut lamp = if up < -4.0 && moon[1] > 0.05 { moon } else { dir };
        lamp[1] = lamp[1].max(0.02);
        let long = (lamp[0] * lamp[0] + lamp[1] * lamp[1] + lamp[2] * lamp[2]).sqrt();
        let lamp = lamp.map(|v| v / long);
        let moonlight = k.moon * phase * step(moon[1], -0.05, 0.25);
        let lamp_colour = mix(mix(hex(s.sun.0), hex(0xff8a3d), (golden * 0.85).min(0.95)), hex(0x9fb4de), night);
        // (the lamp is the sun above the clouds: they throw their own shadow)
        let sun = add(by(l.top, day), by(lamp_colour, s.sun.1 * night * moonlight));
        // no night outdoors is black: there is the air's own glow
        let own = s.ambient.2 * k.night * 5.2 / PI;
        let around = s.ambient.2 * (1.0 + 0.5 * w.grey) * night * (k.night * 5.2 + 1.2 * moonlight) / PI + self.flash / PI;
        let over = by(add(add(by(l.sky, day * 1.15 / PI), by(mix(hex(s.ambient.0), hex(0x3d4f76), night), around)), by(town, own * 0.09)), k.sky_light * self.look[Knob::Ambient]);
        let under = by(add(add(by(l.ground, day), by(mix(hex(s.ambient.1), hex(0x141b2b), night), around)), by(town, own * 0.02)), k.sky_light * self.look[Knob::Ambient]);
        // open ground under this sun and sky is the camera's grey; an evening keeps its gold and a night its lamps
        let (seen, white) = (add(by(l.sun, dir[1].max(0.0)), l.sky), k.white_balance * day * (1.0 - 0.75 * low));
        let lum = luminance(seen);
        let balance = seen.map(|c| (lum / c.max(lum * 0.2)).powf(white));
        let balance = by(balance, 1.0 / luminance(balance));
        // it closes a little when it looks into a low sun
        let facing = step(look[0] * lamp[0] + look[1] * lamp[1] + look[2] * lamp[2], 0.35, 0.97);
        let want = 1.0 - 0.42 * facing * (1.0 - step(lamp[1], 0.25, 0.62)) * day * (1.0 - 0.7 * (0.3 + 0.7 * w.grey));
        self.iris += (want - self.iris) * dt.map_or(1.0, |dt| 1.0 - (-dt.min(0.25) / 0.45).exp());
        let disc = mix(mix(hex(s.sun.0), hex(0xff6b2a), (golden * 0.8).min(0.95)), by(l.sun, 1.0 / PI), day);
        // the grass of world/grass.ts and flora/turf.ts: its colours a little greyer than they are written
        let (foot, tip, tall, dry, dead, tint) = moved(&s, self.moved);
        let grade = |c: Rgb| { let y = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; c.map(|v| (y + (v - y) * 0.9).max(0.0)) };
        let mean = by(mix(mix(foot, tip, 0.3 * dry), hex(0xa39677), dead * 0.8), 0.72);
        self.lit = Lit { lamp: v4(lamp, 0.0), sun: v4(by(sun, 1.0 / PI), 0.0), sky: v4(add(by(l.dome, day), by(night_sky, night)), 0.0), ground: v4(add(by(l.ground, day), by(town, 0.012)), 0.0) };
        let light = Light {
            lamp: v4(lamp, night), sun: v4(by(sun, 1.0 / PI), 0.0), sky: v4(over, 0.0), side: v4(by(add(over, under), 0.5), 0.0), ground: v4(under, 0.0),
            zenith: v4(mix(zenith, l.zenith, day), k.sun_glow * open), horizon: v4(mix(horizon, l.away, day), low * open), toward: v4(mix(horizon, l.toward, day), 0.0),
            glow: v4(by(l.sun, day / PI), 0.0), sun_dir: v4(dir, day), disc: v4(disc, 1.0), moon: v4(moon, phase),
            haze: [(s.fog * w.fog * 2.2 * k.haze) as f32, k.haze_high as f32, floor as f32, air::dip_at(self.high) as f32],
            film: v4(balance, k.exposure * self.iris), grade: [(k.low_sun * low * open) as f32, (1.0 + (k.contrast - 1.0) * (1.0 - 0.7 * night)) as f32, k.saturation as f32, k.sky_blue as f32],
            tone: [(k.local_light * day) as f32, k.local_detail as f32, air::air_above_km(self.high) as f32, air::stars_by_day(self.high) as f32], tint: v4(tint, crate::trees::lying(s.day)),
            blade: v4(grade(foot), dry), tip: v4(grade(tip), dead), sward: v4(mean, 1.35 + 0.24 / lamp[1].max(0.16)), rule: [0.0756, (tall * 1.05 * 1.3 * 1.5) as f32, 1.0, 0.7], crops: crate::trees::small::closed(s.day), ..Default::default()
        };
        Sky { light, table: self.table.1.clone(), stamp: self.stamp, night: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn near(a: f64, b: f64, by: f64, what: &str) { assert!((a - b).abs() <= by * b.abs().max(1.0), "{what}: {a} and not {b}") }
    /// `node tools/light-fixtures.mjs` writes what the web game's own files answer
    #[test]
    fn the_same_sky_as_the_page() {
        for l in include_str!("../../tests/fixtures/light.txt").lines() {
            let f: Vec<&str> = l.split(' ').collect();
            let n: Vec<f64> = f[1..].iter().map(|v| v.parse().unwrap()).collect();
            if f[0] == "sun" {
                let ((up, round), (m, lit)) = (sun::sun(n[0], n[1], n[2]), sun::moon(n[0], n[1], n[2]));
                for (a, b, what) in [(up, n[3], "height"), (round, n[4], "round"), (m[0], n[5], "moon x"), (m[1], n[6], "moon y"), (m[2], n[7], "moon z"), (lit, n[8], "phase")] { near(a, b, 1e-6, what) }
            } else {
                let m = air::sky(n[0], n[1]);
                let sum: f64 = m.table.iter().map(|v| f64::from(*v)).sum();
                for (i, v) in m.sun.iter().chain(&m.sky).chain(&m.zenith).chain(&m.toward).chain(&m.away).chain([&sum]).enumerate() { near(*v, n[2 + i], 1e-6, &format!("sky {} number {i}", n[0])) }
            }
        }
    }
    #[test]
    fn a_dry_place_is_straw_and_a_green_one_is_spring() {
        let s = SEASONS[2].1;
        let (as_drawn, straw, lush) = (moved(&s, 0.0), moved(&s, 1.0), moved(&s, -1.0));
        assert_eq!((as_drawn.0, as_drawn.2, as_drawn.3, as_drawn.5), (hex(s.grass.0), s.grass.2, s.grass.3, hex(s.ground)));
        assert!(straw.0[0] > straw.0[1] && lush.0[1] > 1.8 * lush.0[0] && straw.3 == 1.0 && lush.3 == 0.0, "{straw:?} {lush:?}");
    }
    #[test]
    fn a_town_lights_its_night_and_a_cloud_more() {
        let night = 1_782_061_200_000.0 + 43_200_000.0;
        let lum = |town, grey, hours: f64| { let mut s = Sun { town, weather: Weather { grey, ..Default::default() }, ..Default::default() }; let l = s.sky(night + hours * 3_600_000.0, [-76.7, 39.0], [1.0, 0.0, 0.0], 0.0, 0.0, None).light; [l.sky, l.horizon].map(|c| luminance([0, 1, 2].map(|i| f64::from(c[i])))) };
        let (wood, town, shut) = (lum(0.0, 0.0, 0.0), lum(9.0, 0.0, 0.0), lum(9.0, 1.0, 0.0));
        assert!((0..2).all(|i| town[i] > 1.3 * wood[i] && shut[i] > 1.5 * town[i]) && town[0] < 4.0 * wood[0], "{wood:?} {town:?} {shut:?}");
        assert_eq!(lum(0.0, 0.0, 12.0), lum(9.0, 0.0, 12.0));
    }
    #[test]
    fn every_knob_changes_the_light() {
        assert_eq!(piedmont_tune::faults(&mut Film::default()), Vec::<String>::new());
        // a game's numbers and these begin alike
        assert_eq!(Film::of(&Numbers::default()), Film::default());
        let of = |f: &Film| { let mut s = Sun { film: *f, town: 3.0, ..Sun::default() }; [1_782_061_200_000.0, 1_782_061_200_000.0 + 45_000_000.0, /* a low sun */ 1_782_061_200_000.0 + 25_000_000.0, /* the moon is full */ 1_782_061_200_000.0 + 8.5 * 86_400_000.0].map(|ms| format!("{:?}", s.sky(ms, [-76.7, 39.0], [1.0, 0.0, 0.0], 0.0, 0.0, None).light)).concat() };
        assert_eq!(piedmont_tune::idle(&Film::default(), of), Vec::<&str>::new());
    }
    #[test]
    fn a_noon_is_bright_and_a_night_is_not() {
        // 21 June 2026 over Maryland, local noon and midnight
        let noon = 1_782_061_200_000.0;
        let (mut s, look) = (Sun::default(), [1.0, 0.0, 0.0]);
        let (d, n) = (s.sky(noon, [-76.7, 39.0], look, 0.0, 0.0, None).light, s.sky(noon + 43_200_000.0, [-76.7, 39.0], look, 0.0, 0.0, None).light);
        assert!(d.sun_dir[1] > 0.9 && d.sun[1] > 0.5 && d.lamp[3] == 0.0, "{d:?}");
        assert!(n.sun_dir[1] < 0.0 && n.sun[1] < 0.05 && n.lamp[3] == 1.0 && n.sky[2] > 0.0, "{n:?}");
    }
}
