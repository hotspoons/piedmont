//! What there is in a world of any size, of which only the parts of the index near somebody are read (docs/dev/world-format.md,
//! section 3). The root says what there is down to level 4, a block on each of its tiles what there is down to 9, and a
//! block on each of those the rest. What lies under a tile whose block has not come is `Unread`.
use crate::{files::{breath, looked}, index::{place, Found, Index, Is, Piece, Row}, outer::Id, site::Cell};
use piedmont_core::{geo::{tile_bounds, Anchor}, Long};
use piedmont_world::{block::Block, ground::Ground, proof::Proof, unhex, File, Tile, GROUND, INDEX, PHOTO, PHOTO_CARD};
use std::collections::{BTreeMap, BTreeSet};

/// the finest level, and those that blocks hang on
const FINEST: u32 = 14;
const HOOKS: [u32; 2] = [4, 9];
/// A block is wanted while its tile is nearer than so many of its own sides: far ground is taken apart at 1.3 (outer.rs), and
/// a little sooner its parts have to be known. It is let go further off, so that nothing at the edge comes and goes.
const NEAR: f64 = 1.6;
const KEEP: f64 = 2.2;
/// m: somebody has to go so far before it is thought over which are wanted
const MOVED: f64 = 500.0;
/// more tiles than this are not gone through one by one around a place
const MANY: i64 = 20_000;

