//! A block of the index: what there is on the five levels under one tile.
use crate::{exists, kind_of, parent, table::{ranges, write, Col, Tables}, under, File, Id, Tile, INDEX};
use std::collections::BTreeMap;

/// so many tiles are on five levels
pub const MOST: usize = 4 + 16 + 64 + 256 + 1024;
const LEVELS: u32 = 5;
#[derive(Clone, Debug, PartialEq)]
pub struct Block { pub of: Id, pub tiles: BTreeMap<Id, Tile> }
impl Block {
    pub fn new(of: Id) -> Block { Block { of, tiles: BTreeMap::new() } }
    /// what is wrong with it
    pub fn check(&self) -> Result<(), String> {
        if !matches!(self.of.0, 4 | 9) || !exists(self.of) { return Err(format!("a block on {:?}", self.of)) }
        if self.tiles.len() > MOST { return Err(format!("{} tiles", self.tiles.len())) }
        for (id, t) in &self.tiles {
            if !exists(*id) || id.0 <= self.of.0 || id.0 > self.of.0 + LEVELS || !under(*id, self.of) { return Err(format!("{id:?} is not under {:?}", self.of)) }
            if parent(*id).is_none_or(|p| p != self.of && !self.tiles.contains_key(&p)) { return Err(format!("{id:?} hangs on nothing")) }
            t.check(id.0).map_err(|e| format!("{id:?}: {e}"))?;
        }
        Ok(())
    }
    pub fn write(&self) -> Result<Vec<u8>, String> {
        self.check()?;
        let t = || self.tiles.values();
        let f = || t().flat_map(|t| &t.files);
        let mut at = vec![0];
        for t in t() { at.push(at[at.len() - 1] + t.files.len() as u32) }
        Ok(write(&[
            ("block", Col::U32(vec![self.of.0, self.of.1, self.of.2])),
            ("tile_z", Col::U8(self.tiles.keys().map(|k| k.0 as u8).collect())),
            ("tile_x", Col::U32(self.tiles.keys().map(|k| k.1).collect())),
            ("tile_y", Col::U32(self.tiles.keys().map(|k| k.2).collect())),
            ("tile_flags", Col::U8(t().map(|t| t.flags).collect())),
            ("tile_low", Col::I32(t().map(|t| t.low).collect())),
            ("tile_step", Col::U32(t().map(|t| t.step).collect())),
            ("tile_bare_low", Col::I32(t().map(|t| t.bare.0).collect())),
            ("tile_bare_step", Col::U32(t().map(|t| t.bare.1).collect())),
            ("file_at", Col::U32(at)),
            ("file_kind", Col::U8(f().map(|f| f.kind).collect())),
            ("file_bytes", Col::U32(f().map(|f| f.bytes).collect())),
            ("file_hash", Col::U8(f().flat_map(|f| f.hash).collect())),
        ]))
    }
    /// `of`: the tile it was asked for
    pub fn read(bytes: Vec<u8>, of: Id) -> Result<Block, String> {
        let t = Tables::read(bytes, kind_of(INDEX).expect("it is one").raw)?;
        if t.u32("block")? != [of.0, of.1, of.2] { return Err(format!("it is not the block of {of:?}")) }
        let (z, x, y, flags) = (t.u8("tile_z")?, t.u32("tile_x")?, t.u32("tile_y")?, t.u8("tile_flags")?);
        let (low, step, bare_low, bare_step) = (t.i32("tile_low")?, t.u32("tile_step")?, t.i32("tile_bare_low")?, t.u32("tile_bare_step")?);
        let (at, kind, len, hash) = (t.u32("file_at")?, t.u8("file_kind")?, t.u32("file_bytes")?, t.u8("file_hash")?);
        let (n, m) = (z.len(), kind.len());
        if n > MOST { return Err(format!("{n} tiles")) }
        if [x.len(), y.len(), flags.len(), low.len(), step.len(), bare_low.len(), bare_step.len()] != [n; 7] || len.len() != m || hash.len() != 12 * m { return Err("its tables are not as long as each other".into()) }
        ranges("file_at", &at, n, m)?;
        let mut b = Block::new(of);
        for i in 0..n {
            let id = (u32::from(z[i]), x[i], y[i]);
            if b.tiles.last_key_value().is_some_and(|l| *l.0 >= id) { return Err("its tiles are out of order".into()) }
            let files = (at[i] as usize..at[i + 1] as usize).map(|k| { let mut h = [0; 12]; h.copy_from_slice(&hash[12 * k..12 * k + 12]); File { kind: kind[k], bytes: len[k], hash: h } }).collect();
            b.tiles.insert(id, Tile { flags: flags[i], low: low[i], step: step[i], bare: (bare_low[i], bare_step[i]), files });
        }
        b.check()?;
        Ok(b)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{GROUND, LAND};
    fn some() -> Block {
        let mut b = Block::new((9, 293, 145));
        for z in 10..=13 { b.tiles.insert((z, 293 << (z - 9), 145 << (z - 9)), Tile::default()); }
        b.tiles.insert((14, 293 << 5, 145 << 5), Tile { flags: 1, low: -1500, step: 10_000, bare: (-3000, 10_000), files: vec![File::of(GROUND, b"g"), File::of(LAND, b"l"), File::of(77, b"later")] });
        b
    }
    #[test]
    fn a_block_comes_back_as_it_was() {
        let b = some();
        assert_eq!(Block::read(b.write().unwrap(), b.of).unwrap(), b);
        assert_eq!(Block::read(Block::new((4, 9, 4)).write().unwrap(), (4, 9, 4)).unwrap().tiles.len(), 0);
        assert!(Block::read(b.write().unwrap(), (9, 294, 145)).is_err());
    }
    #[test]
    fn a_block_that_breaks_a_rule_is_none() {
        let last = (14, 293 << 5, 145 << 5);
        let no = |what: &str, f: &dyn Fn(&mut Block)| { let mut b = some(); f(&mut b); assert!(b.write().is_err(), "{what}") };
        no("without a parent", &|b| { b.tiles.remove(&(12, 293 << 3, 145 << 3)); });
        no("under another", &|b| { b.tiles.insert((10, 0, 0), Tile::default()); });
        no("a level too deep", &|b| { b.tiles.insert((15, 293 << 6, 145 << 6), Tile::default()); });
        no("ground and no step", &|b| b.tiles.get_mut(&last).unwrap().step = 0);
        no("land on level 10", &|b| b.tiles.get_mut(&(10, 586, 290)).unwrap().files.push(File::of(LAND, b"l")));
        no("too long", &|b| b.tiles.get_mut(&last).unwrap().files[0].bytes = 5 << 20);
        no("empty", &|b| b.tiles.get_mut(&last).unwrap().files[0].bytes = 0);
        no("twice", &|b| { let f = &mut b.tiles.get_mut(&last).unwrap().files; let g = f[0]; f.insert(0, g) });
        no("too high", &|b| b.tiles.get_mut(&last).unwrap().low = 10_000_000);
        no("on level 5", &|b| b.of = (5, 9, 4));
    }
    #[test]
    fn no_byte_makes_the_reader_fall() {
        let (b, whole) = (some().write().unwrap(), some());
        for i in 0..b.len() { for v in [0, 1, 0x7f, 0xff] { let mut c = b.clone(); c[i] = v; if let Ok(r) = Block::read(c, whole.of) { assert!(r.check().is_ok()) } } }
    }
}
