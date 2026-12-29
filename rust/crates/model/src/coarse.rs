//! Plainer copies of a mesh for further off. Corners that lie in one cell of a grid, look the same way and have about the
//! same place on their picture become one; what is left of a triangle that has two corners in one cell is nothing. It
//! takes any mesh, closed or not, and a millimetre of it at a time: a page can do it between two pictures.
use crate::{Pace, made::Point};
use std::collections::HashMap;

/// `tris`: as many are wanted at most; `size`: of the whole vehicle, m. The corners of the copy are corners of the whole.
pub async fn coarser(at: &[Point], idx: &[u32], tris: usize, size: f32, pace: &Pace) -> Vec<u32> {
    if idx.len() / 3 <= tris { return idx.to_vec() }
    let mut cell = size / 700.0;
    let mut best = vec![];
    for turn in 0..14 {
        best = with(at, idx, cell, turn > 6, pace).await;
        let n = best.len() / 3;
        if n <= tris { break }
        // (a surface has as many as the square of how fine it is)
        cell *= ((n as f32 / tris as f32).sqrt()).clamp(1.15, 2.5);
    }
    best
}
/// `rough`: the place on the picture is let go as well
async fn with(at: &[Point], idx: &[u32], cell: f32, rough: bool, pace: &Pace) -> Vec<u32> {
    let mut of: HashMap<([i32; 3], u8, [i16; 2]), (u32, [f64; 3], u32)> = HashMap::new();
    let mut home = vec![u32::MAX; at.len()];
    let mut cells: Vec<(u32, [f64; 3], u32)> = vec![];
    let key = |p: &Point| {
        let n = p.n.map(i32::from);
        let k = (0..3).fold(0, |b, k| if n[k].abs() > n[b].abs() { k } else { b });
        (p.at.map(|v| (v / cell).floor() as i32), (k * 2) as u8 + u8::from(n[k] < 0), if rough { [0; 2] } else { p.uv.map(|v| (v * 24.0).floor().clamp(-3e4, 3e4) as i16) })
    };
    for (i, v) in idx.iter().enumerate() {
        let v = *v as usize;
        if home[v] == u32::MAX {
            let next = cells.len() as u32;
            let c = of.entry(key(&at[v])).or_insert_with(|| { cells.push((0, [0.0; 3], 0)); (next, [0.0; 3], 0) }).0;
            home[v] = c;
            let c = &mut cells[c as usize];
            for k in 0..3 { c.1[k] += f64::from(at[v].at[k]) }
            c.2 += 1;
        }
        if i % 2048 == 2047 { pace.did(8192).await }
    }
    // each is the corner nearest to the middle of those in its cell
    let mut near = vec![(f64::INFINITY, 0u32); cells.len()];
    for (v, h) in home.iter().enumerate() {
        if *h == u32::MAX { continue }
        let c = &cells[*h as usize];
        let d: f64 = (0..3).map(|k| (f64::from(at[v].at[k]) - c.1[k] / f64::from(c.2)).powi(2)).sum();
        if d < near[*h as usize].0 { near[*h as usize] = (d, v as u32) }
        if v % 4096 == 4095 { pace.did(4096).await }
    }
    let mut out = vec![];
    for (i, t) in idx.chunks_exact(3).enumerate() {
        let c = [0, 1, 2].map(|k| near[home[t[k] as usize] as usize].1);
        if c[0] != c[1] && c[1] != c[2] && c[0] != c[2] { out.extend(c) }
        if i % 4096 == 4095 { pace.did(4096).await }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_ball_gets_plainer_and_stays_a_ball() {
        let (n, mut at, mut idx) = (120u32, vec![], vec![]);
        for i in 0..=n { for k in 0..=n {
            let (a, b) = (std::f32::consts::PI * i as f32 / n as f32, std::f32::consts::TAU * k as f32 / n as f32);
            let d = [a.sin() * b.cos(), a.cos(), a.sin() * b.sin()];
            at.push(Point { at: d, n: [(d[0] * 127.0) as i8, (d[1] * 127.0) as i8, (d[2] * 127.0) as i8, 0], uv: [k as f32 / n as f32, i as f32 / n as f32], uv2: [0.0; 2], tint: [255; 4] });
            if i < n && k < n { let o = i * (n + 1) + k; idx.extend([o, o + 1, o + n + 1, o + 1, o + n + 2, o + n + 1]) }
        } }
        let mut was = idx.len() / 3;
        for want in [8000, 1500, 300] {
            let c = crate::now(coarser(&at, &idx, want, 2.0, &Pace::none()));
            let k = c.len() / 3;
            assert!(k <= want && k > want / 8 && k < was, "{k} of {want}");
            for a in 0..3 { let m = c.iter().map(|i| at[*i as usize].at[a]).fold(f32::MIN, f32::max); assert!(m > 0.8, "{m}") }
            was = k
        }
    }
}
