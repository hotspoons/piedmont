//! The rooms of a building that somebody comes near (`world/interiors/` of the web game). `open` makes, in many short
//! steps and off the clock, what the engine needs of it (its doors, its walls and floors: `piedmont_engine::doors`) and
//! what the renderer needs: the building itself with its doorways cut open, the leaves of its doors, the rooms, their
//! furniture and their lamps. x east, y NORTH, z up in here, as in building.rs; only the last step turns it round.
//!
//! doorplan and rooms: plan.rs, shell.rs. cut: cut.rs. partitions, stairs, furnish, things: the files of that name.
mod cut;
mod furnish;
mod partitions;
mod plan;
mod shell;
mod stairs;
mod things;
use crate::{building::*, drives::Town, house::{offset, sound, Detail}, makers::{kind, near, turned}};
use cut::{carve, corners, sew, Hole, Tri, Vert};
use piedmont_core::Long;
use piedmont_engine::{doors::{self, Home, Id, Kind}, files::breath, plan::ears, site::Tile};
use piedmont_make::{Ask, Made, Maker, Making, Solid, Table};
use piedmont_render::{way, House, Inner, Lamp, Leaf};
use plan::{Laid, Room, Rooms as Planned, Use};
use rapier::prelude::*;
use piedmont_engine::rapier3d as rapier;
use std::sync::Arc;

/// what a face is, as shaders/house.wgsl has it: something in a room, or plain paint
const ROOM: f32 = 30.0;
const PLAIN: f32 = 12.0;

/// an upright box: its middle, the way `half[0]` goes, its half sizes, and from how high to how high
#[derive(Clone, Copy, Debug)]
pub(crate) struct Boxed { pub c: P, pub u: P, pub half: P, pub z: P }
#[derive(Clone, Copy, Debug)]
pub(crate) struct Doorway { pub w: f64, pub h: f64 }
/// A flat face and the way it looks. `glow`: 0 nothing, 1 the day outside a window, 2 a lamp; `laid`: what a floor is, and
/// the way it runs; `inside`: lit as a room is.
#[derive(Clone, Debug)]
pub(crate) struct Face { pub v: Vec<S>, pub n: S, pub tint: S, pub glow: f64, pub laid: Option<(Laid, P)>, pub inside: bool }
impl Face {
    pub fn new(v: &[S], n: S, tint: S) -> Face { Face { v: v.to_vec(), n, tint, glow: 0.0, laid: None, inside: true } }
    pub fn cut_up(self, out: &mut Vec<Tri>) {
        let l = self.n.iter().map(|v| v * v).sum::<f64>().sqrt().max(1e-9);
        let n = way([self.n[0] / l, self.n[2] / l, -self.n[1] / l].map(|v| v as f32));
        let tint = paint(self.tint);
        let kind = if self.inside { [ROOM, self.laid.map_or(0.0, |l| l.0 as u8 as f32), self.glow as f32, 0.0] } else { [PLAIN, 0.0, 0.0, 0.0] };
        let vert = |p: &S| { let u = self.laid.map_or([1.0, 0.0], |l| l.1); Vert { at: *p, say: [p[0] * u[0] + p[1] * u[1], p[1] * u[0] - p[0] * u[1], 0.0, 0.0, -1e4, 0.0] } };
        for i in 1..self.v.len().saturating_sub(1) { out.push(Tri { v: [vert(&self.v[0]), vert(&self.v[i]), vert(&self.v[i + 1])], n, tint, kind }) }
    }
}
/// a colour as a corner has it, out of one a screen shows
fn paint(c: S) -> [u8; 4] { let light = |c: f64| (if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }).min(0.86); let t = c.map(|c| (light(c).sqrt() * 255.0).round() as u8); [t[0], t[1], t[2], 255] }

/// what of an outline is where `f` is not over 0, for an `f` that is straight
fn clip(ring: &[P], f: impl Fn(P) -> f64) -> Vec<P> {
    let mut out = vec![];
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        let (da, db) = (f(a), f(b));
        if da <= 0.0 { out.push(a) }
        if (da < 0.0 && db > 0.0) || (da > 0.0 && db < 0.0) { let t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) }
    }
    out
}
/// an outline `d` metres further in, or out where that is less than nothing; none where nothing sound is left of it
fn inset(ring: &[P], d: f64) -> Option<Vec<P>> { offset(ring, -d).filter(|q| sound(ring, q) && piedmont_engine::plan::area(q) > 1.0) }

