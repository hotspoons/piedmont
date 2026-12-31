//! What the rooms of a building look like from inside, and what of it is solid once it is hollow (the second half of
//! `interiors/rooms.ts`): empty shells, thin walls, the trim of windows and doorways, stairs, steps and lamps.
use super::{cut::{carve, corners, sew, Hole, Tri}, inset, partitions::{pieces, Part, DOORWAY, THICK}, plan::*, stairs, Boxed, Face};
use crate::building::*;
use crate::house::{Mass, Note, What};
use piedmont_core::Long;
use piedmont_engine::plan::{ears, within};

const TRIM: S = [0.90, 0.90, 0.87];
const SILL: S = [0.50, 0.48, 0.45];
/// what a face gives off: nothing, the day outside a window, a lamp's own light
const DAY: f64 = 1.0;
const LAMP: f64 = 2.0;
/// `faces`: walls, ceilings, reveals; `floors`: what is stood and driven on, drawn as well; `slopes`: what carries feet up the stairs, not drawn; `front`: what is outside of a door nobody drew, and always seen
#[derive(Default)]
pub struct Shell { pub faces: Vec<Tri>, pub floors: Vec<Tri>, pub slopes: Vec<[S; 3]>, pub front: Vec<Tri> }

/// the opening a door leaves, `out` metres proud of the wall and `inward` through it
pub fn hole(d: &Door, out: f64, inward: f64) -> Hole { let m = (out - inward) / 2.0; Hole { c: [d.at[0] + d.n[0] * m, d.at[1] + d.n[1] * m, d.z + d.h / 2.0], n: d.n, half: [d.w / 2.0, d.h / 2.0, (out + inward) / 2.0] } }
fn way_hole(q: &Way) -> Hole { let m = THICK / 2.0; Hole { c: [q.at[0] + q.n[0] * m, q.at[1] + q.n[1] * m, q.z + DOORWAY.h / 2.0], n: q.n, half: [DOORWAY.w / 2.0, DOORWAY.h / 2.0, m + 0.05] } }
/// a square room, its partitions and all the height there is, to cut with
fn prism(r: &Room) -> Option<Hole> {
    let g = inset(&r.ring, -THICK)?;
    let (u, v) = ([g[1][0] - g[0][0], g[1][1] - g[0][1]], [g[2][0] - g[1][0], g[2][1] - g[1][1]]);
    let (l, w) = (u[0].long(u[1]), v[0].long(v[1]));
    Some(Hole { c: [(g[0][0] + g[2][0]) / 2.0, (g[0][1] + g[2][1]) / 2.0, 0.0], n: [u[1] / l, -u[0] / l], half: [l / 2.0, 1e5, w / 2.0] })
}
/// `n`: the way it looks, `glow` what it gives off
fn face(out: &mut Vec<Tri>, v: &[S], n: S, tint: S, glow: f64) { Face { v: v.to_vec(), n, tint, glow, laid: None, inside: true }.cut_up(out) }
fn lift3(p: P, z: f64) -> S { [p[0], p[1], z] }
/// an upright box's four sides and its top
fn boxed(out: &mut Vec<Tri>, b: &Boxed, tint: S, inside: bool) {
    let (u, v) = (b.u, [-b.u[1], b.u[0]]);
    let p = |i: f64, j: f64, z: f64| [b.c[0] + u[0] * i * b.half[0] + v[0] * j * b.half[1], b.c[1] + u[1] * i * b.half[0] + v[1] * j * b.half[1], z];
    let mut put = |q: [S; 4], n: S| Face { v: q.to_vec(), n, tint, glow: 0.0, laid: None, inside }.cut_up(out);
    let [lo, hi] = b.z;
    put([p(-1.0, -1.0, hi), p(1.0, -1.0, hi), p(1.0, 1.0, hi), p(-1.0, 1.0, hi)], [0.0, 0.0, 1.0]);
    for (a, c, i, j) in [([-1.0, -1.0], [1.0, -1.0], 0.0, -1.0), ([1.0, -1.0], [1.0, 1.0], 1.0, 0.0), ([1.0, 1.0], [-1.0, 1.0], 0.0, 1.0), ([-1.0, 1.0], [-1.0, -1.0], -1.0, 0.0)] { put([p(a[0], a[1], lo), p(c[0], c[1], lo), p(c[0], c[1], hi), p(a[0], a[1], hi)], [u[0] * i + v[0] * j, u[1] * i + v[1] * j, 0.0]) }
}
/// triangles of an outline with holes in it: a bridge is cut to each
fn flat(ring: &[P], holes: &[Vec<P>]) -> Vec<[P; 3]> {
    let mut r = ccw(ring);
    for h in holes {
        let mut h = ccw(h);
        h.reverse();
        // from the hole's corner to the nearest one of the outline that can be seen from there
        let crosses = |a: P, b: P, q: &[P]| (0..q.len()).any(|i| { let (c, d) = (q[i], q[(i + 1) % q.len()]); let s = |a: P, b: P, c: P| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); s(a, b, c) * s(a, b, d) < -1e-12 && s(c, d, a) * s(c, d, b) < -1e-12 });
        let mut ways: Vec<(f64, usize, usize)> = (0..r.len()).flat_map(|i| (0..h.len()).map(move |j| (i, j))).map(|(i, j)| ((r[i][0] - h[j][0]).long(r[i][1] - h[j][1]), i, j)).collect();
        ways.sort_by(|a, b| a.0.total_cmp(&b.0));
        let Some((_, i, j)) = ways.into_iter().find(|(_, i, j)| !crosses(r[*i], h[*j], &r) && !crosses(r[*i], h[*j], &h)) else { continue };
        let inner: Vec<P> = (0..=h.len()).map(|k| h[(j + k) % h.len()]).chain([r[i]]).collect();
        r.splice(i + 1..i + 1, inner);
    }
    ears(&r).into_iter().map(|t| t.map(|i| r[i])).collect()
}
pub fn shell(it: &Rooms, ground: Ground) -> Shell {
    let mut out = Shell::default();
    let (doors, garage) = (it.doors.iter().map(|d| hole(d, 0.1, WALL + 0.12)).collect::<Vec<_>>(), it.rooms.iter().position(|r| r.usage == Use::Garage));
    let yard = garage.and_then(|g| prism(&it.rooms[g]));
    for (k, r) in it.rooms.iter().enumerate() {
        let (mut mine, mut under, mut above, run) = (vec![], vec![], vec![], super::plan::along(&r.ring));
        for (i, ring) in std::iter::once(&r.ring).chain(&r.holes).enumerate() { for j in 0..ring.len() {
            let (a, c) = (ring[j], ring[(j + 1) % ring.len()]);
            let l = (c[0] - a[0]).long(c[1] - a[1]);
            if l < 0.02 { continue }
            let s = if i > 0 { 1.0 } else { -1.0 };
            let n = [s * (c[1] - a[1]) / l, -s * (c[0] - a[0]) / l, 0.0];
            face(&mut mine, &[lift3(a, r.floor), lift3(c, r.floor), lift3(c, r.ceiling), lift3(a, r.ceiling)], n, r.walls, 0.0);
            // a skirting board
            if ![Use::Garage, Use::Hall, Use::Shop].contains(&r.usage) { let q = |p: P, z: f64| [p[0] + n[0] * 0.014, p[1] + n[1] * 0.014, z]; face(&mut mine, &[q(a, r.floor), q(c, r.floor), q(c, r.floor + 0.11), q(a, r.floor + 0.11)], n, TRIM, 0.0) }
        } }
        let floor = |out: &mut Vec<Tri>, t: [P; 3], up: f64, tint: S, laid: Laid| Face { v: t.map(|p| lift3(p, r.at(p[0], p[1]) + up)).to_vec(), n: [0.0, 0.0, 1.0], tint, glow: 0.0, laid: Some((laid, run)), inside: true }.cut_up(out);
        for t in flat(&r.ring, &r.holes) {
            floor(&mut under, t, 0.0, r.floors, r.laid);
            face(&mut above, &t.map(|p| lift3(p, r.ceiling)), [0.0, 0.0, -1.0], over(r.usage), 0.0)
        }
        // a bathroom is tiled, over whatever the rest of the storey has
        for (_, ring) in r.split.iter().flat_map(|s| &s.parts).filter(|p| p.0 == Part::Bath) { for t in flat(ring, &[]) { floor(&mut under, t, 0.008, TILES[0], Laid::Tile) } }
        for w in it.panes.iter().filter(|w| w.room == k) {
            let mut quad = |g: f64, inward: f64, tint: S, glow: f64| { let h = w.w / 2.0 + g; let p = |u: f64, z: f64| lift3(at(w.at, w.n, u, inward), z); face(&mut mine, &[p(-h, w.z - g), p(h, w.z - g), p(h, w.z + w.h + g), p(-h, w.z + w.h + g)], [-w.n[0], -w.n[1], 0.0], tint, glow) };
            quad(0.07, WALL + 0.012, TRIM, 0.0);
            quad(0.0, WALL + 0.02, [0.80, 0.84, 0.88], DAY)
        }
        // the thin walls that divide it, both sides of them, and the trim round their doorways
        for (a, b, top) in r.split.iter().flat_map(|s| &s.walls).flat_map(pieces) {
            let l = (b[0] - a[0]).long(b[1] - a[1]);
            let u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
            let p = |t: f64, o: f64, z: f64| [a[0] + u[0] * t - u[1] * o, a[1] + u[1] * t + u[0] * o, z];
            let (g, z0) = (THICK / 2.0, if top { r.floor + DOORWAY.h } else { r.floor });
            let slab = |out: &mut Vec<Tri>, t: P, z: P, o: f64, tint: S| for s in [-1.0, 1.0] { face(out, &[p(t[0], s * o, z[0]), p(t[1], s * o, z[0]), p(t[1], s * o, z[1]), p(t[0], s * o, z[1])], [-u[1] * s, u[0] * s, 0.0], tint, 0.0) };
            slab(&mut mine, [0.0, l], [z0, r.ceiling], g, r.walls);
            if !top { slab(&mut mine, [0.0, l], [r.floor, r.floor + 0.11], g + 0.014, TRIM); continue }
            const W: f64 = 0.07;
            let (o, up) = (g + 0.02, z0 + W);
            face(&mut mine, &[p(0.0, -o, z0), p(l, -o, z0), p(l, o, z0), p(0.0, o, z0)], [0.0, 0.0, -1.0], TRIM, 0.0);
            for (t, s) in [(0.0, 1.0), (l, -1.0)] { face(&mut mine, &[p(t, -o, r.floor), p(t, o, r.floor), p(t, o, z0), p(t, -o, z0)], [u[0] * s, u[1] * s, 0.0], TRIM, 0.0) }
            slab(&mut mine, [-W, 0.0], [r.floor, up], o, TRIM);
            slab(&mut mine, [l, l + W], [r.floor, up], o, TRIM);
            slab(&mut mine, [0.0, l], [z0, up], o, TRIM)
        }
        // a shade in a house, a tube in a garage, panels over a shop
        let shade = r.usage == Use::Home || r.usage == Use::Upstairs;
        for p in lamps(r) {
            let ([a, c], down) = (if shade { [0.21, 0.21] } else if r.usage == Use::Garage || r.usage == Use::Hall { [0.62, 0.07] } else { [0.6, 0.3] }, if shade { 0.12 } else { 0.05 });
            let q = |u: f64, v: f64, z: f64| [p[0] + run[0] * u - run[1] * v, p[1] + run[1] * u + run[0] * v, r.ceiling - z];
            face(&mut mine, &[q(-a, -c, down), q(a, -c, down), q(a, c, down), q(-a, c, down)], [0.0, 0.0, -1.0], [0.95, 0.94, 0.90], LAMP);
            for (u, v, u1, v1, nu, nv) in [(-a, -c, a, -c, 0.0, -1.0), (a, -c, a, c, 1.0, 0.0), (a, c, -a, c, 0.0, 1.0), (-a, c, -a, -c, -1.0, 0.0)] { face(&mut mine, &[q(u, v, 0.0), q(u1, v1, 0.0), q(u1, v1, down), q(u, v, down)], [run[0] * nu - run[1] * nv, run[1] * nu + run[0] * nv, 0.0], TRIM, if shade { LAMP } else { 0.0 }) }
        }
        // the wells: in the ceiling of the room a flight leaves, and in the floor of the one it comes to
        let wells = |f: &dyn Fn(&stairs::Stair) -> usize| it.stairs.iter().filter(|s| f(s) == k).map(stairs::Stair::well).collect::<Vec<_>>();
        mine.extend(carve(above, &wells(&|s| s.from)).0);
        let mut holes: Vec<Hole> = doors.iter().zip(&it.doors).filter(|d| d.1.room == k).map(|d| *d.0).collect();
        // the garage stands in the corner of the house: what of the house is inside it is cut away
        let split = yard.filter(|_| garage != Some(k) && r.level == 0);
        holes.extend(split);
        let ways: Vec<Hole> = it.ways.iter().filter(|q| q.from == k || q.to == k).map(way_hole).collect();
        holes.extend(&ways);
        let was = corners(&mine);
        out.faces.extend(sew(carve(mine, &holes).0, &was));
        out.floors.extend(carve(under, &split.into_iter().chain(wells(&|s| s.to)).collect::<Vec<_>>()).0);
        // and its walls are seen from the house's side
        if let Some(g) = split.and_then(|_| inset(&it.rooms[garage?].ring, -THICK)) {
            let mut part = vec![];
            for j in 0..g.len() {
                let (a, c) = (g[j], g[(j + 1) % g.len()]);
                let l = (c[0] - a[0]).long(c[1] - a[1]);
                let n = [(c[1] - a[1]) / l, -(c[0] - a[0]) / l, 0.0];
                if within(&r.ring, (a[0] + c[0]) / 2.0 + n[0] * 0.1, (a[1] + c[1]) / 2.0 + n[1] * 0.1) { face(&mut part, &[lift3(a, r.floor), lift3(c, r.floor), lift3(c, r.ceiling), lift3(a, r.ceiling)], n, r.walls, 0.0) }
            }
            let was = corners(&part);
            out.faces.extend(sew(carve(part, &ways).0, &was));
        }
    }
    for d in &it.doors {
        let p = |u: f64, inward: f64, z: f64| lift3(at(d.at, d.n, u, inward), z);
        let (h, z1, a) = (d.w / 2.0, d.z + d.h, [-d.n[1], d.n[0]]);
        // through the wall: the two jambs, the head, and the threshold to step on
        for s in [-1.0, 1.0] { face(&mut out.faces, &[p(s * h, -0.03, d.z), p(s * h, WALL, d.z), p(s * h, WALL, z1), p(s * h, -0.03, z1)], [-s * a[0], -s * a[1], 0.0], TRIM, 0.0) }
        face(&mut out.faces, &[p(-h, -0.03, z1), p(h, -0.03, z1), p(h, WALL, z1), p(-h, WALL, z1)], [0.0, 0.0, -1.0], TRIM, 0.0);
        face(&mut out.floors, &[p(-h, -0.05, d.z), p(h, -0.05, d.z), p(h, WALL + 0.01, d.z), p(-h, WALL + 0.01, d.z)], [0.0, 0.0, 1.0], SILL, 0.0);
        // a car's door comes down to the drive
        if d.kind == piedmont_engine::doors::Kind::Lift {
            let foot = [-h, h].map(|u| { let q = at(d.at, d.n, u, -1.1); d.z.min(ground(q[0], q[1]).unwrap_or(d.z) - 0.01) });
            if foot[0].min(foot[1]) > d.z - 0.5 { face(&mut out.floors, &[p(-h, -0.05, d.z), p(h, -0.05, d.z), p(h, -1.1, foot[1]), p(-h, -1.1, foot[0])], [0.0, 0.0, 1.0], SILL, 0.0) }
        }
        // a frame round one that nobody drew
        if !d.drawn { for (u0, u1, a, c) in [(-h - 0.1, -h, d.z, z1 + 0.1), (h, h + 0.1, d.z, z1 + 0.1), (-h, h, z1, z1 + 0.1)] { Face { inside: false, ..Face::new(&[p(u0, -0.03, a), p(u1, -0.03, a), p(u1, -0.03, c), p(u0, -0.03, c)], lift3(d.n, 0.0), TRIM) }.cut_up(&mut out.front) } }
    }
    for q in &it.ways {
        // lined and trimmed on both sides, with a sill to step on
        const O: f64 = 0.02;
        const W: f64 = 0.07;
        let (u, n, h, z1) = ([q.n[1], -q.n[0]], q.n, DOORWAY.w / 2.0, q.z + DOORWAY.h);
        let p = |a: f64, v: f64, z: f64| [q.at[0] + u[0] * a + n[0] * v, q.at[1] + u[1] * a + n[1] * v, z];
        face(&mut out.floors, &[p(-h, -O, q.z), p(h, -O, q.z), p(h, THICK + O, q.z), p(-h, THICK + O, q.z)], [0.0, 0.0, 1.0], SILL, 0.0);
        face(&mut out.faces, &[p(-h, -O, z1), p(h, -O, z1), p(h, THICK + O, z1), p(-h, THICK + O, z1)], [0.0, 0.0, -1.0], TRIM, 0.0);
        for s in [-1.0, 1.0] { face(&mut out.faces, &[p(s * h, -O, q.z), p(s * h, THICK + O, q.z), p(s * h, THICK + O, z1), p(s * h, -O, z1)], [-s * u[0], -s * u[1], 0.0], TRIM, 0.0) }
        for (v, s) in [(-O, -1.0), (THICK + O, 1.0)] { for (a, b, c, d) in [(-h - W, -h, q.z, z1 + W), (h, h + W, q.z, z1 + W), (-h, h, z1, z1 + W)] { face(&mut out.faces, &[p(a, v, c), p(b, v, c), p(b, v, d), p(a, v, d)], [n[0] * s, n[1] * s, 0.0], TRIM, 0.0) } }
        let low = it.rooms[q.from].at(q.at[0], q.at[1]);
        if q.z - low > 0.02 { face(&mut out.faces, &[p(-h, -O, low), p(h, -O, low), p(h, -O, q.z), p(-h, -O, q.z)], [-n[0], -n[1], 0.0], SILL, 0.0) }
        for s in &q.steps { boxed(&mut out.faces, s, SILL, true) }
    }
    for s in &it.steps { boxed(&mut out.front, s, SILL, false) }
    for q in &it.aprons {
        let (h, k) = (q.w / 2.0, (q.z - q.low) / q.out);
        let p = |u: f64, v: f64, z: f64| lift3(at(q.at, q.n, u, -v), z);
        let top = [p(-h, 0.0, q.z), p(h, 0.0, q.z), p(h, q.out, q.low), p(-h, q.out, q.low)];
        let mut put = |v: &[S], n: S| Face { inside: false, ..Face::new(v, n, SILL) }.cut_up(&mut out.front);
        put(&top, [q.n[0] * k, q.n[1] * k, 1.0]);
        for s in [-1.0, 1.0] { put(&[p(s * h, 0.0, q.z - 0.6), p(s * h, q.out, q.low - 0.4), p(s * h, q.out, q.low), p(s * h, 0.0, q.z)], [-s * q.n[1], s * q.n[0], 0.0]) }
        out.slopes.extend([[top[0], top[1], top[2]], [top[0], top[2], top[3]]]);
    }
    if let Some(l) = &it.lift {
        // steel doors in a frame, and over them the lamp that says it is there; painted ones on the roof
        let leaf = |out: &mut Vec<Tri>, o: P, n: P, z: f64, steel: S, frame: S, inside: bool| {
            let (h, top) = (LIFT.w / 2.0, z + LIFT.h);
            let mut quad = |u: P, z: P, v: f64, tint: S, glow: f64| { let p = |u: f64, z: f64| lift3(at(o, n, u, -v), z); Face { v: vec![p(u[0], z[0]), p(u[1], z[0]), p(u[1], z[1]), p(u[0], z[1])], n: [n[0], n[1], 0.0], tint, glow, laid: None, inside }.cut_up(out) };
            for (u, z) in [([-h - 0.12, -h], [z, top + 0.12]), ([h, h + 0.12], [z, top + 0.12]), ([-h, h], [top, top + 0.12])] { quad(u, z, 0.035, frame, 0.0) }
            quad([-h, -0.012], [z + 0.01, top], 0.02, steel, 0.0);
            quad([0.012, h], [z + 0.01, top], 0.02, steel, 0.0);
            quad([-0.012, 0.012], [z, top], 0.015, [0.05; 3], 0.0);
            quad([-0.14, 0.14], [top + 0.2, top + 0.27], 0.03, [0.98, 0.72, 0.35], LAMP)
        };
        for r in it.rooms.iter().filter(|r| !r.holes.is_empty()) { leaf(&mut out.faces, l.at, l.n, r.floor, [0.58, 0.59, 0.61], [0.36, 0.36, 0.37], true) }
        leaf(&mut out.front, l.roof.0, l.roof.1, l.roof.2, [0.34, 0.38, 0.40], [0.22, 0.23, 0.24], true)
    }
    for s in &it.stairs {
        let r = &it.rooms[s.from];
        let size = if s.w < 1.1 { stairs::HOME } else { stairs::PUBLIC };
        let wood = if r.laid == Laid::Planks { r.floors } else if size == stairs::HOME { WOOD[0] } else { TILES[2] };
        for f in s.faces(r.ceiling, size, [wood, TRIM, r.walls]) { f.cut_up(&mut out.faces) }
        let q = s.ramp(size);
        out.slopes.extend([[q[0], q[1], q[2]], [q[0], q[2], q[3]]])
    }
    out
}

