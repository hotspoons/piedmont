//! When each kind of thing is there against the ground under it, for a camera that goes over the land at some speed or is
//! put down elsewhere at once: by the clock on the wall, sixty pictures a second, with the threads a player has. Nothing is drawn.
use crate::{gpu::{backends, finish, instance, open}, options::Options};
use piedmont_engine::{fly::Fly, hand::{Fetched, Post}, site::{Beside, Budget, Key, Site, MB, OUTER}, Game};
use piedmont_os::{now, Disk, Pacer, Place};
use piedmont_render::{Scene, COLOR};
use piedmont_view::Dress;
use std::{cell::RefCell, collections::{BTreeMap, VecDeque}, rc::Rc};

/// m: how far off a thing that is not there yet would be missed: its place, and where the bays and cars of a fine piece begin to be seen
const MISSED: [f64; 2] = [1500.0, 350.0];
/// when each was first there, s, and how far off the piece was then, m
type First = BTreeMap<Key, (f64, f64)>;
const KINDS: [&str; 5] = ["ground, read", "piece, any", "piece, whole", "signals lit", "parked cars"];
/// One thread for all of it, as a page has: a file is there `LATE` after it was asked for, and what is made of them is
/// made in some milliseconds of each picture.
const LATE: f64 = 0.06;
struct Hand { place: Place, post: Rc<RefCell<Post>>, coming: VecDeque<(f64, u32, String)>, ms: f64 }
impl Hand {
    fn turn(&mut self) {
        let mut p = self.post.borrow_mut();
        for l in p.wanted().lines() { if let Some((i, n)) = l.split_once(' ') { self.coming.push_back((now() + LATE, i.parse().unwrap_or(0), n.into())) } }
        while self.coming.front().is_some_and(|c| c.0 <= now()) { if let Some((_, i, n)) = self.coming.pop_front() { p.arrived(i, self.place.read(&n)) } }
        p.until = now() + self.ms / 1000.0;
    }
}
/// the middle one, the one nine of ten are under, and the last
fn say(v: &mut [f64]) -> String { v.sort_by(f64::total_cmp); if v.is_empty() { return "-".into() } format!("{:.2} / {:.2} / {:.2}", v[v.len() / 2], v[v.len() * 9 / 10], v[v.len() - 1]) }
pub fn run(mut g: Game, o: &Options) -> Result<(), String> {
    let (gpu, _) = open(instance(backends(o.backend.as_deref())?), None, false)?;
    let mut s = Scene::new(&gpu, COLOR, &piedmont_view::stuff());
    let from = g.world.here();
    let place = o.files.as_ref().ok_or("--pace wants a map")?;
    let mut hand = o.hand.map(|ms| Hand { place: place.clone(), post: Rc::default(), coming: VecDeque::new(), ms });
    let mut d = Dress::new(match &hand { Some(h) => Box::new(Fetched::new(h.post.clone(), now, false)), None => Box::new(Disk::new(place, "scene")) }, o.grown(&g.world).day, 1).with(&g.world.makers);
    if let Some(h) = &mut hand {
        let (text, p) = place.open()?;
        let [bridges, outer, around] = ["bridges.json", OUTER, piedmont_engine::joined::AROUND].map(|f| p.read(f).ok().and_then(|b| String::from_utf8(b).ok()));
        let mut site = Site::read_among(text, Beside { bridges: bridges.as_deref(), outer: outer.as_deref() }, around.as_deref(), Box::new(Fetched::new(h.post.clone(), now, true)))?;
        site.allow(Budget { here: 256 * MB, card: 640 * MB });
        // (until all that is near is there and dressed, as fast as it goes)
        let ms = std::mem::replace(&mut h.ms, 200.0);
        loop {
            h.turn();
            site.stream(from[0], from[2]);
            d.sync(&gpu, &mut s, Some(&mut site), false);
            if site.waiting() == 0 && d.waiting() == 0 { break }
        }
        h.ms = ms;
        g.world.site = Some(site);
    }
    if hand.is_none() { d.sync(&gpu, &mut s, g.world.site.as_mut(), true) }
    let mut at = [from[0], from[2]];
    for leg in &o.pace {
        let ([vx, vz], jump) = match &leg[..] { [speed, way] => ([speed * way.to_radians().sin(), -speed * way.to_radians().cos()], false), _ => ([0.0; 2], true) };
        if let (true, [x, y, _]) = (jump, &leg[..]) { at = [*x, -y] }
        let (began, mut pace, mut first) = (now(), Pacer::new(Some(60.0)), [const { First::new() }; 5]);
        // piece and seconds in which something was missing near by: the ground, what a whole piece has, its lit signals, its cars; and the plan and the traffic's streets
        let (mut none, mut work, mut was, mut whole) = ([0.0; 6], vec![], began, None);
        loop {
            let t = now() - began;
            let dt = (now() - was).max(1e-3); was = now();
            at = [at[0] + vx * dt, at[1] + vz * dt];
            let y = g.world.ground(at[0], at[1]).unwrap_or(40.0) + 40.0;
            let way = if jump { [0.0, -1.0] } else { let l = vx.hypot(vz).max(1e-9); [vx / l, vz / l] };
            g.world.fly = Some(Fly::from([at[0], y, at[1]], [at[0] + way[0] * 60.0, y - 12.0, at[1] + way[1] * 60.0]));
            if let Some(h) = &mut hand { h.turn() }
            g.frame(dt);
            d.up = 40.0;
            d.sync(&gpu, &mut s, g.world.site.as_mut(), false);
            let _ = gpu.device.poll(wgpu::PollType::Poll);
            work.push((now() - was) * 1e3);
            let w = g.world.site.as_ref().ok_or("--pace wants a map")?;
            let mut all = true;
            for (k, off) in w.off(at[0], at[1], MISSED[0]) {
                let (tile, on) = (w.tiles.get(&k), d.shows(k));
                let has = [tile.is_some(), on.is_some(), on == Some(true), w.drawn.get(&k).is_some_and(|t| t.heads.get().is_some()), w.drawn.get(&k).is_some_and(|t| t.cars.get().is_some())];
                for i in 0..5 { if has[i] { first[i].entry(k).or_insert((t, off)); } }
                if !has[1] { none[0] += dt; all = false }
                // (what is wanted of a piece that is on the card)
                if off < MISSED[1] { all &= has[2]; if !has[2] { none[1] += dt } if has[1] && !has[3] { none[2] += dt } if has[2] && !has[4] { none[3] += dt } }
            }
            if !w.near(at[0], at[1]) { none[4] += dt; all = false }
            if g.world.traffic.as_ref().is_some_and(|r| !r.t.d.net.nodes.iter().any(|n| (n.x - at[0]).hypot(-n.y - at[1]) < 1000.0)) { none[5] += dt }
            if all && whole.is_none() { whole = Some(t) }
            if jump && whole.is_some_and(|w| t > w + 1.0) || t > if jump { 60.0 } else { o.seconds.unwrap_or(30.0) } { break }
            pace.wait();
        }
        if jump { println!("\nput down at {:.0}, {:.0}: all within {} m, and whole within {}, after {}", at[0], -at[1], MISSED[0], MISSED[1], whole.map_or("more than a minute".into(), |w| format!("{w:.2} s"))) } else { println!("\n{:.0} m/s for {:.0} s, to {:.0}, {:.0}", leg[0], now() - began, at[0], -at[1]) }
        println!("  {:<14} {:>6}  after its ground is drawn, s: middle / 9 of 10 / last   how far off then, m: nearest / middle", "", "pieces");
        for (i, k) in KINDS.iter().enumerate() {
            // (those that were there from the first picture say nothing)
            let new: Vec<_> = first[i].iter().filter(|f| f.1 .0 > 0.05).collect();
            let mut late: Vec<f64> = new.iter().filter_map(|(k, f)| Some(f.0 - first[1].get(k)?.0)).collect();
            let mut off: Vec<f64> = new.iter().map(|f| f.1 .1).collect();
            off.sort_by(f64::total_cmp);
            println!("  {k:<14} {:>6}  {:<40} {}", new.len(), say(&mut late), if off.is_empty() { "-".into() } else { format!("{:.0} / {:.0}", off[0], off[off.len() / 2]) });
        }
        println!("  missing, pieces x seconds: ground within {} m {:.1}; within {} m whole pieces {:.1}, signals out on a drawn piece {:.2}, cars gone from a whole one {:.2}; seconds without the plan of here {:.2}, without streets for the traffic {:.2}", MISSED[0], none[0], MISSED[1], none[1], none[2], none[3], none[4], none[5]);
        println!("  this thread, ms a picture: {}", say(&mut work));
    }
    finish(&gpu)
}
