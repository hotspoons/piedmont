//! The way there: on a few streets drawn here, and over the bridges of a real map.
use piedmont_engine::{files::{slice, Making, Work}, route::{look, Ask, Follow, Graph, Guide, Route}};
use std::{future::Future, sync::Arc, time::Instant};

fn now<T: Send + 'static, F: Future<Output = T> + Send + 'static>(f: F) -> T { Work::new(None, move |_| f).make(Ok(vec![])).finish() }
/// (from, to, one way, class: 0 a street, 1 a slip road, points between, name)
type Edge<'a> = (u32, u32, u8, u8, &'a [[i32; 2]], &'a str);
/// a file as the bake writes it; nodes: east, north, up in metres, and which piece it is in
fn file(nodes: &[([i32; 3], u32)], edges: &[Edge]) -> Vec<u8> {
    let mut t: Vec<(&str, u32, Vec<u8>)> = vec![];
    let whole = |v: Vec<u32>| v.into_iter().flat_map(u32::to_le_bytes).collect::<Vec<u8>>();
    let metres = |v: Vec<i32>| v.into_iter().flat_map(|m| (m * 10).to_le_bytes()).collect::<Vec<u8>>();
    for (i, k) in ["node_x", "node_y", "node_z"].into_iter().enumerate() { t.push((k, 4, metres(nodes.iter().map(|n| n.0[i]).collect()))) }
    t.push(("node_piece", 3, whole(nodes.iter().map(|n| n.1).collect())));
    t.push(("node_main", 1, nodes.iter().map(|n| if n.1 == 0 { 3 } else { 0 }).collect()));
    let long = |e: &Edge| { let p = |n: u32| { let n = nodes[n as usize].0; [n[0], n[1]] }; let l: Vec<_> = std::iter::once(p(e.0)).chain(e.4.iter().copied()).chain([p(e.1)]).collect(); l.windows(2).map(|w| f64::from(w[1][0] - w[0][0]).hypot(f64::from(w[1][1] - w[0][1]))).sum::<f64>() as f32 };
    t.push(("edge_from", 3, whole(edges.iter().map(|e| e.0).collect())));
    t.push(("edge_to", 3, whole(edges.iter().map(|e| e.1).collect())));
    t.push(("edge_len", 5, edges.iter().flat_map(|e| long(e).to_le_bytes()).collect()));
    t.push(("edge_oneway", 1, edges.iter().map(|e| e.2).collect()));
    t.push(("edge_class", 1, edges.iter().map(|e| e.3).collect()));
    t.push(("edge_kmh", 1, edges.iter().map(|_| 50).collect()));
    t.push(("edge_flags", 1, edges.iter().map(|_| 0).collect()));
    t.push(("edge_name", 3, whole((0..edges.len() as u32).map(|i| i + 3).collect())));
    t.push(("edge_ref", 3, whole(vec![0; edges.len()])));
    let mut at = vec![0];
    for e in edges { at.push(at[at.len() - 1] + e.4.len() as u32) }
    t.push(("edge_pts", 3, whole(at)));
    for (i, k) in ["point_x", "point_y"].into_iter().enumerate() { t.push((k, 4, metres(edges.iter().flat_map(|e| e.4).map(|p| p[i]).collect()))) }
    t.push(("point_z", 4, metres(edges.iter().flat_map(|e| e.4).map(|_| 0).collect())));
    let words: Vec<&str> = ["", "residential", "primary_link"].into_iter().chain(edges.iter().map(|e| e.5)).collect();
    let mut at = vec![0];
    for w in &words { at.push(at[at.len() - 1] + w.len() as u32) }
    t.push(("text", 1, words.concat().into_bytes()));
    t.push(("text_at", 3, whole(at)));
    t.push(("class_name", 3, whole(vec![1, 2])));
    for k in ["turn_from", "turn_to", "of_a_later_kind"] { t.push((k, 3, vec![])) }
    let mut dir = vec![];
    let mut body = vec![];
    for (name, kind, b) in &t {
        let wide = if *kind <= 2 { 1 } else { 4 };
        dir.extend(name.bytes().chain(std::iter::repeat(0)).take(16));
        for v in [*kind, (16 + t.len() * 28 + body.len()) as u32, (b.len() / wide) as u32] { dir.extend(v.to_le_bytes()) }
        body.extend(b);
        while body.len() % 4 != 0 { body.push(0) }
    }
    let mut out = b"PMRG".to_vec();
    for v in [1, t.len() as u32, (16 + dir.len() + body.len()) as u32] { out.extend(v.to_le_bytes()) }
    out.extend(dir);
    out.extend(body);
    out
}
fn graph(b: Vec<u8>) -> Arc<Graph> { Arc::new(now(async move { Graph::read(&b).await.unwrap() })) }
/// Main Street from west to east with Side Street to the north half way, whose far end comes back by a one-way street;
/// a street high over it; and one far off that nothing leads to
fn town() -> Arc<Graph> {
    graph(file(&[([0, 0, 0], 0), ([500, 0, 0], 0), ([1000, 0, 0], 0), ([500, 400, 0], 0), ([700, -300, 12], 0), ([700, 300, 12], 0), ([3000, 3000, 0], 1), ([3200, 3000, 0], 1)], &[
        (0, 1, 0, 0, &[], "Main Street"), (1, 2, 0, 0, &[], "Main Street"), (1, 3, 1, 0, &[], "Side Street"), (3, 0, 1, 0, &[[0, 400]], "Back Street"), (4, 5, 0, 0, &[], "High Street"), (6, 7, 0, 0, &[], "Island Street"),
    ]))
}
fn ask(from: [f64; 3], yaw: f64, to: [f64; 2]) -> Ask { Ask { from, yaw, to, again: false } }
fn find(g: &Arc<Graph>, a: Ask) -> Option<Route> { let g = g.clone(); now(async move { look(Some(g), a).await }) }

