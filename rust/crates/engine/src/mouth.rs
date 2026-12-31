//! What an animal does with its mouth: it bites what is in front of it, and where there is nothing it grazes. And what it
//! leaves behind. `modes/mouth.ts` of the web game and `tickBeast` in its `main.ts`; the figure puts the head where
//! `modes::Mouthing` says (`tools/figures.mjs`).
use crate::{arms::{What, Who}, car::V, fight::{Act, GIRTH}, modes::{row::{Motion, Row}, wrap, Mouthing}, rides::Empty, World};
use std::f64::consts::TAU;

/// how far the muzzle goes: `y` m above the feet, `yaw` rad to the right
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Aim { pub y: f64, pub yaw: f64 }
/// s from the press to the teeth, and until the head is back
pub const SNAP: f64 = 0.16;
const BITE: f64 = 0.42;
/// s a head takes to the grass, and up again; and s between two mouthfuls
const DOWN: f64 = 0.55;
const UP: f64 = 0.35;
const CROP: f64 = 1.15;
/// m past the muzzle that a bite reaches, how far to a side, rad, and m up or down to somebody
const PAST: f64 = 0.8;
const WIDE: f64 = 1.05;
const TALL: f64 = 1.5;
/// where it feels for what is solid, rad to a side
const FEEL: [f64; 7] = [0.0, -0.3, 0.3, -0.6, 0.6, -0.95, 0.95];

