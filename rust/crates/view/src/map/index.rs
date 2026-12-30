//! What a map has for the map: which squares there are of which size, the ground's tiles for its sea, a map of one piece
//! cut up, and who made its data. Out of its manifest, once, away from the game.
use super::{cells::{self, cut, read_kind, Box4, Item}, credits::{credits, Credit}, find::{self, Named}, sea::Sea};
use piedmont_core::geo::Anchor;
use piedmont_engine::{files::breath, part::Json};
use serde_json::{Map, Value};
use std::{collections::{HashMap, HashSet}, sync::Arc};

/// squares of one size, in files `dir`/x_y.json
#[derive(Clone, Debug)]
pub struct Level { pub dir: String, pub side: f64, pub there: HashSet<(i32, i32)>, pub coarse: bool }
/// `levels`: the finest first; `whole`: what came with the manifest, by squares of `side`
pub struct Index { pub bbox: Box4, pub anchor: Anchor, pub levels: Vec<Level>, pub side: f64, pub whole: HashMap<(i32, i32), Vec<Arc<Item>>>, /** of a map of one piece: all of it, and what is seen of it from far off */ pub broad: Option<(Box4, Vec<Arc<Item>>)>, pub sea: Sea, pub credits: Vec<Credit>, /** what has a name in the manifest itself, for whoever looks for a place, who takes it */ pub names: Vec<Named> }

pub async fn read(bytes: &[u8]) -> Result<Index, String> {
    let mut j = Json { b: bytes, i: 0 };
    let (mut items, mut m, mut tiles, mut dir) = (vec![], Map::new(), vec![], String::new());
    j.want(b'{')?;
    while let Some(k) = j.key()? {
        match k.as_str() {
            "bbox" | "vt" | "frame" | "lidar" | "climate" | "nightSky" | "greenness" => { m.insert(k, j.value()?); }
            "geology" => { let g = j.pick(&["units"])?; m.insert(k, g); }
            "flora" => { let f = j.pick(&["evt", "canopy"])?; m.insert(k, f); }
            "spine" => { let s = j.pick(&["name", "ref", "ident", "coords", "elev_s", "segments"])?; items.extend(cells::spine(&s)) }
            "layers" if j.peek() == Some(b'{') => {
                j.want(b'{')?;
                while let Some(l) = j.key()? {
                    match l.as_str() {
                        "naip" => { let v = j.pick(&["file", "source"])?; m.insert(l, v); }
                        "outer" => { let v = j.pick(&["sources"])?; m.insert(l, v); }
                        "pyramid" if j.peek() == Some(b'{') => {
                            j.want(b'{')?;
                            while let Some(p) = j.key()? {
                                match p.as_str() {
                                    "dir" => dir = j.value()?.as_str().unwrap_or("pyr").into(),
                                    "list" if j.peek() == Some(b'[') => { j.want(b'[')?; while j.item()? { tiles.push(j.pick(&["z", "x", "y", "empty", "dem", "bare"])?); if tiles.len() % 64 == 0 { breath().await } } }
                                    _ => j.skip()?,
                                }
                            }
                        }
                        _ => j.skip()?,
                    }
                    breath().await;
                }
            }
            k => if !read_kind(&mut j, k, &mut items).await? { j.skip()? },
        }
        breath().await;
    }
    let m = Value::Object(m);
    let n = |v: &Value| v.as_f64().unwrap_or(0.0);
    let (a, vt) = (&m["frame"]["anchor"], &m["vt"]);
    let anchor = Anchor::new(n(&a["lon"]), n(&a["lat"]), n(&a["h"]));
    let side = vt["size_m"].as_f64().filter(|s| *s > 0.0).unwrap_or(1000.0);
    let list = |v: &Value| -> HashSet<(i32, i32)> { v.as_array().into_iter().flatten().map(|c| (n(&c["x"]) as i32, n(&c["y"]) as i32)).collect() };
    let mut levels = vec![];
    if let Some(dir) = vt["dir"].as_str() {
        levels.push(Level { dir: dir.into(), side, there: ["cells", "buildings", "branch"].iter().flat_map(|k| list(&vt[*k])).collect(), coarse: false });
        for (z, l) in vt["levels"].as_object().into_iter().flatten() { if let Some(side) = l["cell_m"].as_f64().filter(|s| *s > 0.0) { levels.push(Level { dir: format!("vt/{z}"), side, there: list(&l["tiles"]), coarse: true }) } }
        levels.sort_by(|a, b| a.side.total_cmp(&b.side));
    }
    let any = !items.is_empty() || !levels.is_empty();
    let sea = Sea::read(&dir, &tiles, &anchor);
    breath().await;
    let names = find::read(bytes).await.unwrap_or_default();
    let whole = cut(items, side).await;
    let broad = if levels.is_empty() { cells::broad(&whole, side).await } else { None };
    Ok(Index { names, broad, bbox: std::array::from_fn(|i| n(&m["bbox"][i])), anchor, side, sea, credits: credits(&m, any), whole, levels })
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Work;
    #[test]
    fn a_manifest_says_what_there_is() {
        let t = br#"{"slug": "x", "bbox": [-10, -20, 30, 40], "frame": {"kind": "enu", "anchor": {"lon": -76.5, "lat": 39, "h": 10}}, "layers": {"tiles": {"list": [1]}, "pyramid": {"dir": "pyr", "zmax": 14, "list": [{"z": 14, "x": 9421, "y": 4642, "dem": {"zmin": -1, "zscale": 0.01}}, {"z": 14, "x": 9422, "y": 4642, "dem": {"zmin": 20, "zscale": 0.01}}]}},
            "spine": {"ident": "MD 3", "coords": [[0, 0, 1], [10, 0, 1]], "segments": [{"tags": {"highway": "trunk"}}]}, "vt": {"size_m": 1000, "dir": "vt/0", "cells": [{"x": -1, "y": 2}], "levels": {"8": {"cell_m": 64000, "tiles": [{"x": 0, "y": 0}]}, "11": {"cell_m": 8000, "tiles": []}}}}"#.to_vec();
        let i = Work::new(None, move |_| async move { read(&t).await }).make(Ok(vec![])).finish().unwrap();
        assert_eq!((i.bbox, i.levels.iter().map(|l| l.side).collect::<Vec<_>>(), i.whole.len()), ([-10.0, -20.0, 30.0, 40.0], vec![1000.0, 8000.0, 64000.0], 1));
        assert!(i.levels[0].there.contains(&(-1, 2)) && i.sea.tiles.len() == 1 && i.credits[0].line.contains("OpenStreetMap"));
        // (so that whoever looks for a place does not read the manifest again)
        assert_eq!(i.names.iter().map(|n| n.name.as_str()).collect::<Vec<_>>(), ["MD 3"]);
    }
}
