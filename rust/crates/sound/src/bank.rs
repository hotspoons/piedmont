//! The sound bank: which clip plays for what (`game/audio/soundbank.ts`). `public/sounds/bank.json` is a map of slot to
//! clips, and a vehicle's document may put others in place of any slot (`sounds`).
use serde_json::Value;
use std::{collections::HashMap, sync::Arc};

/// whose volume a slot is under
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Family { World, Weather, Vehicles, Weapons }
/// slot and family of every slot the game knows, out of `game/audio/slots.ts` (`tools/sound-fixtures.mjs` writes it)
const SLOTS: &str = include_str!("slots.txt");
pub fn slots() -> impl Iterator<Item = (&'static str, Family)> {
    SLOTS.lines().filter_map(|l| l.split_once(' ')).map(|(s, f)| (s, match f { "weather" => Family::Weather, "vehicles" => Family::Vehicles, "weapons" => Family::Weapons, _ => Family::World }))
}
/// a slot nobody knows is the world's
pub fn family(slot: &str) -> Family { slots().find(|s| s.0 == slot).map_or(Family::World, |s| s.1) }

#[derive(Clone, Debug, PartialEq)]
pub struct Clip { /** under `sounds/`, without its ending */ pub file: Arc<str>, /** seconds */ pub s: f64, /** it was set by measuring its loudness */ pub measured: bool, /** in a slot of levels, which one this is a take of */ pub level: Option<i64> }
struct Slot { round: bool, ordered: bool, cycle: bool, first: usize, clips: Vec<Clip> }
/// a document's own sounds: slot to entries. No entries is silence for that slot
pub type Own = Option<Arc<HashMap<String, Vec<String>>>>;
/// what a vehicle's document says of the slots, and of its horn
pub fn own(def: &Value) -> Own {
    let s = &def["sounds"];
    let mut m: HashMap<String, Vec<String>> = s["slots"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_array()?.iter().filter_map(|e| Some(e.as_str()?.to_string())).collect()))).collect();
    if let Some(h) = s["horn"].as_str() { for k in ["horn.car", "horn.truck", "horn.boat", "bell.bicycle"] { m.entry(k.into()).or_insert_with(|| vec![h.into()]); } }
    (!m.is_empty()).then(|| Arc::new(m))
}

pub struct Bank { /** what the world has in place of the bank's, for whatever has nothing of its own */ pub world: Own, slots: HashMap<String, Slot>, last: HashMap<String, Arc<str>> }
impl Bank {
    pub fn read(text: &str) -> Result<Bank, String> {
        let v: Value = serde_json::from_str(text).map_err(|e| format!("the sound bank: {e}"))?;
        let clip = |c: &Value| Some(Clip { file: bare(c["file"].as_str()?).into(), s: c["s"].as_f64().unwrap_or(0.0), measured: c["lufs"].is_number(), level: c["level"].as_i64() });
        let slots: HashMap<_, _> = v["slots"].as_object().ok_or("the sound bank has no slots")?.iter().map(|(k, s)| (k.clone(), Slot { round: s["loop"] == true, ordered: s["ordered"] == true, cycle: s["cycle"] == true, first: s["first"].as_u64().map_or(usize::MAX, |n| n as usize), clips: s["clips"].as_array().into_iter().flatten().filter_map(clip).collect() })).collect();
        Ok(Bank { world: None, slots, last: HashMap::new() })
    }
    pub fn has(&self, slot: &str) -> bool { self.slots.get(slot).is_some_and(|s| !s.clips.is_empty()) }
    pub fn round(&self, slot: &str) -> bool { self.slots.get(slot).is_some_and(|s| s.round) }
    /// every file of the bank
    pub fn files(&self) -> impl Iterator<Item = &Clip> { self.slots.values().flat_map(|s| &s.clips) }
    /// the clips of a slot: the document's, where it says anything of it, or the world's, or the bank's
    pub fn resolve(&self, slot: &str, own: &Own, depth: u32) -> Vec<Clip> { self.among(slot, &[own, &self.world], depth) }
    /// `lists`: whose word counts, the first one first
    fn among(&self, slot: &str, lists: &[&Own], depth: u32) -> Vec<Clip> {
        for (i, l) in lists.iter().enumerate() {
            let Some(e) = l.as_ref().and_then(|o| o.get(slot)) else { continue };
            // (a slot that names itself means the next list out: a truck's own horn is the world's, or the bank's)
            return e.iter().flat_map(|e| self.entry(e, if e.strip_prefix("slot:") == Some(slot) { &lists[i + 1..] } else { lists }, depth)).collect();
        }
        self.slots.get(slot).map_or(vec![], |s| s.clips.iter().take(s.first).cloned().collect())
    }
    fn entry(&self, e: &str, lists: &[&Own], depth: u32) -> Vec<Clip> {
        if let Some(s) = e.strip_prefix("slot:") { return if depth > 3 { vec![] } else { self.among(s, lists, depth + 1) } }
        // (a file of somebody's own, on a server or by its address: this engine has none of those yet, and it is silent)
        self.files().find(|c| &*c.file == bare(e)).map(|c| Clip { level: None, ..c.clone() }).into_iter().collect()
    }
    /// one clip for what is heard once, and not the one that was heard last
    pub fn pick(&mut self, slot: &str, own: &Own, rnd: &mut dyn FnMut() -> f64) -> Option<Clip> {
        let clips = self.resolve(slot, own, 0);
        if clips.len() < 2 { return clips.into_iter().next() }
        let n = clips.len();
        let was = self.last.get(slot).and_then(|l| clips.iter().position(|c| c.file == *l));
        let some = |r: f64, n: usize| ((r * n as f64) as usize).min(n - 1);
        let i = if self.slots.get(slot).is_some_and(|s| s.cycle) { was.map_or(0, |i| (i + 1) % n) } else {
            let i = some(rnd(), n);
            if Some(i) == was { (i + 1 + some(rnd(), n - 1)) % n } else { i }
        };
        self.last.insert(slot.into(), clips[i].file.clone());
        clips.into_iter().nth(i)
    }
    /// what a loop plays now: one take of every level, lightest first, or one clip of a slot without
    pub fn round_of(&mut self, slot: &str, own: &Own, rnd: &mut dyn FnMut() -> f64) -> Vec<Clip> {
        if !self.slots.get(slot).is_some_and(|s| s.ordered) { return self.pick(slot, own, rnd).into_iter().collect() }
        let mut levels: std::collections::BTreeMap<i64, Vec<Clip>> = Default::default();
        for (i, c) in self.resolve(slot, own, 0).into_iter().enumerate() { levels.entry(c.level.unwrap_or(1000 + i as i64)).or_default().push(c) }
        levels.into_values().filter_map(|mut l| { let i = ((rnd() * l.len() as f64) as usize).min(l.len() - 1); Some(l.swap_remove(i)) }).collect()
    }
}
fn bare(f: &str) -> &str { f.trim_end_matches(".ogg").trim_end_matches(".mp3") }