/// m from an animal's middle to its muzzle, standing: by how far its legs are apart, or by its girth
pub fn muzzle(row: &Row) -> f64 { (match &row.motion { Motion::Legs(m) if m.base > 0.0 => m.base, _ => row.body.radius * 2.0 }) * 1.1 }
/// what a bite takes off somebody's 100, and the m/s it shoves them with: a horse 18 and 2.5, a hawk 5 and 0.4
pub fn harm(kg: f64) -> f64 { (4.0 + kg.sqrt() * 0.6).round() }
pub fn force(kg: f64) -> f64 { (0.4 + kg / 250.0).min(2.5) }
/// half the width of a heap by the animal's weight: a horse 18 cm, a deer 10, a fox 4, a hawk 2
pub fn size(kg: f64) -> f64 { 0.022 * kg.cbrt() }

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Does { #[default] Nothing, Bite, Graze }
/// the moment of the teeth, and a mouthful of grass
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Says { Snap, Crop }
#[derive(Clone, Copy, Debug, Default)]
pub struct Mouth { pub does: Does, t: f64, aim: Aim, k: f64, snapped: bool }
impl Mouth {
    /// The bite button. `at`: what there is to bite. Whether anything came of it.
    pub fn press(&mut self, at: Option<Aim>, grass: bool) -> bool {
        if self.does == Does::Bite && self.t < BITE { return false }
        if let Some(aim) = at { *self = Mouth { does: Does::Bite, t: 0.0, aim, k: self.k, snapped: false }; return true }
        if !grass || self.does == Does::Graze { return false }
        (self.does, self.t) = (Does::Graze, 0.0);
        true
    }
    /// Once a picture. `off`: it is going somewhere, or is off its feet.
    pub fn step(&mut self, dt: f64, off: bool) -> Option<Says> {
        self.t += dt;
        if self.does == Does::Bite {
            let snap = !self.snapped && self.t >= SNAP;
            self.snapped |= snap;
            if self.t >= BITE { self.does = Does::Nothing }
            self.k = if self.t < SNAP { self.k.max(self.t / SNAP) } else { (1.0 - (self.t - SNAP) / (BITE - SNAP)).max(0.0) };
            return snap.then_some(Says::Snap)
        }
        if self.does == Does::Graze {
            if !off {
                self.aim = Aim::default();
                self.k = (self.k + dt / DOWN).min(1.0);
                let crops = |t: f64| ((t - DOWN) / CROP).floor();
                return (self.k == 1.0 && crops(self.t - dt) < crops(self.t)).then_some(Says::Crop)
            }
            self.does = Does::Nothing
        }
        self.k = (self.k - dt / UP).max(0.0);
        None
    }
    /// where the head is to be now
    pub fn pose(&self) -> Mouthing {
        if self.k <= 0.0 { return Mouthing::default() }
        let (k, grass) = (self.k * self.k * (3.0 - 2.0 * self.k), self.does == Does::Graze);
        Mouthing { k, y: self.aim.y, yaw: self.aim.yaw + if grass { (self.t * 0.7).sin() * 0.25 } else { 0.0 }, chew: if grass { (self.t / CROP * TAU).sin() } else { 0.0 } }
    }
}

/* ---- and behind ------------------------------------------------------------------------------- */

/// `floor`: where it comes to lie; `r`: half its width, m; `white`: a bird's
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Heap { pub at: V, pub floor: f64, vy: f64, pub r: f64, pub yaw: f64, pub white: bool, pub age: f64 }
/// how many lie about at once, how long, and how long the last of one takes, s; and s between one and the next
pub const HEAPS: usize = 60;
const LIES: f64 = 240.0;
const GOES: f64 = 6.0;
const AGAIN: f64 = 0.8;
impl Heap {
    pub fn new(at: V, floor: f64, r: f64, yaw: f64, white: bool) -> Self { Heap { at, floor, vy: 0.0, r, yaw, white, age: 0.0 } }
    /// how much of it is left, 0 to 1
    pub fn left(&self) -> f64 { ((LIES - self.age) / GOES).clamp(0.0, 1.0) }
}
/// what is to be heard of an animal: teeth in somebody or in metal, a mouthful of grass, and a heap that comes down
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Heard { Bite, Metal, Crop, Heap }
#[derive(Default)]
pub struct Heaps { pub all: Vec<Heap>, wait: f64, /** whoever makes it heard empties it */ pub unheard: Vec<(Heard, V)> }
impl Heaps {
    /// false: too soon after the last
    pub fn drop(&mut self, h: Heap) -> bool {
        if self.wait > 0.0 { return false }
        self.wait = AGAIN;
        if self.all.len() >= HEAPS { self.all.remove(0); }
        self.all.push(h);
        true
    }
    /// once a picture; they fall at `g` m/s²
    pub fn step(&mut self, dt: f64, g: f64) {
        self.wait -= dt;
        let Heaps { all, unheard, .. } = self;
        for h in all.iter_mut() {
            h.age += dt;
            if h.at[1] <= h.floor { continue }
            h.vy -= g * dt;
            h.at[1] += h.vy * dt;
            if h.at[1] <= h.floor { h.at[1] = h.floor; if unheard.len() < 50 { unheard.push((Heard::Heap, h.at)) } }
        }
        all.retain(|h| h.age <= LIES)
    }
}

/// what it would bite
#[derive(Clone, Copy, Debug)]
enum Prey { Person(usize), Beast(u32), Car(Who) }
impl World {
    /// All it could bite from here, the nearest first: how far off, where its mouth would go, what it is, and where.
    fn to_bite(&self) -> Vec<(f64, Aim, Prey, V)> {
        let Some(r) = &self.rider else { return vec![] };
        let (at, yaw, far) = (r.state.at, r.state.yaw, muzzle(&r.row) + PAST);
        let mut out = vec![];
        for (i, p) in self.people.all.iter().enumerate() {
            let (dx, dz) = (p.at[0] - at[0], p.at[1] - at[2]);
            let (d, turn) = (dx.hypot(dz) - GIRTH, wrap(dx.atan2(-dz) - yaw));
            if d > far || turn.abs() > WIDE || p.body.act == Act::Out { continue }
            let Some(y) = self.footing(p.at).or(self.site.is_none().then_some(at[1])).map(|y| y + p.body.up) else { continue };
            if (y - at[1]).abs() <= TALL { out.push((d, Aim { y: (y - at[1] + 1.0).max(0.35), yaw: turn }, Prey::Person(i), [p.at[0], y + 1.0, p.at[1]])) }
        }
        for turn in FEEL { for h in [0.55, (r.row.body.height * 0.55).clamp(0.3, 0.9)] {
            let dir = [(yaw + turn).sin(), 0.0, -(yaw + turn).cos()];
            let Some((what, d, who)) = self.met([at[0], at[1] + h, at[2]], dir, far, 0.0, [r.solid(), None]) else { continue };
            let beast = if let Who::Solid(c) = who { self.left.iter().find(|l| l.solid() == c && l.legs()).map(|l| l.n) } else { None };
            let prey = match beast { Some(n) => Prey::Beast(n), None if what == What::Car => Prey::Car(who), None => continue };
            out.push((d, Aim { y: h, yaw: turn }, prey, [at[0] + dir[0] * d, at[1] + h, at[2] + dir[2] * d]))
        } }
        out.sort_by(|a, b| a.0.total_cmp(&b.0));
        out
    }
    /// the teeth close
    fn snap(&mut self) {
        let Some((_, aim, prey, at)) = self.to_bite().into_iter().next() else { return };
        let Some((kg, from, yaw)) = self.rider.as_ref().map(|r| (r.row.mass, r.state.at, r.state.yaw + aim.yaw)) else { return };
        let dir = [yaw.sin(), 0.0, -yaw.cos()];
        let heard = match prey {
            Prey::Person(i) => { self.people.bitten(i, [dir[0], dir[2]].map(|v| v * force(kg)), harm(kg), force(kg) * 12.0, at); Heard::Bite }
            Prey::Beast(n) => { self.startle(n, from); Heard::Bite }
            Prey::Car(who) => {
                // as one round does it, and no harder
                let body = if let Who::Solid(c) = who { self.physics.colliders.get(c).and_then(|c| c.parent()) } else { None };
                let i = match who { Who::Traffic(i) => Some(i), _ => self.arms.flung.iter().find(|f| Some(f.body) == body).map(|f| f.i) };
                if let Some(i) = i { self.hit_car(i, dir, 1.0, 0.15, Some(0.05), "bite"); }
                else if let Some(c) = self.left.iter_mut().find_map(|l| match &mut l.what { Empty::Car(c) if Some(c.0.body) == body => Some(c), _ => None }) { c.0.state.damage = (c.0.state.damage + 0.05).min(1.0) }
                Heard::Metal
            }
        };
        self.heaps.unheard.push((heard, at))
    }
    /// Once a picture, before the feet: the bite, the grass and the heap.
    pub(crate) fn beast(&mut self, dt: f64) {
        let Some(r) = self.rider.as_ref().filter(|r| r.row.animal) else { return };
        let (want, s) = (r.want, r.state);
        let goes = want.fwd.hypot(want.side) > 0.2;
        if self.input.tapped("bite") {
            let at = self.to_bite().first().map(|b| b.1);
            if let Some(r) = &mut self.rider { r.mouth.press(at, s.grounded && !s.wet && s.speed < 1.5 && !goes); }
        }
        let Some(r) = &mut self.rider else { return };
        let said = r.mouth.step(dt, !s.grounded || s.wet || want.jump || goes);
        if r.mouth.does == Does::Bite { (r.want.fwd, r.want.side, r.want.boost) = (want.fwd * 0.25, want.side * 0.25, false) }
        r.state.mouth = r.mouth.pose();
        match said { Some(Says::Snap) => self.snap(), Some(Says::Crop) => self.heaps.unheard.push((Heard::Crop, s.at)), None => {} }
        if self.input.tapped("poop") && !s.wet {
            let Some(row) = self.rider.as_ref().map(|r| r.row.clone()) else { return };
            let back = muzzle(&row) * 0.75;
            let at = [s.at[0] - s.yaw.sin() * back, s.at[1] + row.body.height * 0.4, s.at[2] + s.yaw.cos() * back];
            let (floor, water) = self.around(None, |w| (w.support(at[0], at[2], at[1]).unwrap_or(s.at[1]), w.water(at[0], at[2])));
            // (into the water it is gone)
            if water.is_none_or(|w| w.y <= floor + 0.05) { let turn = self.heaps.all.len() as f64 * 2.4; self.heaps.drop(Heap::new(at, floor, size(row.mass), s.yaw + turn, row.scheme == "flap")); }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const F: f64 = 1.0 / 60.0;
    #[test]
    fn it_bites_once_a_press_at_the_moment_of_the_teeth_and_is_back_soon() {
        let (mut m, mut said) = (Mouth::default(), vec![]);
        assert!(m.press(Some(Aim { y: 1.0, yaw: 0.2 }), true) && !m.press(Some(Aim::default()), true));
        for i in 1..60 { if let Some(s) = m.step(F, true) { said.push((i, s)) } }
        assert_eq!(said, [(10, Says::Snap)]);
        assert_eq!((m.pose(), m.does), (Mouthing::default(), Does::Nothing));
    }
    #[test]
    fn it_grazes_where_there_is_nothing_to_bite_until_it_moves() {
        let mut m = Mouth::default();
        assert!(!m.press(None, false) && m.press(None, true));
        let crops = (0..360).filter(|_| m.step(F, false) == Some(Says::Crop)).count();
        assert!(m.does == Does::Graze && m.pose().k == 1.0 && m.pose().y == 0.0 && (4..7).contains(&crops), "{crops}");
        // something comes by: it is bitten from there
        assert!(m.press(Some(Aim { y: 0.5, yaw: 0.0 }), true) && m.does == Does::Bite);
        for _ in 0..60 { m.step(F, false); }
        m.press(None, true);
        for _ in 0..60 { m.step(F, false); }
        m.step(F, true);
        assert_eq!(m.does, Does::Nothing);
        for _ in 0..30 { m.step(F, true); }
        assert_eq!(m.pose().k, 0.0);
    }
    #[test]
    fn a_bite_and_a_heap_go_by_the_weight() {
        assert_eq!([560.0, 90.0, 7.0, 1.2].map(harm), [18.0, 10.0, 6.0, 5.0]);
        assert!(force(560.0) == 2.5 && force(1.2) < 0.5);
        assert_eq!([560.0, 90.0, 7.0, 1.2].map(|k| (size(k) * 100.0).round()), [18.0, 10.0, 4.0, 2.0]);
        let l = crate::vehicles::Library::default();
        let far = |id: &str| muzzle(&l.row(id).unwrap());
        assert!(far("horse") > far("deer") && far("deer") > far("fox") && far("fox") > far("bird"));
        for (id, is) in [("horse", true), ("deer", true), ("fox", true), ("bird", true), ("walk-third", false), ("winged", false), ("motorcycle", false)] { assert_eq!(l.row(id).unwrap().animal, is, "{id}") }
    }
    #[test]
    fn a_heap_falls_lies_there_and_goes_and_there_are_never_too_many() {
        let one = |x: f64| Heap::new([x, 1.0, 0.0], 0.0, 0.1, 0.0, false);
        let mut h = Heaps::default();
        assert!(h.drop(one(0.0)) && !h.drop(one(0.0)));
        for _ in 0..60 { h.step(F, 9.81) }
        assert_eq!((h.all[0].at[1], h.unheard.len()), (0.0, 1));
        h.step(LIES - 4.0, 9.81);
        assert!(h.all[0].left() < 1.0);
        h.step(4.0, 9.81);
        assert!(h.all.is_empty());
        for i in 0..HEAPS + 5 { h.drop(one(i as f64)); h.step(AGAIN, 9.81) }
        assert_eq!((h.all.len(), h.all[0].at[0]), (HEAPS, 5.0));
    }
}
