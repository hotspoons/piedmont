//! A file of tables, and the same packed.
use std::io::{Read, Write};

#[derive(Clone, Debug, PartialEq)]
pub enum Col { U8(Vec<u8>), I8(Vec<i8>), U32(Vec<u32>), I32(Vec<i32>), F32(Vec<f32>) }
impl Col {
    fn is(&self) -> (u32, usize) { match self { Col::U8(v) => (1, v.len()), Col::I8(v) => (2, v.len()), Col::U32(v) => (3, v.len()), Col::I32(v) => (4, v.len()), Col::F32(v) => (5, v.len()) } }
    fn put(&self, out: &mut Vec<u8>) {
        match self {
            Col::U8(v) => out.extend(v),
            Col::I8(v) => out.extend(v.iter().map(|v| *v as u8)),
            Col::U32(v) => v.iter().for_each(|v| out.extend(v.to_le_bytes())),
            Col::I32(v) => v.iter().for_each(|v| out.extend(v.to_le_bytes())),
            Col::F32(v) => v.iter().for_each(|v| out.extend(v.to_le_bytes())),
        }
    }
}
const MOST: usize = 64;
/// one after the other, each at a multiple of 4
pub fn write(tables: &[(&str, Col)]) -> Vec<u8> {
    let mut at = 16 + 28 * tables.len();
    let mut dir = vec![];
    let mut body = vec![];
    for (name, c) in tables {
        assert!(name.len() <= 16 && name.is_ascii(), "a name of a table: {name}");
        let (kind, n) = c.is();
        let mut word = [0; 16];
        word[..name.len()].copy_from_slice(name.as_bytes());
        dir.extend(word);
        for v in [kind, at as u32, n as u32] { dir.extend(v.to_le_bytes()) }
        let from = body.len();
        c.put(&mut body);
        body.resize(body.len().next_multiple_of(4), 0);
        at += body.len() - from;
    }
    let mut out = b"PMWT".to_vec();
    for v in [1, tables.len() as u32, at as u32] { out.extend(v.to_le_bytes()) }
    out.extend(dir);
    out.extend(body);
    out
}
/// the same content in fewer bytes
pub fn pack(raw: &[u8]) -> Vec<u8> {
    let mut out = b"PMWZ".to_vec();
    out.extend((raw.len() as u32).to_le_bytes());
    let mut z = flate2::write::ZlibEncoder::new(out, flate2::Compression::best());
    z.write_all(raw).expect("memory takes it");
    z.finish().expect("memory takes it")
}
fn word(b: &[u8], at: usize) -> Option<u32> { Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?)) }

