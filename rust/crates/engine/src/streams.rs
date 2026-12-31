//! The ground a stream runs in: a bed under the water, a clean waterline, and the banks the survey measured
//! (`world/streambed.ts`). A map's ground is read every few metres and a small river is 3 to 15 m wide, so the bake says
//! how wide the water is and how high the ground stands past its edge. `Beds::carve` is that, as a change to a height.
//! `x` east, `z` south. Water without measured banks changes nothing here.
use crate::{plan::{Mix, Plan}, water::{Stream, Wet}};
use piedmont_core::Long;
use std::{collections::HashMap, hash::BuildHasherDefault, sync::{atomic::{AtomicU8, Ordering::Relaxed}, Arc}};

/// m past the waterline where each bank was measured; the last is where the channel ends
const BANK_AT: [f64; 4] = [1.0, 2.5, 5.0, 8.0];
pub const REACH: f64 = BANK_AT[3];
const CELL: f64 = 16.0;
/// m past the end of a line, or into the mouth of a culvert, over which its channel is gone
const END: f64 = 1.5;
/// ground this little over the water is still over it
const DRY: f64 = 0.06;

/// how deep a stream is in its middle: nobody measured it, so it goes by its width and what it runs over (0 mud, 1 sand, 2 gravel, 3 rock)
pub fn mid_depth(width: f64, bed: u8) -> f64 { (0.1 + width * if bed >= 2 { 0.04 } else { 0.055 }).min(1.6) }
/// and `q` of the way from the middle to the edge
pub fn depth_at(mid: f64, q: f64) -> f64 { if q >= 1.0 { 0.0 } else { mid * (1.0 - q * q * q * q) } }

/// what was measured beside a stream: heights over the water in tenths of a metre, four on the left of the flow and four on the right, how rough it is, 0 to 9, what it runs over, and where it goes under a fill
#[derive(Clone, Default)]
#[derive(Debug)]
pub struct Banks { pub up: Vec<u8>, pub rough: Vec<u8>, pub bed: u8, pub under: Vec<(usize, usize)>, /** the rock the bake found under it, and how much of its roughness that let count */ pub rock: Option<String>, pub counted: f64, /** the row of the region's colours, how many stones lie in it against the usual, and whether the region was asked (`Wet::settle`) */ pub look: u8, pub stones: f64, pub settled: bool }
impl Banks { pub fn piped(&self, i: usize) -> bool { self.under.iter().any(|u| i >= u.0 && i <= u.1) } }

