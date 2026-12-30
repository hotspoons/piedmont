//! The ground of a tile as a file: several files in one, and among them its edge, which it has in common with its neighbours
//! (docs/dev/world-tables.md, section 6).
use serde_json::Value;
use std::collections::BTreeMap;

/// so many dots a side of a picture may have
pub const DOTS: usize = 1024;
/// mm: so much the edges of two tiles may differ that were baked apart
pub const APART: i32 = 10;
const FILES: usize = 16;
const HEAD: usize = 64 << 10;
/// the order of the sides in `edge.bin`
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side { North, South, West, East }
pub const SIDES: [Side; 4] = [Side::North, Side::South, Side::West, Side::East];

pub struct Ground { bytes: Vec<u8>, files: BTreeMap<String, (usize, usize)>, /** dots to a side of `dem.png` */ pub dots: [usize; 2] }
impl Ground {
    pub fn read(bytes: Vec<u8>) -> Result<Ground, String> {
        let long = bytes.get(..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or("it ends too soon")?;
        if long > HEAD { return Err("its head is too long".into()) }
        let head: Value = serde_json::from_slice(bytes.get(4..4 + long).ok_or("it ends too soon")?).map_err(|e| e.to_string())?;
        let list = head["files"].as_object().ok_or("it has no files")?;
        if list.len() > FILES { return Err(format!("{} files", list.len())) }
        let mut files = BTreeMap::new();
        for (name, v) in list {
            let n = |i: usize| v[i].as_u64().and_then(|n| usize::try_from(n).ok()).ok_or_else(|| format!("where {name} is"));
            let from = n(0)?.checked_add(4 + long).ok_or_else(|| format!("where {name} is"))?;
            let to = from.checked_add(n(1)?).filter(|t| *t <= bytes.len()).ok_or_else(|| format!("{name} lies outside"))?;
            files.insert(name.clone(), (from, to));
        }
        let mut g = Ground { bytes, files, dots: [0; 2] };
        for name in g.files.keys().filter(|n| n.ends_with(".png")) { size(g.file(name).unwrap_or_default()).map_err(|e| format!("{name}: {e}"))?; }
        g.dots = size(g.file("dem.png").ok_or("it has no dem.png")?)?;
        if g.dots[0] != g.dots[1] || g.dots[0] < 4 { return Err(format!("dem.png of {} by {} dots", g.dots[0], g.dots[1])) }
        if g.files.contains_key("edge.bin") { Edge::read(g.file("edge.bin").unwrap_or_default(), g.dots[0])?; }
        Ok(g)
    }
    pub fn file(&self, name: &str) -> Option<&[u8]> { let (a, b) = self.files.get(name)?; self.bytes.get(*a..*b) }
    /// the file again, which is looked at now
    pub fn bytes(self) -> Vec<u8> { self.bytes }
    /// none: it was written without
    pub fn edge(&self) -> Option<Edge> { Edge::read(self.file("edge.bin")?, self.dots[0]).ok() }
}
/// how large a PNG says it is, before anybody sets memory aside for it
fn size(b: &[u8]) -> Result<[usize; 2], String> {
    if !b.starts_with(b"\x89PNG\r\n\x1a\n") || b.get(12..16) != Some(b"IHDR") || b.len() < 24 { return Err("it is no PNG".into()) }
    let n = |i: usize| u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as usize;
    let s = [n(16), n(20)];
    if s.iter().any(|n| *n == 0 || *n > DOTS) { return Err(format!("{} by {} dots", s[0], s[1])) }
    Ok(s)
}

/// The heights all along the edge, mm over the sea, side by side in the order of `SIDES`, from the west or from the north.
/// `on`: those of the outermost dots, which stand on the edge; `past`: those of the row after it, which are the second row of
/// the neighbour, so that the slope at the edge comes out the same on both sides.
#[derive(Clone, Debug, PartialEq)]
pub struct Edge { pub on: [Vec<i32>; 4], pub past: [Vec<i32>; 4] }
impl Edge {
    pub fn write(&self) -> Vec<u8> { (0..4).flat_map(|i| self.on[i].iter().chain(&self.past[i])).flat_map(|v| v.to_le_bytes()).collect() }
    pub fn read(b: &[u8], dots: usize) -> Result<Edge, String> {
        if b.len() != dots * 32 { return Err(format!("edge.bin has {} bytes and not {}", b.len(), dots * 32)) }
        let v: Vec<i32> = b.as_chunks::<4>().0.iter().map(|b| i32::from_le_bytes(*b)).collect();
        if v.iter().any(|h| !(-12_000_000..=9_000_000).contains(h)) { return Err("edge.bin has a height that is none".into()) }
        let row = |k: usize| v[k * dots..(k + 1) * dots].to_vec();
        let e = Edge { on: [row(0), row(2), row(4), row(6)], past: [row(1), row(3), row(5), row(7)] };
        let last = dots - 1;
        let [n, s, w, o] = &e.on;
        if [n[0], n[last], s[0], s[last]] != [w[0], o[0], w[last], o[last]] { return Err("the sides of edge.bin do not meet at the corners".into()) }
        Ok(e)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_ground_is_read_and_a_broken_one_is_not() {
        let b = crate::made::world().unwrap().into_iter().find(|w| w.0.ends_with(".pack")).unwrap().1;
        let g = Ground::read(b.clone()).unwrap();
        let e = g.edge().unwrap();
        assert_eq!(Edge::read(&e.write(), g.dots[0]).unwrap(), e);
        assert!(Edge::read(&e.write()[4..], g.dots[0]).is_err() && Edge::read(&e.write(), 8).is_err());
        let mut torn = e.clone();
        torn.on[0][0] += 1;
        assert!(Edge::read(&torn.write(), g.dots[0]).is_err());
        for n in 0..b.len() { assert!(Ground::read(b[..n].to_vec()).is_err(), "{n}") }
        for i in 0..b.len().min(400) { for v in [0, 1, 0x7f, 0xff] { let mut c = b.clone(); c[i] = v; let _ = Ground::read(c); } }
    }
}
