//! What goes into a car with its driver, and comes out again when it is asked for: `game/modes/gear.ts`. Whoever gets in on
//! skates, a board or a scooter or with wings leaves that in the car and gets out with nothing on; beside the car there is a
//! list of what is in it. Which things those are, a vehicle's file says (`fits`).
use crate::{modes::place::apart, rides::Empty, Choices, World};

/// m from the car's side: as far as somebody goes and is still at the car
pub const REACH: f64 = 6.0;
/// s the pad's button is held before the list comes up
pub const HOLD: f64 = 0.35;

/// A thing in a car. `lies`: it was put on from there and got off somewhere, and stands about under that number.
#[derive(Clone, Debug, PartialEq)]
pub struct Packed { pub id: String, pub lies: Option<u32> }
/// The list, while it is open: whose it is, what each row puts on (none: on foot, and what is worn goes back), and which is chosen.
#[derive(Clone, Debug)]
pub(crate) struct Trunk { car: u32, rows: Vec<Option<String>>, on: Option<String>, at: usize }

impl World {
    /// what the player wears or rides that goes into a car with them
    pub(crate) fn gear(&self) -> Option<String> { self.rider.as_ref().filter(|r| r.row.fits).map(|r| r.row.id.clone()) }
    fn packed(&mut self, car: u32) -> Option<&mut Vec<Packed>> { self.left.iter_mut().find(|l| l.n == car).and_then(|l| if let Empty::Car(c) = &mut l.what { Some(&mut c.1.gear) } else { None }) }
    /// The nearest car within reach that has something in it for the player; none in a fight, where the button is the guard.
    fn car_with_gear(&self) -> Option<u32> {
        let r = self.rider.as_ref().filter(|r| (r.row.person || r.row.fits) && r.state.grounded && self.fly.is_none() && !self.paused && !self.rules.locked && !self.input.fight)?;
        let has = |w: &Empty| matches!(w, Empty::Car(c) if c.1.gear.iter().any(|g| self.may(&g.id)));
        self.left.iter().filter(|l| has(&l.what)).map(|l| (apart(r.state.at, &l.stood), l.n)).filter(|d| d.0 <= REACH).min_by(|a, b| a.0.total_cmp(&b.0)).map(|d| d.1)
    }
    /// They got into this car with it. `from`: the car it came out of, which has it no longer.
    pub(crate) fn stow(&mut self, id: Option<String>, from: Option<(u32, String)>) {
        let Some(id) = id.filter(|_| self.car_def.is_some()) else { return };
        if let Some(g) = from.and_then(|(car, _)| self.packed(car)) { g.retain(|g| g.id != id) }
        if let Some(d) = &mut self.car_def { put(&mut d.gear, id) }
    }
    /// What the player had on out of a car stands about now, under this number.
    pub(crate) fn left_out(&mut self, from: Option<(u32, String)>, n: u32) {
        let Some((car, id)) = from else { return };
        if let Some(g) = self.packed(car).and_then(|g| g.iter_mut().find(|g| g.id == id)) { g.lies = Some(n) }
    }
    /// They got on something that stood about: the car it is from, if it is from one.
    pub(crate) fn found(&mut self, n: u32) -> Option<(u32, String)> {
        let cars: Vec<u32> = self.left.iter().filter(|l| matches!(l.what, Empty::Car(_))).map(|l| l.n).collect();
        cars.into_iter().find_map(|car| self.packed(car)?.iter_mut().find(|g| g.lies == Some(n)).map(|g| { g.lies = None; (car, g.id.clone()) }))
    }
    /// out of the car and on, or back into it and on foot; what they have on goes into the car either way
    fn put_on(&mut self, car: u32, id: Option<String>) {
        let Some(to) = id.clone().or_else(|| self.feet()) else { return };
        let was = self.gear();
        if let Err(e) = self.set_mode(&to, None) { self.said.push(e); return }
        let mut lies = None;
        if let Some(g) = self.packed(car) {
            if let Some(w) = was { put(g, w) }
            lies = id.as_ref().and_then(|id| g.iter_mut().find(|g| g.id == *id)).and_then(|g| g.lies.take());
        }
        // (what lies about from the last time is the one that is put on now)
        if let Some(n) = lies { self.unleave(n) }
        self.from_car = id.map(|id| (car, id));
        self.said.push(self.name().to_string())
    }
    fn open_trunk(&mut self, car: u32) {
        let on = self.gear();
        let ids: Vec<String> = self.packed(car).map_or(vec![], |g| g.iter().map(|g| g.id.clone()).collect());
        let rows: Vec<Option<String>> = on.iter().map(|_| None).chain(ids.into_iter().filter(|i| self.may(i)).map(Some)).collect();
        self.trunk = Some(Trunk { car, rows, on, at: 0 });
        self.input.claim(true)
    }
    fn shut_trunk(&mut self) { if self.trunk.take().is_some() { self.input.claim(self.board.menu.is_some()) } }
    /// Once a picture: the button that is held beside the car, and the list, which goes when the player does.
    pub(crate) fn tick_gear(&mut self) {
        let near = self.car_with_gear().filter(|_| self.board.menu.is_none());
        if self.trunk.as_ref().is_some_and(|t| near != Some(t.car)) { self.shut_trunk() }
        if let Some(t) = &mut self.trunk {
            let (n, can) = (t.rows.len(), |t: &Trunk, i: usize| t.rows[i].is_none() || t.rows[i] != t.on);
            for (key, by) in [(0, n - 1), (1, 1)] { if self.input.game[key] { t.at = (1..=n).map(|k| (t.at + by * k) % n).find(|i| can(t, *i)).unwrap_or(t.at) } }
            if self.input.game[4] { let (car, id) = (t.car, t.rows[t.at].clone()); self.shut_trunk(); self.put_on(car, id) }
            else if self.input.game[5] || self.input.tapped("gear") { self.shut_trunk() }
        } else if let Some(car) = near {
            let codes = self.input.of("gear", true);
            self.input.hold_alone("gear", &codes, HOLD);
            if self.input.tapped("gear") { self.open_trunk(car) }
        }
        self.board.packed = near.is_some() && self.trunk.is_none();
        let name = |id: &String| self.library.row(id).map_or(id.clone(), |r| r.name);
        self.board.trunk = self.trunk.as_ref().map(|t| Choices {
            title: "In the car".into(), at: t.at, depth: 0,
            rows: t.rows.iter().map(|r| match r { None => ("On foot".into(), t.on.as_ref().map_or(String::new(), |o| format!("{} in the car", name(o))), true), Some(id) if t.on.as_ref() == Some(id) => (name(id), "on you".into(), false), Some(id) => (name(id), String::new(), true) }).collect(),
        })
    }
}
/// it is in there, and there once
fn put(gear: &mut Vec<Packed>, id: String) { match gear.iter_mut().find(|g| g.id == id) { Some(g) => g.lies = None, None => gear.push(Packed { id, lies: None }) } }
