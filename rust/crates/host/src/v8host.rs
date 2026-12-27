//! V8: what Chrome and Node run. Compiles what is run often, and is the size of everything else here together.
use crate::script::{Library, World, FLOOR};
use std::{cell::RefCell, collections::HashMap, rc::Rc, sync::Once};

struct State { world: *mut World, lib: Library, modules: RefCell<HashMap<String, v8::Global<v8::Module>>>, log: Box<dyn Fn(String)>, failed: RefCell<Option<String>> }

/// Runs `main` as a module, and whatever it is waiting for. What it logs goes to `log`.
pub fn run(w: &mut World, lib: &Library, main: &str, log: impl Fn(String) + 'static) -> Result<(), String> {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| { v8::V8::initialize_platform(v8::new_default_platform(0, false).make_shared()); v8::V8::initialize(); });
    let views = w.views();
    let count = w.count() as f64;
    let isolate = &mut v8::Isolate::new(v8::CreateParams::default().heap_limits(0, 512 << 20));
    let state = Rc::new(State { world: w, lib: lib.clone(), modules: RefCell::default(), log: Box::new(log), failed: RefCell::default() });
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
    let code = v8::String::new(scope, &FLOOR.replace("const floor", "var floor")).unwrap();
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
