//! What the program round the engine lets others set: a renderer's quality, say. Whoever owns such a number puts it here
//! under its name, a game reads and turns it (`ask('settings')` of crates/script), and the owner takes what was asked for.
//! The engine knows none of them. The numbers of the engine's own that the tuning panel turns (`World::tuned`) go by the
//! same way: what a game asks for is so until it stops, but for what the player has turned in the panel.
use crate::World;
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// `key`: its owner and its name, as `rays.bounces`; `step`: 1 from 0 to 1 is a switch
#[derive(Clone, Debug, PartialEq)]
pub struct Setting { pub key: String, pub name: String, pub help: String, pub least: f64, pub most: f64, pub step: f64, pub now: f64 }
#[derive(Default)]
struct Settings { /** numbers of `World::tuned` as a game wants them */ turned: BTreeMap<String, f64>, all: Vec<Setting>, asked: Vec<(String, f64)> }

impl World {
    /// puts an owner's settings in the place of those it had; `owner`: what their keys begin with, before the dot
    pub fn offer_settings(&mut self, owner: &str, new: Vec<Setting>) {
        if self.get::<Settings>().is_none() { self.put(Settings::default()) }
        let s = self.get_mut::<Settings>().unwrap();
        s.all.retain(|k| k.key.split('.').next() != Some(owner));
        s.all.extend(new);
    }
    pub fn settings(&self) -> &[Setting] { self.get::<Settings>().map_or(&[], |s| &s.all) }
    /// False: there is none of that name, or that is no number.
    pub fn set_setting(&mut self, key: &str, v: f64) -> bool {
        if !v.is_finite() { return false }
        if self.get::<Settings>().is_none() { self.put(Settings::default()) }
        let s = self.get_mut::<Settings>().unwrap();
        if let Some(k) = s.all.iter_mut().find(|k| k.key == key) {
            k.now = v.clamp(k.least, k.most);
            s.asked.push((key.into(), k.now));
            return true
        }
        let mut to = None;
        self.tuned(&mut |o| for r in o.rows() { if key.strip_prefix(o.id()).and_then(|k| k.strip_prefix('.')) == Some(r.key) { to = r.fit(v); if let Some(v) = to { o.set(r.key, v) } } });
        let Some(v) = to else { return false };
        self.get_mut::<Settings>().unwrap().turned.insert(key.into(), v);
        true
    }
    /// what a game has turned of `tuned`, by owner and row: whoever has a panel lays it under what the player turns there
    pub fn turned(&self) -> &BTreeMap<String, f64> { static NONE: BTreeMap<String, f64> = BTreeMap::new(); self.get::<Settings>().map_or(&NONE, |s| &s.turned) }
    /// all of that as it came
    pub fn turn_back(&mut self) {
        let was = self.get_mut::<Settings>().map(|s| std::mem::take(&mut s.turned)).unwrap_or_default();
        if !was.is_empty() { self.tuned(&mut |o| for r in o.rows() { if was.contains_key(&format!("{}.{}", o.id(), r.key)) { o.set(r.key, o.base(r)) } }) }
    }
    /// what was asked of this owner since it last looked: names without the owner's
    pub fn settings_asked(&mut self, owner: &str) -> Vec<(String, f64)> {
        let Some(s) = self.get_mut::<Settings>().filter(|s| !s.asked.is_empty()) else { return vec![] };
        let (his, rest) = std::mem::take(&mut s.asked).into_iter().partition(|a: &(String, f64)| a.0.split('.').next() == Some(owner));
        s.asked = rest;
        his.into_iter().filter_map(|(k, v)| Some((k.split_once('.')?.1.to_string(), v))).collect()
    }
    /// all of them, for a script
    pub fn say_settings(&mut self) -> Value {
        let mut all: serde_json::Map<_, _> = self.settings().iter().map(|s| (s.key.clone(), json!({ "name": s.name, "help": s.help, "least": s.least, "most": s.most, "step": s.step, "now": s.now }))).collect();
        self.tuned(&mut |o| for r in o.rows() { let [least, most, step] = o.span(r); all.insert(format!("{}.{}", o.id(), r.key), json!({ "name": r.name, "help": r.help, "least": least, "most": most, "step": step, "now": o.get(r.key) })); });
        all.into()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_is_asked_comes_to_its_owner_once() {
        let mut w = World::default();
        let one = |key: &str| Setting { key: key.into(), name: key.into(), help: String::new(), least: 0.0, most: 8.0, step: 1.0, now: 2.0 };
        assert!(!w.set_setting("rays.bounces", 3.0));
        w.offer_settings("rays", vec![one("rays.bounces")]);
        w.offer_settings("sound", vec![one("sound.loud")]);
        assert!(w.set_setting("rays.bounces", 99.0) && !w.set_setting("rays.none", 1.0) && !w.set_setting("sound.loud", f64::NAN));
        assert_eq!(w.say_settings()["rays.bounces"]["now"], 8.0);
        assert!(w.settings_asked("sound").is_empty());
        // and the engine's own numbers, until the game is over
        assert!(w.set_setting("fists.harm", 99.0) && !w.set_setting("fists.none", 1.0) && !w.set_setting("fists.harm", f64::NAN));
        assert_eq!((w.fists.rules.harm, w.say_settings()["fists.harm"]["now"].as_f64()), (4.0, Some(4.0)));
        w.turn_back();
        assert!(w.fists.rules.harm == 1.0 && w.turned().is_empty());
        assert_eq!((w.settings_asked("rays"), w.settings_asked("rays")), (vec![("bounces".into(), 8.0)], vec![]));
    }
}