/// Which corners and faces of a piece one building is: so many of its plain faces' indices, and of its fronts'.
fn tris(b: &Made) -> (Vec<Tri>, Vec<Tri>) { let of = |idx: &[u32]| idx.chunks_exact(3).map(|t| Tri::of([&b.corners[t[0] as usize], &b.corners[t[1] as usize], &b.corners[t[2] as usize]])).collect(); (of(&b.plain), of(&b.fronts)) }
fn flat(t: &[Tri]) -> Vec<House> { t.iter().flat_map(Tri::corners).collect() }
fn boxed(b: &Boxed) -> Solid { Solid::Box { at: [b.c[0] as f32, ((b.z[0] + b.z[1]) / 2.0) as f32, -b.c[1] as f32], turn: b.u[1].atan2(b.u[0]) as f32, half: [b.half[0] as f32, ((b.z[1] - b.z[0]) / 2.0) as f32, b.half[1] as f32] } }
fn mesh(t: impl Iterator<Item = [S; 3]>) -> Solid { Solid::Mesh(t.flatten().map(|p| [p[0] as f32, p[2] as f32, -p[1] as f32]).collect()) }
/// boxes of a kind as one shape
fn cuboids(s: &[Solid]) -> Option<SharedShape> {
    let all: Vec<_> = s.iter().filter_map(|s| match s { Solid::Box { at, turn, half } => Some((Pose::from_parts(Vector::new(at[0], at[1], at[2]), Rotation::from_rotation_y(*turn)), SharedShape::cuboid(half[0], half[1], half[2]))), Solid::Mesh(_) => None }).collect();
    (!all.is_empty()).then(|| SharedShape::compound(all))
}
fn sheet(s: &Solid) -> Option<SharedShape> {
    let Solid::Mesh(v) = s else { return None };
    let idx: Vec<[u32; 3]> = (0..v.len() as u32 / 3).map(|i| [i * 3, i * 3 + 1, i * 3 + 2]).collect();
    if idx.is_empty() { return None }
    SharedShape::trimesh_with_flags(v.iter().map(|p| Vector::new(p[0], p[1], p[2])).collect(), idx, TriMeshFlags::DELETE_DEGENERATE_TRIANGLES).ok()
}
/// all that is over the rooms, as solid as it was
fn roof(ring: &[P], [lo, hi]: P) -> Solid {
    let n = ring.len();
    let sides = (0..n).flat_map(|i| { let (a, b) = (ring[i], ring[(i + 1) % n]); let p = |q: P, z: f64| [q[0], q[1], z]; [[p(a, lo), p(b, lo), p(b, hi)], [p(a, lo), p(b, hi), p(a, hi)]] });
    let e = ears(ring);
    mesh(sides.chain(e.iter().map(|t| t.map(|i| [ring[i][0], ring[i][1], hi]))).chain(e.iter().map(|t| [t[0], t[2], t[1]].map(|i| [ring[i][0], ring[i][1], lo]))).collect::<Vec<_>>().into_iter())
}

