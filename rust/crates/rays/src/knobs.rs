//! What can be set, as a table: whoever shows it (a panel, a menu, a script) needs to know nothing of any one of them.
use piedmont_tune::{Row, Tuned};
use serde_json::{json, Value};

/// One setting. `step`: 1 for whole numbers, and 1 from 0 to 1 is a switch; `works`: false for one that is kept but changes nothing yet
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Knob { pub key: &'static str, pub name: &'static str, pub help: &'static str, pub least: f32, pub most: f32, pub step: f32, pub works: bool }
const fn knob(key: &'static str, name: &'static str, help: &'static str, [least, most, step]: [f32; 3], works: bool) -> Knob { Knob { key, name, help, least, most, step, works } }
/// how many there are
const N: usize = 16;
pub const KNOBS: [Knob; N] = [
    knob("rays", "Rays per pixel", "Paths followed for each dot of every picture. Twice as many cost twice the time and leave seven tenths of the noise.", [1.0, 64.0, 1.0], true),
    knob("bounces", "Bounces", "How often light is followed from one surface to the next. 0 is sun and sky alone.", [0.0, 12.0, 1.0], true),
    knob("scale", "Render scale", "How much of the picture's width and height is traced; the rest is filled in.", [0.25, 1.0, 0.05], true),
    knob("reflections", "Reflection quality", "How rough a surface may be and still have what it mirrors traced.", [0.0, 1.0, 0.05], true),
    knob("reach", "Trace distance", "How far light, shadows and what is mirrored are followed before it is the sky's, metres. The eye itself sees as far as there is land.", [200.0, 12_000.0, 100.0], true),
    knob("woods", "Trees seen to", "How far off trees stand, metres. Past that a wood is only its photograph on the ground.", [500.0, 20_000.0, 500.0], true),
    knob("lights", "Lamps asked", "At night, how many of the lamps that reach a place are asked whether anything stands before them. More of them have less noise.", [1.0, 8.0, 1.0], true),
    knob("windows", "Lit windows asked", "At night, how many of the lit windows round a place are asked for their light. 0: they light nothing but by chance.", [0.0, 8.0, 1.0], true),
    knob("smoke", "Smoke in mirrors", "Smoke and fire are mirrored, and throw a shade.", [0.0, 1.0, 1.0], true),
    knob("grass", "Grass", "How much of the grass, clumps and fallen leaves near by rays can meet, and how far off it ends. 0: bare ground.", [0.0, 1.0, 0.1], true),
    knob("wind", "Trees in the wind", "How many of the nearest trees move. All that move are put in their places again for every picture.", [0.0, 400.0, 10.0], true),
    knob("sway", "Grass in the wind", "The grass near by moves. It is put in its places again for every picture.", [0.0, 1.0, 1.0], true),
    knob("beams", "Beams in the air", "In haze and fog, how many places before each dot are asked whether lamps and the sun reach them. 0: the air is as if nothing stood in it.", [0.0, 4.0, 1.0], true),
    knob("denoise", "Denoise strength", "How hard noise is smoothed away; 0 only takes along what earlier pictures found.", [0.0, 1.0, 0.05], true),
    knob("gather", "Still picture", "Goes on gathering light for as long as nothing in the picture changes.", [0.0, 1.0, 1.0], true),
    knob("memory", "Share of the memory", "How much of what the card has, in hundredths, the whole game may take while rays are on. What does not fit of the map is the farthest: its ground is the coarse one then, and at last its houses are gone.", [5.0, 80.0, 5.0], true),
];
/// each a value for every one of `KNOBS`, in their order
pub const PRESETS: [(&str, [f32; N]); 5] = [
    ("low", [1.0, 1.0, 0.5, 0.3, 1500.0, 20_000.0, 1.0, 1.0, 0.0, 0.5, 0.0, 0.0, 0.0, 1.0, 0.0, 20.0]),
    ("medium", [1.0, 2.0, 0.65, 0.5, 3000.0, 20_000.0, 1.0, 1.0, 1.0, 1.0, 50.0, 1.0, 1.0, 0.8, 0.0, 25.0]),
    ("high", [2.0, 3.0, 0.75, 0.7, 6000.0, 20_000.0, 2.0, 1.0, 1.0, 1.0, 100.0, 1.0, 1.0, 0.6, 0.0, 35.0]),
    ("ultra", [4.0, 5.0, 1.0, 1.0, 12_000.0, 20_000.0, 4.0, 2.0, 1.0, 1.0, 200.0, 1.0, 2.0, 0.4, 0.0, 50.0]),
    ("still", [8.0, 8.0, 1.0, 1.0, 12_000.0, 20_000.0, 2.0, 2.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 50.0]),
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
    pub fn all(&self) -> Vec<(Knob, f32)> { std::iter::once((knob("on", "Ray tracing", "Light is followed by the graphics card's own ray tracing.", [0.0, 1.0, 1.0], true), f32::from(u8::from(self.on)))).chain(KNOBS.into_iter().zip(self.values)).collect() }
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
