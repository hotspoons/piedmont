//! Is a file the one its name says? Its bytes are taken a part at a time, so that a page can draw in between.
use sha2::Digest;
#[derive(Default)]
pub struct Proof(sha2::Sha256);
impl Proof {
    pub fn eat(&mut self, b: &[u8]) { self.0.update(b) }
    /// the first 12 bytes of its hash
    pub fn done(self) -> [u8; 12] { let mut h = [0; 12]; h.copy_from_slice(&self.0.finalize()[..12]); h }
}
#[cfg(test)]
mod tests { #[test] fn in_parts_it_is_the_same() { let mut p = super::Proof::default(); p.eat(b"a"); p.eat(b"bc"); assert_eq!(p.done(), crate::hash(b"abc")) } }
