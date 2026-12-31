//! The engine simulator (`@apex/enginesim`, Open Engine Simulator as WebAssembly, MIT) without a browser. It wants a few
//! things of a system: a clock, more memory, and files, all of which it carries in itself. Those are here, and no more:
//! it can open nothing of the computer's.
use piedmont_mixer::BLOCK;
use piedmont_sound::Source;
use std::{collections::HashMap, time::Instant};
use wasmtime::{Caller, Config, Engine, Error, Extern, Instance, Linker, Memory, Module, Result, Store, TypedFunc, Val, ValType};

/// what its own loudness is set to: at 1 it cuts its peaks off (`EngineSim.ts`)
const VOLUME: f64 = 0.25;
/// s for the revolutions and the pedal to follow (`drive`)
const FOLLOWS: f64 = 0.02;
// what some of its functions are called: `wasm/enginesim.js` has all of them
const PEDAL: &str = "A";
const STARTER: &str = "C";
/// holds the crank at a speed; `FREE` lets go of it
const HOLD: &str = "F";
const FREE: &str = "G";
/// Pa: more than this behind a shut throttle, and the engine blows where it should breathe
const AIR: f64 = 101_300.0;
const SPEED: &str = "M";
/// how many steps of physics it makes in a second
const STEPS: &str = "W";
const TORQUE: &str = "R";
const PRESSURE: &str = "O";
// (these are wasi's numbers for what went wrong)
const NO_SUCH_FD: i32 = 8;
const INVALID: i32 = 28;
const NO_SUCH_FILE: i32 = 44;
const NOT_A_TERMINAL: i32 = 59;

struct Files { all: HashMap<String, Vec<u8>>, open: Vec<Option<(String, usize)>>, since: Instant }
impl Files {
    fn plain(p: &str) -> String {
        let mut v = vec![];
        for s in p.split('/') { match s { "" | "." => {} ".." => { v.pop(); } s => v.push(s) } }
        v.join("/")
    }
}
type Of<'a> = Caller<'a, Files>;
fn memory(c: &mut Of) -> Result<Memory> { c.get_export("r").and_then(Extern::into_memory).ok_or_else(|| Error::msg("the simulator has no memory")) }
fn word(c: &mut Of, at: u32) -> Result<u32> { let mut b = [0; 4]; memory(c)?.read(&*c, at as usize, &mut b)?; Ok(u32::from_le_bytes(b)) }
fn put(c: &mut Of, at: u32, b: &[u8]) -> Result<()> { memory(c)?.write(c, at as usize, b)?; Ok(()) }
fn text(c: &mut Of, at: u32) -> Result<String> {
    let m = memory(c)?;
    let b = m.data(&*c).get(at as usize..).ok_or_else(|| Error::msg("a name outside the memory"))?;
    Ok(String::from_utf8_lossy(&b[..b.iter().position(|b| *b == 0).unwrap_or(0)]).into())
}
fn stopped(why: &str) -> Error { Error::msg(format!("the engine simulator {why}")) }