/// the tables of a file: name, type, and where they lie
pub struct Tables { bytes: Vec<u8>, dir: Vec<(String, u32, usize, usize)> }
impl Tables {
    /// `most`: so long it may be, unpacked
    pub fn read(bytes: Vec<u8>, most: u32) -> Result<Tables, String> {
        let bytes = if bytes.starts_with(b"PMWZ") { unpack(&bytes, most)? } else { bytes };
        if bytes.len() > most as usize { return Err(format!("{} bytes are too many", bytes.len())) }
        if !bytes.starts_with(b"PMWT") { return Err("it is no file of tables".into()) }
        let w = |at| word(&bytes, at).ok_or("it ends too soon");
        let (version, n, len) = (w(4)?, w(8)? as usize, w(12)?);
        if version != 1 { return Err(format!("version {version}")) }
        if len as usize != bytes.len() { return Err(format!("it says {len} bytes and has {}", bytes.len())) }
        if n > MOST { return Err(format!("{n} tables")) }
        let mut dir: Vec<(String, u32, usize, usize)> = Vec::with_capacity(n);
        for i in 0..n {
            let at = 16 + 28 * i;
            let name = bytes.get(at..at + 16).ok_or("it ends too soon")?;
            let name = &name[..name.iter().position(|b| *b == 0).unwrap_or(16)];
            if name.is_empty() || !name.is_ascii() { return Err(format!("the name of table {i}")) }
            let name = String::from_utf8_lossy(name).into_owned();
            let (kind, from, count) = (w(at + 16)?, w(at + 20)?, w(at + 24)?);
            let size = match kind { 1 | 2 => 1, 3..=5 => 4, _ => return Err(format!("{name} is of type {kind}")) };
            if from % 4 != 0 || (from as usize) < 16 + 28 * n || u64::from(from) + u64::from(count) * size > bytes.len() as u64 { return Err(format!("{name} lies outside")) }
            if dir.iter().any(|d| d.0 == name) { return Err(format!("{name} is there twice")) }
            dir.push((name, kind, from as usize, count as usize));
        }
        Ok(Tables { bytes, dir })
    }
    pub fn has(&self, name: &str) -> bool { self.dir.iter().any(|d| d.0 == name) }
    fn get(&self, name: &str, kind: u32) -> Result<&[u8], String> {
        let d = self.dir.iter().find(|d| d.0 == name).ok_or_else(|| format!("{name} is missing"))?;
        if d.1 != kind { return Err(format!("{name} is of type {} and not {kind}", d.1)) }
        Ok(&self.bytes[d.2..d.2 + d.3 * if kind < 3 { 1 } else { 4 }])
    }
    fn fours<T>(&self, name: &str, kind: u32, of: fn([u8; 4]) -> T) -> Result<Vec<T>, String> { Ok(self.get(name, kind)?.as_chunks::<4>().0.iter().map(|b| of(*b)).collect()) }
    pub fn u8(&self, name: &str) -> Result<&[u8], String> { self.get(name, 1) }
    pub fn u32(&self, name: &str) -> Result<Vec<u32>, String> { self.fours(name, 3, u32::from_le_bytes) }
    pub fn i32(&self, name: &str) -> Result<Vec<i32>, String> { self.fours(name, 4, i32::from_le_bytes) }
    pub fn f32(&self, name: &str) -> Result<Vec<f32>, String> { self.fours(name, 5, f32::from_le_bytes) }
}
/// what is in a packed one, which may be so long
pub fn unpack(b: &[u8], most: u32) -> Result<Vec<u8>, String> {
    let len = word(b, 4).ok_or("it ends too soon")?;
    if len > most { return Err(format!("{len} bytes unpacked are too many")) }
    let mut z = flate2::read::ZlibDecoder::new(&b[8..]);
    // (it says how long it is, and so much is set aside only as it comes: a short file cannot ask for much)
    let mut out = Vec::with_capacity((len as usize).min(b.len().saturating_mul(8)));
    z.by_ref().take(u64::from(len) + 1).read_to_end(&mut out).map_err(|e| format!("packed: {e}"))?;
    if out.len() != len as usize { return Err("it is not as long unpacked as it says".into()) }
    if z.total_in() != b.len() as u64 - 8 { return Err("something comes after it".into()) }
    Ok(out)
}
/// `at` has a value for each of `n` and one more, and none falls or ends past `end`
pub fn ranges(what: &str, at: &[u32], n: usize, end: usize) -> Result<(), String> {
    if at.len() != n + 1 || at[0] != 0 || at[n] as usize != end || at.windows(2).any(|w| w[0] > w[1]) { return Err(format!("{what} does not say what is whose")) }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn some() -> Vec<u8> { write(&[("a", Col::U8(vec![1, 2, 3])), ("b", Col::I32(vec![-5, 7])), ("later", Col::F32(vec![0.5])), ("c", Col::U32(vec![]))]) }
    #[test]
    fn what_is_written_is_read() {
        for b in [some(), pack(&some())] {
            let t = Tables::read(b, 1000).unwrap();
            assert_eq!((t.u8("a").unwrap(), t.i32("b").unwrap(), t.f32("later").unwrap(), t.u32("c").unwrap()), (&[1u8, 2, 3][..], vec![-5, 7], vec![0.5], vec![]));
            assert!(t.u32("a").is_err() && t.u8("d").is_err() && t.has("a") && !t.has("d"));
        }
        assert_eq!(some().len() % 4, 0);
    }
    #[test]
    fn what_is_broken_is_refused() {
        let set = |at: usize, v: u32| { let mut b = some(); b[at..at + 4].copy_from_slice(&v.to_le_bytes()); Tables::read(b, 1000).err() };
        // letters, version, number of tables, length; type, place and count of the first; the second has the name of the first
        for (at, v) in [(0, 0), (4, 2), (8, 65), (8, 40), (12, 9), (32, 6), (36, 13), (36, 0), (36, 4000), (40, u32::MAX), (44, u32::from(b'a'))] { assert!(set(at, v).is_some(), "{v} at {at}") }
        for n in 0..some().len() { assert!(Tables::read(some()[..n].to_vec(), 1000).is_err()) }
        assert!(Tables::read(some(), 20).is_err());
        let z = pack(&some());
        for n in 0..z.len() { assert!(Tables::read(z[..n].to_vec(), 1000).is_err(), "{n}") }
        assert!(Tables::read([&z[..], &[0]].concat(), 1000).is_err());
        // one that unpacks to more than it says, and one that says too much
        for len in [10u32, some().len() as u32 + 1, u32::MAX] { let mut z = z.clone(); z[4..8].copy_from_slice(&len.to_le_bytes()); assert!(Tables::read(z, 1000).is_err()) }
    }
}
