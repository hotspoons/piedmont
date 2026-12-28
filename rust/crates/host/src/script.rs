//! TypeScript games outside a browser: types are taken off (oxc), modules found, and the core put within reach. An
//! engine (`v8host`, `quickjs`) has only to give a script seven globals; everything a game sees is made of those in
//! `rust/script/core.ts`, which is the file a page uses too.
use crate::modules::Modules;
use piedmont_core::{bind, hooks::{Batch, Host, Phase, TRAFFIC_DECIDE}, drivers::StepOpts, traffic::{Kind, Traffic}};
use std::{cell::Cell, path::{Path, PathBuf}, time::Instant};

/// the `Floor` of core.ts over the seven globals
pub const FLOOR: &str = "const floor = { layout: __layout, count: () => __count, cars: () => [__cars, 0], which: () => [__which, 0], part: () => [__part, 0], op: __op };
globalThis.performance ??= { now: () => __op(3) };\n";
/// what any game may take for granted, whatever runs it
pub const PAGE: &str = "globalThis.console ??= Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map((k) => [k, (...a) => __log(a.map(String).join(' '))]));
globalThis.structuredClone ??= function clone(v) { return v === null || typeof v !== 'object' ? v : Array.isArray(v) ? v.map(clone) : v instanceof Map ? new Map([...v].map(clone)) : v instanceof Set ? new Set([...v].map(clone)) : ArrayBuffer.isView(v) ? v.slice() : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) };\n";

/// JavaScript out of TypeScript, checking nothing: that is the editor's work
pub fn strip(name: &str, source: &str) -> Result<String, String> {
    use oxc_transformer::{TransformOptions, Transformer};
    let a = oxc_allocator::Allocator::default();
    let parsed = oxc_parser::Parser::new(&a, source, oxc_span::SourceType::ts()).parse();
    let said = |d: Vec<String>| if d.is_empty() { Ok(()) } else { Err(format!("{name}: {}", d.join("; "))) };
    said(parsed.diagnostics.iter().map(ToString::to_string).collect())?;
    let mut program = parsed.program;
    let scoping = oxc_semantic::SemanticBuilder::new().with_enum_eval(true).build(&program).semantic.into_scoping();
    let done = Transformer::new(&a, Path::new(name), &TransformOptions::default()).build_with_scoping(scoping, &mut program);
    said(done.diagnostics.iter().map(ToString::to_string).collect())?;
    Ok(oxc_codegen::Codegen::new().build(&program).code)
}

/// Where a script's imports come from: `lib` (tools/build-script.mjs), and `game:<name>` in `games`, or the file `main`
/// for `game:main`. Nowhere else.
#[derive(Clone)]
pub struct Library { pub dir: PathBuf, pub main: Option<PathBuf>, pub strip_seconds: std::rc::Rc<Cell<f64>> }
impl Library {
    pub fn new(dir: &Path) -> Self { Library { dir: dir.into(), main: None, strip_seconds: Default::default() } }
    /// one name for a module, however it is asked for
    pub fn key(asked: &str) -> String { asked.trim_start_matches("../").trim_start_matches("./").trim_end_matches(".js").into() }
    pub fn text(&self, key: &str) -> Result<String, String> {
        if key.contains("..") || key.starts_with('/') { return Err(format!("no module '{key}'")) }
        let read = |p: PathBuf| std::fs::read_to_string(&p).map_err(|e| format!("no module '{key}': {e}"));
        let Some(game) = key.strip_prefix("game:") else { return read(self.dir.join("lib").join(format!("{key}.js"))) };
        let file = self.main.clone().filter(|_| game == "main").unwrap_or_else(|| self.dir.join("games").join(format!("{game}.ts")));
        let source = read(file)?;
        let t = Instant::now();
        let js = strip(&format!("{game}.ts"), &source);
        self.strip_seconds.set(self.strip_seconds.get() + t.elapsed().as_secs_f64());
        js
    }
}