/// a box along a wall from `a` to `b`, `thick`, on its right (1), its left (-1) or its middle
fn beam(a: P, b: P, thick: f64, side: f64, z: P) -> Boxed {
    let l = (b[0] - a[0]).long(b[1] - a[1]).max(1e-6);
    let u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    Boxed { c: [(a[0] + b[0]) / 2.0 + u[1] * side * thick / 2.0, (a[1] + b[1]) / 2.0 - u[0] * side * thick / 2.0], u, half: [l / 2.0, thick / 2.0], z }
}
/// Its outside walls with the doorways left out, its partitions, and the steps up to its door; and everything over the
/// rooms, which is as solid as it was: a slab with this outline, from this height to that.
pub fn solids(m: &Mass, notes: &[Note], it: &Rooms) -> (Vec<Boxed>, P) {
    let (mut out, ring) = (vec![], &m.ring);
    let top = m.base + m.height;
    let over = it.rooms.iter().map(|r| r.ceiling).fold(f64::MIN, f64::max).min(top - 0.1);
    for i in 0..ring.len() {
        let (a, c) = (ring[i], ring[(i + 1) % ring.len()]);
        let l = (c[0] - a[0]).long(c[1] - a[1]);
        if l < 0.05 { continue }
        let u = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
        let p = |t: f64| [a[0] + u[0] * t, a[1] + u[1] * t];
        let mut here: Vec<(f64, &Door)> = it.doors.iter().filter_map(|d| { let e = [d.at[0] - a[0], d.at[1] - a[1]]; let t = e[0] * u[0] + e[1] * u[1]; ((e[0] * u[1] - e[1] * u[0]).abs() < 0.12 && t > 0.0 && t < l).then_some((t, d)) }).collect();
        here.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut from = 0.0;
        for (t, d) in here {
            let (t0, t1) = (t - d.w / 2.0, t + d.w / 2.0);
            if t0 - from > 0.02 { out.push(beam(p(from), p(t0), WALL, -1.0, [m.foot, over])) }
            if over - d.z - d.h > 0.02 { out.push(beam(p(t0), p(t1), WALL, -1.0, [d.z + d.h, over])) }
            if d.z - m.foot > 0.05 { out.push(beam(p(t0), p(t1), WALL, -1.0, [m.foot, d.z - 0.01])) }
            from = t1
        }
        if l - from > 0.02 { out.push(beam(p(from), c, WALL, -1.0, [m.foot, over])) }
    }
    // any side of a squared off room that is not against an outside wall
    let first = it.rooms.iter().filter(|r| r.level > 0).map(|r| r.floor - 0.02).fold(over, f64::min);
    for (k, r) in it.rooms.iter().enumerate().filter(|r| r.1.ring.len() == 4 && r.1.level == 0) { for i in 0..4 {
        let (a, c) = (r.ring[i], r.ring[(i + 1) % 4]);
        let l = (c[0] - a[0]).long(c[1] - a[1]).max(1e-6);
        let u = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
        if !within(ring, (a[0] + c[0]) / 2.0 + u[1] * (WALL + 0.15), (a[1] + c[1]) / 2.0 - u[0] * (WALL + 0.15)) { continue }
        let p = |t: f64| [a[0] + u[0] * t, a[1] + u[1] * t];
        let mut t0 = 0.0;
        for w in it.ways.iter().filter(|w| w.from == k) {
            let e = [w.at[0] - a[0], w.at[1] - a[1]];
            let (t, h) = (e[0] * u[0] + e[1] * u[1], DOORWAY.w / 2.0);
            if (e[0] * u[1] - e[1] * u[0]).abs() > 0.03 || t < 0.0 || t > l { continue }
            out.extend([beam(p(t0), p(t - h), THICK, 1.0, [r.floor - 0.3, first]), beam(p(t - h), p(t + h), THICK, 1.0, [w.z + DOORWAY.h, first]), beam(p(t - h), p(t + h), THICK, 1.0, [r.floor - 0.3, w.z - 0.01])]);
            t0 = t + h
        }
        out.push(beam(p(t0), c, THICK, 1.0, [r.floor - 0.3, first]))
    } }
    for r in &it.rooms { for (a, b, top) in r.split.iter().flat_map(|s| &s.walls).flat_map(pieces) { out.push(beam(a, b, THICK, 0.0, [if top { r.floor + DOORWAY.h } else { r.floor }, r.ceiling])) } }
    for s in &it.stairs { out.extend(s.solids()) }
    out.extend(it.steps.iter().chain(it.ways.iter().flat_map(|w| &w.steps)).copied());
    // a parapet, and what stands on the roof
    if m.style >= 0 { for i in 0..ring.len() { out.push(beam(ring[i], ring[(i + 1) % ring.len()], 0.34, -1.0, [m.deck - 0.1, top])) } }
    if let Some(l) = &it.lift { let c = &l.core; out.push(Boxed { c: [(c[0][0] + c[2][0]) / 2.0, (c[0][1] + c[2][1]) / 2.0], ..beam(c[0], c[1], (c[2][0] - c[1][0]).long(c[2][1] - c[1][1]), 0.0, [it.rooms[0].floor - 0.3, over]) }) }
    // the porch and its steps, as they are drawn
    for n in notes { match n.what {
        What::Solid | What::Plant => { let v = (n.out[0] + n.out[1]) / 2.0; let deep = (n.out[1] - n.out[0]) / 2.0; let (c, u) = if n.what == What::Plant { (n.at, n.n) } else { ([n.at[0] + n.n[0] * v, n.at[1] + n.n[1] * v], [-n.n[1], n.n[0]]) }; out.push(Boxed { c, u, half: [n.w / 2.0, deep], z: n.z }) }
        _ => {}
    } }
    out.retain(|b| b.half.iter().all(|h| *h > 1e-3) && b.z[1] - b.z[0] > 1e-3);
    (out, [over, m.deck])
}
