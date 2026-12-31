//! Finding a street, a place or a house by its name (`game/move/search.ts`). All it knows is read out of the map's own
//! files, once somebody wants to find something: nobody else is asked, and nothing that is typed goes anywhere.
use super::cells::{short, Cell, Of};
use piedmont_engine::{files::breath, part::Json, route::Graph};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum What { House, Place, Road }
/// `about`: what it is, or whose; `at`: metres east and north
#[derive(Clone, Debug, PartialEq)]
pub struct Named { pub what: What, pub name: String, pub about: String, pub at: [f64; 2] }

/// what is read of each kind of thing that may have a name
const KINDS: &[(&str, &[&str])] = &[
    ("spine", &["name", "ref", "ident", "coords"]), ("branches", &["name", "ref", "highway", "coords"]), ("stubs", &["name", "highway", "coords"]),
    ("pois", &["x", "y", "kind", "name"]), ("landuse", &["class", "ring", "name"]), ("water", &["lines", "areas"]), ("buildings", &["ring", "tags"]),
];
/// bytes that are read between two breaths
const READ: usize = 40_000;
/// lines that are shown at a time, and letters that can be typed
const LINES: usize = 8;
const LONG: usize = 40;

fn text(v: &Value) -> String { v.as_str().filter(|s| *s != "«unnamed»").map_or(String::new(), |s| s.trim().into()) }
fn spot(p: &Value) -> Option<[f64; 2]> { Some([p[0].as_f64()?, p[1].as_f64()?]) }
/// half way along a line
fn half(v: &Value) -> Option<[f64; 2]> { let a = v.as_array()?; spot(a.get(a.len() / 2)?) }
fn middle(v: &Value) -> Option<[f64; 2]> { let p: Vec<_> = v.as_array()?.iter().filter_map(spot).collect(); (!p.is_empty()).then(|| [0, 1].map(|i| p.iter().map(|p| p[i]).sum::<f64>() / p.len() as f64)) }
fn plain(s: &str) -> String { s.replace('_', " ") }
fn take(kind: &str, v: &Value, out: &mut Vec<Named>) {
    let mut put = |what, name: String, about: String, at: Option<[f64; 2]>| if let (false, Some(at)) = (name.is_empty(), at) { out.push(Named { what, name, about, at }) };
    let first = |k: &[&str]| k.iter().map(|k| text(&v[*k])).find(|s| !s.is_empty()).unwrap_or_default();
    match kind {
        "spine" | "branches" | "stubs" => put(What::Road, first(&["name", "ref", "ident"]), plain(&text(&v["highway"])), half(&v["coords"])),
        "pois" => put(What::Place, text(&v["name"]), plain(text(&v["kind"]).rsplit('=').next().unwrap_or_default()), v["x"].as_f64().zip(v["y"].as_f64()).map(|(x, y)| [x, y])),
        "landuse" => put(What::Place, text(&v["name"]), plain(&text(&v["class"])), middle(&v["ring"])),
        "water" => {
            for l in v["lines"].as_array().into_iter().flatten() { put(What::Place, text(&l["name"]), "water".into(), half(&l["pts"])) }
            for a in v["areas"].as_array().into_iter().flatten() { put(What::Place, text(&a["name"]), "water".into(), middle(&a["ring"])) }
        }
        _ => {
            let of = |k: &str| text(&v["tags"][k]);
            let (number, street, name) = (of("addr:housenumber"), of("addr:street"), of("name"));
            if !number.is_empty() && !street.is_empty() { put(What::House, format!("{number} {street}"), name, middle(&v["ring"])) }
            else { let is = ["amenity", "shop", "leisure", "office"].iter().map(|k| of(k)).find(|s| !s.is_empty()).unwrap_or_default(); put(What::Place, name, [plain(&is), street].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", "), middle(&v["ring"])) }
        }
    }
}
/// everything with a name in a manifest or in a square's file
pub async fn read(bytes: &[u8]) -> Result<Vec<Named>, String> {
    let (mut j, mut out, mut done) = (Json { b: bytes, i: 0 }, vec![], 0);
    j.want(b'{')?;
    while let Some(k) = j.key()? {
        match KINDS.iter().find(|x| x.0 == k) {
            None => j.skip()?,
            Some((kind, keys)) if j.peek() == Some(b'[') => { j.want(b'[')?; while j.item()? { take(kind, &j.pick(keys)?, &mut out); if j.i - done > READ { done = j.i; breath().await } } }
            Some((kind, keys)) => take(kind, &j.pick(keys)?, &mut out),
        }
        if j.i - done > READ { done = j.i; breath().await }
    }
    Ok(out)
}

