//! How the menu looks in a world or in a game: data, which whoever draws the menu goes by (`piedmont_view::style::dress`). A world has it in
//! `menu.json` beside its map (`papers.rs`; the editor writes it from `look.menu`), and a game says it with `engine.menu(...)`, over
//! what the world says and for as long as it is played. All that is left out is as the look has it that it begins from.
use crate::World;
use serde_json::Value;

/// the looks there are to begin from, in the order the menu knows them by
pub const LIKE: [&str; 4] = ["standard", "atlas", "garage", "wide shot"];
/// What can have a colour. `page`: what all is written on; `ink`, `soft`: what is written, and what is written smaller; `line`: thin lines;
/// `accent`: what is in hand; `on_accent`: what is written on that; `mark`: letters that stand out on the page; `warn`: what went wrong.
pub const COLORS: [&str; 8] = ["page", "ink", "soft", "line", "accent", "on_accent", "mark", "warn"];
/// and of the map that lies under Atlas
pub const MAP: [&str; 7] = ["land", "water", "green", "built", "road", "highway", "route"];
/// the fonts there are, by families
pub const FONTS: [&str; 5] = ["plex", "fraunces", "archivo", "league gothic", "barlow"];

/// Colours are 0xrrggbb as a page has them; fonts are places in `FONTS`; `still`: nothing in it moves.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Theme { pub name: String, pub like: usize, pub colors: [Option<u32>; 8], pub map: [Option<u32>; 7], pub titles: Option<usize>, pub text: Option<usize>, pub still: bool }

/// "#rgb" or "#rrggbb"
fn color(v: &Value) -> Option<u32> {
    let s = v.as_str()?.strip_prefix('#').filter(|s| s.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let n = u32::from_str_radix(s, 16).ok()?;
    match s.len() { 6 => Some(n), 3 => Some([8, 4, 0].iter().fold(0, |all, by| all << 8 | (n >> by & 15) * 17)), _ => None }
}
impl Theme {
    /// Of a document, or of the name of a look alone. What cannot be read is left as the look has it, and told.
    pub fn read(doc: &Value) -> (Option<Theme>, Vec<String>) {
        let (mut t, mut bad) = (Theme::default(), vec![]);
        let among = |v: &Value, all: &[&str], what: &str, bad: &mut Vec<String>| -> Option<usize> {
            let at = v.as_str().and_then(|s| all.iter().position(|n| n.eq_ignore_ascii_case(&s.replace(['-', '_'], " "))));
            if at.is_none() { bad.push(format!("menu: {what} is one of {}, not {v}", all.join(", "))) }
            at
        };
        if doc.is_string() { return (among(doc, &LIKE, "a look", &mut bad).map(|like| Theme { name: LIKE[like].into(), like, ..t }), bad) }
        let Some(o) = doc.as_object() else { return (None, vec!["menu: a theme is an object, or the name of a look".into()]) };
        for (k, v) in o {
            match k.as_str() {
                // (who wrote it: `store.mjs`)
                "from" | "$schema" => {}
                "name" => match v.as_str() { Some(s) => t.name = s.chars().take(60).collect(), None => bad.push("menu: name is text".into()) },
                "like" => t.like = among(v, &LIKE, "like", &mut bad).unwrap_or(0),
                "still" => match v.as_bool() { Some(b) => t.still = b, None => bad.push("menu: still is true or false".into()) },
                "colors" | "map" | "fonts" => {
                    let Some(all) = v.as_object() else { bad.push(format!("menu: {k} is an object")); continue };
                    for (n, v) in all {
                        if k == "fonts" { match n.as_str() { "titles" => t.titles = among(v, &FONTS, "fonts.titles", &mut bad), "text" => t.text = among(v, &FONTS, "fonts.text", &mut bad), _ => bad.push(format!("menu: fonts has titles and text, not {n}")) } continue }
                        let (names, to): (&[&str], &mut [Option<u32>]) = if k == "map" { (&MAP, &mut t.map) } else { (&COLORS, &mut t.colors) };
                        match (names.iter().position(|x| x == n), color(v)) {
                            (Some(i), Some(c)) => to[i] = Some(c),
                            (Some(_), None) => bad.push(format!("menu: {k}.{n} is a colour like \"#1f1b17\", not {v}")),
                            (None, _) => bad.push(format!("menu: {k} has {}, not {n}", names.join(", "))),
                        }
                    }
                }
                _ => bad.push(format!("menu: a theme has name, like, colors, map, fonts and still, not {k}")),
            }
        }
        (Some(t), bad)
    }
}

/// what the world says, and over it what the game says that is played
#[derive(Default)]
struct Worn { world: Option<Theme>, game: Option<Theme> }
impl World {
    /// how the menu is to look here; none: nobody has said anything
    pub fn menu_theme(&self) -> Option<&Theme> { let w = self.get::<Worn>()?; w.game.as_ref().or(w.world.as_ref()) }
    fn worn(&mut self) -> &mut Worn { if self.get::<Worn>().is_none() { self.put(Worn::default()) } self.get_mut().unwrap() }
    /// takes the world's `menu.json`; what is wrong with it
    pub fn set_menu(&mut self, doc: &Value) -> Vec<String> { let (t, bad) = Theme::read(doc); self.worn().world = t; bad }
    /// a game's word on it; null: it has none any more
    pub fn game_menu(&mut self, doc: &Value) -> Vec<String> {
        if doc.is_null() { if self.get::<Worn>().is_some() { self.worn().game = None } return vec![] }
        let (t, bad) = Theme::read(doc);
        if t.is_some() { self.worn().game = t }
        bad
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn what_is_left_out_is_as_the_look_has_it() {
        assert_eq!(Theme::read(&json!({})), (Some(Theme::default()), vec![]));
        assert_eq!(Theme::read(&json!("wide-shot")), (Some(Theme { name: "wide shot".into(), like: 3, ..Theme::default() }), vec![]));
        let (t, bad) = Theme::read(&json!({ "name": "Harbour", "like": "atlas", "colors": { "page": "#102030", "ink": "#fff" }, "map": { "water": "#204060" }, "fonts": { "titles": "League Gothic", "text": "plex" }, "still": true }));
        assert_eq!((t, bad), (Some(Theme { name: "Harbour".into(), like: 1, colors: [Some(0x102030), Some(0xffffff), None, None, None, None, None, None], map: [None, Some(0x204060), None, None, None, None, None], titles: Some(3), text: Some(0), still: true }), vec![]));
    }
    #[test]
    fn what_cannot_be_read_is_told_and_the_rest_holds() {
        let (t, bad) = Theme::read(&json!({ "like": "neon", "colors": { "page": "red", "ink": "#12345", "accent": "#ff0000", "sparkle": "#fff" }, "fonts": { "titles": "comic", "feet": "plex" }, "still": 1, "music": "loud", "map": 3 }));
        assert_eq!(t, Some(Theme { colors: [None, None, None, None, Some(0xff0000), None, None, None], ..Theme::default() }));
        assert_eq!(bad.len(), 9, "{bad:?}");
        for v in [json!(3), json!(null), json!([]), json!("neon")] { let (t, bad) = Theme::read(&v); assert!(t.is_none() && bad.len() == 1, "{v}") }
    }
}
