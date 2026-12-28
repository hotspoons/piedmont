//! What a browser does for the game's code, done without one: `modules` runs WebAssembly (wasmtime), `script`
//! runs TypeScript (V8, or QuickJS), and both reach the core through `piedmont_core::hooks`.
pub mod live;
pub mod modules;
#[cfg(feature = "quickjs")]
pub mod quickjs;
pub mod script;
#[cfg(feature = "v8")]
pub mod v8host;
