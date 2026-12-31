//! What is fired from far off does the same as what is fired from near by: a tree, a pole, a parked car, somebody and a
//! house, shot at from a car and from a helicopter, low and high, flat and straight down, hovering and fast, and after a
//! long flight. The map is flat and made here. The same on a real map, with traffic, is app/tests/strikes.rs.
mod field;
use field::*;
use piedmont_engine::{solid::{foot, Posts}, stand::Post};
#[test]
fn a_missile_does_the_same_from_wherever_it_is_fired() {
    let mut bad = vec![];
    let mut n = 0;
    let mut one = |k: Kind, what: String, off: f64, high: Option<f64>, fast: f64| {
        let at = [0.0, -off];
        let mut f = Field::new(&[(k, at)]);
        if let Some(h) = high { let y = f.ground([0.0, 0.0]) + h; for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() } }
        if k == Person { f.g.world.people.stand(at, 0.0); }
        let to = [at[0], f.ground(at) + aim(k), at[1]];
        let landed = f.fire(to, fast);
        for _ in 0..40 { if high.is_some() { let p = f.g.world.here(); f.hang(p, 0.0) } f.turn() }
        n += 1;
        if !f.hit(k, at, landed) { bad.push(format!("{k:?} {what}, {off:.0} m off: it went off at {landed:.0?}")) }
    };
    for k in [Tree, Pole, Car, Person, House] {
        for off in [30.0, 55.0, 90.0, 110.0, 200.0, 400.0] { if k != Person || off < 130.0 { one(k, "from a car".into(), off, None, 0.0) } }
        for h in [20.0, 60.0, 150.0, 300.0] { for steep in [12.0f64, 30.0, 50.0, 88.0] { for fast in [0.0, 70.0] {
            let off = h / steep.to_radians().tan();
            // (nobody is about on foot further off than that)
            if off > 900.0 || k == Person && off > 130.0 { continue }
            one(k, format!("from {h} m up, {steep} degrees down, at {fast} m/s"), off, Some(h), fast)
        } } }
    }
    assert!(bad.is_empty(), "{} of {n} did nothing:\n{}", bad.len(), bad.join("\n"));
}
#[test]
fn a_round_does_the_same_from_the_air() {
    let mut bad = vec![];
    for (h, off) in [(5.0, 30.0), (5.0, 100.0), (20.0, 150.0), (60.0, 60.0), (100.0, 130.0), (150.0, 5.0)] { for k in [Pole, Car, House] {
        let at = [0.0, -off];
        let mut f = Field::new(&[(k, at)]);
        let y = f.ground([0.0, 0.0]) + h;
        for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        let own = f.g.world.barrels(false)[0].own;
        let d = [0.0, f.ground(at) + 1.0 - y, -off];
        let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
        let met = f.g.world.bullet([0.0, y, 0.0], d.map(|v| v / l), 180.0, 7.0, 0.12, own);
        use piedmont_engine::arms::What;
        let good = met.is_some_and(|m| (m.0 == if k == Car { What::Car } else { What::Thing }) && (m.1[2] - at[1]).abs() < 7.0);
        if !good { bad.push(format!("{k:?} from {h} m up, {off} m off: {met:?}")) }
    } }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}
