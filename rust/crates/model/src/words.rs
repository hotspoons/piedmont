//! What a node's name says about it (`rig/words.ts`). Exporters and people disagree about everything: `wheel_FL`,
//! `Wheel.Front.Left`, `RAD_VL`, `tire2`, `FL_Rim_low.001`. A name is taken apart into words, and the words are looked up.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind { /** a wheel or a part of one that turns */ Wheel, /** goes with a wheel and does not turn */ Still, /** no road wheel */ Not }
/// `disc`: only a brake disc or the like: part of a wheel, and no sign of one by itself
#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub struct Said { pub kind: Option<Kind>, pub disc: bool, pub front: Option<bool>, pub left: Option<bool> }

/// the words themselves, with `*` at the end for whatever begins so; `s?` is written out
const WHEEL: &str = "wheel wheels wheel* whel* whl tyre tyres tire tires rim rims rad raeder rader felge felgen reifen roue roues jante jantes pneu pneus rueda ruedas llanta llantas neumatico neumaticos ruota ruote cerchio cerchi gomma gomme roda rodas pneumatici koles kolesa koleso hjul dekk hubcap hubcaps spoke spokes tread treads sidewall sidewalls lug lugnut lugnuts beadlock";
const DISC: &str = "disc discs disk disks brakedisc brakediscs brakedisk brakedisks rotor rotors bremsscheibe bremsscheiben drum drums";
const STILL: &str = "caliper calipers calliper callipers brakecaliper brakecalipers bremssattel etrier etriers pinza pinze knuckle knuckles upright uprights pad pads brakepad brakepads spindle spindles hubcarrier hubcarriers mudguard mudguards";
const NOT: &str = "steer* lenkrad volant volante sterzo spare* reserve* ersatz* arch arches well wells wheelwell wheelwells wheelarch* wheelhouse housing housings fender fenders flywheel flywheels wheelie gear gears cog cogs trim trims jack wrench guard guards chair chairs barrow liner liners";
/// not part of the thing at all: what it stood on, and what other programs need
const SCENERY: &str = "ground groundplane floorplane shadow* backdrop stage studio pedestal turntable ucx ubx collision collider hitbox occluder";
fn is(list: &str, w: &str) -> bool { list.split(' ').any(|l| l.strip_suffix('*').map_or(l == w, |l| w.starts_with(l))) }

