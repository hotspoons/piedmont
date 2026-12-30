//! What marks a race, a way and a place in the world: gates and what they show of themselves, chevrons on the road before the next of them, boards on
//! the bends of the way there, the light one drives into to enter, and pins. What each looks like is in `forms`; where it stands, and which of its
//! states is seen, is here. What a marker shows is a matter of shape as well as of colour, for not everybody tells the colours apart.
pub mod forms;
mod guide;
pub(crate) mod signs;
use crate::{figures::models, props::put};
pub use forms::instead;
use forms::{Form, Forms, BANNER, BEAM, LETTER, MAST, POST};
use piedmont_engine::{race::{Course, Gate, Phase, Role, Session, Stand}, World};
use piedmont_render::{Lamp, Puff, Thing};
use std::{collections::HashMap, f64::consts::TAU};

type S = [f64; 3];
type P = [f64; 2];
/// how far off what belongs to a race is still made, m
const FAR: f64 = 1500.0;
/// s: how long a place is trusted before it is asked anew how high the ground there is, for more of the map comes in; and until what nobody looks at is forgotten
const TRUST: f64 = 2.0;
const FORGET: f64 = 10.0;
/// the colours of a gate by its state, as light: what is next is bright, what comes after it a dim blue, what was missed red
const AMBER: S = [1.0, 0.62, 0.03];
/// the same as light in the air, which is deeper: before a bright sky it stays a colour
const GLOW: S = [1.0, 0.42, 0.01];
const STEEL: S = [0.1, 0.24, 0.4];
const ALARM: S = [0.62, 0.008, 0.006];
const OFF: S = [0.045, 0.05, 0.06];
const NAVY: S = [0.012, 0.025, 0.075];
const SLATE: S = [0.045, 0.06, 0.085];

/// everything that marks something in one picture
#[derive(Default)]
pub struct Marked { pub things: Vec<Thing>, pub lamps: Vec<Lamp>, pub puffs: Vec<Puff> }
impl Marked {
    /// how many triangles all of it is, and how many draws: one for each shape there is, and one for the light
    pub fn cost(&self) -> (usize, usize) {
        let parts = &crate::figures::shapes().parts;
        let kinds: std::collections::BTreeSet<u32> = self.things.iter().map(|t| t.shape).collect();
        (self.things.iter().map(|t| parts[t.shape as usize].1 as usize / 3).sum::<usize>() + 2 * self.puffs.len(), kinds.len() + usize::from(!self.puffs.is_empty()))
    }
    /// how many there are of a marker, by its name in `forms::FORMS`, and where
    pub fn many(&self, name: &str) -> usize { self.places(name).len() }
    pub fn places(&self, name: &str) -> Vec<S> { forms::FORMS.iter().position(|f| f.0 == name).map_or(vec![], |i| { let n = models().kit.marks.at(i); self.things.iter().filter(|t| t.shape == n).map(|t| [0, 1, 2].map(|i| f64::from(t.m[i][3]))).collect() }) }
}
/// what a piece of a gate is, for what its state does to it
#[derive(Clone, Copy, PartialEq)]
enum Part { Frame, Cloth, Roll, Crest, Cross, Board, Lamp(u8), Plain }
/// where a gate stands, made once: its pieces, the middle of its beam, the way it is turned, and how wide its board is
struct Kept { asked: f64, used: f64, pieces: Vec<(Part, Thing)>, top: S, yaw: f64, board: f64 }
/// What one who looks keeps from picture to picture. It is not the world's: of two who look at one world each has their own.
#[derive(Default)]
pub struct Markers { gates: HashMap<[i64; 6], Kept>, laid: HashMap<[i64; 3], (f64, f64, Vec<Thing>)>, bends: guide::Bends }

