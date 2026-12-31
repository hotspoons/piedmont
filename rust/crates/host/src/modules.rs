//! WebAssembly modules that hook the core. Each has a memory of its own and nothing imported: no clock, no files, no
//! chance, so what it does depends on what it is given. It is given fuel for every call; one that traps or runs
//! out has not happened, and after three such it is not asked again.
use piedmont_core::hooks::{take_back, Batch, Host, Phase, ABI, SUBSYSTEMS};
use std::time::Instant;
use wasmtime::{Config, Engine, Instance, Memory, Module, Store, StoreLimits, StoreLimitsBuilder, TypedFunc};

const FAULTS: u32 = 3;

pub struct Guest {
    pub name: String,
    /// lower goes first before the core's work, and last after it
    pub order: i32,
    pub faults: u32, pub last_fault: String, told: u32, pub calls: u64, pub seconds: f64,
    store: Store<StoreLimits>, memory: Memory,
    wants: TypedFunc<(u32, u32), u32>, buffer: TypedFunc<u32, u32>, hook: TypedFunc<(u32, u32), u32>, config: Option<TypedFunc<u32, ()>>,
    /// for each call; none: not counted
    fuel: Option<u64>, scratch: Vec<f64>,
}
impl Guest {
    fn call(&mut self, sub: u32, phase: Phase, batch: &mut Batch) -> wasmtime::Result<bool> {
        let words = batch.words.len();
        let at = self.buffer.call(&mut self.store, words as u32)? as usize;
        let bytes = bytemuck(&batch.words);
        self.memory.write(&mut self.store, at, bytes)?;
        if self.hook.call(&mut self.store, (sub, phase as u32))? == 0 { return Ok(false) }
        self.scratch.resize(words, 0.0);
        self.memory.read(&self.store, at, bytemuck_mut(&mut self.scratch))?;
        if !take_back(sub, phase, &self.scratch, batch) { return Err(wasmtime::Error::msg("answered something that is not a number")) }
        Ok(true)
    }
    /// the sample module's switches
    pub fn config(&mut self, on: u32) { if let Some(f) = &self.config { f.call(&mut self.store, on).expect("pm_config") } }
}
fn bytemuck(v: &[f64]) -> &[u8] { unsafe { core::slice::from_raw_parts(v.as_ptr().cast(), v.len() * 8) } }
fn bytemuck_mut(v: &mut [f64]) -> &mut [u8] { unsafe { core::slice::from_raw_parts_mut(v.as_mut_ptr().cast(), v.len() * 8) } }

pub struct Modules { engine: Engine, metered: bool, pub guests: Vec<Guest> }
impl Default for Modules { fn default() -> Self { Self::new(true) } }
impl Modules {
    /// `metered`: count fuel. Without it nothing can stop a module that never ends.
    pub fn new(metered: bool) -> Self {
        let mut c = Config::new();
        c.consume_fuel(metered).cranelift_nan_canonicalization(true).wasm_simd(true);
        Modules { engine: Engine::new(&c).expect("wasmtime"), metered, guests: vec![] }
    }
    /// `fuel`: about one for each instruction, for each call
    pub fn add(&mut self, name: &str, order: i32, bytes: &[u8], fuel: u64) -> Result<(), String> {
        let make = || -> wasmtime::Result<Guest> {
            let module = Module::new(&self.engine, bytes)?;
            let mut store = Store::new(&self.engine, StoreLimitsBuilder::new().memory_size(64 << 20).build());
            store.limiter(|l| l);
            let fuel = self.metered.then_some(fuel);
            if let Some(f) = fuel { store.set_fuel(f)? }
            let i = Instance::new(&mut store, &module, &[])?;
            let abi = i.get_typed_func::<(), u32>(&mut store, "pm_abi")?.call(&mut store, ())?;
            if abi != ABI { return Err(wasmtime::Error::msg(format!("it speaks version {abi} of the hooks and this is {ABI}"))) }
            Ok(Guest {
                name: name.into(), order, faults: 0, last_fault: String::new(), told: 0, calls: 0, seconds: 0.0,
                memory: i.get_memory(&mut store, "memory").ok_or_else(|| wasmtime::Error::msg("no memory"))?,
                wants: i.get_typed_func(&mut store, "pm_wants")?, buffer: i.get_typed_func(&mut store, "pm_buffer")?, hook: i.get_typed_func(&mut store, "pm_hook")?,
                config: i.get_typed_func(&mut store, "pm_config").ok(), store, fuel, scratch: vec![],
            })
        };
        let g = make().map_err(|e| format!("{name}: {e:#}"))?;
        self.guests.push(g);
        self.guests.sort_by_key(|g| g.order);
        Ok(())
    }
    fn asks(g: &mut Guest, sub: u32, phase: Phase) -> bool {
        if g.faults >= FAULTS { return false }
        if let Some(f) = g.fuel { let _ = g.store.set_fuel(f); }
        g.wants.call(&mut g.store, (sub, phase as u32)).unwrap_or(0) != 0
    }
    pub fn anybody(&mut self, sub: u32, phase: Phase) -> bool { self.guests.iter_mut().any(|g| Self::asks(g, sub, phase)) }

