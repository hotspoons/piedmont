//! The player's own fists among passers-by: `game/npc/hands.ts` and the blows of `fight.ts` in the web game. A TypeScript game
//! that brings its own people has its own fists as well (`script/native.ts`), and says so in `Input::told`; then these rest.
//! They are what a figure comes with, no more: its file has others or none (`Row::fists`), and a game takes them away
//! (`api.fight.allow(false)`, or `fists.on` at 0) or turns their numbers (`World::set_setting`).
use crate::{armout::Held, car::V, fight::{Pose, GIRTH}, modes::{wrap, Blow}, World};

/// `RULES` in fight.ts times what the player is good for (`ME` in crowd.ts). s to the blow and s after it; what it takes of somebody's
/// health and balance; m it reaches, rad to a side; m/s it pushes with, and m/s the player goes forward with it
struct Move { wind: f64, rest: f64, harm: f64, topple: f64, reach: f64, arc: f64, push: f64, lunge: f64 }
const LIGHT: Move = Move { wind: 0.13, rest: 0.2, harm: 16.0, topple: 16.0, reach: 1.15, arc: 0.95, push: 1.6, lunge: 2.6 };
const HEAVY: Move = Move { wind: 0.4, rest: 0.42, harm: 36.8, topple: 62.0, reach: 1.5, arc: 1.25, push: 5.2, lunge: 3.4 };
/// light blows one after another; the last of them topples like a heavy one
const CHAIN: u32 = 3;
/// m: with somebody as near as this the buttons are for blows, and a blow looks for somebody within `AIM`, `WIDE` rad to a side
const NEAR: f64 = 6.0;
const AIM: f64 = 3.4;
const WIDE: f64 = 1.9;
/// rad/s the player turns to whom they hit
const TURN: f64 = 16.0;
/// m up or down to somebody
const TALL: f64 = 1.5;

