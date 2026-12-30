//! What can be set, as a table: whoever shows it (a panel, a menu, a script) needs to know nothing of any one of them.
use piedmont_tune::{Row, Tuned};
use serde_json::{json, Value};

/// One setting. `step`: 1 for whole numbers, and 1 from 0 to 1 is a switch; `works`: false for one that is kept but changes nothing yet
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Knob { pub key: &'static str, pub name: &'static str, pub help: &'static str, pub least: f32, pub most: f32, pub step: f32, pub works: bool }
const fn knob(key: &'static str, name: &'static str, help: &'static str, [least, most, step]: [f32; 3], works: bool) -> Knob { Knob { key, name, help, least, most, step, works } }
/// how many there are
const N: usize = 17;
pub const KNOBS: [Knob; N] = [
    knob("rays", "Rays per pixel", "Light paths per pixel per frame. Twice as many takes twice the time and leaves about 70% of the noise.", [1.0, 64.0, 1.0], true),
    knob("bounces", "Bounces", "How often light bounces between surfaces. 0 is sun and sky only.", [0.0, 12.0, 1.0], true),
    knob("scale", "Render scale", "Share of the width and height that is traced. The rest is filled in.", [0.25, 1.0, 0.05], true),
    knob("reflections", "Reflection quality", "How rough a surface can be and still get traced reflections.", [0.0, 1.0, 0.05], true),
    knob("reach", "Trace distance", "How far light, shadows and reflections are traced, in meters. Does not limit how far you can see.", [200.0, 12_000.0, 100.0], true),
    knob("woods", "Tree distance", "How far away trees are drawn, in meters. Beyond that, woods are only the aerial photo on the ground.", [500.0, 20_000.0, 500.0], true),
    knob("lights", "Light samples", "At night, how many nearby lamps are checked for shadows. More means less noise.", [1.0, 8.0, 1.0], true),
    knob("windows", "Window light samples", "At night, how many lit windows nearby are checked for their light. 0: they light almost nothing.", [0.0, 8.0, 1.0], true),
    knob("smoke", "Smoke reflections", "Smoke and fire show up in reflections and cast shadows.", [0.0, 1.0, 1.0], true),
    knob("grass", "Grass", "How much nearby grass and fallen leaves is traced, and how far. 0: bare ground.", [0.0, 1.0, 0.1], true),
    knob("wind", "Moving trees", "How many of the nearest trees sway. Each one costs time every frame.", [0.0, 400.0, 10.0], true),
    knob("sway", "Moving grass", "Nearby grass sways. Costs time every frame.", [0.0, 1.0, 1.0], true),
    knob("beams", "Light beams", "In haze and fog, samples per pixel for beams from lamps and the sun. 0: no beams.", [0.0, 4.0, 1.0], true),
    knob("denoise", "Denoise strength", "How strongly noise is smoothed. 0 only reuses earlier frames.", [0.0, 1.0, 0.05], true),
    knob("gather", "Still image", "Keeps gathering light as long as nothing on screen changes.", [0.0, 1.0, 1.0], true),
    knob("memory", "Memory limit", "Share of graphics memory the game may use with ray tracing on, in percent. Beyond it, distant ground turns coarse first and then distant buildings disappear.", [5.0, 80.0, 5.0], true),
    knob("eyes", "Eye adaptation", "How much your eyes get used to dark places such as deep woods and tunnels. 0: the picture stays exposed for open ground.", [0.0, 1.0, 0.05], true),
];
/// each a value for every one of `KNOBS`, in their order
pub const PRESETS: [(&str, [f32; N]); 5] = [
    ("low", [1.0, 1.0, 0.5, 0.3, 1500.0, 20_000.0, 1.0, 1.0, 0.0, 0.5, 0.0, 0.0, 0.0, 1.0, 0.0, 20.0, 1.0]),
    ("medium", [1.0, 2.0, 0.65, 0.5, 3000.0, 20_000.0, 1.0, 1.0, 1.0, 1.0, 50.0, 1.0, 1.0, 0.8, 0.0, 25.0, 1.0]),
    ("high", [2.0, 3.0, 0.75, 0.7, 6000.0, 20_000.0, 2.0, 1.0, 1.0, 1.0, 100.0, 1.0, 1.0, 0.6, 0.0, 35.0, 1.0]),
    ("ultra", [4.0, 5.0, 1.0, 1.0, 12_000.0, 20_000.0, 4.0, 2.0, 1.0, 1.0, 200.0, 1.0, 2.0, 0.4, 0.0, 50.0, 1.0]),
    ("still", [8.0, 8.0, 1.0, 1.0, 12_000.0, 20_000.0, 2.0, 2.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 50.0, 1.0]),
];

/// What was chosen. It is off until somebody turns it on.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Knobs { pub on: bool, values: [f32; N] }
impl Default for Knobs { fn default() -> Self { Knobs { on: false, values: PRESETS[1].1 } } }
impl Knobs {
    pub fn preset(&mut self, name: &str) -> Result<(), String> {
        self.values = PRESETS.iter().find(|p| p.0 == name).ok_or_else(|| format!("no quality is called {name}; there are {}", PRESETS.map(|p| p.0).join(", ")))?.1;
        Ok(())
    }
    /// which preset this is; none once a knob was turned
    pub fn named(&self) -> Option<&'static str> { PRESETS.iter().find(|p| p.1 == self.values).map(|p| p.0) }
    /// One step down, for a card that cannot keep up, and what that is called; none: there is nothing less
    pub fn less(&mut self) -> Option<String> {
        match self.named() {
            Some("ultra") => { let _ = self.preset("high"); }
            Some("high") => { let _ = self.preset("medium"); }
            Some("medium") => { let _ = self.preset("low"); }
            // (what somebody set by hand keeps all else)
            _ if self.get("rays") > 1.0 => { let _ = self.set("rays", 1.0); return Some("one ray per pixel".into()) }
            _ if self.get("scale") > 0.26 => { let v = (self.get("scale") - 0.15).max(0.25); let _ = self.set("scale", v); return Some(format!("{:.0} % of the dots' width", self.get("scale") * 100.0)) }
            _ if self.get("bounces") > 1.0 => { let _ = self.set("bounces", 1.0); return Some("one bounce".into()) }
            _ => return None,
        }
        self.named().map(String::from)
    }
    fn at(key: &str) -> Result<usize, String> { KNOBS.iter().position(|k| k.key == key).ok_or_else(|| format!("no setting of the rays is called {key}; there are {}", KNOBS.map(|k| k.key).join(", "))) }
    /// 0 for a key there is not
    pub fn get(&self, key: &str) -> f32 { Self::at(key).map_or(0.0, |i| self.values[i]) }
    /// brings `v` to the nearest that can be
    pub fn set(&mut self, key: &str, v: f32) -> Result<(), String> {
        let i = Self::at(key)?;
        let k = KNOBS[i];
        if !v.is_finite() { return Err(format!("{key} wants a number")) }
        self.values[i] = (k.least + ((v.clamp(k.least, k.most) - k.least) / k.step).round() * k.step).min(k.most);
        Ok(())
    }
    /// `key=value` or a preset's name, as the command line has them
    pub fn say(&mut self, s: &str) -> Result<(), String> { match s.split_once('=') { Some((k, v)) => self.set(k, v.parse().map_err(|_| format!("{v} is not a number"))?), None => self.preset(s) } }
    /// name, help, bounds and value of each, and of whether rays are on at all, for whoever shows or turns them
    pub fn all(&self) -> Vec<(Knob, f32)> { std::iter::once((knob("on", "Ray tracing", "Uses the ray tracing hardware of the graphics card.", [0.0, 1.0, 1.0], true), f32::from(u8::from(self.on)))).chain(KNOBS.into_iter().zip(self.values)).collect() }
    /// out of a settings file; whatever in it is not what it should be is as if it were not there
    pub fn read(v: &Value) -> Knobs {
        let mut k = Knobs { on: v["on"].as_bool().unwrap_or(false), ..Knobs::default() };
        for n in KNOBS { if let Some(x) = v[n.key].as_f64() { let _ = k.set(n.key, x as f32); } }
        k
    }
    pub fn write(&self) -> Value {
        let mut v = json!({ "on": self.on });
        // (0.65 and not 0.6499999761581421)
        for (n, x) in KNOBS.iter().zip(self.values) { v[n.key] = json!((f64::from(x) * 1000.0).round() / 1000.0) }
        v
    }
}
/// 0.65 and not 0.6499999761581421
const fn plain(v: f32) -> f64 { ((v as f64 * 1000.0) + 0.5) as i64 as f64 / 1000.0 }
/// the same table as the tuning panel wants it
static ROWS: [Row; N] = {
    let mut v = [Row { key: "", name: "", unit: "", range: [0.0; 3], base: 0.0, help: "", scene: "rays" }; N];
    let mut i = 0;
    while i < N { let k = &KNOBS[i]; v[i] = Row { key: k.key, name: k.name, unit: "", range: [plain(k.least), plain(k.most), plain(k.step)], base: plain(PRESETS[1].1[i]), help: k.help, scene: "rays" }; i += 1 }
    v
};
static SETS: [[f64; N]; 5] = {
    let mut v = [[0.0; N]; 5];
    let mut i = 0;
    while i < 5 * N { v[i / N][i % N] = plain(PRESETS[i / N].1[i % N]); i += 1 }
    v
};
static NAMED: [(&str, &[f64]); 5] = [(PRESETS[0].0, &SETS[0]), (PRESETS[1].0, &SETS[1]), (PRESETS[2].0, &SETS[2]), (PRESETS[3].0, &SETS[3]), (PRESETS[4].0, &SETS[4])];
impl Tuned for Knobs {
    fn id(&self) -> &'static str { "rays" }
    fn title(&self) -> &'static str { "Ray tracing" }
    fn rows(&self) -> &'static [Row] { &ROWS }
    fn get(&self, key: &str) -> Option<f64> { Self::at(key).ok().map(|i| plain(self.values[i])) }
    fn set(&mut self, key: &str, v: f64) { let _ = Knobs::set(self, key, v as f32); }
    fn presets(&self) -> &'static [(&'static str, &'static [f64])] { &NAMED }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_panel_can_turn_every_one() { assert_eq!(piedmont_tune::faults(&mut Knobs::default()), Vec::<String>::new()) }
    #[test]
    fn what_was_chosen_is_read_again() {
        let mut k = Knobs::default();
        assert!(!k.on && k.named() == Some("medium"));
        k.on = true;
        k.say("high").unwrap(); k.say("bounces=99").unwrap(); k.say("scale=0.61").unwrap();
        assert_eq!((k.get("bounces"), k.named()), (12.0, None));
        assert!((k.get("scale") - 0.6).abs() < 1e-6);
        let again = Knobs::read(&k.write());
        assert!(again.on && KNOBS.iter().all(|n| (again.get(n.key) - k.get(n.key)).abs() < 1e-3));
        assert!(k.say("best").is_err() && k.say("shine=1").is_err() && k.say("rays=many").is_err());
        assert_eq!(Knobs::read(&json!({ "rays": "x", "on": 3 })), Knobs::default());
    }
    #[test]
    fn it_goes_down_to_the_least_and_stops() {
        let mut k = Knobs::default();
        k.preset("ultra").unwrap();
        let steps: Vec<String> = std::iter::from_fn(|| k.less()).take(20).collect();
        assert_eq!(steps[..3], ["high", "medium", "low"]);
        assert!(steps.len() < 20 && k.get("scale") < 0.26 && k.get("rays") == 1.0, "{steps:?}");
    }
    #[test]
    fn every_preset_is_within_its_bounds() {
        for (n, v) in PRESETS { for (k, x) in KNOBS.iter().zip(v) { assert!(x >= k.least && x <= k.most, "{n}: {}", k.key) } }
    }
}
