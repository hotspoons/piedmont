//! A file dropped in becomes something that drives, whoever made it and however; and one that lies does no harm.
use piedmont_model::{find::Told, from::Wish, glb::{read, Limits}, made::{again, Joint, Model, LEVELS, TRIANGLES}, make, now, sample::{glb, whole, Sort, Way, SORTS}, skin::unpacked, words::Mark, Pace};
use serde_json::json;

fn made(bytes: &[u8]) -> Result<Model, String> { now(make(bytes, &Wish::new("x", "X", "x.glb"), &Told::default(), 96 << 20, &|b, s| Box::pin(async move { unpacked(&b, s) }), &Pace::none())) }
/// each wheel turns about its own middle, and stands where the sample put it
fn right(sort: Sort, m: &Model, what: &str) {
    let r = m.rig.as_ref().expect(what);
    let (count, layout, radius) = match sort { Sort::Car => (4, "car", 0.33), Sort::Motorcycle => (2, "motorcycle", 0.31), Sort::Lorry => (6, "truck", 0.5), _ => (3, "trike", 0.27) };
    assert_eq!((r.wheels.len(), r.rig.layout.as_str()), (count, layout), "{what}");
    let first = r.wheel(0).0.is;
    assert!((first.radius - radius).abs() < 0.03, "{what}: {first:?}");
    assert!(first.at[0] > 0.2, "{what}: the front is behind");
    for i in 0..count {
        let own: Vec<_> = m.parts.iter().filter(|p| p.joint == Joint::Wheel(i as u8)).collect();
        assert!(own.len() >= 2, "{what}: wheel {i} is {own:?}");
        let c = r.wheel(i).0.is;
        for p in own { for k in 0..LEVELS {
            let (from, n) = p.levels[k];
            let far = m.idx[from as usize..(from + n) as usize].iter().map(|i| { let a = m.points[*i as usize].at; f64::from(a[0].hypot(a[1])) }).fold(0.0, f64::max);
            assert!(far < c.radius * 1.03, "{what}: {far} of {}", c.radius);
        } }
    }
}
#[test]
fn each_sort_is_found_however_it_was_handed_over() {
    for sort in SORTS {
        for (what, way) in [("tidy", Way::default()), ("badly named", Way { named: false, ..Way::default() }), ("in centimetres", Way { unit: 100.0, ..Way::default() }), ("on its back", Way { z_up: true, named: false, ..Way::default() }), ("one mesh", Way { one: true, named: false, ..Way::default() })] {
            let m = made(&glb(sort, way)).unwrap_or_else(|e| panic!("{sort:?} {what}: {e}"));
            right(sort, &m, &format!("{sort:?} {what}"));
            // what the vehicle file says of it makes the same again
            let n = now(again(&glb(sort, way), m.def.as_ref().unwrap(), 96 << 20, &|b, s| Box::pin(async move { unpacked(&b, s) }), &Pace::none())).unwrap();
            assert_eq!((n.points.len(), n.idx.len(), n.parts.len()), (m.points.len(), m.idx.len(), m.parts.len()));
            let has = |k: Mark| m.points.iter().any(|p| p.n[3] == k as i8);
            assert!(has(Mark::Head) && has(Mark::Tail), "{sort:?} {what}: {:?}", m.says.missing);
            if way.named { assert_eq!(has(Mark::Left), sort == Sort::Car); assert_eq!(has(Mark::Glass), matches!(sort, Sort::Car | Sort::Lorry)) }
        }
    }
}
#[test]
fn it_gets_plainer_further_off() {
    // (nothing here is near the most, so the copies are made of a ball of many)
    let m = made(&glb(Sort::Lorry, Way::default())).unwrap();
    for k in 0..LEVELS { let n: usize = m.parts.iter().map(|p| p.levels[k].1 as usize / 3).sum(); assert!(n <= TRIANGLES[k].max(m.parts.len() * 60 + 400), "{k}: {n}") }
    assert!(m.weight() < 4 << 20)
}
#[test]
fn a_file_that_lies_is_refused_in_words_and_never_breaks_anything() {
    let good = glb(Sort::Car, Way::default());
    let file = |b: &[u8]| now(read(b, &Limits::default(), &Pace::none())).map(|f| f.triangles);
    assert!(file(&good).unwrap() > 1000);
    // cut off anywhere
    for n in (0..good.len()).step_by(good.len() / 97) { let _ = file(&good[..n]); }
    // any byte of its table changed: an answer, whatever it is
    let long = u32::from_le_bytes(good[12..16].try_into().unwrap()) as usize;
    let mut seed = 7u64;
    for _ in 0..1500 {
        let mut b = good.clone();
        for _ in 0..3 { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); let r = seed >> 33; b[20 + r as usize % long] = b"0123456789-e.[]{},:\"n"[(r >> 24) as usize % 21] }
        let _ = made(&b);
    }
    let table = |g: serde_json::Value| file(&whole(&g, &[0; 64])).unwrap_err();
    let list = |count: u64| json!({ "nodes": [{ "mesh": 0 }], "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0 } }] }], "accessors": [{ "bufferView": 0, "componentType": 5126, "count": count, "type": "VEC3" }], "bufferViews": [{ "buffer": 0, "byteLength": 64 }], "buffers": [{ "byteLength": 64 }] });
    assert!(table(list(6)).contains("cut short"));
    assert!(table(list(4_000_000_000)).contains("the most is"));
    assert!(table(json!({ "buffers": [{ "uri": "https://example.com/a.bin", "byteLength": 4 }] })).contains("elsewhere"));
    assert!(table(json!({ "images": [{ "uri": "/etc/passwd" }] })).contains("elsewhere"));
    // a node that hangs on itself
    let mut g = list(5); g["nodes"] = json!([{ "mesh": 0, "children": [0] }]); g["scenes"] = json!([{ "nodes": [0] }]);
    assert!(file(&whole(&g, &[0; 64])).is_ok());
}
