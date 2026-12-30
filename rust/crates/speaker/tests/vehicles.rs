//! Whatever one can be in is heard under power: every row of the library goes for some seconds, on a plain, in the air or on
//! a lake, through the native game's mixer and at the same time through the page's, which is the same crate as WebAssembly
//! called as web/ears.js calls it. (Where the wasm target is not installed, as for tools/test.sh, only the first.)
use piedmont_engine::{files::{Files, Work}, modes::{place::From, row::{Medium, Motion}}, physics::{Layer, Physics}, rapier3d::prelude::ColliderBuilder, site::{Beside, Ground, Site}, vehicles::Library, Game, Start};
use piedmont_mixer::BLOCK;
use piedmont_sound::Sky;
use piedmont_speaker::{Given, Tape, RATE};
use std::{cell::RefCell, collections::{BTreeMap, VecDeque}, path::{Path, PathBuf}, process::Command, rc::Rc, sync::{atomic::{AtomicUsize, Ordering}, Mutex}};
use wasmtime::{Config, Engine, Instance, Memory, Module, Store, TypedFunc};

const SKY: Sky = Sky { sun: 40.0, hour: 12.0, day: 180.0 };
/// the root of the mean square that counts as heard: of what is only pushed or pedalled, and of all the rest
const QUIET: f64 = 4e-4;
const HEARD: f64 = 5e-3;

/* ---- the page's mixer ---- */

struct Page { store: Store<()>, memory: Memory, give: TypedFunc<u32, u32>, take: TypedFunc<(), ()>, clip: TypedFunc<(u32, f32, u32), ()>, block: TypedFunc<u32, u32>, all: Vec<f32> }
impl Page {
    fn new(wasm: &[u8]) -> Page {
        let e = Engine::new(&Config::new()).unwrap();
        let mut s = Store::new(&e, ());
        // (like ears.js it is given nothing to import)
        let i = Instance::new(&mut s, &Module::new(&e, wasm).unwrap(), &[]).unwrap();
        i.get_typed_func::<f32, ()>(&mut s, "boot").unwrap().call(&mut s, RATE as f32).unwrap();
        let memory = i.get_memory(&mut s, "memory").unwrap();
        let (give, take) = (i.get_typed_func(&mut s, "give").unwrap(), i.get_typed_func(&mut s, "take").unwrap());
        let (clip, block) = (i.get_typed_func(&mut s, "clip").unwrap(), i.get_typed_func(&mut s, "block").unwrap());
        Page { store: s, memory, give, take, clip, block, all: vec![] }
    }
    fn put(&mut self, v: &[f32]) {
        let at = self.give.call(&mut self.store, v.len() as u32).unwrap();
        self.memory.write(&mut self.store, at as usize, &v.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap()
    }
    fn hear(&mut self, g: Given) {
        match g {
            Given::Clip(id, rate, n, all) => { self.put(all); self.clip.call(&mut self.store, (id, rate, n as u32)).unwrap() }
            Given::Orders(o) => { self.put(o); self.take.call(&mut self.store, ()).unwrap() }
            Given::Block(e) => {
                self.put(e);
                let (at, mut b) = (self.block.call(&mut self.store, 1).unwrap(), [0; BLOCK * 8]);
                self.memory.read(&self.store, at as usize, &mut b).unwrap();
                self.all.extend(b.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])))
            }
        }
    }
    fn loud(&self) -> f64 { let v = &self.all[self.all.len().saturating_sub(RATE as usize * 2)..]; (v.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / v.len().max(1) as f64).sqrt() }
}
/// built as tools/build-web.sh builds it; none: this computer has no such target
fn page() -> Option<Vec<u8>> {
    const T: &str = "wasm32-unknown-unknown";
    let has = Command::new("rustc").args(["--print", "target-libdir", "--target", T]).output().is_ok_and(|o| Path::new(String::from_utf8_lossy(&o.stdout).trim()).exists());
    if !has { eprintln!("no {T} here: the page's mixer is not heard"); return None }
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let to = root.join("target/page-mixer");
    let done = Command::new(env!("CARGO")).current_dir(&root).env_remove("CARGO_ENCODED_RUSTFLAGS").env("RUSTFLAGS", "-C target-feature=+simd128")
        .args(["rustc", "-q", "--release", "-p", "piedmont-mixer", "--features", "worklet", "--crate-type", "cdylib", "--target", T, "--target-dir"]).arg(&to).status().unwrap();
    assert!(done.success(), "the page's mixer does not build");
    Some(std::fs::read(to.join(T).join("release/piedmont_mixer.wasm")).unwrap())
}

