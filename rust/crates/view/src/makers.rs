//! The engine's own makers, and how a building of the map is asked for (docs/dev/makers.md). They stand in the same
//! table as everybody else's, and nothing here makes a building past it.
use crate::{building::*, drives::{floor, Garage, Town}, house::{Build, Told}, rooms::Rooms};
use piedmont_make::{Ask, Building, Claim, Detail, Ground as Lie, Inner, Layer, Made, Maker, Making, Near, Table};
use std::{mem::take, sync::Arc};

/// what the engine makes where nobody else does
pub fn built_in() -> Table {
    let mut t = Table::default();
    t.put(Layer::BuiltIn, "building", "piedmont", Claim::default(), Arc::new(Buildings));
    t.put(Layer::BuiltIn, "rooms", "piedmont", Claim::default(), Arc::new(Rooms));
    t
}
/// the name a building is asked under, by what the map says of it
pub fn kind(b: &Building) -> &'static str {
    let ring = ccw(&b.ring.iter().map(|p| turned(*p)).collect::<Vec<_>>());
    match ring.first().map_or(-1, |k| style_of(b, hash2(k[0], k[1]))) { s if s < 0 => "building.house", RETAIL => "building.shop", DECK => "building.parking", _ => "building.block" }
}
/// from the map's z, which goes south, to the y of what makes houses, which goes north, and back
pub fn turned(p: P) -> P { [p[0], -p[1]] }
/// What building `i` of a town may know of what is round it.
pub fn near<'a>(town: &Town, i: usize, ground: &'a dyn Lie, detail: Detail, others: &'a [Vec<P>]) -> Near<'a> {
    let b = &town.plan.buildings[i];
    let h = (detail != Detail::Far).then(|| town.house(i));
    let wide = piedmont_make::wide(b);
    Near {
        ground, others,
        street: h.and_then(|h| h.street).map(turned),
        garage: h.and_then(|h| h.garage).map(|g| Garage { z: floor(&b.ring.iter().map(|p| turned(*p)).collect::<Vec<_>>(), &g, &|x, y| ground.at(x, -y)), ..g }),
        lane: if wide { town.lane(turned(b.mid), 200.0).map(turned) } else { None },
        attached: wide && town.attached(i),
        density: if wide { town.plan.density(b.mid[0], b.mid[1]) } else { 0.0 },
        kept: town.kept.at(&town.plan, b.mid[0], b.mid[1]),
    }
}
/// a house, a block, a row of shops: house.rs, shops.rs
struct Buildings;
impl Maker for Buildings {
    fn make<'a>(&'a self, ask: &'a Ask<'a>, _: Inner<'a>, out: &'a mut Made) -> Making<'a> {
        Box::pin(async move {
            let mut b = Build { v: take(&mut out.corners), idx: take(&mut out.plain), fronts: take(&mut out.fronts), told: (ask.detail == Detail::Inside).then(Told::default), ..Build::default() };
            b.stands(ask.facts, &ask.near, &|x, y| ask.near.ground.at(x, -y), ask.detail);
            (out.corners, out.plain, out.fronts) = (b.v, b.idx, b.fronts);
            if let Some(t) = b.told { (out.shell, out.openings) = (t.mass, t.notes) }
            Ok(())
        })
    }
}
