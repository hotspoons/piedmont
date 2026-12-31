//! Which picture stands for a way to get about, a spell or a weapon (`ui/gamepics.ts`). Asked by what its file names, then by its id, by the figure it is drawn as and by how
//! it is steered, so that one somebody adds has a fitting picture before anybody has drawn one for it.
use crate::letters::{icon, named};
use piedmont_engine::{modes::row::Row, rides::{Empty, Left}, World};

fn known(id: &str) -> Option<&'static str> {
    named(match id { "hawk" => "m-bird", "jetski" | "boat" | "speedboat" => "m-motorboat", "walk-third" => "m-walk", "sailboat" => "m-sail", "kayak" | "rowboat" => "m-canoe", "fly" => "m-camera", id => return named(&format!("m-{id}")) })
}
fn called(id: &str, own: Option<&str>, figure: Option<&str>, scheme: &str) -> Option<&'static str> {
    let has = |s: &[&str]| s.iter().any(|s| id.contains(s));
    own.and_then(named).or_else(|| known(id)).or_else(|| known(figure?)).or_else(|| named(match scheme {
        _ if has(&["boat", "ship", "ferry"]) => "m-motorboat", _ if has(&["sail", "yacht"]) => "m-sail", _ if has(&["canoe", "kayak", "paddle", "row"]) => "m-canoe",
        "car" => "m-car", "ground" => "m-scooter", "rotor" => "m-helicopter", "wing" => "m-plane", "flap" => "m-bird", "boat" => "m-motorboat", _ => "m-walk",
    }))
}
fn picture(id: &str, own: Option<&str>, figure: Option<&str>, scheme: &str) -> Option<char> { called(id, own, figure, scheme).and_then(icon) }
/// the name of the picture of what stands about with nobody in it, for the map
pub(crate) fn left(l: &Left) -> &'static str {
    match &l.what { Empty::Car(c) => called(&c.1.id, c.1.def["icon"].as_str(), c.1.def["figure"].as_str(), "car"), Empty::Mode(m) => called(&m.0.id, m.0.icon.as_deref(), m.0.figure.as_deref(), &m.0.scheme) }.unwrap_or("m-car")
}
pub(crate) fn of(r: &Row) -> Option<char> { picture(&r.id, r.icon.as_deref(), r.figure.as_deref(), &r.scheme) }
/// of what one is in or on now, or of nobody at all
pub(crate) fn now(w: &World) -> Option<char> {
    if w.fly.is_some() { return known("fly").and_then(icon) }
    if let Some(r) = &w.rider { return of(&r.row) }
    w.library.row(w.mode()).ok().and_then(|r| of(&r)).or_else(|| icon("m-car"))
}
/// of a spell: its own, or the one of what it does; `id`: what the game's files call it
pub(crate) fn spell(id: &str, does: &str) -> Option<char> {
    icon(&format!("s-{id}")).or_else(|| icon(match does { "bolt" => "s-spark", "burst" => "s-nova", "push" => "s-gust", "pull" => "s-tether", "shield" => "s-ward", "haste" => "s-haste", "mend" => "s-mend", "call" => "s-stag", _ => "s-other" }))
}
/// words in what a weapon is called, and its picture; the first that fits (a shotgun is a gun as well)
const ARMS: [(&[&str], &str); 9] = [
    (&["rocket", "bazooka", "launcher", "grenade", "bomb"], "w-rocket"), (&["smg", "uzi", "minigun", "submachine"], "w-smg"), (&["shotgun"], "w-shotgun"), (&["bow"], "w-crossbow"), (&["rifle", "sniper", "laser", "carbine"], "w-rifle"),
    (&["sword", "blade", "knife", "sabre", "machete"], "w-sword"), (&["axe", "hatchet"], "w-axe"), (&["bat", "crowbar", "club", "hammer", "pipe", "wrench"], "w-bat"), (&["pistol", "revolver", "gun"], "w-pistol"),
];
/// of what is in the hand, by what it is called and by its kind
pub(crate) fn weapon(id: &str, kind: &str) -> Option<char> {
    let id = id.to_lowercase();
    icon(ARMS.iter().find(|a| a.0.iter().any(|w| id.contains(w))).map_or(match kind { "melee" => "w-bat", "thrown" => "w-rocket", _ => "w-pistol" }, |a| a.1))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn spells_and_weapons_have_the_webs_pictures() {
        for s in ["spark", "flare", "nova", "gust", "tether", "ward", "haste", "mend", "stag"] { assert!(icon(&format!("s-{s}")).is_some() && spell(s, "") == icon(&format!("s-{s}")), "{s}") }
        // one that somebody made up has the picture of what it does
        assert_eq!([spell("wings", "call"), spell("wings", "?")], [icon("s-stag"), icon("s-other")]);
        for (id, kind, to) in [("pistol", "gun", "pistol"), ("Rifle", "", "rifle"), ("shotgun", "gun", "shotgun"), ("submachine-gun", "gun", "smg"), ("crossbow", "gun", "crossbow"), ("crowbar", "melee", "bat"), ("grenade", "thrown", "rocket"), ("hatchet", "melee", "axe"), ("katana", "melee", "bat"), ("snowball", "thrown", "rocket"), ("thing", "gun", "pistol"), ("sabre", "melee", "sword")] {
            assert!(weapon(id, kind).is_some() && weapon(id, kind) == icon(&format!("w-{to}")), "{id}");
        }
    }
    #[test]
    fn every_way_has_the_picture_its_file_names() {
        let w = World::default();
        let all: Vec<String> = std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../apps/game/src/game/vehicles/library")).unwrap().filter_map(|f| f.ok()?.file_name().to_str()?.strip_suffix(".json").map(String::from)).collect();
        assert!(all.len() > 40);
        for id in &all {
            let r = w.library.row(id).unwrap();
            let named = r.icon.as_deref().unwrap_or_else(|| panic!("{id} names no picture"));
            assert!(icon(named).is_some() && of(&r) == icon(named), "{id}: {named}");
        }
        assert_eq!(of(&w.library.row("winged").unwrap()), icon("m-winged"));
        assert_eq!(of(&w.library.row("ornithopter").unwrap()), icon("m-ornithopter"));
    }
    #[test]
    fn one_that_is_new_has_a_fitting_one() {
        assert_eq!(picture("x", None, Some("winged"), "flap"), icon("m-winged"));
        assert_eq!(picture("x-ferry", None, None, "boat"), icon("m-motorboat"));
        assert_eq!(picture("x", Some("m-nothing"), None, "rotor"), icon("m-helicopter"));
        assert_eq!(picture("x", None, None, "?"), icon("m-walk"));
    }
}
