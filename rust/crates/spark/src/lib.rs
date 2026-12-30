//! A first piece of a player for Spark media, version 1 of its manifest (docs/dev/spark.md says what is here and what is not).
//! The timeline is pure: how everything stands at a time comes from the manifest and that time alone, so a seek is exact.
//! No files, threads or clock; a card only with the feature `draw`.
#[cfg(feature = "draw")]
pub mod stage;
pub mod style;
pub mod text;

use serde_json::Value;
use std::collections::BTreeMap;
use style::Style;

/// what a property can be
#[derive(Clone, Debug, PartialEq)]
pub enum Val { Num(f64), On(bool), Text(String), List(Vec<Val>) }
impl Val {
    pub fn read(v: &Value) -> Option<Val> {
        Some(match v {
            Value::Number(n) => Val::Num(n.as_f64()?),
            Value::Bool(b) => Val::On(*b),
            Value::String(s) => Val::Text(s.clone()),
            Value::Array(a) => Val::List(a.iter().filter_map(Val::read).collect()),
            _ => return None,
        })
    }
    pub fn json(&self) -> Value { match self { Val::Num(n) => (*n).into(), Val::On(b) => (*b).into(), Val::Text(s) => s.clone().into(), Val::List(l) => l.iter().map(Val::json).collect() } }
}
/// `k` may be over 1 or under 0, for an ease that swings past its end
fn lerp(a: Option<&Val>, b: &Val, k: f64) -> Val {
    match (a, b) {
        (None, b) => b.clone(),
        (Some(Val::Num(a)), Val::Num(b)) => Val::Num(a + (b - a) * k),
        // (a number on its way to a list is that number everywhere in it)
        (Some(a), Val::List(b)) => Val::List(b.iter().enumerate().map(|(i, b)| lerp(match a { Val::List(a) => a.get(i).or(Some(b)), Val::Num(_) => Some(a), _ => Some(b) }, b, k)).collect()),
        // what has nothing between switches at the end
        (Some(a), b) => if k < 1.0 { a.clone() } else { b.clone() },
    }
}
fn ease(name: &str, k: f64) -> f64 {
    match name {
        "linear" => k,
        "in" => k.powi(3),
        "out" => 1.0 - (1.0 - k).powi(3),
        "outBack" => 1.0 + 2.70158 * (k - 1.0).powi(3) + 1.70158 * (k - 1.0).powi(2),
        "outBounce" => {
            let (n, d) = (7.5625, 2.75);
            let (off, up) = if k < 1.0 / d { (0.0, 0.0) } else if k < 2.0 / d { (1.5, 0.75) } else if k < 2.5 / d { (2.25, 0.9375) } else { (2.625, 0.984_375) };
            n * (k - off / d).powi(2) + up
        }
        "outElastic" => if k == 0.0 || k == 1.0 { k } else { 2f64.powf(-10.0 * k) * ((k * 10.0 - 0.75) * 2.0 * std::f64::consts::PI / 3.0).sin() + 1.0 },
        _ => if k < 0.5 { 4.0 * k.powi(3) } else { 1.0 - (-2.0 * k + 2.0).powi(3) / 2.0 },
    }
}

/// the properties of one thing by their names
pub type Props = BTreeMap<String, Val>;
#[derive(Clone, Debug, PartialEq)]
enum Do { Set(Props), Tween { to: Props, dur: f64, ease: String }, Play { from: f64 }, Stop, Cue }
#[derive(Clone, Debug, PartialEq)]
struct Event { at: f64, target: String, what: Do }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Text, Asset, Scene }
pub struct Layer { pub id: String, pub kind: Kind, pub style: Style }
pub struct Spark { pub size: [f64; 2], pub duration: f64, pub again: bool, pub background: [f32; 4], /** the first is at the back */ pub layers: Vec<Layer>, base: BTreeMap<String, Props>, events: Vec<Event> }
/// How all stands at a time: every layer, `scene.node` and `scene.camera`; and since when each medium plays, none: it was stopped.
#[derive(Debug, PartialEq)]
pub struct State { pub of: BTreeMap<String, Props>, pub media: BTreeMap<String, Option<f64>> }

