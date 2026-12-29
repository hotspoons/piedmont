//! What of a long list lies round a place, without going through the list: a map has as many tiles as it is large, and
//! what is asked of it must cost what is near and no more (docs/dev/world-format.md).
use crate::files::looked;
use std::collections::HashMap;

/// m: the side of its squares, about a tile's of the finest level
const SIDE: f64 = 1024.0;
/// Things with a middle and half a width, by the square their middle is in. Those of one list should be about as large as each other.
#[derive(Clone, Debug)]
pub struct Round<K> { at: HashMap<(i32, i32), Vec<K>>, /** half the widest of them, and a square's side, m */ half: f64, side: f64, many: usize }
impl<K> Default for Round<K> { fn default() -> Self { Round { at: HashMap::new(), half: 0.0, side: SIDE, many: 0 } } }
impl<K: Copy + Ord> Round<K> {
    pub fn new(all: impl Iterator<Item = (K, [f64; 2], f64)>) -> Self {
        let all: Vec<_> = all.collect();
        let half = all.iter().map(|a| a.2).fold(0.0, f64::max);
        let mut r = Round { side: SIDE.max(half * 2.0), half, many: all.len(), ..Self::default() };
        for (k, mid, _) in all { r.at.entry(mid.map(|v| (v / r.side).floor() as i32).into()).or_default().push(k) }
        r
    }
    /// All that may lie within `r` of a place by the longer way, and some that do not, in their own order.
    pub fn near(&self, x: f64, z: f64, r: f64) -> Vec<K> { self.touch([x - r, z - r], [x + r, z + r]) }
    /// the same between two corners
    pub fn touch(&self, lo: [f64; 2], hi: [f64; 2]) -> Vec<K> {
        // (a hair more, for what is asked with a little to spare)
        let more = self.half * 1.05 + 1.0;
        let [x0, z0] = lo.map(|v| ((v - more) / self.side).floor() as i32);
        let [x1, z1] = hi.map(|v| ((v + more) / self.side).floor() as i32);
        let squares = (i64::from(x1) - i64::from(x0) + 1).max(0).saturating_mul((i64::from(z1) - i64::from(z0) + 1).max(0));
        let mut v: Vec<K> = if squares <= self.at.len() as i64 {
            (x0..=x1).flat_map(|x| (z0..=z1).map(move |z| (x, z))).filter_map(|k| self.at.get(&k)).flatten().copied().collect()
        } else {
            looked(self.at.len());
            self.at.iter().filter(|(k, _)| (x0..=x1).contains(&k.0) && (z0..=z1).contains(&k.1)).flat_map(|(_, v)| v).copied().collect()
        };
        looked(v.len());
        v.sort_unstable();
        v
    }
    pub fn len(&self) -> usize { self.many }
    pub fn is_empty(&self) -> bool { self.many == 0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn it_finds_what_going_through_all_of_them_finds() {
        let all: Vec<(u32, [f64; 2], f64)> = (0..4000u32).map(|i| { let f = |n: u32| f64::from(i.wrapping_mul(n) % 40_000) - 20_000.0; (i, [f(7919), f(104_729)], 300.0 + f64::from(i % 7) * 50.0) }).collect();
        let r = Round::new(all.iter().copied());
        let off = |a: &(u32, [f64; 2], f64), x: f64, z: f64| ((a.1[0] - x).abs() - a.2).max((a.1[1] - z).abs() - a.2).max(0.0);
        for (x, z, far) in [(0.0, 0.0, 0.0), (19_900.0, -300.0, 5600.0), (-7000.0, 7000.0, 900.0), (9e8, 9e8, 100.0), (0.0, 0.0, 1e9), (0.0, 0.0, f64::INFINITY)] {
            let want: Vec<u32> = all.iter().filter(|a| off(a, x, z) <= far).map(|a| a.0).collect();
            let got = r.near(x, z, far);
            assert!(got.windows(2).all(|w| w[0] < w[1]));
            assert_eq!(got.into_iter().filter(|k| off(&all[*k as usize], x, z) <= far).collect::<Vec<_>>(), want);
        }
        assert!(Round::<u32>::default().near(0.0, 0.0, 1e9).is_empty());
    }
}
