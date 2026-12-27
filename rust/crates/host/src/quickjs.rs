//! QuickJS: small, starts at once, interprets; builds anywhere, also where a program may not make code as it runs.
use crate::script::{Library, World, FLOOR};
use rquickjs::{context::EvalOptions, function::Rest, loader::{Loader, Resolver}, module::Declared, qjs, CatchResultExt, Context, Ctx, Function, Module, Runtime, Value};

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
            ctx.eval_with_options::<(), _>(FLOOR.replace("const floor", "var floor"), o)?;
            Module::evaluate(ctx.clone(), "main", main)?.finish::<()>()
        };
        go().catch(&ctx).map_err(|e| e.to_string())
    })
}
