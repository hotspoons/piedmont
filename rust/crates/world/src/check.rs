//! What a writer looks at before it publishes (docs/dev/world-tables.md, section 10).
use crate::{block::Block, ground::{Edge, Ground, Side, APART}, land::{Land, Role}, root::Root, File, Id, GROUND, INDEX, LAND, SIDE};
use std::collections::BTreeMap;

#[derive(Debug, Default)]
pub struct Found { /** tiles, files, and the ends of lines at an edge that go on beyond it */ pub tiles: usize, pub files: usize, pub joined: usize, /** ends where the world has nothing beyond */ pub open: usize, /** sides that two grounds have in common */ pub sides: usize, /** what is wrong */ pub wrong: Vec<String> }
/// where a line of a kind and an id touches an edge, in steps over the whole earth
type End = (u8, String, i64, i64);

/// `get`: a file of the world by its name
pub fn check(get: &dyn Fn(&str) -> Result<Vec<u8>, String>) -> Result<Found, String> {
    let root = Root::read(&get("world.json")?, &[crate::root::DRAFT])?;
    let mut f = Found::default();
    let mut ends: BTreeMap<End, Vec<(Id, i32)>> = BTreeMap::new();
    let mut land = std::collections::BTreeSet::new();
    let mut edges: BTreeMap<Id, Edge> = BTreeMap::new();
    let mut todo: Vec<(Id, Vec<File>)> = root.tiles.into_iter().map(|(id, t)| (id, t.files)).collect();
    while let Some((id, files)) = todo.pop() {
        f.tiles += 1;
        for file in files {
            let Some(path) = file.path() else { continue };
            f.files += 1;
            let bytes = match get(&path).and_then(|b| file.is(&b).map(|()| b)) { Ok(b) => b, Err(e) => { f.wrong.push(format!("{id:?} {path}: {e}")); continue } };
            match file.kind {
                INDEX => match Block::read(bytes, id) { Ok(b) => todo.extend(b.tiles.into_iter().map(|(id, t)| (id, t.files))), Err(e) => f.wrong.push(format!("{id:?} {path}: {e}")) },
                LAND => match Land::read(bytes, id) { Ok(l) => { land.insert(id); f.wrong.extend(l.out.iter().map(|o| format!("{id:?}: {o}"))); touches(&l, &mut ends) } Err(e) => f.wrong.push(format!("{id:?} {path}: {e}")) },
                GROUND => match Ground::read(bytes) { Ok(g) => match g.edge() { Some(e) => { edges.insert(id, e); } None => f.wrong.push(format!("{id:?} {path}: no edge.bin")) }, Err(e) => f.wrong.push(format!("{id:?} {path}: {e}")) },
                _ => {}
            }
        }
    }
    for ((z, x, y), a) in &edges {
        for (o, mine, its) in [((*z, x + 1, *y), Side::East, Side::West), ((*z, *x, y + 1), Side::South, Side::North)] {
            let Some(b) = edges.get(&o) else { continue };
            f.sides += 1;
            let (p, q) = (&a.on[mine as usize], &b.on[its as usize]);
            if p.len() != q.len() { f.wrong.push(format!("{:?} and {o:?}: {} and {} dots on one edge", (z, x, y), p.len(), q.len())) }
            else if let Some(d) = p.iter().zip(q).map(|(a, b)| (a - b).abs()).max().filter(|d| *d > APART) { f.wrong.push(format!("{:?} and {o:?}: {d} mm apart on one edge", (z, x, y))) }
        }
    }
    for ((kind, id, u, v), at) in ends {
        let side = i64::from(SIDE);
        // (the tiles that the place is on the edge of)
        let near = |c: i64| [c.div_euclid(side), (c - 1).div_euclid(side)];
        let beyond = near(u).iter().flat_map(|x| near(v).map(|y| (14, *x as u32, y as u32))).any(|t| land.contains(&t) && at.iter().all(|a| a.0 != t));
        if at.len() > 1 && at.iter().any(|a| a.0 != at[0].0) { f.joined += 1; if at.iter().any(|a| a.1 != at[0].1) { f.wrong.push(format!("{kind} {id}: not as high on both sides of an edge: {at:?}")) } }
        else if beyond { f.wrong.push(format!("{kind} {id}: it ends at the edge of {:?} and does not go on beyond it", at[0].0)) }
        else { f.open += 1 }
    }
    Ok(f)
}
fn touches(l: &Land, ends: &mut BTreeMap<End, Vec<(Id, i32)>>) {
    // (what is cut at the edge; one that the bake made up has another id on each side)
    for t in l.things.iter().filter(|t| matches!(t.kind, 1..=6 | 10 | 16) && !t.id.starts_with('i')) {
        for p in t.parts.iter().filter(|p| p.role == Role::Line) {
            for q in [p.points[0], p.points[p.points.len() - 1]] {
                let on = |c: i32| c == 0 || c == SIDE;
                if on(q.u) || on(q.v) { ends.entry((t.kind, t.id.clone(), i64::from(l.of.1) * i64::from(SIDE) + i64::from(q.u), i64::from(l.of.2) * i64::from(SIDE) + i64::from(q.v))).or_default().push((l.of, q.h)) }
            }
        }
    }
}
