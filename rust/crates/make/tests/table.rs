//! Who is asked, in what order, and what happens when an answer cannot be used.
use piedmont_make::*;
use std::{future::Future, sync::Arc, task::{Context, Poll, Waker}};

fn done<T>(f: impl Future<Output = T>) -> T { let mut f = Box::pin(f); loop { if let Poll::Ready(t) = f.as_mut().poll(&mut Context::from_waker(Waker::noop())) { return t } } }
/// one triangle of a colour; `odd`: with a corner that is not there
struct Paint { tint: u8, odd: bool }
impl Maker for Paint {
    fn make<'a>(&'a self, ask: &'a Ask<'a>, _: Inner<'a>, out: &'a mut Made) -> Making<'a> {
        Box::pin(async move {
            let up = ask.near.ground.at(ask.facts.mid[0], ask.facts.mid[1]).ok_or("no ground there")? as f32;
            out.corners = vec![Corner { at: [0.0, up, 0.0], n: [0, 32767, 0, 0], tint: [self.tint; 4], wall: [0.0; 4], kind: [0.0; 4], hill: [0.0; 2] }; 3];
            out.plain = vec![0, 1, if self.odd { 3 } else { 2 }];
            Ok(())
        })
    }
}
/// what is inside of it, twice
struct Twice;
impl Maker for Twice {
    fn make<'a>(&'a self, ask: &'a Ask<'a>, inner: Inner<'a>, out: &'a mut Made) -> Making<'a> {
        Box::pin(async move { inner.make(ask, out).await.ok_or("nobody else makes it")?; let c = out.corners.clone(); out.corners.extend(c); Ok(()) })
    }
}
fn paint(tint: u8) -> Arc<dyn Maker> { Arc::new(Paint { tint, odd: false }) }
fn asked(t: &Table, kind: &str, id: u64, facts: &Building) -> (Option<Layer>, Made) {
    let ground = |x: f64, z: f64| Some(x + z);
    let near = Near { ground: &ground, street: None, lane: None, attached: false, density: 0.0, garage: None, kept: 1.0, others: &[] };
    let mut m = Made::default();
    let who = done(t.make(&Ask { kind, id: [id, 0], detail: Detail::Near, facts, near, shell: None }, &mut m));
    (who, m)
}
fn tint(m: &Made) -> u8 { m.corners.first().map_or(0, |c| c.tint[0]) }

#[test]
fn the_outermost_layer_is_asked_first_and_then_the_finest_name() {
    let (mut t, b) = (Table::default(), Building { mid: [3.0, 4.0], ..Building::default() });
    t.put(Layer::BuiltIn, "building", "us", Claim::default(), paint(1));
    t.put(Layer::BuiltIn, "building.house", "us", Claim::default(), paint(2));
    assert_eq!(tint(&asked(&t, "building.shop", 0, &b).1), 1);
    assert_eq!(tint(&asked(&t, "building.house", 0, &b).1), 2);
    // (a name is a name: this is no kind of building)
    assert_eq!(asked(&t, "buildings", 0, &b).0, None);
    t.put(Layer::Plugin, "building", "castles", Claim::default(), paint(3));
    assert_eq!(asked(&t, "building.house", 0, &b), (Some(Layer::Plugin), asked(&t, "building", 0, &b).1));
    assert_eq!(tint(&asked(&t, "building.house", 0, &b).1), 3);
    t.put(Layer::Plugin, "building", "a later one", Claim::default(), paint(4));
    assert_eq!(tint(&asked(&t, "building.house", 0, &b).1), 4);
    t.put(Layer::Game, "building", "the game", Claim::default(), paint(5));
    t.put(Layer::Plugin, "building.house", "too late", Claim::default(), paint(6));
    let m = asked(&t, "building.house", 0, &b).1;
    assert_eq!((tint(&m), m.corners[0].at[1]), (5, 7.0));
}
#[test]
fn a_claim_can_be_one_house() {
    let (mut t, b) = (Table::default(), Building { mid: [10.0, -5.0], tags: [("amenity".to_string(), "school".to_string())].into(), ..Building::default() });
    t.put(Layer::BuiltIn, "building", "us", Claim::default(), paint(1));
    t.put(Layer::Game, "building", "mine", Claim { ids: vec![[7, 0]], ..Claim::default() }, paint(2));
    assert_eq!([6, 7].map(|id| tint(&asked(&t, "building.house", id, &b).1)), [1, 2]);
    t.put(Layer::Game, "building", "schools here", Claim { area: Some([0.0, -10.0, 20.0, 0.0]), tag: Some(("amenity".into(), "school".into())), ..Claim::default() }, paint(3));
    assert_eq!(tint(&asked(&t, "building.house", 6, &b).1), 3);
    assert_eq!(tint(&asked(&t, "building.house", 6, &Building { mid: [30.0, -5.0], ..b.clone() }).1), 1);
    assert_eq!(tint(&asked(&t, "building.house", 6, &Building { tags: Default::default(), ..b }).1), 1);
}
#[test]
fn nonsense_is_named_and_the_next_one_makes_it() {
    let (mut t, b) = (Table::default(), Building::default());
    t.put(Layer::BuiltIn, "building", "us", Claim::default(), paint(1));
    t.put(Layer::Plugin, "building", "odd", Claim::default(), Arc::new(Paint { tint: 9, odd: true }));
    for _ in 0..5 { let (who, m) = asked(&t, "building.house", 0, &b); assert_eq!((who, tint(&m), m.plain.clone()), (Some(Layer::BuiltIn), 1, vec![0, 1, 2])); }
    // (after the third time nobody asks it any more)
    assert_eq!(t.wrong(), vec!["building by odd: plain has corner 3 of 3"; 3]);
    assert!(t.wrong().is_empty());
    let said = t.said();
    assert_eq!((said[0].by.as_str(), said[0].asked, said[0].failed), ("odd", 3, 3));
    assert_eq!((said[1].by.as_str(), said[1].asked, said[1].corners, said[1].failed), ("us", 5, 15, 0));
}
#[test]
fn an_outer_one_can_change_what_is_inside_of_it() {
    let (mut t, b) = (Table::default(), Building::default());
    t.put(Layer::Plugin, "building", "twice", Claim::default(), Arc::new(Twice));
    assert_eq!(asked(&t, "building", 0, &b), (None, Made::default()));
    t.put(Layer::BuiltIn, "building", "us", Claim::default(), paint(1));
    assert_eq!(asked(&t, "building", 0, &b).1.corners.len(), 6);
}
#[test]
fn a_patch_of_ground_is_the_ground() {
    let hill = |x: f64, z: f64| (x < 9.5).then_some(2.0 + 0.5 * x - 0.25 * z);
    let p = hill.patch([-2.0, -3.0], [12.0, 5.0], 1.0);
    for (x, z) in [(-2.0, -3.0), (0.3, 1.7), (7.9, 4.99), (3.0, 5.0)] { assert!((p.at(x, z).unwrap() - hill(x, z).unwrap()).abs() < 1e-5, "{x} {z}") }
    assert_eq!([p.at(10.5, 0.0), p.at(-2.1, 0.0), p.at(0.0, 5.1)], [None; 3]);
}
