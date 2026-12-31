//! When it is green here: `flora/greenness.ts`. The colours of the grass and the days of the trees were drawn for one place in
//! Maryland. A satellite watched that place and a map's own through the same years (its `greenness.json`), and only the
//! difference between the two is moved here: a hill in California is straw in July and green in February, and the
//! place it was all drawn for looks as it was drawn.
use serde_json::Value;

/// a year of greenness (NDVI), a number for every sixteen days
type Curve = [f64; 23];
/// where the colours were drawn, measured in the same way
const GRASS: Curve = [0.485, 0.457, 0.44, 0.447, 0.495, 0.57, 0.64, 0.686, 0.704, 0.712, 0.726, 0.745, 0.749, 0.748, 0.756, 0.75, 0.728, 0.699, 0.664, 0.631, 0.595, 0.557, 0.52];
const TREES: Curve = [0.476, 0.465, 0.459, 0.458, 0.469, 0.506, 0.606, 0.749, 0.834, 0.857, 0.863, 0.865, 0.862, 0.858, 0.856, 0.85, 0.835, 0.797, 0.723, 0.623, 0.539, 0.502, 0.488];
const YEAR: f64 = 365.0;

/// a curve on a day of the year: each number is the best of its sixteen days, and stands for the middle of them
fn on(c: &Curve, day: f64) -> f64 {
    let u = (day - 9.0).rem_euclid(YEAR) / 16.0;
    let i = (u as usize).min(22);
    // (the last of a year is cut short by the new one)
    let f = if i == 22 { (u - 22.0) / (YEAR / 16.0 - 22.0) } else { u - i as f64 };
    c[i] + (c[(i + 1) % 23] - c[i]) * f
}
/// the days a wood comes into leaf and drops it: where its curve goes through the middle. `turn`: half a year, below the equator
fn leaf_days(c: &Curve, turn: f64) -> [Option<f64>; 2] {
    let (lo, hi) = c.iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
    let mid = (lo + hi) / 2.0;
    // hardly a season at all: evergreens, or no wood to speak of
    if hi - lo < 0.15 { return [None; 2] }
    let (mut out, mut off) = (None, None);
    for d in 1..=365 {
        let d = f64::from(d);
        let (a, b) = (on(c, d - turn), on(c, d + 1.0 - turn));
        // (out in spring and off in autumn, or it is not leaves that are seen: under open oaks the grass dries in June)
        if a < mid && b >= mid && d > 45.0 && d < 175.0 && out.is_none() { out = Some(d) }
        if a >= mid && b < mid && d > 255.0 && d < 350.0 { off = Some(d) }
    }
    [out, off]
}
/// how much of a sward is growing: bare earth and straw are 0.2, a meadow in May 0.7
fn growing(v: f64) -> f64 { ((v - 0.2) / 0.5).clamp(0.0, 1.0) }

/// what was measured over a map
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Green { grass: Option<Curve>, trees: Option<Curve>, south: bool }
impl Green {
    /// a map's `greenness.json`; `lat`: degrees north
    pub fn read(b: &[u8], lat: f64) -> Option<Green> {
        let v: Value = serde_json::from_slice(b).ok()?;
        // (one that is there and not whole spoils the rest)
        let curve = |k: &str| match &v[k] { Value::Null => Some(None), c => Curve::try_from(c.as_array()?.iter().filter_map(Value::as_f64).collect::<Vec<_>>()).ok().map(Some) };
        let (grass, trees) = (curve("grass")?, curve("trees")?);
        (v["v"] == 1 && (grass.is_some() || trees.is_some())).then_some(Green { grass, trees, south: lat < 0.0 })
    }
    fn turn(&self) -> f64 { if self.south { 182.0 } else { 0.0 } }
    /// How the grass differs from what was drawn on a day of the year as the season has it: -1 as green as grass gets where
    /// that is dormant, 0 the same, 1 dead where that is growing.
    pub fn grass(&self, day: f64) -> f64 {
        let Some(c) = &self.grass else { return 0.0 };
        let (here, there) = (growing(on(c, day - self.turn())), growing(on(&GRASS, day)));
        let d = there - here;
        if d.abs() < 0.02 { 0.0 } else { d / (if d > 0.0 { there } else { 1.0 - there }).max(0.25) }
    }
    /// days by which the trees run ahead of Maryland's in autumn, and behind them in spring, where it was seen
    fn trees(&self) -> [Option<f64>; 2] {
        let (home, here) = (leaf_days(&TREES, 0.0), self.trees.map_or([None; 2], |c| leaf_days(&c, self.turn())));
        [home[1].zip(here[1]).map(|(a, b)| a - b), here[0].zip(home[0]).map(|(a, b)| a - b)]
    }
}
/// The same for any place: as it was measured, or else by a rule of thumb, some four days a degree of latitude.
pub fn shift(green: Option<&Green>, lat: f64) -> [f64; 2] { green.map_or([None; 2], Green::trees).map(|d| d.unwrap_or((lat.abs() - 39.0) * 4.0).clamp(-45.0, 45.0)) }

#[cfg(test)]
mod tests {
    use super::*;
    fn json(grass: &[f64], trees: &[f64]) -> Vec<u8> { serde_json::json!({ "v": 1, "days": [], "grass": grass, "trees": trees }).to_string().into_bytes() }
    #[test]
    fn home_is_as_it_was_drawn() {
        let g = Green::read(&json(&GRASS, &TREES), 39.0).unwrap();
        assert!([20.0, 128.0, 220.0, 298.0].iter().all(|d| g.grass(*d) == 0.0) && shift(Some(&g), 45.0) == [0.0; 2] && shift(None, 45.0) == [24.0; 2]);
        // a table with a hole in it is none
        assert!(Green::read(&json(&GRASS[1..], &TREES), 39.0).is_none() && Green::read(b"{\"v\":1}", 39.0).is_none());
    }
    #[test]
    fn a_dry_summer_is_straw_and_its_winter_green() {
        // grass that grows with the winter's rain, and evergreens
        let dry: Curve = std::array::from_fn(|i| 0.45 + 0.23 * (i as f64 / 23.0 * std::f64::consts::TAU - 0.6).cos());
        let g = Green::read(&json(&dry, &[0.8; 23]), 36.4).unwrap();
        assert!(g.grass(220.0) > 0.7 && g.grass(20.0) < -0.2, "{} {}", g.grass(220.0), g.grass(20.0));
        assert_eq!(shift(Some(&g), 36.4), shift(None, 36.4));
        // the same year south of the equator is the other way round
        let s = Green::read(&json(&dry, &[0.8; 23]), -36.4).unwrap();
        assert!(s.grass(220.0) < 0.1 && s.grass(20.0) > 0.2, "{} {}", s.grass(220.0), s.grass(20.0));
    }
    #[test]
    fn a_wood_further_north_turns_sooner() {
        // the same woods with every date sixteen days later in spring and sooner in autumn
        let cold: Curve = std::array::from_fn(|i| if i < 11 { TREES[i.max(1) - 1] } else { TREES[(i + 1).min(22)] });
        let s = shift(Some(&Green::read(&json(&GRASS, &cold), 45.0).unwrap()), 45.0);
        assert!(s.iter().all(|d| (d - 16.0).abs() <= 1.0), "{s:?}");
    }
}
