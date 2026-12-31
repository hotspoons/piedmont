//! How much is drawn, and holding the picture's rate. A level is a set of the tuning panel's own numbers; the governor
//! takes from them, one small step at a time, where it saves most and is seen least, and gives back in the other order
//! as soon as there is room (`game/session/detail.ts`, `governor.ts`). What somebody turned in the panel it leaves alone.
//! Not one number of these makes a target or a buffer of another size: that would be a jolt of its own. How many of the
//! screen's dots are drawn does, so that goes in one step as far as it has to. On a screen with very many of them it goes
//! first, as it saves most there and is seen least; on any other it goes last.
use std::collections::BTreeMap;

pub(crate) const LEVELS: [&str; 4] = ["low", "medium", "high", "ultra"];
/// as everything came
pub(crate) const HIGH: usize = 2;
/// pictures a second that can be held; 0: nothing is taken
pub(crate) const RATES: [u32; 4] = [0, 30, 60, 120];
/// how often the water looks at its banks again: a number of the renderer's and no row of the panel
const EVERY: &str = "water.every";
/// no row of the panel either, but one of the menu
pub(crate) const RESOLUTION: &str = "resolution";

/// `at`: by LEVELS, and the least is as far as the governor goes; `step`: how much it takes at a time; `part`: which of the card's times
/// (`PARTS` of render/src/timer.rs) it is in; `share`: how much of that the way from most to least saves; `seen`: how plainly, against the others; `night`: only then does it cost anything
struct Lever { key: &'static str, word: &'static str, at: [f64; 4], step: f64, part: usize, share: f64, seen: f64, night: bool }
const fn lever(key: &'static str, word: &'static str, at: [f64; 4], step: f64, part: usize, share: f64, seen: f64) -> Lever { Lever { key, word, at, step, part, share, seen, night: false } }
const CLOUDS: usize = 0;
const SCENE: usize = 2;
const WATER: usize = 3;
// The shares are guesses. `what_it_saves` of app/tests/tuning.rs measures them, and has only run on a driver that computes the
// picture, among others at work: there the grass's quality saved 7 to 8 % of the scene, and all else less than the times
// swing by themselves. No card has been asked yet. They only say what goes first; whether it helped is seen by the clock.
const LEVERS: [Lever; 15] = [
    lever("march.steps", "clouds", [28.0, 40.0, 56.0, 80.0], 4.0, CLOUDS, 0.4, 1.0),
    lever("march.toward", "clouds", [3.0, 4.0, 5.0, 6.0], 1.0, CLOUDS, 0.2, 1.0),
    lever("grass.quality", "grass", [0.2, 0.35, 0.5, 0.5], 0.025, SCENE, 0.08, 1.0),
    lever("grass.clumps", "grass", [90.0, 140.0, 190.0, 205.0], 5.0, SCENE, 0.03, 1.0),
    lever("grass.blades", "grass", [20.0, 30.0, 42.0, 44.0], 1.0, SCENE, 0.04, 2.0),
    lever("far.trees", "trees", [20.0, 13.0, 8.0, 5.0], 1.0, SCENE, 0.03, 2.0),
    lever("far.low", "undergrowth and crops", [0.25, 0.5, 1.0, 1.0], 0.05, SCENE, 0.1, 1.5),
    lever("far.props", "roadside objects", [220.0, 320.0, 420.0, 700.0], 10.0, SCENE, 0.04, 1.5),
    lever("far.close", "street detail", [0.6, 0.8, 1.0, 1.0], 0.05, SCENE, 0.03, 1.5),
    Lever { night: true, ..lever("far.lamps", "distant lights", [120.0, 180.0, 235.0, 250.0], 5.0, SCENE, 0.15, 1.5) },
    lever(EVERY, "reflections", [4.0, 2.0, 1.0, 1.0], 1.0, WATER, 0.2, 0.3),
    lever("water.fine", "ripples", [15.0, 25.0, 40.0, 40.0], 1.0, WATER, 0.1, 0.5),
    lever("water.taps", "reflections", [3.0, 4.0, 5.0, 5.0], 1.0, WATER, 0.1, 1.0),
    lever("water.steps", "reflections", [12.0, 18.0, 24.0, 24.0], 1.0, WATER, 0.2, 1.5),
    lever("water.mirror", "reflections", [1.0, 2.0, 2.0, 2.0], 1.0, WATER, 0.0, 9.0),
];
/// each that is a row of the panel: its name, and what it is on `high` and on `low`; for whoever measures what they save
pub fn levers() -> Vec<(&'static str, f64, f64)> { LEVERS.iter().filter(|l| l.key != EVERY).map(|l| (l.key, l.at[HIGH], l.at[0])).collect() }
impl Lever {
    fn steps(&self, level: usize) -> u32 { if self.share > 0.0 { ((self.at[level] - self.at[0]).abs() / self.step).round() as u32 } else { 0 } }
    fn less(&self, level: usize, n: u32) -> f64 { let (a, b) = (self.at[level], self.at[0]); a + (b - a).signum() * (self.step * f64::from(n)).min((b - a).abs()) }
}

/// how many of the screen's dots are drawn each way
const FINE: [f64; 6] = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5];
/// what stands for it in `taken`, after all levers
const DOTS: usize = LEVERS.len();
/// rows of dots that are left when it goes first, and when nothing else is left to be taken
const PLENTY: f64 = 1080.0;
const ENOUGH: f64 = 720.0;
/// ms of the card's that are there however few dots are drawn, about
const ANYWAY: f64 = 3.0;
/// the last of FINE that leaves so many rows
fn down_to(rows: u32, least: f64) -> usize { FINE.iter().rposition(|f| f64::from(rows) * f >= least).unwrap_or(0) }

