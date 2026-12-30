//! `world.json`: what a world is, and its tiles down to level 4.
use crate::{exists, hex, kind_of, parent, unhex, File, Id, Tile, KINDS};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

pub const FORMAT: &str = "piedmont-world-1";
/// While the format is a draft every world needs this word, so that none is read by a game that knows another draft.
pub const DRAFT: &str = "draft-1";
const MOST: usize = 1 << 20;
const FINEST: u32 = 4;
#[derive(Clone, Debug, PartialEq)]
pub struct Root { pub tiles: BTreeMap<Id, Tile>, /** all of it, for whoever wants its starts, layers and credits */ pub json: Value }
/// `z/x_y`, and no other way to write the same
fn tile(k: &str) -> Option<Id> {
    let (z, p) = k.split_once('/')?;
    let (x, y) = p.split_once('_')?;
    let id = (z.parse().ok()?, x.parse().ok()?, y.parse().ok()?);
    (id.0 <= FINEST && exists(id) && key(id) == k).then_some(id)
}
fn key((z, x, y): Id) -> String { format!("{z}/{x}_{y}") }
impl Root {
    /// `knows`: the words of `needs` that whoever asks can do
    pub fn read(bytes: &[u8], knows: &[&str]) -> Result<Root, String> {
        if bytes.len() > MOST { return Err(format!("{} bytes are too many", bytes.len())) }
        let j: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        if j["format"] != FORMAT { return Err(format!("its format is {}", j["format"])) }
        for n in j["needs"].as_array().ok_or("it does not say what it needs")? { if !n.as_str().is_some_and(|n| knows.contains(&n)) { return Err(format!("it needs {n}")) } }
        let mut tiles = BTreeMap::new();
        for (k, v) in j["tiles"].as_object().ok_or("it has no tiles")? {
            let id = tile(k).ok_or_else(|| format!("a tile {k:?}"))?;
            let whole = |k: &str| match &v[k] { Value::Null => Ok(0), n => n.as_i64().ok_or_else(|| format!("{id:?}: {k}")) };
            let low = |k: &str| i32::try_from(whole(k)?).map_err(|e| e.to_string());
            let step = |k: &str| u32::try_from(whole(k)?).map_err(|e| e.to_string());
            let mut files = vec![];
            for (name, f) in v["files"].as_object().into_iter().flatten() {
                // (a kind of file that came later is no reason to stop)
                let Some(kind) = KINDS.iter().find(|k| k.name == name) else { continue };
                let hash = f[0].as_str().and_then(unhex).ok_or_else(|| format!("{id:?}: the hash of {name}"))?;
                files.push(File { kind: kind.n, bytes: f[1].as_u64().and_then(|n| n.try_into().ok()).ok_or_else(|| format!("{id:?}: the length of {name}"))?, hash })
            }
            files.sort_by_key(|f| f.kind);
            let t = Tile { flags: whole("flags")? as u8, low: low("low")?, step: step("step")?, bare: (low("bare_low")?, step("bare_step")?), files };
            t.check(id.0).map_err(|e| format!("{id:?}: {e}"))?;
            tiles.insert(id, t);
        }
        if let Some(id) = tiles.keys().find(|id| parent(**id).is_some_and(|p| !tiles.contains_key(&p))) { return Err(format!("{id:?} hangs on nothing")) }
        Ok(Root { tiles, json: j })
    }
    /// `more`: its starts, layers, credits and what else it says
    pub fn write(tiles: &BTreeMap<Id, Tile>, more: Map<String, Value>) -> Result<Vec<u8>, String> {
        let mut all = Map::new();
        for (id, t) in tiles {
            let files: Map<String, Value> = t.files.iter().filter_map(|f| Some((kind_of(f.kind)?.name.to_string(), json!([hex(&f.hash), f.bytes])))).collect();
            let mut v = json!({ "low": t.low, "step": t.step, "flags": t.flags, "files": files });
            if t.bare.1 > 0 { v["bare_low"] = json!(t.bare.0); v["bare_step"] = json!(t.bare.1) }
            all.insert(key(*id), v);
        }
        let mut j = Map::from_iter([("format".to_string(), json!(FORMAT)), ("needs".to_string(), json!([DRAFT]))]);
        j.extend(more);
        j.insert("tiles".into(), Value::Object(all));
        let mut b = serde_json::to_vec_pretty(&j).map_err(|e| e.to_string())?;
        b.push(b'\n');
        Root::read(&b, &j["needs"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>())?;
        Ok(b)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::GROUND;
    #[test]
    fn a_root_says_what_it_needs_and_is_refused_where_it_is_wrong() {
        let tiles = BTreeMap::from([((0, 0, 0), Tile { low: -5, step: 10_000, bare: (-9, 10_000), files: vec![File::of(GROUND, b"g")], ..Tile::default() }), ((1, 1, 0), Tile::default())]);
        let b = Root::write(&tiles, Map::from_iter([("needs".to_string(), json!(["wings"]))])).unwrap();
        assert_eq!(Root::read(&b, &["wings"]).unwrap().tiles, tiles);
        assert!(Root::read(&b, &[]).unwrap_err().contains("wings"));
        let no = |f: &dyn Fn(&mut Value)| { let mut j: Value = serde_json::from_slice(&b).unwrap(); f(&mut j); assert!(Root::read(j.to_string().as_bytes(), &["wings"]).is_err(), "{j}") };
        no(&|j| j["format"] = json!("piedmont-world-2"));
        no(&|j| j["needs"] = Value::Null);
        no(&|j| j["tiles"] = json!([]));
        for k in ["5/0_0", "0/2_0", "00/0_0", "0/+1_0", "1", "2/0_0"] { no(&|j| j["tiles"][k] = json!({})) }
        for (k, v) in [("low", json!(1e12)), ("low", json!("x")), ("step", json!(-1)), ("step", json!(0)), ("files", json!({ "ground": ["../../etc/passwd0000000", 1] })), ("files", json!({ "ground": ["0123456789abcdef01234567", 1u64 << 40] }))] { no(&|j| j["tiles"]["0/0_0"][k] = v.clone()) }
        assert!(Root::read(&vec![b' '; MOST + 1], &[]).is_err());
    }
}
