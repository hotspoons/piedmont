//! The example files are what the writer makes, and they read without a fault. The bake is tested against the same files.
//! After a change that is meant: `WRITE_EXAMPLE=1 cargo test -p piedmont-world --test example`.
use piedmont_world::{block::Block, check::check, land::Land, made};
use std::{collections::BTreeMap, fs, path::{Path, PathBuf}};

fn dir() -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).join("example") }
fn files(d: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
    for e in fs::read_dir(d).expect("the example is there") {
        let p = e.unwrap().path();
        if p.is_dir() { files(&p, out) } else { out.insert(p.strip_prefix(dir()).unwrap().to_str().unwrap().replace('\\', "/"), fs::read(&p).unwrap()); }
    }
}
#[test]
fn the_example_is_what_is_written_and_reads_without_a_fault() {
    let made: BTreeMap<String, Vec<u8>> = made::world().unwrap().into_iter().collect();
    if std::env::var_os("WRITE_EXAMPLE").is_some() {
        let _ = fs::remove_dir_all(dir());
        for (name, b) in &made { let p = dir().join(name); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, b).unwrap() }
    }
    let mut there = BTreeMap::new();
    files(&dir(), &mut there);
    assert_eq!(there.keys().collect::<Vec<_>>(), made.keys().collect::<Vec<_>>());
    for (name, b) in &made { assert!(there[name] == *b, "{name} is another") }
    let f = check(&|n| there.get(n).cloned().ok_or_else(|| format!("no {n}"))).unwrap();
    assert!(f.wrong.is_empty(), "{:#?}", f.wrong);
    // four grounds, four lands, two leaves and one middle block; Long Road crosses two edges, and three ends leave the world
    assert_eq!((f.files, f.joined, f.open, f.sides), (11, 2, 3, 4));
}
#[test]
fn the_check_finds_what_is_missing_or_another() {
    let made: BTreeMap<String, Vec<u8>> = made::world().unwrap().into_iter().collect();
    for name in made.keys().filter(|n| *n != "world.json") {
        assert!(!check(&|n| if n == name { Err("gone".into()) } else { Ok(made[n].clone()) }).unwrap().wrong.is_empty(), "{name} gone");
        assert!(!check(&|n| { let mut b = made[n].clone(); if n == name { b[20] ^= 1 } Ok(b) }).unwrap().wrong.is_empty(), "{name} changed");
    }
}
#[test]
fn the_pond_is_cut_and_the_house_is_whole_in_both() {
    let made: BTreeMap<String, Vec<u8>> = made::world().unwrap().into_iter().collect();
    let mut lands = vec![];
    for (z, x, y) in [(9, 399, 145), (9, 400, 145)] {
        let b = made.iter().filter(|(n, _)| n.ends_with(".index")).find_map(|(_, b)| Block::read(b.clone(), (z, x, y)).ok()).unwrap();
        for (id, t) in b.tiles { if let Some(f) = t.file(piedmont_world::LAND) { lands.push(Land::read(made[&f.path().unwrap()].clone(), id).unwrap()) } }
    }
    assert_eq!(lands.len(), 4);
    let of = |id: &str| lands.iter().flat_map(|l| &l.things).filter(|t| t.id == id).collect::<Vec<_>>();
    let (pond, house) = (of("s201"), of("b301"));
    assert!(pond.len() == 2 && pond.iter().all(|t| t.parts[0].points.iter().any(|p| p.cut)));
    assert!(house.len() == 2 && house.iter().all(|t| t.parts[0].points.len() == 4));
    for t in [pond, house] { assert_eq!(t.iter().filter(|t| t.builds).count(), 1) }
}
