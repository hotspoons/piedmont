//! The same files through the web game's finder and through this one: `PIEDMONT_MODELS`, a folder with each `x.glb` beside
//! `x.json`, which is `{ found, def }` as `rig/findwheels.ts` and `rig/rigfrom.ts` say it.
use piedmont_model::{find::{find, Told}, from::{vehicle, Wish}, glb::{read, Limits}, now, shape::pieces, Pace};
use serde_json::Value;

/// where two of them differ by more than rounding does
fn differ(a: &Value, b: &Value, at: &str, out: &mut Vec<String>) {
    match (a, b) {
        // (what is as usual is left out by one and written by the other)
        (Value::Null, Value::Number(n)) if n.as_f64() == Some(0.0) => {}
        _ if at == ".tab" || at == ".rig.ackermann" && b.is_null() => {}
        (Value::Number(x), Value::Number(y)) => { let (x, y) = (x.as_f64().unwrap(), y.as_f64().unwrap()); if (x - y).abs() > 0.011f64.max(y.abs() * 0.011) { out.push(format!("{at}: {x}, and the web says {y}")) } }
        (Value::Array(x), Value::Array(y)) if x.len() == y.len() => for (i, (x, y)) in x.iter().zip(y).enumerate() { differ(x, y, &format!("{at}[{i}]"), out) },
        (Value::Object(x), Value::Object(y)) => for k in x.keys().chain(y.keys().filter(|k| !x.contains_key(*k))) { differ(&a[k], &b[k], &format!("{at}.{k}"), out) },
        _ => if a != b { out.push(format!("{at}: {a}, and the web says {b}")) }
    }
}
#[test]
#[ignore = "needs PIEDMONT_MODELS"]
fn it_finds_what_the_web_game_finds() {
    let dir = std::env::var("PIEDMONT_MODELS").unwrap();
    let (mut bad, mut n) = (0, 0);
    let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "glb")).collect();
    names.sort();
    for p in names {
        let web: Value = serde_json::from_slice(&std::fs::read(p.with_extension("json")).unwrap()).unwrap();
        let pace = Pace::none();
        let file = now(read(&std::fs::read(&p).unwrap(), &Limits::default(), &pace)).unwrap();
        let f = now(find(&file.tree, &now(pieces(&file.tree, &pace)), &Told::default(), &pace));
        let mut out = vec![];
        match (vehicle(&file.tree, &f, &Wish::new("x", "X", "x.glb")), &web["def"]) {
            (Ok((d, _)), w) if !w.is_null() => differ(&d, w, "", &mut out),
            (Err(e), _) if web["found"]["layout"].is_null() => println!("{}: neither: {e}", p.display()),
            (r, w) => out.push(format!("one of them makes a vehicle of it: {r:?} {w}")),
        }
        differ(&serde_json::json!(f.notes), &web["found"]["notes"], "notes", &mut out);
        // (what somebody should look at is said in other words here)
        if f.doubts.len() != web["found"]["doubts"].as_array().map_or(0, Vec::len) { out.push(format!("{:?}, and the web says {}", f.doubts, web["found"]["doubts"])) }
        n += 1;
        println!("{} {}: {}", if out.is_empty() { "same" } else { bad += 1; "DIFFERS" }, p.file_name().unwrap().to_string_lossy(), out.join("\n    "));
    }
    assert!(n > 0 && bad == 0, "{bad} of {n}")
}
