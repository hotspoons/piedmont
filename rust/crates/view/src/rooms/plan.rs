//! Which doors a building has (`interiors/doorplan.ts`), and the rooms behind them (the first half of `interiors/rooms.ts`).
//! A house has the doors that were hung on it. Anything else gets one by rule: on the wall that looks at the street, in
//! the middle of a bay, where the ground comes nearest its floor.
use super::{inset, partitions::{self, divide, Split, DOORWAY}, stairs::{self, Stair, LANDING}, Boxed, Doorway};
use crate::building::*;
use crate::house::{Mass, Note, What};
use piedmont_core::Long;
use piedmont_engine::{doors::Kind, files::breath, plan::within};

/// m: an outside wall
pub const WALL: f64 = 0.22;
/// a garage's slab: it drains to the door
const SLAB_RISE: f64 = 0.02;
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Use { Garage, Hall, Shop, Lobby, Home, Upstairs, Office }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Laid { Planks = 1, Tile, Carpet, Concrete }
/// `level`: storeys over the one the doors are on; `floor`: at its door; `rise`: a garage's slab, where from and the way out; `floors`, `walls`: colours, as a screen shows them
#[derive(Clone, Debug)]
pub struct Room { pub usage: Use, pub level: usize, pub ring: Vec<P>, pub holes: Vec<Vec<P>>, pub floor: f64, pub ceiling: f64, pub rise: Option<(P, P)>, pub split: Option<Split>, pub laid: Laid, pub floors: S, pub walls: S }
impl Room {
    pub fn at(&self, x: f64, y: f64) -> f64 { self.rise.map_or(self.floor, |(from, n)| self.floor + SLAB_RISE * ((from[0] - x) * n[0] + (from[1] - y) * n[1]).max(0.0)) }
    pub fn has(&self, p: P) -> bool { within(&self.ring, p[0], p[1]) && !self.holes.iter().any(|h| within(h, p[0], p[1])) }
}
/// `at`: the middle of its foot on the outside of the wall, `n`: the way out of it, `z`: its sill; `drawn`: it was hung already; `room`: which one it opens on
#[derive(Clone, Copy, Debug)]
pub struct Door { pub kind: Kind, pub at: P, pub n: P, pub z: f64, pub w: f64, pub h: f64, pub drawn: bool, pub garage: bool, pub tint: S, pub room: usize }
#[derive(Clone, Copy, Debug)]
pub struct Pane { pub room: usize, pub at: P, pub n: P, pub z: f64, pub w: f64, pub h: f64 }
/// a way through a wall between two rooms of one storey: `at` on the first one's side, `n` out of it, `steps` up to it there
#[derive(Clone, Debug)]
pub struct Way { pub from: usize, pub to: usize, pub at: P, pub n: P, pub z: f64, pub steps: Vec<Boxed> }
/// the concrete a car goes up where a garage's floor is over the drive: from `z` at the door down to `low`, `out` m away
#[derive(Clone, Copy, Debug)]
pub struct Apron { pub at: P, pub n: P, pub w: f64, pub z: f64, pub out: f64, pub low: f64 }
/// a tall building's: the shaft, the middle of its doors and the way out of them, and the same on the roof
#[derive(Clone, Debug)]
pub struct Lift { pub core: Vec<P>, pub at: P, pub n: P, pub roof: (P, P, f64) }
#[derive(Clone, Debug, Default)]
pub struct Rooms { pub rooms: Vec<Room>, pub doors: Vec<Door>, pub panes: Vec<Pane>, pub stairs: Vec<Stair>, pub steps: Vec<Boxed>, pub aprons: Vec<Apron>, pub ways: Vec<Way>, pub lift: Option<Lift> }

/// `along` a wall, to the left as one looks out, and `inward` through it
pub fn at(o: P, n: P, along: f64, inward: f64) -> P { [o[0] - n[1] * along - n[0] * inward, o[1] + n[0] * along - n[1] * inward] }
pub type Blocked<'a> = &'a dyn Fn(f64, f64) -> bool;
const GLASS: S = [0.16, 0.19, 0.22];
const STEEL: S = [0.50, 0.51, 0.52];
const BOARD: S = [0.46, 0.40, 0.33];
/// m: a floor this far over the ground is still stepped onto
const STEP: f64 = 0.42;

