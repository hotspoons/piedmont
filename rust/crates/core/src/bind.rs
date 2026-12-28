//! What a script sees of the core's types. One list a type; the TypeScript class and its typings are written out from
//! it (`cargo run -p piedmont-host --bin bindings`), so the two cannot come apart.
use crate::drivers::Car;
use core::mem::{offset_of, size_of};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Is { F64, U32, I32, Usize, Bool }
/// `write`: a script may set it
pub struct Field { pub name: &'static str, pub is: Is, pub at: usize, pub write: bool, pub doc: &'static str }
pub struct Bound { pub name: &'static str, pub doc: &'static str, pub size: usize, pub fields: &'static [Field] }

macro_rules! bound {
    ($t:ident, $name:literal, $doc:literal, $($f:ident $is:ident $how:ident $d:literal),* $(,)?) => {
        Bound { name: $name, doc: $doc, size: size_of::<$t>(), fields: &[$(Field { name: stringify!($f), is: Is::$is, at: offset_of!($t, $f), write: bound!(@ $how), doc: $d }),*] }
    };
    (@ rw) => { true };
    (@ ro) => { false };
}
pub static CAR: Bound = bound!(Car, "Car", "a car in the traffic, and whoever drives it",
    x F64 ro "metres east", y F64 ro "metres north", yaw F64 ro "radians from east, anticlockwise",
    v F64 rw "m/s", half F64 rw "half its length, m",
    road Usize ro "the road it is on, by number", lane I32 ro "0 by the middle", s F64 ro "metres along the road, the way it goes",
    pace F64 rw "how fast it goes for what is allowed, 1 for the driver's own habit",
    keen F64 rw "the share of the limit this driver keeps to", a F64 rw "the hardest it pulls away, m/s²", b F64 rw "the braking it finds comfortable, m/s²",
    t F64 rw "the headway it keeps, s", s0 F64 rw "the gap it leaves standing, m",
    obeys Bool rw "whether a red light means stop", held Bool rw "not driven: it stands, and others see it", out Bool ro "no place on the road just now",
    braking Bool ro "its brake lamps", signal I32 ro "indicator: -1 left, 1 right", gap F64 ro "metres to whoever is ahead", leader I32 ro "who that is, or -1",
    kind U32 ro "what kind of driver, by number: `traffic.assign`",
);

/// the places of the fields in this build, for the script: `{"size":n,"x":n,...}`
pub fn layout(b: &Bound) -> String {
    let f: Vec<String> = b.fields.iter().map(|f| format!("\"{}\":{}", f.name, f.at)).collect();
    format!("{{\"size\":{},{}}}", b.size, f.join(","))
}

/// the TypeScript class for a type: a window on one element of an array in the core's memory
pub fn typescript(b: &Bound) -> String {
    let n = b.name;
    let mut o = format!("/** {} */\nexport class {n} {{\n  /** which one: a window can be moved to another */\n  i = 0\n  constructor(i = 0) {{ this.i = i }}\n", b.doc);
    for f in b.fields {
        let (t, view, shift, get, set) = match f.is {
            Is::F64 => ("number", "F", 3, "", "v"),
            Is::U32 | Is::Usize => ("number", "U", 2, "", "v"),
            Is::I32 => ("number", "I", 2, "", "v"),
            Is::Bool => ("boolean", "B", 0, " !== 0", "v ? 1 : 0"),
        };
        let at = |shift: i32| if shift == 0 { format!("at + this.i * L.size + L.{}", f.name) } else { format!("(at + this.i * L.size + L.{}) >> {shift}", f.name) };
        o += &format!("  /** {} */\n  get {}(): {t} {{ return {view}[{}]{get} }}\n", f.doc, f.name, at(shift));
        if f.write {
            let check = if t == "number" { format!("if (!Number.isFinite(v)) throw new TypeError('{n}.{} is a number'); ", f.name) } else { String::new() };
            o += &format!("  set {}(v: {t}) {{ {check}{view}[{}] = {set} }}\n", f.name, at(shift));
        }
    }
    let names: Vec<String> = b.fields.iter().map(|f| f.name.to_string()).collect();
    o += "}\n";
    format!("// Written by `cargo run -p piedmont-host --bin bindings` from rust/crates/core/src/bind.rs. Not to be changed here.\n\
/** the core's memory, seen four ways, and where the first one lies in it */\nlet F: Float64Array = new Float64Array(0), U: Uint32Array = new Uint32Array(0), I: Int32Array = new Int32Array(0), B: Uint8Array = new Uint8Array(0), at = 0\n\
let L: Record<'size' | '{}', number>\n/** Called again whenever the memory may have moved: every `Car` anybody holds is good again. */\n\
export function look(buffer: ArrayBufferLike, from: number, layout?: string) {{\n  if (layout) L = JSON.parse(layout) as typeof L\n  if (F.buffer !== buffer || F.length === 0) {{ F = new Float64Array(buffer); U = new Uint32Array(buffer); I = new Int32Array(buffer); B = new Uint8Array(buffer) }}\n  at = from\n}}\n\n{o}", names.join("' | '"))
}
