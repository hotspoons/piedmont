//! Which picture stands for a way to get about (`ui/gamepics.ts`). Asked by what its file names, then by its id, by the figure it is drawn as and by how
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

#[cfg(test)]
mod tests {
    use super::*;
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