/// a place by a stream: `d` m to the waterline, less than nothing in the water; `q`: 0 in the middle and 1 at the edge; `level`: how high the water stands; `out`: the way from the middle; `whole`: 1, and 0 past an open end
#[derive(Clone, Copy, Debug)]
pub struct Near { pub d: f64, pub q: f64, pub level: f64, pub half: f64, pub bed: u8, /** its row of `Regions::table` */ pub look: u8, /** how many stones lie here against the usual */ pub stones: f64, pub rough: f64, pub slope: f64, pub out: [f64; 2], pub whole: f64, line: u32, i: u32, t: f64, left: bool }
impl Near {
    /// how much of the ground here is the stream's own: 1 in the water, 0 up the bank
    pub fn share(&self) -> f64 { let to = [1.2, 2.0, 3.0, 4.0][usize::from(self.bed.min(3))]; self.whole * (1.0 - (self.d - 0.5) / (to - 0.5)).clamp(0.0, 1.0) }
}
/// what runs through one of the squares the world is asked by; `road`: can a road come near what is asked there? 1 yes, 2 no, and 0 nobody has looked
#[derive(Default)]
struct Square { road: AtomicU8, runs: Vec<Run> }
/// a stretch of a stream between two of its points, with all that is asked of it some million times for a tile; `wide`: how wide the water is at each end
#[derive(Clone, Copy)]
struct Run { who: u32, i: u32, a: [f64; 2], d: [f64; 2], l2: f64, wide: [f64; 2] }
impl Run {
    fn of(who: usize, i: usize, a: [f64; 4], b: [f64; 4]) -> Run {
        let d = [b[0] - a[0], a[1] - b[1]];
        Run { who: who as u32, i: i as u32, a: [a[0], -a[1]], d, l2: Some(d[0] * d[0] + d[1] * d[1]).filter(|v| *v > 0.0).unwrap_or(1.0), wide: [a[3], b[3]] }
    }
    /// how far along it a place is, less than 0 before it and more than 1 past it
    fn along(&self, x: f64, z: f64) -> f64 { ((x - self.a[0]) * self.d[0] + (z - self.a[1]) * self.d[1]) / self.l2 }
    /// from its middle `t` of the way along to a place, and half of how wide it is there
    fn off(&self, x: f64, z: f64, t: f64) -> (f64, f64, f64) { (x - self.a[0] - self.d[0] * t, z - self.a[1] - self.d[1] * t, (self.wide[0] + (self.wide[1] - self.wide[0]) * t) / 2.0) }
}
#[derive(Default)]
pub struct Beds { lines: Vec<Arc<Stream>>, cells: HashMap<(i32, i32), Square, BuildHasherDefault<Mix>>, plan: Option<Arc<Plan>> }
fn cell(v: f64) -> i32 { (v / CELL).floor() as i32 }
impl Beds {
    /// `plan`: a road graded into the ground beside a stream stays as it is
    pub fn of(wet: &Wet, plan: &Arc<Plan>) -> Beds {
        let mut b = Beds { lines: wet.streams.iter().filter(|s| s.banks.is_some()).cloned().collect(), ..Beds::default() };
        for (who, l) in b.lines.iter().enumerate() {
            let banks = l.banks.as_ref().unwrap();
            for (i, w) in l.pts.windows(2).enumerate() {
                if banks.piped(i) || banks.piped(i + 1) { continue }
                let r = w[0][3].max(w[1][3]) / 2.0 + REACH;
                let at = |k: usize, s: f64| (cell(w[0][k].min(w[1][k] ) * s - if s > 0.0 { r } else { -r }), cell(w[0][k].max(w[1][k]) * s + if s > 0.0 { r } else { -r }));
                let ((x0, x1), (z1, z0)) = (at(0, 1.0), at(1, -1.0));
                for x in x0..=x1 { for z in z0..=z1 { b.cells.entry((x, z)).or_default().runs.push(Run::of(who, i, w[0], w[1])) } }
            }
        }
        if !b.lines.is_empty() { b.plan = Some(plan.clone()) }
        b
    }
    pub fn none(&self) -> bool { self.lines.is_empty() }
    /// is there a channel anywhere near? This is asked of every height in the world, so it is one look
    pub fn touches(&self, x: f64, z: f64) -> bool { !self.cells.is_empty() && self.cells.contains_key(&(cell(x), cell(z))) }
    /// Every stream within reach, each at its nearest place: the nearest, and then the others. (It is hardly ever more than one, and then there is no list to be made.)
    fn those(&self, c: &Square, x: f64, z: f64) -> (Option<Near>, Vec<Near>) {
        // (each line's nearest stretch first, and all the rest of it only of those)
        let (mut one, mut more): (Option<(&Run, f64)>, Vec<(&Run, f64)>) = (None, vec![]);
        crate::files::looked(1 + c.runs.len());
        for r in &c.runs {
            let (ex, ez, half) = r.off(x, z, r.along(x, z).clamp(0.0, 1.0));
            if ex * ex + ez * ez >= (half + REACH) * (half + REACH) { continue }
            let d = ex.long(ez) - half;
            if let Some(h) = one.iter_mut().chain(&mut more).find(|n| n.0.who == r.who) { if d < h.1 { *h = (r, d) } continue }
            if one.is_none() { one = Some((r, d)) } else { more.push((r, d)) }
        }
        let near = |(r, d): (&Run, f64)| {
            let (l, k) = (&self.lines[r.who as usize], r.i as usize);
            let banks = l.banks.as_ref().unwrap();
            let (a, b) = (l.pts[k], l.pts[k + 1]);
            let ([ax, az], [dx, dz], raw) = (r.a, r.d, r.along(x, z));
            let t = raw.clamp(0.0, 1.0);
            let (ex, ez, half) = r.off(x, z, t);
            let q = ex.long(ez);
            // past the end of the line, or in the fill a culvert goes into
            let past = if raw < 0.0 && (k == 0 || banks.piped(k - 1)) { -raw } else if raw > 1.0 && (k + 2 == l.pts.len() || banks.piped(k + 2)) { raw - 1.0 } else { 0.0 };
            let len = r.l2.sqrt();
            let n = l.pts.len();
            let (p, e) = (l.pts[k.saturating_sub(2)], l.pts[(k + 2).min(n - 1)]);
            Near {
                d, q: q / half, half, bed: banks.bed, look: banks.look, stones: banks.stones, line: r.who, i: r.i, t, level: a[2] + (b[2] - a[2]) * t, rough: f64::from(banks.rough.get(k).copied().unwrap_or(0)),
                slope: (p[2] - e[2]).max(0.0) / (e[0] - p[0]).long(e[1] - p[1]).max(1e-6),
                out: if q > 1e-6 { [ex / q, ez / q] } else { [-dz / len, dx / len] },
                // z is south, so what is left of the flow has the other sign than on paper
                left: dx * (z - az) - dz * (x - ax) < 0.0, whole: (1.0 - past * len / END).max(0.0),
            }
        };
        if more.is_empty() { return (one.map(near), vec![]) }
        let mut all: Vec<Near> = one.into_iter().chain(more).map(near).collect();
        all.sort_by(|a, b| a.d.total_cmp(&b.d));
        (Some(all.remove(0)), all)
    }
    /// is a place in a channel, or nearer than `by` to one? `by` is `REACH` at most; the same as `near` says, for whoever asks it of every plant
    pub fn wet(&self, x: f64, z: f64, by: f64) -> bool {
        let Some(c) = self.cells.get(&(cell(x), cell(z))) else { return false };
        crate::files::looked(1 + c.runs.len());
        c.runs.iter().any(|r| {
            let (ex, ez, half) = r.off(x, z, r.along(x, z).clamp(0.0, 1.0));
            let reach = half + by;
            reach > 0.0 && ex * ex + ez * ez < reach * reach
        })
    }
    /// the nearest stream within reach
    pub fn near(&self, x: f64, z: f64) -> Option<Near> { self.cells.get(&(cell(x), cell(z))).and_then(|c| self.those(c, x, z).0) }
    /// the ground beside or in one stream; `h` is what it goes back to at the end of the channel
    fn by(&self, n: &Near, h: f64) -> f64 {
        if n.d <= 0.0 { return n.level - depth_at(mid_depth(n.half * 2.0, n.bed), n.q) }
        let up = &self.lines[n.line as usize].banks.as_ref().unwrap().up;
        let o = n.i as usize * 8 + if n.left { 0 } else { 4 };
        let k = (0..3).find(|k| n.d <= BANK_AT[*k]).unwrap_or(3);
        let read = |j: usize| { let v = |i: usize| (f64::from(up[i]) / 10.0).max(DRY); v(o + j) + (v(o + 8 + j) - v(o + j)) * n.t };
        let (from, low) = if k > 0 { (BANK_AT[k - 1], read(k - 1)) } else { (0.0, 0.0) };
        let up = low + (read(k) - low) * ((n.d - from) / (BANK_AT[k] - from));
        let out = ((n.d - BANK_AT[2]) / (REACH - BANK_AT[2])).clamp(0.0, 1.0);
        (n.level + up) * (1.0 - out) + h * out
    }
    /// how high the ground is there, which without the stream is `h`
    pub fn carve(&self, x: f64, z: f64, h: f64) -> f64 {
        let (cx, cz) = (cell(x), cell(z));
        let Some(c) = self.cells.get(&(cx, cz)) else { return h };
        let (Some(first), more) = self.those(c, x, z) else { return h };
        let (mut sum, mut by) = (0.0, 0.0);
        for n in std::iter::once(&first).chain(&more) {
            // where two streams meet the nearer one decides, over a couple of metres
            let w = (1.0 - (n.d - first.d) / 2.0).clamp(0.0, 1.0) * ((REACH - n.d) / 3.0 + 1e-4).min(1.0);
            if w <= 0.0 { continue }
            sum += w * (self.by(n, h) - h) * n.whole;
            by += w;
        }
        if by <= 0.0 { return h }
        // the road stays: a stream that goes under one goes through a pipe or under a bridge
        // (most of a stream is far from any road, and that is asked once for a whole square)
        let road = match c.road.load(Relaxed) {
            0 => {
                let mid = |c: i32| (f64::from(c) + 0.5) * CELL;
                let near = self.plan.as_ref().and_then(|p| p.kerb(mid(cx), mid(cz))).is_some_and(|d| d < CELL * 0.71 + 6.5);
                c.road.store(2 - u8::from(near), Relaxed);
                near
            }
            v => v == 1,
        };
        let keep = self.plan.as_ref().filter(|_| road).and_then(|p| p.kerb_in(x, z, 2.4)).map_or(0.0, |d| (1.0 - (d - 0.4) / 2.0).clamp(0.0, 1.0));
        h + sum / by * (1.0 - keep)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_channel_is_cut() {
        // it runs east, 6 m wide, and the bank on its left (north) is 1 m high and on its right 2 m
        let up = [10, 10, 10, 10, 20, 20, 20, 20].repeat(3);
        let wet = Wet::read(&serde_json::json!({ "lines": [{ "id": "a", "width_m": 6, "bed": "sandy", "rough": "555", "pts": [[0, 0, 5], [50, 0, 5], [100, 0, 5]], "banks": up }] }));
        let b = Beds::of(&wet, &Arc::new(Plan::default()));
        let at = |z: f64| b.carve(50.0, z, 9.0);
        assert!((at(0.0) - (5.0 - 0.43)).abs() < 1e-9 && (at(3.0) - 5.0).abs() < 1e-9);
        assert!((at(-4.0) - 6.0).abs() < 1e-9 && (at(4.0) - 7.0).abs() < 1e-9 && at(-11.1) == 9.0 && at(40.0) == 9.0);
        assert!(b.near(50.0, 3.2).unwrap().share() == 1.0 && b.carve(-1.6, 0.0, 9.0) > 8.9);
    }
}