const LAYER: [&str; 12] = ["x", "y", "w", "h", "opacity", "scale", "rotate", "visible", "text", "volume", "fade", "alpha"];
fn props(v: &Value) -> Props { v.as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), if k == "color" { colour(v)? } else { Val::read(v)? }))).collect() }
/// a node's colour is red, green, blue and cover, as it is written and not as light
fn colour(v: &Value) -> Option<Val> {
    let c: Vec<f64> = match v { Value::Array(a) => a.iter().filter_map(Value::as_f64).chain((a.len() == 3).then_some(1.0)).collect(), v => style::colour(v.as_str()?)?.map(f64::from).to_vec() };
    Some(Val::List(c.into_iter().map(Val::Num).collect()))
}
fn number(v: &Value, else_: f64) -> f64 { v.as_f64().filter(|v| v.is_finite()).unwrap_or(else_) }
impl Spark {
    pub fn read(text: &str) -> Result<Spark, String> {
        let m: Value = serde_json::from_str(text).map_err(|e| format!("the manifest: {e}"))?;
        if m["spark"].as_f64().is_some_and(|v| v != 1.0) { return Err(format!("the manifest is of version {}, and this reads 1", m["spark"])) }
        let size = [number(&m["size"][0], 960.0), number(&m["size"][1], 540.0)];
        if size.iter().any(|s| *s <= 0.0) { return Err("the stage has no size".into()) }
        let (mut layers, mut base) = (vec![], BTreeMap::new());
        for l in m["layers"].as_array().ok_or("the manifest has no layers")? {
            let id = l["id"].as_str().ok_or("a layer has no id")?.to_string();
            let mut p: Props = [("x", 0.0), ("y", 0.0), ("w", size[0]), ("h", size[1]), ("opacity", 1.0), ("scale", 1.0), ("rotate", 0.0), ("alpha", 1.0), ("fade", 1.0), ("volume", 1.0)].into_iter().map(|(k, v)| (k.into(), Val::Num(v))).collect();
            p.insert("visible".into(), Val::On(true));
            p.extend(LAYER.iter().filter_map(|k| Some((k.to_string(), Val::read(&l[*k])?))));
            base.insert(id.clone(), p);
            let kind = if l["scene"].is_object() { Kind::Scene } else if l["text"].is_null() { Kind::Asset } else { Kind::Text };
            if kind == Kind::Scene {
                let s = &l["scene"];
                let three = |v: [f64; 3]| Val::List(v.map(Val::Num).to_vec());
                let mut c = Props::from([("position".into(), three([0.0, 0.0, 4.0])), ("target".into(), three([0.0; 3])), ("fov".into(), Val::Num(50.0))]);
                c.extend(props(&s["camera"]));
                base.insert(format!("{id}.camera"), c);
                for n in s["nodes"].as_array().into_iter().flatten() {
                    let mut p = Props::from([("position".into(), three([0.0; 3])), ("rotation".into(), three([0.0; 3])), ("scale".into(), Val::Num(1.0)), ("opacity".into(), Val::Num(1.0)), ("alpha".into(), Val::Num(1.0))]);
                    p.extend(props(n));
                    base.insert(format!("{id}.{}", n["id"].as_str().unwrap_or("")), p);
                }
            }
            layers.push(Layer { id, kind, style: Style::read(&l["style"]) });
        }
        let mut events: Vec<Event> = m["timeline"].as_array().into_iter().flatten().filter_map(|e| {
            let seen = |on| Do::Set(Props::from([("visible".into(), Val::On(on))]));
            let what = match e["do"].as_str()? {
                "set" => Do::Set(props(&e["to"])),
                "tween" => Do::Tween { to: props(&e["to"]), dur: number(&e["dur"], 0.0), ease: e["ease"].as_str().unwrap_or("").into() },
                "show" => seen(true),
                "hide" => seen(false),
                "play" => Do::Play { from: number(&e["from"], 0.0) },
                "stop" => Do::Stop,
                "cue" => Do::Cue,
                _ => return None,
            };
            Some(Event { at: number(&e["at"], 0.0), target: e[if what == Do::Cue { "name" } else { "target" }].as_str()?.into(), what })
        }).collect();
        // (those of one time stay in their order)
        events.sort_by(|a, b| a.at.total_cmp(&b.at));
        let end = events.iter().map(|e| e.at + if let Do::Tween { dur, .. } = e.what { dur } else { 0.0 }).fold(0.0, f64::max);
        let duration = [number(&m["duration"], 0.0), end, 5.0].into_iter().find(|d| *d > 0.0).unwrap();
        Ok(Spark { size, duration, again: m["loop"] == true, background: m["background"].as_str().and_then(style::colour).unwrap_or([0.0, 0.0, 0.0, 1.0]), layers, base, events })
    }
    /// everything that has begun by then, one after the other, over how it stood at first
    pub fn at(&self, t: f64) -> State {
        let mut s = State { of: self.base.clone(), media: BTreeMap::new() };
        for e in self.events.iter().take_while(|e| e.at <= t) {
            match &e.what {
                Do::Play { from } => { s.media.insert(e.target.clone(), Some(e.at - from)); }
                Do::Stop => { s.media.insert(e.target.clone(), None); }
                Do::Cue => {}
                Do::Set(to) => if let Some(p) = s.of.get_mut(&e.target) { p.extend(to.clone()) },
                Do::Tween { to, dur, ease: way } => if let Some(p) = s.of.get_mut(&e.target) {
                    let k = ease(way, if *dur > 0.0 { ((t - e.at) / dur).min(1.0) } else { 1.0 });
                    for (n, v) in to { let v = lerp(p.get(n), v, k); p.insert(n.clone(), v); }
                },
            }
        }
        s
    }
    /// the names of what is passed after `from` and up to `to`: what a game listens for
    pub fn cues(&self, from: f64, to: f64) -> impl Iterator<Item = &str> { self.events.iter().filter(move |e| e.what == Do::Cue && e.at > from && e.at <= to).map(|e| e.target.as_str()) }
}
pub fn num(p: &Props, k: &str) -> f64 { if let Some(Val::Num(v)) = p.get(k) { *v } else { 0.0 } }

