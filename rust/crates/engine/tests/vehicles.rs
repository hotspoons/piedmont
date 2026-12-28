//! Every vehicle file in the library, resolved, and each car's numbers, against the TypeScript's bits (tools/car-fixtures.mjs).
use piedmont_engine::vehicles::{Drive, Library, Profile};
use serde_json::Value;

fn flat(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(flat).collect::<Vec<_>>().join(",")),
        Value::Object(o) => { let mut k: Vec<_> = o.iter().collect(); k.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16())); format!("{{{}}}", k.iter().map(|(k, v)| format!("{k}:{}", flat(v))).collect::<Vec<_>>().join(",")) }
        Value::Number(n) => format!("{:016x}", n.as_f64().unwrap().to_bits()),
        v => v.to_string(),
    }
}
fn hash(s: &str) -> String { format!("{:016x}", s.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3))) }

#[test]
fn every_file_as_the_game_reads_it() {
    let (lib, want) = (Library::default(), include_str!("fixtures/vehicles.txt"));
    let (mut defs, mut cars) = (0, 0);
    for l in want.lines() {
        let f: Vec<&str> = l.split(' ').collect();
        match f[0] {
            "def" => { let d = lib.resolve(f[1]).unwrap(); assert_eq!(hash(&flat(&d)), f[2], "{}: {}", f[1], flat(&d)); defs += 1 }
            "profile" => {
                let p = lib.car(f[1], None).unwrap().profile;
                assert_eq!(match p.drive { Drive::Awd => "awd", Drive::Fwd => "fwd", Drive::Rwd => "rwd" }, f[2]);
                let mut n = 0;
                for (k, v) in f[3..].iter().map(|s| s.split_once('=').unwrap()) { assert_eq!(p.get(k).map(|v| format!("{:016x}", v.to_bits())).as_deref(), Some(v), "{} {k}", f[1]); n += 1 }
                assert_eq!(n, Profile::KEYS.iter().filter(|k| p.get(k).is_some()).count());
                cars += 1;
            }
            "vmax" => assert_eq!(format!("{:016x}", lib.car(f[1], None).unwrap().vmax.to_bits()), f[2], "{}", f[1]),
            _ => {
                let s = lib.car(f[1], None).unwrap().spec;
                let ours = [s.mass, s.half_length, s.half_height, s.half_width, s.com_x, s.com_y, s.wheelbase, s.track, s.wheel_radius, s.axle_y].map(|v| format!("{:016x}", v.to_bits()));
                assert_eq!(ours.iter().map(String::as_str).collect::<Vec<_>>(), f[2..], "{}", f[1]);
            }
        }
    }
    assert!(defs == lib.ids().count() && cars > 10, "{defs} {cars}");
}
#[test]
fn a_file_that_is_wrong_says_so() {
    let mut l = Library::default();
    assert!(l.add("{").unwrap_err().contains("not a vehicle file"));
    l.add(r#"{"vehicle":1,"id":"a","name":"A","extends":"nobody"}"#).unwrap();
    assert!(l.resolve("a").unwrap_err().contains("no such vehicle"));
    l.add(r#"{"vehicle":1,"id":"b","name":"B","extends":"c"}"#).unwrap();
    l.add(r#"{"vehicle":1,"id":"c","name":"C","extends":"b"}"#).unwrap();
    assert!(l.resolve("b").unwrap_err().contains("extends itself"));
    assert!(l.car("horse", None).unwrap_err().contains("car model only"));
}