/// Minutes of it: two kilometres of poles and trees shot at one after the other, at a slant, and the last as well as the first.
#[test]
fn and_after_a_long_flight() { for off in [40.0, 140.0] { long(off) } }
fn long(off: f64) {
    let all: Vec<(Kind, [f64; 2])> = (0..160).map(|i| (if i % 2 == 0 { Tree } else { Pole }, [f64::from(i % 5) * 14.0, 900.0 - f64::from(i) * 12.0])).collect();
    let mut f = Field::new(&all);
    let mut bad = vec![];
    for (i, (k, at)) in all.iter().enumerate() {
        let y = f.ground([0.0, 0.0]) + 70.0;
        for _ in 0..10 { f.hang([0.0, y, at[1] + off], 0.0); f.turn() }
        let to = [at[0], f.ground(*at) + 0.4, at[1]];
        let landed = f.fire(to, 0.0);
        if !f.hit(*k, *at, landed) { bad.push((i, *k, landed)) }
        // (what fell lies on the ground, and not under it)
        let w = &f.g.world;
        for p in &w.solid.wreck.all { let q = w.lies(p).translation; let g = w.ground(q.x.into(), q.z.into()).unwrap(); assert!(f64::from(q.y) > g - 1.0, "shot {i}: a piece is {:.1} m under the ground, {:.0} m off", g - f64::from(q.y), (f64::from(q.z) - w.here()[2]).abs()) }
        // (one more for a step, and a shot may break what stands beside it)
        assert!(w.solid.wreck.all.len() <= 64);
    }
    assert!(bad.is_empty(), "{off} m off: {} of {} did nothing, the first {:?}", bad.len(), all.len(), bad[0]);
}
/// The key fires at what is in the middle of the picture, however far that is.
#[test]
fn it_lands_where_one_looks() {
    // (at 85 degrees the craft itself is in the middle of the picture, and one looks past it)
    let mut bad = vec![];
    for h in [20.0, 60.0, 150.0, 300.0] { for steep in [12.0f64, 30.0, 50.0, 70.0, 85.0] { for fast in [0.0, 60.0] {
        let off = h / steep.to_radians().tan();
        if off > 900.0 { continue }
        let mut f = Field::new(&[]);
        let y = f.ground([0.0, 0.0]) + h;
        for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        let to = [0.0, f.ground([0.0, -off]), -off];
        // the eye is behind and above it, as the view from outside has it
        let c = &mut f.g.world.camera;
        (c.taken, c.eye, c.at) = (true, [0.0, y + 4.0, 13.0], to);
        f.hang([0.0, y, 0.0], fast);
        f.g.world.input.press("KeyX");
        f.turn();
        f.g.world.input.release("KeyX");
        assert_eq!(f.g.world.arms.fired, 1);
        let mut at = [0.0, y, 0.0];
        for _ in 0..840 { at[2] -= fast * F; f.hang(at, fast); f.turn(); if f.g.world.arms.landed > 0 { break } }
        let l = f.g.world.arms.last;
        let miss = l.map_or(f64::MAX, |l| (l[0] - to[0]).hypot(l[2] - to[2]));
        if miss > 4.0 { bad.push(format!("from {h} m up, {steep} degrees down, at {fast} m/s, {off:.0} m off: {miss:.0} m beside")) }
    } } }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}
