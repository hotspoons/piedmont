//! All stunts by rule of a whole map, before anybody has been there: the map on the screen shows them, so that they can be
//! found. Where there is room for one is known only from the files of the ground there (is it even, wet, a wood?), so
//! somebody has to go through all of them once. That is `survey`; it asks `judge`, as `by_rule` does for whoever comes by,
//! and what it finds is a small file beside the map's others, `FILE` (`crates/os/examples/stunts-by-rule.rs` writes it).
//! It is not the stunts.json next to the map, which people have made.
use super::{rule::{self, Rule, Spot}, Fixture};
use crate::site::{Budget, Site};
use serde_json::{json, Value};
pub use rule::VERSION;

/// under the map's `web` directory
pub const FILE: &str = "stunts-by-rule.json";
const FORMAT: &str = "piedmont-stunts-by-rule-1";

/// Is a place good for one? None: what has to be known of it is not here yet. `here`: where others are on the same square, and how far they reach.
pub(super) fn judge(site: &Site, s: &Spot, here: &[([f64; 2], f64)]) -> Option<bool> {
    // (coarse ground is some decimetres off, and what it says would depend on where somebody came from)
    if !s.feet.iter().all(|p| site.whole(p[0], p[1])) { return None }
    let even = rule::even(s, |x, z| site.ground(x, z))?;
    // (`look_over` has left out what is in a pond or by a stream: only the sea is still asked for)
    if !s.lies && !site.woods_known(s.at[0], s.at[1], WOODS) { return None }
    Some(even && here.iter().all(|(p, r)| (p[0] - s.at[0]).hypot(p[1] + s.at[1]) >= r + rule::reach(s.made["piece"].as_str().unwrap_or_default())) && s.feet.iter().all(|p| site.water(p[0], p[1]).is_none()) && (s.lies || site.wooded(s.at[0], s.at[1], WOODS) <= 0.4))
}
/// m about a loop where most of the ground may not be under trees
const WOODS: f64 = 45.0;
/// Goes over a whole map, square by square, and waits for its files: for a thread or a program of its own, with a map
/// nobody plays on. `go_on` is asked before each square and told how many there are; false ends it, and there is no list.
pub fn survey(site: &mut Site, mut go_on: impl FnMut(usize, usize) -> bool) -> Option<Vec<Value>> {
    // (only the ground close by, and no traffic)
    site.allow(Budget { here: 1, card: 1 });
    site.streets = false;
    let (rule, wide, all) = (Rule::default(), site.square(), site.squares());
    let mut out = vec![];
    for (n, k) in all.iter().enumerate() {
        if !go_on(n, all.len()) { return None }
        site.settle((f64::from(k.0) + 0.5) * wide, -(f64::from(k.1) + 0.5) * wide);
        let (mut here, mut had) = (vec![], [0; 2]);
        for s in site.spots_of(*k) {
            let kind = usize::from(!s.lies);
            if had[kind] >= rule.most[kind] { continue }
            match judge(site, &s, &here) { None => break, Some(false) => {} Some(true) => if let Some(f) = Fixture::read(&s.made) { had[kind] += 1; here.push((f.at, rule::reach(&f.piece))); out.push(s.made) } }
        }
    }
    Some(out)
}
/// The same number for the same manifest on every machine (FNV-1a), which is what a list says it is of. tools/pack-map.py has it too.
pub fn mark(manifest: &str) -> String { format!("{:016x}", manifest.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3))) }
/// `FILE` as text, for the map with this manifest
pub fn write(list: &[Value], manifest: &str) -> String { json!({ "format": FORMAT, "rule": rule::VERSION, "map": mark(manifest), "fixtures": list }).to_string() }
/// what it says, or why it is not to be used
pub fn read(text: &[u8], mark: &str) -> Result<Vec<Fixture>, String> {
    let v: Value = serde_json::from_slice(text).map_err(|e| e.to_string())?;
    if v["format"] != FORMAT { return Err("it is no list of stunts by rule".into()) }
    if v["rule"] != rule::VERSION { return Err(format!("it is by rule {}, and this is {}", v["rule"], rule::VERSION)) }
    if v["map"] != mark { return Err("it is of the map as it was before".into()) }
    let all = v["fixtures"].as_array().ok_or("it has no list")?;
    all.iter().map(|f| Fixture::read(f).filter(|f| f.id.starts_with(super::RULED) && super::size(&f.piece).is_some()).ok_or_else(|| format!("{f} is none"))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_list_is_of_one_map_and_one_rule() {
        let f = json!({ "id": "rule10_20", "name": "Jump", "piece": "jump", "at": [10, 20], "yaw_deg": 0, "style": "stuntin", "lies": true });
        let text = write(&[f], "{\"slug\":\"a\"}");
        let read = |t: &str, m: &str| read(t.as_bytes(), &mark(m));
        let got = read(&text, "{\"slug\":\"a\"}").unwrap();
        assert_eq!((got.len(), got[0].at, got[0].lies), (1, [10.0, 20.0], true));
        // stale: another bake of the map, or another rule; and what is no such list, or is made up
        assert!(read(&text, "{\"slug\":\"a\" }").unwrap_err().contains("before"));
        assert!(read(&text.replace(&format!("\"rule\":{}", rule::VERSION), "\"rule\":0"), "{\"slug\":\"a\"}").unwrap_err().contains("rule 0"));
        assert!(read("{\"fixtures\":[]}", "").is_err() && read("<html>", "").is_err() && read(&text.replace("rule10_20", "mine"), "{\"slug\":\"a\"}").is_err());
        // (the number is the one tools/pack-map.py writes)
        assert_eq!(mark(""), "cbf29ce484222325");
        assert_eq!(mark("a"), "af63dc4c8601ec8c");
    }
}