struct Here { tile: Tile, /** none: a signpost, with no ground of its own */ row: Option<Row> }
/// what has become of the block on a tile
#[derive(PartialEq)]
enum State { Asked, Read, /** it cannot be had, and nothing is under it */ Broken }
pub struct Blocks { anchor: Anchor, tiles: BTreeMap<Id, Here>, state: BTreeMap<Id, State>, roots: Vec<Id>, /** where it was last thought over what is wanted */ seen: Vec<[f64; 2]>, /** wanted and not asked for yet */ asks: Vec<(Id, String, f64)>, /** has more come since `seek` last said so? */ more: bool }
impl Blocks {
    /// `tiles`: those of the root
    pub fn new(tiles: BTreeMap<Id, Tile>, anchor: Anchor) -> Blocks {
        let mut b = Blocks { anchor, tiles: BTreeMap::new(), state: BTreeMap::new(), roots: vec![], seen: vec![], asks: vec![], more: false };
        b.put(tiles);
        b
    }
    fn put(&mut self, tiles: BTreeMap<Id, Tile>) {
        for (id, tile) in tiles {
            let row = (tile.step > 0).then(|| { let (mid, half) = place(id, &self.anchor); Row { zmin: f64::from(tile.low) / 1e3, zscale: f64::from(tile.step) / 1e6, photo: tile.file(PHOTO).or(tile.file(PHOTO_CARD)).is_some(), past: tile.flags & 1 > 0, mid, half } });
            self.tiles.insert(id, Here { tile, row });
        }
        self.roots = self.tiles.iter().filter(|(id, h)| id.0 < FINEST && h.row.is_some() && (id.0 == 0 || self.tiles.get(&(id.0 - 1, id.1 / 2, id.2 / 2)).is_none_or(|p| p.row.is_none()))).map(|(id, _)| *id).collect();
    }
    /// a tile, with ground or without
    fn find(&self, id: Id) -> Is<&Here> {
        let (z, x, y) = id;
        if z > FINEST { return Is::Nothing }
        if let Some(h) = self.tiles.get(&id) { return Is::There(h) }
        // (from the top: the first block on the way that is not read says that nothing is known, and one that is says there is none)
        for hook in HOOKS.into_iter().filter(|h| *h < z) {
            let over = (hook, x >> (z - hook), y >> (z - hook));
            let Some(h) = self.tiles.get(&over) else { return Is::Nothing };
            if h.tile.file(INDEX).is_none() { return Is::Nothing }
            match self.state.get(&over) { Some(State::Read) => {} Some(State::Broken) => return Is::Nothing, Some(State::Asked) | None => return Is::Unread }
        }
        Is::Nothing
    }
    /// A block has come, or it cannot be had.
    pub fn take(&mut self, id: Id, b: Result<Block, String>) {
        // (somebody may have gone away in the meantime)
        if self.state.get(&id) != Some(&State::Asked) { return }
        self.more = true;
        match b { Ok(b) => { self.state.insert(id, State::Read); self.put(b.tiles); self.seen.clear() } Err(_) => { self.state.insert(id, State::Broken); } }
    }
    /// how many blocks are read
    pub fn read(&self) -> usize { self.state.values().filter(|s| **s == State::Read).count() }
    /// m: how far a block's tile is from the nearest of some places, by its own sides, and in metres
    fn off(&self, id: Id, at: &[[f64; 2]]) -> [f64; 2] {
        let (mid, half) = place(id, &self.anchor);
        let d = at.iter().map(|p| ((p[0] - mid[0]).abs() - half).max(0.0).long(((p[1] - mid[1]).abs() - half).max(0.0))).fold(f64::INFINITY, f64::min);
        [d / (half * 2.0), d]
    }
    fn think(&mut self, at: &[[f64; 2]]) {
        // what is far from everybody goes, and all under it with it
        let gone: Vec<Id> = self.state.keys().copied().filter(|id| self.off(*id, at)[0] > KEEP).collect();
        if !gone.is_empty() {
            let gone: BTreeSet<Id> = gone.into_iter().collect();
            let under = |id: &Id| HOOKS.iter().any(|h| *h < id.0 && gone.contains(&(*h, id.1 >> (id.0 - h), id.2 >> (id.0 - h))));
            self.tiles.retain(|id, _| !under(id));
            self.state.retain(|id, _| !gone.contains(id) && !under(id));
            self.put(BTreeMap::new());
        }
        let mut asks: Vec<(Id, String, f64)> = HOOKS.iter().flat_map(|z| self.tiles.range((*z, 0, 0)..(z + 1, 0, 0))).filter_map(|(id, h)| {
            looked(1);
            let f = h.tile.file(INDEX).filter(|_| !self.state.contains_key(id))?;
            let [sides, m] = self.off(*id, at);
            (sides < NEAR).then_some(())?;
            Some((*id, f.path()?, m))
        }).collect();
        asks.sort_by(|a, b| a.2.total_cmp(&b.2).then(a.0.cmp(&b.0)));
        for a in &asks { self.state.insert(a.0, State::Asked); }
        self.asks.extend(asks);
    }
    /// which column and row of a level a place is in, and how wide and high a tile is there, m
    fn tile_at(&self, level: u32, x: f64, z: f64) -> ([i64; 2], [f64; 2]) {
        let o = self.anchor.u;
        let mut at = [o[1].atan2(o[0]).to_degrees(), o[2].clamp(-1.0, 1.0).asin().to_degrees()];
        const DEG: f64 = 111_320.0;
        for _ in 0..4 {
            let p = self.anchor.to_local(at[0], at[1], 0.0);
            at[0] += (x - p[0]) / (DEG * at[1].to_radians().cos().max(0.02));
            at[1] = (at[1] + (-z - p[1]) / DEG).clamp(-90.0, 90.0);
        }
        let side = 180.0 / f64::from(1u32 << level);
        ([((at[0] + 180.0) / side).floor() as i64, ((90.0 - at[1]) / side).floor() as i64], [side * DEG * at[1].to_radians().cos().max(0.02), side * DEG])
    }
}
impl Index for Blocks {
    fn finest(&self) -> u32 { FINEST }
    fn roots(&self) -> &[Id] { &self.roots }
    fn at(&self, id: Id) -> Is<&Row> { match self.find(id) { Is::There(h) => h.row.as_ref().map_or(Is::Nothing, Is::There), Is::Nothing => Is::Nothing, Is::Unread => Is::Unread } }
    fn files(&self, id: Id) -> Option<(String, Option<String>)> { let t = &self.find(id).there()?.tile; Some((t.file(GROUND)?.path()?, t.file(PHOTO_CARD).or(t.file(PHOTO)).and_then(File::path))) }
    fn near(&self, level: u32, x: f64, z: f64, r: f64) -> Vec<Id> {
        if level > FINEST { return vec![] }
        let close = |mid: [f64; 2], half: f64| (mid[0] - x).abs().max((mid[1] - z).abs()) - half * 1.05 - 1.0 <= r;
        let ([c, k], size) = self.tile_at(level, x, z);
        let (cols, rows) = (2i64 << level, 1i64 << level);
        let n = size.map(|s| ((r + 1.0) / s * 1.05 + 1.0).min(1e9).ceil() as i64);
        let mut v: Vec<Id> = if (n[0] * 2 + 1).saturating_mul(n[1] * 2 + 1) > MANY {
            // (so far round only what is read is told of)
            self.tiles.range((level, 0, 0)..(level + 1, 0, 0)).filter(|(_, h)| h.row.as_ref().is_some_and(|w| close(w.mid, w.half))).map(|(id, _)| *id).collect()
        } else {
            let (from, many) = if n[0] * 2 + 1 >= cols { (0, cols) } else { (c - n[0], n[0] * 2 + 1) };
            (from..from + many).flat_map(|a| ((k - n[1]).max(0)..=(k + n[1]).min(rows - 1)).map(move |b| (level, a.rem_euclid(cols) as u32, b as u32))).filter(|id| match self.at(*id) { Is::There(w) => close(w.mid, w.half), Is::Nothing => false, Is::Unread => { let (mid, half) = place(*id, &self.anchor); close(mid, half) } }).collect()
        };
        looked(v.len());
        v.sort_unstable();
        v
    }
    // (what lies on the ground is not read out of these files yet: docs/dev/world-format.md, status)
    fn land(&self, _: [f64; 2], _: [f64; 2]) -> Is<Vec<Cell>> { Is::Nothing }
    fn piece(&self, (x, y): Cell) -> Piece { let (mid, half) = place((FINEST, x as u32, y as u32), &self.anchor); Piece { file: String::new(), lo: mid.map(|v| v - half), hi: mid.map(|v| v + half) } }
    fn seek(&mut self, at: &[[f64; 2]]) -> bool {
        if self.seen.len() != at.len() || self.seen.iter().zip(at).any(|(a, b)| (a[0] - b[0]).long(a[1] - b[1]) > MOVED) { self.think(at); self.seen = at.to_vec() }
        std::mem::take(&mut self.more)
    }
    fn asks(&mut self) -> Vec<(Id, String, f64)> { std::mem::take(&mut self.asks) }
    fn take(&mut self, id: Id, b: Result<Found, String>) { Blocks::take(self, id, b.and_then(|f| match f { Found::Block(b) => Ok(b), Found::Map(_) => Err("a map, and no block".into()) })) }
}

