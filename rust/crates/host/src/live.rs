//! A TypeScript game in the native engine: `piedmont-script` with V8 or QuickJS to run it.
use crate::script::Library;
use piedmont_engine::Game;
pub use piedmont_script::*;
use std::{cell::RefCell, path::Path, rc::Rc};

/// `dist` is what `tools/build-script.mjs` made.
#[cfg_attr(not(any(feature = "v8", feature = "quickjs")), allow(unused_variables))]
pub fn attach(g: &mut Game, file: &Path, dist: &Path, engine: &str) -> Result<Rc<RefCell<Program>>, String> {
    if !dist.join("lib/native.js").exists() { return Err(format!("the game's own modules are not in {}: run `node rust/tools/build-script.mjs`", dist.display())) }
    let mut lib = Library::new(dist);
    lib.main = Some(file.into());
    hang(g, |link, door| match engine {
        #[cfg(feature = "v8")]
        "v8" => crate::v8host::Live::open(&lib, MAIN, link, door).map(|s| Box::new(s) as _),
        #[cfg(feature = "quickjs")]
        "quickjs" => crate::quickjs::Live::open(&lib, MAIN, link, door).map(|s| Box::new(s) as _),
        e => Err(format!("this build has no script engine called \"{e}\"")),
    }).map_err(|e| format!("{}: {e}", file.display()))
}