/// asks the script about cars of a kind: kind, how many, dt
pub type Ask<'a> = &'a mut dyn FnMut(u32, usize, f64) -> bool;

/// What a script reaches: the traffic, the modules that hook it, and room to be asked in. It stays where it is put.
pub struct World { pub traffic: Traffic, pub modules: Modules, which: Box<[u32]>, part: Box<[f64]>, busy: Cell<bool>, began: Instant, dt: f64 }
impl World {
    pub fn new(traffic: Traffic, modules: Modules) -> Box<Self> {
        let n = traffic.d.cars.len();
        Box::new(World { traffic, modules, which: vec![0; n].into(), part: vec![0.0; n].into(), busy: Cell::new(false), began: Instant::now(), dt: 0.0 })
    }
    pub fn layout() -> String { bind::layout(&bind::CAR) }
    pub fn count(&self) -> usize { self.traffic.d.cars.len() }
    /// the cars, `which` and `part`: address and bytes. They stay put, because no car is ever added after this.
    pub fn views(&mut self) -> [(*mut u8, usize); 3] {
        let n = self.count();
        [(self.traffic.d.cars.as_mut_ptr().cast(), n * bind::CAR.size), (self.which.as_mut_ptr().cast(), n * 4), (self.part.as_mut_ptr().cast(), n * 8)]
    }
    /// `Op` in core.ts. NaN: refused, which is what comes of asking for a step from inside one.
    /// # Safety
    /// `w` is a live world; scripts run on the thread it was made on
    pub unsafe fn op(w: *mut World, code: f64, a: &[f64], ask: Ask) -> f64 {
        unsafe {
            if code == 3.0 { return (*w).began.elapsed().as_secs_f64() * 1000.0 }
            if (*w).busy.replace(true) { return f64::NAN }
            let r = (*w).work(code, a, ask);
            (*w).busy.set(false);
            r
        }
    }
    fn work(&mut self, code: f64, a: &[f64], ask: Ask) -> f64 {
        let arg = |i: usize| a.get(i).copied().unwrap_or(f64::NAN);
        match code as u32 {
            0 => {
                let on = Phase::ALL.map(|p| self.modules.anybody(TRAFFIC_DECIDE, p));
                self.dt = arg(0);
                for _ in 0..arg(1) as usize {
                    let mut h = Asking { m: &mut self.modules, on, which: &mut self.which, part: &mut self.part, dt: self.dt, ask: &mut *ask };
                    self.traffic.step(self.dt, &StepOpts::default(), &mut h);
                }
                0.0
            }
            1 => {
                let v = |i: usize| Some(arg(i)).filter(|v| v.is_finite());
                f64::from(self.traffic.add_kind(Kind { keen: v(0), a: v(1), b: v(2), t: v(3), s0: v(4), half: v(5), pace: v(6), scripted: arg(7) != 0.0 }))
            }
            2 => f64::from(u8::from(self.traffic.set_kind(arg(0) as usize, arg(1) as u32))),
            _ => f64::NAN,
        }
    }
}
struct Asking<'a> { m: &'a mut Modules, on: [bool; 3], which: &'a mut [u32], part: &'a mut [f64], dt: f64, ask: Ask<'a> }
impl Host for Asking<'_> {
    fn wants(&self, _: u32, phase: Phase) -> bool { self.on[phase as usize] }
    fn hook(&mut self, sub: u32, phase: Phase, batch: &mut Batch) -> bool { self.m.hook(sub, phase, batch) }
    fn each(&mut self, _: u32, kind: u32, which: &[u32], out: &mut [f64]) -> bool {
        let n = which.len();
        self.which[..n].copy_from_slice(which);
        self.part[..n].copy_from_slice(out);
        if !(self.ask)(kind, n, self.dt) { return false }
        out.copy_from_slice(&self.part[..n]);
        true
    }
}
