//! Whoever reads a name on the map can type a part of it and is shown it: on a real map that comes in pieces, through the keys.
//! `PIEDMONT_SEARCH_MAP`: another map than the one that is there.
use piedmont::{engine::{Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_view::Atlas;
use std::{collections::BTreeSet, time::{Duration, Instant}};

const SIZE: [u32; 2] = [1920, 1080];
struct Stand { g: Game, a: Atlas, gpu: Gpu, s: Scene }
impl Stand {
    fn frame(&mut self) { self.a.draw(&self.gpu, &mut self.s, &mut self.g.world, SIZE, 1.0 / 60.0, false); self.gpu.queue.submit([]); self.gpu.device.poll(wgpu::PollType::Poll).unwrap(); }
    /// types it as a player does, and waits until all is read
    fn asks(&mut self, words: &str) -> Vec<String> {
        for _ in 0..40 { self.a.key(&mut self.g.world, "Backspace", true); }
        for c in words.chars() {
            // (some letters no keyboard has here)
            let c = match c { 'é' | 'è' | 'ê' => 'e', 'á' | 'à' | 'â' => 'a', 'ñ' => 'n', 'ó' | 'ö' | 'ô' => 'o', 'ü' | 'ú' => 'u', 'í' => 'i', 'ç' => 'c', c => c };
            let c = match c { ' ' => "Space".into(), '-' => "Minus".into(), '\'' => "Quote".into(), '.' => "Period".into(), ',' => "Comma".into(), c if c.is_ascii_digit() => format!("Digit{c}"), c => format!("Key{}", c.to_ascii_uppercase()) };
            self.a.key(&mut self.g.world, &c, false);
        }
        self.a.hits().map(|h| h.0.to_string()).collect()
    }
}
fn stand() -> Result<Stand, String> {
    let map = std::env::var("PIEDMONT_SEARCH_MAP").ok().or_else(|| ["/workspace/piedmont/data/sites/crofton-bowie-md", "/workspace/maps/live/crofton-bowie-md"].into_iter().find(|p| std::path::Path::new(p).is_dir()).map(Into::into)).ok_or("there is no map in pieces here")?;
    let gpu = gpu::open(gpu::instance(gpu::backends(None)?), None, false)?.0;
    let (site, files) = piedmont_os::map(&Place::find(&map, None)?)?;
    let mut g = Game::new(Start::default(), Some(site))?;
    g.ready(true)?;
    let s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    Ok(Stand { g, a: Atlas::new(Box::new(Disk::new(&files, "map"))), gpu, s })
}
/// what somebody types who saw it: not its first letter, where a word can do without; the inside of its longest word; and that word from its beginning
fn parts(name: &str) -> [String; 3] {
    let words: Vec<&str> = name.split(' ').collect();
    let rest = if words[0].chars().count() > 3 && words[0].chars().all(char::is_alphabetic) { name.chars().skip(1).collect() } else { name.to_string() };
    let long = words.iter().filter(|w| w.chars().all(char::is_alphabetic)).max_by_key(|w| w.chars().count()).copied().unwrap_or(name);
    // (a road that has only a letter and a number has no inside)
    if long.chars().count() < 3 { return [rest, name.into(), name.into()] }
    [rest, long.chars().skip(1).take(long.chars().count().max(5) - 2).collect(), long.to_string()]
}

#[test]
fn every_name_on_the_map_is_found_by_a_part_of_it() {
    let mut st = match stand() { Ok(s) => s, Err(e) => { println!("NOT TRIED: {e}"); return } };
    let at = st.g.world.here();
    let me = [at[0], -at[2]];
    // round the player from near and from far, and a long way off, where they never were
    let looks = [[0.0, 0.0, 1.0], [0.0, 0.0, 0.4], [0.0, 0.0, 0.1], [600.0, -500.0, 0.8], [4000.0, 3000.0, 0.4], [-9000.0, 5000.0, 0.4], [7000.0, -9000.0, 0.4]];
    let (mut names, mut near) = (BTreeSet::new(), BTreeSet::new());
    for (i, [x, y, scale]) in looks.into_iter().enumerate() {
        st.a.see(&mut st.g.world, [me[0] + x, me[1] + y, scale]);
        st.a.settle(&st.gpu, &mut st.s, &mut st.g.world, SIZE);
        names.extend(st.a.labels().into_iter().map(|n| n.to_string()));
        if i == 0 { near = names.clone() }
        println!("look {i}: {} names, {} in all", st.a.labels().len(), names.len());
    }
    assert!(names.len() > 100, "only {} names are on this map", names.len());
    st.a.key(&mut st.g.world, "Slash", false);
    let t = Instant::now();
    let mut most = Duration::ZERO;
    st.frame();
    while st.a.reads() { let f = Instant::now(); st.frame(); most = most.max(f.elapsed()); assert!(t.elapsed() < Duration::from_secs(300), "it reads for ever"); std::thread::sleep(Duration::from_millis(2)) }
    println!("all read after {:.1} s; the slowest picture {:.1} ms", t.elapsed().as_secs_f64(), most.as_secs_f64() * 1000.0);
    let (mut none, mut lost, mut half, mut word, mut slow) = (vec![], vec![], vec![], vec![], Duration::ZERO);
    for n in &names {
        let [rest, long, whole] = parts(n);
        let t = Instant::now();
        let mut hits = st.asks(&rest);
        slow = slow.max(t.elapsed() / rest.len().max(1) as u32);
        // (the map writes Rd where the list says Road)
        let is = |h: &String| h == n || piedmont_view::map::short(h) == piedmont_view::map::short(n);
        // (where so many have that part that the list is full, the name is typed in full)
        if hits.len() == 8 && !hits.iter().any(is) { hits = st.asks(n) }
        if hits.is_empty() { none.push(n) } else if !hits.iter().any(is) { lost.push((n, hits)) }
        // where few enough have it that all are shown it is among them
        let hits = st.asks(&long);
        if hits.len() < 8 && !hits.iter().any(is) { half.push((n, long)) }
        let hits = st.asks(&whole);
        if hits.len() < 8 && !hits.iter().any(is) { word.push(n) }
    }
    println!("{} names: {} with no result, {} not in the list, {} not by half a word; at most {:.2} ms for a key", names.len(), none.len(), lost.len(), half.len(), slow.as_secs_f64() * 1000.0);
    println!("not by a whole word of it: {} of all, {} of the {} nearest the player", word.len(), word.iter().filter(|n| near.contains(**n)).count(), near.len());
    if !lost.is_empty() || !half.is_empty() { println!("not in the list: {lost:?}\nnot by half a word: {half:?}") }
    assert!(word.is_empty(), "not by a whole word: {:?}", &word[..word.len().min(10)]);
    assert!(none.is_empty() && lost.is_empty() && half.is_empty(), "no result: {:?}\nnot in the list: {:?}\nnot by half a word: {:?}", &none[..none.len().min(10)], &lost[..lost.len().min(10)], &half[..half.len().min(10)]);
    // a main road, a part of it
    if names.iter().any(|n| n.contains("Crain")) { assert!(st.asks("rain high").iter().any(|h| h.contains("Crain Highway"))) }
}
