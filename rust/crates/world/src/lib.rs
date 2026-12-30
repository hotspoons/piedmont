//! The files of a world in tiles, to the byte: docs/dev/world-tables.md. Whatever is read here may come from anybody's
//! server: nothing in it is believed before it is looked at, and a file that breaks a rule is refused with the reason.
pub mod block;
pub mod check;
pub mod facts;
pub mod ground;
pub mod land;
pub mod made;
pub mod proof;
pub mod root;
pub mod table;

/// a tile: level, column from 180 W, row from 90 N
pub type Id = (u32, u32, u32);
/// steps to a side of a tile
pub const SIDE: i32 = 1 << 20;
/// so far outside of its tile a position may lie
pub const FAR: i32 = 1 << 24;
/// centimetres: no height is known
pub const NO_HEIGHT: i32 = i32::MIN;

/// a kind of file: its number, its name in `world.json`, its ending, the levels it hangs on, and how long it may be as served and unpacked
pub struct Kind { pub n: u8, pub name: &'static str, pub ending: &'static str, on: fn(u32) -> bool, pub most: u32, pub raw: u32 }
const MB: u32 = 1 << 20;
const fn kind(n: u8, name: &'static str, ending: &'static str, on: fn(u32) -> bool, most: u32, raw: u32) -> Kind { Kind { n, name, ending, on, most: most * MB, raw: raw * MB } }
pub const GROUND: u8 = 1;
pub const PHOTO: u8 = 2;
pub const PHOTO_CARD: u8 = 3;
pub const LAND: u8 = 4;
pub const MAP: u8 = 5;
pub const INDEX: u8 = 9;
pub const KINDS: [Kind; 9] = [
    kind(GROUND, "ground", "pack", |z| z <= 14, 4, 4),
    kind(PHOTO, "photo", "jpg", |z| z <= 14, 4, 4),
    kind(PHOTO_CARD, "photo_card", "ktx2", |z| z <= 14, 8, 8),
    kind(LAND, "land", "land", |z| z == 14, 16, 64),
    kind(MAP, "map", "map", |z| z <= 12, 1, 8),
    kind(6, "graph", "graph", |z| z == 12, 4, 16),
    kind(7, "over", "over", |z| matches!(z, 4 | 7 | 10), 4, 16),
    kind(8, "names", "names", |z| matches!(z, 4 | 9), 4, 16),
    kind(INDEX, "index", "index", |z| matches!(z, 4 | 9), 1, 1),
];
/// none: a kind that this reader does not know yet
pub fn kind_of(n: u8) -> Option<&'static Kind> { KINDS.iter().find(|k| k.n == n) }

