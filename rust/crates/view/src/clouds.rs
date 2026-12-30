//! The weather's clouds as the renderer takes them: `setAir` and `setCells` of the web game's `visuals/clouds.ts`.
use piedmont_core::Long;
use piedmont_core::noise::{self, Shape, Way};
use piedmont_engine::{files::{breath, doing}, weather::{humidity, strike, wind_at, Air, Cell, Layer, Weather}};
use piedmont_render::{Clouds, Noise, Storm, STORM};
use std::sync::Arc;

/// what clouds are cut from, a little at a time
pub async fn noise() -> Noise {
    const N: usize = noise::SHAPE_N;
    let shape = Shape::new(N);
    let (mut lumps, mut rags) = (vec![0.0; N * N * N], vec![0.0; N * N * N]);
    for z in 0..N { shape.slab(Way::Simd32, z, z + 1, &mut lumps[z * N * N..(z + 1) * N * N], &mut rags[z * N * N..(z + 1) * N * N]); breath().await }
    doing("clouds, packed");
    let shape = Shape::finish_slowly(&lumps, &rags, &breath).await;
    drop((lumps, rags));
    breath().await;
    doing("clouds, fine");
    let detail = noise::detail_slowly(noise::DETAIL_N, breath).await;
    breath().await;
    doing("clouds, where");
    let (field, levels) = noise::cloud_field_slowly(noise::FIELD_N, noise::FIELD_M, breath).await;
    Noise { shape, detail, field, levels }
}