/// what a blow of so many N s sounds like: the slot, how loud, and whether glass goes with it
pub fn crash(peak: f64) -> Option<(&'static str, f64, bool)> {
    const LIGHT: f64 = 1200.0;
    const HEAVY: f64 = 6000.0;
    if peak.is_nan() || peak < LIGHT * 0.35 { return None }
    if peak < LIGHT { return Some(("crash.light", 0.5 + 0.5 * (peak / LIGHT), false)) }
    if peak < HEAVY { return Some(("crash.medium", 0.8 + 0.2 * ((peak - LIGHT) / (HEAVY - LIGHT)), false)) }
    Some(("crash.heavy", 1.0, peak > HEAVY * 1.5))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn bank() -> Bank { Bank::read(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../apps/game/public/sounds/bank.json")).unwrap()).unwrap() }
    #[test]
    fn every_slot_has_a_clip() { let b = bank(); assert!(slots().count() > 120); for (s, _) in slots() { assert!(b.has(s), "{s}") } }
    #[test]
    fn never_the_same_twice() {
        let mut b = bank();
        let mut n = 0.0;
        let mut r = || { n = (n + 0.37) % 1.0; n };
        let mut was = None;
        for _ in 0..50 { let c = b.pick("crash.medium", &None, &mut r).unwrap().file; assert_ne!(Some(&c), was.as_ref()); was = Some(c) }
        let guns: Vec<_> = (0..4).map(|_| b.pick("gun.fire", &None, &mut r).unwrap().file).collect();
        assert!(guns[0] == guns[3] && guns[0] != guns[1] && guns[1] != guns[2]);
        assert_eq!(b.round_of("tire.squeal.loop", &None, &mut r).iter().map(|c| c.level.unwrap()).collect::<Vec<_>>(), [0, 1, 2]);
    }
    #[test]
    fn a_document_has_its_own() {
        let mut b = bank();
        let o = own(&serde_json::json!({ "sounds": { "engine": "x", "horn": "slot:horn.truck", "slots": { "tire.skid": [], "gun.fire": ["crash-light/none"] } } }));
        let truck = b.resolve("horn.truck", &None, 0);
        assert!(!truck.is_empty() && ["horn.car", "horn.truck"].iter().all(|s| b.resolve(s, &o, 0) == truck));
        let one = own(&serde_json::json!({ "sounds": { "horn": &*truck[0].file } }));
        assert_eq!(b.resolve("horn.car", &one, 0), [Clip { level: None, ..truck[0].clone() }]);
        assert!(b.pick("tire.skid", &o, &mut || 0.0).is_none() && b.resolve("gun.fire", &o, 0).is_empty());
        assert!(own(&serde_json::json!({ "sounds": { "engine": "x" } })).is_none());
    }
    #[test]
    fn one_that_names_itself_is_the_next_ones() {
        let mut b = bank();
        let list = |v: Value| own(&serde_json::json!({ "sounds": { "slots": v } }));
        let itself = list(serde_json::json!({ "gun.fire": ["slot:gun.fire"] }));
        assert_eq!(b.resolve("gun.fire", &itself, 0), b.resolve("gun.fire", &None, 0));
        b.world = list(serde_json::json!({ "gun.fire": ["slot:gun.fire.shotgun"] }));
        assert_eq!(b.resolve("gun.fire", &itself, 0), b.resolve("gun.fire.shotgun", &None, 0));
        // two that name each other never end, and are silent
        assert!(b.resolve("gun.fire", &list(serde_json::json!({ "gun.fire": ["slot:horn.car"], "horn.car": ["slot:gun.fire"] })), 0).is_empty());
    }
    #[test]
    fn blows() { assert_eq!(crash(300.0), None); assert_eq!(crash(1200.0).unwrap().0, "crash.medium"); assert!(crash(9500.0).unwrap().2) }
}