/// what a picture took, ms: from the last one to this, and on the card, by its parts; `traced`: rays draw it, and none of this does
#[derive(Clone, Copy, Debug, Default)]
pub struct Took { pub every: f64, pub card: Option<[f32; 5]>, pub night: bool, pub traced: bool, /** rows of dots on the screen */ pub rows: u32 }

/// pictures that are looked at together
const SOME: usize = 45;
/// a quarter over is a screen's turn missed, more often than not
const LATE: f64 = 1.25;
/// how much of its time the card may need before something is taken, and until something is given back
const FULL: f64 = 0.9;
const ROOM: f64 = 0.75;
/// s it has to be late before something is taken; s there has to be room before something is given back, at first and at most
const HURRY: f64 = 1.2;
const WAIT: f64 = 4.0;
const WAITS: f64 = 240.0;
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum How { #[default] Fine, Taking, Spent, /** the card has time left: something else is slow */ Elsewhere, Rays }
#[derive(Default)]
pub(crate) struct Governor {
    every: Vec<f64>, card: Vec<[f32; 5]>,
    /// which levers gave a step, in that order
    taken: Vec<usize>,
    late: f64, steady: f64, wait: f64,
    /// s since something was given back that has not proved itself
    trial: Option<f64>,
    how: How, now: f64, busy: Option<f64>,
    /// how long a picture took before anything was taken, for a card that does not tell; and nothing helped then
    before: f64, helpless: bool,
    rows: u32,
}
fn mid(v: &mut [f64]) -> f64 { v.sort_by(f64::total_cmp); v[v.len() / 2] }
impl Governor {
    pub fn reset(&mut self) { *self = Governor::default() }
    /// one picture more
    pub fn tick(&mut self, t: Took, level: usize, rate: u32, free: &dyn Fn(&str) -> bool) {
        if rate == 0 { if !self.taken.is_empty() || self.now > 0.0 { self.reset() } return }
        if t.traced { self.reset(); self.how = How::Rays; return }
        // (what helped a small window says nothing of a large one)
        if self.rows != t.rows { self.reset(); self.rows = t.rows }
        // (a map that opens, a window that was away: that is no picture that took long)
        if !(0.0..250.0).contains(&t.every) { self.every.clear(); self.card.clear(); return }
        self.every.push(t.every);
        self.card.extend(t.card);
        if self.every.len() < SOME { return }
        let (all, budget) = (self.every.iter().sum::<f64>() / 1000.0, 1000.0 / f64::from(rate));
        let parts: Option<[f64; 5]> = (!self.card.is_empty()).then(|| std::array::from_fn(|i| mid(&mut self.card.iter().map(|c| f64::from(c[i])).collect::<Vec<_>>())));
        self.now = mid(&mut self.every);
        self.busy = (!self.card.is_empty()).then(|| mid(&mut self.card.iter().map(|c| c.iter().map(|v| f64::from(*v)).sum()).collect::<Vec<_>>()));
        self.every.clear();
        self.card.clear();
        if self.wait == 0.0 { self.wait = WAIT }
        // (a slow card gets no faster by a clock of its own: what it does while it waits is not known)
        if self.now > budget * LATE { self.slow(all, budget, parts, level, t.night, free) } else { self.quick(all, budget) }
    }
    fn slow(&mut self, all: f64, budget: f64, parts: Option<[f64; 5]>, level: usize, night: bool, free: &dyn Fn(&str) -> bool) {
        self.steady = 0.0;
        if self.busy.is_some_and(|b| b < budget * FULL) { (self.how, self.late, self.trial) = (How::Elsewhere, 0.0, None); return }
        if self.helpless && parts.is_none() { if self.now < self.before * 1.3 { self.taken.pop(); self.how = How::Elsewhere; return } self.helpless = false }
        if self.trial.take().is_some() { self.wait = (self.wait * 2.0).min(WAITS); self.late = HURRY }
        self.late += all;
        if self.late < HURRY { return }
        self.late = 0.0;
        if self.taken.is_empty() { self.before = self.now }
        // (far over it, a little from two; a screen that waits for its turn makes twice as long of any lateness, so the card is asked)
        let far = self.busy.map_or(self.now > budget * 2.5, |b| b > budget * 1.8);
        let (given, most) = (self.gave(DOTS), down_to(if free(RESOLUTION) { self.rows } else { 0 }, PLENTY));
        if (given as usize) < most {
            let given = given as usize;
            let fits = |i: &usize| self.busy.is_some_and(|b| ANYWAY + (b - ANYWAY).max(0.0) * (FINE[*i] / FINE[given]).powi(2) < budget * 0.85);
            let to = if self.busy.is_none() { given + 1 } else { (given + 1..=most).find(fits).unwrap_or(most) };
            self.taken.extend((given..to).map(|_| DOTS));
            self.how = How::Taking;
            return
        }
        for _ in 0..if far { 2 } else { 1 } {
            let worth = |(i, l): (usize, &Lever)| {
                let left = l.steps(level).saturating_sub(self.gave(i));
                if left == 0 || l.night && !night || !free(l.key) { return None }
                let of = parts.map_or(1.0, |p| p[l.part]);
                // (what has given already is seen sooner)
                let gone = f64::from(self.gave(i)) / f64::from(l.steps(level));
                Some((i, of * l.share / f64::from(l.steps(level)) / (l.seen * (1.0 + 2.0 * gone)))).filter(|w| w.1 > 1e-4)
            };
            match LEVERS.iter().enumerate().filter_map(worth).max_by(|a, b| a.1.total_cmp(&b.1)) {
                Some((i, _)) => { self.taken.push(i); self.how = How::Taking }
                None if free(RESOLUTION) && (self.gave(DOTS) as usize) < down_to(self.rows, ENOUGH) => { self.taken.push(DOTS); self.how = How::Taking; return }
                None => {
                    self.how = How::Spent;
                    // a card that does not tell, and no picture was the shorter for it: that is not what it waits for
                    if self.busy.is_none() && self.now > self.before * 0.9 && !self.taken.is_empty() { self.helpless = true }
                    return
                }
            }
        }
    }
    fn quick(&mut self, all: f64, budget: f64) {
        (self.late, self.helpless) = (0.0, false);
        self.how = if self.taken.is_empty() { How::Fine } else { How::Taking };
        if let Some(t) = &mut self.trial { *t += all; if *t > 4.0 { self.trial = None; self.wait = WAIT } else { return } }
        if self.busy.is_some_and(|b| b > budget * ROOM) { self.steady = 0.0; return }
        self.steady += all;
        if self.steady > self.wait && self.taken.pop().is_some() { (self.steady, self.trial) = (0.0, Some(0.0)) }
    }
    fn gave(&self, i: usize) -> u32 { self.taken.iter().filter(|t| **t == i).count() as u32 }
    /// what the panel's numbers are by the level, less what was taken
    pub fn numbers(&self, level: usize) -> BTreeMap<String, f64> {
        LEVERS.iter().enumerate().filter(|(_, l)| l.key != EVERY).map(|(i, l)| (l, l.less(level, self.gave(i)))).filter(|(l, v)| (v - l.at[HIGH]).abs() > 1e-9).map(|(l, v)| (l.key.into(), v)).collect()
    }
    /// how many of the screen's dots are drawn each way, 1: all
    pub fn fine(&self) -> f64 { FINE[(self.gave(DOTS) as usize).min(FINE.len() - 1)] }
    /// in one of how many pictures the water looks at its banks again
    pub fn every(&self, level: usize) -> u32 { LEVERS.iter().position(|l| l.key == EVERY).map_or(1, |i| LEVERS[i].less(level, self.gave(i)) as u32) }
    /// what the menu says of it
    pub fn says(&self, rate: u32) -> String {
        if rate == 0 { return "Detail is never lowered".into() }
        let took = match self.busy { Some(b) => format!("{:.1} ms per frame, GPU {b:.1} ms", self.now), None => format!("{:.1} ms per frame", self.now) };
        let mut words: Vec<&str> = vec![];
        for i in &self.taken { let w = LEVERS.get(*i).map_or(RESOLUTION, |l| l.word); if !words.contains(&w) { words.push(w) } }
        let less = if words.is_empty() { String::new() } else { format!(". Reduced right now: {}", words.join(", ")) };
        match self.how {
            How::Rays => "Has no effect with ray tracing: choose a lower ray tracing quality instead".into(),
            _ if self.now == 0.0 => "Measuring frame time".into(),
            How::Fine | How::Taking => took + &less,
            How::Spent => format!("{took}{less}. Nothing left to lower: choose a lower detail or a smaller window"),
            How::Elsewhere => format!("{took}{less}. Graphics are not the slow part, so detail stays"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// A card that takes `base` ms and less for each step that was given, and a screen that shows a picture every 60th of a second or the one after
    fn run(g: &mut Governor, s: f64, level: usize, tells: bool, base: [f32; 5], free: &dyn Fn(&str) -> bool) -> usize {
        let (mut t, mut most) = (0.0, 0);
        while t < s {
            let mut c = base;
            for (i, l) in LEVERS.iter().enumerate() { if l.steps(level) > 0 { c[l.part] -= base[l.part] * (l.share * f64::from(g.gave(i)) / f64::from(l.steps(level))) as f32 } }
            let card = f64::from(c.iter().sum::<f32>());
            let every = (card / 16.667).ceil().max(1.0) * 16.667;
            let had = g.taken.len();
            g.tick(Took { every, card: tells.then_some(c), ..Took::default() }, level, 60, free);
            most = most.max(g.taken.len().abs_diff(had));
            t += every / 1000.0
        }
        most
    }
    const ALL: &dyn Fn(&str) -> bool = &|_| true;
    #[test]
    fn it_takes_where_it_costs_slowly_and_gives_it_back() {
        let mut g = Governor::default();
        assert_eq!(run(&mut g, 20.0, HIGH, true, [2.0, 2.0, 7.0, 0.0, 1.0], ALL), 0);
        assert!(g.taken.is_empty() && g.numbers(HIGH).is_empty() && g.every(HIGH) == 1);
        // too much sky: only the clouds give, one step at a time, and then it is in time
        assert_eq!(run(&mut g, 40.0, HIGH, true, [9.0, 2.0, 5.0, 0.0, 2.0], ALL), 1);
        assert!(g.numbers(HIGH).keys().all(|k| k.starts_with("march")) && !g.taken.is_empty() && g.now < 17.0, "{:?} {}", g.numbers(HIGH), g.now);
        assert!(g.says(60).ends_with("Reduced right now: clouds"), "{}", g.says(60));
        // and it does not go to and fro
        let n = g.taken.len();
        run(&mut g, 60.0, HIGH, true, [9.0, 2.0, 5.0, 0.0, 2.0], ALL);
        assert_eq!(g.taken.len(), n);
        // the sky is clear again
        run(&mut g, 120.0, HIGH, true, [1.0, 2.0, 5.0, 0.0, 2.0], ALL);
        assert!(g.taken.is_empty());
    }
    #[test]
    fn water_gives_what_is_hardly_seen_first() {
        let mut g = Governor::default();
        run(&mut g, 4.0, HIGH, true, [0.0, 2.0, 5.0, 14.0, 1.0], ALL);
        assert!(g.every(HIGH) > 1 && !g.numbers(HIGH).contains_key("water.steps"), "{:?}", g.numbers(HIGH));
        // never what only the menu may take, nor past the lowest level
        run(&mut g, 400.0, HIGH, true, [20.0, 20.0, 40.0, 40.0, 1.0], ALL);
        let n = g.numbers(HIGH);
        assert!(g.how == How::Spent && !n.contains_key("water.mirror") && !n.contains_key("far.lamps"));
        for l in LEVERS.iter().filter(|l| l.share > 0.0 && !l.night && l.key != EVERY) { assert_eq!(n[l.key], l.at[0], "{}", l.key) }
        assert_eq!((g.every(HIGH), g.every(0), g.numbers(0)["water.mirror"]), (4, 4, 1.0));
    }
    #[test]
    fn what_is_not_the_cards_doing() {
        // the card has time left, and pictures are late
        let mut g = Governor::default();
        for _ in 0..600 { g.tick(Took { every: 33.0, card: Some([1.0, 1.0, 4.0, 0.0, 1.0]), ..Took::default() }, HIGH, 60, ALL) }
        assert!(g.taken.is_empty() && g.how == How::Elsewhere);
        // a card that does not tell, and a screen that shows thirty a second whatever is drawn: all of it is given back
        let mut most = 0;
        for _ in 0..20_000 { g.tick(Took { every: 33.3, ..Took::default() }, HIGH, 60, ALL); most = most.max(g.taken.len()) }
        assert!(most > 20 && g.taken.is_empty(), "{most} {}", g.taken.len());
        // somebody has the clouds' numbers for themselves; and switched off, nothing is taken
        run(&mut g, 60.0, HIGH, true, [20.0, 2.0, 5.0, 0.0, 1.0], &|k| !k.starts_with("march"));
        assert!(!g.taken.is_empty() && g.numbers(HIGH).keys().all(|k| !k.starts_with("march")));
        g.tick(Took { every: 33.0, ..Took::default() }, HIGH, 0, ALL);
        assert!(g.taken.is_empty());
    }
    /// a card whose work goes by the dots, but for a part of it
    fn dots(g: &mut Governor, s: f64, rows: u32, ms: f64, free: &dyn Fn(&str) -> bool) -> f64 {
        let mut t = 0.0;
        let mut every = 0.0;
        while t < s {
            let card = 2.0 + ms * g.fine().powi(2);
            every = card.max(16.667);
            g.tick(Took { every, card: Some([0.5, 1.0, card as f32 - 2.0, 0.0, 0.5]), rows, ..Took::default() }, HIGH, 60, free);
            t += every / 1000.0
        }
        every
    }
    #[test]
    fn a_screen_with_very_many_dots_gives_those_first() {
        let mut g = Governor::default();
        assert!(dots(&mut g, 10.0, 2000, 23.0, ALL) < 17.0, "{}", g.now);
        assert!((0.6..1.0).contains(&g.fine()) && g.numbers(HIGH).is_empty(), "{} {:?}", g.fine(), g.numbers(HIGH));
        assert!(g.says(60).ends_with("Reduced right now: resolution"), "{}", g.says(60));
        // and it stays so
        let n = g.taken.len();
        dots(&mut g, 60.0, 2000, 23.0, ALL);
        assert_eq!(g.taken.len(), n);
        // it comes back when there is room
        dots(&mut g, 60.0, 2000, 7.0, ALL);
        assert_eq!(g.fine(), 1.0);
        // who chose it keeps it, and another window begins anew
        dots(&mut g, 20.0, 2000, 23.0, &|k| k != RESOLUTION);
        assert!(g.fine() == 1.0 && !g.taken.is_empty());
        dots(&mut g, 1.0, 1080, 23.0, ALL);
        assert!(g.taken.is_empty());
        // a screen with no more than enough gives them last
        dots(&mut g, 6.0, 1080, 23.0, ALL);
        assert!(g.fine() == 1.0 && !g.taken.is_empty());
        dots(&mut g, 900.0, 1080, 60.0, ALL);
        assert_eq!((g.fine(), g.how), (0.7, How::Spent));
    }
    #[test]
    fn levels_are_numbers_that_can_be() {
        let mut rows: Vec<(String, piedmont_tune::Row)> = vec![];
        piedmont_render::Scene::tuned_ones(&mut |o| rows.extend(o.rows().iter().map(|r| (format!("{}.{}", o.id(), r.key), *r))));
        for l in LEVERS.iter().filter(|l| l.key != EVERY) {
            let r = rows.iter().find(|r| r.0 == l.key).unwrap_or_else(|| panic!("nobody has {}", l.key)).1;
            assert_eq!(l.at[HIGH], r.base, "{}: high is as it came", l.key);
            for v in l.at { assert_eq!(r.fit(v), Some(v), "{}", l.key) }
        }
    }
}