/// a file as an index names it
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct File { pub kind: u8, pub bytes: u32, pub hash: [u8; 12] }
impl File {
    pub fn of(kind: u8, bytes: &[u8]) -> File { File { kind, bytes: bytes.len() as u32, hash: hash(bytes) } }
    /// where it is, from the world's own folder; none: its kind is not known
    pub fn path(&self) -> Option<String> { let h = hex(&self.hash); Some(format!("by/{}/{h}.{}", &h[..2], kind_of(self.kind)?.ending)) }
    /// is this what the index meant?
    pub fn is(&self, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() != self.bytes as usize { return Err(format!("{} bytes and not {}", bytes.len(), self.bytes)) }
        if hash(bytes) == self.hash { Ok(()) } else { Err("its bytes are not those of its name".into()) }
    }
    /// what is wrong with one of a known kind on a tile of this level
    fn fits(&self, z: u32) -> Result<(), String> {
        let Some(k) = kind_of(self.kind) else { return Ok(()) };
        if !(k.on)(z) { return Err(format!("{} on level {z}", k.name)) }
        if self.bytes == 0 || self.bytes > k.most { return Err(format!("{} of {} bytes", k.name, self.bytes)) }
        Ok(())
    }
}
/// the first half of a SHA-256's first 24 digits' worth: 12 bytes
pub fn hash(bytes: &[u8]) -> [u8; 12] { use sha2::Digest; let mut h = [0; 12]; h.copy_from_slice(&sha2::Sha256::digest(bytes)[..12]); h }
pub fn hex(h: &[u8]) -> String { h.iter().map(|b| format!("{b:02x}")).collect() }
/// of 24 digits, lower case
pub fn unhex(s: &str) -> Option<[u8; 12]> {
    if s.len() != 24 || !s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) { return None }
    let mut h = [0; 12];
    for (i, b) in h.iter_mut().enumerate() { *b = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok()? }
    Some(h)
}
/// does `id` lie under `over`, or is it that?
pub fn under(id: Id, over: Id) -> bool { id.0 >= over.0 && id.0 - over.0 < 32 && (id.1 >> (id.0 - over.0), id.2 >> (id.0 - over.0)) == (over.1, over.2) }
/// is there such a place at all?
pub fn exists((z, x, y): Id) -> bool { z <= 24 && x < 2 << z && y < 1 << z }
pub fn parent((z, x, y): Id) -> Option<Id> { Some((z.checked_sub(1)?, x / 2, y / 2)) }
/// longitude and latitude of a position in a tile
pub fn lonlat((z, x, y): Id, u: i32, v: i32) -> [f64; 2] {
    let side = 180.0 / f64::from(1u32 << z);
    [-180.0 + (f64::from(x) + f64::from(u) / f64::from(SIDE)) * side, 90.0 - (f64::from(y) + f64::from(v) / f64::from(SIDE)) * side]
}

/// The ground of one tile and the files that hang on it.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Tile {
    /// 1: far ground from a coarse source, whose open water is painted
    pub flags: u8,
    /// the lowest height, mm, and a step, thousandths of a mm; a step of 0: there is no ground, it only shows the way to what lies under it
    pub low: i32, pub step: u32,
    /// the same without what was graded over it; a step of 0: there is none
    pub bare: (i32, u32),
    /// by kind
    pub files: Vec<File>,
}
impl Tile {
    pub fn file(&self, kind: u8) -> Option<&File> { self.files.iter().find(|f| f.kind == kind) }
    fn check(&self, z: u32) -> Result<(), String> {
        for (low, step) in [(self.low, self.step), self.bare] { if step > 1_000_000 || !(-12_000_000..=9_000_000).contains(&low) { return Err(format!("heights from {low} by {step}")) } }
        if self.files.len() > 16 { return Err("too many files".into()) }
        if self.files.windows(2).any(|f| f[0].kind >= f[1].kind) { return Err("its files are out of order".into()) }
        if (self.step > 0) != self.file(GROUND).is_some() { return Err("a ground without heights, or the other way round".into()) }
        self.files.iter().try_for_each(|f| f.fits(z))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_places_and_hashes() {
        let f = File::of(LAND, b"abc");
        assert_eq!(f.path().unwrap(), "by/ba/ba7816bf8f01cfea414140de.land");
        assert!(f.is(b"abc").is_ok() && f.is(b"abd").is_err() && f.is(b"abcd").is_err());
        assert_eq!(unhex("ba7816bf8f01cfea414140de"), Some(f.hash));
        for no in ["", "BA7816bf8f01cfea414140de", "ba7816bf8f01cfea414140d", "ba7816bf8f01cfea414140dé"] { assert_eq!(unhex(no), None) }
        assert_eq!(lonlat((0, 1, 0), 0, SIDE), [0.0, -90.0]);
        assert_eq!(lonlat((14, 9402, 4640), SIDE, 0), lonlat((14, 9403, 4640), 0, 0));
        assert!(under((14, 9402, 4640), (9, 293, 145)) && !under((14, 9402, 4640), (9, 294, 145)) && !under((4, 0, 0), (9, 0, 0)));
        assert!(exists((0, 1, 0)) && !exists((0, 2, 0)) && !exists((0, 0, 1)) && !exists((40, 0, 0)));
    }
}
