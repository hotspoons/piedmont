//! Whether this card can bear rays, before they draw and while they do. Every choice of them, and every step up, is a trial:
//! some small pictures say what a whole one would take, and past that each picture is watched. No clock and no card is asked
//! here: what is handed in is ms, so that a slow card can be pretended.
use crate::{Knobs, PRESETS};
use std::path::PathBuf;

piedmont_tune::knobs! {
    /// how long the game puts up with rays
    pub struct Guard "raysafe", "Ray tracing: safety limits" in "rays" {
        least: "Turn off below", "frames per second", [0.0, 30.0, 0.5], 5.0, "Ray tracing that runs slower than this is turned off. It is not turned on at all if small test frames show it would be that slow. 0: never.";
        bears: "Slower for", "s", [0.25, 10.0, 0.25], 1.0, "How long it may run that slowly before it is turned off.";
        longest: "Longest frame", "s", [0.25, 10.0, 0.25], 2.0, "A single frame that takes longer than this turns ray tracing off at once, and is stopped halfway.";
        first: "Longest start", "s", [1.0, 300.0, 1.0], 20.0, "Some graphics drivers finish preparing ray tracing only when the first frame is drawn. The game stands still and waits this long for that first frame, then turns ray tracing off.";
    }
}
/// ms a picture may take, by the rate alone
impl Guard { fn most(&self) -> f64 { if self.least > 0.0 { 1000.0 / self.least } else { f64::INFINITY } } }

/// how wide the small pictures are, how many of each, and how many go before them that nobody counts
const WIDE: [u32; 2] = [160, 320];
/// and the very first, for drivers that make a program only when it is first used: next to nothing to draw, and whatever it takes is no speed
pub const TINY: u32 = 16;
const TIMES: u32 = 3;
const FIRST: u32 = 2;
/// ms after which it is measured although something is still being built
const WAITS: f64 = 5000.0;
/// ms of pictures after which a level is taken to work
const WORKS: f64 = 10_000.0;