/* ---- doors ---- */
fn doors(m: &Mass, notes: &[Note], ground: Ground, blocked: Blocked) -> Vec<Door> {
    let out: Vec<Door> = notes.iter().filter(|n| matches!(n.what, What::Door | What::Garage)).map(|n| { let garage = n.what == What::Garage; Door { kind: if garage { Kind::Lift } else { Kind::Hinge }, at: n.at, n: n.n, z: n.z[0], w: n.w, h: n.z[1] - n.z[0], drawn: true, garage, tint: n.tint, room: 0 } }).collect();
    if !out.is_empty() { return out }
    let out = if m.style >= 0 { styled(m, ground, blocked) } else { vec![] };
    if out.is_empty() { plain(m, ground, blocked).into_iter().collect() } else { out }
}
/// somewhere to stand in front of it
fn open(o: P, n: P, blocked: Blocked) -> bool { [0.5, 1.3].iter().all(|v| !blocked(o[0] + n[0] * v, o[1] + n[1] * v)) }
/// the ground floor's bays as the facade is drawn (front.wgsl): what is left at a corner, how wide one is, and how many
pub fn bays(style: i32, seed: f64, wall: f64) -> (f64, f64, usize) {
    let shop = ![CLASSICAL, SHED, DECK].contains(&style);
    let mut nominal = match style { 0 => 2.7 + seed, CLASSICAL => 3.4, 2 => 1.6, CURTAIN => 1.5, 4 => 3.2 + 1.6 * (seed * 9.0).fract(), RETAIL => 4.2, SHED => 7.5, _ => 8.5 };
    if shop && style != RETAIL { nominal = f64::max(nominal * if style == 2 || style == CURTAIN { 3.0 } else { 1.0 }, 3.0) }
    let corner = if style == CURTAIN { 0.12 } else { (wall * 0.18).min(if style == 2 { 0.7 } else { 0.9 }) };
    let inner = (wall - 2.0 * corner).max(0.4);
    let n = (inner / nominal + 0.5).floor().max(1.0);
    (corner, inner / n, n as usize)
}
/// walls, the street's first and then by length
fn by_front(m: &Mass) -> Vec<Wall> {
    let w = walls(&m.ring);
    let f = front(&w, m.street);
    let mut i: Vec<usize> = (0..w.len()).collect();
    i.sort_by(|a, b| (Some(*b) == f).cmp(&(Some(*a) == f)).then(w[*b].len.total_cmp(&w[*a].len)));
    i.into_iter().map(|i| w[i]).collect()
}
fn styled(m: &Mass, ground: Ground, blocked: Blocked) -> Vec<Door> {
    let s = m.style;
    let kind = if s == SHED || s == DECK { Kind::Lift } else if s == CLASSICAL { Kind::Hinge } else { Kind::Slide };
    let (wide, high) = match kind { Kind::Lift => if s == DECK { (5.2, 2.5) } else { (3.6, 3.8) }, Kind::Slide => (1.8, 2.3), Kind::Hinge => (1.1, 2.3) };
    let h = f64::min(high, m.floors[0] - 0.7);
    let mut found: Vec<Door> = vec![];
    if h < 1.9 { return found }
    for w in by_front(m) {
        let (corner, bay, n) = bays(s, m.seed, w.len);
        let width = f64::min(wide, bay - 0.7);
        if width < 0.85 { continue }
        // the bays nearest the wall's middle first; one door to a short front, one every eighteen metres of a long one
        let mid = (n as f64 - 1.0) / 2.0;
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|p, q| (*p as f64 - mid).abs().total_cmp(&(*q as f64 - mid).abs()));
        let most = (w.len / if kind == Kind::Lift { 24.0 } else { 18.0 }).ceil().min(4.0) as usize;
        for i in order {
            if found.len() >= most { break }
            let t = corner + (i as f64 + 0.5) * bay;
            let (p, out) = (w.at(t, 0.0), w.at(t, 0.6));
            if found.iter().any(|d| (d.at[0] - p[0]).long(d.at[1] - p[1]) < 12.0) { continue }
            let Some(g) = ground(out[0], out[1]) else { continue };
            if g >= m.base + 0.1 || m.base - g > if kind == Kind::Lift { 0.2 } else { STEP } || !open(p, w.n, blocked) { continue }
            found.push(Door { kind, at: p, n: w.n, z: m.base, w: width, h, drawn: false, garage: false, tint: if kind == Kind::Slide { GLASS } else { STEEL }, room: 0 })
        }
        if !found.is_empty() { break }
    }
    found
}
/// a shed's, a barn's, or the way into what nothing else fitted: the best place there is
fn plain(m: &Mass, ground: Ground, blocked: Blocked) -> Option<Door> {
    let top = m.eaves - m.base;
    let h = f64::min(2.03, top - 0.25);
    if h < 1.5 { return None }
    // big enough for a car, and not a shop or an office: those get steps up to a door for people
    let car = (m.style < 0 && class(m.height, m.area) == Class::Shed || m.style == SHED || m.style == DECK) && m.area >= 18.0 && m.area < 260.0 && top > 2.3;
    let mut best: Option<(Door, f64)> = None;
    for (rank, w) in by_front(m).into_iter().enumerate() {
        let wide = if car && w.len >= 3.4 { f64::min(2.7, w.len - 0.7) } else { 0.9 };
        if w.len < wide + 0.6 { continue }
        for f in [0.5, 0.3, 0.7, 0.15, 0.85] {
            let t = (w.len * f).max(wide / 2.0 + 0.3).min(w.len - wide / 2.0 - 0.3);
            let (p, out) = (w.at(t, 0.0), w.at(t, 0.6));
            let Some(g) = ground(out[0], out[1]).filter(|_| open(p, w.n, blocked)) else { continue };
            let (off, garage) = ((m.base - g).abs(), wide > 2.0);
            let z = if garage { g + 0.03 } else { m.base };
            let cost = rank as f64 * 0.35 + (f - 0.5f64).abs() * 0.2 + if garage { 0.0 } else if off > STEP { 2.0 + off } else { off * 0.5 } + if car && !garage { 0.6 } else { 0.0 };
            if best.as_ref().is_none_or(|b| cost < b.1) { best = Some((Door { kind: if garage { Kind::Lift } else { Kind::Hinge }, at: p, n: w.n, z, w: wide, h: if garage { f64::min(2.1, m.base + top - z - 0.3) } else { h }, drawn: false, garage, tint: BOARD, room: 0 }, cost)) }
        }
    }
    best.map(|b| b.0).filter(|d| d.h > 1.4)
}