/// the same shape in other colours: of all four places, or of each its own
fn dyed(t: &Thing, c: [S; 4]) -> Thing { Thing { tint: c.map(crate::figures::root), ..*t } }
fn times(c: S, k: f64) -> S { c.map(|v| v * k) }
fn mix(a: S, b: S, k: f64) -> S { [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * k) }
/// 0 to 1 between two moments, soft at both
fn ease(t: f64, from: f64, to: f64) -> f64 { let k = ((t - from) / (to - from)).clamp(0.0, 1.0); k * k * (3.0 - 2.0 * k) }
/// How much larger the crest of the gate one goes for is than it is, from so far off: as it is up to 60 m, and from there on more, though never so much that it would
/// look smaller for coming nearer. Its foot stays on the beam.
fn afar(m: f64) -> f64 { (m / 60.0).max(1.0).powf(0.7).min(2.6) }
/// a place from another, so far to the right, up and towards whoever `yaw` faces
fn aside(at: S, yaw: f64, [x, y, z]: S) -> S { let (s, c) = yaw.sin_cos(); [at[0] + c * x + s * z, at[1] + y, at[2] - s * x + c * z] }
/// Something flat on the ground, leaning as the ground does: `ahead`: the way its second is; `size`: from side to side and ahead; `lift`: m over the ground
fn lay(shape: u32, [x, z]: P, ahead: P, [wide, long]: P, lift: f64, ground: &dyn Fn(f64, f64) -> f64, tint: S) -> Thing {
    let right = [-ahead[1], ahead[0]];
    let h = |r: f64, a: f64| ground(x + right[0] * wide * r + ahead[0] * long * a, z + right[1] * wide * r + ahead[1] * long * a);
    let (l, r, b, f) = (h(-0.5, 0.0), h(0.5, 0.0), h(0.0, -0.5), h(0.0, 0.5));
    let mid = (l + r + b + f) / 4.0;
    // (what is large lies on the crown of a road, and not under it)
    let over = if wide.max(long) < 2.0 { 0.0 } else { (0..25).map(|i| { let (p, q) = (f64::from(i % 5) / 4.0 - 0.5, f64::from(i / 5) / 4.0 - 0.5); h(p, q) - mid - (r - l) * p - (f - b) * q }).fold(0.0, f64::max).min(0.12) };
    let m = [[right[0] * wide, 0.0, -ahead[0] * long, x], [r - l, 1.0, b - f, mid + over + lift], [right[1] * wide, 0.0, -ahead[1] * long, z]];
    Thing { shape, m: m.map(|r| r.map(|v| v as f32)), tint: [crate::figures::root(tint); 4] }
}
/// how much less of the light in the air there is by night, when nothing outshines it
fn dark(w: &World) -> f64 { 1.0 - 0.55 * w.night() }
/// how high the ground is; none: it is not there yet. A world with no map is flat.
fn floor(w: &World, x: f64, z: f64) -> Option<f64> { if w.site.is_none() { Some(0.0) } else { w.ground(x, z) } }
fn key(p: P) -> [i64; 2] { p.map(|v| (v * 4.0).round() as i64) }
/// is it where a race begins or ends?
fn arch(g: &Gate) -> bool { matches!(g.role, Role::Start | Role::Finish | Role::StartFinish) }
/// Are its gates there? Of races by rule only those of the one that somebody is in: a map is not full of them.
fn shown(s: &Session, c: &Course) -> bool { !s.rule || s.phase != Phase::Idle && s.course().is_some_and(|m| m.id == c.id) }