fn system(l: &mut Linker<Files>) -> Result<()> {
    l.func_wrap("a", "a", |_: i32, _: i32, _: i32| -> Result<()> { Err(stopped("threw something")) })?;
    l.func_wrap("a", "o", || -> Result<()> { Err(stopped("gave up")) })?;
    l.func_wrap("a", "q", |_: i32| -> Result<()> { Err(stopped("ended")) })?;
    l.func_wrap("a", "c", |_: i32, what: i32, _: i32| -> i32 { if (1..=4).contains(&what) { 0 } else { -INVALID } })?;
    l.func_wrap("a", "f", |_: i32, _: i32, _: i32| -> i32 { -NOT_A_TERMINAL })?;
    l.func_wrap("a", "g", |mut c: Of, _: i32, name: u32, how: i32, _: i32| -> Result<i32> {
        let n = Files::plain(&text(&mut c, name)?);
        let f = c.data_mut();
        // (it writes a script down before it reads it: 64 makes a file, 512 empties it)
        if how & 64 != 0 { f.all.entry(n.clone()).or_default(); }
        match f.all.get_mut(&n) { Some(b) => if how & 512 != 0 { b.clear() }, None => return Ok(-NO_SUCH_FILE) }
        let i = f.open.iter().skip(3).position(Option::is_none).map_or(f.open.len(), |i| i + 3);
        if i == f.open.len() { f.open.push(None) }
        f.open[i] = Some((n, 0));
        Ok(i as i32)
    })?;
    l.func_wrap("a", "k", |mut c: Of, name: u32, to: u32| -> Result<i32> {
        let n = Files::plain(&text(&mut c, name)?);
        let f = c.data();
        let (size, mode) = match f.all.get(&n) { Some(b) => (b.len() as u64, 0o100_666u32), None if n.is_empty() || f.all.keys().any(|k| k.starts_with(&format!("{n}/"))) => (4096, 0o040_777), None => return Ok(-NO_SUCH_FILE) };
        let mut b = [0u8; 96];
        for (at, v) in [(0, 1), (4, mode), (8, 1), (32, 4096), (36, size.div_ceil(512) as u32)] { b[at..at + 4].copy_from_slice(&u32::to_le_bytes(v)) }
        b[24..32].copy_from_slice(&size.to_le_bytes());
        // (a number of its own for each, so that no two are taken for one)
        b[88..96].copy_from_slice(&n.bytes().fold(5381u64, |h, c| h.wrapping_mul(33) ^ u64::from(c)).to_le_bytes());
        put(&mut c, to, &b)?;
        Ok(0)
    })?;
    // the files it carries: name, length, place, one after another until there is no name
    l.func_wrap("a", "j", |mut c: Of, mut at: u32| -> Result<()> {
        loop {
            let [name, len, from] = [word(&mut c, at)?, word(&mut c, at + 4)?, word(&mut c, at + 8)?];
            let n = Files::plain(&text(&mut c, name)?);
            let mut b = vec![0; len as usize];
            memory(&mut c)?.read(&c, from as usize, &mut b)?;
            c.data_mut().all.insert(n, b);
            at += 12;
            if word(&mut c, at)? == 0 { return Ok(()) }
        }
    })?;
    l.func_wrap("a", "n", |mut c: Of, zone: u32, summer: u32, a: u32, b: u32| -> Result<()> { for p in [zone, summer] { put(&mut c, p, &[0; 4])? } for p in [a, b] { put(&mut c, p, b"UTC\0")? } Ok(()) })?;
    l.func_wrap("a", "h", |mut c: Of, _: i32, _: i64, to: u32| -> Result<i32> { let ns = c.data().since.elapsed().as_nanos() as u64; put(&mut c, to, &ns.to_le_bytes())?; Ok(0) })?;
    l.func_wrap("a", "i", |mut c: Of, want: u32| -> Result<i32> {
        let m = memory(&mut c)?;
        let has = m.data_size(&c) as u64;
        let more = u64::from(want).max(has + has / 5).saturating_sub(has).div_ceil(65_536);
        Ok(i32::from(m.grow(&mut c, more).is_ok()))
    })?;
    l.func_wrap("a", "l", |_: i32, _: i32| -> i32 { 0 })?;
    l.func_wrap("a", "m", |mut c: Of, n: u32, size: u32| -> Result<i32> { put(&mut c, n, &[0; 4])?; put(&mut c, size, &[0; 4])?; Ok(0) })?;
    l.func_wrap("a", "d", |mut c: Of, fd: u32| -> i32 { c.data_mut().open.get_mut(fd as usize).and_then(Option::take).map_or(NO_SUCH_FD, |_| 0) })?;
    l.func_wrap("a", "p", |mut c: Of, fd: u32, to: u32, n: u32, got: u32| -> Result<i32> {
        let mut sum = 0;
        for i in 0..n {
            let (at, len) = (word(&mut c, to + i * 8)?, word(&mut c, to + i * 8 + 4)? as usize);
            let f = c.data_mut();
            let Some(Some((name, pos))) = f.open.get_mut(fd as usize) else { return Ok(NO_SUCH_FD) };
            let all = &f.all[name.as_str()];
            let b = all[(*pos).min(all.len())..(*pos + len).min(all.len())].to_vec();
            *pos += b.len();
            sum += b.len() as u32;
            put(&mut c, at, &b)?;
            if b.len() < len { break }
        }
        put(&mut c, got, &sum.to_le_bytes())?;
        Ok(0)
    })?;
    l.func_wrap("a", "e", |mut c: Of, fd: u32, by: i64, from: i32, now: u32| -> Result<i32> {
        let f = c.data_mut();
        let Some(Some((name, pos))) = f.open.get_mut(fd as usize) else { return Ok(NO_SUCH_FD) };
        let to = by + match from { 0 => 0, 1 => *pos as i64, _ => f.all[name.as_str()].len() as i64 };
        if to < 0 { return Ok(INVALID) }
        *pos = to as usize;
        put(&mut c, now, &to.to_le_bytes())?;
        Ok(0)
    })?;
    // into a file; what it has to say on the terminal goes nowhere
    l.func_wrap("a", "b", |mut c: Of, fd: u32, from: u32, n: u32, done: u32| -> Result<i32> {
        let mut sum = 0;
        for i in 0..n {
            let (at, len) = (word(&mut c, from + i * 8)?, word(&mut c, from + i * 8 + 4)?);
            sum += len;
            if fd < 3 { continue }
            let mut b = vec![0; len as usize];
            memory(&mut c)?.read(&c, at as usize, &mut b)?;
            let f = c.data_mut();
            let Some(Some((name, pos))) = f.open.get_mut(fd as usize) else { return Ok(NO_SUCH_FD) };
            let all = f.all.entry(name.clone()).or_default();
            if all.len() < *pos + b.len() { all.resize(*pos + b.len(), 0) }
            all[*pos..*pos + b.len()].copy_from_slice(&b);
            *pos += b.len();
        }
        put(&mut c, done, &sum.to_le_bytes())?;
        Ok(0)
    })?;
    Ok(())
}

