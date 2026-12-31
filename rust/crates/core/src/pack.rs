//! `pack-1`, one map tile's files in one: `apps/game/src/lod/pack.ts`. A header length (u32, little end first), a
//! header `{"rev":1,"files":{"dem.png":[offset,length],...}}`, then the files.

/// the bytes of one file in a pack. The bake writes the header, so this reads that shape and not all of JSON.
pub fn file<'a>(pack: &'a [u8], name: &str) -> Option<&'a [u8]> {
    let head = u32::from_le_bytes(pack.get(..4)?.try_into().ok()?) as usize;
    let text = core::str::from_utf8(pack.get(4..4usize.checked_add(head)?)?).ok()?;
    let at = text.find(&format!("\"{name}\""))? + name.len() + 2;
    let (_, rest) = text[at..].split_once('[')?;
    let (pair, _) = rest.split_once(']')?;
    let (from, len) = pair.split_once(',')?;
    let (from, len): (usize, usize) = (from.trim().parse().ok()?, len.trim().parse().ok()?);
    let from = from.checked_add(4 + head)?;
    pack.get(from..from.checked_add(len)?)
}
