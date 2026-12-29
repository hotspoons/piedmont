//! The engine's own makers, and how a building of the map is asked for (docs/dev/makers.md). They stand in the same
//! table as everybody else's, and nothing here makes a building past it.
use crate::{building::*, drives::{floor, Garage, Town}, house::{Build, Told}, rooms::Rooms};
use piedmont_make::{Ask, Building, Claim, Detail, Ground as Lie, Inner, Layer, Made, Maker, Making, Near, Table};
use std::{mem::take, sync::Arc};

/// what the engine makes where nobody else does
pub fn built_in() -> Table { below(&Table::default()) }
/// what others make, and what the engine makes where they do not
pub fn below(theirs: &Table) -> Table {
    let mut t = theirs.clone();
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

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Work;
    use piedmont_make::{Corner, Door, Inside, Opens, Room, Solid};

    /// Somebody else's houses: a red box of four walls and a lid, and one room in it with a door to the south.
    pub struct Boxes;
    const RED: [u8; 3] = [201, 7, 9];
    impl Maker for Boxes {
        fn make<'a>(&'a self, ask: &'a Ask<'a>, _: Inner<'a>, out: &'a mut Made) -> Making<'a> {
            Box::pin(async move {
                let b = ask.facts;
                let g = ask.near.ground.at(b.mid[0], b.mid[1]).ok_or("no ground there")?;
                let (lo, hi) = ([b.mid[0] - 3.0, g, b.mid[1] - 3.0], [b.mid[0] + 3.0, g + 4.0, b.mid[1] + 3.0]);
                let at = |x: usize, y: usize, z: usize| [[lo, hi][x][0], [lo, hi][y][1], [lo, hi][z][2]].map(|v| v as f32);
                let mut side = |p: [[f32; 3]; 4], n: [i16; 3]| {
                    let first = out.corners.len() as u32;
                    out.corners.extend(p.map(|at| Corner { at, n: [n[0], n[1], n[2], 0], tint: [RED[0], RED[1], RED[2], 255], wall: [0.0; 4], kind: [piedmont_make::PLAIN, 0.0, 0.0, 0.0], hill: [0.0; 2] }));
                    out.plain.extend([0, 1, 2, 0, 2, 3].map(|i| first + i));
                };
                side([at(0, 0, 1), at(1, 0, 1), at(1, 1, 1), at(0, 1, 1)], [0, 0, i16::MAX]);
                side([at(1, 0, 0), at(0, 0, 0), at(0, 1, 0), at(1, 1, 0)], [0, 0, -i16::MAX]);
                side([at(1, 0, 1), at(1, 0, 0), at(1, 1, 0), at(1, 1, 1)], [i16::MAX, 0, 0]);
                side([at(0, 0, 0), at(0, 0, 1), at(0, 1, 1), at(0, 1, 0)], [-i16::MAX, 0, 0]);
                side([at(0, 1, 1), at(1, 1, 1), at(1, 1, 0), at(0, 1, 0)], [0, i16::MAX, 0]);
                if ask.detail == Detail::Inside {
                    let show: Vec<Corner> = out.plain.iter().map(|i| out.corners[*i as usize]).collect();
                    out.inside = Some(Box::new(Inside {
                        plain: show.len(), show, leaves: vec![vec![]],
                        doors: vec![Door { kind: Opens::Hinge, at: [b.mid[0], g, hi[2]], out: [0.0, 1.0], wide: 1.0, high: 2.1, garage: false, room: 0 }],
                        rooms: vec![Room { ring: vec![[lo[0], lo[2]], [hi[0], lo[2]], [hi[0], hi[2]], [lo[0], hi[2]]], holes: vec![], floor: g, ceiling: g + 3.0, level: 0 }],
                        solids: vec![Solid::Box { at: [b.mid[0] as f32, g as f32 + 2.0, lo[2] as f32], turn: 0.0, half: [3.0, 2.0, 0.1] }],
                        ..Inside::default()
                    }));
                }
                Ok(())
            })
        }
    }
    /// Somebody else's houses stand everywhere, from afar, from near and from inside, and none of ours is left.
    #[test]
    fn a_plugin_can_make_every_house() {
        let mut theirs = Table::default();
        theirs.put(Layer::Plugin, "building", "boxes", Claim::default(), Arc::new(Boxes));
        let table = Arc::new(below(&theirs));
        for fine in [false, true] {
            let of = table.clone();
            let (stood, houses, inside) = Work::new(None, move |_| async move {
                let (mut t, town, _) = crate::dress::town().await;
                t.fine = fine;
                let (houses, stood) = crate::dress::houses(&of, &t, &town).await;
                let i = town.plan.buildings.iter().position(|b| t.ground(b.mid[0], b.mid[1]).is_some()).unwrap();
                (stood, houses, if fine { crate::rooms::open(&of, &t, &town, i).await } else { None })
            }).make(Ok(vec![])).finish();
            let red = |c: &Corner| c.tint[..3] == RED;
            assert!(houses.iter().filter(|c| red(c)).count() >= 60 * 20, "{} of theirs", houses.iter().filter(|c| red(c)).count());
            if !fine { continue }
            assert!(stood.len() >= 60 && stood.iter().all(|(_, [a, b])| b - a == 20 && houses[*a as usize..*b as usize].iter().all(red)));
            let (home, inner) = inside.expect("it can be gone into");
            assert_eq!((home.doors.len(), home.rooms.len(), home.walls.len(), inner.show.len()), (1, 1, 1, 30));
            assert!(inner.show.iter().all(red));
        }
        let said = table.said();
        assert_eq!((theirs.said().len(), &theirs.said()[0]), (1, &said[0]));
        assert_eq!(theirs.wrong(), Vec::<String>::new());
        assert!(said.iter().all(|s| if s.by == "boxes" { s.asked >= 120 && s.corners >= 120 * 20 } else { s.asked == 0 }), "{said:?}");
    }
    /// Nobody makes a building or its rooms past the table: what does it is called from here and from the files it is in.
    #[test]
    fn nothing_is_made_past_the_table() {
        const CALLS: [(&str, &[&str]); 5] = [(".building(b", &["house.rs", "shops.rs"]), (".stands(ask", &["makers.rs"]), (".stands(b", &["shops.rs"]), ("plan::rooms(", &["rooms/mod.rs"]), ("inside(ask)", &["rooms/mod.rs"])];
        fn look(at: &std::path::Path, bad: &mut Vec<String>, seen: &mut [u32; 5]) {
            for f in std::fs::read_dir(at).unwrap().map(|f| f.unwrap().path()) {
                if f.is_dir() { look(&f, bad, seen); continue }
                if f.extension().is_none_or(|e| e != "rs") { continue }
                let name = f.strip_prefix(concat!(env!("CARGO_MANIFEST_DIR"), "/src")).unwrap().to_string_lossy().replace('\\', "/");
                let text = std::fs::read_to_string(&f).unwrap();
                let game = text.split("#[cfg(test)]\nmod tests").next().unwrap();
                for (i, (call, home)) in CALLS.iter().enumerate() {
                    if !game.contains(call) { continue }
                    if home.contains(&&*name) { seen[i] += 1 } else { bad.push(format!("{name}: {call}")) }
                }
            }
        }
        let (mut bad, mut seen) = (vec![], [0; 5]);
        look(concat!(env!("CARGO_MANIFEST_DIR"), "/src").as_ref(), &mut bad, &mut seen);
        assert!(bad.is_empty(), "made past the table: {bad:?}");
        // (a name that is nowhere any more finds nothing: then this test wants the new one)
        assert!(seen.iter().enumerate().all(|(i, n)| *n > 0 || CALLS[i].0 == ".stands(b"), "{seen:?}");
    }
}
