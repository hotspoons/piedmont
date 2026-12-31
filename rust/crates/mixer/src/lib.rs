//! The mixer: clips and one simulated engine in, two channels out. It knows nothing of a game. `piedmont-sound` says
//! what plays, in orders that are plain numbers, so the same ones go to a thread or are posted to a page's audio
//! worklet. What Web Audio's nodes do in the web game is done here by the same formulas: a gain that eases to where it
//! is told, an equal-power pan, loudness by distance, a lowpass for what is heard through a car's body.
pub mod level;
#[cfg(feature = "worklet")]
mod worklet;
use std::{collections::HashMap, f32::consts::{FRAC_1_SQRT_2, FRAC_PI_2, PI}};

/// samples that are made at a time
pub const BLOCK: usize = 128;
/// whose volume a sound is under; the outside of each goes through a filter of its own
pub const FAMILIES: usize = 4;
/// Hz: the top of what is heard in the open
pub const OPEN: f32 = 20_000.0;

/// An order and how many numbers follow it. A place is x east, y up, z south.
pub mod order {
    /// where the ears are, the way they face, and up
    pub const EAR: u32 = 1;
    /// of what (0 all, 1 to 4 a family, 5 the engine), how loud, and s to get there
    pub const LOUD: u32 = 2;
    /// Hz that still come through to the inside, and how much of them
    pub const MUFFLE: u32 = 3;
    /// voice, clip, goes round, where in it to begin 0 to 1, loudness, speed, family, from outside, metres it is at full loudness within, has a place, place
    pub const START: u32 = 4;
    /// voice, loudness, s to get there, speed, s to get there, has a place, place
    pub const SET: u32 = 5;
    /// voice, s it takes to go
    pub const STOP: u32 = 6;
    /// is there one, its place
    pub const ENGINE: u32 = 7;
    /// a jet: is there one, Hz of its body and of its burner, how loud each is, s for the burner to get there, is one in it, where its nozzles are from the ears, the way it faces
    pub const ROAR: u32 = 8;
    /// a clip nobody wants any more
    pub const DROP: u32 = 9;
    /// a tone of a menu's: Hz, s until it begins, s it lasts, how loud. It is under nobody's volume
    pub const BLIP: u32 = 10;
    /// How loud all of it is, but for the menu's tones, behind the curve; s to get there; and which curve: 0 none, 1 to 3 `level::RANGES`
    pub const LEVEL: u32 = 11;
    pub const fn takes(o: u32) -> usize { match o { EAR => 9, LOUD => 3, MUFFLE => 2, START => 13, SET => 9, STOP => 2, ENGINE => 4, ROAR => 14, DROP => 1, BLIP => 4, LEVEL => 3, _ => 0 } }
}

/// a number on its way to another
#[derive(Clone, Copy)]
struct Eased { now: f32, to: f32, tc: f32 }
impl Eased {
    fn at(v: f32) -> Self { Eased { now: v, to: v, tc: 0.0 } }
    fn go(&mut self, to: f32, tc: f32) { (self.to, self.tc) = (to, tc) }
    /// a block later; before, and after
    fn on(&mut self, dt: f32) -> (f32, f32) {
        let was = self.now;
        self.now = if self.tc <= dt * 0.2 || (self.to - was).abs() < 1e-6 { self.to } else { was + (self.to - was) * (1.0 - (-dt / self.tc).exp()) };
        (was, self.now)
    }
}
#[derive(Clone, Copy)]
struct Place([Eased; 3]);
impl Place {
    fn at(p: [f32; 3]) -> Self { Place(p.map(Eased::at)) }
    fn go(&mut self, p: [f32; 3], tc: f32) { for (e, v) in self.0.iter_mut().zip(p) { e.go(v, tc) } }
    fn on(&mut self, dt: f32) -> [f32; 3] { self.0.each_mut().map(|e| e.on(dt).1) }
}

/// the browsers' lowpass (12 dB an octave; `q` in dB), one for each channel
struct Low { hz: Eased, q: f32, of: [f32; 5], made: f32, past: [[f32; 4]; 2] }
impl Low {
    fn new(hz: f32, q: f32) -> Self { Low { hz: Eased::at(hz), q, of: [1.0, 0.0, 0.0, 0.0, 0.0], made: 0.0, past: [[0.0; 4]; 2] } }
    fn on(&mut self, rate: f32) {
        let hz = self.hz.on(BLOCK as f32 / rate).1.clamp(10.0, rate * 0.49);
        if (hz - self.made).abs() < hz * 1e-4 { return }
        self.made = hz;
        let w = 2.0 * PI * hz / rate;
        let (a, c) = (w.sin() / (2.0 * 10f32.powf(self.q / 20.0)), w.cos());
        let k = 1.0 / (1.0 + a);
        self.of = [(1.0 - c) / 2.0 * k, (1.0 - c) * k, (1.0 - c) / 2.0 * k, -2.0 * c * k, (1.0 - a) * k];
    }
    fn run(&mut self, x: &mut [f32; BLOCK], ch: usize) {
        let ([b0, b1, b2, a1, a2], [mut x1, mut x2, mut y1, mut y2]) = (self.of, self.past[ch]);
        for v in x.iter_mut() { let y = b0 * *v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; (x2, x1, y2, y1) = (x1, *v, y1, y); *v = y }
        // (what has died away is nothing: numbers too small to hold are slow)
        self.past[ch] = [x1, x2, y1, y2].map(|v| if v.abs() < 1e-15 { 0.0 } else { v });
    }
}