/* ---- where they go ---- */

/// a picture without any colour: heights that are all the lowest
fn png(n: u32) -> Vec<u8> {
    let crc = |b: &[u8]| !b.iter().fold(!0u32, |c, b| (0..8).fold(c ^ u32::from(*b), |c, _| if c & 1 == 1 { c >> 1 ^ 0xedb8_8320 } else { c >> 1 }));
    let rows = vec![0u8; (n * (n * 3 + 1)) as usize];
    let len = rows.len() as u16;
    let mut z = vec![0x78, 1, 1];
    z.extend(len.to_le_bytes()); z.extend((!len).to_le_bytes()); z.extend(&rows);
    z.extend(((u32::from(len) % 65_521) << 16 | 1).to_be_bytes());
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let head = [&n.to_be_bytes()[..], &n.to_be_bytes(), &[8, 2, 0, 0, 0]].concat();
    for (kind, b) in [(b"IHDR", head), (b"IDAT", z), (b"IEND", vec![])] { let all = [&kind[..], &b].concat(); out.extend((b.len() as u32).to_be_bytes()); out.extend(&all); out.extend(crc(&all).to_be_bytes()) }
    out
}
struct Flat(VecDeque<Ground>, Vec<u8>);
impl Files<Ground> for Flat {
    fn want(&mut self, w: Work<Ground>) { let b = if w.name.is_some() { self.1.clone() } else { vec![] }; self.0.push_back(w.make(Ok(b)).finish()) }
    fn arrived(&mut self, _: bool) -> Option<Ground> { self.0.pop_front() }
}
/// a flat map with a lake in its middle, 900 m across and 3 m deep
fn lake() -> Game {
    let list: Vec<_> = (0..25).map(|i| serde_json::json!({ "z": 14, "x": 9400 + i % 5, "y": 4640 + i / 5, "dem": { "zmin": 20, "zscale": 1 }, "naip": false })).collect();
    let (n, pi) = (16_384.0, std::f64::consts::PI);
    let (lon, lat) = (9402.5 / n * 360.0 - 180.0, (pi * (1.0 - 2.0 * 4642.5 / n)).sinh().atan().to_degrees());
    let m = serde_json::json!({ "slug": "x", "bbox": [-2500, -2500, 2500, 2500], "frame": { "anchor": { "lon": lon, "lat": lat, "h": 0 } }, "water": { "areas": [{ "id": "w", "kind": "water", "z": 23, "area_m2": 810_000, "ring": [[-450, -450], [450, -450], [450, 450], [-450, 450]] }] }, "layers": { "pyramid": { "dir": "pyr", "zmax": 14, "zmin": 14, "list": list } } });
    let p = png(64);
    let head = format!(r#"{{"rev":1,"files":{{"dem.png":[0,{}]}}}}"#, p.len());
    let site = Site::read(m.to_string(), Beside { bridges: None, outer: None }, Box::new(Flat(VecDeque::new(), [&(head.len() as u32).to_le_bytes()[..], head.as_bytes(), &p].concat()))).unwrap();
    let mut g = Game::new(Start { traffic: 0, vehicle: "walk".into(), at: Some([0.0, 0.0]), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    assert!(g.ready(true).unwrap());
    g
}

/* ---- the test ---- */

/// how loud it is with the pedal down, and then with the sprint key as well: here, and in the page
struct Heard { power: f64, sprint: f64, page: Option<[f64; 2]>, what: String }
fn hear(id: &str, wasm: Option<&[u8]>) -> Heard {
    let row = Library::default().row(id);
    let wet = row.as_ref().is_ok_and(|r| r.medium == Medium::Water);
    let flies = row.as_ref().is_ok_and(|r| matches!(r.motion, Motion::Air(_)));
    let mut g = if wet { lake() } else {
        let mut g = Game::bare();
        g.world.physics.fixed([0.0; 3], Physics::describe(ColliderBuilder::cuboid(4000.0, 0.1, 4000.0), Layer::Terrain, false));
        g
    };
    g.world.set_mode(id, Some(From { at: [0.0, if wet { 23.5 } else if flies { 300.0 } else { 0.3 }, 0.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap_or_else(|e| panic!("{id}: {e}"));
    let mut tape = Tape::new(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../apps/game/public/sounds")).unwrap();
    let page = wasm.map(|w| Rc::new(RefCell::new(Page::new(w))));
    if let Some(p) = page.clone() { tape.also = Some(Box::new(move |g| p.borrow_mut().hear(g))) }
    let mut run = |g: &mut Game, s: u32| { for _ in 0..s * 60 { g.frame(1.0 / 60.0); tape.tick(&mut g.world, 1.0 / 60.0, &SKY) } (tape.loud(1.0), page.as_ref().map(|p| p.borrow().loud())) };
    g.world.input.press("KeyW");
    let (power, a) = run(&mut g, 4);
    g.world.input.press("ShiftLeft");
    let (sprint, b) = run(&mut g, 3);
    let engine = match &tape.engine { Some(Ok(n)) => n.clone(), Some(Err(e)) => format!("NO ENGINE: {e}"), None => "-".into() };
    Heard { power, sprint, page: a.zip(b).map(|(a, b)| [a, b]), what: format!("{engine}; {}", tape.ears.sfx.heard().iter().take(4).map(|h| format!("{} {:.2}", h.0, h.1)).collect::<Vec<_>>().join(", ")) }
}
#[test]
fn everything_is_heard_under_power_here_and_in_the_page() {
    let (wasm, l) = (page(), Library::default());
    let ids: Vec<String> = l.ids().map(String::from).collect();
    let (next, all) = (AtomicUsize::new(0), Mutex::new(BTreeMap::new()));
    std::thread::scope(|s| for _ in 0..6 { s.spawn(|| while let Some(id) = ids.get(next.fetch_add(1, Ordering::Relaxed)) { let h = hear(id, wasm.as_deref()); all.lock().unwrap().insert(id.clone(), h); }); });
    let (all, mut bad) = (all.into_inner().unwrap(), vec![]);
    for (id, h) in &all {
        println!("{id:18} {:.4} then {:.4}  page {}  {}", h.power, h.sprint, h.page.map_or("-".into(), |p| format!("{:.4} {:.4}", p[0], p[1])), h.what);
        let light = l.row(id).is_ok_and(|r| match &r.motion { Motion::Wheels(w) => r.mass <= 150.0 && w.wheel >= 0.15, Motion::Boat(b) => b.strokes > 0.0, _ => false });
        let least = if light { QUIET } else { HEARD };
        if h.power < least || h.sprint < least || h.what.starts_with("NO ENGINE") { bad.push(format!("{id}: {:.5} then {:.5}, wanted {least}; {}", h.power, h.sprint, h.what)) }
        if let Some(p) = h.page { for (p, n) in p.into_iter().zip([h.power, h.sprint]) { if (p / n - 1.0).abs() > 0.02 { bad.push(format!("{id}: {p:.5} in the page and {n:.5} here")) } } }
    }
    // a jet drowns a car, and its burner the rest of it
    let (jet, car) = (&all["jet"], &all["drive"]);
    if jet.power < car.power || jet.sprint < car.sprint * 1.3 || jet.sprint < jet.power { bad.push(format!("a jet is {:.4} and {:.4}, a car {:.4} and {:.4}", jet.power, jet.sprint, car.power, car.sprint)) }
    assert!(all.len() == ids.len() && all.len() > 40 && bad.is_empty(), "{} of them:\n{}", all.len(), bad.join("\n"));
}