/// every street of a map by its name, out of the file its roads are in: where it goes, a place in each hundred metres
pub async fn streets(g: &Graph) -> Vec<Named> {
    let (mut out, mut had) = (vec![], HashSet::new());
    for (i, (name, class, at)) in g.named().enumerate() {
        if i % 512 == 511 { breath().await }
        if had.insert((name, (at[0] / 100.0).round() as i64, (at[1] / 100.0).round() as i64)) { out.push(Named { what: What::Road, name: name.into(), about: plain(class), at }) }
    }
    out
}
/// What is written on a square of the map: whoever reads a name there can find it. (A street is written as maps shorten it, and nothing says what a wood or a lake is.)
pub fn written(c: &Cell) -> Vec<Named> {
    let names = c.names.iter().map(|n| Named { what: if n.kind == Of::Road { What::Road } else { What::Place }, name: n.text.to_string(), about: String::new(), at: n.at });
    names.chain(c.places.iter().filter_map(|p| Some(Named { what: What::Place, name: p.name.as_ref()?.to_string(), about: String::new(), at: p.at }))).collect()
}

/// a letter without what is over or under it: a keyboard may not have it
fn bare(c: char) -> char {
    const LIKE: &[(&str, char)] = &[("àáâãäåāăą", 'a'), ("çćč", 'c'), ("ďđ", 'd'), ("èéêëēėęě", 'e'), ("ğģ", 'g'), ("ìíîïīįı", 'i'), ("łľ", 'l'), ("ñńňņ", 'n'), ("òóôõöøōő", 'o'), ("řŕ", 'r'), ("śšşș", 's'), ("ťţț", 't'), ("ùúûüūůűų", 'u'), ("ýÿ", 'y'), ("źżž", 'z')];
    if c.is_ascii() { c } else { LIKE.iter().find(|l| l.0.contains(c)).map_or(c, |l| l.1) }
}
/// As it is looked for: small letters, no apostrophes and dots, and a space for whatever else is no letter and no number.
fn fold(s: &str) -> String { s.chars().filter(|c| !matches!(c, '\'' | '’' | '‘' | '`' | '.')).flat_map(char::to_lowercase).map(|c| if c.is_alphanumeric() { bare(c) } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ") }
/// m: the same name so near is the same place; a wood, a lake or a river is large, and has its name in many places
const SAME: f64 = 100.0;
const LARGE: f64 = 3000.0;
/// m: the pieces of a road among which its middle is, round the one that is nearest: there may be a street of that name in every town
const TOWN: f64 = 2000.0;
fn apart(a: [f64; 2], b: [f64; 2]) -> f64 { (a[0] - b[0]).hypot(a[1] - b[1]) }

struct Entry { is: Named, /** what is looked in: its name in full and as the map writes it, and what it is */ hay: String, /** so much of that is its name */ named: usize, /** a road's other pieces */ all: Vec<[f64; 2]> }
#[derive(Default)]
pub struct Finder {
    /// it is being typed in
    pub open: bool,
    pub text: String, pub pick: usize, pub hits: Vec<Named>,
    /// a number was asked for that no house here has, and these are what is found without it
    pub bare: bool,
    /** a road is known by its name as maps shorten it, everything else by its name and where it is */ all: Vec<Entry>, roads: HashMap<String, usize>, places: HashMap<(What, String), Vec<usize>>,
}
/// How well a word fits: 0 it begins with it, 1 another word does, 2 it is within one. (A number is no part of another number, one letter is in everything, and what a thing is, after its name, is looked for by its words.)
fn fits(hay: &str, named: usize, w: &str) -> Option<i32> {
    if hay.starts_with(w) { return Some(0) }
    if hay.match_indices(w).any(|m| hay.as_bytes()[m.0 - 1] == b' ') { return Some(1) }
    (w.chars().count() > 1 && !w.starts_with(|c: char| c.is_ascii_digit()) && hay[..named].contains(w)).then_some(2)
}
impl Finder {
    /// What was read of one more file. A road is in many pieces and in many files, and is one line all the same.
    pub fn learn(&mut self, v: Vec<Named>, me: [f64; 2]) {
        for n in v {
            let hay = |n: &Named| { let name = fold(&format!("{} {}", n.name, short(&n.name))); (format!("{name} {}", fold(&n.about)), name.len()) };
            let known = if n.what == What::Road { let i = self.all.len(); Some(*self.roads.entry(fold(&short(&n.name))).or_insert(i)).filter(|k| *k < i) } else {
                let same = self.places.entry((n.what, n.name.clone())).or_default();
                let large = |s: &str| s.is_empty() || s == "water";
                let had = same.iter().copied().find(|i| { let e = &self.all[*i]; let d = if large(&n.about) || large(&e.is.about) { LARGE } else { SAME }; e.all.iter().any(|p| apart(*p, n.at) < d) });
                if had.is_none() { same.push(self.all.len()) }
                had
            };
            let Some(i) = known else { let (hay, named) = hay(&n); self.all.push(Entry { hay, named, all: vec![n.at], is: n }); continue };
            let e = &mut self.all[i];
            if !e.all.iter().any(|p| apart(*p, n.at) < 50.0) { e.all.push(n.at) }
            // (what it is may be known only now, and its name in full)
            let (longer, about) = (n.name.len() > e.is.name.len(), e.is.about.is_empty() && !n.about.is_empty());
            if longer { e.is.name = n.name }
            if about { (e.is.about, e.is.at) = (n.about, n.at) }
            if longer || about { (e.hay, e.named) = hay(&e.is) }
        }
        self.seek(me)
    }
    #[cfg(test)]
    fn known(&self) -> usize { self.all.len() }
    /// what fits what is typed; the pick stays where it is as far as it can
    fn seek(&mut self, me: [f64; 2]) {
        let asked = fold(&self.text);
        let words: Vec<&str> = asked.split(' ').filter(|w| !w.is_empty()).collect();
        self.hits = self.find(&words, me);
        self.bare = self.hits.is_empty() && words.len() > 1 && words[0].starts_with(|c: char| c.is_ascii_digit());
        if self.bare { self.hits = self.find(&words[1..], me); self.bare = !self.hits.is_empty() }
        self.pick = self.pick.min(self.hits.len().saturating_sub(1))
    }
    /// Every word has to be there, or a part of it. First what begins with the first of them, then where another word does, then what has it within a word; of these a house before a
    /// place and a place before a road; and the nearest first. Where that is more than is shown and no number was asked for, houses come last: each has its street's name too, and would hide the street.
    fn find(&self, words: &[&str], me: [f64; 2]) -> Vec<Named> {
        let Some(first) = words.first() else { return vec![] };
        let number = words.iter().any(|w| w.starts_with(|c: char| c.is_ascii_digit()));
        let mut v: Vec<(i32, f64, &Entry)> = self.all.iter().filter_map(|e| {
            // (a word that is only within one makes all of it that)
            let how = words.iter().try_fold(0, |most, w| Some(most.max(if fits(&e.hay, e.named, w)? == 2 { 2 } else { 0 })))?.max(fits(&e.hay, e.named, first)?);
            Some((how * 10 + match e.is.what { What::House => 0, What::Place => 1, What::Road => 2 }, e.all.iter().map(|p| apart(*p, me)).fold(f64::MAX, f64::min), e))
        }).collect();
        if v.len() > LINES && !number { for x in v.iter_mut().filter(|x| x.2.is.what == What::House) { x.0 += 100 } }
        v.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
        // (of a road the piece that is nearest to the middle of all of them: the middle itself may be in a field)
        v.into_iter().take(LINES).map(|(.., e)| {
            if e.is.what != What::Road { return e.is.clone() }
            let first = e.all.iter().copied().min_by(|a, b| apart(*a, me).total_cmp(&apart(*b, me))).unwrap_or(e.is.at);
            let here: Vec<[f64; 2]> = e.all.iter().copied().filter(|p| apart(*p, first) < TOWN).collect();
            let mid = [0, 1].map(|i| here.iter().map(|p| p[i]).sum::<f64>() / here.len() as f64);
            let far = |p: &[f64; 2]| (p[0] - mid[0]).hypot(p[1] - mid[1]);
            Named { at: here.iter().copied().min_by(|a, b| far(a).total_cmp(&far(b))).unwrap_or(e.is.at), ..e.is.clone() }
        }).collect()
    }
    /// A key by the browser's name for it, while it is being typed in; what was chosen by it. All of them are its own.
    pub fn key(&mut self, code: &str, again: bool, me: [f64; 2]) -> Option<Named> {
        let n = self.hits.len();
        match code {
            "Escape" => { if !again { self.open = false } return None }
            "Enter" | "NumpadEnter" => return if again { None } else { self.hits.get(self.pick).cloned() },
            "ArrowDown" => { if n > 0 { self.pick = (self.pick + 1) % n } return None }
            "ArrowUp" => { if n > 0 { self.pick = (self.pick + n - 1) % n } return None }
            "Backspace" => { self.text.pop(); }
            _ => {
                let c = match code {
                    "Space" => ' ', "Minus" => '-', "Quote" => '\'', "Period" => '.', "Comma" => ',',
                    c => match ["Key", "Digit", "Numpad"].iter().find_map(|k| c.strip_prefix(k)).filter(|c| c.len() == 1).and_then(|c| c.chars().next()) { Some(c) => c.to_ascii_lowercase(), None => return None },
                };
                if self.text.len() < LONG && !(c == ' ' && (self.text.is_empty() || self.text.ends_with(' '))) { self.text.push(c) }
            }
        }
        self.pick = 0;
        self.seek(me);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Work;
    const MAP: &str = r#"{"slug": "x", "spine": {"ident": "XX 9", "name": null, "coords": [[0, 0], [100, 0], [200, 0]]},
        "branches": [{"name": "Quill Street", "highway": "residential", "coords": [[0, 0], [10, 0], [20, 0]]}, {"name": "Quill Street", "highway": "residential", "coords": [[20, 0], [900, 0], [940, 0]]}, {"name": "Quill Street", "coords": [[20, 0], [500, 90], [540, 0]]}, {"name": "«unnamed»", "highway": "service", "coords": [[5, 5], [6, 6]]}, {"name": "Upper Quillon Road", "highway": "tertiary", "coords": [[0, 9], [9, 9]]}],
        "pois": [{"x": 50, "y": 60, "kind": "amenity=fast_food", "name": "Quill Diner"}, {"x": 1, "y": 1, "kind": "amenity=bench", "name": null}],
        "buildings": [{"ring": [[0, 0], [10, 0], [10, 10], [0, 10]], "tags": {"building": "house", "addr:housenumber": "12", "addr:street": "Quill Street"}}, {"ring": [[48, 58], [52, 58], [52, 62], [48, 62]], "tags": {"name": "Quill Diner", "amenity": "fast_food"}}, {"ring": [[0, 0], [1, 1], [2, 0]], "tags": {"building": "yes", "addr:street": "Quill Street"}}],
        "water": {"lines": [{"name": "Teal Run", "pts": [[0, 0, 0], [7, 8, 0], [9, 9, 0]]}], "areas": []}}"#;
    fn knows() -> Finder { let mut f = Finder::default(); f.learn(Work::new(None, |_| async { read(MAP.as_bytes()).await }).make(Ok(vec![])).finish().unwrap(), [0.0; 2]); f }
    fn types(f: &mut Finder, s: &str) -> Vec<String> {
        f.text.clear();
        for c in s.chars() { let c = if c == ' ' { "Space".into() } else if c.is_ascii_digit() { format!("Digit{c}") } else { format!("Key{}", c.to_ascii_uppercase()) }; assert_eq!(f.key(&c, false, [0.0; 2]), None) }
        f.hits.iter().map(|h| h.name.clone()).collect()
    }
    #[test]
    fn everything_with_a_name_is_there_once() {
        let mut f = knows();
        assert_eq!(f.known(), 6);
        assert_eq!(types(&mut f, "quill"), ["Quill Diner", "Quill Street", "12 Quill Street", "Upper Quillon Road"]);
        assert_eq!((f.hits[0].about.as_str(), f.hits[0].at, f.hits[1].at), ("fast food", [50.0, 60.0], [500.0, 90.0]));
        assert_eq!((types(&mut f, "teal"), types(&mut f, "xx 9")), (vec!["Teal Run".to_string()], vec!["XX 9".to_string()]));
        assert!(types(&mut f, "zebra").is_empty() && types(&mut f, "").is_empty());
        // the same again changes nothing
        f.learn(vec![Named { what: What::Place, name: "Quill Diner".into(), about: String::new(), at: [51.0, 60.0] }], [0.0; 2]);
        assert_eq!(f.known(), 6);
    }
    #[test]
    fn a_part_of_a_name_finds_it_however_it_is_written() {
        let mut f = knows();
        let road = |name: &str, about: &str, at| Named { what: What::Road, name: name.into(), about: about.into(), at };
        assert_eq!(types(&mut f, "eal ru"), ["Teal Run"]);
        assert_eq!(types(&mut f, "uillon"), ["Upper Quillon Road"]);
        // one letter within a word is in everything, and a part of a number is another number
        f.learn(vec![road("MD 450", "trunk", [0.0; 2])], [0.0; 2]);
        assert!(types(&mut f, "50").is_empty() && types(&mut f, "z").is_empty());
        assert_eq!((types(&mut f, "md 45"), types(&mut f, "450")), (vec!["MD 450".to_string()], vec!["MD 450".to_string()]));
        // what is typed has no small and large letters, and what is found may have any, and signs, and letters no keyboard has
        f.learn(vec![road("O’Dell-McKay Café PIKE", "", [0.0; 2])], [0.0; 2]);
        for s in ["odell", "mckay", "ckay caf", "cafe pike", "cafe pi"] { assert_eq!(types(&mut f, s), ["O’Dell-McKay Café PIKE"], "{s}") }
        // as the map writes it, and in full: it is one road, by the longer name
        let n = f.known();
        f.learn(vec![road("Crain Hwy", "", [0.0; 2]), road("Crain Highway", "primary", [10.0, 0.0])], [0.0; 2]);
        assert_eq!(f.known(), n + 1);
        for s in ["crain hwy", "crain highway", "rain high"] { assert_eq!(types(&mut f, s), ["Crain Highway"], "{s}") }
    }
    #[test]
    fn a_street_is_not_hidden_by_its_houses() {
        let mut f = knows();
        f.learn((20..60).map(|n| Named { what: What::House, name: format!("{n} Upper Quillon Road"), about: String::new(), at: [0.0; 2] }).collect(), [0.0; 2]);
        for s in ["upper", "quillon", "uillon", "quillon road"] { assert_eq!(types(&mut f, s)[0], "Upper Quillon Road", "{s}") }
        assert_eq!(types(&mut f, "33 upp"), ["33 Upper Quillon Road"]);
    }
    #[test]
    fn of_two_streets_of_one_name_the_near_one_is_meant() {
        let mut f = Finder::default();
        f.learn([0.0, 200.0, 400.0, 30_000.0, 30_200.0, 30_400.0, 30_600.0].map(|x| Named { what: What::Road, name: "Main Street".into(), about: String::new(), at: [x, 0.0] }).into(), [0.0; 2]);
        types(&mut f, "main");
        assert_eq!((f.hits.len(), f.hits[0].at), (1, [200.0, 0.0]));
    }
    #[test]
    fn every_word_counts_and_a_number_that_is_not_there_does_not() {
        let mut f = knows();
        assert_eq!(types(&mut f, "street quill"), ["12 Quill Street", "Quill Street"]);
        assert_eq!(types(&mut f, "12 quill st"), ["12 Quill Street"]);
        assert!(!f.bare);
        assert_eq!(types(&mut f, "77 quill st"), ["Quill Street", "12 Quill Street"]);
        assert!(f.bare);
        // up from the first is the last, and Enter takes it
        f.key("ArrowUp", false, [0.0; 2]);
        assert_eq!(f.key("Enter", false, [0.0; 2]).map(|h| (h.name, h.at)), Some(("12 Quill Street".into(), [5.0, 5.0])));
        f.key("Backspace", true, [0.0; 2]);
        assert_eq!((f.text.as_str(), f.pick), ("77 quill s", 0));
    }
}