/// a letter without its accents, for those a vehicle is written with
fn bare(c: char) -> char {
    const FROM: &str = "áàâäãåéèêëíìîïóòôöõúùûüçñÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ";
    const TO: &str = "aaaaaaeeeeiiiiooooouuuucnAAAAAAEEEEIIIIOOOOOUUUUCN";
    FROM.chars().position(|f| f == c).and_then(|i| TO.chars().nth(i)).unwrap_or(c)
}
/// the words of a name: at every sign, digit and change from small to big letters
pub fn words(name: &str) -> Vec<String> {
    let c: Vec<char> = name.chars().take(400).filter(|c| !('\u{300}'..='\u{36f}').contains(c)).map(bare).collect();
    let mut out = vec![String::new()];
    for (i, k) in c.iter().enumerate() {
        if !k.is_ascii_alphabetic() { out.push(String::new()); continue }
        let (was, next) = (i.checked_sub(1).map(|i| c[i]), c.get(i + 1));
        if k.is_ascii_uppercase() && (was.is_some_and(|w| w.is_ascii_lowercase()) || was.is_some_and(|w| w.is_ascii_uppercase()) && next.is_some_and(char::is_ascii_lowercase)) { out.push(String::new()) }
        out.last_mut().unwrap().push(k.to_ascii_lowercase());
    }
    out.retain(|w| !w.is_empty());
    out
}
pub fn is_scenery(name: &str) -> bool {
    if words(name).iter().any(|w| is(SCENERY, w)) { return true }
    // lod1 and coarser
    let low: Vec<char> = name.to_lowercase().chars().collect();
    low.windows(3).enumerate().any(|(i, w)| w == ['l', 'o', 'd'] && (i == 0 || !low[i - 1].is_ascii_lowercase()) && { let j = i + 3 + usize::from(low.get(i + 3).is_some_and(|c| "_ .-".contains(*c))); low.get(j).is_some_and(|c| ('1'..='9').contains(c)) })
}
/// front and left
fn corner(w: &str) -> Option<[bool; 2]> {
    Some(match w { "fl" | "lf" | "vl" | "avg" => [true, true], "fr" | "rf" | "vr" | "avd" => [true, false], "rl" | "lr" | "bl" | "lb" | "hl" | "arg" => [false, true], "rr" | "br" | "rb" | "hr" | "ard" => [false, false], _ => return None })
}
/// words run together: frontwheel, wheelfl, lefttire
fn stuck(w: &str) -> &str {
    const ENDS: [&str; 13] = ["fl", "fr", "rl", "rr", "bl", "br", "lf", "rf", "lr", "front", "rear", "left", "right"];
    for h in ["wheel", "tyre", "tire", "rim", "rad"] { if let Some(r) = w.strip_prefix(h).filter(|r| ENDS.contains(r)) { return r } }
    let one = w.strip_suffix('s').unwrap_or(w);
    for t in ["wheel", "tyre", "tire", "rim"] { if let Some(r) = one.strip_suffix(t).filter(|r| ENDS.contains(r)) { return r } }
    w
}
pub fn says(name: &str) -> Said {
    let (mut out, all) = (Said::default(), words(name));
    for w in &all { if is(NOT, w) { out.kind = Some(Kind::Not) } else if is(STILL, w) { out.kind.get_or_insert(Kind::Still); } }
    let has = |w: &String, l: &[&str]| l.iter().any(|k| w.contains(k));
    let joined = |w: &String| { let one = w.strip_suffix('s').unwrap_or(w); ["tire", "rim"].iter().any(|t| one.strip_suffix(t).is_some_and(|r| ["front", "rear", "back", "left", "right"].contains(&r))) };
    if all.iter().any(|w| is(WHEEL, w) || is(DISC, w) || has(w, &["wheel", "tyre"]) || joined(w)) {
        out.kind.get_or_insert(Kind::Wheel);
        out.disc = !all.iter().any(|w| is(WHEEL, w) || has(w, &["wheel", "tyre", "tire"]));
    }
    for w in &all {
        let s = stuck(w);
        if let Some([f, l]) = corner(s) { out.front.get_or_insert(f); out.left.get_or_insert(l); }
        match s {
            "front" | "fore" | "fwd" | "vorn" | "vorne" | "avant" | "delantera" | "delantero" | "anteriore" | "frnt" | "ft" | "f" => { out.front.get_or_insert(true); }
            "rear" | "back" | "aft" | "hinten" | "hinter" | "arriere" | "trasera" | "trasero" | "posteriore" | "bk" | "b" => { out.front.get_or_insert(false); }
            "left" | "link" | "links" | "gauche" | "izquierda" | "izquierdo" | "sinistra" | "sinistro" | "lft" | "lt" | "l" => { out.left.get_or_insert(true); }
            "right" | "recht" | "rechts" | "droit" | "droite" | "derecha" | "derecho" | "destra" | "destro" | "rgt" | "rt" | "r" => { out.left.get_or_insert(false); }
            _ => {}
        }
    }
    out
}
/// Is one of these in it? A word with a space before or after it stands alone at that end; `~`: with a space there or without
pub fn speaks(text: &str, of: &[&str]) -> bool {
    let t = format!(" {text} ");
    of.iter().any(|o| match o.split_once('~') { Some((a, b)) => t.contains(&format!("{a}{b}")) || t.contains(&format!("{a} {b}")), None => t.contains(o) })
}
const FRONT: [&str; 22] = ["head~light", "head~lamp", "bonnet", " hood ", "windscreen", "windshield", " grill ", " grille ", "handle~bar", "front~bumper", "front~light", "front~lamp", "front~fork", "front~fender", "front~end", " fork ", "radiator", "scheinwerfer", "motorhaube", "phare", "fog~light", "fog~lamp"];
const BACK: [&str; 21] = ["tail~light", "tail~lamp", "tail~gate", "tail~pipe", " trunk ", " boot ", "exhaust", "muffler", "rear~bumper", "rear~light", "rear~lamp", "rear~wing", "rear~window", "rear~end", "spoiler", "swing~arm", "brake~light", "rueckleuchte", "auspuff", "kofferraum", "number~plate~rear"];
/// which end of a vehicle a part is usually at: 1 the front, -1 the back
pub fn end(name: &str) -> i32 { let n = words(name).join(" "); if speaks(&n, &FRONT) { 1 } else if speaks(&n, &BACK) { -1 } else { 0 } }

