//! Files from strangers: the example with random changes, for as long as one likes. Nothing may fall, hang, or be let through
//! that a rule forbids. By hand: `FUZZ_S=180 cargo test -p piedmont-world --test fuzz -- --ignored --nocapture`; `FUZZ_SEED` to
//! repeat a run. A short one of it goes with every test.
use piedmont_world::{block::Block, facts, ground::Ground, land::Land, made, root::{Root, DRAFT}, table, Id};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

struct Dice(u64);
impl Dice {
    fn roll(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 }
    fn of(&mut self, n: usize) -> usize { (self.roll() % n.max(1) as u64) as usize }
}
fn spoil(b: &mut Vec<u8>, d: &mut Dice) {
    const ODD: [u32; 9] = [0, 1, 0x7f, 0xff, 0xffff, 0x7fff_ffff, 0x8000_0000, 0xffff_fffe, 0xffff_ffff];
    for _ in 0..1 + d.of(4) {
        if b.is_empty() { return }
        let at = d.of(b.len());
        match d.of(7) {
            0 => b[at] ^= 1 << d.of(8),
            1 => b[at] = d.roll() as u8,
            2 | 3 => { let at = at & !3; if at + 4 <= b.len() { b[at..at + 4].copy_from_slice(&ODD[d.of(ODD.len())].to_le_bytes()) } }
            4 => { let at = at & !3; if at + 4 <= b.len() { let v = u32::from_le_bytes(b[at..at + 4].try_into().unwrap()).wrapping_add(d.of(9) as u32).wrapping_sub(4); b[at..at + 4].copy_from_slice(&v.to_le_bytes()) } }
            5 => b.truncate(at),
            _ => { let (n, from) = (d.of(32).min(b.len() - at), d.of(b.len())); let part: Vec<u8> = b[at..at + n].to_vec(); for (i, v) in part.into_iter().enumerate() { if from + i < b.len() { b[from + i] = v } } }
        }
    }
}
/// one value somewhere in the facts is another
fn twist(v: &mut Value, d: &mut Dice) {
    match v {
        Value::Object(o) if !o.is_empty() && d.of(5) > 0 => { let k = o.keys().nth(d.of(o.len())).unwrap().clone(); if d.of(6) == 0 { o.remove(&k); } else { twist(&mut o[&k], d) } }
        Value::Array(a) if !a.is_empty() && d.of(5) > 0 => { let i = d.of(a.len()); if d.of(6) == 0 { a.remove(i); } else { twist(&mut a[i], d) } }
        v => *v = [Value::Null, json!(true), json!(-1), json!(0), json!(1e300), json!(-1e300), json!(u64::MAX), json!(0.5), json!(""), json!("x"), json!([]), json!({}), json!([[], {}, null, 1]), json!([1, 2])][d.of(14)].clone(),
    }
}
fn run(seconds: f64, seed: u64) {
    let world = made::world().unwrap();
    let ids: Vec<Id> = (0..4).map(|i| (14, made::MID.1 - i % 2, made::MID.2 - i / 2)).chain([(9, 399, 145), (9, 400, 145), (4, 12, 4)]).collect();
    let all: Vec<(&str, Id, Vec<u8>)> = world.iter().map(|(n, b)| {
        let raw = |b: &Vec<u8>| if b.starts_with(b"PMWZ") { table::unpack(b, 1 << 26).unwrap() } else { b.clone() };
        let id = ids.iter().copied().find(|i| if n.ends_with("land") { Land::read(b.clone(), *i).is_ok() } else { n.ends_with("index") && Block::read(b.clone(), *i).is_ok() }).unwrap_or((0, 0, 0));
        (n.as_str(), id, raw(b))
    }).collect();
    let mut d = Dice(seed | 1);
    let (from, mut n, mut taken, mut slow) = (Instant::now(), 0u64, 0u64, Duration::ZERO);
    while from.elapsed().as_secs_f64() < seconds {
        let (name, id, whole) = &all[d.of(all.len())];
        let mut b = whole.clone();
        let mut twisted = false;
        if name.ends_with("land") && d.of(2) == 0 {
            let mut l = Land::read(b, *id).unwrap();
            let i = d.of(l.things.len());
            if let Some(t) = l.things.get_mut(i) { let mut v = Value::Object(std::mem::take(&mut t.facts)); while { twist(&mut v, &mut d); !v.is_object() } {} if let Value::Object(o) = v { t.facts = o } }
            b = l.write_as_it_is().unwrap();
            twisted = true;
        }
        if !twisted || d.of(4) == 0 { spoil(&mut b, &mut d) }
        if d.of(4) == 0 && b.starts_with(b"PMWT") { b = table::pack(&b); if d.of(2) == 0 { spoil(&mut b, &mut d) } }
        let t = Instant::now();
        let ok = match name.rsplit('.').next().unwrap() {
            "land" => Land::read(b, *id).map(|l| { for t in &l.things { facts::check(facts::kind_of(t.kind).unwrap(), t).unwrap() } l.clone().write().expect("what is read can be written"); }).is_ok(),
            "index" => Block::read(b, *id).map(|b| { b.write().expect("what is read can be written"); }).is_ok(),
            "pack" => Ground::read(b).is_ok(),
            _ => Root::read(&b, &[DRAFT]).is_ok(),
        };
        slow = slow.max(t.elapsed());
        n += 1;
        taken += u64::from(ok);
    }
    println!("{n} files, {taken} of them still good, the slowest {slow:?}, seed {seed}");
    assert!(n > 100 && taken > 0 && taken < n && slow < Duration::from_secs(5), "{n} files, {taken} good, {slow:?}");
}
#[test]
fn a_moment_of_it() { run(1.0, 20_261_230) }
#[test]
#[ignore = "by hand: minutes"]
fn for_as_long_as_one_likes() {
    let of = |k: &str| std::env::var(k).ok().and_then(|v| v.parse::<u64>().ok());
    run(of("FUZZ_S").unwrap_or(180) as f64, of("FUZZ_SEED").unwrap_or_else(|| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos() as u64));
}