/// Bytes of a file that is named by what is in it (`by/…`) are looked at before anybody has them: they are those of its name,
/// and a ground is one. Any other file goes through as it is.
pub(crate) async fn proven(name: Option<&str>, b: Result<Vec<u8>, String>) -> Result<Vec<u8>, String> {
    let Some((name, ending)) = name.filter(|n| n.starts_with("by/")).and_then(|n| n.rsplit('/').next()).and_then(|n| n.split_once('.')) else { return b };
    let b = b?;
    let hash = unhex(name).ok_or_else(|| format!("{name} is no name of a file"))?;
    let mut p = Proof::default();
    // (a millisecond's worth at a time)
    for part in b.chunks(1 << 18) { p.eat(part); breath().await }
    if p.done() != hash { return Err(format!("{name}.{ending}: its bytes are not those of its name")) }
    if ending == "pack" { return Ground::read(b).map(Ground::bytes).map_err(|e| format!("{name}.{ending}: {e}")) }
    Ok(b)
}
/// where a world's origin is put: the middle of the tile somebody starts on
pub fn origin([lon, lat]: [f64; 2]) -> [f64; 2] {
    let side = 180.0 / f64::from(1u32 << FINEST);
    let of = |v: f64, n: u32| ((v / side).floor().max(0.0) as u32).min(n - 1);
    let b = tile_bounds(FINEST, of(lon + 180.0, 2 << FINEST), of(90.0 - lat, 1 << FINEST));
    [(b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{files::{Files, Work}, site::{Ground as Come, Site}};
    use piedmont_world::{made, root::Root, table::pack, SIDE};
    use std::{cell::RefCell, collections::VecDeque, rc::Rc};
    type World = BTreeMap<String, Vec<u8>>;
    type Log = Rc<RefCell<Vec<String>>>;
    /// a world from memory; `late`: what is asked for comes only when it is let
    struct Shelf { world: Rc<World>, log: Log, held: Rc<RefCell<VecDeque<Work<Come>>>>, late: bool, made: VecDeque<Come> }
    impl Shelf { fn get(&self, w: Work<Come>) -> Come { let b = w.name.as_ref().map_or(Ok(vec![]), |n| self.world.get(n).cloned().ok_or_else(|| format!("no {n}"))); w.make(b).finish() } }
    impl Files<Come> for Shelf {
        fn want(&mut self, w: Work<Come>) { self.log.borrow_mut().extend(w.name.clone()); if self.late { self.held.borrow_mut().push_back(w) } else { let c = self.get(w); self.made.push_back(c) } }
        fn arrived(&mut self, _: bool) -> Option<Come> { self.made.pop_front() }
    }
    fn open(world: World, late: bool) -> (Site, Log, Rc<RefCell<VecDeque<Work<Come>>>>) {
        let (log, held, root) = (Log::default(), Rc::default(), world["world.json"].clone());
        let s = Site::world(&root, None, Box::new(Shelf { world: Rc::new(world), log: log.clone(), held: Rc::clone(&held), late, made: VecDeque::new() })).unwrap();
        (s, log, held)
    }
    fn example() -> World { made::world().unwrap().into_iter().collect() }
    /// steps from the middle of the example, where a place of the engine is
    fn there(s: &Site, u: f64, v: f64) -> [f64; 2] { let p = piedmont_world::lonlat(made::MID, (u * f64::from(SIDE)) as i32, (v * f64::from(SIDE)) as i32); let l = s.anchor.to_local(p[0], p[1], 0.0); [l[0], -l[1]] }

    #[test]
    fn one_stands_on_a_world_of_blocks() {
        let (mut s, log, _) = open(example(), false);
        s.settle(0.0, 0.0);
        let logged = log.borrow().clone();
        assert_eq!(["index", "pack", "land"].map(|e| logged.iter().filter(|n| n.ends_with(e)).count()), [3, 4, 0], "{logged:?}");
        assert!(s.broken.is_empty() && s.tiles.len() == 4, "{:?}", s.broken);
        // as high as it was made, on every tile, on their edges and where all four meet; and the origin leans, so a little lower far from it
        for (u, v) in [(0.5, 0.5), (-0.5, 0.5), (0.5, -0.5), (-0.5, -0.5), (0.0, 0.3), (-0.7, 0.0), (0.0, 0.0), (0.9, -0.2)] {
            let p = there(&s, u, v);
            let want = f64::from(made::height([u, v].map(|c| (c * f64::from(SIDE)) as i64))) / 100.0 - (p[0] * p[0] + p[1] * p[1]) / (2.0 * 6_371_000.0);
            let got = s.ground(p[0], p[1]).unwrap_or_else(|| panic!("no ground at {u} {v}"));
            assert!((got - want).abs() < 0.12, "{u} {v}: {got} and not {want}");
        }
        // past its edge there is nothing, and that is known
        let p = there(&s, 1.5, 0.5);
        assert!(s.nothing(p[0], p[1]) && !s.land(p[0], p[1]));
    }
    #[test]
    fn what_is_on_its_way_is_not_taken_for_the_edge_of_the_world() {
        let (mut s, _, held) = open(example(), true);
        let world = example();
        // one file after the other: the middle block, the leaves, the ground
        for step in 0..60 {
            s.stream(0.0, 0.0);
            let there = s.ground(0.0, 0.0).is_some();
            assert!(there || !s.nothing(0.0, 0.0) && s.land(0.0, 0.0), "at step {step} one falls");
            assert!(there || !s.near(0.0, 0.0));
            if there && s.waiting() == 0 { return }
            let next = held.borrow_mut().pop_front();
            if let Some(w) = next { let b = w.name.as_ref().map_or(Ok(vec![]), |n| Ok(world[n].clone())); let g = w.make(b).finish(); s.arrive(g); }
        }
        panic!("it never came");
    }
    #[test]
    fn a_file_that_is_not_what_it_should_be_is_nothing_and_play_goes_on() {
        let whole = example();
        for name in whole.keys().filter(|n| n.ends_with("index") || n.ends_with("pack")) {
            for bad in [None, Some(b"<html>".to_vec()), Some({ let mut b = whole[name].clone(); let n = b.len() / 2; b[n] ^= 1; b })] {
                let mut w = whole.clone();
                match bad { None => { w.remove(name); } Some(b) => { w.insert(name.clone(), b); } }
                let (mut s, ..) = open(w, false);
                s.settle(0.0, 0.0);
                s.settle(30.0, 0.0);
                assert!(s.waiting() == 0 && s.tiles.len() < 4, "{name}");
                assert!(!s.broken.is_empty() || !s.lost.is_empty(), "{name}: nobody says so");
            }
        }
        assert!(Site::world(b"{}", None, Box::new(crate::files::Nobody)).is_err());
    }
    /// A world of `n` by `n` leaves under one tile of level 4, none of which is there but the middle ones: what is asked for and what is held does not grow with it.
    #[test]
    fn a_larger_world_is_asked_for_no_more() {
        let go = |n: u32| {
            let mut tiles = BTreeMap::new();
            let of = (4, 9, 4);
            let mid = (9, (9 << 5) + 16, (4 << 5) + 16);
            for x in mid.1 - n / 2..mid.1 + n / 2 { for y in mid.2 - n / 2..mid.2 + n / 2 {
                let mut id = (9, x, y);
                tiles.insert(id, Tile { files: vec![File::of(INDEX, format!("{x} {y}").as_bytes())], ..Tile::default() });
                while id.0 > 5 { id = (id.0 - 1, id.1 / 2, id.2 / 2); tiles.entry(id).or_default(); }
            } }
            let b = tile_bounds(mid.0, mid.1, mid.2);
            let mut ix = Blocks::new(BTreeMap::from([(of, Tile { files: vec![File::of(INDEX, b"middle")], ..Tile::default() })]), Anchor::new((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, 0.0));
            assert!(ix.at((14, mid.1 << 5, mid.2 << 5)) == Is::Unread && ix.at((14, 0, 0)) == Is::Nothing);
            ix.seek(&[[0.0; 2]]);
            assert_eq!(ix.asks().iter().map(|a| a.0).collect::<Vec<_>>(), [of]);
            ix.take(of, Ok(Block { of, tiles }));
            assert!(ix.seek(&[[0.0; 2]]) && !ix.seek(&[[0.0; 2]]));
            let leaves = ix.asks();
            // the one somebody is on is the first
            assert!(leaves[0].0 == mid && leaves[0].2 == 0.0 && leaves.windows(2).all(|w| w[0].2 <= w[1].2));
            for l in &leaves { ix.take(l.0, Ok(Block::new(l.0))) }
            ix.seek(&[[0.0; 2]]);
            // two people miles apart: round each of them it is known what there is, and the leaves between are had once
            let two = [[0.0, 0.0], [150_000.0, 0.0]];
            ix.seek(&two);
            let more = ix.asks();
            assert!(more.iter().all(|m| !leaves.iter().any(|l| l.0 == m.0)));
            for l in &more { ix.take(l.0, Ok(Block::new(l.0))) }
            let had = ix.read();
            // and who comes back alone lets go of the others
            ix.seek(&[[0.0; 2]]);
            (leaves.len(), more.len(), had, ix.read())
        };
        let (a, b) = (go(16), go(32));
        assert_eq!(a, b);
        assert!(a.0 <= 25 && a.1 > 0 && a.3 < a.2, "{a:?}");
    }
    #[test]
    fn what_lies_near_is_found_as_a_list_finds_it() {
        let (mut s, ..) = open(example(), false);
        s.settle(0.0, 0.0);
        let world = example();
        let root = Root::read(&world["world.json"], &[piedmont_world::root::DRAFT]).unwrap();
        let mut ix = Blocks::new(root.tiles, s.anchor);
        for _ in 0..3 { ix.seek(&[[0.0; 2]]); for (id, f, _) in ix.asks() { ix.take(id, Block::read(world[&f].clone(), id)) } }
        let all: Vec<(Id, Row)> = ix.tiles.iter().filter_map(|(id, h)| Some((*id, h.row.clone()?))).collect();
        assert_eq!(all.len(), 4);
        for (x, z, r) in [(0.0, 0.0, 0.0), (0.0, 0.0, 700.0), (900.0, -1400.0, 10.0), (4000.0, 0.0, 1000.0), (0.0, 0.0, 1e9), (30_000.0, 20_000.0, 60_000.0)] {
            let within = |w: &Row| (w.mid[0] - x).abs().max((w.mid[1] - z).abs()) - w.half <= r;
            let got = ix.near(14, x, z, r);
            assert!(all.iter().filter(|a| within(&a.1)).all(|a| got.contains(&a.0)), "{x} {z} {r}");
            assert!(got.windows(2).all(|w| w[0] < w[1]));
        }
        assert_eq!(pack(b"x")[..4], *b"PMWZ");
    }
}