/// What a part of the body is, for the lamps, the glass and the paint. `Lamp`: one, and not which
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mark { Plain, Paint, Glass, Head, Tail, Left, Right, Plate, Rubber, Reverse, Lamp, Blink }
const HEAD: [&str; 9] = ["head~light", "head~lamp", "front~light", "front~lamp", "fog~light", "fog~lamp", "scheinwerfer", "phare", "daytime"];
const TAIL: [&str; 13] = ["tail~light", "tail~lamp", "rear~light", "rear~lamp", "back~light", "brake~light", "brake~lamp", "stop~light", "stop~lamp", "rueckleuchte", "ruecklicht", "bremslicht", "feu"];
const REVERSE: [&str; 3] = ["reverse~light", "reversing~light", "reverse~lamp"];
const BLINK: [&str; 10] = ["indicator", "blinker", "turn~signal", "turn~light", "turn~lamp", "turning~light", "winker", "clignotant", "intermitente", "flasher"];
const LAMP: [&str; 7] = [" light ", " lights ", " lamp ", " lamps ", " licht ", " lichter ", " led "];
const PLATE: [&str; 6] = ["license~plate", "licence~plate", "number~plate", "nummernschild", "kennzeichen", " plaque "];
const GLASS: [&str; 10] = ["glass", " window", "windscreen", "windshield", " scheibe", " vitre", " vidrio", " vetro", "sun~roof", "wind~screen"];
const RUBBER: [&str; 6] = ["rubber", " tyre", " tire", " reifen", " pneu", " gummi"];
const PAINT: [&str; 7] = [" paint", "car~paint", "car~body", "body~work", "body~paint", " lack ", "carrosserie"];
/// By its own name, by that of its material, and by what it hangs on, in that order. The side of an indicator is its place.
pub fn marked(names: &[&str], material: &str) -> Mark {
    let said = |n: &str| {
        let n = words(n).join(" ");
        // (the glass of a lamp is a lamp's)
        [(&REVERSE[..], Mark::Reverse), (&BLINK, Mark::Blink), (&HEAD, Mark::Head), (&TAIL, Mark::Tail), (&PLATE, Mark::Plate), (&LAMP, Mark::Lamp), (&GLASS, Mark::Glass), (&RUBBER, Mark::Rubber), (&PAINT, Mark::Paint)].into_iter().find(|(l, _)| speaks(&n, l)).map(|m| m.1)
    };
    let (own, by) = (names.first().and_then(|n| said(n)), said(material));
    let lamp = |m: Option<Mark>| m.filter(|m| matches!(m, Mark::Head | Mark::Tail | Mark::Reverse | Mark::Blink));
    lamp(by).or(lamp(own)).or(by).or(own).or_else(|| names.get(1).and_then(|n| said(n))).unwrap_or(Mark::Plain)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_say_what_they_say() {
        let of = |n: &str| { let s = says(n); (s.kind, s.front, s.left) };
        let w = Some(Kind::Wheel);
        for (n, front, left) in [("wheel_FL", true, true), ("Wheel.Front.Left", true, true), ("RAD_VL", true, true), ("wheelRR", false, false), ("FL_Rim_low.001", true, true), ("Roue_Arrière_Gauche", false, true), ("RearRightTires", false, false)] { assert_eq!(of(n), (w, Some(front), Some(left)), "{n}") }
        assert_eq!(of("tire2").0, w);
        assert!(says("BrakeDisc_FL").disc && says("brake_caliper").kind == Some(Kind::Still));
        for n in ["steering_wheel", "SpareWheel", "wheel_arch_FL", "Lenkrad"] { assert_eq!(of(n).0, Some(Kind::Not), "{n}") }
        assert_eq!(of("Chassis").0, None);
        assert!(is_scenery("Car_LOD2") && !is_scenery("Car_LOD0") && is_scenery("ShadowPlane") && !is_scenery("melody1"));
        assert_eq!([marked(&["Body"], "Glass_Headlight"), marked(&["TurnSignal_L"], "orange"), marked(&["door", "body"], "CarPaint"), marked(&["Windshield"], ""), marked(&["mesh_12"], "Material.003")], [Mark::Head, Mark::Blink, Mark::Paint, Mark::Glass, Mark::Plain]);
        assert_eq!((end("Head_Light_L"), end("tailLamp"), end("Door")), (1, -1, 0));
    }
}