#[cfg(test)]
mod tests {
    use super::*;
    const ONE: &str = r##"{ "spark": 1, "layers": [{ "id": "a", "text": "A", "opacity": 0 }, { "id": "w", "scene": { "nodes": [{ "id": "n", "color": "#ff0000" }] } }],
        "timeline": [{ "at": 2, "do": "set", "target": "a", "to": { "text": "B" } }, { "at": 1, "do": "tween", "target": "a", "dur": 2, "ease": "linear", "to": { "opacity": 1, "x": 10 } },
        { "at": 1, "do": "cue", "name": "go" }, { "at": 1, "do": "play", "target": "m", "from": 0.5 }, { "at": 0, "do": "tween", "target": "w.n", "dur": 1, "ease": "linear", "to": { "scale": [1, 2, 3], "color": "#00ff00" } }, { "at": 1, "do": "tween", "target": "nobody", "to": { "x": 1 } }] }"##;
    #[test]
    fn a_time_says_how_all_stands() {
        let s = Spark::read(ONE).unwrap();
        assert_eq!((s.size, s.duration, s.again), ([960.0, 540.0], 3.0, false));
        let (a, n) = (s.at(2.0), s.at(0.5));
        assert_eq!((num(&a.of["a"], "opacity"), num(&a.of["a"], "x"), &a.of["a"]["text"], a.media["m"]), (0.5, 5.0, &Val::Text("B".into()), Some(0.5)));
        assert_eq!(n.of["w.n"]["scale"].json(), serde_json::json!([1.0, 1.5, 2.0]));
        assert_eq!(n.of["w.n"]["color"].json(), serde_json::json!([0.5, 0.5, 0.0, 1.0]));
        assert_eq!(s.cues(0.0, 1.0).collect::<Vec<_>>(), ["go"]);
        assert_eq!(s.cues(1.0, 3.0).count(), 0);
        // back again, it is what it was
        assert_eq!(s.at(0.5), n);
    }
    #[test]
    fn eases_begin_and_end_where_they_should() {
        for e in ["linear", "in", "out", "inOut", "outBack", "outBounce", "outElastic"] { assert!(ease(e, 0.0).abs() < 1e-12 && (ease(e, 1.0) - 1.0).abs() < 1e-12, "{e}") }
        assert!(ease("outBack", 0.6) > 1.0);
    }
    #[test]
    fn what_is_no_manifest_is_refused() { for m in ["", "[]", "{}", r#"{ "spark": 2, "layers": [] }"#, r#"{ "size": [0, 1], "layers": [] }"#] { assert!(Spark::read(m).is_err(), "{m}") } }
}
