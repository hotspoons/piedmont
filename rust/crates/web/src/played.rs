//! A TypeScript game run by the page's own engine. The numbers both sides write are the script's here, because a page's
//! memory moves when it grows: they are copied over before and after every call.
use js_sys::{Float64Array, Function};
use piedmont_script::{Door, Link, Script};
use std::{cell::RefCell, rc::Rc};
use wasm_bindgen::prelude::*;

thread_local! { static LINK: RefCell<Option<Rc<Link>>> = const { RefCell::new(None) } }
fn link() -> Option<Rc<Link>> { LINK.with_borrow(Clone::clone) }
fn take(l: &Link, now: &Float64Array) { let mut n = l.numbers(); now.copy_to(&mut n); l.set(n) }

/// `__num` of script/native.ts. It is asked while the game is being called, so it is not the page's own.
#[wasm_bindgen]
pub fn num(now: &Float64Array, q: f64, a: f64, b: f64, c: f64, d: f64, e: f64) -> f64 {
    link().map_or(f64::NAN, |l| through(&l, now, &[q, a, b, c, d, e]))
}
pub fn through(l: &Link, now: &Float64Array, a: &[f64; 6]) -> f64 {
    take(l, now);
    let r = l.num(a);
    now.copy_from(&l.numbers());
    r
}
/// `__ask`
#[wasm_bindgen]
pub fn ask(what: &str, json: &str) -> String { link().map_or_else(|| "null".into(), |l| l.ask(what, json)) }

pub struct Played { call: Function, now: Float64Array, link: Rc<Link> }
impl Played {
    /// `call` is `__call`, and with 5 it begins the game
    pub fn open(call: Function, now: Float64Array, link: Rc<Link>, door: &mut dyn Door) -> Result<Self, String> {
        LINK.set(Some(link.clone()));
        let mut p = Played { call, now, link };
        p.call(5, 0.0, door)?;
        Ok(p)
    }
}
impl Script for Played {
    fn call(&mut self, what: u32, dt: f64, door: &mut dyn Door) -> Result<String, String> {
        self.now.copy_from(&self.link.numbers());
        let r = self.link.open(door, || self.call.call2(&JsValue::NULL, &what.into(), &dt.into()));
        take(&self.link, &self.now);
        let text = |v: JsValue| js_sys::JsString::from(js_sys::Reflect::get(&v, &"message".into()).ok().filter(|m| m.is_string()).unwrap_or(v)).into();
        match r { Ok(v) => Ok(v.as_string().or_else(|| v.as_f64().map(|n| n.to_string())).unwrap_or_default()), Err(e) => Err(text(e)) }
    }
}
