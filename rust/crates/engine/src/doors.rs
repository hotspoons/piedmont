//! Doors that open, and the buildings behind them, for the few that are close enough to walk into (`interiors.ts`). A
//! building near the player is wanted hollow (`Doors::want`); whoever draws the map makes a `Home` of it, off the clock,
//! and gives it back (`give`). Then its solid box makes way for walls, floors and doors, and all of that goes again when
//! the player has gone. A hundred thousand buildings cost nothing but a look round now and then.
use crate::{car::V, modes::place::flat, physics::{Layer, Physics}, plan::within, site::Key, World};
use piedmont_core::Long;
use rapier3d::prelude::*;
use std::{collections::{BTreeMap, BTreeSet}, sync::Arc};

/// a building, by the bits of its middle
pub type Id = [u64; 2];
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind { Hinge, /** in two halves */ Slide, /** up under the ceiling, for a car */ Lift }
/// `at`: the middle of its sill on the outside of the wall; `out`: the way out of it, x and z; `room`: which one it opens on
#[derive(Clone, Copy, Debug)]
pub struct Door { pub kind: Kind, pub at: V, pub out: [f64; 2], pub wide: f64, pub high: f64, pub garage: bool, pub room: usize }
/// Outlines in x and z; `level`: storeys over the one the doors are on.
#[derive(Clone, Debug)]
pub struct Room { pub ring: Vec<[f64; 2]>, pub holes: Vec<Vec<[f64; 2]>>, pub floor: f64, pub ceiling: f64, pub level: usize }
/// where one stands before a lift's doors and which way one comes out of them (yaw 0 is north): in the lobby and on the roof
#[derive(Clone, Copy, Debug)]
pub struct Lift { pub low: (V, f64), pub roof: (V, f64) }
/// What of a building is solid once it is hollow. The shapes are made with it: here they are only put in their place.
pub struct Home { pub id: Id, pub key: Key, pub lo: [f64; 2], pub hi: [f64; 2], pub doors: Vec<Door>, pub rooms: Vec<Room>, pub walls: Vec<SharedShape>, pub floor: Option<SharedShape>, pub lift: Option<Lift> }
impl Home {
    /// m from a place to its bounds
    fn away(&self, x: f64, z: f64) -> f64 { apart(self.lo, self.hi, x, z) }
    /// the room a place is in, `y` its height: the highest whose floor is not over it
    pub fn room(&self, [x, y, z]: V) -> Option<usize> { self.rooms.iter().enumerate().filter(|(_, r)| y + 0.7 > r.floor && y < r.ceiling && within(&r.ring, x, z) && !r.holes.iter().any(|h| within(h, x, z))).max_by(|a, b| a.1.floor.total_cmp(&b.1.floor)).map(|r| r.0) }
}
fn apart(lo: [f64; 2], hi: [f64; 2], x: f64, z: f64) -> f64 { (lo[0] - x).max(x - hi[0]).max(0.0).long((lo[1] - z).max(z - hi[1]).max(0.0)) }
/// `t`: how far each door is open, 0 to 1
pub struct Open { pub home: Arc<Home>, pub t: Vec<f64>, hold: Vec<f64>, leaf: Vec<Option<RigidBodyHandle>>, bodies: Vec<RigidBodyHandle>, solid: bool }
#[derive(Clone, Copy, Debug)]
pub struct Want { pub id: Id, pub key: Key, pub mid: [f64; 2] }
/// `want`: what is to be made hollow, nearest first, of what is not yet
#[derive(Default)]
pub struct Doors { /** the building and the storey somebody is in */ pub inside: Option<(Id, usize)>, pub want: Vec<Want>, pub open: BTreeMap<Id, Open>, /** those with no way in */ none: BTreeSet<Id>, looked: Option<([f64; 2], u64, f64)>, /** bodies of homes that were let go */ gone: Vec<RigidBodyHandle> }
/// m: opened up from here on, and let go beyond there
const NEAR: f64 = 34.0;
const FAR: f64 = 55.0;
/// buildings hollow at once
const MOST: usize = 8;
/// m/s: nobody drives in at a door faster
const FAST: f64 = 14.0;

