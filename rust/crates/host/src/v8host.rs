//! V8: what Chrome and Node run. Compiles what is run often, and is the size of everything else here together.
use crate::{live::{Door, Link, Script}, script::{Library, World, FLOOR, PAGE}};
use std::{cell::RefCell, collections::HashMap, rc::Rc, sync::{atomic::{AtomicU64, Ordering}, Arc, Once}};

struct State { world: *mut World, link: Option<Rc<Link>>, lib: Library, modules: RefCell<HashMap<String, v8::Global<v8::Module>>>, log: Box<dyn Fn(String)>, failed: RefCell<Option<String>> }

fn begin() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| { v8::V8::initialize_platform(v8::new_default_platform(0, false).make_shared()); v8::V8::initialize(); });
}
/// Runs `main` as a module, and whatever it is waiting for. What it logs goes to `log`.
pub fn run(w: &mut World, lib: &Library, main: &str, log: impl Fn(String) + 'static) -> Result<(), String> {
    begin();
    let views = w.views();
    let count = w.count() as f64;
    let isolate = &mut v8::Isolate::new(v8::CreateParams::default().heap_limits(0, 512 << 20));
    let state = Rc::new(State { world: w, link: None, lib: lib.clone(), modules: RefCell::default(), log: Box::new(log), failed: RefCell::default() });
    isolate.set_slot(state.clone());
    v8::scope!(let scope, isolate);
    let context = v8::Context::new(scope, Default::default());
    let scope = &mut v8::ContextScope::new(scope, context);
    let g = context.global(scope);
    for (name, (at, len)) in ["__cars", "__which", "__part"].into_iter().zip(views) {
        unsafe extern "C" fn leave(_: *mut std::ffi::c_void, _: usize, _: *mut std::ffi::c_void) {}
        // the core's memory itself, which outlives the script and is not the script's to free
        let store = unsafe { v8::ArrayBuffer::new_backing_store_from_ptr(at.cast(), len, leave, core::ptr::null_mut()) }.make_shared();
        let (k, v) = (v8::String::new(scope, name).unwrap(), v8::ArrayBuffer::with_backing_store(scope, &store));
        g.set(scope, k.into(), v.into());
    }
    let (k, v) = (v8::String::new(scope, "__layout").unwrap(), v8::String::new(scope, &World::layout()).unwrap());
    g.set(scope, k.into(), v.into());
    let (k, v) = (v8::String::new(scope, "__count").unwrap(), v8::Number::new(scope, count));
    g.set(scope, k.into(), v.into());
    let (k, f) = (v8::String::new(scope, "__op").unwrap(), v8::Function::new(scope, op).unwrap());
    g.set(scope, k.into(), f.into());
    let (k, f) = (v8::String::new(scope, "__log").unwrap(), v8::Function::new(scope, say).unwrap());
    g.set(scope, k.into(), f.into());

    v8::tc_scope!(let scope, scope);
    let code = v8::String::new(scope, &(FLOOR.replace("const floor", "var floor") + PAGE)).unwrap();
    let mut ok = v8::Script::compile(scope, code, None).and_then(|s| s.run(scope)).is_some();
    if ok {
        ok = compile(scope, "main", main).is_some_and(|m| m.instantiate_module(scope, find) == Some(true) && m.evaluate(scope).is_some() && {
            scope.perform_microtask_checkpoint();
            if m.get_status() == v8::ModuleStatus::Errored { let e = m.get_exception(); *state.failed.borrow_mut() = Some(e.to_rust_string_lossy(scope)) }
            true
        });
    }
    if let Some(e) = state.failed.borrow_mut().take() { return Err(e) }
    if !ok { return Err(scope.exception().map_or("the script did not run".into(), |e| e.to_rust_string_lossy(scope))) }
    Ok(())
}
fn compile<'s>(scope: &mut v8::PinScope<'s, '_>, name: &str, text: &str) -> Option<v8::Local<'s, v8::Module>> {
    let name = v8::String::new(scope, name)?;
    let origin = v8::ScriptOrigin::new(scope, name.into(), 0, 0, false, 0, None, false, false, true, None);
    let mut source = v8::script_compiler::Source::new(v8::String::new(scope, text)?, Some(&origin));
    v8::script_compiler::compile_module(scope, &mut source)
}
fn find<'s>(context: v8::Local<'s, v8::Context>, asked: v8::Local<'s, v8::String>, _: v8::Local<'s, v8::FixedArray>, _: v8::Local<'s, v8::Module>) -> Option<v8::Local<'s, v8::Module>> {
    v8::callback_scope!(unsafe scope, context);
    let key = Library::key(&asked.to_rust_string_lossy(scope));
    let state = scope.get_slot::<Rc<State>>()?.clone();
    if let Some(m) = state.modules.borrow().get(&key) { return Some(v8::Local::new(scope, m)) }
    let text = match state.lib.text(&key) { Ok(t) => t, Err(e) => { *state.failed.borrow_mut() = Some(e); return None } };
    let m = compile(scope, &key, &text)?;
    state.modules.borrow_mut().insert(key, v8::Global::new(scope, m));
    Some(m)
}
fn say(scope: &mut v8::PinScope, args: v8::FunctionCallbackArguments, _: v8::ReturnValue) {
    let s = args.get(0).to_rust_string_lossy(scope);
    if let Some(state) = scope.get_slot::<Rc<State>>().cloned() { (state.log)(s) }
}
fn op(scope: &mut v8::PinScope, args: v8::FunctionCallbackArguments, mut rv: v8::ReturnValue) {
    let Some(world) = scope.get_slot::<Rc<State>>().map(|s| s.world) else { return };
    let mut a = [f64::NAN; 9];
    for (i, v) in a.iter_mut().enumerate().take(args.length() as usize) { *v = args.get(i as i32).number_value(scope).unwrap_or(f64::NAN) }
    let mut ask = |kind: u32, n: usize, dt: f64| {
        let context = scope.get_current_context();
        let (g, name) = (context.global(scope), v8::String::new(scope, "__each").unwrap());
        let Some(f) = g.get(scope, name.into()).and_then(|f| v8::Local::<v8::Function>::try_from(f).ok()) else { return false };
        let said = [f64::from(kind), n as f64, dt].map(|v| v8::Number::new(scope, v).into());
        f.call(scope, g.into(), &said).is_some_and(|v| v.is_true())
    };
    let r = unsafe { World::op(world, a[0], &a[1..], &mut ask) };
    rv.set_double(r);
}