/// Building `i` of a town, hollow; none where there is no way into it. The building and its rooms are asked for in `makers`; here is only what the engine and the renderer have to have of the answers.
pub async fn open(makers: &Table, t: &Tile, town: &Town, i: usize) -> Option<(Arc<Home>, Box<Inner>)> {
    let b = &town.plan.buildings[i];
    let ground = |x: f64, z: f64| t.beside(x, z);
    breath().await;
    let others: Vec<Vec<P>> = town.plan.homes(b.mid[0], b.mid[1], 80.0).filter(|o| o.mid != b.mid).map(|o| o.ring.clone()).collect();
    let id: Id = b.mid.map(f64::to_bits);
    let ask = Ask { kind: kind(b), id, detail: Detail::Inside, facts: b, near: near(town, i, &ground, Detail::Inside, &others), shell: None };
    let (mut shell, mut made) = (Made::default(), Made::default());
    makers.make(&ask, &mut shell).await?;
    breath().await;
    // (whoever makes the house may make its rooms in the same go; else they are made to fit what it says of itself)
    let whole = shell.inside.take();
    if whole.is_none() {
    let street = shell.shell.as_ref()?.street.map(turned).or_else(|| town.plan.road_at(b.mid[0], b.mid[1], 90.0).map(|r| r.2));
    makers.make(&Ask { kind: "rooms", near: piedmont_make::Near { street, ..ask.near }, shell: Some(&shell), ..ask }, &mut made).await?;
    }
    let r = whole.or_else(|| made.inside.take())?;
    // (from its foot to over its top)
    let tall = shell.shell.as_ref().map_or_else(|| r.show.iter().chain(&shell.corners).fold([f64::MAX, f64::MIN], |[lo, hi], c| [lo.min(c.at[1].into()), hi.max(c.at[1].into())]), |m| [m.foot, m.base + m.height]);
    breath().await;
    let mut walls: Vec<SharedShape> = cuboids(&r.solids).into_iter().collect();
    for s in &r.solids { if let Some(s) = sheet(s) { breath().await; walls.push(s) } }
    breath().await;
    let mut floors: Vec<SharedShape> = vec![];
    for s in &r.floors { floors.extend(sheet(s)); breath().await }
    // (one floor has a place of its own there; what else there is stands with the walls)
    walls.extend(cuboids(&r.floors));
    let floor = if floors.is_empty() { None } else { Some(floors.remove(0)) };
    walls.extend(floors);
    let of = |i: usize, f: fn(f64, f64) -> f64| b.ring.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0);
    let (lo, hi) = ([of(0, f64::min), of(1, f64::min)], [of(0, f64::max), of(1, f64::max)]);
    let round = { let (m, z) = ([(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0], (tall[0] + tall[1]) / 2.0); ([m[0] as f32, z as f32, m[1] as f32], ((hi[0] - lo[0]).long(hi[1] - lo[1]) / 2.0).long(shell.shell.as_ref().map_or((tall[1] - tall[0]) / 2.0, |m| m.height / 2.0) + 3.0) as f32) };
    let home = Home { id, key: t.key, lo, hi, doors: r.doors, rooms: r.rooms, walls, floor, lift: r.lift };
    Some((Arc::new(home), Box::new(Inner { show: r.show, plain: r.plain as u32, rooms: r.faces, leaves: r.leaves, things: r.things, lamps: r.lamps, round, whole: shell.corners })))
}
/// The rooms of a building as the engine makes them.
pub struct Rooms;
impl Maker for Rooms {
    fn make<'a>(&'a self, ask: &'a Ask<'a>, _: piedmont_make::Inner<'a>, out: &'a mut Made) -> Making<'a> { Box::pin(async move { out.inside = inside(ask).await.map(Box::new); Ok(()) }) }
}
/// none: there is no way in
async fn inside(ask: &Ask<'_>) -> Option<piedmont_make::Inside> {
    let (b, out) = (ask.facts, ask.shell?);
    let ground = |x: f64, y: f64| ask.near.ground.at(x, -y);
    // (a hall of a thousand windows stays shut)
    if out.corners.len() > 60_000 { return None }
    let (mut mass, notes) = (out.shell.clone()?, &out.openings);
    mass.street = ask.near.street.map(turned);
    // (its own outline is no obstacle: what is asked for is in front of a wall)
    let near: Vec<Vec<P>> = ask.near.others.iter().map(|r| r.iter().map(|p| turned(*p)).collect()).collect();
    let blocked = |x: f64, y: f64| piedmont_engine::plan::within(&mass.ring, x, y) || near.iter().any(|r| piedmont_engine::plan::within(r, x, y));
    let it = plan::rooms(&mass, notes, &ground, &blocked).await?;
    breath().await;
    let shell = shell::shell(&it, &ground);
    breath().await;

    /* ---- what is drawn ---- */
    let (mut plain, fronts) = tris(out);
    // the wall gives way behind every door; the door that is drawn in front of it is lifted off whole
    let wall: Vec<Hole> = it.doors.iter().map(|d| shell::hole(d, 0.3, 0.3)).collect();
    let square = |t: &Tri, h: &Hole| (f64::from(t.n[0]) * h.n[0] - f64::from(t.n[2]) * h.n[1]).abs() > 0.9 * 32767.0;
    let is = |t: &Tri, k: [f32; 2]| t.kind[0] == k[0] || t.kind[0] == k[1];
    let mut leaves: Vec<Vec<Tri>> = vec![vec![]; it.doors.len()];
    plain.retain(|t| !is(t, [23.0, 24.0]) || { let m = t.mid(); let d = it.doors.iter().position(|d| d.drawn && (d.at[0] - m[0]).long(d.at[1] - m[1]) < d.w / 2.0 + 0.3); if let Some(d) = d { leaves[d].push(*t) } d.is_none() });
    let mut cut = |all: Vec<Tri>| -> Vec<Tri> {
        // only the wall it is in: not the walk in front of it, nor a neighbour's roof
        let (hit, rest): (Vec<Tri>, Vec<Tri>) = all.into_iter().partition(|t| is(t, [8.0, 11.0]) || t.kind[0] < 7.5);
        let was = corners(&hit);
        let mut hit = hit;
        for (i, h) in wall.iter().enumerate() {
            let (mine, other): (Vec<Tri>, Vec<Tri>) = hit.into_iter().partition(|t| square(t, h) && h.meets(t));
            let (left, taken) = carve(mine, &[*h]);
            hit = other;
            hit.extend(left);
            if leaves[i].is_empty() || !it.doors[i].drawn { leaves[i].extend(taken.into_iter().flatten()) }
        }
        let mut out = sew(hit, &was);
        out.extend(rest);
        out
    };
    let plain = cut(plain);
    let front = cut(fronts);
    breath().await;
    let mut show = flat(&plain);
    show.extend(flat(&shell.front));
    let ground_floor = show.len();
    show.extend(flat(&front));
    let rooms = flat(&[&shell.faces[..], &shell.floors[..]].concat());
    breath().await;
    let trade = furnish::trade(["shop", "amenity", "office"].iter().map(|k| (*k, b.tag(k))).filter(|k| !k.1.is_empty()).map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().iter().map(String::as_str));
    let seed = (mass.ring[0][0] * 0.731 + mass.ring[0][1] * 1.377).abs() % 1000.0;
    let stuff = furnish::furnish(&it, seed, trade, mass.height <= 5.2).await;
    breath().await;
    let mut boxes = vec![];
    for (n, s) in stuff.iter().enumerate() { boxes.extend(blocks(s)); if n % 24 == 23 { breath().await } }

    /* ---- and what is solid ---- */
    let (mut solid, over) = shell::solids(&mass, notes, &it);
    solid.extend(stuff.iter().filter(|s| s.solid).map(|s| Boxed { c: [s.at[0] + s.f[0] * s.size[1] / 2.0, s.at[1] + s.f[1] * s.size[1] / 2.0], u: [s.f[1], -s.f[0]], half: [s.size[0] / 2.0, s.size[1] / 2.0], z: [s.z, s.z + s.size[2]] }));
    breath().await;
    let mut solids: Vec<Solid> = solid.iter().map(boxed).collect();
    solids.push(roof(&mass.ring, over));
    breath().await;
    let floors = vec![mesh(shell.floors.iter().map(|t| t.v.map(|v| v.at)).chain(shell.slopes.iter().copied()))];
    let turn = |r: &[P]| r.iter().map(|p| turned(*p)).collect::<Vec<_>>();
    let stand = |at: P, n: P, z: f64| ([at[0] + n[0] * 1.3, z, -(at[1] + n[1] * 1.3)], n[0].atan2(n[1]));
    Some(piedmont_make::Inside {
        plain: ground_floor, show, faces: rooms, leaves: it.doors.iter().zip(leaves).map(|(d, l)| hang(&it, d, l)).collect(), things: boxes,
        lamps: it.rooms.iter().flat_map(|r| lit(r).into_iter().map(|l| (r.level, l))).collect(),
        doors: it.doors.iter().map(|d| doors::Door { kind: d.kind, at: [d.at[0], d.z, -d.at[1]], out: [d.n[0], -d.n[1]], wide: d.w, high: d.h, garage: d.garage, room: d.room }).collect(),
        rooms: it.rooms.iter().map(|r| doors::Room { ring: turn(&r.ring), holes: r.holes.iter().map(|h| turn(h)).collect(), floor: r.floor, ceiling: r.ceiling, level: r.level }).collect(),
        lift: it.lift.as_ref().and_then(|l| Some(doors::Lift { low: stand(l.at, l.n, it.rooms.iter().find(|r| r.level == 0 && !r.holes.is_empty())?.floor), roof: stand(l.roof.0, l.roof.1, l.roof.2) })),
        solids, floors,
    })
}
/// a thing's boxes, as the renderer has them: a cube by its matrix, and its colour in linear light
fn blocks(t: &furnish::Thing) -> Vec<piedmont_render::Block> {
    let a = [t.f[1], -t.f[0]];
    things::bits(t.what, t.size, t.seed).iter().map(|b| {
        let (h, m) = ([0, 1, 2].map(|i| (b.hi[i] - b.lo[i]) / 2.0), [0, 1, 2].map(|i| (b.hi[i] + b.lo[i]) / 2.0));
        let at = [t.at[0] + a[0] * m[0] + t.f[0] * m[1], t.at[1] + a[1] * m[0] + t.f[1] * m[1], t.z + m[2]];
        let v = |x: f64, y: f64, z: f64, w: f64| [x as f32, z as f32, -y as f32, w as f32];
        let p = paint(b.tint).map(|c| (f32::from(c) / 255.0).powi(2));
        let m = [v(a[0] * h[0], a[1] * h[0], 0.0, 0.0), v(0.0, 0.0, h[2], 0.0), v(t.f[0] * h[1], t.f[1] * h[1], 0.0, 0.0), v(at[0], at[1], at[2], 1.0)];
        piedmont_render::Block { m: std::array::from_fn(|i| m[i / 4][i % 4]), tint: [p[0], p[1], p[2], 1.0] }
    }).collect()
}
/// Its lamps hang under the ceiling and shine down, so that the ceiling beside one is not burnt out.
fn lit(r: &Room) -> Vec<Lamp> {
    // what falls on the floor under one; a street lamp's pool is about 4
    let lux = match r.usage { Use::Home => 1.6, Use::Garage => 1.1, Use::Hall => 1.3, Use::Shop => 1.4, Use::Lobby => 1.2, Use::Upstairs => 1.4, Use::Office => 1.2 };
    let z = (r.ceiling - 0.25).max(r.floor + 1.8);
    let h = z - r.floor;
    // (in a hall they hang further apart, and each has more to do)
    let all = plan::lamps(r);
    let gap = (piedmont_engine::plan::area(&r.ring).abs() / all.len().max(1) as f64).sqrt();
    let k = (lux * h * h * (gap / (2.2 * h)).max(1.0).powi(2)).min(120.0);
    all.into_iter().take(64).map(|p| Lamp { at: [p[0] as f32, z as f32, -p[1] as f32], range: -(h * 2.6).max(7.0).max(gap * 1.4) as f32, dir: [0.0, -1.0, 0.0], inner: 0.8, colour: [k, k * 0.86, k * 0.66].map(|v| v as f32), outer: 0.04, glass: [0.0; 3], wide: 0.0 }).collect()
}
/// sections to a door that lifts
const SECTIONS: usize = 4;
/// The leaf of a door, or its halves or its sections: the front of it is what was cut out, over a plain slab. Each knows how it moves.
fn hang(it: &Planned, d: &plan::Door, front: Vec<Tri>) -> Vec<Leaf> {
    let whole = shell::hole(d, 0.3, 0.3);
    let along = [-d.n[1], d.n[0]];
    let parts: Vec<(f64, Hole)> = match d.kind {
        Kind::Hinge => vec![(0.0, whole)],
        Kind::Slide => [-1.0, 1.0].map(|s| { let h = whole.half[0] / 2.0; (s, Hole { c: [whole.c[0] + along[0] * s * h, whole.c[1] + along[1] * s * h, whole.c[2]], half: [h, whole.half[1], whole.half[2]], ..whole }) }).to_vec(),
        Kind::Lift => (0..SECTIONS).map(|i| { let hh = whole.half[1] / SECTIONS as f64; let mid = (2 * i + 1) as f64 * hh; (mid, Hole { c: [whole.c[0], whole.c[1], d.z + mid], half: [whole.half[0], hh, whole.half[2]], ..whole }) }).collect(),
    };
    let head = it.rooms[d.room].ceiling - d.z - d.h - 0.05;
    parts.into_iter().map(|(part, h)| {
        let mut v = vec![];
        slab(&h, d, [-0.05, if d.drawn { 0.02 } else { -0.006 }], &mut v);
        // (what was drawn is a little wider than the hole: a frame, which goes with the door)
        let wide = Hole { half: [h.half[0] + if d.kind == Kind::Slide { 0.0 } else { 0.15 }, h.half[1] + if d.kind == Kind::Lift { 0.0 } else { 0.15 }, h.half[2]], ..h };
        v.extend(carve(front.clone(), &[wide]).1.into_iter().flatten());
        Leaf { v: flat(&v), kind: match d.kind { Kind::Hinge => 0, Kind::Slide => 1, Kind::Lift => 2 }, part: part as f32, at: [d.at[0] as f32, d.z as f32, -d.at[1] as f32], out: [d.n[0] as f32, -d.n[1] as f32], size: [d.w as f32, d.h as f32], head: head.clamp(0.08, 0.24) as f32 }
    }).collect()
}
fn slab(h: &Hole, d: &plan::Door, z: P, out: &mut Vec<Tri>) {
    let a = [-d.n[1], d.n[0]];
    let p = |u: f64, up: f64, o: f64| { let c = [d.at[0], d.at[1]]; let mid = (h.c[0] - c[0]) * a[0] + (h.c[1] - c[1]) * a[1]; let u = mid + u * h.half[0]; [c[0] + a[0] * u + d.n[0] * o, c[1] + a[1] * u + d.n[1] * o, h.c[2] + up * h.half[1]] };
    let (n, m) = ([d.n[0], d.n[1], 0.0], [a[0], a[1], 0.0]);
    let back = |v: S| v.map(|v| -v);
    let mut put = |v: [S; 4], n: S, inside: bool| Face { inside, ..Face::new(&v, n, d.tint) }.cut_up(out);
    put([p(-1.0, -1.0, z[1]), p(1.0, -1.0, z[1]), p(1.0, 1.0, z[1]), p(-1.0, 1.0, z[1])], n, false);
    put([p(-1.0, -1.0, z[0]), p(1.0, -1.0, z[0]), p(1.0, 1.0, z[0]), p(-1.0, 1.0, z[0])], back(n), true);
    for s in [-1.0, 1.0] { put([p(s, -1.0, z[0]), p(s, -1.0, z[1]), p(s, 1.0, z[1]), p(s, 1.0, z[0])], if s > 0.0 { m } else { back(m) }, false) }
    for s in [-1.0, 1.0] { put([p(-1.0, s, z[0]), p(1.0, s, z[0]), p(1.0, s, z[1]), p(-1.0, s, z[1])], [0.0, 0.0, s], false) }
}
#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::{files::Work, plan::Plan};
    use std::time::Instant;
    /// Every building round the start of a real map: how many can be gone into, that nothing holds a picture up, that one stands on a floor behind each door, and that a door's leaf fills its doorway.
    #[test]
    #[ignore = "reads a baked map; says how long the rooms take"]
    fn no_house_holds_its_breath() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let at: Vec<f64> = std::env::var("AT").map_or(vec![0.0, 0.0], |a| a.split(',').map(|v| v.parse().unwrap()).collect());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        s.settle(at[0], at[1]);
        use std::hash::{Hash, Hasher};
        let mut spent = 0.0;
        // (the same corners as before, whoever made them)
        let mut seal = std::hash::DefaultHasher::new();
        let stamp = |h: &mut std::hash::DefaultHasher, v: &[House]| for v in v { v.at.map(f32::to_bits).hash(h); v.n.hash(h); v.tint.hash(h); v.wall.map(f32::to_bits).hash(h); v.kind.map(f32::to_bits).hash(h); v.hill.map(f32::to_bits).hash(h) };
        let (mut all, mut open_, mut doors, mut bare, mut most, mut size, mut worst) = (0, 0, 0, 0, (0.0, 0, ""), (0usize, 0usize), vec![]);
        for t in s.nearest().into_iter().filter(|t| t.fine).cloned().collect::<Vec<_>>() {
            let laid = s.laid(t.key);
            let town = if s.pieces() { let Some((p, lo, hi)) = laid else { continue }; Arc::new(Town::new(Arc::new(Work::new(None, move |_| async move { Plan::join(&p, lo, hi).await }).make(Ok(vec![])).finish()))) } else { Arc::new(Town::new(s.plan.clone())) };
            for i in 0..town.plan.buildings.len() {
                let mid = town.plan.buildings[i].mid;
                if t.ground(mid[0], mid[1]).is_none() { continue }
                all += 1;
                let (t2, town2) = (t.clone(), town.clone());
                let mut w = Work::new(None, move |_| async move { super::open(&crate::built_in(), &t2, &town2, i).await }).make(Ok(vec![]));
                let (mut n, mut sum) = (0, 0.0);
                if std::env::var_os("EACH").is_some() { eprintln!("{mid:.1?}") }
                let got = loop { let at = Instant::now(); let r = w.more(); let ms = at.elapsed().as_secs_f64() * 1e3; n += 1; sum += ms; if ms > 2.0 { worst.push((ms, n, mid)) } if ms > most.0 { most = (ms, n, piedmont_engine::files::did()) } if let Some(r) = r { break r } };
                spent += sum;
                let Some((h, n)) = got else { continue };
                for v in [&n.show, &n.rooms, &n.whole] { stamp(&mut seal, v) }
                for l in n.leaves.iter().flatten() { stamp(&mut seal, &l.v); (l.kind, l.at.map(f32::to_bits)).hash(&mut seal) }
                for b in &n.things { b.m.map(f32::to_bits).hash(&mut seal); b.tint.map(f32::to_bits).hash(&mut seal) }
                for d in &h.doors { d.at.map(f64::to_bits).hash(&mut seal); (d.room, d.garage).hash(&mut seal) }
                for r in &h.rooms { r.ring.iter().for_each(|p| p.map(f64::to_bits).hash(&mut seal)); (r.floor.to_bits(), r.ceiling.to_bits(), r.level, r.holes.len()).hash(&mut seal) }
                (n.lamps.len(), h.floor.is_some(), h.lift.is_some(), n.plain, n.round.0.map(f32::to_bits), n.round.1.to_bits()).hash(&mut seal);
                for s in h.walls.iter().chain(&h.floor) { let b = s.compute_local_aabb(); (b.mins.to_array().map(f32::to_bits), b.maxs.to_array().map(f32::to_bits)).hash(&mut seal) }
                open_ += 1;
                doors += h.doors.len();
                let bytes = (n.show.len() + n.rooms.len() + n.leaves.iter().flatten().map(|l| l.v.len()).sum::<usize>()) * 64 + n.things.len() * 80;
                size = (size.0 + bytes, size.1.max(bytes));
                if sum > 60.0 { println!("{mid:.0?}: {sum:.0} ms, {} rooms, {} kB", h.rooms.len(), bytes / 1000) }
                for (d, l) in h.doors.iter().zip(&n.leaves) {
                    let p = [d.at[0] - d.out[0] * 0.6, d.at[1] + 0.05, d.at[2] - d.out[1] * 0.6];
                    if h.room(p).is_none() { bare += 1; if bare < 12 { println!("no room behind {d:?}") } }
                    assert!(!l.is_empty() && l.iter().all(|l| l.v.len() >= 36), "{mid:?} {d:?}");
                }
                assert!(n.show.iter().chain(&n.rooms).chain(n.leaves.iter().flatten().flat_map(|l| &l.v)).all(|v| v.at.iter().all(|a| a.is_finite())), "{mid:?}");
            }
        }
        worst.sort_by(|a, b| b.0.total_cmp(&a.0));
        println!("{open_} of {all} buildings can be gone into by {doors} doors, {bare} of them with no room behind; {} kB each, {} at most; the longest breath {most:.1?}; {} over 2 ms: {:.1?}", size.0 / open_.max(1) / 1000, size.1 / 1000, worst.len(), &worst[..worst.len().min(12)]);
        println!("rooms: {spent:.0} ms in all, seal {:016x}", seal.finish());
        assert!(bare * 50 <= doors);
    }
}