/// the storms' map, kept until it is another
#[derive(Default)]
pub struct Sky { /** how far what falls has come, and which way it blows */ gone: [f64; 3], way: Option<[f64; 2]>, storm: Option<Storm>, cells: Vec<Cell>, at: [f64; 2] }
impl Sky {
    /// `eye`: metres east and south; `floor`: what heights are measured from; `lit`: the lamp and what falls on a cloud (`light::Lit`)
    /// `much`: how bright lightning is, 1 as it is
    pub fn clouds(&mut self, w: &Weather, eye: [f64; 2], floor: f64, lit: &crate::light::Lit, much: f64) -> Clouds {
        let air = &w.air;
        let four = [&air.heaps, &air.low, &air.mid, &air.high];
        let put = |l: &Layer| if l.cover > 0.01 { [l.base as f32, l.top.max(l.base + 50.0) as f32, l.cover.min(1.0) as f32, l.extinction as f32] } else { [0.0, 0.0, 0.0, l.extinction as f32] };
        // a whole deck up there hides the sun from the ones below: they are grey against it, not lit
        let h = &air.high;
        let under = 1.0 - h.cover * (1.0 - (-0.25 * h.extinction * (h.top - h.base) * (1.0 - 0.7 * h.broken)).exp());
        // a heap leans the way the wind quickens: its top was at the floor some minutes ago, and climbed at 3 m/s
        let (over, foot) = (wind_at(air, air.heaps.base + 1200.0), wind_at(air, air.heaps.base));
        let lean = [0, 1].map(|i| (over[i] - foot[i]) / 3.0);
        let k = (0.55 / lean[0].long(lean[1]).max(1e-9)).min(1.0);
        self.storms(air, &w.cells, eye);
        let (flash, bolt) = lightning(w, eye, floor, much);
        Clouds {
            layers: four.map(put), broken: [air.low.broken, air.mid.broken, air.high.broken].map(|v| v as f32), speed: [wind_at(air, 1200.0), wind_at(air, air.mid.base), wind_at(air, air.high.base)].map(|v| v.map(|v| v * w.clouds.speed)), lean: lean.map(|v| (v * k) as f32), under: under as f32,
            lowest: four.iter().filter(|l| l.cover > 0.01).map(|l| l.base).chain(w.cells.iter().map(|c| c.base)).fold(f64::INFINITY, f64::min), floor,
            lamp: lit.lamp, sun: lit.sun, sky: lit.sky, bounce: lit.ground, flash, bolt, storm: self.storm.clone(),
        }
    }
    /// what is in the air and on the ground; `up`: how high the eye is; `dt`: seconds since the last
    pub fn falling(&mut self, w: &Weather, eye: [f64; 2], up: f64, dt: f64) -> piedmont_render::Weather {
        let f = &w.look.falls;
        // the wind's own direction, turned to over some seconds
        let wind = wind_at(&w.air, 10.0);
        let fast = wind[0].long(wind[1]);
        let to = if fast > 0.05 { wind.map(|v| v / fast) } else { [0.85, 0.53] };
        let turn = 1.0 - (-dt / 2.5).exp();
        let was = self.way.unwrap_or(to);
        let way = [0, 1].map(|i| was[i] + (to[i] - was[i]) * turn);
        self.way = Some(way);
        let v = [way[0] * f.drift, -f.fall, way[1] * f.drift];
        let size = [f.side, f.side * 0.6, f.side];
        for i in 0..3 { self.gone[i] = (self.gone[i] + v[i] * dt) % size[i] }
        let count = f.density * piedmont_engine::weather::falling_at(&w.air, &w.cells, eye[0], eye[1], up.max(0.0)) * size[0] * size[1] * size[2];
        let light = |c| crate::light::hex(c).map(|v| v as f32);
        let l = light(w.lies);
        piedmont_render::Weather { near: 0.0, kept: 0.0, side: f.side as f32, count: count.min(60_000.0) as u32, way: v.map(|v| v as f32), gone: self.gone.map(|v| v as f32), long: f.long as f32, wide: f.wide as f32, wander: f.flutter as f32, cover: f.opacity as f32, tint: light(f.tint), lies: [l[0], l[1], l[2], w.lain as f32], wet: [w.wet as f32, w.pool as f32], rain: if matches!(w.air.kind, piedmont_engine::weather::Kind::Rain | piedmont_engine::weather::Kind::Ice) { (w.air.rain / 8.0).clamp(0.0, 1.0) as f32 } else { 0.0 } }
    }
    /// towers, and anvils blown out along the wind up there
    fn storms(&mut self, air: &Air, cells: &[Cell], eye: [f64; 2]) {
        let some: Vec<Cell> = cells.iter().filter(|c| c.tower > 0.004 || c.anvil > 0.004).copied().collect();
        if some.is_empty() { self.storm = None; self.cells = some; return }
        let (n, px) = (STORM.0 as i32, STORM.1 / f64::from(STORM.0));
        let at = eye.map(|v| (v / px).round() * px);
        // (it reaches far beyond what is seen: some way on, the old one is as good)
        if self.storm.is_some() && some == self.cells && (at[0] - self.at[0]).abs().max((at[1] - self.at[1]).abs()) < 2000.0 { return }
        let wind = wind_at(air, 11_000.0);
        let speed = wind[0].long(wind[1]);
        let speed = if speed > 0.0 { speed } else { 1.0 };
        let (wx, wz) = (wind[0] / speed, wind[1] / speed);
        let (mut map, mut base, mut top, mut wet) = (vec![0u8; (n * n * 4) as usize], f64::MAX, 0f64, false);
        // one dome: 1 in the middle, 0 at the rim. Its height is written PUSH past that, or the rim would sink
        const PUSH: f64 = 5000.0;
        let mid = f64::from(n) / 2.0;
        let mut dome = |cx: f64, cz: f64, along: f64, across: f64, much: f64, high: u8, to: usize| {
            let r = ((along.max(across) + PUSH) / px).ceil() as i32;
            let (ox, oz) = (((cx - at[0]) / px + mid - 0.5).round() as i32, ((cz - at[1]) / px + mid - 0.5).round() as i32);
            for j in (oz - r).max(0)..=(oz + r).min(n - 1) { for i in (ox - r).max(0)..=(ox + r).min(n - 1) {
                let (dx, dz) = ((f64::from(i) + 0.5 - mid) * px + at[0] - cx, (f64::from(j) + 0.5 - mid) * px + at[1] - cz);
                let (u, w) = (dx * wx + dz * wz, dz * wx - dx * wz);
                if (u / (along + PUSH)).powi(2) + (w / (across + PUSH)).powi(2) > 1.0 { continue }
                let v = (255.0 * much * (1.0 - (u / along).powi(2) - (w / across).powi(2)).max(0.0)).round() as u8;
                let o = &mut map[((j * n + i) * 4) as usize..][..4];
                if o[1] == 0 || v > o[0].max(o[2]) { o[1] = high }
                if v > o[to] { o[to] = v }
            } }
        };
        for c in &some {
            (base, top) = (base.min(c.base), top.max(c.top));
            let high = (255.0 * c.top / 18_000.0).round().min(255.0) as u8;
            if c.anvil > 0.004 { let off = c.radius * 1.9 * c.anvil; dome(c.x + wx * off, c.z + wz * off, c.radius * (1.2 + 2.8 * c.anvil), c.radius * (1.1 + 1.5 * c.anvil), c.anvil, high, 2) }
            if c.tower > 0.004 { dome(c.x, c.z, c.radius * 1.15, c.radius, c.tower, high, 0) }
        }
        // What falls slants, for the cloud goes with the wind up there and it sinks through slower air; and dry air drinks some
        // of it: the more, the deeper it falls and the drier it is. A cell's rain is what comes down (`rain_under`), so that
        // much more leaves the cloud, and round the rain hangs what never lands.
        let snow = air.temperature <= 1.5;
        let (sinks, most) = (if snow { 1.6 } else { 8.0 }, some.iter().map(|c| c.rain).fold(0.0, f64::max));
        let (over, foot) = (wind_at(air, base), wind_at(air, 10.0));
        let slant = [0, 1].map(|i| (over[i] - foot[i]) / sinks);
        let k = (1.5 / slant[0].long(slant[1]).max(1e-9)).min(1.0);
        let lost = 1.2 * (1.0 - humidity(air.temperature, air.dew)) * base / 1000.0 * most.sqrt();
        for c in some.iter().filter(|c| c.rain > 0.02) {
            let r = c.radius * 1.7 / px;
            let (ox, oz) = ((c.x - at[0]) / px + mid - 0.5, (c.z - at[1]) / px + mid - 0.5);
            for j in ((oz - r).ceil() as i32).max(0)..=((oz + r) as i32).min(n - 1) { for i in ((ox - r).ceil() as i32).max(0)..=((ox + r) as i32).min(n - 1) {
                let far = (f64::from(i) - ox).long(f64::from(j) - oz) * px / c.radius;
                let falls = c.rain * (-(far / 0.8).powi(2)).exp() + lost * (c.rain / 2.0).min(1.0) * (1.0 - ((far - 0.9) / 0.5).clamp(0.0, 1.0));
                // (how much light it takes grows slower than how much falls)
                let v = (255.0 * (falls / 120.0).powf(0.63).min(1.0) * (1.0 - ((far - 1.4) / 0.3).clamp(0.0, 1.0))).round() as u8;
                let o = &mut map[((j * n + i) * 4 + 3) as usize];
                if v > *o { (*o, wet) = (v, true) }
            } }
        }
        let stamp = self.storm.as_ref().map_or(0, |s| s.stamp) + 1;
        (self.at, self.cells) = (at, some);
        self.storm = Some(Storm { map: Arc::new(map), at, base: base as f32, top: top as f32, wet, fall: [(slant[0] * k) as f32, (slant[1] * k) as f32, lost as f32, if snow { 4.0 } else { 1.0 }], stamp });
    }
}
/// How much light the last stroke brings to the ground about `eye`, as a share of what an open night's lamps count in: with the square of how far it is
pub fn lit_by(w: &Weather, eye: [f64; 2], much: f64) -> f64 { let on = w.lightning.glow() * much; w.lightning.last.filter(|_| on > 0.002).map_or(0.0, |s| on * 2.2 / (1.0 + ((s.x - eye[0]).long(s.z - eye[1]) / 2600.0).powi(2))) }
/// where in the clouds it is and how bright, and the bolt, if that one comes down
fn lightning(w: &Weather, eye: [f64; 2], floor: f64, much: f64) -> ([f32; 4], Vec<[[f32; 4]; 2]>) {
    let on = w.lightning.glow() * much;
    let Some(s) = w.lightning.last.filter(|_| on > 0.002) else { return ([0.0; 4], vec![]) };
    let d = (s.x - eye[0]).long(s.z - eye[1]);
    // (it shines through rain that hides a hill, but not for ever)
    let bright = on * 26.0 * (-1.2 * d / w.air.visibility.max(2000.0)).exp();
    let put = |p: [f64; 3], k: f64| [(s.x + p[0]) as f32, (floor + p[1]) as f32, (s.z + p[2]) as f32, k as f32];
    let bolt = if s.ground && on > 0.01 && d < 45_000.0 { strike::bolt(s.base, s.seed).into_iter().map(|(a, b, k)| [put(a, k), put(b, bright)]).collect() } else { vec![] };
    ([s.x as f32, s.height as f32, s.z as f32, on as f32], bolt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::{files::Work, weather::Choice};
    #[test]
    fn what_clouds_are_cut_from() {
        let n = Work::new(None, |_| noise()).make(Ok(vec![])).finish();
        assert_eq!((n.shape.len(), n.detail.len(), n.field.len(), n.levels.len()), (128 * 128 * 128 * 2, 32 * 32 * 32 * 4, 512 * 512 * 4, 65));
        assert_eq!((n.field, n.levels), noise::cloud_field(512, 48_000.0));
    }
    #[test]
    fn clouds_can_be_held() {
        let mut w = Weather::new(Choice::Clear, [-76.7, 39.0]);
        w.tick(0.0, 0.0, [0.0; 2], 0.0);
        let mut of = |v: f64| { w.clouds.speed = v; Sky::default().clouds(&w, [0.0; 2], 40.0, &crate::light::Lit::default(), 1.0).speed };
        assert!(of(0.0) == [[0.0; 2]; 3] && of(1.0)[0][0] != 0.0 && of(2.0)[0][0] == 2.0 * of(1.0)[0][0]);
    }
    #[test]
    fn a_storm_has_a_map_and_a_fine_day_has_none() {
        let (mut s, lit) = (Sky::default(), crate::light::Lit::default());
        let mut w = Weather::new(Choice::Clear, [-76.7, 39.0]);
        w.tick(0.0, 0.0, [0.0; 2], 0.0);
        let c = s.clouds(&w, [0.0; 2], 40.0, &lit, 1.0);
        assert!(c.storm.is_none() && c.layers[0][2] > 0.3 && c.layers[1][2] == 0.0 && c.lowest == 1125.0 && c.under > 0.9);
        let mut w = Weather::new(Choice::Storm, [-76.7, 39.0]);
        w.tick(0.0, 0.0, [0.0; 2], 0.0);
        let m = s.clouds(&w, [0.0; 2], 40.0, &lit, 1.0).storm.unwrap();
        // over the eye stands the first tower, and it rains there
        let o = &m.map[(128 * 256 + 128) * 4..][..4];
        assert!(o[0] > 200 && o[1] == 179 && o[3] > 100 && m.wet && m.top == 12_600.0, "{o:?}");
        // the rain leans with the wind up there, the air takes little of it on a damp day, and where the game has none on the ground none lands
        assert!(m.fall[0].hypot(m.fall[1]) > 0.1 && m.fall[0].hypot(m.fall[1]) < 0.6 && m.fall[2] > 0.5 && m.fall[2] < 5.0 && m.fall[3] == 1.0, "{:?}", m.fall);
        let lands = |x: usize| { let a = f32::from(m.map[(128 * 256 + x) * 4 + 3]) / 255.0; a.powf(1.0 / 0.63) * 120.0 - m.fall[2] };
        for x in [128, 134, 140] {
            let px = STORM.1 / f64::from(STORM.0);
            let game = piedmont_engine::weather::rain_under(&w.cells, (x as f64 + 0.5 - 128.0) * px, 0.5 * px);
            assert!((f64::from(lands(x)).max(0.0) - game).abs() < 2.0, "dot {x}: {} and not {game}", lands(x));
        }
        assert_eq!(s.clouds(&w, [900.0, 0.0], 40.0, &lit, 1.0).storm.unwrap().stamp, m.stamp);
    }
}