/* ---- one that stays ---- */

/// A game that is played: loaded once, called every frame. `live.rs` says what is called and what it can ask.
pub struct Live { call: Option<v8::Global<v8::Function>>, context: Option<v8::Global<v8::Context>>, link: Rc<Link>, watch: Arc<Watch>, isolate: v8::OwnedIsolate }
/// a thread that ends whatever is busy past its time
struct Watch { until: AtomicU64, begun: std::time::Instant }
impl Live {
    pub fn open(lib: &Library, main: &str, link: Rc<Link>, door: &mut dyn Door) -> Result<Self, String> {
        begin();
        let mut isolate = v8::Isolate::new(v8::CreateParams::default().heap_limits(0, 512 << 20));
        let watch = Arc::new(Watch { until: AtomicU64::new(0), begun: std::time::Instant::now() });
        let (w, handle) = (Arc::downgrade(&watch), isolate.thread_safe_handle());
        std::thread::Builder::new().name("script watch".into()).spawn(move || while let Some(w) = w.upgrade() {
            let until = w.until.load(Ordering::Relaxed);
            if until > 0 && w.begun.elapsed().as_millis() as u64 > until { handle.terminate_execution(); }
            drop(w);
            std::thread::sleep(std::time::Duration::from_millis(50));
        }).map_err(|e| e.to_string())?;
        let l = link.clone();
        let state = Rc::new(State { world: std::ptr::null_mut(), link: Some(link.clone()), lib: lib.clone(), modules: RefCell::default(), log: Box::new(move |s| l.log.borrow_mut().push(s)), failed: RefCell::default() });
        isolate.set_slot(state.clone());
        let mut live = Live { call: None, context: None, link, watch, isolate };
        live.timed(door, |live| {
            v8::scope!(let scope, &mut live.isolate);
            let context = v8::Context::new(scope, Default::default());
            live.context = Some(v8::Global::new(scope, context));
            let scope = &mut v8::ContextScope::new(scope, context);
            let g = context.global(scope);
            unsafe extern "C" fn leave(_: *mut std::ffi::c_void, _: usize, _: *mut std::ffi::c_void) {}
            // the numbers both sides write: `Link` has them for as long as this lives
            let store = unsafe { v8::ArrayBuffer::new_backing_store_from_ptr(live.link.now().cast(), crate::live::NOW * 8, leave, core::ptr::null_mut()) }.make_shared();
            let (k, v) = (v8::String::new(scope, "__buffer").unwrap(), v8::ArrayBuffer::with_backing_store(scope, &store));
            g.set(scope, k.into(), v.into());
            for (name, f) in [("__log", v8::Function::new(scope, say)), ("__num", v8::Function::new(scope, number)), ("__ask", v8::Function::new(scope, ask))] { let k = v8::String::new(scope, name).unwrap(); g.set(scope, k.into(), f.unwrap().into()); }
            v8::tc_scope!(let scope, scope);
            let code = v8::String::new(scope, &(crate::live::FLOOR.to_string() + PAGE)).unwrap();
            let mut ok = v8::Script::compile(scope, code, None).and_then(|s| s.run(scope)).is_some();
            if ok {
                ok = compile(scope, "main", main).is_some_and(|m| m.instantiate_module(scope, find) == Some(true) && m.evaluate(scope).is_some() && {
                    scope.perform_microtask_checkpoint();
                    if m.get_status() == v8::ModuleStatus::Errored { let e = m.get_exception(); *state.failed.borrow_mut() = Some(e.to_rust_string_lossy(scope)) }
                    true
                });
            }
            if let Some(e) = state.failed.borrow_mut().take() { return Err(e) }
            if !ok { return Err(scope.exception().map_or(BUSY.into(), |e| e.to_rust_string_lossy(scope))) }
            let k = v8::String::new(scope, "__call").unwrap();
            let f = g.get(scope, k.into()).and_then(|f| v8::Local::<v8::Function>::try_from(f).ok()).ok_or("the script did not say what to call")?;
            live.call = Some(v8::Global::new(scope, f));
            Ok(())
        })?;
        Ok(live)
    }
    /// what comes of `f`, with the door open and the clock running
    fn timed<T>(&mut self, door: &mut dyn Door, f: impl FnOnce(&mut Self) -> Result<T, String>) -> Result<T, String> {
        self.watch.until.store(self.watch.begun.elapsed().as_millis() as u64 + crate::live::PATIENCE_MS, Ordering::Relaxed);
        let link = self.link.clone();
        let r = link.open(door, || f(self));
        self.watch.until.store(0, Ordering::Relaxed);
        if self.isolate.is_execution_terminating() { self.isolate.cancel_terminate_execution(); return Err(BUSY.into()) }
        r
    }
}
const BUSY: &str = "it was busy for too long and was stopped: look for a loop that never ends";
impl Script for Live {
    fn call(&mut self, what: u32, dt: f64, door: &mut dyn Door) -> Result<String, String> {
        self.timed(door, |live| {
            let (Some(context), Some(f)) = (live.context.clone(), live.call.clone()) else { return Err("nothing was loaded".into()) };
            v8::scope_with_context!(let scope, &mut live.isolate, &context);
            v8::tc_scope!(let scope, scope);
            let (f, me) = (v8::Local::new(scope, f), v8::undefined(scope).into());
            let said = [f64::from(what), dt].map(|v| v8::Number::new(scope, v).into());
            let r = f.call(scope, me, &said);
            scope.perform_microtask_checkpoint();
            match r { Some(v) => Ok(v.to_rust_string_lossy(scope)), None => Err(scope.exception().map_or(BUSY.into(), |e| e.to_rust_string_lossy(scope))) }
        })
    }
}
fn link(scope: &mut v8::PinScope) -> Option<Rc<Link>> { scope.get_slot::<Rc<State>>()?.link.clone() }
fn number(scope: &mut v8::PinScope, args: v8::FunctionCallbackArguments, mut rv: v8::ReturnValue) {
    let Some(l) = link(scope) else { return };
    let mut a = [f64::NAN; 6];
    for (i, v) in a.iter_mut().enumerate().take(args.length() as usize) { *v = args.get(i as i32).number_value(scope).unwrap_or(f64::NAN) }
    rv.set_double(l.num(&a));
}
fn ask(scope: &mut v8::PinScope, args: v8::FunctionCallbackArguments, mut rv: v8::ReturnValue) {
    let Some(l) = link(scope) else { return };
    let (what, json) = (args.get(0).to_rust_string_lossy(scope), args.get(1).to_rust_string_lossy(scope));
    if let Some(s) = v8::String::new(scope, &l.ask(&what, &json)) { rv.set(s.into()) }
}