impl Doors {
    /// `h`: none where a building has no way in
    pub fn give(&mut self, id: Id, h: Option<Arc<Home>>) {
        self.want.retain(|w| w.id != id);
        let Some(home) = h else { self.none.insert(id); return };
        let n = home.doors.len();
        self.open.insert(id, Open { home, t: vec![0.0; n], hold: vec![0.0; n], leaf: vec![None; n], bodies: vec![], solid: false });
    }
    /// is it made of walls and rooms now, and not one solid box
    pub fn hollow(&self, id: Id) -> bool { self.open.get(&id).is_some_and(|o| o.solid) }
    pub fn wants(&self, id: Id) -> bool { self.want.iter().any(|w| w.id == id) }
    /// is there a room to stand in there: one whose building is hollow
    pub fn roomy(&self, x: f64, z: f64) -> bool { self.open.values().any(|o| o.solid && o.home.rooms.iter().any(|r| within(&r.ring, x, z))) }
    /// the building and the room a place is in
    pub fn room(&self, at: V) -> Option<(Id, usize)> { self.open.iter().find_map(|(id, o)| Some((*id, o.home.room(at)?))) }
    /// where the lift within reach goes to, and which way one comes out of it; true: up
    pub fn lift(&self, at: V) -> Option<(V, f64, bool)> {
        self.open.values().filter_map(|o| o.home.lift.as_ref()).find_map(|l| {
            let by = |p: V| flat(p, at) < 1.6 && (p[1] - at[1]).abs() < 1.0;
            if by(l.roof.0) { Some((l.low.0, l.low.1, false)) } else if by(l.low.0) { Some((l.roof.0, l.roof.1, true)) } else { None }
        })
    }
    fn drop(&mut self, id: Id) { if let Some(o) = self.open.remove(&id) { self.gone.extend(o.bodies); self.gone.extend(o.leaf.into_iter().flatten()) } }
}

/// who a door opens for: where they are and how they move, half as wide as they are, and how high
struct Visitor { at: V, vel: V, half: f64, height: f64, drives: bool }
fn visitor(w: &World) -> Option<Visitor> {
    if w.fly.is_some() { return None }
    if let (Some(c), Some(d)) = (&w.car, &w.car_def) { return Some(Visitor { at: w.car_pose().0, vel: c.velocity(&w.physics), half: d.size[1] / 2.0, height: d.size[2], drives: true }) }
    let r = w.rider.as_ref()?;
    let b = r.row.board.as_ref();
    Some(Visitor { at: r.state.at, vel: r.state.vel, half: b.map_or(r.row.body.radius, |b| b.size[1]), height: b.map_or(r.row.body.height, |b| b.size[2]), drives: b.is_some() })
}
/// a place in a door's own frame: along it, and out of it
fn facing(d: &Door, x: f64, z: f64) -> [f64; 2] { let p = [x - d.at[0], z - d.at[2]]; [p[1] * d.out[0] - p[0] * d.out[1], p[0] * d.out[0] + p[1] * d.out[1]] }
/// Does it open for them? They have to fit, and to be coming to it, not going by.
fn wants(d: &Door, w: &Visitor, ring: Option<&[[f64; 2]]>) -> bool {
    let [u, v] = facing(d, w.at[0], w.at[2]);
    if (w.at[1] - d.at[1]).abs() > 2.2 || w.half * 2.0 > d.wide - 0.04 || w.height > d.high + 0.15 { return false }
    if u.abs() < d.wide / 2.0 + 0.3 && v.abs() < if w.drives { 3.0 } else { 1.4 } { return true }
    // a garage is shut to somebody walking past, and opens to somebody who is in it
    if !w.drives || d.kind != Kind::Lift { return u.long(v) <= 2.8 && (d.kind != Kind::Lift || ring.is_some_and(|r| within(r, w.at[0], w.at[2]))) }
    let speed = w.vel[0].long(w.vel[2]);
    if speed > FAST || u.abs() > d.wide / 2.0 + 2.0 || !(-9.0..=14.0).contains(&v) { return false }
    // coming at it, from either side, or standing on the drive in front of it
    let out = w.vel[0] * d.out[0] + w.vel[2] * d.out[1];
    out * v < -0.4 * v.abs() && out.abs() > speed * 0.6 || speed < 1.0 && v < 6.0
}

