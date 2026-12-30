//! Places somebody named in a model, for the game to know them by: an empty node (or any other) called `eye.driver` is where
//! whoever drives has their eyes. `eye_driver`, `Eye-Driver` and Blender's `eye.driver.001` are the same name.
use crate::{find::Found, shape::{through, times, Tree, V}};

/// what a name says, if it is that of a place: `eye.driver` for all its spellings
fn said(name: &str) -> Option<String> {
    let l = name.to_lowercase();
    let mut w: Vec<&str> = l.split(['.', '_', '-', ' ', ':']).filter(|w| !w.is_empty()).collect();
    if w.len() > 2 && w[w.len() - 1].bytes().all(|b| b.is_ascii_digit()) { w.pop(); }
    match w[..] { ["eye" | "eyes", who] if who.bytes().all(|b| b.is_ascii_alphanumeric()) => Some(format!("eye.{who}")), _ => None }
}
/// Every named place in the vehicle's own metres (ahead, up from the ground, to the right), and what is wrong with those that
/// are not taken: one that is nowhere near the vehicle, and a second one of the same name.
pub fn places(t: &Tree, f: &Found) -> (Vec<(String, V)>, Vec<String>) {
    let (m, [long, wide, high]) = (f.fit.matrix(), f.size);
    let (mut out, mut wrong): (Vec<(String, V)>, Vec<String>) = (vec![], vec![]);
    for n in &t.nodes {
        let Some(name) = said(&n.name) else { continue };
        let at = through(&times(&m, &n.world), [0.0; 3]).map(|v| (v * 1000.0).round() / 1000.0 + 0.0);
        if !(at[0].abs() < long && at[1] > 0.0 && at[1] < high * 1.5 && at[2].abs() < wide) { wrong.push(format!("The place {name} is not in the vehicle, and is left out.")); continue }
        if out.iter().any(|o| o.0 == name) { wrong.push(format!("There is more than one {name}. The first is taken.")); continue }
        out.push((name, at))
    }
    (out, wrong)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::shape::{Node, ONE};
    #[test]
    fn a_place_goes_by_its_name_however_it_is_spelt() {
        for n in ["eye.driver", "Eye_Driver", "eye-driver", "eye.driver.001", "EYES DRIVER"] { assert_eq!(said(n).as_deref(), Some("eye.driver"), "{n}") }
        for n in ["eye", "eyelid", "eye.left.lens", "driver", "hawkeye.driver", ""] { assert_eq!(said(n), None, "{n}") }
    }
    #[test]
    fn a_place_is_in_the_vehicles_own_metres() {
        let node = |name: &str, at: V| { let mut w = ONE; w[12..15].copy_from_slice(&at); Node { name_in_file: name.into(), name: name.into(), parent: None, world: w, prims: vec![] } };
        let f = Found { size: [4.5, 1.8, 1.4], ..Found::default() };
        // (what the way from the file to the vehicle does to any place, it does to this one)
        let want = through(&f.fit.matrix(), [0.2, 1.1, 0.3]);
        let t = Tree { nodes: vec![node("body", [0.0; 3]), node("eye.driver", [0.2, 1.1, 0.3]), node("eye.driver.001", [0.1, 1.0, 0.0]), node("eye.guest", [90.0, 1.0, 0.0])], ..Tree::default() };
        let (p, wrong) = places(&t, &f);
        assert_eq!(p.len(), 1);
        assert!(p[0].0 == "eye.driver" && (0..3).all(|i| (p[0].1[i] - want[i]).abs() < 1e-3), "{p:?} {want:?}");
        assert_eq!(wrong.len(), 2, "{wrong:?}");
    }
}
