//! The world has no edge: what flies is never put back, over the map, past it, or where there is nothing at all, unless a
//! game has shut its ground. The same on a real map is app/tests/edge.rs.
use piedmont_engine::{files::{Files, Work}, modes::place::From, site::{Beside, Ground, Site}, Game};
use std::collections::VecDeque;
const F: f64 = 1.0 / 60.0;

/// no file can be read
#[derive(Default)]
struct None_(VecDeque<Ground>);
impl Files<Ground> for None_ {
    fn want(&mut self, w: Work<Ground>) { let b = if w.name.is_some() { Err("there is no such file".into()) } else { Ok(vec![]) }; self.0.push_back(w.make(b).finish()) }
    fn arrived(&mut self, _: bool) -> Option<Ground> { self.0.pop_front() }
}
/// a map without any ground, and somebody in something in the middle of it
fn game(id: &str, up: f64) -> Game {
    let mut g = Game::bare();
    let text = r#"{"slug": "x", "bbox": [-1000, -1000, 1000, 1000], "frame": {"anchor": {"lon": -76.7, "lat": 39, "h": 0}}, "layers": {"pyramid": {"dir": "pyr", "zmax": 14, "zmin": 14, "list": [{"z": 14, "x": 4701, "y": 6284, "dem": {"zmin": 0, "zscale": 1}}]}}}"#;
    g.world.site = Some(Site::read(text.into(), Beside { bridges: None, outer: None }, Box::new(None_::default())).unwrap());
    // (each piece is asked for a few times before it is given up)
    for _ in 0..700 { g.frame(F); }
    g.world.set_mode(id, Some(From { at: [0.0, up, 0.0], yaw: 0.0, vel: [0.0; 3], exact: true })).unwrap();
    g.world.said.clear();
    g
}
/// flies on, `slope` up, to where `yaw` points; how far it went at most in one picture
fn on(g: &mut Game, yaw: Option<f64>, slope: f64, s: f64) -> f64 {
    let mut most = 0f64;
    for _ in 0..(s / F) as usize {
        let st = &mut g.world.rider.as_mut().unwrap().state;
        if let Some(y) = yaw { st.yaw = y }
        (st.pitch, st.roll, st.path) = (slope, 0.0, slope);
        st.vel = [st.yaw.sin() * slope.cos() * 300.0, slope.sin() * 300.0, -st.yaw.cos() * slope.cos() * 300.0];
        let a = g.world.here();
        g.frame(F);
        let b = g.world.here();
        most = most.max((0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>().sqrt());
    }
    most
}
#[test]
fn what_flies_flies_on_where_there_is_nothing() {
    for id in ["jet", "helicopter"] {
        let mut g = game(id, 500.0);
        let most = on(&mut g, Some(1.0), 0.3, 40.0).max(on(&mut g, Some(1.0), -0.5, 60.0));
        let at = g.world.here();
        assert!(at[1] < -2000.0 && at[0].hypot(at[2]) > 20_000.0, "{id}: {at:?}");
        assert!(most < 8.0, "{id} was put somewhere else: {most} m in one picture");
        assert!(g.world.said.is_empty(), "{:?}", g.world.said);
        let c = g.world.camera.eye;
        assert!((0..3).all(|i| (c[i] - at[i]).abs() < 60.0), "{id}: the camera is at {c:?}, and not with {at:?}");
    }
}
#[test]
fn only_a_place_that_is_no_number_is_mended() {
    let mut g = game("jet", 500.0);
    on(&mut g, Some(1.0), 0.0, 5.0);
    let was = g.world.here();
    g.world.rider.as_mut().unwrap().state.at[1] = f64::NAN;
    g.frame(F);
    let at = g.world.here();
    assert!((0..3).all(|i| (at[i] - was[i]).abs() < 12.0), "{at:?} after {was:?}");
}
#[test]
fn who_is_on_foot_falls_where_there_is_nothing() {
    let mut g = game("walk", 50.0);
    for _ in 0..240 { g.frame(F); }
    assert!(g.world.here()[1] < 10.0, "{:?} hangs in the air", g.world.here());
}
#[test]
fn a_game_may_shut_its_ground() {
    let mut g = game("jet", 500.0);
    g.world.rules.bounds = Some([-2000.0, -1000.0, 2000.0, 3000.0]);
    for yaw in [0.0, 1.6, 3.1, -1.6, 0.8] {
        // out over one side, and then wherever it was turned to
        on(&mut g, Some(yaw), 0.0, 1.0);
        let mut told = false;
        for _ in 0..20 { let y = (!told).then_some(yaw); on(&mut g, y, 0.0, 1.0); told |= !g.world.said.is_empty(); let p = g.world.here(); assert!(p[0].abs() < 2010.0 && p[2] > -3010.0 && p[2] < 1010.0, "it is out at {p:?}"); }
        assert!(told, "nobody told them, going {yaw}");
        g.world.said.clear();
        assert!((g.world.here()[1] - 500.0).abs() < 200.0);
    }
    g.world.rules.bounds = None;
    on(&mut g, Some(0.0), 0.0, 20.0);
    assert!(g.world.here()[2] < -3500.0 && g.world.said.is_empty());
}