struct Clip { rate: f32, all: [Vec<f32>; 2], two: bool }
struct Voice { clip: u32, round: bool, at: f64, gain: Eased, speed: Eased, family: usize, outside: bool, near: f32, place: Option<Place>, /** how loud on each side a block ago */ sides: Option<[f32; 4]>, dies: bool }

type Pair = [[f32; BLOCK]; 2];
const NONE: Pair = [[0.0; BLOCK]; 2];
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
fn unit(v: [f32; 3]) -> Option<[f32; 3]> { let l = dot(v, v).sqrt(); (l > 1e-6).then(|| v.map(|c| c / l)) }

struct Ear { at: Place, ahead: Place, up: Place, now: [[f32; 3]; 3] }
impl Ear {
    fn on(&mut self, dt: f32) { self.now = [self.at.on(dt), self.ahead.on(dt), self.up.on(dt)] }
    fn far(&self, p: [f32; 3]) -> f32 { let d = [0, 1, 2].map(|i| p[i] - self.now[0][i]); dot(d, d).sqrt() }
    /// the angle a sound comes from: -90 left, 0 ahead or behind, 90 right
    fn side(&self, p: [f32; 3]) -> f32 {
        let [at, f, u] = self.now;
        let (Some(to), Some(f)) = (unit([0, 1, 2].map(|i| p[i] - at[i])), unit(f)) else { return 0.0 };
        let Some(right) = unit(cross(f, u)) else { return 0.0 };
        let up = cross(right, f);
        let k = dot(to, up);
        let Some(flat) = unit([0, 1, 2].map(|i| to[i] - up[i] * k)) else { return 0.0 };
        dot(flat, right).clamp(-1.0, 1.0).asin().to_degrees()
    }
}
/// how much of the left and the right channel goes to the left, and of each to the right
fn pan(side: f32, two: bool) -> [f32; 4] {
    if !two { let x = (side + 90.0) / 180.0 * FRAC_PI_2; return [x.cos(), 0.0, x.sin(), 0.0] }
    if side <= 0.0 { let x = (side + 90.0) / 90.0 * FRAC_PI_2; [1.0, x.cos(), 0.0, x.sin()] } else { let x = side / 90.0 * FRAC_PI_2; [x.cos(), 0.0, x.sin(), 1.0] }
}
/// the loudness at `d` metres of what is at its full within `near`
fn away(d: f32, near: f32, falls: f32) -> f32 { near / (near + falls * (d.max(near) - near)) }

// The engine one is in (`@apex/enginesim`, voice.ts): two ways to the ears, one from where it is and one from all about,
// through the car's body, and between them by how near one is.
const ENGINE_NEAR: f32 = 2.5;
const ENGINE_FAR: f32 = 400.0;
const ENGINE_FALLS: f32 = 0.9;
const INSIDE: f32 = 1.6;
const OUTSIDE: f32 = 4.0;
const CABIN: f32 = 900.0;
const GLIDE: f32 = 0.05;
struct Engine { place: Option<Place>, body: Low, inner: Eased, outer: Eased, sides: Option<[f32; 4]> }

/// A jet (`game/audio/roar.ts`): noise through a filter that opens with the engine, and under it a rumble for the burner. What it
/// makes is kept (`past`), and is heard as long after as the way to the ears takes: so one that passes is heard behind where it is
/// seen, and falls in pitch as it goes by. (From one that is flown along with there is no such fall: the way stays as long as it is.)
struct Roar { body: Low, deep: Low, loud: [Eased; 2], dice: u32, on: bool, /** where it is from the ears and the way it faces, twice eased: a picture comes sixty times a second, and its steps would be a buzz */ rel: [Place; 2], nose: Place, inside: Eased, /** how fast it grows quieter with the way */ falls: f32, past: [Vec<f32>; 2], marks: Vec<Mark>, /** blocks made */ made: usize, heard: Heard, thin: [f32; 2], air: Low, wall: Low }
/// a block that was made: where the nozzles were from the ears, and how far one was behind them, 0 to 1
#[derive(Clone, Copy, Default)]
struct Mark { rel: [f32; 3], behind: f32 }
/// what was heard a block ago: samples since it was made, and how loud the two noises were on each side; none: nothing had come yet
type Heard = Option<(f64, [f32; 4])>;
/// blocks of it that are kept: 20 s, the way from 7 km off. (One that comes at 230 m/s and is heard at 600 m was 1800 m off then;
/// with 4 s it came out of nothing at 440 m.)
const KEPT: usize = 7500;
/// m/s
const SOUND: f32 = 343.0;
/// m from the nozzles that a jet is at its full loudness within: the camera that follows it is there
const ROAR_NEAR: f32 = 26.0;
/// what is left of the hiss and of the rumble right ahead of it, and Hz that the hiss begins at there and behind it
const AHEAD: [f32; 2] = [0.55, 0.2];
const THIN: [f32; 2] = [300.0, 20.0];
/// Hz that come through the canopy, and how much of the hiss and the rumble does
const CANOPY: f32 = 420.0;
const THROUGH: [f32; 2] = [0.42, 0.3];