/// what the paths of a picture so large come to, by this: dots, times the ways light goes from each
pub fn work(k: &Knobs, size: [u32; 2]) -> f64 {
    let [w, h] = size.map(f64::from);
    w * h * f64::from(k.get("scale")).powi(2) * f64::from(k.get("rays")) * f64::from(1.0 + k.get("bounces"))
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum State { #[default] Off, /** the tiny one: is it at the card? */ First(bool), /** small pictures: how many there were, and the quickest of each width */ Small { n: u32, waited: f64, best: [f64; 2] }, /** ms it has drawn */ Whole(f64), Works }
#[derive(Clone, Debug, PartialEq)]
pub enum Verdict { /** the small pictures were quick enough */ Draw, /** the trial is passed */ Works, /** whole ones would be too slow: not to be begun */ No(String), /** too slow: off now */ Off(String) }
/// The one that watches. `begin` when rays are ready, or are to do more; `saw` for each picture they gave.
#[derive(Clone, Debug, Default)]
pub struct Safe { pub guard: Guard, state: State, /** ms in a row, and pictures, that were too slow */ slow: (f64, u32), /** what comes with any picture, ms, and what so much work adds to it */ knows: Option<[f64; 2]>, /** ms since the map was another, while it is still being built */ fresh: Option<f64> }
impl Safe {
    /// `PIEDMONT_RAYS_LIMITS=<least>,<bears>,<longest>[,<first>]`: other limits than those, for a run that nobody plays
    pub fn new() -> Safe {
        let mut s = Safe::default();
        if let Some(v) = std::env::var("PIEDMONT_RAYS_LIMITS").ok().and_then(|v| v.split(',').map(|n| n.parse().ok()).collect::<Option<Vec<f64>>>()) { if let [least, bears, longest, ref first @ ..] = v[..] { s.guard = Guard { least, bears, longest, first: first.first().copied().unwrap_or(s.guard.first) } } }
        s
    }
    pub fn begin(&mut self) { (self.state, self.slow, self.knows, self.fresh) = (State::First(false), (0.0, 0), None, None) }
    /// is the tiny picture still to come or on its way? Nothing else is drawn until it is there
    pub fn first(&self) -> bool { matches!(self.state, State::First(_)) }
    /// true once: it is to be handed in now
    pub fn sends(&mut self) -> bool { let now = self.state == State::First(false); if now { self.state = State::First(true) } now }
    /// `ms`: how long the tiny one has been on its way. Says so if that is too long
    pub fn late(&mut self, ms: f64, k: &Knobs, size: [u32; 2]) -> Option<Verdict> { if self.first() && ms > self.guard.first * 1000.0 { self.over(true, format!("the first test frame was not finished after {}", said(ms)), k, size) } else { None } }
    pub fn end(&mut self) { (self.state, self.slow, self.fresh) = (State::Off, (0.0, 0), None) }
    /// it goes on with a level that had passed
    pub fn back(&mut self) { self.end(); self.state = State::Works }
    /// another map: until it is built nothing is said of how slow it goes
    pub fn fresh(&mut self) { self.fresh = Some(0.0); self.slow = (0.0, 0) }
    /// how wide the picture that is to be measured is; none: they are whole
    pub fn small(&self) -> Option<u32> { match self.state { State::First(_) => Some(TINY), State::Small { n, .. } => Some(WIDE[usize::from(n >= FIRST + TIMES)]), _ => None } }
    pub fn passed(&self) -> bool { self.state == State::Works }
    /// ms after which one picture is too long: five times as many while another map is being built
    pub fn longest(&self) -> f64 { if self.first() { return self.guard.first * 1000.0 } self.guard.longest * if self.fresh.is_some() { 5000.0 } else { 1000.0 } }
    /// is there anything to be watched?
    pub fn on(&self) -> bool { self.state != State::Off }
    /// A picture took `ms` from its beginning until the card had done it. `built`: nothing is on its way that belongs to it; `size`: of the whole picture
    pub fn saw(&mut self, ms: f64, built: bool, k: &Knobs, size: [u32; 2]) -> Option<Verdict> {
        let longest = self.longest();
        match self.state {
            State::Off => None,
            State::First(_) => { let v = self.late(ms, k, size); if v.is_none() { self.state = State::Small { n: 0, waited: 0.0, best: [f64::INFINITY; 2] } } v }
            State::Small { n, waited, mut best } => {
                // (what is built for the first ones is no part of what one takes)
                if ms > longest * if !built || n < FIRST { 5.0 } else { 1.0 } { return self.over(true, format!("even a small test frame took {}", said(ms)), k, size) }
                if !built && waited < WAITS { self.state = State::Small { n: 0, waited: waited + ms, best }; return None }
                let i = usize::from(n >= FIRST + TIMES);
                // (the quickest: what else the card or the machine had to do is not the rays')
                if n >= FIRST { best[i] = best[i].min(ms) }
                self.state = State::Small { n: n + 1, waited, best };
                if n + 1 < FIRST + 2 * TIMES { return None }
                let of = WIDE.map(|w| work(k, [w, w * size[1] / size[0].max(1)]) / f64::from(k.get("scale")).powi(2));
                let each = ((best[1] - best[0]) / (of[1] - of[0]).max(1.0)).max(0.0);
                self.knows = Some([(best[0] - each * of[0]).max(0.0), each]);
                let all = self.guess(k, size);
                if all > self.guard.most() || all > longest { return self.over(true, format!("a frame would take about {}, estimated from small test frames", said(all)), k, size) }
                self.state = State::Whole(0.0);
                Some(Verdict::Draw)
            }
            State::Whole(_) | State::Works => {
                if ms > longest { return self.over(false, format!("one frame took {}", said(ms)), k, size) }
                if let Some(t) = self.fresh { self.fresh = (!built && t < 2.0 * WAITS).then_some(t + ms); return None }
                self.slow = if ms > self.guard.most() { (self.slow.0 + ms, self.slow.1 + 1) } else { (0.0, 0) };
                // (one that hitched is no rate: the next one says)
                if self.slow.1 > 1 && self.slow.0 >= self.guard.bears * 1000.0 {
                    let each = self.slow.0 / f64::from(self.slow.1);
                    return self.over(false, format!("frames took {}, for {:.1} s", said(each), self.slow.0 / 1000.0), k, size);
                }
                let State::Whole(t) = &mut self.state else { return None };
                *t += ms;
                if *t < WORKS { return None }
                self.state = State::Works;
                Some(Verdict::Works)
            }
        }
    }
    /// A picture could not be drawn at all: what there is to say of it
    pub fn gone(&mut self, why: String, k: &Knobs, size: [u32; 2]) -> String { match self.over(self.small().is_some(), why, k, size) { Some(Verdict::No(s) | Verdict::Off(s)) => s, _ => String::new() } }
    /// ms a picture of these settings would take; 0: nobody knows
    fn guess(&self, k: &Knobs, size: [u32; 2]) -> f64 { self.knows.map_or(0.0, |[any, each]| any + each * work(k, size)) }
    fn over(&mut self, small: bool, why: String, k: &Knobs, size: [u32; 2]) -> Option<Verdict> {
        let name = k.named().unwrap_or("your custom level");
        // what might do: the most of the levels below it that would come to twice the least
        let might = PRESETS.iter().rev().filter_map(|p| { let mut l = *k; l.preset(p.0).ok()?; (p.0 != "still" && self.knows.is_some() && work(&l, size) < work(k, size)).then(|| (p.0, self.guess(&l, size))) }).find(|(_, ms)| *ms < self.guard.most() / 2.0);
        let might = match might { Some((n, ms)) => format!("The level \"{n}\" might work, at about {} per frame", said(ms)), None if self.knows.is_some() => "No level is likely to work on this graphics card".into(), None => "A lower level might work".into() };
        self.end();
        let says = format!("Ray tracing was {} at {name}: {why}. {might}", if small { "not turned on" } else { "turned off" });
        Some(if small { Verdict::No(says) } else { Verdict::Off(says) })
    }
}
fn said(ms: f64) -> String { if ms >= 1000.0 { format!("{:.1} s", ms / 1000.0) } else { format!("{ms:.0} ms ({:.0} frames per second)", 1000.0 / ms.max(1.0)) } }

/// A file that is there from before a trial until after it: a game that ends in between leaves it.
pub struct Mark(pub PathBuf);
impl Mark {
    pub fn set(&self, level: &str) { let _ = self.0.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| { use std::io::Write; let mut f = std::fs::File::create(&self.0)?; f.write_all(level.as_bytes())?; /* (the whole machine may stop) */ f.sync_all() }); if let Some(d) = self.0.parent() { let _ = std::fs::File::open(d).and_then(|d| d.sync_all()); } }
    pub fn clear(&self) { let _ = std::fs::remove_file(&self.0); }
    /// why rays are to stay off, if the last game ended in the middle of trying them. It says so once
    pub fn left(&self) -> Option<String> {
        let level = std::fs::read_to_string(&self.0).ok()?;
        self.clear();
        Some(format!("Ray tracing is off: the game closed last time while it was testing ray tracing{}", if level.is_empty() { String::new() } else { format!(" at {level}") }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SIZE: [u32; 2] = [1920, 1080];
    /// a card that takes `any` ms for whatever picture, and `each` for a million of `work`
    struct Card { any: f64, each: f64 }
    impl Card {
        fn takes(&self, s: &Safe, k: &Knobs) -> f64 { let w = match s.small() { Some(w) => work(k, [w, w * 9 / 16]) / f64::from(k.get("scale")).powi(2), None => work(k, SIZE) }; self.any + self.each * w / 1e6 }
        /// so many pictures, or until something is said; and how many it were
        fn draws(&self, s: &mut Safe, k: &Knobs, most: usize) -> (Option<Verdict>, usize) { for i in 0..most { let ms = self.takes(s, k); if let Some(v) = s.saw(ms, true, k, SIZE) { return (Some(v), i + 1) } } (None, most) }
    }
    fn level(n: &str) -> Knobs { let mut k = Knobs::default(); k.preset(n).unwrap(); k }
    /// begun, and the tiny picture is there
    fn begun() -> Safe { let mut s = Safe::default(); s.begin(); assert!(s.sends() && !s.sends() && s.saw(5.0, false, &level("medium"), SIZE).is_none() && !s.first()); s }
    #[test]
    fn a_driver_that_makes_programs_at_first_use_is_not_slow() {
        let (mut s, k, c) = (Safe::default(), level("medium"), Card { any: 3.0, each: 8.0 });
        s.begin();
        assert!(s.first() && s.small() == Some(TINY) && s.longest() == 20_000.0 && s.sends() && s.late(15_000.0, &k, SIZE).is_none());
        assert_eq!(s.saw(15_000.0, true, &k, SIZE), None);
        assert!(!s.first() && s.longest() == 2000.0);
        assert_eq!(c.draws(&mut s, &k, 100), (Some(Verdict::Draw), 8));
        // but it is not waited for without end
        s.begin();
        assert!(s.sends() && matches!(s.late(21_000.0, &k, SIZE), Some(Verdict::No(_))) && !s.on());
    }
    #[test]
    fn a_card_that_is_too_slow_is_not_begun_with() {
        let (mut s, k) = (begun(), level("medium"));
        // (0.87 million dots of three ways each, 250 ms a million)
        let (v, n) = Card { any: 4.0, each: 250.0 }.draws(&mut s, &k, 100);
        let Some(Verdict::No(says)) = v else { panic!("{v:?}") };
        assert!(n == 8 && !s.on() && says.contains("medium") && says.contains("661 ms") && says.contains("No level"), "{n}: {says}");
        // one that is only too slow for this level says which might do
        let mut s = begun();
        let Some(Verdict::No(says)) = (Card { any: 4.0, each: 20.0 }).draws(&mut s, &level("ultra"), 100).0 else { panic!() };
        assert!(says.contains("\"medium\" might work") || says.contains("\"low\" might work"), "{says}");
        // and one that is hopeless is let go after the first small picture that counts
        assert!(matches!(Card { any: 2500.0, each: 1.0 }.draws(&mut begun(), &k, 100), (Some(Verdict::No(_)), 3)));
        assert!(matches!(Card { any: 10_500.0, each: 1.0 }.draws(&mut begun(), &k, 100), (Some(Verdict::No(_)), 1)));
    }
    #[test]
    fn a_quick_card_passes_after_some_seconds() {
        let (mut s, k, c) = (begun(), level("medium"), Card { any: 3.0, each: 8.0 });
        assert_eq!(c.draws(&mut s, &k, 100), (Some(Verdict::Draw), 8));
        assert!(!s.passed() && s.small().is_none());
        let (v, n) = c.draws(&mut s, &k, 10_000);
        assert!(v == Some(Verdict::Works) && s.passed() && (300..600).contains(&n), "{n}");
        assert_eq!(c.draws(&mut s, &k, 10_000).0, None);
    }
    #[test]
    fn a_card_that_gets_slow_later_is_let_go_within_two_seconds() {
        let (mut s, k, c) = (begun(), level("medium"), Card { any: 3.0, each: 8.0 });
        c.draws(&mut s, &k, 100); c.draws(&mut s, &k, 10_000);
        assert!(s.passed());
        let (v, n) = Card { any: 260.0, each: 0.0 }.draws(&mut s, &k, 100);
        assert!(matches!(&v, Some(Verdict::Off(says)) if says.contains("260 ms")) && n == 4 && !s.on(), "{n} {v:?}");
        // in the middle of a trial too
        let mut s = begun();
        c.draws(&mut s, &k, 100);
        assert!(matches!(Card { any: 900.0, each: 0.0 }.draws(&mut s, &k, 100), (Some(Verdict::Off(_)), 2)));
    }
    #[test]
    fn one_hitch_is_borne_and_a_long_one_is_not() {
        let (mut s, k, c) = (begun(), level("medium"), Card { any: 3.0, each: 8.0 });
        c.draws(&mut s, &k, 100);
        for _ in 0..20 { assert_eq!(s.saw(1500.0, true, &k, SIZE).filter(|v| *v != Verdict::Works), None); assert_eq!(c.draws(&mut s, &k, 5).0.filter(|v| *v != Verdict::Works), None) }
        assert!(matches!(s.saw(2100.0, true, &k, SIZE), Some(Verdict::Off(_))));
    }
    #[test]
    fn what_is_still_being_built_is_no_slow_card() {
        let (mut s, k, c) = (begun(), level("medium"), Card { any: 3.0, each: 8.0 });
        for _ in 0..4 { assert_eq!(s.saw(900.0, false, &k, SIZE), None) }
        assert_eq!(c.draws(&mut s, &k, 100).0, Some(Verdict::Draw));
        s.fresh();
        for _ in 0..8 { assert_eq!(s.saw(700.0, false, &k, SIZE), None) }
        assert_eq!(s.saw(20.0, true, &k, SIZE), None);
        // (but not for ever)
        s.fresh();
        assert!((0..60).any(|_| matches!(s.saw(400.0, false, &k, SIZE), Some(Verdict::Off(_)))));
    }
    #[test]
    fn the_limits_can_be_turned() {
        assert_eq!(piedmont_tune::faults(&mut Guard::default()), Vec::<String>::new());
        let (mut s, k) = (begun(), level("medium"));
        (s.guard.least, s.guard.longest) = (0.0, 10.0);
        assert_eq!(Card { any: 900.0, each: 0.0 }.draws(&mut s, &k, 8).0, Some(Verdict::Draw));
        assert_eq!(Card { any: 900.0, each: 0.0 }.draws(&mut s, &k, 100).0, Some(Verdict::Works));
    }
    #[test]
    fn a_game_that_was_killed_in_the_middle_has_them_off() {
        let m = Mark(std::env::temp_dir().join(format!("piedmont-mark-{}", std::process::id())).join("mark"));
        assert_eq!(m.left(), None);
        m.set("medium");
        // (nothing more is done: the game was killed)
        let says = m.left().unwrap();
        assert!(says.contains("at medium") && m.left().is_none(), "{says}");
        m.set("low"); m.clear();
        assert_eq!(m.left(), None);
        let _ = std::fs::remove_dir(m.0.parent().unwrap());
    }
}
