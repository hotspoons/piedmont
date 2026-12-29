//! What the walls and the roof of a building are made of, by what it is (`world/facades.ts` and `facades.json` of the web
//! game): a class out of its tags, its height and its size, and out of the class's pools one wall and one roof, by where
//! the building stands. The web game lays photographs from a library over them; here each stuff is a pattern that
//! shaders/walls.wgsl and joinery.wgsl draw, and a few colours it comes in. A function of a building and nothing else.
use crate::building::{hash2, one, P, S};
use piedmont_engine::plan::Building;

/// a wall or a roof: its colour as a screen shows it, and its pattern (`siding` and `shingles` of joinery.wgsl)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Skin { pub tint: S, pub pattern: f64 }
/// `gable`: what is over the eaves; `roof`: none where the class says nothing of it
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Skins { pub wall: Skin, pub gable: Skin, pub roof: Option<Skin> }

type Pool = &'static [(&'static str, f64)];
/// its name, the `building=` that are it, and what it is made of, each with its share
struct Class { id: &'static str, tags: &'static str, walls: Pool, roofs: Pool }
const CLASSES: [Class; 9] = [
    Class { id: "house", tags: "house detached semidetached_house bungalow cabin farmhouse villa static_caravan",
        walls: &[("brick_running_red", 2.0), ("brick_colonial_red", 1.0), ("vinyl_siding_modern", 2.0), ("vinyl_siding_70s", 1.0), ("clapboard_white", 1.0), ("clapboard_craftsman", 1.0)],
        roofs: &[("shingle_arch_charcoal", 2.0), ("shingle_3tab_brown", 1.0), ("shingle_arch_driftwood", 1.0), ("shingle_3tab_charcoal", 1.0)] },
    Class { id: "townhouse", tags: "terrace townhouse", walls: &[("brick_running_red", 3.0), ("brick_colonial_red", 1.0), ("brick_painted_white", 1.0), ("vinyl_siding_modern", 2.0)], roofs: &[("shingle_arch_charcoal", 2.0), ("shingle_3tab_charcoal", 1.0)] },
    Class { id: "apartments", tags: "apartments residential dormitory flats", walls: &[("brick_running_red", 2.0), ("brick_buff_commercial", 1.0), ("cmu_painted", 2.0), ("cmu_bare", 1.0)], roofs: &[] },
    Class { id: "commercial", tags: "commercial retail office supermarket kiosk hotel store shop restaurant bank mall", walls: &[("cmu_painted", 2.0), ("cmu_bare", 1.0), ("brick_running_red", 1.0), ("brick_buff_commercial", 2.0)], roofs: &[] },
    Class { id: "skyscraper", tags: "skyscraper tower", walls: &[("curtain_wall_glass", 1.0)], roofs: &[] },
    Class { id: "industrial", tags: "industrial warehouse manufacture factory hangar depot service storage", walls: &[("concrete_precast", 2.0), ("cmu_bare", 2.0), ("cmu_painted", 1.0), ("corrugated_metal", 1.0)], roofs: &[("corrugated_metal", 1.0)] },
    Class { id: "civic", tags: "public civic government school university college kindergarten church chapel cathedral mosque synagogue temple hospital fire_station train_station transportation",
        walls: &[("brick_colonial_red", 2.0), ("brick_buff_commercial", 1.0), ("stone_ashlar", 1.0)], roofs: &[("slate_roof", 1.0)] },
    Class { id: "farm", tags: "barn farm_auxiliary stable cowshed sty silo greenhouse", walls: &[("board_batten", 1.0)], roofs: &[("standing_seam_tin", 2.0), ("corrugated_metal", 1.0)] },
    Class { id: "shed", tags: "shed garage garages carport hut roof boathouse", walls: &[("board_batten", 1.0), ("vinyl_siding_70s", 1.0), ("corrugated_metal", 1.0)], roofs: &[("shingle_3tab_brown", 1.0), ("corrugated_metal", 1.0)] },
];
/// anything this high is a tower whatever it is called, m
const TOWER: f64 = 40.0;
fn named(id: &str) -> &'static Class { CLASSES.iter().find(|c| c.id == id).unwrap() }
/// Its height first, then its own tag, then what a shop or a school in it says, then its shape (`classifyFootprint`).
fn class(b: &Building) -> &'static Class {
    let (h, a, kind) = (b.height, b.area, b.tag("building"));
    if h >= TOWER { return named("skyscraper") }
    if !kind.is_empty() && kind != "yes" { if let Some(c) = CLASSES.iter().find(|c| c.tags.split(' ').any(|t| t == kind)) { return c } }
    // (a point in the map hangs on whatever holds it: in something larger it is one unit of many)
    if a <= 20_000.0 {
        match b.tag("amenity") {
            "school" | "college" | "university" | "kindergarten" | "place_of_worship" | "hospital" | "townhall" | "library" | "fire_station" | "police" | "courthouse" | "post_office" => return named("civic"),
            "restaurant" | "fast_food" | "cafe" | "bank" | "fuel" | "pharmacy" | "bar" | "pub" => return named("commercial"),
            _ => {}
        }
        if ["hotel", "motel"].contains(&b.tag("tourism")) || !b.tag("shop").is_empty() || !b.tag("office").is_empty() { return named("commercial") }
    }
    let long = b.rect.filter(|r| r[1] > 0.01).map_or(1.0, |r| r[0] / r[1]);
    named(if a < 40.0 { "shed" }
        else if a < 300.0 { if h >= 11.0 && long < 2.5 { "apartments" } else if long >= 3.2 { "townhouse" } else { "house" } }
        else if a < 800.0 { if h >= 9.0 { "apartments" } else if a < 450.0 { "house" } else { "commercial" } }
        else if a < 4000.0 { if (9.0..14.0).contains(&h) { "apartments" } else { "commercial" } }
        else if h < 12.0 { "industrial" } else { "commercial" })
}
/// a building's own number: where the middle of its corners is, to ten centimetres (`buildingKey`)
fn key(ring: &[P]) -> u32 {
    let mid = |i: usize| { let v = ring.iter().map(|p| if i == 1 { -p[1] } else { p[0] }).sum::<f64>() / ring.len().max(1) as f64; (v * 10.0 + 0.5).floor() as i32 };
    let h = mid(0).wrapping_mul(374_761_393) ^ mid(1).wrapping_mul(668_265_263);
    let h = (h ^ (h as u32 >> 13) as i32).wrapping_mul(1_274_126_177);
    (h ^ (h as u32 >> 16) as i32) as u32
}
/// one of a pool by their shares (`pickWeighted`); `salt`: a roof is drawn by itself
fn pick(pool: Pool, key: u32, salt: u32) -> Option<&'static str> {
    let h = (key ^ salt).wrapping_mul(2_654_435_761);
    let h = (h ^ (h >> 15)).wrapping_mul(2_246_822_519);
    let mut at = f64::from(h ^ (h >> 13)) / 4_294_967_296.0 * pool.iter().map(|p| p.1).sum::<f64>();
    for (name, share) in pool { if at < *share { return Some(name) } at -= share }
    pool.last().map(|p| p.0)
}
fn picks(b: &Building) -> (&'static Class, &'static str, Option<&'static str>) {
    let (c, k) = (class(b), key(&b.ring));
    (c, pick(c.walls, k, 0x5bd1_e995).unwrap(), pick(c.roofs, k, 0x27d4_eb2f))
}

