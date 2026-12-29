//! Playing the bank (`game/audio/sfx.ts` and `voices.ts`): who may be heard, and the orders for the mixer. It never waits:
//! a clip that is not here yet is asked for (`asks`), and whoever has files answers with `came`.
use crate::bank::{family, Bank, Clip, Family, Own};
use piedmont_core::Long;
use piedmont_mixer::order;
use piedmont_tune::{Row, Tuned};
use std::{collections::HashMap, sync::Arc};

/// that many sounds that are heard once, and that many loops, at a time
const VOICES: usize = 28;
const LOOPS: usize = 28;
/// for the ones that fade because another took their place
const SPARE: usize = 6;
/// the bus of all of them (`tuning.ts`)
const MASTER: f64 = 0.25;
/// m a sound is at full loudness within, unless it says so itself
pub const NEAR: f64 = 10.0;
/// bytes of clips that are held (`SFX_MEMORY_MB`)
const HELD: usize = 60_000_000;
/// The clips that were set by measuring are 8 dB under where they belong beside the recorded ones.
pub const MEASURED: f32 = 2.5;
/// under this nobody hears it, and it is not started
const INAUDIBLE: f64 = 0.004;

/// who gives way when there are too many: a wreck is never cut off by a footstep
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Rank { Step = 1, Ambient, Normal, Loud, Mine }
pub type At = [f64; 3];
/// how something is heard once
#[derive(Clone)]
pub struct Play { /** no place: it is the player's own */ pub at: Option<At>, pub gain: f64, pub rate: f64, /** a little higher or lower each time, by at most this share */ pub vary: f64, pub near: f64, pub rank: Option<Rank>, pub own: Own }
impl Default for Play { fn default() -> Self { Play { at: None, gain: 1.0, rate: 1.0, vary: 0.06, near: NEAR, rank: None, own: None } } }
impl Play { pub fn at(at: At, gain: f64) -> Self { Play { at: Some(at), gain, ..Default::default() } } }

/// the loudness at the ear of what is at its full within `near`
fn at_ear(gain: f64, d: f64, near: f64) -> f64 { if d <= near { gain } else { gain * near / d } }
/// the share of level `i` of `n` in a mix at `t`: neighbours fade into each other
pub fn share(i: usize, n: usize, t: f64) -> f64 { if n <= 1 { return 1.0 } let d = (t * (n - 1) as f64 - i as f64).abs(); if d >= 1.0 { 0.0 } else { (d * std::f64::consts::FRAC_PI_2).cos() } }

#[derive(Clone, Copy, Debug, Default)]
struct Voice { till: f64, rank: i32, loud: f64, since: f64, clip: u32 }
/// The voice a new sound gets: a free one while there is room; else the least of those that sound, if this one is worth more.
fn give(v: &[Voice], rank: i32, loud: f64, now: f64) -> Option<usize> {
    let (mut free, mut busy, mut least, mut worth) = (None, 0, None, f64::INFINITY);
    for (i, q) in v.iter().enumerate() {
        if q.till <= now { free = free.or(Some(i)); continue }
        busy += 1;
        let w = f64::from(q.rank) * 10.0 + q.loud / (1.0 + (now - q.since).max(0.0));
        if w < worth { (worth, least) = (w, Some(i)) }
    }
    if busy < VOICES { free } else if f64::from(rank) * 10.0 + loud > worth { least } else { None }
}

enum State { Asked, Here, Bad }
struct Held { id: u32, state: State, bytes: usize, used: f64, users: u32, s: f64 }

