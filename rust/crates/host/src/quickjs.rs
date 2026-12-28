//! QuickJS: small, starts at once, interprets; builds anywhere, also where a program may not make code as it runs.
use crate::{live::{Door, Link, Script}, script::{Library, World, FLOOR, PAGE}};
use rquickjs::{context::EvalOptions, function::Rest, loader::{Loader, Resolver}, module::Declared, qjs, CatchResultExt, Context, Ctx, Function, Module, Runtime, Value};
use std::{cell::Cell, rc::Rc, time::{Duration, Instant}};

struct Finder;
impl Resolver for Finder { fn resolve<'js>(&mut self, _: &Ctx<'js>, _: &str, name: &str, _: Option<rquickjs::loader::ImportAttributes<'js>>) -> rquickjs::Result<String> { Ok(Library::key(name)) } }
impl Loader for Library {
    fn load<'js>(&mut self, ctx: &Ctx<'js>, name: &str, _: Option<rquickjs::loader::ImportAttributes<'js>>) -> rquickjs::Result<Module<'js, Declared>> {
        let text = self.text(name).map_err(|e| rquickjs::Error::new_loading_message(name, e))?;
        Module::declare(ctx.clone(), name, text)
    }
}
/// Runs `main` as a module, and whatever it is waiting for. What it logs goes to `log`.
pub fn run(w: &mut World, lib: &Library, main: &str, log: impl Fn(String) + 'static) -> Result<(), String> {
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    rt.set_loader(Finder, lib.clone());
    rt.set_memory_limit(256 << 20);
    let views = w.views();
    let count = w.count() as f64;
    let w: *mut World = w;
    Context::full(&rt).map_err(|e| e.to_string())?.with(|ctx| {
        let go = || -> rquickjs::Result<()> {
            let g = ctx.globals();
            for (name, (at, len)) in ["__cars", "__which", "__part"].into_iter().zip(views) {
                // the core's memory itself, which outlives the script and is not the script's to free
                let v = unsafe { Value::from_raw(ctx.clone(), qjs::JS_NewArrayBuffer(ctx.as_raw().as_ptr(), at, len as _, 0, None, core::ptr::null_mut(), false)) };
                g.set(name, v)?;
            }
            g.set("__layout", World::layout())?;
            g.set("__count", count)?;
            g.set("__log", Function::new(ctx.clone(), move |s: String| log(s))?)?;
            g.set("__op", Function::new(ctx.clone(), move |ctx: Ctx<'_>, a: Rest<f64>| {
                unsafe { World::op(w, a[0], &a[1..], &mut |kind, n, dt| ctx.globals().get::<_, Function>("__each").and_then(|f| f.call((kind, n as u32, dt))).unwrap_or(false)) }
            })?)?;
            let mut o = EvalOptions::default();
            o.global = true;
            ctx.eval_with_options::<(), _>(FLOOR.replace("const floor", "var floor") + PAGE, o)?;
            Module::evaluate(ctx.clone(), "main", main)?.finish::<()>()
        };
        go().catch(&ctx).map_err(|e| e.to_string())
    })
}

/// a game that is played: `v8host::Live`, by an interpreter
pub struct Live { context: Context, link: Rc<Link>, until: Rc<Cell<Option<Instant>>> }
impl Live {
    pub fn open(lib: &Library, main: &str, link: Rc<Link>, door: &mut dyn Door) -> Result<Self, String> {
        let rt = Runtime::new().map_err(|e| e.to_string())?;
        rt.set_loader(Finder, lib.clone());
        rt.set_memory_limit(256 << 20);
        let until = Rc::new(Cell::new(None::<Instant>));
        let u = until.clone();
        rt.set_interrupt_handler(Some(Box::new(move || u.get().is_some_and(|t| Instant::now() > t))));
        let live = Live { context: Context::full(&rt).map_err(|e| e.to_string())?, link, until };
        live.timed(door, |ctx| {
            let g = ctx.globals();
            // the numbers both sides write: `Link` has them for as long as this lives
            let v = unsafe { Value::from_raw(ctx.clone(), qjs::JS_NewArrayBuffer(ctx.as_raw().as_ptr(), live.link.now().cast(), (crate::live::NOW * 8) as _, 0, None, core::ptr::null_mut(), false)) };
            g.set("__buffer", v)?;
            let (a, b, c) = (live.link.clone(), live.link.clone(), live.link.clone());
            g.set("__log", Function::new(ctx.clone(), move |s: String| a.log.borrow_mut().push(s))?)?;
            g.set("__num", Function::new(ctx.clone(), move |v: Rest<f64>| { let mut a = [f64::NAN; 6]; for (a, v) in a.iter_mut().zip(v.iter()) { *a = *v } b.num(&a) })?)?;
            g.set("__ask", Function::new(ctx.clone(), move |what: String, json: String| c.ask(&what, &json))?)?;
            let mut o = EvalOptions::default();
            o.global = true;
            ctx.eval_with_options::<(), _>(crate::live::FLOOR.to_string() + PAGE, o)?;
            Module::evaluate(ctx.clone(), "main", main)?.finish::<()>()
        })?;
        Ok(live)
    }
    fn timed<T>(&self, door: &mut dyn Door, f: impl FnOnce(&Ctx) -> rquickjs::Result<T>) -> Result<T, String> {
        self.until.set(Some(Instant::now() + Duration::from_millis(crate::live::PATIENCE_MS)));
        let r = self.link.open(door, || self.context.with(|ctx| {
            let r = f(&ctx).catch(&ctx).map_err(|e| e.to_string());
            // whatever is waiting for a promise; there is no safe call for it in this version
            let mut of = core::ptr::null_mut();
            unsafe { let rt = qjs::JS_GetRuntime(ctx.as_raw().as_ptr()); while qjs::JS_ExecutePendingJob(rt, &mut of) > 0 {} }
            r
        }));
        self.until.set(None);
        r
    }
}
impl Script for Live {
    fn call(&mut self, what: u32, dt: f64, door: &mut dyn Door) -> Result<String, String> { self.timed(door, |ctx| ctx.globals().get::<_, Function>("__call")?.call::<_, rquickjs::Coerced<String>>((what, dt)).map(|s| s.0)) }
}
