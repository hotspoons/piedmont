//! What the light of towns and the haze leave of the night's sky: `visuals/skyglow.ts`. A map's `nightsky.json` has both as
//! they were measured over it. A star loses the brightness of the faintest that can still be seen, so they thin out toward
//! that instead of ending at it. The Milky Way is a glow and not a point: it goes by its contrast, long before the bright stars do.
use crate::looks::civil;
use serde_json::Value;

/// `glow`: how many times the sky's own light the towns round about add to it; `haze`: of each month, the light it takes overhead
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Town { pub glow: f64, pub haze: [f64; 12] }
/// where nobody has measured it is dark, and the air as clear as on a mountain
impl Default for Town { fn default() -> Self { Town { glow: 0.0, haze: [CLEAR; 12] } } }
const CLEAR: f64 = 0.05;
impl Town {
    /// a map's `nightsky.json`
    pub fn read(b: &[u8]) -> Option<Town> {
        let v: Value = serde_json::from_slice(b).ok()?;
        let haze: Vec<f64> = v["aod"].as_array()?.iter().filter_map(Value::as_f64).collect();
        Some(Town { glow: v["alr"].as_f64()?.max(0.0), haze: haze.try_into().ok()? })
    }
    /// from the middle of one month to the middle of the next
    fn haze_at(&self, ms: f64) -> f64 {
        let (_, month, day) = civil((ms / 86_400_000.0).floor() as i64);
        let at = (month - 1) as f64 + (day - 15) as f64 / 30.4 + 12.0;
        let (i, f) = (at as usize, at.fract());
        self.haze[i % 12] * (1.0 - f) + self.haze[(i + 1) % 12] * f
    }
    /// `air`: the share of the air that is above the eye. The towns' glow and the haze stay below with the rest.
    pub fn seen(&self, ms: f64, air: f64) -> Seen {
        let dark = 22.0;
        // magnitudes a square arcsecond, and those the haze takes
        let sky = dark - 2.5 * (1.0 + self.glow * air).log10();
        let lost = (1.086 * (self.haze_at(ms).max(0.0) - CLEAR)).max(0.0) * air;
        // what the naked eye finds under a sky of this brightness (Schaefer 1990)
        let eye = |m: f64| 7.93 - 5.0 * (10f64.powf(4.316 - m / 5.0) + 1.0).log10();
        let (left, stands_out) = (10f64.powf(-0.4 * lost), 10f64.powf(0.4 * (sky - dark)));
        Seen { faintest: eye(sky) - lost, stars: left, band: ((stands_out - 0.12) / 0.88).clamp(0.0, 1.0).powf(1.5) * left }
    }
}
/// the magnitude of the faintest star that is seen, and the share of the stars' and of the Milky Way's light that is left
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Seen { pub faintest: f64, pub stars: f64, pub band: f64 }

/// the share of the air that is over somebody so many metres up
pub fn air_above(up: f64) -> f64 { (-up.max(0.0) / 8000.0).exp() }
/// how far below level the horizon lies from up there, radians
pub fn dip(up: f64) -> f64 { let low = |h: f64| (6360.0 / (6360.0 + h)).acos(); let km = up / 1000.0; if km <= 0.1 { 0.0 } else { low(km) - low(0.1) } }

#[cfg(test)]
mod tests {
    use super::*;
    /// 15 January 2026
    const JANUARY: f64 = 1_768_435_200_000.0;
    #[test]
    fn a_town_hides_the_milky_way_and_most_stars() {
        // (what skyView of skyglow.ts answers)
        let t = Town::read(br#"{"v":1,"alr":8.668,"aod":[0.12,0.17,0.25,0.33,0.4,0.41,0.44,0.42,0.28,0.19,0.15,0.12],"year":2025}"#).unwrap();
        let near = |s: Seen, [a, b, c]: [f64; 3]| assert!((s.faintest - a).abs() < 1e-6 && (s.stars - b).abs() < 1e-6 && (s.band - c).abs() < 1e-6, "{s:?} and not {a} {b} {c}");
        near(t.seen(JANUARY, 1.0), [5.095189642, 0.932377962, 0.0]);
        near(Town::default().seen(JANUARY, 1.0), [6.624711410, 1.0, 1.0]);
        // a summer's haze takes more, and high over all of it the sky is dark again
        near(t.seen(JANUARY + 180.0 * 86_400_000.0, 1.0), [4.748741352, 0.677661299, 0.0]);
        near(t.seen(JANUARY, air_above(20_000.0)), [6.335347206, 0.994269138, 0.381019952]);
        assert!(Town::read(b"{}").is_none() && dip(50.0) == 0.0 && (dip(10_000.0).to_degrees() - 2.89).abs() < 0.05);
    }
}