const BRICK: f64 = 1.0;
const VINYL: f64 = 2.0;
/// its pattern, and the colours it is made in
fn stuff(name: &str) -> (f64, &'static [S]) {
    match name {
        "brick_running_red" => (BRICK, &[[0.55, 0.29, 0.22], [0.50, 0.27, 0.21], [0.60, 0.35, 0.27], [0.47, 0.27, 0.22]]),
        "brick_colonial_red" => (BRICK, &[[0.46, 0.22, 0.18], [0.51, 0.24, 0.19], [0.42, 0.22, 0.20]]),
        "brick_buff_commercial" => (BRICK, &[[0.70, 0.60, 0.47], [0.66, 0.55, 0.43], [0.74, 0.66, 0.54]]),
        "vinyl_siding_modern" => (VINYL, &[[0.84, 0.84, 0.82], [0.79, 0.75, 0.66], [0.66, 0.70, 0.72], [0.72, 0.74, 0.68], [0.57, 0.61, 0.63]]),
        "vinyl_siding_70s" => (VINYL, &[[0.84, 0.79, 0.64], [0.64, 0.71, 0.63], [0.70, 0.62, 0.51], [0.57, 0.65, 0.71]]),
        "clapboard_white" => (3.0, &[[0.90, 0.90, 0.87], [0.88, 0.87, 0.82]]),
        "clapboard_craftsman" => (3.0, &[[0.44, 0.50, 0.42], [0.50, 0.37, 0.30], [0.38, 0.44, 0.50], [0.63, 0.57, 0.46]]),
        "cmu_bare" => (4.0, &[[0.60, 0.59, 0.57], [0.55, 0.54, 0.52]]),
        "concrete_precast" => (5.0, &[[0.66, 0.64, 0.60], [0.60, 0.58, 0.54]]),
        "corrugated_metal" => (6.0, &[[0.66, 0.68, 0.69], [0.56, 0.61, 0.60], [0.69, 0.66, 0.58], [0.48, 0.29, 0.24]]),
        "stone_ashlar" => (7.0, &[[0.61, 0.58, 0.51], [0.55, 0.54, 0.51]]),
        "board_batten" => (8.0, &[[0.47, 0.21, 0.17], [0.50, 0.46, 0.40], [0.81, 0.80, 0.76], [0.38, 0.35, 0.31]]),
        "brick_painted_white" => (9.0, &[[0.87, 0.86, 0.82], [0.83, 0.82, 0.79]]),
        "cmu_painted" => (10.0, &[[0.82, 0.80, 0.74], [0.74, 0.72, 0.66], [0.67, 0.71, 0.73]]),
        // (a roof's patterns count for themselves)
        "shingle_arch_charcoal" => (0.0, &[[0.27, 0.27, 0.28], [0.31, 0.30, 0.30]]),
        "shingle_arch_driftwood" => (0.0, &[[0.42, 0.38, 0.33], [0.38, 0.35, 0.32]]),
        "shingle_3tab_charcoal" => (1.0, &[[0.25, 0.25, 0.27], [0.33, 0.33, 0.33]]),
        "shingle_3tab_brown" => (1.0, &[[0.36, 0.28, 0.23], [0.40, 0.33, 0.27]]),
        "slate_roof" => (2.0, &[[0.31, 0.33, 0.37], [0.34, 0.33, 0.36]]),
        "standing_seam_tin" => (3.0, &[[0.58, 0.60, 0.61], [0.44, 0.22, 0.18], [0.30, 0.38, 0.34]]),
        // a tower's glass is its front's (front.wgsl)
        _ => (5.0, &[[0.60, 0.60, 0.58]]),
    }
}
fn skin(name: &str, t: f64, roof: bool) -> Skin {
    let (pattern, tints) = stuff(name);
    let own = 1.0 + (t * 7919.0 % 1.0 - 0.5) * 0.1;
    Skin { tint: one(tints, t).map(|v| (v * own).min(1.0)), pattern: if roof && name == "corrugated_metal" { 4.0 } else { pattern } }
}
/// Of anything that has no front of a style: houses, sheds, barns, churches.
pub fn skins(b: &Building) -> Skins {
    let (c, wall, roof) = picks(b);
    // (east and north of its first corner, as all its other choices)
    let p = b.ring.first().map_or([0.0; 2], |p| [p[0], -p[1]]);
    let draw = |k: f64| hash2(p[0] + k, p[1] - k);
    let wall = skin(wall, draw(11.3), false);
    // over a brick house's eaves there is siding more often than brick
    let sided = [BRICK, 9.0].contains(&wall.pattern) && ["house", "townhouse"].contains(&c.id) && draw(23.9) < 0.6;
    Skins { wall, gable: if sided { skin("vinyl_siding_modern", draw(31.7), false) } else { wall }, roof: roof.map(|r| skin(r, draw(47.1), true)) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::plan::Plan;
    /// `node tools/wall-fixtures.mjs` writes what the web game's own file picks
    #[test]
    fn the_same_walls_as_the_page() {
        let rows: Vec<Vec<&str>> = include_str!("../tests/fixtures/walls.txt").lines().map(|l| l.split('\t').collect()).collect();
        let plan = Plan::read(&serde_json::from_str(&format!("{{\"buildings\":[{}]}}", rows.iter().map(|r| r[0]).collect::<Vec<_>>().join(","))).unwrap());
        assert_eq!(plan.buildings.len(), rows.len());
        for (b, r) in plan.buildings.iter().zip(&rows) { let (c, w, f) = picks(b); assert_eq!([c.id, w, f.unwrap_or("-")], [r[1], r[2], r[3]], "{}", r[0]) }
    }
    #[test]
    fn everything_in_a_pool_is_made_of_something() {
        for c in &CLASSES { for (n, _) in c.walls.iter().chain(c.roofs) { if *n != "curtain_wall_glass" { assert_ne!(stuff(n).1, stuff("").1, "{n}") } } }
    }
}