piedmont_tune::knobs! {
    /// the player's fists, against what the figure has of its own
    pub struct Rules "fists", "Fists" in "fists" {
        on: "On foot one can hit", "", [0.0, 1.0, 1.0], 1.0, "The hit buttons do something near people.";
        harm: "Harm", "x", [0.0, 4.0, 0.1], 1.0, "What a hit takes of somebody's health.";
        topple: "Off balance", "x", [0.0, 4.0, 0.1], 1.0, "How easily a hit makes somebody stagger or fall.";
        push: "Push", "x", [0.0, 6.0, 0.1], 1.0, "How far a hit throws somebody.";
        reach: "Reach", "x", [0.5, 3.0, 0.1], 1.0, "How far off somebody can be hit.";
        pace: "Pace", "x", [0.4, 3.0, 0.1], 1.0, "How fast one hit follows another.";
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind { Light, Heavy }
impl Kind { fn of(self) -> &'static Move { match self { Kind::Light => &LIGHT, Kind::Heavy => &HEAVY } } }
/// what is to be heard: an arm through the air, and one that met somebody; true: a heavy one
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Heard { Swing(bool), Hit(bool) }
#[derive(Default)]
pub struct Fists { pub rules: Rules, /** a game says that nobody is hit here */ pub barred: bool, act: Option<Kind>, t: f64, chain: u32, thrown: bool, next: Option<Kind>, /** `Person::who` */ at: Option<u32>, /** whoever makes it heard empties it */ pub unheard: Vec<(Heard, V)> }
impl Fists {
    /// A press. One that comes during a blow is the next.
    fn press(&mut self, k: Kind) -> bool {
        match self.act { None => { self.begin(k, 0); true } Some(Kind::Heavy) if !self.thrown => false, Some(_) => { self.next = Some(k); false } }
    }
    fn begin(&mut self, k: Kind, chain: u32) { (self.act, self.t, self.chain, self.thrown, self.next) = (Some(k), 0.0, chain, false, None) }
    /// Time passes: is this the moment it lands, and has another begun?
    fn step(&mut self, dt: f64) -> (bool, bool) {
        let Some(k) = self.act else { return (false, false) };
        let m = k.of();
        self.t += dt;
        let lands = !self.thrown && self.t >= m.wind;
        self.thrown |= lands;
        if self.t < m.wind + m.rest { return (lands, false) }
        let Some(n) = self.next else { self.act = None; return (lands, false) };
        self.begin(n, if (k, n) == (Kind::Light, Kind::Light) { (self.chain + 1) % CHAIN } else { 0 });
        (lands, true)
    }
    fn heavy(&self) -> bool { self.act == Some(Kind::Heavy) }
    /// back, through fast, and home again slowly: `fightPose` in poses.ts
    fn pose(&self) -> Option<Blow> {
        let k = self.act?;
        let m = k.of();
        let (back, out) = match (k, self.chain) { (Kind::Heavy, _) => (Pose::SmashBack, Pose::Smash), (_, 0) => (Pose::JabBack, Pose::Jab), (_, 1) => (Pose::CrossBack, Pose::Cross), _ => (Pose::KickBack, Pose::Kick) };
        let smooth = |t: f64| { let k = t.clamp(0.0, 1.0); k * k * (3.0 - 2.0 * k) };
        let (w, h) = (self.t / m.wind, (self.t - m.wind) / m.rest);
        let (a, b, k) = if w < 0.62 { (Pose::Stance, back, smooth(w / 0.62)) } else if w < 1.0 { (back, out, smooth((w - 0.62) / 0.38)) } else { (out, Pose::Stance, smooth((h - 0.3) / 0.7)) };
        // (out of the stride and into it again)
        Some(Blow { a, b, k, on: if self.chain == 0 { smooth(self.t / 0.06) } else { 1.0 } * if self.next.is_some() { 1.0 } else { 1.0 - smooth((h - 0.6) / 0.4) } })
    }
}

impl World {
    /// Where the player stands and which way they face, if their hands are free: on their own feet, on dry land, no gun out.
    fn free_hands(&self) -> Option<(V, f64)> {
        if self.fists.barred || self.fists.rules.on < 0.5 { return None }
        let r = self.rider.as_ref().filter(|r| r.row.fists.is_some() && r.row.on_foot() && !r.state.wet && self.fly.is_none())?;
        let gun = self.grip().what.is_some_and(|h| h != Held::Club);
        (!gun && !self.input.beast).then_some((r.state.at, r.state.yaw))
    }
    /// Those within `far` who stand: who of `People::all`, how far off, and rad from the way `yaw`.
    fn about(&self, at: V, yaw: f64, far: f64) -> Vec<(usize, f64, f64)> {
        self.people.all.iter().enumerate().filter_map(|(i, p)| {
            let (dx, dz) = (p.at[0] - at[0], p.at[1] - at[2]);
            let d = dx.hypot(dz);
            if d > far || p.body.floored() { return None }
            let y = self.footing(p.at).or(self.site.is_none().then_some(at[1]))? + p.body.up;
            ((y - at[1]).abs() <= TALL).then(|| (i, d, wrap(dx.atan2(-dz) - yaw)))
        }).collect()
    }
    /// Once a picture, before the feet.
    pub(crate) fn fists(&mut self, dt: f64) {
        let free = if self.input.told { None } else { self.free_hands() };
        let Some((at, yaw)) = free else { (self.fists.act, self.fists.next, self.input.hands) = (None, None, self.input.told); if let Some(r) = &mut self.rider { r.state.blow = None } return };
        // (somebody who lies there counts too, or the button would be another thing as they fall)
        self.input.hands = self.fists.act.is_some() || self.people.all.iter().any(|p| (p.at[0] - at[0]).hypot(p.at[1] - at[2]) < NEAR);
        let Some((want, look)) = self.rider.as_ref().map(|r| (r.want, r.state.look[0])) else { return };
        let way = if want.fwd.hypot(want.side) > 0.2 { look + want.side.atan2(want.fwd) } else { look };
        let aimed = |w: &World| w.about(at, way, AIM).into_iter().filter(|(_, d, off)| off.abs() <= WIDE || *d <= 1.2).min_by(|a, b| (a.1 + a.2.abs() * 1.1).total_cmp(&(b.1 + b.2.abs() * 1.1))).map(|(i, ..)| w.people.all[i].who);
        let asked = if self.input.tapped("heavy") { Some(Kind::Heavy) } else if self.input.tapped("strike") { Some(Kind::Light) } else { None };
        let mut begun = asked.is_some_and(|k| self.fists.press(k));
        let pace = self.fists.rules.pace * self.own_fists().pace;
        let (lands, again) = if begun { (false, false) } else { self.fists.step(dt * pace) };
        begun |= again;
        let chest = [at[0], at[1] + 1.2, at[2]];
        if begun { self.fists.at = aimed(self); let h = self.fists.heavy(); self.fists.unheard.push((Heard::Swing(h), chest)) }
        let Some(kind) = self.fists.act.or(lands.then_some(Kind::Light)) else { if let Some(r) = &mut self.rider { r.state.blow = None } return };
        let m = kind.of();
        let to = self.people.all.iter().find(|p| Some(p.who) == self.fists.at && !p.body.floored()).map(|p| [p.at[0] - at[0], p.at[1] - at[2]]).filter(|d| d[0].hypot(d[1]) < AIM + 1.0);
        let (thrown, pose) = (self.fists.thrown, self.fists.pose());
        let first = self.first();
        let Some(r) = &mut self.rider else { return };
        if let (Some(d), false) = (to, first) { r.state.yaw = wrap(yaw + wrap(d[0].atan2(-d[1]) - yaw).clamp(-TURN * dt, TURN * dt)) }
        let slow = if thrown { 0.35 } else { 0.0 };
        (r.want.fwd, r.want.side, r.want.boost, r.want.jump) = (want.fwd * slow, want.side * slow, false, false);
        if !thrown && r.state.grounded {
            // up to whoever it is for, and not through them
            let gap = to.map_or(1.0, |d| d[0].hypot(d[1]) - 2.0 * GIRTH);
            let v = if gap < 0.35 { 0.0 } else { m.lunge * (gap / 0.9).clamp(0.6, 1.6) };
            (r.state.vel[0], r.state.vel[2]) = (r.state.yaw.sin() * v, -r.state.yaw.cos() * v)
        }
        r.state.blow = pose;
        let face = r.state.yaw;
        if lands { self.meets(kind, at, face) }
    }
    /// what the figure's own file says of its fists
    fn own_fists(&self) -> Rules { self.rider.as_ref().and_then(|r| r.row.fists).unwrap_or_default() }
    fn meets(&mut self, kind: Kind, at: V, yaw: f64) {
        let (m, a, b) = (kind.of(), self.fists.rules, self.own_fists());
        let (reach, push, harm) = (m.reach * a.reach * b.reach, m.push * a.push * b.push, m.harm * a.harm * b.harm);
        let mut met = self.about(at, yaw, reach + GIRTH);
        met.retain(|(_, d, off)| off.abs() <= m.arc || *d < 0.5);
        met.sort_by(|a, b| a.1.total_cmp(&b.1));
        // (a heavy one sweeps)
        if kind == Kind::Light { met.truncate(1) }
        let topple = if kind == Kind::Light && self.fists.chain + 1 == CHAIN { HEAVY.topple } else { m.topple } * a.topple * b.topple;
        for (i, d, off) in met {
            let a = yaw + off;
            let spot = [at[0] + a.sin() * (d - GIRTH).max(0.1), at[1] + 1.35, at[2] - a.cos() * (d - GIRTH).max(0.1)];
            self.people.punched(i, [a.sin() * push, -a.cos() * push], harm, topple, spot);
            self.fists.unheard.push((Heard::Hit(kind == Kind::Heavy), spot))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const F: f64 = 1.0 / 60.0;
    #[test]
    fn a_press_is_one_blow_and_one_in_time_is_the_next_of_three() {
        let mut f = Fists::default();
        assert!(f.press(Kind::Light));
        assert_eq!((0..60).filter(|_| f.step(F).0).count(), 1);
        assert!(f.act.is_none() && f.pose().is_none());
        let mut chain = vec![];
        for _ in 0..120 { if f.act.is_none() || f.thrown { f.press(Kind::Light); } if f.step(F).0 { chain.push(f.chain) } }
        assert!(chain.starts_with(&[0, 1, 2, 0]), "{chain:?}");
        // a heavy one is not called back, and what is pressed while it winds up is lost
        let mut f = Fists::default();
        assert!(f.press(Kind::Heavy) && !f.press(Kind::Light) && f.next.is_none());
    }
}
