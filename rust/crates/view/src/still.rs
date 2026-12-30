//! What the three looks of the menu show (`style/three.rs`): pictures the game takes of itself when the menu opens. The world from low
//! beside the player and from near before them, the vehicle in hand with nothing round it, and the map on paper. Each is drawn by the
//! renderer that draws the game, by a rule that knows no place: all of it is told from where the player is.
use crate::{light::Sun, style::three::Prints, things, Atlas};
use piedmont_engine::{Game, Start, World};
use piedmont_render::{wgpu, Gpu, Level, Scene, COLOR, DARK};

type V = [f64; 3];
fn less(a: V, b: V) -> V { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn unit(a: V) -> V { let l = dot(a, a).sqrt().max(1e-9); a.map(|v| v / l) }
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
/// where a picture is taken from, what is in its middle, and how many degrees it is high
#[derive(Clone, Copy, Debug)]
struct From { eye: V, at: V, fov: f64 }

/// so many pictures one after the other until light and shade have settled, and the last one: red, green, blue
fn shoot(g: &Gpu, s: &mut Scene, sun: &mut Sun, w: &World, size: [u32; 2], n: usize) -> Result<Vec<u8>, String> {
    let canvas = g.canvas(size);
    let view = canvas.create_view(&Default::default());
    for _ in 0..n { crate::draw(g, s, sun, w, None, None, &view, size); g.device.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| e.to_string())?; }
    let copy = g.copy(&canvas, |_| ());
    g.device.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| e.to_string())?;
    copy.rgb()
}
fn seen_from(g: &Gpu, s: &mut Scene, sun: &mut Sun, w: &mut World, from: From, size: [u32; 2]) -> Result<Vec<u8>, String> {
    let c = &mut w.camera;
    let was = (c.eye, c.at, c.up, c.fov);
    (c.eye, c.at, c.up, c.fov) = (from.eye, from.at, [0.0, 1.0, 0.0], from.fov);
    let out = shoot(g, s, sun, w, size, 5);
    let c = &mut w.camera;
    (c.eye, c.at, c.up, c.fov) = was;
    out
}
/// How much of each dot the things of a world cover, 0 to 255, by drawing their triangles nine times as fine: a vehicle is cut out along them.
fn cover(w: &World, from: From, size: [u32; 2]) -> Vec<u8> {
    const N: usize = 3;
    let [wide, high] = size.map(|v| v as usize * N);
    let (f, half) = (unit(less(from.at, from.eye)), (from.fov.to_radians() / 2.0).tan());
    let r = unit(cross(f, [0.0, 1.0, 0.0]));
    let u = cross(r, f);
    let (stuff, mut fine) = (crate::stuff(), vec![false; wide * high]);
    let shapes = &stuff.shapes;
    for t in things(w).iter().filter(|t| t.shape != DARK) {
        let Some((start, n, _)) = shapes.parts.get(t.shape as usize).copied() else { continue };
        let place = |i: u32| {
            let p = shapes.corners[i as usize].at;
            let at: V = std::array::from_fn(|k| (0..3).map(|j| f64::from(t.m[k][j]) * f64::from(p[j])).sum::<f64>() + f64::from(t.m[k][3]));
            let d = less(at, from.eye);
            let deep = dot(d, f);
            (deep > 0.05).then(|| [(0.5 + dot(d, r) / deep / half * high as f64 / wide as f64 / 2.0) * wide as f64, (0.5 - dot(d, u) / deep / half / 2.0) * high as f64])
        };
        for c in shapes.idx[start as usize..(start + n) as usize].chunks_exact(3) {
            let (Some(a), Some(b), Some(c)) = (place(c[0]), place(c[1]), place(c[2])) else { continue };
            let side = |p: [f64; 2], q: [f64; 2], x: f64, y: f64| (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
            let whole = side(a, b, c[0], c[1]);
            if whole.abs() < 1e-9 { continue }
            let span = |i: usize, most: usize| { let (lo, hi) = (a[i].min(b[i]).min(c[i]), a[i].max(b[i]).max(c[i])); (lo.floor().max(0.0) as usize, (hi.ceil().max(0.0) as usize).min(most)) };
            let ((x0, x1), (y0, y1)) = (span(0, wide), span(1, high));
            for y in y0..y1 { for x in x0..x1 {
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                if side(a, b, px, py) * whole >= 0.0 && side(b, c, px, py) * whole >= 0.0 && side(c, a, px, py) * whole >= 0.0 { fine[y * wide + x] = true }
            } }
        }
    }
    (0..size[1] as usize).flat_map(|y| (0..size[0] as usize).map(move |x| (x, y))).map(|(x, y)| {
        let n = (0..N * N).filter(|i| fine[(y * N + i / N) * wide + x * N + i % N]).count() as f32 / (N * N) as f32;
        // (the outermost dots have some of the sky in them)
        (((n - 0.2) / 0.75).clamp(0.0, 1.0) * 255.0) as u8
    }).collect()
}
/// a picture with each of its smaller sizes; from the fourth on they are soft, so that one can be drawn large again as what is out of focus
fn sizes(size: [u32; 2], rgba: Vec<u8>) -> Vec<Level> {
    let mut out = vec![Level { size, rgba }];
    while out.len() < 7 && out.last().unwrap().size.iter().all(|v| *v > 8) {
        let l = out.last().unwrap();
        let [w, h] = l.size.map(|v| v as usize);
        let half = [w / 2, h / 2];
        let mut rgba = Vec::with_capacity(half[0] * half[1] * 4);
        for y in 0..half[1] { for x in 0..half[0] {
            let at = [[0, 0], [1, 0], [0, 1], [1, 1]].map(|[i, j]| ((y * 2 + j) * w + x * 2 + i) * 4);
            // (what is not there has no colour to give)
            let all: u32 = at.iter().map(|a| u32::from(l.rgba[a + 3])).sum();
            for k in 0..3 { rgba.push(if all == 0 { 0 } else { (at.iter().map(|a| u32::from(l.rgba[a + k]) * u32::from(l.rgba[a + 3])).sum::<u32>() / all) as u8 }) }
            rgba.push((all / 4) as u8)
        } }
        let size = half.map(|v| v as u32);
        if out.len() >= 3 { for _ in 0..3 { soften(&mut rgba, half, if out.len() == 3 { 7 } else { 2 }) } }
        out.push(Level { size, rgba })
    }
    out
}
/// each dot is the middle of those about it, along and then down
fn soften(rgba: &mut [u8], [w, h]: [usize; 2], r: usize) {
    for (n, lines, step, next) in [(w, h, 4, w * 4), (h, w, w * 4, 4)] {
        let mut line = vec![0u32; n];
        for l in 0..lines { for k in 0..4 {
            let at = |i: usize| l * next + i * step + k;
            for (i, v) in line.iter_mut().enumerate() { *v = u32::from(rgba[at(i)]) }
            for i in 0..n { let (a, b) = (i.saturating_sub(r), (i + r).min(n - 1)); rgba[at(i)] = (line[a..=b].iter().sum::<u32>() / (b - a + 1) as u32) as u8 }
        } }
    }
}
fn solid(rgb: &[u8]) -> Vec<u8> { rgb.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect() }
/// the colour most of it is painted in: of all that has one, by how much of it there is
fn paint(rgba: &[u8]) -> [f32; 3] {
    let mut all = [([0.0f64; 3], 0.0f64); 24];
    for p in rgba.chunks_exact(4).filter(|p| p[3] > 200) {
        let c = [p[0], p[1], p[2]].map(|v| f64::from(v) / 255.0);
        let (most, least) = (c[0].max(c[1]).max(c[2]), c[0].min(c[1]).min(c[2]));
        let much = most - least;
        if much < 0.12 { continue }
        let turn = if most == c[0] { ((c[1] - c[2]) / much).rem_euclid(6.0) } else if most == c[1] { (c[2] - c[0]) / much + 2.0 } else { (c[0] - c[1]) / much + 4.0 };
        let b = &mut all[(turn * 4.0) as usize % 24];
        for i in 0..3 { b.0[i] += c[i] * much }
        b.1 += much
    }
    let b = all.iter().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
    // (one of no colour stands in a blue grey room)
    if b.1 < 400.0 { [0.36, 0.45, 0.55] } else { b.0.map(|v| (v / b.1) as f32) }
}
/// Takes them all, for the menu to be drawn with. `vehicle`: which one is in hand, by its id. `studio`: a scene with nothing in it, which is kept between two times.
#[allow(clippy::too_many_arguments)]
pub fn take(g: &Gpu, s: &mut Scene, sun: &mut Sun, w: &mut World, atlas: &mut Atlas, studio: &mut Option<Scene>, vehicle: &str, size: [u32; 2]) -> Result<Prints, String> {
    let mut out = Prints { of: vehicle.into(), ..Prints::default() };
    // the world, from low beside the player and from near before them
    let (p, (f, _)) = (w.here(), w.heading());
    let r = [-f[1], f[0]];
    let to = |w: &World, ahead: f64, side: f64, up: f64| { let (x, z) = (p[0] + f[0] * ahead + r[0] * side, p[2] + f[1] * ahead + r[1] * side); [x, w.level(x, z, p[1] + 1.0).unwrap_or(p[1]).max(p[1] - 1.5) + up, z] };
    let (wide, near) = (From { eye: to(w, -9.5, -3.6, 1.15), at: to(w, 10.0, -2.2, 0.9), fov: 46.0 }, From { eye: to(w, 5.6, -3.1, 0.85), at: to(w, 0.0, 0.75, 0.05), fov: 44.0 });
    let mut all = vec![solid(&seen_from(g, s, sun, w, wide, size)?)];
    let close = solid(&seen_from(g, s, sun, w, near, size)?);
    // the vehicle, in a world with nothing in it
    let mut game = Game::new(Start { traffic: 0, ..Start::default() }, None)?;
    let v = &mut game.world;
    // (what cannot be without water or a road is shown by its sign alone)
    let there = if v.library.is_car(vehicle) { v.enter(vehicle, None).map(|()| v.place(0.0, 0.0, 0.0)) } else { v.set_mode(vehicle, None) };
    if let Err(e) = &there { println!("no picture of {vehicle}: {e}") }
    for _ in 0..if v.car.is_some() { 40 } else { 2 } { game.frame(1.0 / 60.0); }
    let empty = studio.get_or_insert_with(|| Scene::new(g, COLOR, &crate::stuff()));
    let v = &mut game.world;
    v.set_time("10:00");
    let (p, (f, _)) = (v.here(), v.heading());
    let from = |far: f64| { let a = 0.62f64; let (s, c) = a.sin_cos(); let d = [f[0] * c - f[1] * s, f[1] * c + f[0] * s]; let mid = [p[0], p[1] + 0.55, p[2]]; From { eye: [mid[0] + d[0] * far, mid[1] + far * 0.13, mid[2] + d[1] * far], at: mid, fov: 26.0 } };
    // (as near as it can be with all of it in the picture)
    let small = [size[0] / 8, size[1] / 8];
    let mut far = 3.0;
    let look = loop { let l = from(far); let b = bounds(&cover(v, l, small), small); if things(v).is_empty() || far > 90.0 || (b[0] > 0.03 && b[1] > 0.03 && b[2] < 0.97 && b[3] < 0.97 && b[2] > b[0]) { break l } far *= 1.12 };
    let rgb = seen_from(g, empty, &mut Sun::default(), v, look, size)?;
    let cut = cover(v, look, size);
    out.bounds = bounds(&cut, size).map(|v| v as f32);
    // (an open sky is pale light for a room: its colours are a little deeper there)
    let car: Vec<u8> = rgb.chunks_exact(3).zip(&cut).flat_map(|(p, a)| {
        let c = [p[0], p[1], p[2]].map(|v| (f32::from(v) / 255.0).powf(1.3));
        let grey = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
        let [r, g, b] = c.map(|v| ((grey + (v - grey) * 1.35).clamp(0.0, 1.0) * 255.0) as u8);
        [r, g, b, *a]
    }).collect();
    out.paint = paint(&car);
    all.push(car);
    // the map, which is on paper for this
    if w.site.is_some() {
        let (was, paused, at) = (atlas.open, w.paused, w.here());
        atlas.paper = true;
        let scale = 0.62;
        // (where the player is stands in the middle of what the menu leaves free)
        atlas.see(w, [at[0] - 330.0 / scale, -at[2] - 20.0 / scale, scale]);
        atlas.settle(g, s, w, size);
        out.spot = atlas.spot([at[0], -at[2]], size);
        out.metre = scale as f32 * 0.9;
        all.push(solid(&shoot(g, s, sun, w, size, 1)?));
        atlas.paper = false;
        if !was { atlas.show(w, false); s.chart.hide() }
        w.paused = paused
    } else { all.push(vec![0; (size[0] * size[1] * 4) as usize]) }
    all.push(close);
    out.have = [true, out.bounds[2] > out.bounds[0], w.site.is_some(), true];
    s.pictures(g, &all.into_iter().map(|p| sizes(size, p)).collect::<Vec<_>>());
    Ok(out)
}
/// left, top, right and lower edge of what is there, in parts of the picture
fn bounds(cover: &[u8], [w, h]: [u32; 2]) -> [f64; 4] {
    let mut b = [1.0f64, 1.0, 0.0, 0.0];
    for (i, _) in cover.iter().enumerate().filter(|c| *c.1 > 100) { let (x, y) = (f64::from(i as u32 % w) / f64::from(w), f64::from(i as u32 / w) / f64::from(h)); b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)] }
    b
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_picture_has_its_smaller_ones_and_its_paint() {
        let red: Vec<u8> = (0..64 * 64).flat_map(|i| if i % 3 == 0 { [90, 90, 90, 255] } else { [200, 30, 20, 255] }).collect();
        let p = paint(&red);
        assert!(p[0] > 0.7 && p[1] < 0.2, "{p:?}");
        let l = sizes([64, 64], red);
        assert_eq!(l.iter().map(|l| l.size[0]).collect::<Vec<_>>(), [64, 32, 16, 8]);
        assert!(l.iter().all(|l| l.rgba.len() == (l.size[0] * l.size[1] * 4) as usize));
        assert_eq!(bounds(&[0, 0, 0, 200], [2, 2]), [0.5, 0.5, 0.5, 0.5]);
    }
}