/// Where the ground is still the coarse one, further off than anything is solid.
#[test]
fn on_ground_that_is_not_fine_yet() {
    for k in [Tree, Pole, Car] {
        let at = [0.0, -1250.0];
        let mut f = Field::new(&[(k, at)]);
        let y = f.ground([0.0, 0.0]) + 300.0;
        for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        assert!(!f.g.world.site.as_ref().unwrap().fine(at[0], at[1]), "it is as fine as it gets there");
        let to = [at[0], f.ground(at) + aim(k), at[1]];
        let landed = f.fire(to, 0.0);
        for _ in 0..120 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        assert!(f.hit(k, at, landed), "{k:?}: {landed:?}");
        // (and what was thrown lies on that ground)
        for l in f.g.world.standing.loose.values() { let g = f.ground([l.at[0], l.at[2]]); assert!(l.at[1] > g - 0.5 && l.at[1] < g + 12.0, "{:?} over {g}", l.at) }
    }
}
/// Eighty of them in the air at once, from 300 m up into a wood of forty thousand trees: what is solid does not grow with
/// the wood nor with how many were fired, and a picture does not wait.
#[test]
fn many_at_once_from_high_up() {
    let mut g = Field::full(&[], (0..200).flat_map(|i| (0..200).map(move |k| [f64::from(i) * 6.0 - 600.0, f64::from(k) * -6.0 - 60.0])).collect());
    let y = g.ground([0.0, 0.0]);
    let known: usize = g.g.world.site.as_ref().unwrap().tiles.values().filter_map(|t| t.posts.get()).map(Posts::len).sum();
    println!("{known} trees");
    for _ in 0..20 { g.hang([0.0, y + 300.0, 0.0], 0.0); g.turn() }
    let own = g.g.world.barrels(true)[0].own;
    let (mut most, mut ms) = (0, vec![]);
    for i in 0..80 {
        let to = [f64::from(i % 10) * 110.0 - 500.0, y, -120.0 - f64::from(i / 10) * 130.0];
        let d = [to[0], -300.0, to[2]];
        let l = d.iter().map(|v| v * v).sum::<f64>().sqrt();
        g.g.world.launch([0.0, y + 300.0, 0.0], d.map(|v| v / l), 0.0, 3000.0, own);
    }
    for _ in 0..840 {
        g.hang([0.0, y + 300.0, 0.0], 0.0);
        let now = std::time::Instant::now();
        g.g.frame(F);
        ms.push(now.elapsed().as_secs_f64() * 1e3);
        most = most.max(g.g.world.solid.posts());
    }
    ms.sort_by(f64::total_cmp);
    println!("{most} trees solid at most, {} landed, {} fell; ms a picture: {:.2} in the middle, {:.2} at 99 %, {:.2} at most", g.g.world.arms.landed, g.g.world.solid.gone.len(), ms[420], ms[831], ms[839]);
    assert!(known > 30_000 && g.g.world.arms.landed == 80 && g.g.world.solid.gone.len() > 200);
    // (64 squares of 16 m that were fired into, and those round the player)
    assert!(most < 2000, "{most}");
}
/// What becomes solid stands where it stands from the first moment: nothing is ever in the middle of the map, where the
/// bodies of all that does not move are, not until the next step either.
#[test]
fn nothing_stands_in_the_middle_of_the_map() {
    use piedmont_engine::{physics::{ground_query, only, Layer}, rapier3d::prelude::Pose};
    let look = |f: &Field, when: &str, least: usize| {
        let p = &f.g.world.physics;
        for (_, c) in p.colliders.iter() {
            let b = &p.bodies[c.parent().unwrap()];
            let to = *b.position() * c.position_wrt_parent().copied().unwrap_or(Pose::IDENTITY);
            assert!((c.position().translation - to.translation).length() < 1e-3, "{when}: it is at {:?}, and belongs at {:?}", c.position().translation, to.translation);
        }
        // (and that is where it is met)
        let y = f.ground([0.0, 0.0]);
        for (x, z) in [(0.0, 0.0), (0.1, 0.1), (-0.1, 0.1)] { assert_eq!(p.ray([x, y + 60.0, z], [0.0, -1.0, 0.0], 59.0, only(Layer::Structure), None).map(|h| h.0), None, "{when}") }
        let all: Vec<_> = f.posts.iter().filter(|q| p.ray([q.at[0], q.y + 20.0, q.at[1]], [0.0, -1.0, 0.0], 19.0, only(Layer::Structure), None).is_some()).collect();
        assert!(all.len() >= least, "{when}: {} are met of {}", all.len(), f.posts.len());
        // (the ground is solid round the player)
        let [x, _, z] = f.g.world.here();
        let y = f.ground([x, z]);
        assert!(p.ray([x, y + 60.0, z], [0.0, -1.0, 0.0], 70.0, ground_query(), None).is_some_and(|h| (h.0 - 60.0).abs() < 0.1), "{when}: the ground");
    };
    let mut f = Field::new(&[(Tree, [20.0, -30.0]), (Pole, [-25.0, 30.0]), (House, [40.0, -60.0]), (Car, [15.0, 30.0]), (Pole, [300.0, 300.0]), (Tree, [310.0, 300.0]), (Car, [300.0, 306.0])]);
    look(&f, "at first", 2);
    // no step is made from here on
    f.g.world.paused = true;
    let steps = f.g.world.steps;
    let y = f.ground([300.0, 290.0]);
    f.g.world.plant(&Post { run: [1.5, 0.0], ..Post::new([5.0, 5.0], y, 0.2, 0.9) });
    look(&f, "planted", 2);
    let w = &mut f.g.world;
    w.car.as_mut().unwrap().place(&mut w.physics, [-10.0, y + 1.0, 10.0], 1.0);
    look(&f, "a car that is put somewhere", 2);
    f.g.world.blast([300.0, y, 300.0], piedmont_engine::arms::Blast { reach: 5.0, push: 0.0, lift: 0.0, harm: 0.0, energy: 0.0 });
    look(&f, "far off, where something went off", 3);
    f.hang([290.0, y + 5.0, 290.0], 0.0);
    for _ in 0..200 { f.turn() }
    look(&f, "after one went there", 2);
    assert_eq!(f.g.world.steps, steps);
}
/// How many missiles a trunk takes, each right into it and from wherever: a thin one goes with the first, most with the
/// second, and the thick ones with the third.
#[test]
fn two_direct_hits_fell_most_trees() {
    let mut say = vec![];
    for (r, most) in [(0.1, 1), (0.2, 2), (0.3, 2), (0.45, 3), (0.6, 3), (0.9, 3)] { for (h, off) in [(0.0, 60.0), (60.0, 80.0), (250.0, 200.0)] {
        let at = [0.0, -off];
        let mut f = Field::with(&[], vec![oak(at, r)]);
        f.g.world.solid.wreck.numbers = Default::default();
        let hover = f.ground([0.0, 0.0]) + h;
        if h > 0.0 { for _ in 0..20 { f.hang([0.0, hover, 0.0], 0.0); f.turn() } }
        let mut n = 0;
        while !f.g.world.solid.gone.contains(&foot(at)) && n < 9 {
            n += 1;
            let to = [at[0], f.ground(at) + 1.2, at[1]];
            f.fire(to, 0.0);
            // (a scar for each that did not fell it, and none when it lies)
            let left = f.g.world.solid.wreck.scars.len();
            assert_eq!(left, usize::from(!f.g.world.solid.gone.contains(&foot(at))));
        }
        say.push(format!("{:.0} cm through, from {h} m up: {n}", r * 200.0));
        assert!(n == most, "{}", say.join("\n"));
    } }
    println!("{}", say.join("\n"));
}
/// It is remembered by where the tree stands: also when the player was so far off that its ground was let go. Those round
/// about that were not reached are as they were.
#[test]
fn a_tree_remembers_what_hit_it_when_one_comes_back() {
    let at = [0.0, -80.0];
    let mut f = Field::with(&[], vec![oak(at, 0.75), oak([30.0, -80.0], 0.75)]);
    let y = f.ground([0.0, 0.0]);
    let hold = |f: &Field, i: usize| f.g.world.holds(&f.posts[i]) / f.posts[i].hold;
    for _ in 0..20 { f.hang([0.0, y + 40.0, 0.0], 0.0); f.turn() }
    let to = [at[0], y + 1.2, at[1]];
    f.fire(to, 0.0);
    let left = hold(&f, 0);
    assert!(left > 0.2 && left < 0.7 && hold(&f, 1) == 1.0, "{left}");
    for i in 0..400 { f.hang([f64::from(i.min(300)) * 8.0, y + 60.0, 0.0], 0.0); f.turn() }
    assert!(!f.g.world.site.as_ref().unwrap().fine(at[0], at[1]) && f.g.world.solid.posts() == 0, "it is still there");
    assert_eq!(hold(&f, 0), left);
    for _ in 0..60 { f.hang([0.0, y + 40.0, 0.0], 0.0); f.turn() }
    f.fire(to, 0.0);
    assert!(f.g.world.solid.gone.contains(&foot(at)) && f.g.world.solid.wreck.scars.is_empty());
}
/// Only what was hit is kept, and no more of it than there is room for: the one hit longest ago is whole again.
#[test]
fn what_is_remembered_has_a_limit() {
    use piedmont_engine::{arms::Blast, wreck::SCARS};
    let at = |i: usize| [(i % 60) as f64 * 8.0 - 240.0, (i / 60) as f64 * -8.0 - 40.0];
    let n = SCARS + 200;
    let mut f = Field::with(&[], (0..n).map(|i| oak(at(i), 0.75)).collect());
    let b = Blast { reach: 4.0, push: 0.0, lift: 0.0, harm: 0.0, energy: 5e6 };
    for i in 0..n {
        let p = f.posts[i];
        f.g.world.blast([p.at[0] + 1.0, p.y + 1.0, p.at[1]], b);
        assert_eq!(f.g.world.solid.wreck.scars.len(), (i + 1).min(SCARS));
    }
    let whole: Vec<usize> = (0..n).filter(|i| f.g.world.holds(&f.posts[*i]) == f.posts[*i].hold).collect();
    assert_eq!(whole, (0..200).collect::<Vec<_>>());
    // (a shove that brings nothing to bear leaves nothing, and neither does what is next to nothing)
    let mut f = Field::with(&[], vec![oak([0.0, -40.0], 0.75)]);
    let y = f.posts[0].y + 1.0;
    for energy in [0.0, 1e4] { f.g.world.blast([1.0, y, -40.0], Blast { energy, ..b }); }
    assert!(f.g.world.solid.wreck.scars.is_empty());
}
/// Repaired, all stands as it did: what fell, what only remembers a hit, and the parked cars; and only so far as was asked for.
#[test]
fn what_is_mended_stands_again() {
    use piedmont_engine::arms::Blast;
    // (two that fall, a pole, one that only remembers it and a car; and a tree and a car far off)
    let woods = vec![oak([0.0, -40.0], 0.2), oak([6.0, -40.0], 0.2), oak([-4.0, -46.0], 0.75), oak([0.0, -240.0], 0.2)];
    let mut f = Field::with(&[(Pole, [3.0, -44.0]), (Car, [-3.0, -42.0]), (Car, [4.0, -240.0])], woods);
    let y = f.ground([0.0, -40.0]);
    let b = Blast { reach: 14.0, energy: 3e6, ..f.g.world.arms.numbers.blast };
    let solid = |f: &Field| -> Vec<[i32; 2]> { let mut v: Vec<_> = f.g.world.solid.who.values().map(|w| foot(w.0.at)).collect(); v.sort(); v };
    let cars = |f: &Field| f.g.world.parked(0.0, -140.0, 200.0).count();
    for _ in 0..60 { f.turn() }
    let (had, bodies) = (solid(&f), f.g.world.physics.bodies.len());
    assert_eq!(cars(&f), 2);
    for z in [-42.0, -242.0] { f.g.world.blast([0.0, y + 1.0, z], b); }
    for _ in 0..300 { f.turn() }
    let w = &f.g.world;
    assert!(w.solid.gone.len() == 4 && w.solid.wreck.scars.len() == 1 && w.standing.loose.len() == 2, "{} down, {} remember it, {} cars", w.solid.gone.len(), w.solid.wreck.scars.len(), w.standing.loose.len());
    // near by: the far ones stay as they lie
    assert_eq!(f.g.world.mend(Some(([0.0, -42.0], 60.0))), 3);
    for _ in 0..60 { f.turn() }
    let w = &f.g.world;
    assert!(w.solid.gone.len() == 1 && w.solid.gone.contains(&foot([0.0, -240.0])) && w.solid.wreck.scars.is_empty() && w.standing.loose.len() == 1);
    assert_eq!((solid(&f), cars(&f)), (had.clone(), 1));
    assert_eq!(f.g.world.holds(&f.posts[2]), f.posts[2].hold);
    // and all; twice is as good as once
    assert_eq!(f.g.world.mend(None), 1);
    assert_eq!(f.g.world.mend(None), 0);
    for _ in 0..60 { f.turn() }
    let w = &f.g.world;
    assert!(w.solid.gone.is_empty() && w.solid.wreck.all.is_empty() && w.standing.loose.is_empty());
    assert_eq!((solid(&f), cars(&f)), (had, 2));
    assert_eq!(f.g.world.physics.bodies.len(), bodies, "something was left behind");
    // it falls again as it did before
    f.g.world.blast([0.0, y + 1.0, -42.0], b);
    assert!(f.g.world.solid.gone.contains(&foot([0.0, -40.0])));
    // a level that cannot begin leaves it lying, and so does going back to no game at all; one that begins, or a program, has it whole
    let down = f.g.world.solid.gone.len();
    assert!(!f.g.world.open_level(&serde_json::json!({ "world": "elsewhere" })).ok);
    f.g.world.play_level("");
    assert_eq!(f.g.world.solid.gone.len(), down);
    f.g.world.open_level(&serde_json::json!({ "name": "One" }));
    assert!(f.g.world.solid.gone.is_empty() && f.g.world.standing.loose.is_empty());
    f.g.world.blast([0.0, y + 1.0, -42.0], b);
    assert!(!f.g.world.solid.gone.is_empty());
    f.g.world.play_level("a-program");
    assert!(f.g.world.solid.gone.is_empty());
}
/// By the width of its trunk one missile fells a tree, or two, or three, also when each lands a step or two beside it. A car
/// needs no more for a whole one than it did, and less for one that was hit.
#[test]
fn a_tree_takes_as_many_as_its_trunk_is_wide() {
    let at = [0.0, -40.0];
    for (cm, want) in [(10.0, 1), (24.0, 1), (26.0, 2), (40.0, 2), (74.0, 2), (76.0, 3), (110.0, 3)] {
        for off in [0.3, 2.0] {
            let mut f = Field::with(&[], vec![oak(at, cm / 200.0)]);
            f.g.world.solid.wreck.numbers = Default::default();
            let (p, b) = (f.posts[0], f.g.world.arms.numbers.blast);
            assert_eq!(f.g.world.holds(&p), p.hold);
            let mut n = 0;
            while !f.g.world.solid.gone.contains(&foot(at)) && n < 9 {
                f.g.world.blast([at[0] + p.r + off, p.y + 1.0, at[1]], b);
                n += 1;
                let left = f.g.world.holds(&p) / p.hold;
                if n == 1 && want > 1 { println!("{cm} cm, {off} m beside it: {:.0} % left for a car", left * 100.0); assert!(left > 0.02 && left < 0.75, "{left}") }
            }
            assert_eq!(n, want, "{cm} cm through, each {off} m beside it");
        }
    }
    // (and with the row far up it is as it was before there was one)
    let mut f = Field::with(&[], vec![oak(at, 0.45)]);
    f.g.world.solid.wreck.numbers.twice = 300.0;
    let (p, b) = (f.posts[0], f.g.world.arms.numbers.blast);
    f.g.world.blast([at[0] + p.r + 0.3, p.y + 1.0, at[1]], b);
    assert!(f.g.world.solid.gone.contains(&foot(at)));
}
/// The trees of the far ground, which only whoever draws knows of, fall as well; and once the ground there has its own, none
/// of those that the one stood for is solid until all is mended.
#[test]
fn a_tree_of_the_far_ground_falls() {
    for (off, h) in [(300.0, 150.0), (900.0, 300.0), (1250.0, 300.0)] {
        let at = [0.0, -off];
        let mut f = Field::yonder(&[(Tree, at)]);
        let y = f.ground([0.0, 0.0]) + h;
        for _ in 0..20 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        let to = [at[0], f.ground(at) + aim(Tree), at[1]];
        let landed = f.fire(to, 0.0);
        for _ in 0..240 { f.hang([0.0, y, 0.0], 0.0); f.turn() }
        assert!(f.hit(Tree, at, landed), "{off} m off: {landed:?}");
        let s = &f.g.world.solid;
        assert!(s.swept.contains(&foot(at)) && f.g.world.site.as_ref().unwrap().yonder.had.is_empty(), "{off} m off");
        // the tile comes: one stands where it stood, more or less, and one further on
        let (near, on) = ([at[0] + 5.0, at[1] + 3.0], [at[0] + 14.0, at[1]]);
        f.far = false;
        f.posts = [near, on].map(|p| Post { tree: 12.0, ..Post::new(p, f.ground(p), 0.15, 5.0) }).to_vec();
        let solid = |f: &Field| [near, on].map(|p| f.g.world.solid.who.values().any(|w| foot(w.0.at) == foot(p)));
        let stand = |f: &mut Field| for _ in 0..30 { f.hang([at[0], f.ground(at) + 30.0, at[1]], 0.0); f.turn() };
        stand(&mut f);
        assert_eq!(solid(&f), [false, true], "{off} m off");
        assert_eq!(f.g.world.mend(None), 1);
        stand(&mut f);
        assert_eq!(solid(&f), [true, true], "{off} m off, mended");
    }
}
/// Whatever one is in, as many missiles go off in three seconds, and a key that is pressed a moment early counts.
#[test]
fn they_all_fire_as_fast() {
    let count = |id: Option<&str>, key: &str, every: usize| {
        let mut f = Field::new(&[]);
        if let Some(id) = id { let y = f.ground([0.0, 0.0]) + 400.0; f.g.world.set_mode(id, Some(piedmont_engine::modes::place::From { at: [0.0, y, 0.0], yaw: 0.0, vel: [0.0, 0.0, -60.0], exact: true })).unwrap(); }
        for _ in 0..10 { f.turn() }
        for i in 0..180 { if i % every == 0 { f.g.world.input.press(key) } f.turn(); if i % every == 1 { f.g.world.input.release(key) } }
        f.g.world.arms.fired
    };
    for (every, least) in [(6, 18), (12, 15)] {
        let all = [count(None, "ControlLeft", every), count(Some("helicopter"), "KeyX", every), count(Some("jet"), "KeyX", every)];
        println!("pressed every {every} pictures: {all:?}");
        assert!(all.iter().all(|n| *n == all[0] && *n >= least), "{all:?}");
    }
}