pub struct Simulator { store: Store<Files>, it: Instance, memory: Memory, render: TypedFunc<(u32, u32), i32>, to: u32, rpm: f64, pedal: f64, set: [f64; 2], pub runs: bool, /** it breathes in with its throttle shut: it goes round the right way */ pub right: bool }
impl Simulator {
    pub fn new(wasm: &[u8], rate: u32) -> std::result::Result<Simulator, String> { Self::make(wasm, rate).map_err(|e| format!("the engine simulator: {e:#}")) }
    fn make(wasm: &[u8], rate: u32) -> Result<Simulator> {
        let e = Engine::new(&Config::new())?;
        let mut store = Store::new(&e, Files { all: HashMap::new(), open: vec![None, None, None], since: Instant::now() });
        let mut l = Linker::new(&e);
        system(&mut l)?;
        let it = l.instantiate(&mut store, &Module::new(&e, wasm)?)?;
        it.get_typed_func::<(), ()>(&mut store, "s")?.call(&mut store, ())?;
        let memory = it.get_memory(&mut store, "r").ok_or_else(|| Error::msg("no memory"))?;
        let render = it.get_typed_func(&mut store, "z")?;
        let mut s = Simulator { store, it, memory, render, to: 0, rpm: 0.0, pedal: 0.0, set: [-1.0; 2], runs: false, right: false };
        s.to = s.tell("X", &[BLOCK as f64 * 4.0])? as u32;
        s.tell("t", &[f64::from(rate)])?;
        Ok(s)
    }
    /// calls one of its functions with numbers of the kinds it takes
    fn tell(&mut self, name: &str, with: &[f64]) -> Result<f64> {
        let f = self.it.get_func(&mut self.store, name).ok_or_else(|| Error::msg(format!("has no {name}")))?;
        let ty = f.ty(&self.store);
        let v: Vec<Val> = ty.params().zip(with).map(|(t, v)| match t { ValType::F64 => Val::from(*v), ValType::F32 => Val::from(*v as f32), _ => Val::from(*v as i64 as i32) }).collect();
        let mut out = vec![Val::I32(0); ty.results().len()];
        f.call(&mut self.store, &v, &mut out)?;
        Ok(match out.first() { Some(Val::I32(i)) => f64::from(*i), Some(v) => v.f64().or_else(|| v.f32().map(f64::from)).unwrap_or(0.0), None => 0.0 })
    }
    fn said(&mut self, name: &str) -> Result<String> {
        let at = self.tell(name, &[])? as usize;
        let b = self.memory.data(&self.store).get(at..).unwrap_or_default();
        Ok(String::from_utf8_lossy(&b[..b.iter().position(|b| *b == 0).unwrap_or(0)]).into())
    }
    /// steps of its physics in a second
    pub fn steps(&mut self) -> f64 { self.tell(STEPS, &[]).unwrap_or(0.0) }
    /// how hard it pulls, N m, and the pressure behind its throttle, Pa: under the air's (101 000) when it is shut
    pub fn pull(&mut self) -> [f64; 2] { [TORQUE, PRESSURE].map(|f| self.tell(f, &[]).unwrap_or(0.0)) }
    /// another engine: its name
    pub fn load(&mut self, s: &Source) -> std::result::Result<String, String> {
        self.runs = false;
        (self.set, self.pedal) = ([-1.0; 2], 0.0);
        self.start(s).unwrap_or_else(|e| Err(format!("{e:#}")))
    }
    /// so many blocks that nobody hears
    fn on(&mut self, blocks: usize) -> Result<()> { for _ in 0..blocks { self.render.call(&mut self.store, (self.to, BLOCK as u32))?; } Ok(()) }
    fn start(&mut self, s: &Source) -> Result<std::result::Result<String, String>> {
        let (f, t) = match s { Source::Named(t) => ("u", t), Source::Script(t) => ("v", t) };
        let at = self.tell("X", &[t.len() as f64 + 1.0])? as u32;
        self.memory.write(&mut self.store, at as usize, &[t.as_bytes(), &[0]].concat())?;
        let ok = self.tell(f, &[f64::from(at)])? == 1.0;
        self.tell("Y", &[f64::from(at)])?;
        if !ok { return Ok(Err(self.said("x")?)) }
        self.tell("K", &[0.0, VOLUME])?;
        // Its own starter turns it first, unheard. Held at a speed from a standstill, the crank goes round whichever way it
        // happens to lean, and half of the engines run backwards: a pump, which sounds the same with the pedal up and down.
        self.tell(PEDAL, &[0.0])?;
        for blocks in [100, 30, 300] {
            self.tell(FREE, &[0.0; 3])?;
            self.tell(STARTER, &[1.0])?;
            self.on(blocks)?;
            self.tell(STARTER, &[0.0])?;
            self.rpm = self.tell(SPEED, &[])?.max(300.0);
            self.tell(HOLD, &[self.rpm])?;
            self.on(100)?;
            let mut mean = 0.0;
            for _ in 0..50 { self.on(1)?; mean += self.pull()[1] / 50.0 }
            self.right = mean < AIR;
            if self.right { break }
        }
        self.runs = true;
        Ok(Ok(self.said("y")?))
    }
    /// The next block, the crank held at `rpm`. Whatever goes wrong with it, it is silent from then on.
    pub fn block(&mut self, rpm: f64, pedal: f64, rate: f64, out: &mut [f32; BLOCK]) -> std::result::Result<(), String> {
        out.fill(0.0);
        if !self.runs { return Ok(()) }
        self.next(rpm, pedal, rate, out).map_err(|e| { self.runs = false; format!("the engine simulator: {e:#}") })
    }
    fn next(&mut self, rpm: f64, pedal: f64, rate: f64, out: &mut [f32; BLOCK]) -> Result<()> {
        let k = 1.0 - (-(BLOCK as f64) / rate / FOLLOWS).exp();
        self.rpm += (rpm.max(0.0) - self.rpm) * k;
        self.pedal += (pedal.clamp(0.0, 1.0) - self.pedal) * k;
        // (following a number sets other things too: only when it is another)
        for (i, (f, v)) in [(HOLD, self.rpm), (PEDAL, self.pedal)].into_iter().enumerate() { if (v - self.set[i]).abs() > [0.05, 1e-4][i] { self.tell(f, &[v])?; self.set[i] = v } }
        let n = self.render.call(&mut self.store, (self.to, BLOCK as u32))?;
        let mut b = [0; BLOCK * 4];
        self.memory.read(&self.store, self.to as usize, &mut b)?;
        for (o, b) in out.iter_mut().zip(b.chunks_exact(4)).take(n.max(0) as usize) { let v = f32::from_le_bytes([b[0], b[1], b[2], b[3]]); *o = if v.is_finite() { v } else { 0.0 } }
        Ok(())
    }
}