    /// PRE in order, POST in reverse, so that the first module is the outermost; REPLACE is one module's alone, the last in order that
    /// wants it, and if that one fails the next.
    pub fn hook(&mut self, sub: u32, phase: Phase, batch: &mut Batch) -> bool {
        let n = self.guests.len();
        let mut any = false;
        for k in 0..n {
            let g = &mut self.guests[if phase == Phase::Pre { k } else { n - 1 - k }];
            if !Self::asks(g, sub, phase) { continue }
            let t = Instant::now();
            let r = g.call(sub, phase, batch);
            g.calls += 1;
            g.seconds += t.elapsed().as_secs_f64();
            match r {
                Ok(did) => { any |= did; if did && phase == Phase::Replace { break } }
                Err(e) => { g.faults += 1; g.last_fault = format!("{e:#}") }
            }
        }
        any
    }
}

/// the modules, and nobody else
pub struct Only { pub m: Modules, on: [bool; 3] }
impl Only {
    pub fn new(mut m: Modules, sub: u32) -> Self { let on = Phase::ALL.map(|p| m.anybody(sub, p)); Only { m, on } }
}
impl Host for Only {
    fn wants(&self, _: u32, phase: Phase) -> bool { self.on[phase as usize] }
    fn hook(&mut self, sub: u32, phase: Phase, batch: &mut Batch) -> bool { self.m.hook(sub, phase, batch) }
    fn each(&mut self, _: u32, _: u32, _: &[u32], _: &mut [f64]) -> bool { false }
}

/// the modules, for every subsystem there is
pub struct All { pub m: Modules, on: Vec<(u32, [bool; 3])> }
impl All {
    pub fn new(mut m: Modules) -> Self { let on = SUBSYSTEMS.iter().map(|s| (s.id, Phase::ALL.map(|p| m.anybody(s.id, p)))).collect(); All { m, on } }
    /// one line for each module that did not do its work, with what went wrong; each is told once
    pub fn faults(&mut self) -> Vec<String> {
        self.m.guests.iter_mut().filter(|g| g.faults > g.told).map(|g| { g.told = g.faults; format!("module {}: {}{}", g.name, g.last_fault.lines().last().unwrap_or(""), if g.faults >= FAULTS { "; it is not asked again" } else { "" }) }).collect()
    }
}
impl Host for All {
    fn wants(&self, sub: u32, phase: Phase) -> bool { self.on.iter().any(|(id, on)| *id == sub && on[phase as usize]) }
    fn hook(&mut self, sub: u32, phase: Phase, batch: &mut Batch) -> bool { self.m.hook(sub, phase, batch) }
    fn each(&mut self, _: u32, _: u32, _: &[u32], _: &mut [f64]) -> bool { false }
    fn faults(&mut self) -> Vec<String> { All::faults(self) }
    fn report(&self) -> Vec<String> { self.m.guests.iter().map(|g| format!("module {}: {} calls, {:.1} µs each, {} faults", g.name, g.calls, g.seconds * 1e6 / g.calls.max(1) as f64, g.faults)).collect() }
}
