//! Where a loop or a ramp stands, nothing else does: the road there is not drawn, and there are no trees, lamps, signs and
//! parked cars (`applyRoadSkip` and `applySceneryClear` of `game/stunt/stuntworld.ts`). The houses stay. Under one that lies
//! on a road or beside it (`stunts/rule.rs`) the road stays too.
use piedmont_engine::{parked::Group, stand::Post, stunts::{inside, Bare as Place}};
use piedmont_render::{Foot, Lamp, Part, Thing, Tree, Way};

#[derive(Clone, Copy)]
pub struct Bare<'a>(pub &'a [Place]);
impl Bare<'_> {
    /// `x` east, `z` south
    pub fn has(&self, x: f64, z: f64) -> bool { self.0.iter().any(|q| inside(&q.at, x, -z)) }
    fn road(&self, x: f64, z: f64) -> bool { self.0.iter().any(|q| q.road && inside(&q.at, x, -z)) }
    /// the triangles of a road whose middles are there
    pub fn roads(&self, ways: &[Way], idx: &mut Vec<u32>) {
        if !self.0.iter().any(|q| q.road) { return }
        let mid = |t: &[u32], i: usize| t.iter().map(|k| f64::from(ways[*k as usize].at[i])).sum::<f64>() / 3.0;
        *idx = idx.chunks_exact(3).filter(|t| !self.road(mid(t, 0), mid(t, 2))).flatten().copied().collect()
    }
    /// (what is taken away of these stays in the list with no size: others know them by their number)
    pub fn things(&self, all: &mut [Thing]) {
        if self.0.is_empty() { return }
        for t in all { if self.has(t.m[0][3].into(), t.m[2][3].into()) { for row in &mut t.m { row[..3].fill(0.0) } } }
    }
    pub fn posts(&self, all: &mut Vec<Post>) { all.retain(|p| !self.has(p.at[0], p.at[1])) }
    pub fn trees(&self, all: &mut Vec<Tree>) { all.retain(|t| !self.has(t.at[0].into(), t.at[2].into())) }
    pub fn cars(&self, all: &mut [Group]) { for g in all { g.cars.retain(|c| !self.has(c.at[0], c.at[2])) } }
    /// the lamps, and their poles among the corners of the houses
    pub fn lamps(&self, all: &mut Vec<(Lamp, Post, Foot)>, mut shrink: impl FnMut(std::ops::Range<usize>)) {
        all.retain(|l| { let gone = self.has(l.1.at[0], l.1.at[1]); if let (true, Part::Walls(a, b, _)) = (gone, &l.2.part) { shrink(*a as usize..*b as usize) } !gone })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_road_ends_where_a_loop_begins() {
        let q = [Place { at: [[10.0, -5.0], [20.0, -5.0], [20.0, 5.0], [10.0, 5.0]], road: true }];
        let b = Bare(&q);
        assert!(b.has(15.0, 0.0) && !b.has(9.0, 0.0) && !b.has(15.0, 6.0));
        let way = |x: f32, z: f32| Way { at: [x, 0.0, z], n: [0; 4], road: [0.0; 4], lane: [0.0; 4], kind: [0; 4] };
        let ways: Vec<Way> = (0..4).flat_map(|i| [way(i as f32 * 8.0, -3.0), way(i as f32 * 8.0, 3.0)]).collect();
        let mut idx: Vec<u32> = (0..3).flat_map(|i| [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2]).collect();
        b.roads(&ways, &mut idx);
        // of the three stretches the first has its second half in it, the middle one both, and the last one its first
        assert!(idx.iter().all(|i| !b.has(ways[*i as usize].at[0].into(), 0.0) || idx.len() < 18) && idx[..3] == [0, 1, 2]);
        let (soft, mut all) = ([Place { road: false, ..q[0] }], vec![0, 1, 2, 1, 3, 2]);
        Bare(&soft).roads(&ways, &mut all);
        assert!(all.len() == 6 && Bare(&soft).has(15.0, 0.0));
        let mut p = vec![Post::new([15.0, 1.0], 0.0, 0.1, 2.0), Post::new([25.0, 1.0], 0.0, 0.1, 2.0)];
        b.posts(&mut p);
        assert_eq!(p.len(), 1);
    }
}
