//! The ground along a stream, drawn finely (`world/streammesh.ts`). A tile's posts stand almost four metres apart, which
//! holds no waterline: the squares a stream goes through are taken out of the tile and drawn again as smaller ones on
//! the true ground (the engine's streams.rs). A side that is shared with a square left as it was stays as straight as that one's.
use piedmont_core::terrain::rim;
use piedmont_engine::{files::breath, plan::Plan, site::Tile, streams::Near};
use piedmont_render::{way, Corner, Thing};
use std::collections::HashMap;

/// into how many a square's side is cut, and how near its water a corner has to be, m
const CUT: usize = 3;
const NEAR: f64 = 5.5;
/// how far a lap runs down behind an edge where one side has points that the other has not, m
const LAP: f32 = 0.25;

/// what the ground is made of there, in the fourth number of the way it faces: less than nothing, by the row of the region's beds and how much of it there is
fn made(n: Option<&Near>) -> i16 { n.map_or(0, |n| -(i16::from(n.look.min(31)) * 1023 + (n.share() * 1022.0).round() as i16)) }
fn corner(t: &Tile, x: f64, z: f64, y: f64, uv: [f32; 2]) -> Corner {
    let slope = |dx: f64, dz: f64| (t.beside(x + dx, z + dz).unwrap_or(y) - t.beside(x - dx, z - dz).unwrap_or(y)) / 1.2;
    let (a, b) = (slope(0.6, 0.0), slope(0.0, 0.6));
    let l = (a * a + b * b + 1.0).sqrt();
    let mut n = way([(-a / l) as f32, (1.0 / l) as f32, (-b / l) as f32]);
    n[3] = made(t.beds.get().and_then(|b| b.near(x, z)).as_ref());
    Corner { at: [x as f32, y as f32, z as f32], n, uv }
}
/// `sunk`: how far each post was put down under a street
pub async fn cut(t: &Tile, plan: &Plan, sunk: &[f32], ground: &mut Vec<Corner>, idx: &mut Vec<u32>) -> Vec<Thing> {
    let Some(beds) = t.beds.get().filter(|b| !b.none()) else { return vec![] };
    let (cols, rows) = (t.mesh.cols, t.mesh.rows);
    let mut far = vec![f32::MAX; cols * rows];
    let mut any = false;
    let mut moved: HashMap<usize, Corner> = HashMap::new();
    for i in 0..cols * rows {
        if i % 512 == 511 { breath().await }
        let [x, y, z] = [0, 1, 2].map(|k| f64::from(t.mesh.pos[i * 3 + k]));
        if !beds.touches(x, z) { continue }
        let Some(n) = beds.near(x, z) else { continue };
        any = true;
        far[i] = n.d as f32;
        let c = corner(t, x, z, beds.carve(x, z, y) - f64::from(sunk[i]), ground[i].uv);
        moved.insert(i, c);
        ground[i] = c;
        if moved.len() % 64 == 63 { breath().await }
    }
    if !any { return vec![] }
    // the wall round the tile begins at the posts of its edge, and goes down with them
    let edge = rim(cols, rows);
    let n = cols * rows;
    for (k, r) in edge.iter().enumerate() { if let Some(c) = moved.get(r) { let by = ground[n + k].at[1] - c.at[1]; for j in [n + k, n + k + edge.len()] { ground[j].at[1] -= by } } }
    if !t.fine { return vec![] }
    let split = |i: usize, k: usize| i < cols - 1 && k < rows - 1 && [0, 1, cols, cols + 1].iter().any(|o| f64::from(far[k * cols + i + o]) < NEAR);
    let mut gone = vec![];
    // (the points that squares share, by row and column of the finer grid; 0: not made yet, for that is a post)
    let across = (cols - 1) * CUT + 1;
    let mut points = vec![0u32; across * ((rows - 1) * CUT + 1)];
    let mut new: Vec<u32> = vec![];
    let mut spots = vec![];
    for k in 0..rows - 1 { for i in 0..cols - 1 {
        if !split(i, k) { continue }
        gone.push(k * (cols - 1) + i);
        breath().await;
        let q = [0, 1, cols, cols + 1].map(|o| k * cols + i + o);
        // (outside the tile there is nothing to be straight for, but the tile beside it draws its own side: straight is what both agree on)
        let beside = [k > 0 && split(i, k - 1), split(i + 1, k), split(i, k + 1), i > 0 && split(i - 1, k)];
        let g = q.map(|c| ground[c]);
        let at = |u: usize, v: usize| -> (f64, f64, [f32; 5]) {
            let (a, b) = (u as f32 / CUT as f32, v as f32 / CUT as f32);
            let mix = |f: &dyn Fn(usize) -> f32| (f(0) * (1.0 - a) + f(1) * a) * (1.0 - b) + (f(2) * (1.0 - a) + f(3) * a) * b;
            let p = [mix(&|c| g[c].at[0]), mix(&|c| g[c].at[1]), mix(&|c| g[c].at[2]), mix(&|c| g[c].uv[0]), mix(&|c| g[c].uv[1])];
            (f64::from(p[0]), f64::from(p[2]), p)
        };
        let mut own = [[0u32; CUT + 1]; CUT + 1];
        for (v, row) in own.iter_mut().enumerate() { for (u, o) in row.iter_mut().enumerate() {
            let post = (u % CUT == 0 && v % CUT == 0).then(|| q[u / CUT + v / CUT * 2]);
            if let Some(p) = post { *o = p as u32; continue }
            let key = (k * CUT + v) * across + i * CUT + u;
            if points[key] != 0 { *o = points[key]; continue }
            let (mut x, mut z, mut p) = at(u, v);
            let straight = v == 0 && !beside[0] || u == CUT && !beside[1] || v == CUT && !beside[2] || u == 0 && !beside[3];
            let c = if straight {
                let mut c = corner(t, x, z, f64::from(p[1]), [p[3], p[4]]);
                c.at[1] = p[1];
                c
            } else {
                // a point close to the waterline goes on to it, so that it is a line and not a stair; of a stream too narrow for that the middle must not be missed
                let step = f64::from((g[1].at[0] - g[0].at[0]).hypot(g[1].at[2] - g[0].at[2])) / CUT as f64;
                if let Some(n) = beds.near(x, z).filter(|n| n.whole > 0.0) {
                    let off = if n.half > step * 0.8 { n.d } else { n.d + n.half };
                    if off.abs() < step * 0.45 {
                        (x, z) = (x - n.out[0] * off, z - n.out[1] * off);
                        if let Some((w, _)) = t.place(x, z) { if let Some((w0, _)) = t.place(f64::from(p[0]), f64::from(p[2])) { p[3] += (w[0] - w0[0]) as f32; p[4] += (w[1] - w0[1]) as f32 } }
                    }
                }
                let (a, b) = (u as f64 / CUT as f64, v as f64 / CUT as f64);
                let s = q.map(|c| f64::from(sunk[c]));
                let down = (s[0] * (1.0 - a) + s[1] * a) * (1.0 - b) + (s[2] * (1.0 - a) + s[3] * a) * b;
                corner(t, x, z, t.beside(x, z).unwrap_or(f64::from(p[1])) - down, [p[3], p[4]])
            };
            *o = ground.len() as u32;
            spots.push(c.at);
            ground.push(c);
            points[key] = *o;
        } }
        for v in 0..CUT { for u in 0..CUT { let (a, b, c, d) = (own[v][u], own[v][u + 1], own[v + 1][u], own[v + 1][u + 1]); new.extend([a, c, b, b, c, d]) } }
        // a lap wherever the square next door has not these points: both lie on one line, but not to the last bit
        for (s, _) in beside.iter().enumerate().filter(|b| !b.1) {
            let line: [u32; CUT + 1] = std::array::from_fn(|j| match s { 0 => own[0][j], 1 => own[j][CUT], 2 => own[CUT][j], _ => own[j][0] });
            let low = line.map(|p| { let mut c = ground[p as usize]; c.at[1] -= LAP; ground.push(c); ground.len() as u32 - 1 });
            for j in 0..CUT { let (a, b, c, d) = (line[j], line[j + 1], low[j], low[j + 1]); new.extend([a, c, b, b, c, d]) }
        }
    } }
    // the squares that were cut come out of the tile; the wall after them stays
    let mut g = gone.into_iter().peekable();
    let squares = (cols - 1) * (rows - 1);
    let mut left = Vec::with_capacity(idx.len() + new.len());
    for (i, c) in idx.chunks_exact(6).enumerate() {
        if i % 16_384 == 16_383 { breath().await }
        if i < squares && g.next_if_eq(&i).is_some() { continue }
        left.extend_from_slice(c);
    }
    left.extend(new);
    *idx = left;
    breath().await;
    // (a square is some 3.7 m wide)
    let wide = (0..3).step_by(2).map(|k| (t.mesh.pos[3 + k] - t.mesh.pos[k]).powi(2)).sum::<f32>().sqrt();
    crate::props::rocks(beds, plan, &spots, f64::from(wide).powi(2) / (CUT * CUT) as f64).await
}