/* ---- rooms ---- */
/// a room squared off behind its door, as big as the building and the hill leave it, up to a size
fn square(d: &Door, inner: &[P], ground: Ground, side: f64, deep: f64, taken: Option<&[P]>) -> Option<Vec<P>> {
    let ok = |u: f64, v: f64| {
        let p = at(d.at, d.n, u, v);
        within(inner, p[0], p[1]) && !taken.is_some_and(|t| within(t, p[0], p[1])) && ground(p[0], p[1]).is_none_or(|g| g < d.z + 0.005 + if d.garage { v * SLAB_RISE * 0.5 } else { 0.0 })
    };
    let (v0, need) = (WALL + 0.02, d.w / 2.0 + 0.12);
    let mut far = 0.0;
    while far < deep && [-need, 0.0, need].iter().all(|u| ok(*u, v0 + far + 0.5)) { far += 0.5 }
    if far < 1.5 { return None }
    let reach = |dir: f64| { let mut u = need; while u < side && (0..=(far / 0.5) as usize).all(|i| ok(dir * (u + 0.25).min(side), v0 + i as f64 * 0.5)) { u = (u + 0.25).min(side) } u };
    let (a, c) = (reach(-1.0), reach(1.0));
    Some(ccw(&[at(d.at, d.n, -a, WALL), at(d.at, d.n, c, WALL), at(d.at, d.n, c, WALL + far), at(d.at, d.n, -a, WALL + far)]))
}
/// does the ground stand above a floor inside an outline: a hill that would come through it
fn buried(ring: &[P], floor: f64, ground: Ground) -> bool {
    let of = |i: usize, f: fn(f64, f64) -> f64| ring.iter().map(|v| v[i]).reduce(f).unwrap_or(0.0);
    let (lo, hi) = ([of(0, f64::min), of(1, f64::min)], [of(0, f64::max), of(1, f64::max)]);
    let n = [0, 1].map(|i| ((hi[i] - lo[i]) / 1.5).ceil().clamp(3.0, 24.0));
    (0..=n[1] as usize).any(|j| (0..=n[0] as usize).any(|i| { let p = [lo[0] + (hi[0] - lo[0]) * i as f64 / n[0], lo[1] + (hi[1] - lo[1]) * j as f64 / n[1]]; within(ring, p[0], p[1]) && ground(p[0], p[1]).is_some_and(|g| g > floor - 0.02) }))
}
pub async fn rooms<G: Fn(f64, f64) -> Option<f64> + Sync, B: Fn(f64, f64) -> bool + Sync>(m: &Mass, notes: &[Note], ground: &G, blocked: &B) -> Option<Rooms> {
    if m.ring.len() < 3 { return None }
    let planned = doors(m, notes, ground, blocked);
    breath().await;
    let whole = inset(&m.ring, WALL);
    let inner = whole.as_deref().unwrap_or(&m.ring);
    let kind = class(m.height, m.area);
    let home = m.style < 0 && kind == Class::House;
    let mut r = Rooms::default();
    // the garage first: the rest goes round it
    let mut garage: Option<Vec<P>> = None;
    for d in planned.iter().filter(|d| d.garage) {
        if garage.is_some() { break }
        let Some(ring) = square(d, inner, ground, d.w / 2.0 + 0.7, 6.6, None) else { continue };
        garage = Some(ring.clone());
        r.doors.push(Door { room: r.rooms.len(), ..*d });
        r.rooms.push(finish(m, Use::Garage, 0, ring, vec![], d.z, (d.z + d.h + 0.15).max((d.z + d.h + 0.45).min(m.eaves - 0.05))));
        r.rooms[0].rise = Some((d.at, d.n));
    }
    let rest: Vec<Door> = planned.into_iter().filter(|d| !d.garage).collect();
    if let Some(d) = rest.first() {
        let floor = d.z;
        let usage = if m.style == RETAIL { Use::Shop } else if m.style == SHED || m.style == DECK || m.style < 0 && kind == Class::Shed { Use::Hall } else if home { Use::Home } else { Use::Lobby };
        let over = if m.style >= 0 { floor + m.floors[0] - 0.3 } else if home { floor + 2.7 } else { m.eaves - 0.1 };
        let ceiling = over.min(m.eaves - 0.05).min(floor + 9.0).max(floor + d.h + 0.08);
        let all = whole.clone().filter(|w| !buried(w, floor, ground));
        let (full, ring) = (all.is_some(), all.or_else(|| square(d, inner, ground, 6.0, 12.0, garage.as_deref().and_then(|g| inset(g, -partitions::THICK - 0.05)).as_deref())));
        if let Some(ring) = ring {
            let k = r.rooms.len();
            r.rooms.push(finish(m, usage, 0, ring, vec![], floor, ceiling));
            r.doors.extend(rest.iter().enumerate().filter(|(i, _)| full || *i == 0).map(|(_, d)| Door { room: k, ..*d }));
            if full {
                let up = if home { home_floors(floor, m.eaves) } else if m.style >= 0 && m.style != SHED && m.style != DECK { let n = ((m.floors[3] as usize).min(MOST_FLOORS)).max(1) - 1; (0..n).map(|i| m.base + m.floors[0] + i as f64 * m.floors[1]).collect() } else { vec![] };
                breath().await;
                upstairs(m, notes, &mut r, k, &up).await;
                if usage == Use::Lobby { r.lift = lift(m, notes, &r, k, &rest); if let Some(l) = &r.lift { for q in r.rooms.iter_mut().filter(|q| q.usage != Use::Garage) { q.holes.push(l.core.clone()) } } }
            }
        }
    }
    if r.doors.is_empty() { return None }
    if home { r.ways = into_house(&mut r) }
    breath().await;
    r.panes = panes(m, notes, &r.rooms);
    breath().await;
    r.steps = r.doors.iter().flat_map(|d| steps_to(d, ground)).collect();
    r.aprons = r.doors.iter().filter_map(|d| apron(d, ground)).collect();
    Some(r)
}
/// m: the least a room upstairs is high, the floor between two storeys, and storeys that can be climbed to with the ground floor
const HEADROOM: f64 = 2.15;
const BETWEEN: f64 = 0.25;
const MOST_FLOORS: usize = 4;
/// the floors over a house's ground floor, three metres apart as its windows are, or less under low eaves
fn home_floors(floor: f64, eaves: f64) -> Vec<f64> {
    let (mut out, mut z) = (vec![], floor);
    while out.len() < MOST_FLOORS - 1 { let up = (z + STOREY).min(eaves - 0.05 - HEADROOM); if up < z + 2.5 { break } z = up; out.push(z) }
    out
}
/// the storeys over room `k` and the flights up to them; none where no flight fits
async fn upstairs(m: &Mass, notes: &[Note], r: &mut Rooms, k: usize, floors: &[f64]) {
    let (home, ring) = (r.rooms[k].usage == Use::Home, r.rooms[k].ring.clone());
    let size = if home { stairs::HOME } else { stairs::PUBLIC };
    let low = r.rooms[k].floor;
    let need = r.doors.iter().find(|d| d.room == k).map_or(0.0, |d| d.h + 0.08).max(r.rooms.iter().enumerate().filter(|q| q.0 != k).map(|q| q.1.ceiling + 0.02 - low).fold(2.1, f64::max));
    let up: Vec<f64> = floors.iter().enumerate().filter(|(i, z)| (if *i > 0 { floors[i - 1] } else { low + need - 2.1 }) + 2.1 + BETWEEN <= **z && **z + HEADROOM <= m.eaves - 0.04).map(|z| *z.1).collect();
    if up.is_empty() || up[0] != floors[0] { return }
    let zs: Vec<f64> = std::iter::once(low).chain(up.iter().copied()).collect();
    let run = stairs::run_for(zs.windows(2).map(|z| z[1] - z[0]).fold(0.0, f64::max), size);
    let flat = !home && m.style == 0 && m.area < 400.0;
    let first = r.rooms.len();
    let next: Vec<Room> = up.iter().enumerate().map(|(i, z)| finish(m, if home { Use::Upstairs } else if flat { Use::Home } else { Use::Office }, i + 1, ring.clone(), vec![], *z, up.get(i + 1).map_or((m.eaves - 0.05).min(z + if home { 2.6 } else { 3.6 }), |n| n - BETWEEN))).collect();
    let all: Vec<Room> = r.rooms.iter().cloned().chain(next).collect();
    breath().await;
    let seen = panes(m, notes, &all);
    breath().await;
    let shut: Vec<Vec<P>> = r.rooms.iter().enumerate().filter(|q| q.0 != k).filter_map(|q| inset(&q.1.ring, -partitions::THICK - 0.02)).collect();
    let ways: Vec<(P, P, f64)> = r.doors.iter().filter(|d| d.room == k).map(|d| (d.at, d.n, d.w)).collect();
    let Some(place) = stairs::find(&ring, &shut, &ways, &seen.iter().map(|w| (w.at, w.w)).collect::<Vec<_>>(), size.w, run).await else { return };
    breath().await;
    r.rooms = all;
    r.rooms[k].ceiling = r.rooms[k].ceiling.min(up[0] - BETWEEN);
    if home { for i in first..r.rooms.len() { let mine: Vec<(P, P, f64)> = seen.iter().filter(|w| w.room == i).map(|w| (w.at, w.n, w.w)).collect(); r.rooms[i].split = divide(&ring, &mine, &place, size.w, run).await } }
    r.stairs = up.iter().enumerate().map(|(i, z)| Stair { place, from: if i > 0 { first + i - 1 } else { k }, to: first + i, w: size.w, run, z: [zs[i], *z], above: i + 1 < up.len(), below: i > 0 }).collect();
}
/// is a place clear of a flight, by so much at its ends and beside it
fn beside(s: &Stair, p: P, ends: P, side: f64) -> bool { let [u, v] = s.place.of(p); !(v > -ends[0] && v < s.run + ends[1] && u.abs() < s.w / 2.0 + side) }
/// Where a building has a lift house on its roof, the shaft stands out in the lobby with its doors to whoever comes in, with room to walk all round it.
fn lift(m: &Mass, notes: &[Note], r: &Rooms, k: usize, doors: &[Door]) -> Option<Lift> {
    let plant: Vec<&Note> = notes.iter().filter(|n| n.what == What::Plant).collect();
    let house = plant.first().filter(|p| m.height > 12.0 && p.z[1] - p.z[0] > LIFT.h + 0.3)?;
    let has = |q: &Note, p: P| { let d = [p[0] - q.at[0], p[1] - q.at[1]]; (d[0] * q.n[0] + d[1] * q.n[1]).abs() < q.w / 2.0 + 0.35 && (d[1] * q.n[0] - d[0] * q.n[1]).abs() < q.out[1] / 2.0 + 0.35 };
    let inner = inset(&m.ring, 0.34).unwrap_or_else(|| m.ring.clone());
    let e = house.n;
    let roof = [([-e[1], e[0]], house.out[1] / 2.0), ([e[1], -e[0]], house.out[1] / 2.0), (e, house.w / 2.0), ([-e[0], -e[1]], house.w / 2.0)].into_iter().find_map(|(n, half)| {
        let p = |v: f64| [house.at[0] + n[0] * (half + v), house.at[1] + n[1] * (half + v)];
        [0.5, 1.0, 1.4].iter().all(|v| { let q = p(*v); within(&inner, q[0], q[1]) && !plant.iter().skip(1).any(|o| has(o, q)) }).then(|| (p(0.0), n, house.z[0]))
    })?;
    let (d, ring) = (doors.first()?, &r.rooms[k].ring);
    let free = |p: P| within(ring, p[0], p[1]) && r.stairs.iter().all(|s| beside(s, p, [LANDING; 2], 0.3)) && !doors.iter().any(|q| (q.at[0] - p[0]).long(q.at[1] - p[1]) < q.w / 2.0 + 0.9);
    const HALF: f64 = 1.15;
    const DEEP: f64 = 2.0;
    const ROOM: f64 = 1.05;
    let mut places: Vec<(f64, f64, f64)> = (6..32).flat_map(|v| (-20..=20).map(move |u| (f64::from(u) * 0.5, f64::from(v) * 0.5))).map(|(u, v)| ((v - 5.0).abs() + u.abs() * 0.7, u, v)).collect();
    places.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (_, u, v) = places.into_iter().find(|(_, u, v)| (0..=6).all(|i| (0..=6).all(|j| (i % 6 != 0 && j % 6 != 0) || free(at(d.at, d.n, u + (f64::from(i) / 3.0 - 1.0) * (HALF + ROOM), v - ROOM + f64::from(j) / 6.0 * (DEEP + 2.0 * ROOM))))))?;
    let p = |u: f64, v: f64| at(d.at, d.n, u, v);
    Some(Lift { core: ccw(&[p(u - HALF, v), p(u + HALF, v), p(u + HALF, v + DEEP), p(u - HALF, v + DEEP)]), at: p(u, v), n: d.n, roof })
}
/// m: a lift's doors
pub const LIFT: Doorway = Doorway { w: 1.1, h: 2.1 };
/// The way from the garage into the house: in one of the walls between them, as far from the garage's door as it can be, with
/// floor to walk on behind it, clear of the stairs and the front door. None where the floors are too far apart.
fn into_house(r: &mut Rooms) -> Vec<Way> {
    let (Some(from), Some(to)) = (r.rooms.iter().position(|q| q.usage == Use::Garage), r.rooms.iter().position(|q| q.usage == Use::Home && q.level == 0)) else { return vec![] };
    let (g, h, w) = (&r.rooms[from], &r.rooms[to], DOORWAY.w);
    let Some(gate) = r.doors.iter().find(|d| d.room == from) else { return vec![] };
    let clear = |p: P| h.has(p) && r.stairs.iter().filter(|s| s.from == to).all(|s| beside(s, p, [0.5, 0.2], 0.15)) && !r.doors.iter().any(|d| d.room == to && (d.at[0] - p[0]).long(d.at[1] - p[1]) < d.w + 0.35);
    let (mut best, mut far): (Option<Way>, f64) = (None, f64::NEG_INFINITY);
    for i in 0..g.ring.len() {
        let (a, c) = (g.ring[i], g.ring[(i + 1) % g.ring.len()]);
        let l = (c[0] - a[0]).long(c[1] - a[1]);
        let u = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
        let n = [u[1], -u[0]];
        let mut t = w / 2.0 + 0.05;
        while t + 0.1 <= l - w / 2.0 - 0.15 {
            t += 0.1;
            let p = [a[0] + u[0] * t, a[1] + u[1] * t];
            let d = (p[0] - gate.at[0]).long(p[1] - gate.at[1]);
            if d <= far { continue }
            let low = g.at(p[0], p[1]);
            let z = low.max(h.floor);
            let up = z - low;
            if up > 1.0 || z - h.floor > 0.2 || z + DOORWAY.h + 0.1 > h.ceiling { continue }
            if ![-w / 2.0 - 0.1, 0.0, w / 2.0 + 0.1].iter().all(|u1| [partitions::THICK + 0.03, 0.6, 1.1].iter().all(|v| clear([p[0] + u[0] * u1 + n[0] * v, p[1] + u[1] * u1 + n[1] * v]))) { continue }
            const TREAD: f64 = 0.3;
            let risers = (up / 0.2 - 1e-6).ceil();
            let steps: Vec<Boxed> = (1..risers.max(1.0) as usize).map(|k| { let v = (risers - k as f64 - 0.5) * TREAD; Boxed { c: [p[0] - n[0] * v, p[1] - n[1] * v], u, half: [w / 2.0 + 0.08, TREAD / 2.0], z: [low - 0.1, low + up * k as f64 / risers] } }).collect();
            // (steps in a corner would go into the wall beside them)
            if steps.iter().any(|s| [-1.0, 1.0].iter().any(|k| !within(&g.ring, s.c[0] + u[0] * k * s.half[0], s.c[1] + u[1] * k * s.half[0]))) { continue }
            far = d;
            best = Some(Way { from, to, at: p, n, z, steps });
        }
    }
    if let Some(b) = &best { let g = &mut r.rooms[from]; g.ceiling = g.ceiling.max(b.z + DOORWAY.h + 0.12) }
    best.into_iter().collect()
}
/// the way up to a garage's floor that stands over its drive; none where they are level
fn apron(d: &Door, ground: Ground) -> Option<Apron> {
    if !d.garage { return None }
    let z = d.z - 0.012;
    let low = |v: f64| { let p = at(d.at, d.n, 0.0, -v); ground(p[0], p[1]).unwrap_or(z) };
    if z - low(0.4) < 0.04 { return None }
    let mut out = 0.7;
    while out < 5.0 && z - low(out) > out * 0.14 { out += 0.2 }
    Some(Apron { at: d.at, n: d.n, w: d.w + 0.5, z, out, low: z.min(low(out) + 0.01) })
}
/// a landing at the sill and a flight down to the ground, for a door made by rule that stands above it
fn steps_to(d: &Door, ground: Ground) -> Vec<Boxed> {
    let drop = |v: f64, z: f64| { let p = at(d.at, d.n, 0.0, -v); ground(p[0], p[1]).map(|g| z - g) };
    let mut out = vec![];
    if d.drawn || d.kind == Kind::Lift || drop(0.6, d.z).unwrap_or(0.0) < 0.2 { return out }
    let (mut v, mut z, mut deep) = (0.0, d.z - 0.015, 0.7);
    while out.len() < 16 {
        let Some(h) = drop(v + deep / 2.0, z).filter(|h| *h >= 0.04) else { break };
        out.push(Boxed { c: at(d.at, d.n, 0.0, -(v + deep / 2.0)), u: [-d.n[1], d.n[0]], half: [d.w / 2.0 + 0.2, deep / 2.0], z: [z - h - 0.4, z] });
        v += deep; z -= 0.18; deep = 0.3;
    }
    out
}
/// The windows seen from inside: a house's as they were hung, and near enough the panes the facade is drawn with.
fn panes(m: &Mass, notes: &[Note], rooms: &[Room]) -> Vec<Pane> {
    // which room is a hand's breadth inside this wall, at this height
    let of = |o: P, n: P, z: P| { let p = at(o, n, 0.0, WALL + 0.15); rooms.iter().position(|r| z[0] > r.floor + 0.05 && z[1] < r.ceiling - 0.02 && within(&r.ring, p[0], p[1])) };
    if m.style < 0 { return notes.iter().filter(|n| n.what == What::Window).filter_map(|n| Some(Pane { room: of(n.at, n.n, n.z)?, at: n.at, n: n.n, z: n.z[0], w: n.w, h: n.z[1] - n.z[0] })).collect() }
    let mut out = vec![];
    if m.style == SHED || m.style == DECK { return out }
    let shop = m.style != CLASSICAL;
    for w in walls(&m.ring) {
        let (corner, bay, n) = bays(m.style, m.seed, w.len);
        let (half, z0, z1) = if shop { (bay / 2.0 - 0.28, 0.45, (m.floors[0] - 1.05).min(3.4)) } else { ((bay * 0.23).min(0.8), 0.75, m.floors[0] - 0.7) };
        if half < 0.25 || z1 - z0 < 0.5 { continue }
        for i in 0..n {
            if out.len() >= 160 * rooms.len() { break }
            let p = w.at(corner + (i as f64 + 0.5) * bay, 0.0);
            if let Some(room) = of(p, w.n, [m.base + z0, m.base + z1]) { out.push(Pane { room, at: p, n: w.n, z: m.base + z0, w: half * 2.0, h: z1 - z0 }) }
            // the ones over it: narrower, but where a facade is all glass
            let wide = if m.style == CURTAIN || m.style == 2 { bay / 2.0 - 0.08 } else { (bay * 0.3).min(0.9) };
            for (k, r) in rooms.iter().enumerate().filter(|r| r.1.level > 0) { out.push(Pane { room: k, at: p, n: w.n, z: r.floor + 0.85, w: wide * 2.0, h: (r.ceiling - 0.15).min(r.floor + m.floors[1] - 0.7) - r.floor - 0.85 }) }
        }
    }
    out
}
pub const WOOD: [S; 4] = [[0.56, 0.42, 0.29], [0.44, 0.30, 0.20], [0.68, 0.55, 0.40], [0.36, 0.26, 0.20]];
pub const TILES: [S; 4] = [[0.72, 0.70, 0.66], [0.60, 0.57, 0.52], [0.48, 0.47, 0.46], [0.80, 0.78, 0.74]];
const PILE: [S; 4] = [[0.55, 0.52, 0.47], [0.42, 0.44, 0.47], [0.60, 0.55, 0.46], [0.36, 0.40, 0.38]];
const SLAB: [S; 2] = [[0.55, 0.54, 0.52], [0.50, 0.49, 0.47]];
fn finish(m: &Mass, usage: Use, level: usize, ring: Vec<P>, holes: Vec<Vec<P>>, floor: f64, ceiling: f64) -> Room {
    use Laid::*;
    let (walls, kinds): (&[S], &[Laid]) = match usage {
        Use::Home => (&[[0.84, 0.81, 0.75], [0.80, 0.80, 0.77], [0.74, 0.78, 0.76], [0.85, 0.79, 0.68], [0.72, 0.75, 0.80], [0.88, 0.87, 0.84]], &[Planks, Planks, Carpet]),
        Use::Garage => (&[[0.72, 0.71, 0.68], [0.66, 0.65, 0.62]], &[Concrete]),
        Use::Hall => (&[[0.64, 0.64, 0.62], [0.58, 0.60, 0.60]], &[Concrete]),
        Use::Shop => (&[[0.88, 0.87, 0.84], [0.80, 0.80, 0.78], [0.84, 0.78, 0.68], [0.70, 0.76, 0.76]], &[Tile, Tile, Planks, Concrete]),
        Use::Upstairs => (&[[0.82, 0.80, 0.77], [0.74, 0.79, 0.82], [0.80, 0.76, 0.80], [0.78, 0.81, 0.74], [0.86, 0.80, 0.72]], &[Carpet, Carpet, Planks]),
        Use::Office => (&[[0.82, 0.82, 0.80], [0.76, 0.79, 0.81], [0.83, 0.80, 0.74]], &[Carpet, Carpet, Tile]),
        Use::Lobby => (&[[0.80, 0.78, 0.73], [0.76, 0.77, 0.78], [0.84, 0.82, 0.78]], &[Tile, Carpet]),
    };
    let own = |k: f64, n: usize| { let s = (m.ring[0][0] * 12.9898 + m.ring[0][1] * 78.233 + k * 37.719).sin() * 43758.5453; ((s - s.floor()) * n as f64) as usize % n };
    let laid = kinds[own(1.0, kinds.len())];
    let floors: &[S] = match laid { Planks => &WOOD, Tile => &TILES, Carpet => &PILE, Concrete => &SLAB };
    Room { usage, level, ring, holes, floor, ceiling, rise: None, split: None, laid, floors: floors[own(2.0, floors.len())], walls: walls[own(3.0, walls.len())] }
}
/// of its ceiling
pub fn over(u: Use) -> S { match u { Use::Home | Use::Upstairs => [0.92, 0.91, 0.88], Use::Garage => [0.78, 0.77, 0.74], Use::Hall => [0.58, 0.58, 0.57], Use::Shop => [0.90, 0.90, 0.88], Use::Office => [0.89, 0.89, 0.87], Use::Lobby => [0.89, 0.88, 0.86] } }
/// the way a room runs, along its longest wall: floors are laid and lamps hung by it
pub fn along(ring: &[P]) -> P {
    let w = (0..ring.len()).map(|i| { let (a, c) = (ring[i], ring[(i + 1) % ring.len()]); let l = (c[0] - a[0]).long(c[1] - a[1]); (l, [(c[0] - a[0]) / l.max(1e-9), (c[1] - a[1]) / l.max(1e-9)]) });
    w.reduce(|a, b| if b.0 > a.0 { b } else { a }).map_or([1.0, 0.0], |w| w.1)
}
/// where the lamps hang in a room: in one that is divided, some in every part
pub fn lamps(r: &Room) -> Vec<P> {
    let hung = |ring: &[P]| {
        let of = |i: usize, f: fn(f64, f64) -> f64| ring.iter().map(|v| v[i]).reduce(f).unwrap_or(0.0);
        let (lo, size) = ([of(0, f64::min), of(1, f64::min)], [of(0, f64::max) - of(0, f64::min), of(1, f64::max) - of(1, f64::min)]);
        let gap = (size[0] * size[1] / 40.0).sqrt().max(4.5);
        let n = size.map(|s| (s / gap).round().max(1.0));
        let mut out: Vec<P> = vec![];
        for j in 0..n[1] as usize { for i in 0..n[0] as usize {
            let p = [lo[0] + size[0] * (i as f64 + 0.5) / n[0], lo[1] + size[1] * (j as f64 + 0.5) / n[1]];
            if [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]].iter().all(|d| within(ring, p[0] + d[0], p[1] + d[1])) && !r.holes.iter().any(|h| within(h, p[0], p[1])) { out.push(p) }
        } }
        out
    };
    let Some(s) = &r.split else { return hung(&r.ring) };
    s.parts.iter().flat_map(|(_, ring)| { let l = hung(ring); if !l.is_empty() { return l } let c = [0, 1].map(|i| ring.iter().map(|p| p[i]).sum::<f64>() / ring.len() as f64); if within(ring, c[0], c[1]) { vec![c] } else { vec![] } }).collect()
}