/// a loop one keeps a hand on
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Hand(usize);
#[derive(Clone, Copy)]
pub struct Loops { pub near: f64, /** s of silence after which it is let go */ pub linger: f64, /** s it takes to come most of the way to a new loudness */ pub ease: f64, /** it is heard in the car itself */ pub inside: bool }
impl Default for Loops { fn default() -> Self { Loops { near: NEAR, linger: 3.0, ease: 0.05, inside: false } } }
struct Round { slot: &'static str, own: Own, o: Loops, loud: f64, heard: f64, open: bool, rate: f64, at: Option<At>, waits: Vec<Clip>, on: Vec<(u32, u32, f64)> }

pub struct Sfx {
    pub bank: Option<Bank>,
    /// orders for the mixer since they were last taken
    pub out: Vec<f32>,
    /// the clips that are wanted: a number for each, and its file. `came` answers
    pub asks: Vec<(u32, Clip)>,
    ear: At, pub now: f64, next: u32, clips: HashMap<Arc<str>, Held>, voices: Vec<Voice>, late: Vec<(f64, f64, Arc<str>, Play, Family)>, rounds: Vec<Option<Round>>, luck: u32, swept: f64, quiet: bool, muffled: f64, volume: [f64; 6], volumes: Volumes, /** how far all of it carries, against how far it should */ carry: f64,
    pub played: u32, pub bad: u32,
}
/// how loud each is, 0 to 1 (Settings, Audio): all, all but the engine, the four families, and the engine
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Volumes { pub all: f64, pub effects: f64, pub families: [f64; 4], pub engine: f64, pub mute: bool }
impl Default for Volumes { fn default() -> Self { Volumes { all: 0.8, effects: 0.7, families: [1.0; 4], engine: 1.0, mute: false } } }

const fn row(key: &'static str, name: &'static str, help: &'static str) -> Row { Row { key, name, unit: "x", range: [0.0, 3.0, 0.05], base: 1.0, help, scene: "heard" } }
/// (all, the engine and the effects are in the menu)
const ROWS: &[Row] = &[
    row("world", "Loudness: the world", "Steps, animals, doors, water, a town."),
    row("weather", "Loudness: the weather", "Rain, wind and thunder."),
    row("vehicles", "Loudness: vehicles", "Tyres, crashes, horns and cars that pass. The engine has its own in the menu."),
    row("weapons", "Loudness: weapons", "Guns, missiles and what they hit."),
    Row { range: [0.2, 4.0, 0.1], ..row("carry", "How far sounds carry", "Against how far each should. One that goes on all the time has it from when it next begins.") },
];
impl Sfx {
    fn number(&mut self, key: &str) -> Option<&mut f64> { let f = &mut self.volumes.families; Some(match key { "world" => &mut f[0], "weather" => &mut f[1], "vehicles" => &mut f[2], "weapons" => &mut f[3], "carry" => &mut self.carry, _ => return None }) }
}
impl Tuned for Sfx {
    fn id(&self) -> &'static str { "sound" }
    fn title(&self) -> &'static str { "Sound" }
    fn rows(&self) -> &'static [Row] { ROWS }
    fn get(&self, key: &str) -> Option<f64> { let f = &self.volumes.families; Some(match key { "world" => f[0], "weather" => f[1], "vehicles" => f[2], "weapons" => f[3], "carry" => self.carry, _ => return None }) }
    fn set(&mut self, key: &str, v: f64) { if let Some(n) = self.number(key) { *n = v; if key != "carry" { self.volumes(self.volumes) } } }
}

impl Default for Sfx { fn default() -> Self { Self::new() } }
impl Sfx {
    pub fn new() -> Self {
        let mut s = Sfx { bank: None, out: vec![], asks: vec![], ear: [0.0; 3], now: 0.0, next: (VOICES + SPARE) as u32, clips: HashMap::new(), voices: vec![Voice::default(); VOICES + SPARE], late: vec![], rounds: vec![], luck: 0x2545_f491, swept: 0.0, quiet: false, muffled: 0.0, volume: [1.0; 6], volumes: Volumes::default(), carry: 1.0, played: 0, bad: 0 };
        s.volumes(Volumes::default());
        s
    }
    pub fn chance(&mut self) -> f64 { let l = &mut self.luck; *l ^= *l << 13; *l ^= *l >> 17; *l ^= *l << 5; f64::from(*l) / 4_294_967_296.0 }
    fn say(&mut self, o: u32, v: &[f64]) { debug_assert_eq!(order::takes(o), v.len()); self.out.push(o as f32); self.out.extend(v.iter().map(|v| *v as f32)) }
    pub fn volumes(&mut self, v: Volumes) {
        self.volumes = v;
        let on = f64::from(u8::from(!v.mute)) * v.all;
        // (as the web game's `sfxGain` and `engineGain` have it)
        self.volume = [on * v.effects * MASTER, v.families[0], v.families[1], v.families[2], v.families[3], on * v.engine * 0.9];
        for i in 0..6 { let l = if self.quiet && (i == 0 || i == 5) { 0.0 } else { self.volume[i] }; self.say(order::LOUD, &[i as f64, l, 0.03]) }
    }
    /// nobody is to hear anything: the window is behind another one, or the game stands still
    pub fn hush(&mut self, on: bool) {
        if on == self.quiet { return }
        self.quiet = on;
        for i in [0, 5] { let l = if on { 0.0 } else { self.volume[i] }; self.say(order::LOUD, &[i as f64, l, 0.027]) }
    }
    /// 0 in the open to 1 in a car with its windows shut
    pub fn muffle(&mut self, k: f64) { if (k - self.muffled).abs() < 0.01 { return } self.muffled = k; self.say(order::MUFFLE, &[20_000.0 * (1400.0f64 / 20_000.0).powf(k)]) }
    /// once a picture: where the ears are, the way they face, and up
    pub fn listen(&mut self, dt: f64, ear: At, ahead: At, up: At) {
        self.now += dt;
        self.ear = ear;
        self.say(order::EAR, &[ear[0], ear[1], ear[2], ahead[0], ahead[1], ahead[2], up[0], up[1], up[2]]);
        if self.now - self.swept > 0.5 { self.sweep() }
    }
    fn far(&self, at: At) -> f64 { (at[0] - self.ear[0]).long(at[1] - self.ear[1]).long(at[2] - self.ear[2]) }
    fn clip(&mut self, c: &Clip) -> bool {
        let (now, next) = (self.now, &mut self.next);
        let h = self.clips.entry(c.file.clone()).or_insert_with(|| { *next += 1; self.asks.push((*next, c.clone())); Held { id: *next, state: State::Asked, bytes: 0, used: now, users: 0, s: c.s } });
        h.used = now;
        matches!(h.state, State::Here)
    }
    /// A clip is with the mixer: how many bytes it has there, and seconds. None: it cannot be had, and is silent from now on.
    pub fn came(&mut self, id: u32, what: Option<(usize, f64)>) {
        let Some((file, h)) = self.clips.iter_mut().find(|h| h.1.id == id) else { return };
        match what { Some((b, s)) => { h.state = State::Here; h.bytes = b; h.s = s } None => { h.state = State::Bad; self.bad += 1 } }
        let (file, now) = (file.clone(), self.now);
        // a gunshot a moment late is fine; a crash half a second after the crash is not
        let late = std::mem::take(&mut self.late);
        for (asked, rate, f, p, fam) in late { if f != file { if now - asked < 0.4 { self.late.push((asked, rate, f, p, fam)) } } else if now - asked < 0.4 && what.is_some() { self.start(&f, rate, &p, fam); } }
    }
    /// one clip of a slot, now; false when nothing of it will be heard
    pub fn play(&mut self, slot: &str, p: Play) -> bool {
        let fam = family(slot);
        if self.quiet || self.loudness(&p, fam) < INAUDIBLE { return false }
        let mut luck = self.luck;
        let mut rnd = || { luck ^= luck << 13; luck ^= luck >> 17; luck ^= luck << 5; f64::from(luck) / 4_294_967_296.0 };
        let c = self.bank.as_mut().and_then(|b| b.pick(slot, &p.own, &mut rnd));
        self.luck = luck;
        let Some(c) = c else { return false };
        let rate = p.rate * (1.0 + (self.chance() * 2.0 - 1.0) * p.vary);
        if self.clip(&c) { return self.start(&c.file, rate, &p, fam) }
        if matches!(self.clips[&c.file].state, State::Bad) { return false }
        self.late.push((self.now, rate, c.file, p, fam));
        true
    }
    fn loudness(&self, p: &Play, f: Family) -> f64 { let g = p.gain.clamp(0.0, 2.0) * self.volume[1 + f as usize]; p.at.map_or(g, |a| at_ear(g, self.far(a), p.near * self.carry)) }
    fn start(&mut self, file: &Arc<str>, rate: f64, p: &Play, f: Family) -> bool {
        let (now, loud) = (self.now, self.loudness(p, f));
        let rank = p.rank.unwrap_or(if p.at.is_some() { Rank::Normal } else { Rank::Mine }) as i32;
        let Some(mut i) = give(&self.voices, rank, loud, now) else { return false };
        if self.voices[i].till > now {
            // the one that gives way is faded and not cut, and the new one takes a spare
            self.say(order::STOP, &[i as f64, 0.006]);
            let v = &mut self.voices[i];
            (v.till, v.rank, v.loud) = (now + 0.04, -1, 0.0);
            let Some(j) = self.voices.iter().position(|v| v.till <= now) else { return false };
            i = j;
        }
        let Some(h) = self.clips.get(file) else { return false };
        let (id, s) = (h.id, h.s);
        self.voices[i] = Voice { till: now + s / rate.max(0.05) + 0.05, rank, loud, since: now, clip: id };
        let a = p.at.unwrap_or_default();
        self.say(order::START, &[i as f64, f64::from(id), 0.0, 0.0, p.gain.clamp(0.0, 2.0), rate, f as usize as f64, f64::from(u8::from(p.at.is_some())), p.near * self.carry, f64::from(u8::from(p.at.is_some())), a[0], a[1], a[2]]);
        self.played += 1;
        true
    }

    /// a loop, silent until it is set
    pub fn round(&mut self, slot: &'static str, own: Own, o: Loops) -> Hand {
        let r = Round { slot, own, o, loud: 0.0, heard: 0.0, open: true, rate: 1.0, at: None, waits: vec![], on: vec![] };
        let i = self.rounds.iter().position(Option::is_none).unwrap_or_else(|| { self.rounds.push(None); self.rounds.len() - 1 });
        self.rounds[i] = Some(r);
        Hand(i)
    }
    /// `level`: 0 is silence. `mix`: where between its lightest and its heaviest take it is, if that is not what `level` says.
    pub fn set(&mut self, h: Hand, level: f64, at: Option<At>, rate: f64, mix: Option<f64>) {
        let Some(mut r) = self.rounds.get_mut(h.0).and_then(Option::take) else { return };
        self.turn(&mut r, if level.is_finite() { level.clamp(0.0, 1.0) } else { 0.0 }, at, rate, mix);
        self.rounds[h.0] = Some(r);
    }
    fn turn(&mut self, r: &mut Round, level: f64, at: Option<At>, rate: f64, mix: Option<f64>) {
        if r.on.is_empty() && level <= 0.0 || self.quiet { return }
        r.loud = at.map_or(level, |a| at_ear(level, self.far(a), r.o.near * self.carry));
        let on = r.loud > INAUDIBLE * 0.5;
        if on { r.heard = self.now }
        if r.on.is_empty() { if on { self.build(r, at) } return }
        if !r.open { return }
        let (n, place) = (r.on.len(), at.filter(|a| r.at.is_none_or(|b| (0..3).map(|i| (a[i] - b[i]).abs()).sum::<f64>() >= 0.02)));
        let turned = (rate - r.rate).abs() > 0.004;
        let t = mix.unwrap_or(level).clamp(0.0, 1.0);
        for i in 0..n {
            let (v, _, was) = r.on[i];
            let g = if on { level * share(i, n, t) } else { 0.0 };
            // the mixer is only told of what can be heard to have changed
            if !turned && place.is_none() && !((g - was).abs() > 0.004 + was * 0.01 || (g == 0.0 && was != 0.0)) { continue }
            r.on[i].2 = g;
            let p = place.unwrap_or_default();
            self.say(order::SET, &[f64::from(v), g, r.o.ease, rate, 0.08, f64::from(u8::from(place.is_some())), p[0], p[1], p[2]]);
        }
        if turned { r.rate = rate }
        if place.is_some() { r.at = place }
    }
    fn build(&mut self, r: &mut Round, at: Option<At>) {
        if r.waits.is_empty() {
            let mut luck = self.luck;
            let mut rnd = || { luck ^= luck << 13; luck ^= luck >> 17; luck ^= luck << 5; f64::from(luck) / 4_294_967_296.0 };
            r.waits = self.bank.as_mut().map_or(vec![], |b| b.round_of(r.slot, &r.own, &mut rnd));
            self.luck = luck;
        }
        let waits = r.waits.clone();
        if waits.is_empty() || waits.iter().filter(|c| !self.clip(c) && !matches!(self.clips[&c.file].state, State::Bad)).count() > 0 { return }
        for c in waits {
            let Some(h) = self.clips.get_mut(&c.file).filter(|h| matches!(h.state, State::Here)) else { continue };
            h.users += 1;
            let id = h.id;
            self.next += 1;
            // from anywhere in it: two of the same are not in step
            let (v, from, a) = (self.next, self.chance(), at.unwrap_or_default());
            self.say(order::START, &[f64::from(v), f64::from(id), 1.0, from, 0.0, 1.0, family(r.slot) as usize as f64, f64::from(u8::from(!r.o.inside)), r.o.near * self.carry, f64::from(u8::from(at.is_some())), a[0], a[1], a[2]]);
            r.on.push((v, id, 0.0));
        }
        (r.rate, r.at) = (1.0, at);
        r.waits.clear();
    }
    fn release(&mut self, r: &mut Round, fade: f64) {
        for (v, c, _) in std::mem::take(&mut r.on) { self.say(order::STOP, &[f64::from(v), fade]); if let Some(h) = self.clips.values_mut().find(|h| h.id == c) { h.users = h.users.saturating_sub(1) } }
        (r.open, r.at) = (true, None);
        r.waits.clear();
    }
    pub fn stop(&mut self, h: Hand) { if let Some(mut r) = self.rounds.get_mut(h.0).and_then(Option::take) { self.release(&mut r, 0.02) } }
    /// twice a second: the loops past the limit fall silent, quietest first; silent ones let go; so do clips past what may be held
    fn sweep(&mut self) {
        self.swept = self.now;
        let mut all = std::mem::take(&mut self.rounds);
        for r in all.iter_mut().flatten() { if !r.on.is_empty() { r.open = true; if self.now - r.heard > r.o.linger { self.release(r, 0.02) } } }
        let mut on: Vec<_> = all.iter_mut().flatten().filter(|r| !r.on.is_empty()).collect();
        on.sort_by(|a, b| b.loud.total_cmp(&a.loud));
        for r in on.into_iter().skip(LOOPS) { r.open = false; for v in &mut r.on { v.2 = 0.0; let v = v.0; self.say(order::SET, &[f64::from(v), 0.0, 0.1, r.rate, 0.08, 0.0, 0.0, 0.0, 0.0]) } }
        self.rounds = all;
        let mut held: usize = self.clips.values().map(|c| c.bytes).sum();
        while held > HELD {
            let now = self.now;
            let Some(f) = self.clips.iter().filter(|(_, h)| matches!(h.state, State::Here) && h.users == 0 && !self.voices.iter().any(|v| v.till > now && v.clip == h.id)).min_by(|a, b| a.1.used.total_cmp(&b.1.used)).map(|c| c.0.clone()) else { break };
            if let Some(h) = self.clips.remove(&f) { held -= h.bytes; self.say(order::DROP, &[f64::from(h.id)]) }
        }
    }
    /// what sounds now and how loud at the ear, loudest first
    pub fn heard(&self) -> Vec<(&'static str, f64)> { let mut v: Vec<_> = self.rounds.iter().flatten().filter(|r| !r.on.is_empty() && r.loud > INAUDIBLE).map(|r| (r.slot, r.loud)).collect(); v.sort_by(|a, b| b.1.total_cmp(&a.1)); v }
    /// bytes of clips the mixer has
    pub fn held(&self) -> usize { self.clips.values().map(|c| c.bytes).sum() }
    /// a loop made here and not recorded; `id` is its clip's, which whoever calls gives the mixer
    pub fn made(&mut self, name: &str) -> u32 { self.next += 1; self.clips.insert(name.into(), Held { id: self.next, state: State::Here, bytes: 0, used: f64::INFINITY, users: 1, s: 2.0 }); self.next }
}