/// A gate of posts, a beam and what hangs from it. None: the ground there is not known yet.
fn build(f: &Forms, g: &Gate, w: &World) -> Option<Kept> {
    let [a, b, m] = [g.a, g.b, g.mid()].map(|p| [p[0], -p[1]]);
    let [ya, yb, ym] = [a, b, m].map(|p| floor(w, p[0], p[1]));
    let (ya, yb, ym) = (ya?, yb?, ym?);
    let (dx, dz) = (b[0] - a[0], b[1] - a[1]);
    let (wide, yaw) = (dx.hypot(dz).max(1.0), (-dz).atan2(dx));
    let (great, plain) = (arch(g), [0.5; 3]);
    let high = if great { MAST } else { POST };
    let top = ya.max(yb).max(ym) + high;
    let mut pieces = vec![];
    // (each post is as much longer as it stands lower)
    for (p, y) in [(a, ya), (b, yb)] { pieces.push((Part::Frame, put(f.of(if great { Form::Mast } else { Form::Post }), [p[0], y, p[1]], yaw, [1.0, (top - y) / high, 1.0], plain))) }
    let at = [m[0], top - 0.25, m[1]];
    let n = (wide / BEAM).ceil();
    for k in 0..n as i32 { pieces.push((Part::Frame, put(f.of(Form::Beam), aside(at, yaw, [-wide / 2.0 + f64::from(k) * wide / n, 0.0, 0.0]), yaw, [wide / n / BEAM, 1.0, 1.0], plain))) }
    // an arch has its light board under the beam, and all else hangs under that
    let (board, mut hang) = ((wide - 1.0).min(8.6), -0.24);
    if great { pieces.push((Part::Board, put(f.of(Form::Board), aside(at, yaw, [0.0, -1.18, 0.0]), yaw, [board, 1.0, 1.0], plain))); hang = -2.16 }
    let many = ((wide - 0.8) / (BANNER[0] + 0.15)).floor().max(1.0);
    let step = (wide - 0.6) / many;
    let size = (step - 0.15).min(BANNER[0]) / BANNER[0];
    for k in 0..many as i32 {
        let x = (f64::from(k) + 0.5) * step - (wide - 0.6) / 2.0;
        // (the outer ones of an arch are chequers, which stay)
        if great && many > 2.0 && (k == 0 || k + 1 == many as i32) { pieces.push((Part::Plain, put(f.of(Form::Chequer), aside(at, yaw, [x, hang - BANNER[1] * 0.62, 0.0]), yaw, [BANNER[0] * size, BANNER[1] * 0.62, 1.0], plain))); continue }
        pieces.push((Part::Cloth, put(f.of(Form::Banner), aside(at, yaw, [x, hang, 0.0]), yaw, [size, 1.0, 1.0], plain)));
        pieces.push((Part::Roll, put(f.of(Form::Furl), aside(at, yaw, [x, hang - 0.05, 0.0]), yaw, [BANNER[0] * size, 1.0, 1.0], plain)));
    }
    pieces.push((Part::Crest, put(f.of(Form::Crest), aside(at, yaw, [0.0, 0.25, 0.0]), yaw, [1.0; 3], plain)));
    if great && g.role != Role::Finish { for k in 0..3u8 { pieces.push((Part::Lamp(k), put(f.of(Form::Lamp), aside(at, yaw, [(f64::from(k) - 1.0) * 1.35, 0.85, 0.0]), yaw, [1.5; 3], plain))) } }
    pieces.push((Part::Cross, put(f.of(Form::Cross), aside(at, yaw, [0.0, hang - BANNER[1] / 2.0, 0.35]), yaw, [1.3; 3], plain)));
    if great {
        let (way, ground) = (g.way(), |x: f64, z: f64| floor(w, x, z).unwrap_or(ym));
        let n = (wide / 2.2).round().max(1.0);
        for k in 0..n as i32 { let t = (f64::from(k) + 0.5) / n; pieces.push((Part::Plain, lay(f.of(Form::Mat), [a[0] + dx * t, a[1] + dz * t], [way[0], -way[1]], [wide / n, 2.2], 0.05, &ground, plain))) }
    }
    Some(Kept { asked: w.time, used: w.time, pieces, top: at, yaw, board })
}
/// how a gate looks at a moment: the light on its posts, its cloth and the two chevrons on that, its crest, how far its cloth is down, how large its crest is, whether it is crossed out, and how far it has sunk
struct Look { strip: S, cloth: S, chevrons: [S; 2], crest: S, down: f64, grown: f64, crossed: bool, sunk: f64 }
/// `t`: s, by the clock of the session; `stays`: one comes round again
fn look(stand: Stand, t: f64, stays: bool) -> Option<Look> {
    let rest = Look { strip: OFF, cloth: SLATE, chevrons: [SLATE; 2], crest: OFF, down: 0.0, grown: 0.0, crossed: false, sunk: 0.0 };
    // (one light after another, upwards: onwards is that way)
    let beat = |k: f64| { let c = (t * 1.5 - k / 3.0).rem_euclid(1.0); 0.38 + 0.62 * (1.0 - ease(c, 0.12, 0.75)) };
    let sinks = |ago: f64| if stays { 0.0 } else { ease(ago, 1.5, 2.9) };
    match stand {
        Stand::Next => Some(Look { strip: times(AMBER, 0.7 + 0.3 * beat(0.0)), cloth: NAVY, chevrons: [times(AMBER, beat(0.0)), times(AMBER, beat(1.0))], crest: times(AMBER, beat(2.0).max(0.6)), down: 1.0, grown: 1.0, ..rest }),
        // (one chevron, that stands still, and no crest)
        Stand::After => Some(Look { strip: times(STEEL, 0.6), chevrons: [STEEL, SLATE], down: 1.0, ..rest }),
        Stand::Later => Some(rest),
        Stand::Passed(ago) => (stays || ago < 2.9).then(|| {
            // a flash, and it goes out and is rolled up
            let (white, gone) = (1.0 - ease(ago, 0.05, 0.45), ease(ago, 0.3, 1.1));
            let c = mix(mix(AMBER, OFF, gone), [1.0; 3], white);
            Look { strip: c, cloth: mix(NAVY, [0.5; 3], white), chevrons: [c; 2], crest: c, down: 1.0 - ease(ago, 0.35, 1.2), grown: 1.0 - ease(ago, 0.1, 0.6), sunk: sinks(ago), ..rest }
        }),
        Stand::Missed(ago) => {
            let ago = (ago - 2.4).max(-1.0);
            (stays || ago < 2.9).then(|| if ago < 0.0 { let k = 0.72 + 0.28 * (t * TAU * 1.6).sin(); Look { strip: times(ALARM, k), cloth: [0.05, 0.008, 0.008], chevrons: [[0.05, 0.008, 0.008]; 2], crest: times(ALARM, k), down: 1.0, crossed: true, ..rest } } else { Look { sunk: sinks(ago + 0.6), ..rest } })
        }
    }
}
/// what the light board of an arch says
fn says(s: &Session, g: &Gate, own: bool) -> String {
    let laps = s.laps();
    match (g.role, s.phase) {
        (Role::Start | Role::StartFinish, Phase::Countdown) if own => format!("{:.0}", s.left.ceil().max(1.0)),
        (Role::Start | Role::StartFinish, Phase::Running) if own && s.time() < 1.6 => "GO".into(),
        (Role::StartFinish, Phase::Running) if own && laps > 1.0 && f64::from(s.lap()) < laps => format!("LAP {}/{}", s.lap(), laps),
        (Role::StartFinish, Phase::Running | Phase::Finished) if own => "FINISH".into(),
        (Role::Finish, _) => "FINISH".into(),
        _ => "START".into(),
    }
}
impl Markers {
    pub fn see(&mut self, w: &World) -> Marked {
        let mut out = Marked::default();
        let f = &models().kit.marks;
        if !w.hides("gates") { self.races(w, f, &mut out) }
        if !w.hides("road-guides") { self.ahead(w, f, &mut out) }
        self.pins(w, f, &mut out);
        let t = w.time;
        self.gates.retain(|_, k| (t - k.used).abs() < FORGET);
        self.laid.retain(|_, k| (t - k.1).abs() < FORGET);
        out
    }
    /// what lies on the ground, made when it is first seen and then only looked up
    fn laid(&mut self, kind: i64, p: P, t: f64, make: impl FnOnce() -> Vec<Thing>) -> &[Thing] {
        let [x, z] = key(p);
        let k = self.laid.entry([kind, x, z]).or_insert((f64::NEG_INFINITY, t, vec![]));
        if (t - k.0).abs() > TRUST { (k.0, k.2) = (t, make()) }
        k.1 = t;
        &k.2
    }
    fn races(&mut self, w: &World, f: &Forms, out: &mut Marked) {
        let Some(s) = w.races().filter(|_| !w.race_rests()) else { return };
        let eye = w.camera.eye;
        let near = |p: P| (p[0] - eye[0]).hypot(-p[1] - eye[2]) < FAR;
        if s.phase == Phase::Idle { for c in &s.courses { if let Some(e) = c.entry.as_ref().filter(|e| near(e.at)) { self.entry(w, f, c, [e.at[0], -e.at[1]], e.r, out) } } }
        for c in s.courses.iter().filter(|c| shown(s, c)) {
            let own = s.phase != Phase::Idle && s.course().is_some_and(|m| m.id == c.id);
            for g in c.gates.iter().filter(|g| near(g.mid())) { self.gate(w, f, s, g, if own { s.stand(g) } else { Stand::Later }, own, out) }
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn gate(&mut self, w: &World, f: &Forms, s: &Session, g: &Gate, stand: Stand, own: bool, out: &mut Marked) {
        let Some(l) = look(stand, s.t, own && s.laps() > 1.0) else { return };
        if g.air.is_some() { return ring(w, f, s, g, stand, &l, out) }
        let ([ax, ay], [bx, by]) = (key(g.a), key(g.b));
        let at = [ax, ay, bx, by, arch(g) as i64, (g.role == Role::Finish) as i64];
        if self.gates.get(&at).is_none_or(|k| (w.time - k.asked).abs() > TRUST) { match build(f, g, w) { Some(k) => { self.gates.insert(at, k); } None => return } }
        let Some(k) = self.gates.get_mut(&at) else { return };
        k.used = w.time;
        let far = [0, 1, 2].map(|i| w.camera.eye[i] - k.top[i]).iter().map(|v| v * v).sum::<f64>().sqrt();
        let great = l.grown * if stand == Stand::Next { afar(far) } else { 1.0 };
        if stand == Stand::Next { light_over(out, [k.top[0], k.top[1] + 4.0 * great, k.top[2]], far, dark(w)) }
        let drop = l.sunk * (MAST + 4.0);
        let sunk = |mut t: Thing| { t.m[1][3] -= drop as f32; t };
        let counts = own && s.phase == Phase::Countdown;
        let go = own && s.phase == Phase::Running && s.time() < 1.6;
        for (part, t) in &k.pieces {
            let t = match part {
                Part::Frame => dyed(t, [l.strip; 4]),
                Part::Plain => { out.things.push(*t); continue }
                Part::Cloth if l.down > 0.03 => { let mut t = dyed(t, [l.cloth, l.chevrons[0], l.chevrons[1], l.crest]); for r in &mut t.m { r[1] *= l.down as f32 } t }
                Part::Roll if l.down < 0.97 => dyed(t, [mix([0.09, 0.12, 0.17], l.cloth, 0.5); 4]),
                Part::Crest if l.grown > 0.03 && !counts && !go => { let mut t = dyed(t, [l.strip, l.strip, l.strip, l.crest]); for r in &mut t.m { for v in &mut r[..3] { *v *= great as f32 } } t }
                Part::Cross if l.crossed => dyed(t, [l.crest; 4]),
                Part::Board => dyed(t, [if own { mix(l.strip, AMBER, 0.3) } else { OFF }; 4]),
                Part::Lamp(i) if counts || go => dyed(t, [if go { [0.03, 0.95, 0.4] } else if f64::from(*i) < (s.hold - s.left).floor() + 1.0 { ALARM } else { OFF }; 4]),
                _ => continue,
            };
            out.things.push(sunk(t))
        }
        if arch(g) && l.sunk < 1.0 {
            let words = says(s, g, own);
            let n = words.chars().count() as f64;
            let size = ((k.board - 0.7) / (n * LETTER[0])).min(1.0);
            let ink = if go { [0.05, 1.0, 0.45] } else if own && !matches!(stand, Stand::Later) { AMBER } else { times(AMBER, 0.35) };
            for (i, c) in words.chars().enumerate() { if let Some(shape) = f.letter(c) { out.things.push(sunk(put(shape, aside(k.top, k.yaw, [((i as f64) - n / 2.0) * LETTER[0] * size + 0.06, -1.18 - LETTER[1] * size / 2.0, 0.112]), k.yaw, [size; 3], ink))) } }
        }
        // at night it lights the road under it
        let night = w.night();
        if stand == Stand::Next && night > 0.02 { for x in [-0.28, 0.28] {
            let at = aside(k.top, k.yaw, [x * k.board * 1.3, -0.3, 1.6]);
            out.lamps.push(Lamp { at: at.map(|v| v as f32), range: 24.0, dir: [0.0, -1.0, 0.0], inner: 0.75, colour: [1.0, 0.72, 0.25].map(|c| (c * 60.0 * night) as f32), outer: 0.25, glass: [0.0; 3], wide: 0.0 })
        } }
    }
    /// The light one drives into to enter a race: a soft column, a broken ring on the ground as large as what counts, and a flag in it that lies the way the race goes.
    fn entry(&mut self, w: &World, f: &Forms, c: &Course, at: P, r: f64, out: &mut Marked) {
        let Some(y) = floor(w, at[0], at[1]) else { return };
        let ground = |x: f64, z: f64| floor(w, x, z).unwrap_or(y);
        let to = c.start().map_or([0.0, -1.0], |g| { let m = g.mid(); let (x, z) = (m[0] - at[0], -m[1] - at[1]); let l = x.hypot(z); if l > 0.1 { [x / l, z / l] } else { [0.0, -1.0] } });
        let wave = 0.82 + 0.18 * (w.time * 2.2).sin();
        for t in self.laid(1, at, w.time, || {
            const N: usize = 24;
            let mut v: Vec<Thing> = (0..N).map(|i| { let (s, c) = (i as f64 / N as f64 * TAU).sin_cos(); lay(f.of(Form::Dash), [at[0] + c * r, at[1] + s * r], [-c, -s], [TAU * r / N as f64 * 0.66, 0.7], 0.06, &ground, AMBER) }).collect();
            v.push(lay(f.of(Form::Emblem), at, to, [(r * 1.05).clamp(2.0, 9.0); 2], 0.06, &ground, AMBER));
            v
        }) { out.things.push(dyed(t, [times(AMBER, wave); 4])) }
        // (whoever stands in it sees through it)
        let far = (w.camera.eye[0] - at[0]).hypot(w.camera.eye[2] - at[1]);
        let dark = dark(w);
        column(out, [at[0], y, at[1]], GLOW, r * 0.55, 26.0, (0.08 + 0.04 * wave) * dark * dark * ease(far, r * 0.6, r * 2.5));
        column(out, [at[0], y, at[1]], GLOW, r * 0.16, 36.0, 0.3 * wave * dark * ease(far, r * 0.5, r * 2.0));
    }
    /// chevrons on the road before the next gate, and boards on the bends of the way there
    fn ahead(&mut self, w: &World, f: &Forms, out: &mut Marked) {
        let Some(s) = w.races().filter(|s| s.phase != Phase::Idle) else { return };
        if let Some(g) = s.coming().filter(|g| g.air.is_none()) {
            let m = g.mid();
            let t = s.t;
            let all = self.laid(2, [m[0], -m[1]], w.time, || guide::chevrons(w, f, g));
            let n = all.len() as f64;
            // a light that runs along them to the gate (the first is the nearest to that)
            for (i, c) in all.iter().enumerate() { let k = (t * 0.9 + i as f64 / n.max(1.0)).rem_euclid(1.0); out.things.push(dyed(c, [times(AMBER, 0.42 + 0.58 * (1.0 - ease(k, 0.0, 0.5))); 4])) }
        }
        // (the way that is known may still be the one to somewhere else)
        if let Some(g) = s.coming().filter(|g| g.air.is_none()) { out.things.extend_from_slice(self.bends.on_the_way(w, f, g.mid())) }
    }
    /// Places a game shows, each in its own colour: a cut stone that turns over a staff, a ring at its foot and a little light over it.
    fn pins(&mut self, w: &World, f: &Forms, out: &mut Marked) {
        for (p, tint) in &w.board.pins {
            let y = floor(w, p[0], p[1]).unwrap_or(0.0);
            let (at, tint) = ([p[0], y, p[1]], tint.map(f64::from));
            let ground = |x: f64, z: f64| floor(w, x, z).unwrap_or(y);
            for t in self.laid(3, *p, w.time, || {
                const N: usize = 14;
                let mut v: Vec<Thing> = (0..N).map(|i| { let (s, c) = (i as f64 / N as f64 * TAU).sin_cos(); lay(f.of(Form::Dash), [p[0] + c * 2.2, p[1] + s * 2.2], [-c, -s], [TAU * 2.2 / N as f64 * 0.62, 0.4], 0.06, &ground, tint) }).collect();
                v.push(put(f.of(Form::Pin), at, 0.0, [1.0; 3], tint));
                v
            }) { out.things.push(dyed(t, [tint; 4])) }
            let bob = 0.12 * (w.time * 2.1 + p[0]).sin();
            out.things.push(put(f.of(Form::Gem), [p[0], y + 2.5 + bob, p[1]], w.time * 0.9, [1.0; 3], tint));
            column(out, [at[0], y + 4.4, at[2]], tint, 0.45, 13.0, 0.16 * dark(w));
        }
    }
}
/// Light that stands on a place, soft at its sides and fading upwards: three clouds of it one in the other, of which the narrowest goes up highest.
fn column(out: &mut Marked, at: S, tint: S, wide: f64, high: f64, much: f64) {
    if much < 0.004 { return }
    // (its lower end is soft as well, and is under the ground)
    let (low, half) = (high * 0.08, high * 0.6);
    for (k, up) in [(1.0, 0.5), (0.66, 0.75), (0.36, 1.0)] {
        let half = half * up;
        out.puffs.push(Puff { at: [at[0], at[1] - low + half, at[2]].map(|v| v as f32), size: (wide * k) as f32, colour: tint.map(|v| v as f32), alpha: (much * 0.4) as f32, axis: [0.0, half as f32, 0.0, 0.0], own: 1.0, seed: 0.0, more: [0.0; 2] })
    }
}
/// a light over what one goes for, seen from afar and gone when one is near
fn light_over(out: &mut Marked, at: S, far: f64, dark: f64) { column(out, at, GLOW, 1.8, 34.0, 0.4 * dark * ease(far, 60.0, 150.0)) }
/// a gate in the air: a hoop with darts of light that fly through it the way one has to
fn ring(w: &World, f: &Forms, s: &Session, g: &Gate, stand: Stand, l: &Look, out: &mut Marked) {
    let (Some(a), m, n) = (g.air, g.mid(), g.way()) else { return };
    let Some(y) = floor(w, m[0], -m[1]) else { return };
    let ((up, on), at) = (a.pitch.sin_cos(), [m[0], y + a.height, -m[1]]);
    let (go, right) = ([n[0] * on, up, -n[1] * on], [n[1], 0.0, n[0]]);
    let over = [-n[0] * up, on, n[1] * up];
    let set = |shape: u32, p: S, k: S, c: S| Thing { shape, m: [0, 1, 2].map(|i| [right[i] * k[0], over[i] * k[1], -go[i] * k[2], p[i]].map(|v| v as f32)), tint: [crate::figures::root(c); 4] };
    let r = a.radius * (1.0 - l.sunk);
    if r < 0.2 { return }
    out.things.push(set(f.of(Form::Hoop), at, [r; 3], l.strip));
    if l.crossed { let k = a.radius / 3.2; out.things.push(set(f.of(Form::Cross), at, [k; 3], l.crest)) }
    if stand == Stand::Next { light_over(out, [at[0], at[1] + r + 1.0, at[2]], [0, 1, 2].map(|i| w.camera.eye[i] - at[i]).iter().map(|v| v * v).sum::<f64>().sqrt(), dark(w)) }
    // three when it is next, one when it is after that
    let darts = match stand { Stand::Next => 3, Stand::After => 1, _ => 0 };
    for i in 0..darts {
        let k = if darts > 1 { (s.t * 0.7 + f64::from(i) / 3.0).fract() } else { 0.5 };
        let (d, size) = ((k - 0.5) * a.radius * 1.9, a.radius * 0.42 * (1.0 - (2.0 * k - 1.0).powi(4)).max(0.05));
        out.things.push(set(f.of(Form::Dart), [0, 1, 2].map(|j| at[j] + go[j] * d), [size; 3], if darts > 1 { l.crest } else { l.chevrons[0] }))
    }
}

#[cfg(test)]
mod tests;
