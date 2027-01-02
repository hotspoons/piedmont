//! The night's sky as the renderer takes it: nine thousand real stars (`visuals/stars.ts`), the Milky Way out of a photograph of
//! the real one (`visuals/milkyway.ts`), and what a town leaves of both (`engine/src/night.rs`).
use image::GrayImage;
use piedmont_engine::{files::breath, looks::Knob, night::{air_above, dip}, sun, World};
use piedmont_render::{Band, Night, Star};

/// The Yale Bright Star Catalogue as the web game packs it, twelve bytes a star: right ascension and declination in radians,
/// hundredths of a magnitude, fiftieths of its colour (B-V) and one that says nothing. The brightest come first here.
pub fn stars() -> Vec<Star> {
    let mut all: Vec<Star> = include_bytes!("../../../../apps/game/public/assets/sky/stars.bin").chunks_exact(12).enumerate().map(|(i, b)| {
        let f = |k: usize| f64::from(f32::from_le_bytes([b[k], b[k + 1], b[k + 2], b[k + 3]]));
        let (ra, dec, mag, bv) = (f(0), f(4), f64::from(i16::from_le_bytes([b[8], b[9]])) / 100.0, f64::from(b[10] as i8) / 50.0);
        // what colour a star is: blue for the hot ones (Rigel), white (Vega), red for the cool (Betelgeuse)
        let (t, [blue, white, red]) = (((bv + 0.4) / 2.0).clamp(0.0, 1.0), [[0.72, 0.8, 1.0], [1.0, 0.98, 0.95], [1.0, 0.8, 0.62]]);
        let (a, b, k) = if t < 0.35 { (blue, white, t / 0.35) } else { (white, red, (t - 0.35) / 0.65) };
        let byte = |v: f64| (v * 255.0).round() as u8;
        let tint = [0, 1, 2].map(|c: usize| byte(a[c] + (b[c] - a[c]) * k));
        Star { at: [dec.cos() * ra.cos(), dec.cos() * ra.sin(), dec.sin()].map(|v| v as f32), mag: mag as f32, own: [tint[0], tint[1], tint[2], byte((mag * 13.73 + bv * 7.31 + i as f64 * 0.0137).rem_euclid(1.0))] }
    }).collect();
    all.sort_by(|a, b| a.mag.total_cmp(&b.mag));
    all
}
/// The Milky Way, out of the strips `tools/milkyway.mjs` cut it into: one of them is unpacked in a few milliseconds, the whole
/// in more than a page has. It is only asked for where it can be seen.
pub async fn band() -> Band {
    let mut rest = &include_bytes!("milkyway.bin")[..];
    let mut next = || { let (n, more) = rest.split_at(4); let (a, b) = more.split_at(u32::from_le_bytes([n[0], n[1], n[2], n[3]]) as usize); rest = b; image::load_from_memory(a).expect("a picture of ours") };
    let hue = next().to_rgba8();
    let (mut light, mut size) = (vec![], [0; 2]);
    for _ in 0..STRIPS { breath().await; let l: GrayImage = next().into_luma8(); size = [l.width(), size[1] + l.height()]; light.extend(l.into_raw()) }
    Band { size, light, hue_size: [hue.width(), hue.height()], hue: hue.into_raw() }
}
const STRIPS: usize = 6;

/// what there is of it over the eye, `up` metres over the ground, when the sky is so grey; none by day, unless the eye is high enough that the stars show anyway
pub fn over(w: &World, up: f64, grey: f64, day: f32) -> Option<Night> {
    if day >= 1.0 && crate::light::air::stars_by_day(up / 1000.0) <= 0.0 { return None }
    let place = w.site.as_ref().map_or([-76.7, 39.0], |s| s.place);
    let (air, k) = (air_above(up), w.numbers());
    let seen = w.site.as_ref().and_then(|s| s.night).unwrap_or_default().seen(w.date, air);
    Some(Night {
        turn: sun::stars(w.date, place[1], place[0]).map(|r| r.map(|v| v as f32)), faintest: seen.faintest as f32, stars: (k[Knob::Stars] * seen.stars * (1.0 - 0.85 * grey)) as f32,
        halo: (1.0 - 0.85 * grey) as f32, band: (k[Knob::MilkyWay] * seen.band * (1.0 - 0.9 * grey)) as f32, dip: dip(up) as f32, air: air as f32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_stars_are_the_real_ones() {
        let all = stars();
        // Sirius is the brightest, and it is where it is: 6 h 45 min, 16.7 degrees south
        let s = all[0];
        let (ra, dec) = (f64::from(s.at[1].atan2(s.at[0])).to_degrees(), f64::from(s.at[2].asin()).to_degrees());
        assert!(all.len() == 9096 && s.mag < -1.4 && (ra - 101.3).abs() < 0.2 && (dec + 16.7).abs() < 0.2, "{s:?} {ra} {dec}");
        // the pole star stands in the north, as high as the place is far north, at any hour
        let pole = all.iter().filter(|s| s.mag < 2.1).max_by(|a, b| a.at[2].total_cmp(&b.at[2])).unwrap();
        for h in 0..24 {
            let t = sun::stars(1_768_435_200_000.0 + f64::from(h) * 3_600_000.0, 39.0, -76.7);
            let d = t.map(|r| (0..3).map(|i| r[i] * f64::from(pole.at[i])).sum::<f64>());
            assert!((d[1].asin().to_degrees() - 39.0).abs() < 1.0 && d[2] < -0.75 && d[0].abs() < 0.02, "{d:?}");
        }
    }
    #[test]
    fn the_milky_way_is_brightest_toward_its_middle() {
        let b = piedmont_engine::files::Work::new(None, |_| band()).make(Ok(vec![])).finish();
        assert_eq!((b.size, b.light.len(), b.hue.len()), ([3072, 1536], 3072 * 1536, 512 * 256 * 4));
        let at = |ra: f64, dec: f64| { let (x, y) = ((ra + 180.0) % 360.0 / 360.0 * 3072.0, (90.0 - dec) / 180.0 * 1536.0); (0..400).map(|i| u32::from(b.light[(y as usize + i / 20 - 10) * 3072 + x as usize + i % 20 - 10])).sum::<u32>() / 400 };
        // Sagittarius, Cygnus, and the pole of the galaxy, where there is nothing
        assert!(at(270.0, -28.0) > 100 && at(305.0, 38.0) > 60 && at(192.9, 27.1) < 12, "{} {} {}", at(270.0, -28.0), at(305.0, 38.0), at(192.9, 27.1));
    }
}