/// what a menu says (`ui/uisound.ts`): a triangle that is there within 4 ms and dies away; `t`: s since it began, and less than nothing before that
struct Blip { hz: f32, t: f32, s: f32, loud: f32 }
/// that many at once
const BLIPS: usize = 12;
impl Blip {
    fn at(&self, t: f32) -> f32 {
        const UP: f32 = 0.004;
        if t <= 0.0 || t >= self.s || self.loud <= 0.0 { return 0.0 }
        let env = if t < UP { self.loud * t / UP } else { self.loud * (0.001 / self.loud).min(1.0).powf((t - UP) / (self.s - UP)) };
        let x = (t * self.hz + 0.25).fract();
        env * (1.0 - 4.0 * (x - 0.5).abs())
    }
}

pub struct Mixer {
    blips: Vec<Blip>,
    rate: f32, clips: HashMap<u32, Clip>, voices: Vec<(u32, Voice)>, ear: Ear, loud: [Eased; FAMILIES + 2], outside: [Low; FAMILIES], /** how much of what is outside is heard */ through: Eased, engine: Engine, roar: Roar, level: level::Level, /** the player's volume */ master: Eased,
    /// the loudest sample there has been, before it was held under 1, for whoever measures
    pub peak: f32,
}
impl Mixer {
    pub fn new(rate: f32) -> Self {
        Mixer {
            level: level::Level::new(rate), master: Eased::at(1.0), blips: vec![], rate, clips: HashMap::new(), voices: vec![], ear: Ear { at: Place::at([0.0; 3]), ahead: Place::at([0.0, 0.0, -1.0]), up: Place::at([0.0, 1.0, 0.0]), now: [[0.0; 3], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]] },
            loud: [Eased::at(1.0); FAMILIES + 2], outside: [0; FAMILIES].map(|_| Low::new(OPEN, 0.3)), through: Eased::at(1.0),
            engine: Engine { place: None, body: Low::new(OPEN, 1.0), inner: Eased::at(0.0), outer: Eased::at(0.0), sides: None },
            roar: Roar { body: Low::new(400.0, 0.8), deep: Low::new(75.0, 2.5), loud: [Eased::at(0.0); 2], dice: 0x9e37_79b9, on: false, rel: [Place::at([0.0; 3]); 2], nose: Place::at([0.0; 3]), inside: Eased::at(0.0), falls: 1.0, past: [vec![], vec![]], marks: vec![], made: 0, heard: None, thin: [0.0; 2], air: Low::new(OPEN, 0.0), wall: Low::new(CANOPY, 0.0) }, peak: 0.0,
        }
    }
    pub fn rate(&self) -> f32 { self.rate }
    pub fn voices(&self) -> usize { self.voices.len() }
    /// `all`: one channel after the other
    pub fn clip(&mut self, id: u32, rate: f32, channels: usize, all: &[f32]) {
        let n = all.len() / channels.max(1);
        let two = channels > 1;
        // (one more at the end, which is the first again: a loop is read across its seam)
        let of = |c: usize| { let mut v = all[c * n..(c + 1) * n].to_vec(); v.push(v.first().copied().unwrap_or(0.0)); v };
        if n > 0 { self.clips.insert(id, Clip { rate, all: [of(0), if two { of(1) } else { vec![] }], two }); }
    }
    /// orders, one after another: which, and its numbers
    pub fn take(&mut self, mut v: &[f32]) {
        while let [o, rest @ ..] = v {
            let n = order::takes(*o as u32);
            if n == 0 || rest.len() < n { return }
            self.obey(*o as u32, &rest[..n]);
            v = &rest[n..];
        }
    }
    fn obey(&mut self, o: u32, a: &[f32]) {
        let three = |i: usize| [a[i], a[i + 1], a[i + 2]];
        match o {
            order::EAR => {
                let far = self.ear.far(three(0)) > 40.0;
                for (p, i) in [(&mut self.ear.at, 0), (&mut self.ear.ahead, 3), (&mut self.ear.up, 6)] { if far { *p = Place::at(three(i)) } else { p.go(three(i), 0.02) } }
            }
            order::LOUD => if let Some(e) = self.loud.get_mut(a[0] as usize) { e.go(a[1], a[2]) },
            order::MUFFLE => { for l in &mut self.outside { l.hz.go(a[0], 0.12) } self.through.go(a[1], 0.12) }
            order::START => {
                let id = a[0] as u32;
                let Some(c) = self.clips.get(&(a[1] as u32)) else { return };
                self.voices.retain(|v| v.0 != id);
                let v = Voice { clip: a[1] as u32, round: a[2] > 0.5, at: f64::from(a[3].clamp(0.0, 0.999)) * (c.all[0].len() - 1) as f64, gain: Eased::at(a[4]), speed: Eased::at(a[5].max(0.05)), family: (a[6] as usize).min(FAMILIES - 1), outside: a[7] > 0.5, near: a[8].max(0.5), place: (a[9] > 0.5).then(|| Place::at(three(10))), sides: None, dies: false };
                self.voices.push((id, v));
            }
            order::SET => if let Some((_, v)) = self.voices.iter_mut().find(|v| v.0 == a[0] as u32) {
                v.gain.go(a[1], a[2]);
                v.speed.go(a[3].max(0.05), a[4]);
                if a[5] > 0.5 { match &mut v.place { Some(p) => p.go(three(6), 0.01), p => *p = Some(Place::at(three(6))) } }
            },
            order::STOP => if let Some((_, v)) = self.voices.iter_mut().find(|v| v.0 == a[0] as u32) { v.gain.go(0.0, a[1]); v.dies = true },
            order::ENGINE => if a[0] > 0.5 { match &mut self.engine.place { Some(p) => p.go(three(1), GLIDE), p => *p = Some(Place::at(three(1))) } } else { self.engine.place = None },
            order::ROAR => {
                let r = &mut self.roar;
                if a[0] < 0.5 { for l in &mut r.loud { l.go(0.0, 0.1) } return }
                let (rel, nose, inside) = (three(7), three(10), f32::from(u8::from(a[6] > 0.5)));
                if !r.on {
                    // (nothing of the one before it is still on its way)
                    r.past = [(); 2].map(|_| vec![0.0; KEPT * BLOCK]);
                    r.marks.clear(); r.marks.resize(KEPT, Mark::default());
                    (r.made, r.heard, r.rel, r.nose, r.inside) = (0, None, [Place::at(rel); 2], Place::at(nose), Eased::at(inside));
                }
                r.on = true;
                // (a cut to another camera, and not a way that was gone)
                if dot(rel, rel).sqrt() < 60.0 && r.inside.to != inside { r.rel = [Place::at(rel); 2] }
                r.rel[0].go(rel, 0.04); r.nose.go(nose, 0.04); r.inside.go(inside, 0.05); r.falls = a[13].clamp(0.05, 2.0);
                r.body.hz.go(a[1], 0.2); r.deep.hz.go(a[2], 0.2);
                r.loud[0].go(a[3], 0.15); r.loud[1].go(a[4], a[5]);
            }
            order::BLIP => if self.blips.len() < BLIPS { self.blips.push(Blip { hz: a[0].clamp(20.0, 8000.0), t: -a[1].max(0.0), s: a[2].clamp(0.01, 2.0), loud: a[3].clamp(0.0, 1.0) }) },
            order::LEVEL => {
                self.master.go(a[0], a[1]);
                self.level.curve = (a[2] as usize).checked_sub(1).map(|n| level::RANGES[n.min(2)])
            }
            order::DROP => { let c = a[0] as u32; self.clips.remove(&c); self.voices.retain(|v| v.1.clip != c) }
            _ => {}
        }
    }
    /// The next block. `engine`: what the simulator has made for it, or nothing.
    pub fn block(&mut self, engine: Option<&[f32; BLOCK]>, out: &mut Pair) {
        let dt = BLOCK as f32 / self.rate;
        self.ear.on(dt);
        let (mut outer, mut inner) = ([NONE; FAMILIES], [NONE; FAMILIES]);
        let Mixer { voices, clips, ear, rate, .. } = self;
        voices.retain_mut(|(_, v)| clips.get(&v.clip).is_some_and(|c| v.add(c, ear, *rate, if v.outside { &mut outer[v.family] } else { &mut inner[v.family] })));
        let mut sum = NONE;
        let all = self.loud.each_mut().map(|e| e.on(dt));
        let through = self.through.on(dt);
        for f in 0..FAMILIES {
            let low = &mut self.outside[f];
            low.on(self.rate);
            // (wide open it takes away nothing that anybody hears)
            for c in 0..2 { if low.made < OPEN * 0.97 { low.run(&mut outer[f][c], c) } }
        }
        if self.roar.on { self.roar(&mut inner[2], dt) }
        for (f, (a, b)) in all[1..=FAMILIES].iter().enumerate() { for c in 0..2 { for i in 0..BLOCK {
            let s = i as f32 / BLOCK as f32;
            sum[c][i] += (outer[f][c][i] * (through.0 + (through.1 - through.0) * s) + inner[f][c][i]) * (a + (b - a) * s);
        } } }
        let (a, b) = all[0];
        for x in &mut sum { for (i, v) in x.iter_mut().enumerate() { *v *= a + (b - a) * i as f32 / BLOCK as f32 } }
        if let Some(e) = engine { self.engine(e, &mut sum, all[FAMILIES + 1], dt) }
        // (the volume is behind the curve, which would else undo it)
        self.level.even(&mut sum);
        let (a, b) = self.master.on(dt);
        for x in &mut sum { for (i, v) in x.iter_mut().enumerate() { *v *= a + (b - a) * i as f32 / BLOCK as f32 } }
        for b in &mut self.blips {
            for i in 0..BLOCK { let v = b.at(b.t + i as f32 / self.rate); sum[0][i] += v; sum[1][i] += v }
            b.t += dt
        }
        self.blips.retain(|b| b.t < b.s);
        for v in sum.iter().flatten() { self.peak = self.peak.max(v.abs()) }
        if self.level.curve.is_some() { self.level.hold(&sum, out) } else { for c in 0..2 { for i in 0..BLOCK { out[c][i] = held(sum[c][i]) } } }
    }
    fn engine(&mut self, x: &[f32; BLOCK], out: &mut Pair, (a, b): (f32, f32), dt: f32) {
        let e = &mut self.engine;
        let Some(p) = &mut e.place else { return };
        let at = p.on(dt);
        let d = self.ear.far(at);
        let t = ((OUTSIDE - d) / (OUTSIDE - INSIDE)).clamp(0.0, 1.0);
        let (inside, far) = (t * t * (3.0 - 2.0 * t), away(d.min(ENGINE_FAR), ENGINE_NEAR, ENGINE_FALLS));
        // (a sound from all about is copied to both sides, and one from ahead is shared between them)
        e.inner.go(inside * far * FRAC_1_SQRT_2, GLIDE);
        e.outer.go(1.0 - inside, GLIDE);
        e.body.hz.go(CABIN + (OPEN - CABIN) * (1.0 - inside), GLIDE);
        e.body.on(self.rate);
        let mut cabin = *x;
        e.body.run(&mut cabin, 0);
        let (i, o) = (e.inner.on(dt), e.outer.on(dt));
        let to = pan(self.ear.side(at), false).map(|g| g * far * o.1);
        let was = e.sides.replace(to).unwrap_or(to);
        for k in 0..BLOCK {
            let s = k as f32 / BLOCK as f32;
            let (l, c) = (a + (b - a) * s, cabin[k] * (i.0 + (i.1 - i.0) * s));
            out[0][k] += (x[k] * (was[0] + (to[0] - was[0]) * s) + c) * l;
            out[1][k] += (x[k] * (was[2] + (to[2] - was[2]) * s) + c) * l;
        }
    }
    fn roar(&mut self, out: &mut Pair, dt: f32) {
        let r = &mut self.roar;
        let mut a = [0.0; BLOCK];
        for v in &mut a { r.dice ^= r.dice << 13; r.dice ^= r.dice >> 17; r.dice ^= r.dice << 5; *v = r.dice as f32 / 2_147_483_648.0 - 1.0 }
        let mut b = a;
        r.body.on(self.rate); r.deep.on(self.rate);
        r.body.run(&mut a, 0); r.deep.run(&mut b, 0);
        let [p, q] = r.loud.each_mut().map(|l| l.on(dt));
        for i in 0..BLOCK { let s = i as f32 / BLOCK as f32; a[i] *= p.0 + (p.1 - p.0) * s; b[i] *= q.0 + (q.1 - q.0) * s }
        // it is made, where it is now
        let half = r.rel[0].on(dt);
        r.rel[1].go(half, 0.04);
        let (rel, nose) = (r.rel[1].on(dt), r.nose.on(dt));
        let k = r.made % KEPT;
        r.past[0][k * BLOCK..(k + 1) * BLOCK].copy_from_slice(&a);
        r.past[1][k * BLOCK..(k + 1) * BLOCK].copy_from_slice(&b);
        // (from the nozzles to the ears against its nose: 1 ahead of it)
        let ahead = unit(rel).zip(unit(nose)).map_or(-1.0, |(r, n)| -dot(r, n));
        r.marks[k] = Mark { rel, behind: 0.5 - 0.5 * ahead };
        r.made += 1;
        let cabin = r.inside.on(dt);
        // What comes in now is the last that had the time to. Of one that is faster than its sound nothing has, until it is past.
        let (all, long) = (r.made.min(KEPT - 2), BLOCK as f32);
        let mut now: Heard = None;
        let mut after: Option<f64> = None;
        let mut mark = Mark::default();
        for i in 0..all {
            let m = r.marks[(r.made - 1 - i) % KEPT];
            // how much too early it would be here, in samples
            let late = f64::from(dot(m.rel, m.rel)).sqrt() / f64::from(SOUND) * f64::from(self.rate) - (i * BLOCK) as f64;
            if late <= 0.0 {
                // (between this block and the one after it)
                let t = after.map_or(0.0, |l| l / (l - late));
                let lag = after.map_or(0.0, |_| (i as f64 - 1.0 + t) * BLOCK as f64);
                mark = m;
                now = Some((lag, [0.0; 4]));
                break
            }
            after = Some(late);
        }
        if let Some((lag, sides)) = &mut now {
            // (as loud as from where it is seen: from where it was when this was made, one that comes would be half as loud again
            // as far off, and one that goes twice as loud, and nothing would be heard of it until it is there)
            let d = dot(rel, rel).sqrt();
            let end = ((((KEPT - 2) * BLOCK) as f64 - *lag) as f32 / (0.5 * self.rate)).clamp(0.0, 1.0);
            let far = away(d, ROAR_NEAR, r.falls) * end * (1.0 - cabin.1);
            let from = [0, 1, 2].map(|i| self.ear.now[0][i] + mark.rel[i]);
            let [l, _, g, _] = pan(self.ear.side(from), false).map(|v| v * std::f32::consts::SQRT_2);
            let much = [0, 1].map(|i| (AHEAD[i] + (1.0 - AHEAD[i]) * mark.behind) * far);
            *sides = [l * much[0], g * much[0], l * much[1], g * much[1]];
            r.air.hz.go(8000.0 / (1.0 + d / 60.0), 0.05);
        }
        r.air.on(self.rate);
        let cut = 1.0 - (-2.0 * PI * THIN[0] * (THIN[1] / THIN[0]).powf(mark.behind) / self.rate).exp();
        let (was, silent) = (r.heard, |h: Heard| h.map(|h| (h.0, [0.0; 4])));
        // The same way as a block ago, a little longer or shorter; or another one altogether, and the two fade into each other.
        let near = was.zip(now).is_some_and(|(w, n)| (n.0 - w.0).abs() < BLOCK as f64 * 0.9);
        let ways = if near { [was.zip(now), None] } else { [was.zip(silent(was)), silent(now).zip(now)] };
        let mut heard = NONE;
        let size = (KEPT * BLOCK) as f64;
        for (x, y) in ways.into_iter().flatten() {
            for i in 0..BLOCK {
                let s = i as f32 / long;
                // (a way that ends or begins here is as long as it is)
                let at = ((r.made - 1) % KEPT * BLOCK + i) as f64 - (x.0 + (y.0 - x.0) * f64::from(s + 1.0 / long)).max(0.0);
                let at = if at < 0.0 { at + size } else { at };
                let (j, t) = (at as usize, at.fract() as f32);
                let read = |v: &[f32]| { let (p, q) = (v[j % v.len()], v[(j + 1) % v.len()]); p + (q - p) * t };
                let (hiss, rumble) = (read(&r.past[0]), read(&r.past[1]));
                let g = |k: usize| x.1[k] + (y.1[k] - x.1[k]) * s;
                heard[0][i] += hiss * g(0); heard[1][i] += hiss * g(1);
                // (the rumble goes round the filter that thins the hiss)
                out[0][i] += rumble * g(2); out[1][i] += rumble * g(3);
            }
        }
        r.heard = now;
        for (h, thin) in heard.iter_mut().zip(&mut r.thin) { for v in h { *thin += (*v - *thin) * cut; *v -= *thin } }
        for c in 0..2 { r.air.run(&mut heard[c], c); for i in 0..BLOCK { out[c][i] += heard[c][i] } }
        // and what comes through the canopy, from all about and at once
        if cabin.0 > 0.0 || cabin.1 > 0.0 {
            r.wall.on(self.rate);
            for i in 0..BLOCK { a[i] = a[i] * THROUGH[0] + b[i] * THROUGH[1] }
            r.wall.run(&mut a, 0);
            for i in 0..BLOCK { let v = a[i] * (cabin.0 + (cabin.1 - cabin.0) * i as f32 / long); out[0][i] += v; out[1][i] += v }
        }
        r.on = p.1 + q.1 > 1e-4 || r.loud[0].to > 0.0;
    }
}
impl Voice {
    /// adds a block of it; false when it is over
    fn add(&mut self, c: &Clip, ear: &Ear, rate: f32, out: &mut Pair) -> bool {
        let dt = BLOCK as f32 / rate;
        let (g, s) = (self.gain.on(dt), self.speed.on(dt));
        let mut to = match &mut self.place { Some(p) => { let at = p.on(dt); let k = away(ear.far(at), self.near, 1.0); pan(ear.side(at), c.two).map(|v| v * k) } None if c.two => [1.0, 0.0, 0.0, 1.0], None => [1.0, 0.0, 1.0, 0.0] };
        for v in &mut to { *v *= g.1 }
        let was = self.sides.replace(to).unwrap_or(to);
        let n = c.all[0].len() - 1;
        let step = f64::from(c.rate / rate);
        if g.0 <= 0.0 && g.1 <= 0.0 {
            // silent: it goes on all the same, and costs nothing
            self.at += step * f64::from(s.1) * BLOCK as f64;
            if self.at >= n as f64 { if !self.round { return false } self.at %= n as f64 }
            return !self.dies
        }
        for i in 0..BLOCK {
            let k = i as f32 / BLOCK as f32;
            let (j, t) = (self.at as usize, self.at.fract() as f32);
            let read = |v: &[f32]| v[j] + (v[j + 1] - v[j]) * t;
            let side = |q: usize| was[q] + (to[q] - was[q]) * k;
            let l = read(&c.all[0]);
            out[0][i] += l * side(0);
            out[1][i] += l * side(2);
            if c.two { let r = read(&c.all[1]); out[0][i] += r * side(1); out[1][i] += r * side(3) }
            self.at += step * f64::from(s.0 + (s.1 - s.0) * k);
            if self.at >= n as f64 { if !self.round { return false } self.at %= n as f64 }
        }
        !(self.dies && g.1 < 1e-4)
    }
}
/// as it is up to 0.8, and never over 1: many things at once do not crackle
fn held(v: f32) -> f32 { let a = v.abs(); if a <= 0.8 { v } else { v.signum() * (0.8 + 0.2 * ((a - 0.8) / 0.2).tanh()) } }

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(hz: f32, n: usize) -> Vec<f32> { (0..n).map(|i| (i as f32 * hz * 2.0 * PI / 48_000.0).sin() * 0.5).collect() }
    fn loud(m: &mut Mixer, blocks: usize) -> [f32; 2] {
        let (mut s, mut o) = ([0.0; 2], NONE);
        for _ in 0..blocks { m.block(None, &mut o); for c in 0..2 { s[c] += o[c].iter().map(|v| v * v).sum::<f32>() } }
        s.map(|v| (v / (blocks * BLOCK) as f32).sqrt())
    }
    fn start(voice: f32, round: f32, near: f32, at: [f32; 3]) -> Vec<f32> { vec![order::START as f32, voice, 7.0, round, 0.0, 1.0, 1.0, 0.0, 1.0, near, 1.0, at[0], at[1], at[2]] }
    #[test]
    fn a_sound_is_where_it_is() {
        let mut m = Mixer::new(48_000.0);
        m.clip(7, 48_000.0, 1, &tone(480.0, 4800));
        // to the right, ten metres off, full within ten
        m.take(&start(1.0, 1.0, 10.0, [10.0, 0.0, 0.0]));
        let [l, r] = loud(&mut m, 40);
        assert!(l < 1e-3 && (r - 0.3535).abs() < 2e-3, "{l} {r}");
        // turned round it is on the left, and four times as far a quarter as loud
        m.take(&[order::EAR as f32, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 1.0, 0.0, order::SET as f32, 1.0, 1.0, 0.0, 1.0, 0.0, 1.0, 40.0, 0.0, 0.0]);
        loud(&mut m, 200);
        let [l, r] = loud(&mut m, 40);
        assert!(r < 1e-3 && (l - 0.3535 / 4.0).abs() < 2e-3, "{l} {r}");
        // ahead: the same on both sides, 3 dB down
        m.take(&[order::SET as f32, 1.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.0, 10.0]);
        loud(&mut m, 200);
        let [l, r] = loud(&mut m, 40);
        assert!((l - r).abs() < 1e-3 && (l - 0.25).abs() < 2e-3, "{l} {r}");
        m.take(&[order::STOP as f32, 1.0, 0.01]);
        loud(&mut m, 60);
        assert_eq!(m.voices(), 0);
    }
    #[test]
    fn once_is_once_and_a_wall_takes_the_top() {
        let mut m = Mixer::new(48_000.0);
        m.clip(7, 48_000.0, 1, &tone(6000.0, 4800));
        m.take(&start(1.0, 0.0, 10.0, [0.0, 0.0, -1.0]));
        loud(&mut m, 39);
        assert_eq!(m.voices(), 0);
        m.take(&start(1.0, 1.0, 10.0, [0.0, 0.0, -1.0]));
        let open = loud(&mut m, 40)[0];
        m.take(&[order::MUFFLE as f32, 1400.0, 1.0]);
        loud(&mut m, 400);
        let shut = loud(&mut m, 40)[0];
        assert!(shut < open * 0.1, "{open} {shut}");
    }
    #[test]
    fn a_blip_is_heard_though_all_else_is_hushed() {
        let mut m = Mixer::new(48_000.0);
        m.take(&[order::LOUD as f32, 0.0, 0.0, 0.0, order::BLIP as f32, 880.0, 0.0, 0.035, 0.2]);
        let [l, r] = loud(&mut m, 5);
        assert!(l == r && l > 0.02 && m.peak <= 0.2 && m.peak > 0.1, "{l} {}", m.peak);
        assert_eq!(loud(&mut m, 40)[0] > 0.0, true);
        assert_eq!((loud(&mut m, 10)[0], m.blips.len()), (0.0, 0));
        // one that is to come later is not there yet
        m.take(&[order::BLIP as f32, 440.0, 0.1, 0.1, 0.2]);
        assert!(loud(&mut m, 30)[0] == 0.0 && loud(&mut m, 20)[0] > 0.01);
        // 880 Hz: as many times through nothing as a tone of that has
        let (mut o, mut v) = (NONE, vec![]);
        m.blips.clear();
        m.take(&[order::BLIP as f32, 880.0, 0.0, 1.0, 0.5]);
        for _ in 0..75 { m.block(None, &mut o); v.extend_from_slice(&o[0]) }
        let n = v.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count();
        assert!((174..=177).contains(&n), "{n}");
    }
    /// a jet `x` m to the east and `z` south of the ears, that faces north
    fn roar(x: f32, z: f32, inside: bool, lit: bool) -> Vec<f32> { vec![order::ROAR as f32, 1.0, 900.0, 75.0, 1.5, if lit { 3.75 } else { 0.6 }, 0.08, f32::from(u8::from(inside)), x, 0.0, z, 0.0, 0.0, -1.0, 0.6] }
    fn db(v: [f32; 2]) -> f32 { 10.0 * ((v[0] * v[0] + v[1] * v[1]) / 2.0).max(1e-12).log10() }
    #[test]
    fn a_jet_is_loudest_from_behind_and_dull_from_within() {
        let of = |x: f32, z: f32, inside: bool| { let mut m = Mixer::new(48_000.0); m.take(&roar(x, z, inside, false)); loud(&mut m, 500); db(loud(&mut m, 500)) };
        let (behind, beside, ahead, far, within) = (of(0.0, -26.0, false), of(26.0, 0.0, false), of(0.0, 26.0, false), of(0.0, -208.0, false), of(0.0, 11.0, true));
        println!("behind {behind:.1}, beside {beside:.1}, ahead {ahead:.1}, eight times as far {far:.1}, within {within:.1} dB");
        assert!(behind > beside + 1.5 && beside > ahead + 2.0 && behind > within + 5.0);
        assert!((10.0..20.0).contains(&(behind - far)));
    }
    #[test]
    fn a_jet_that_passes_is_heard_late_and_falls_in_pitch() {
        for v in [170.0f32, 400.0] {
            let mut m = Mixer::new(48_000.0);
            // 80 m to the east, from 5 s south of the ears to 5 s north; sixty pictures a second
            let (mut o, mut all, mut owed) = (NONE, vec![], 0.0);
            for i in 0..600 {
                m.take(&roar(80.0, v * 5.0 - v * i as f32 / 60.0, false, false));
                owed += 800.0;
                while owed >= BLOCK as f32 { owed -= BLOCK as f32; m.block(None, &mut o); all.extend((0..BLOCK).map(|k| (o[0][k] + o[1][k]) * 0.5)) }
            }
            // each tenth of a second: how loud it is, and how often it goes through nothing, which goes with its pitch
            let of: Vec<(f32, usize)> = all.chunks_exact(4800).map(|c| ((c.iter().map(|v| v * v).sum::<f32>() / 4800.0).sqrt(), c.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count())).collect();
            let most = (0..of.len()).max_by(|a, b| of[*a].0.total_cmp(&of[*b].0)).unwrap();
            let pitch = |r: std::ops::Range<usize>| of[r.clone()].iter().map(|v| v.1).sum::<usize>() as f32 / r.len() as f32 * 10.0;
            let (before, after) = (pitch(most - 6..most - 2), pitch(most + 5..most + 15));
            println!("{v} m/s: loudest {:.1} s after it is nearest, {before:.0} and then {after:.0} times a second; before it {:.4}, at most {:.4}, 2 s later {:.4}", most as f32 / 10.0 + 0.05 - 5.0, of[most - 6].0, of[most].0, of[most + 20].0);
            assert!((51..60).contains(&most), "{most}");
            // (it is twice eased, a tenth of a second)
            if v < SOUND { assert!(after < before * 0.75, "{before} {after}") } else { assert!(of[44].0 < of[most].0 * 0.02, "{} {}", of[44].0, of[most].0) }
        }
    }
    #[test]
    fn a_jet_one_flies_along_with_does_not_waver() {
        let mut m = Mixer::new(48_000.0);
        m.take(&roar(0.0, -26.0, false, true));
        loud(&mut m, 700);
        let each: Vec<f32> = (0..12).map(|_| db(loud(&mut m, 180))).collect();
        assert!(each.iter().all(|v| (v - each[0]).abs() < 1.5), "{each:?}");
        // out: it dies away
        m.take(&[order::ROAR as f32, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
        loud(&mut m, 700);
        assert!(!m.roar.on && loud(&mut m, 10)[0] < 1e-4);
    }
    #[test]
    fn an_order_cut_short_is_no_order() { let mut m = Mixer::new(48_000.0); m.take(&[4.0, 1.0]); m.take(&[99.0, 1.0]); assert_eq!(m.voices(), 0); assert!(held(9.0) <= 1.0) }
}