#[test]
fn a_way_goes_by_the_streets_and_says_where_to_turn() {
    let g = town();
    let r = find(&g, ask([100.0, 5.0, 0.0], 0.0, [505.0, 300.0])).unwrap();
    assert!((r.s[r.s.len() - 1] - 700.0).abs() < 2.0 && r.short < 6.0, "{r:?}");
    assert_eq!((r.turns.len(), r.turns[0].left, r.turns[0].road.as_str()), (1, true, "Side Street"));
    assert!((r.turns[0].at - 400.0).abs() < 1.0);
    // Side Street is one way: back to its beginning goes all round
    let r = find(&g, ask([500.0, 300.0, 0.0], 1.6, [500.0, 100.0])).unwrap();
    assert!(r.s[r.s.len() - 1] > 1200.0, "{r:?}");
    // under the bridge it is Main Street one is on, and up on it High Street
    let at = |up: f64| find(&g, ask([701.0, 2.0, up], 0.0, [900.0, 0.0])).map(|r| r.s[r.s.len() - 1]);
    assert!((at(0.0).unwrap() - 199.0).abs() < 2.0 && at(12.0) != at(0.0));
}
#[test]
fn a_street_of_its_own_is_only_reached_from_itself() {
    let g = town();
    assert!(find(&g, ask([3010.0, 3000.0, 0.0], 0.0, [3150.0, 3000.0])).is_some_and(|r| (r.s[r.s.len() - 1] - 140.0).abs() < 1.0));
    // from the town it ends where the roads do, which is so far off that it is none; the caller hears that
    assert!(find(&g, ask([100.0, 0.0, 0.0], 0.0, [3150.0, 3000.0])).is_none());
    assert!(find(&g, ask([9e5, 9e5, 0.0], 0.0, [0.0, 0.0])).is_none());
    assert!(now(async { look(None, ask([0.0; 3], 0.0, [1.0, 1.0])).await }).is_none());
}
#[test]
fn a_file_that_is_broken_is_said_to_be() {
    let whole = file(&[([0, 0, 0], 0), ([9, 0, 0], 0)], &[(0, 1, 0, 0, &[], "A")]);
    for n in [0, 3, 15, 40, whole.len() - 5] { let b = whole[..n].to_vec(); assert!(now(async move { Graph::read(&b).await.is_err() }), "{n}") }
    let b = file(&[([0, 0, 0], 0), ([9, 0, 0], 0)], &[(0, 1, 0, 0, &[], "A")]);
    let mut b = b; let at = b.windows(9).position(|w| w == b"edge_from").unwrap() + 20; let from = u32::from_le_bytes(b[at..at + 4].try_into().unwrap()) as usize; b[from] = 77;
    assert!(now(async move { Graph::read(&b).await.is_err() }));
}
#[test]
fn it_follows_the_drive() {
    let g = town();
    let mut w = Guide::default();
    let (to, dt) = ([505.0, 300.0], 1.0 / 60.0);
    let a = w.step(Some(to), [100.0, 0.0, 0.0], 0.0, dt).unwrap();
    assert!(w.looks() && w.step(Some(to), [100.0, 0.0, 0.0], 0.0, dt).is_none());
    assert!(!w.found(&a, find(&g, a)));
    // what is behind goes, and what is left and the turn come nearer
    assert!(w.step(Some(to), [300.0, 3.0, 0.0], 0.0, dt).is_none());
    let f: &Follow = w.follow.as_ref().unwrap();
    assert!((f.left() - 500.0).abs() < 3.0 && (f.next().unwrap().1 - 200.0).abs() < 1.0 && (f.rest()[0][0] - 300.0).abs() < 1.0);
    // past the turn by a hundred metres: after two seconds, and no sooner, another is asked for, from there, that is not in a hurry to turn round
    let mut asked = vec![];
    for i in 0..300 { if let Some(a) = w.step(Some(to), [600.0, 0.0, 0.0], 0.0, dt) { asked.push((i, a)) } }
    assert_eq!(asked.len(), 1);
    assert!((115..130).contains(&asked[0].0) && asked[0].1.again && asked[0].1.from[0] == 600.0, "{asked:?}");
    w.found(&asked[0].1, find(&g, asked[0].1));
    assert!(w.follow.as_ref().unwrap().off < 1.0);
    // there is no more of it once nobody wants to go anywhere
    assert!(w.step(None, [600.0, 0.0, 0.0], 0.0, dt).is_none() && w.follow.is_none());
    // no road there: said once
    let far = Some([3150.0, 3000.0]);
    let a = w.step(far, [600.0, 0.0, 0.0], 0.0, dt).unwrap();
    assert!(w.found(&a, None) && w.none);
    assert!((0..600).all(|_| w.step(far, [600.0, 0.0, 0.0], 0.0, dt).is_none()));
}
/// `ROADS`: the folder with a map's manifest.json, and `GRAPH` its roadgraph.bin where that is elsewhere
#[test]
#[ignore = "needs data/sites/dc-beltway"]
fn over_every_bridge_of_the_potomac_and_back() {
    let dir = std::env::var("ROADS").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../../data/sites/dc-beltway/web").into());
    let file = std::env::var("GRAPH").unwrap_or_else(|_| format!("{dir}/roadgraph.bin"));
    let m: serde_json::Value = serde_json::from_slice(&std::fs::read(format!("{dir}/manifest.json")).unwrap()).unwrap();
    let a = &m["frame"]["anchor"];
    let anchor = piedmont_core::geo::Anchor::new(a["lon"].as_f64().unwrap(), a["lat"].as_f64().unwrap(), a["h"].as_f64().unwrap_or(0.0));
    let at = |p: [f64; 2]| { let q = anchor.to_local(p[0], p[1], 0.0); [q[0], q[1]] };
    fn clock() -> f64 { thread_local!(static T: Instant = Instant::now()); T.with(|t| t.elapsed().as_secs_f64()) }
    /// ms in all, and the longest slice of what was to be one of a millisecond
    fn sliced<T>(mut m: Making<T>) -> (T, f64, f64) { let (mut all, mut most) = (0.0, 0f64); loop { let from = clock(); slice(clock, from + 0.001); let t = m.more(); let d = (clock() - from) * 1000.0; all += d; most = most.max(d); if let Some(t) = t { return (t, all, most) } } }
    let bytes = std::fs::read(file).unwrap();
    let (g, all, most) = sliced(Work::new(None, move |_| async move { Graph::read(&bytes).await.unwrap() }).make(Ok(vec![])));
    let g = Arc::new(g);
    println!("{:?} nodes and edges read in {all:.1} ms, {most:.2} ms at once", g.size());
    // one bank, the other, and the middle of the bridge between them
    let bridges = [
        ("Wilson", [-77.0560, 38.7950], [-77.0030, 38.8020], [-77.0390, 38.7932]), ("14th Street", [-77.0540, 38.8640], [-77.0320, 38.8900], [-77.0430, 38.8755]), ("Memorial", [-77.0680, 38.8830], [-77.0500, 38.8905], [-77.0555, 38.8875]),
        ("Roosevelt", [-77.0718, 38.8945], [-77.0500, 38.8920], [-77.0620, 38.8925]), ("Key", [-77.0715, 38.8970], [-77.0700, 38.9060], [-77.0698, 38.9020]), ("Chain", [-77.1240, 38.9270], [-77.1100, 38.9330], [-77.1165, 38.9295]), ("American Legion", [-77.1950, 38.9560], [-77.1600, 38.9790], [-77.1800, 38.9685]),
    ];
    let mut bad = vec![];
    for (name, a, b, mid) in bridges {
        for (a, b) in [(a, b), (b, a)] {
            let (p, q, mid) = (at(a), at(b), at(mid));
            let (r, all, most) = sliced(Work::new(None, { let g = g.clone(); move |_| async move { look(Some(g), ask([p[0], p[1], 0.0], (q[1] - p[1]).atan2(q[0] - p[0]), q)).await } }).make(Ok(vec![])));
            let far = (p[0] - q[0]).hypot(p[1] - q[1]);
            match r {
                Some(r) if r.short < 300.0 => {
                    let over = r.line.windows(2).map(|w| { let d = [w[1][0] - w[0][0], w[1][1] - w[0][1]]; let t = (((mid[0] - w[0][0]) * d[0] + (mid[1] - w[0][1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]).max(1e-9)).clamp(0.0, 1.0); (w[0][0] + d[0] * t - mid[0]).hypot(w[0][1] + d[1] * t - mid[1]) }).fold(f64::INFINITY, f64::min);
                    println!("{name:<16} {:5.1} km for {:4.1}, {:4.1} min, {:2} turns, {over:4.0} m from the bridge; {all:.1} ms, {most:.2} at once", r.s[r.s.len() - 1] / 1000.0, far / 1000.0, r.time / 60.0, r.turns.len());
                    if over > 250.0 { bad.push(format!("{name}: over another bridge")) }
                }
                r => bad.push(format!("{name}: {}", r.map_or("none".into(), |r| format!("ends {:.0} m short", r.short)))),
            }
        }
    }
    // and from one corner of the map to the other, which is the longest there is
    let (r, all, most) = sliced(Work::new(None, move |_| async move { look(Some(g), ask([-15_000.0, -13_000.0, 0.0], 0.0, [15_000.0, 13_000.0])).await }).make(Ok(vec![])));
    let r = r.unwrap();
    println!("across           {:5.1} km, {:4.1} min, {} points, {} turns; {all:.1} ms, {most:.2} at once", r.s[r.s.len() - 1] / 1000.0, r.time / 60.0, r.line.len(), r.turns.len());
    assert!(bad.is_empty(), "{bad:?}");
}

/// A way that goes to the end of a street and back lies on itself. Whoever has turned round is on their way out, and is not sent to the end again.
#[test]
fn out_of_a_street_without_a_way_through() {
    let route = Route { line: vec![[0.0, 0.0, 0.0], [0.0, 200.0, 0.0], [0.0, 0.0, 0.0], [300.0, 0.0, 0.0]], s: vec![0.0, 200.0, 400.0, 700.0], ..Route::default() };
    // to the end; and by somebody who turns before it
    for end in [200, 120] {
        let mut f = Follow::new(route.clone());
        for y in (0..=end).step_by(2) { f.go(1.8, f64::from(y)); assert!((f.along - f64::from(y)).abs() < 0.1, "in, at {y}: {}", f.along) }
        for y in (0..end - 4).rev().step_by(2) { f.go(-1.8, f64::from(y)); assert!((f.along - (400.0 - f64::from(y))).abs() < 0.1 && f.off < 2.0, "out, at {y}: {} {}", f.along, f.off) }
        for x in (4..300).step_by(2) { f.go(f64::from(x), -1.8); assert!((f.along - (400.0 + f64::from(x))).abs() < 0.1, "on, at {x}: {}", f.along) }
        assert!(f.left() < 5.0)
    }
}
