//! What the program round the engine lets others set: a renderer's quality, say. Whoever owns such a number puts it here
//! under its name, a game reads and turns it (`ask('settings')` of crates/script), and the owner takes what was asked for.
//! The engine knows none of them.
use crate::World;
use serde_json::{json, Value};

/// `key`: its owner and its name, as `rays.bounces`; `step`: 1 from 0 to 1 is a switch
#[derive(Clone, Debug, PartialEq)]
pub struct Setting { pub key: String, pub name: String, pub help: String, pub least: f64, pub most: f64, pub step: f64, pub now: f64 }
#[derive(Default)]
struct Settings { all: Vec<Setting>, asked: Vec<(String, f64)> }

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
        let Some(s) = self.get_mut::<Settings>() else { return false };
        let Some(k) = s.all.iter_mut().find(|k| k.key == key).filter(|_| v.is_finite()) else { return false };
        k.now = v.clamp(k.least, k.most);
        s.asked.push((key.into(), k.now));
        true
    }
    /// what was asked of this owner since it last looked: names without the owner's
    pub fn settings_asked(&mut self, owner: &str) -> Vec<(String, f64)> {
        let Some(s) = self.get_mut::<Settings>().filter(|s| !s.asked.is_empty()) else { return vec![] };
        let (his, rest) = std::mem::take(&mut s.asked).into_iter().partition(|a: &(String, f64)| a.0.split('.').next() == Some(owner));
        s.asked = rest;
        his.into_iter().filter_map(|(k, v)| Some((k.split_once('.')?.1.to_string(), v))).collect()
    }
    /// all of them, for a script
    pub fn say_settings(&self) -> Value { self.settings().iter().map(|s| (s.key.clone(), json!({ "name": s.name, "help": s.help, "least": s.least, "most": s.most, "step": s.step, "now": s.now }))).collect::<serde_json::Map<_, _>>().into() }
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
        assert_eq!((w.settings_asked("rays"), w.settings_asked("rays")), (vec![("bounces".into(), 8.0)], vec![]));
    }
}
