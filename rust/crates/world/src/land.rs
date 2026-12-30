//! What lies on a tile: positions in tables, and the facts of each thing as a short JSON object.
use crate::{exists, facts, kind_of, table::{ranges, write, Col, Tables}, Id, FAR, LAND, MAP};
use serde_json::{Map, Value};
use std::collections::HashMap;

pub const ROAD: u8 = 1;
pub const BUILDING: u8 = 7;
pub const POND: u8 = 11;
pub const JUNCTION: u8 = 19;
const THINGS: usize = 200_000;
const POINTS: usize = 2_000_000;
const TEXT: usize = 16 << 20;
const FACTS: usize = 256 << 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role { Line, Ring, Hole, Places }
const ROLES: [Role; 4] = [Role::Line, Role::Ring, Role::Hole, Role::Places];
/// steps east and south of the tile's north-west corner, and centimetres. `cut`: the side from here to the next point was made by the cut at the edge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Point { pub u: i32, pub v: i32, pub h: i32, pub cut: bool }
#[derive(Clone, Debug, PartialEq)]
pub struct Part { pub role: Role, pub points: Vec<Point> }
#[derive(Clone, Debug, PartialEq)]
pub struct Thing { pub kind: u8, /** this tile builds it */ pub builds: bool, pub id: String, pub facts: Map<String, Value>, pub parts: Vec<Part> }
impl Thing {
    /// where along its way a line begins and ends, m
    pub fn s(&self) -> Option<[f64; 2]> { let s = self.facts.get("s")?; Some([s.get(0)?.as_f64()?, s.get(1)?.as_f64()?]) }
    fn check(&self) -> Result<(), String> { let k = facts::kind_of(self.kind).ok_or("a kind that is not known")?; facts::check(k, self).map_err(|e| format!("{} {}: {e}", k.name, self.id)) }
    /// what puts two pieces of one line in order where it is not said how far along they are
    fn first(&self) -> Option<(i32, i32)> { self.parts.first()?.points.first().map(|p| (p.u, p.v)) }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Land { pub of: Id, /** facts of the tile */ pub about: Map<String, Value>, pub things: Vec<Thing>, /** things of a kind that is not known, which were left out when it was read */ pub out: Vec<String> }

#[derive(Default)]
struct Texts { at: Vec<u32>, all: Vec<u8>, seen: HashMap<String, u32> }
impl Texts {
    fn put(&mut self, s: String) -> u32 {
        if let Some(i) = self.seen.get(&s) { return *i }
        let i = self.at.len() as u32;
        self.at.push(self.all.len() as u32);
        self.all.extend(s.as_bytes());
        self.seen.insert(s, i);
        i
    }
}
fn most(of: Id) -> Result<u32, String> {
    let k = if of.0 == 14 { LAND } else if of.0 <= 12 { MAP } else { return Err(format!("nothing lies on level {}", of.0)) };
    if !exists(of) { return Err(format!("there is no {of:?}")) }
    Ok(kind_of(k).expect("it is one").raw)
}
impl Land {
    pub fn new(of: Id) -> Land { Land { of, about: Map::new(), things: vec![], out: vec![] } }
    /// Puts its things in order first. Not packed.
    pub fn write(&mut self) -> Result<Vec<u8>, String> { self.things.iter().try_for_each(Thing::check)?; self.write_as_it_is() }
    /// The same with things that no reader takes, for tests.
    #[doc(hidden)]
    pub fn write_as_it_is(&mut self) -> Result<Vec<u8>, String> {
        let most = most(self.of)?;
        self.things.sort_by(|a, b| (a.kind, &a.id).cmp(&(b.kind, &b.id)).then(a.s().map_or(0.0, |s| s[0]).total_cmp(&b.s().map_or(0.0, |s| s[0]))).then(a.first().cmp(&b.first())));
        let mut texts = Texts::default();
        texts.put(String::new());
        let json = |m: &Map<String, Value>| serde_json::to_string(m).map_err(|e| e.to_string());
        let about = texts.put(json(&self.about)?);
        let (mut id, mut said, mut part, mut role, mut point) = (vec![], vec![], vec![0u32], vec![], vec![0u32]);
        let mut p: Vec<Point> = vec![];
        for t in &self.things {
            let f = json(&t.facts)?;
            if f.len() > FACTS { return Err(format!("{} {}: its facts are too long", t.kind, t.id)) }
            id.push(texts.put(t.id.clone()));
            said.push(texts.put(f));
            for q in &t.parts { role.push(ROLES.iter().position(|r| *r == q.role).expect("it is one") as u8); p.extend(&q.points); point.push(p.len() as u32) }
            part.push(role.len() as u32);
        }
        texts.at.push(texts.all.len() as u32);
        if self.things.len() > THINGS || p.len() > POINTS || texts.all.len() > TEXT { return Err("there is too much on it".into()) }
        if let Some(p) = p.iter().find(|p| far(p.u) || far(p.v)) { return Err(format!("{p:?} is too far off")) }
        let b = write(&[
            ("land", Col::U32(vec![self.of.0, self.of.1, self.of.2])),
            ("text", Col::U8(texts.all)),
            ("text_at", Col::U32(texts.at)),
            ("about", Col::U32(vec![about])),
            ("thing_kind", Col::U8(self.things.iter().map(|t| t.kind).collect())),
            ("thing_flags", Col::U8(self.things.iter().map(|t| u8::from(t.builds)).collect())),
            ("thing_id", Col::U32(id)),
            ("thing_facts", Col::U32(said)),
            ("thing_part", Col::U32(part)),
            ("part_role", Col::U8(role)),
            ("part_point", Col::U32(point)),
            ("point_u", Col::I32(p.iter().map(|p| p.u).collect())),
            ("point_v", Col::I32(p.iter().map(|p| p.v).collect())),
            ("point_h", Col::I32(p.iter().map(|p| p.h).collect())),
            ("point_cut", Col::U8(p.iter().map(|p| u8::from(p.cut)).collect())),
        ]);
        if b.len() > most as usize { return Err(format!("{} bytes are too many", b.len())) }
        Ok(b)
    }
    /// `of`: the tile it was asked for
    pub fn read(bytes: Vec<u8>, of: Id) -> Result<Land, String> {
        let t = Tables::read(bytes, most(of)?)?;
        if t.u32("land")? != [of.0, of.1, of.2] { return Err(format!("it is not that of {of:?}")) }
        let text = std::str::from_utf8(t.u8("text")?).map_err(|e| e.to_string())?;
        let text_at = t.u32("text_at")?;
        ranges("text_at", &text_at, text_at.len().saturating_sub(1), text.len())?;
        if text.len() > TEXT || text_at.len() < 2 || text_at[1] != 0 { return Err("its strings are wrong".into()) }
        // (a place between two bytes of one letter is none)
        let word = |i: u32| text_at.get(i as usize..i as usize + 2).and_then(|w| text.get(w[0] as usize..w[1] as usize)).ok_or_else(|| format!("string {i}"));
        let (kind, flags, id, said, part) = (t.u8("thing_kind")?, t.u8("thing_flags")?, t.u32("thing_id")?, t.u32("thing_facts")?, t.u32("thing_part")?);
        let (role, point) = (t.u8("part_role")?, t.u32("part_point")?);
        let (u, v, h) = (t.i32("point_u")?, t.i32("point_v")?, t.i32("point_h")?);
        let cut = if t.has("point_cut") { t.u8("point_cut")? } else { &[] };
        let (n, m) = (kind.len(), u.len());
        if n > THINGS || m > POINTS { return Err("there is too much on it".into()) }
        if [flags.len(), id.len(), said.len()] != [n; 3] || [v.len(), h.len()] != [m; 2] || !(cut.is_empty() || cut.len() == m) { return Err("its tables are not as long as each other".into()) }
        ranges("thing_part", &part, n, role.len())?;
        ranges("part_point", &point, role.len(), m)?;
        if u.iter().chain(&v).any(|c| far(*c)) { return Err("a point is too far off".into()) }
        let object = |s: &str| -> Result<Map<String, Value>, String> { if s.len() > FACTS { return Err("its facts are too long".into()) } serde_json::from_str(s).map_err(|e| e.to_string()) };
        let about = t.u32("about")?;
        let about = object(word(*about.first().ok_or("about is empty")?)?).map_err(|e| format!("about: {e}"))?;
        let mut l = Land { about, ..Land::new(of) };
        for i in 0..n {
            let (id, said) = (word(id[i])?, word(said[i])?);
            // (a kind that came later is no reason to stop; anything else that is wrong is)
            let Some(k) = facts::kind_of(kind[i]) else { l.out.push(format!("{} {id}: a kind that is not known", kind[i])); continue };
            let parts = (part[i] as usize..part[i + 1] as usize).map(|k| Some(Part { role: *ROLES.get(usize::from(role[k]))?, points: (point[k] as usize..point[k + 1] as usize).map(|q| Point { u: u[q], v: v[q], h: h[q], cut: cut.get(q).is_some_and(|c| c & 1 > 0) }).collect() })).collect::<Option<Vec<_>>>();
            let name = |e: String| format!("{} {id}: {e}", k.name);
            let t = Thing { kind: k.n, builds: flags[i] & 1 > 0, id: id.into(), facts: object(said).map_err(name)?, parts: parts.ok_or_else(|| name("a part that is no line, ring or place".into()))? };
            t.check()?;
            l.things.push(t)
        }
        Ok(l)
    }
}
fn far(c: i32) -> bool { !(-FAR..=FAR).contains(&c) }

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn facts(v: Value) -> Map<String, Value> { v.as_object().unwrap().clone() }
    fn at(u: i32, v: i32) -> Point { Point { u, v, h: 1234, cut: u == 0 } }
    fn some() -> Land {
        let mut l = Land::new((14, 12800, 4650));
        l.about = facts(json!({ "sources": { "osm": "2026-12-01" } }));
        let t = |kind, id: &str, f, role, points: Vec<Point>| Thing { kind, builds: true, id: id.into(), facts: facts(f), parts: vec![Part { role, points }] };
        let road = |from: f64, to: f64| json!({ "name": "Čapek Road", "highway": "residential", "s": [from, to], "of": [0.0, 90.0], "way_m": 90.0, "next_m": [null, null], "kerb": false });
        l.things = vec![
            t(ROAD, "r1/1/2", road(40.0, 90.0), Role::Line, vec![at(50, 0), at(90, 9)]),
            t(ROAD, "r1/1/2", road(0.0, 40.0), Role::Line, vec![at(0, 0), at(50, 0)]),
            t(JUNCTION, "x2", json!({ "nodes": [2], "control": "stop", "approaches": [{ "at": 1, "road": "r1/1/2", "s": 90.0, "sgn": 1, "bearing": 90, "stop": true }] }), Role::Places, vec![at(90, 9), at(80, 9)]),
        ];
        let mut b = t(BUILDING, "b3", json!({ "area_m2": 40, "height_m": 6, "tags": {} }), Role::Ring, vec![at(0, 0), at(9, 0), at(9, 9)]);
        b.parts.push(Part { role: Role::Hole, points: vec![at(1, 1), at(2, 1), at(2, 2)] });
        l.things.push(b);
        l
    }
    #[test]
    fn what_lies_there_comes_back_in_order() {
        let mut l = some();
        let b = l.write().unwrap();
        assert_eq!((l.things[0].s(), l.things[2].kind), (Some([0.0, 40.0]), BUILDING));
        assert_eq!(Land::read(crate::table::pack(&b), l.of).unwrap(), l);
        assert!(Land::read(b, (14, 12801, 4650)).is_err());
    }
    #[test]
    fn a_kind_that_came_later_is_left_out_and_what_is_wrong_is_named() {
        // (the writer refuses them, so they are made wrong in the file)
        let mut l = some();
        let b = l.write().unwrap();
        let t = Tables::read(b.clone(), 1 << 20).unwrap();
        let find = |what: &[u8]| b.windows(what.len()).position(|w| w == what).unwrap();
        let with = |i: usize, v: u8| { let mut c = b.clone(); c[i] = v; Land::read(c, l.of) };
        let r = with(find(t.u8("thing_kind").unwrap()), 99).unwrap();
        assert_eq!((r.things.len(), r.out.len()), (3, 1), "{:?}", r.out);
        assert_eq!(with(find(b"\"at\":1") + 5, b'7').unwrap_err(), "junction x2: approaches[0].at is none of its points");
        assert_eq!(with(find(b"\"kerb\"") + 1, b'x').unwrap_err(), "road r1/1/2: kerb is missing");
        assert!(with(find(b"{\"area_m2\""), b'x').unwrap_err().starts_with("building b3: "));
        for f in [|t: &mut Thing| t.parts[0].points.truncate(1), |t: &mut Thing| t.kind = 0, |t: &mut Thing| t.parts.clear(), |t: &mut Thing| t.parts[0].points[0].u = FAR + 1, |t: &mut Thing| { t.facts.insert("lanes".into(), json!(1_000_000_000)); }] { let mut l = some(); f(&mut l.things[0]); assert!(l.write().is_err()) }
    }
    #[test]
    fn no_byte_makes_the_reader_fall() {
        let mut l = some();
        let b = l.write().unwrap();
        for i in 0..b.len() { for v in [0, 1, 0x7f, 0xff] { let mut c = b.clone(); c[i] = v; let _ = Land::read(c, l.of); } }
        for n in 0..b.len() { assert!(Land::read(b[..n].to_vec(), l.of).is_err()) }
    }
}