/// Once a picture: which buildings are to be hollow, what of them is solid, and their doors.
pub fn doors(w: &mut World, dt: f64) {
    let who = visitor(w);
    if let Some(s) = &mut w.site { s.doors.inside = who.as_ref().and_then(|v| s.doors.room(v.at)).map(|(id, r)| (id, s.doors.open[&id].home.rooms[r].level)) }
    // (a building with something standing in it stays open: shut, its solid box would be round a car)
    let stands: Vec<V> = w.left.iter().map(|l| l.stood.at).collect();
    let World { site: Some(site), physics, solid, .. } = w else { return };
    for h in std::mem::take(&mut site.doors.gone) { physics.remove(h) }
    let at = who.as_ref().map(|w| [w.at[0], w.at[2]]);
    let shut: Vec<Id> = site.doors.open.iter().filter(|(_, o)| {
        let h = &o.home;
        !site.tiles.get(&h.key).is_some_and(|t| t.fine) || at.is_none_or(|[x, z]| h.away(x, z) > FAR) && !stands.iter().any(|p| h.away(p[0], p[2]) <= 0.0)
    }).map(|o| *o.0).collect();
    for id in shut { site.doors.drop(id); solid.fill() }
    let Some(who) = who else { site.doors.want.clear(); return };
    let [x, z] = [who.at[0], who.at[2]];
    let speed = who.vel[0].long(who.vel[2]);
    // a look round now and then; at speed nobody is about to go in anywhere
    let now = site.changes;
    let d = &site.doors;
    if speed > FAST { site.doors.want.clear() }
    else if d.looked.is_none_or(|(p, c, t)| c != now || t > 0.5 || (p[0] - x).long(p[1] - z) > 4.0) {
        // (a little ahead of somebody who is moving)
        let (ax, az) = (x + who.vel[0] * 1.2, z + who.vel[2] * 1.2);
        let mut near: Vec<(f64, Want)> = site.homes(x, z, 150.0).filter_map(|b| {
            let id = b.mid.map(f64::to_bits);
            if d.none.contains(&id) || (b.mid[0] - x).abs().max((b.mid[1] - z).abs()) > 150.0 { return None }
            let of = |i: usize, f: fn(f64, f64) -> f64| b.ring.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0);
            let (lo, hi) = ([of(0, f64::min), of(1, f64::min)], [of(0, f64::max), of(1, f64::max)]);
            let far = apart(lo, hi, x, z).min(apart(lo, hi, ax, az));
            if far > NEAR { return None }
            let key = site.tiles.values().find(|t| t.fine && t.ground(b.mid[0], b.mid[1]).is_some())?.key;
            Some((far, Want { id, key, mid: b.mid }))
        }).collect();
        near.sort_by(|a, b| a.0.total_cmp(&b.0));
        near.truncate(MOST);
        // the farthest makes room for one that is nearer
        while site.doors.open.len() + near.iter().filter(|n| !site.doors.open.contains_key(&n.1.id)).count() > MOST {
            let Some(id) = site.doors.open.iter().filter(|(id, o)| !near.iter().any(|n| n.1.id == **id) && !stands.iter().any(|p| o.home.away(p[0], p[2]) <= 0.0)).max_by(|a, b| a.1.home.away(x, z).total_cmp(&b.1.home.away(x, z))).map(|o| *o.0) else { break };
            site.doors.drop(id);
            solid.fill();
        }
        site.doors.want = near.into_iter().map(|n| n.1).filter(|n| !site.doors.open.contains_key(&n.id)).collect();
        site.doors.looked = Some(([x, z], now, 0.0));
    }
    if let Some(l) = &mut site.doors.looked { l.2 += dt }
    for h in std::mem::take(&mut site.doors.gone) { physics.remove(h) }
    let ways: Vec<(Door, Id, usize)> = site.doors.open.iter().flat_map(|(id, o)| o.home.doors.iter().enumerate().map(|(i, d)| (*d, *id, i))).collect();
    for (id, o) in &mut site.doors.open { if !o.solid {
        // one building's a picture, and its solid box makes way for them
        o.solid = true;
        let h = o.home.clone();
        let put = |physics: &mut Physics, s: &SharedShape, rub: f32| physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::new(s.clone()).friction(rub), Layer::Structure, true));
        o.bodies.extend(h.walls.iter().map(|s| put(physics, s, 0.8)));
        o.bodies.extend(h.floor.iter().map(|s| put(physics, s, 0.9)));
        solid.hollow(physics, *id);
        break
    } }
    for (d, id, i) in ways {
        let Some(o) = site.doors.open.get_mut(&id).filter(|o| o.solid) else { continue };
        if wants(&d, &who, o.home.rooms.get(d.room).map(|r| &r.ring[..])) { o.hold[i] = 1.2 } else {
            o.hold[i] -= dt;
            // nothing is shut on whatever stands in the way
            let by = |x: f64, z: f64, half: f64| { let [u, v] = facing(&d, x, z); u.abs() < d.wide / 2.0 + 0.5 + half && v.abs() < 1.4 + half * 1.3 };
            if o.t[i] > 0.0 && (by(x, z, who.half) && (who.at[1] - d.at[1]).abs() < 2.2 || stands.iter().any(|p| (p[1] - d.at[1]).abs() < 2.2 && by(p[0], p[2], 1.0))) { o.hold[i] = o.hold[i].max(0.4) }
        }
        let rate = match d.kind { Kind::Lift => 0.62, Kind::Slide => 1.5, Kind::Hinge => 1.9 };
        o.t[i] = if o.hold[i] > 0.0 { (o.t[i] + dt * rate).min(1.0) } else { (o.t[i] - dt * rate * 0.7).max(0.0) };
        let shut = o.t[i] < 0.45;
        if shut != o.leaf[i].is_some() {
            if let Some(h) = o.leaf[i].take() { physics.remove(h) } else {
                let c = ColliderBuilder::cuboid((d.wide / 2.0) as f32, (d.high / 2.0) as f32, 0.05).position(Pose::from_parts(Vector::new((d.at[0] - d.out[0] * 0.04) as f32, (d.at[1] + d.high / 2.0) as f32, (d.at[2] - d.out[1] * 0.04) as f32), Rotation::from_rotation_y(d.out[0].atan2(d.out[1]) as f32)));
                o.leaf[i] = Some(physics.fixed([0.0; 3], Physics::describe(c.friction(0.6), Layer::Structure, true)))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn door(kind: Kind, wide: f64) -> Door { Door { kind, at: [0.0; 3], out: [0.0, 1.0], wide, high: 2.1, garage: kind == Kind::Lift, room: 0 } }
    #[test]
    fn a_door_opens_for_whoever_comes_to_it_and_fits() {
        let walker = |x: f64, z: f64| Visitor { at: [x, 0.0, z], vel: [0.0, 0.0, -1.0], half: 0.3, height: 1.8, drives: false };
        let car = |x: f64, z: f64, v: f64| Visitor { at: [x, 0.0, z], vel: [0.0, 0.0, v], half: 0.9, height: 1.5, drives: true };
        let (front, garage) = (door(Kind::Hinge, 0.91), door(Kind::Lift, 2.7));
        assert!(wants(&front, &walker(0.5, 2.0), None) && !wants(&front, &walker(4.0, 1.0), None) && !wants(&front, &car(0.0, 1.0, -1.0), None));
        // up the drive and not past the house; and a garage is no way in for who walks by
        assert!(wants(&garage, &car(0.0, 10.0, -4.0), None) && !wants(&garage, &car(0.0, 10.0, 4.0), None) && !wants(&garage, &car(1.0, 10.0, -20.0), None));
        assert!(!wants(&garage, &walker(0.0, 2.5), None) && wants(&garage, &walker(0.0, -2.5), Some(&[[-3.0, -6.0], [3.0, -6.0], [3.0, 0.0], [-3.0, 0.0]])));
    }
}
