//! The tuning panel: every number somebody owns (`piedmont_tune::Tuned`), turned while the game goes on beside it. F6 or
//! the menu opens it; the arrows, a pad's cross or the mouse work it, and everything else still drives. It knows none of
//! the numbers: the host hands it the owners for every picture (`turn`), and whoever is not there has no rows. Only what
//! was moved is kept, by name; a name that nobody has any more is let lie.
use crate::menu::{dot, line, Act, Line, ARROW, STEP};
use piedmont_engine::input::Pad;
use piedmont_tune::{Row, Tuned};
use serde_json::{json, Value};
use std::collections::BTreeMap;

type Values = BTreeMap<String, f64>;
/// what was moved from what it came with (`light.exposure`), and the same under names somebody can go back to
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Tuning { pub moved: Values, pub presets: BTreeMap<String, Values> }
impl Tuning {
    pub fn read(v: &Value) -> Tuning {
        let of = |v: &Value| -> Values { v.as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_f64()?))).collect() };
        Tuning { moved: of(&v["tuning"]), presets: v["presets"].as_object().into_iter().flatten().map(|(k, v)| (k.clone(), of(v))).collect() }
    }
    pub fn write(&self, v: &mut Value) { v["tuning"] = json!(self.moved); v["presets"] = json!(self.presets) }
}
/// whoever has numbers, as they stood in the last picture
struct Shelf { id: &'static str, title: &'static str, rows: &'static [Row], now: Vec<f64>, base: Vec<f64>, presets: &'static [(&'static str, &'static [f64])], says: Vec<String> }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Item { Find, Only, Load, Keep, Forget, Clear, Shelf(usize), Set(usize), Row(usize, usize), Say(usize, usize) }
/// In units of `dot`: how wide it is, where the bars or the choices begin, how long a bar is and where the numbers are.
const WIDE: f32 = 316.0;
const AT: f32 = 128.0;
const LONG: f32 = 120.0;
const NUMBER: f32 = 256.0;
/// lines over the list and under it
const HEAD: usize = 2;
const FOOT: usize = 4;
/// a step that is held for so many goes three at a time
const RUN: u32 = 12;
#[derive(Default)]
pub struct Tuner {
    pub open: bool,
    shelves: Vec<Shelf>, /** whose rows are shown */ out: Option<&'static str>, at: usize, /** the first line that is seen, and how many are */ from: usize, room: usize,
    /// which of the presets the first line has, by its place, and which of a shelf's own
    preset: usize, set: usize,
    /// what is looked for, whether somebody is typing it, and whether only what was moved is shown
    find: String, typing: bool, only: bool,
    /// what the menu makes of some of them, which is as it came to whoever turns them here
    under: Values,
    /// what is to be as it came
    undone: Vec<String>, run: u32, /** the bar the mouse has */ bar: Option<(usize, usize)>, /** a pad's button that did something is still down */ rests: bool,
}
fn key(id: &str, r: &Row) -> String { format!("{id}.{}", r.key) }
fn same(a: f64, b: f64) -> bool { (a - b).abs() <= 1e-6 * a.abs().max(b.abs()).max(1e-3) }
/// as many figures as a step has
fn number(r: &Row, v: f64) -> String {
    if r.switch() { return if v > 0.5 { "on" } else { "off" }.into() }
    let n = (0..5).find(|n| { let s = r.range[2] * 10f64.powi(*n); (s - s.round()).abs() < 1e-6 }).unwrap_or(5) as usize;
    format!("{v:.n$} {}", r.unit).trim_end().into()
}
impl Tuner {
    /// Once a picture, before it: `all` calls what it is given with every owner there is. What was moved is so again even when its owner is a new one: another map, another car.
    pub fn turn(&mut self, t: &Tuning, all: &mut dyn FnMut(&mut dyn FnMut(&mut dyn Tuned))) {
        let (undone, open, shelves) = (std::mem::take(&mut self.undone), self.open, &mut self.shelves);
        shelves.clear();
        if !open && undone.is_empty() && t.moved.is_empty() && self.under.is_empty() { return }
        let under = &self.under;
        all(&mut |o| {
            let id = o.id();
            for r in o.rows() {
                let k = key(id, r);
                let to = match t.moved.get(&k).or(under.get(&k)) { Some(v) => r.fit(*v), None if undone.contains(&k) => Some(o.base(r)), None => None };
                if let (Some(to), Some(is)) = (to, o.get(r.key)) { if !same(to, is) { o.set(r.key, to) } }
            }
            if open { shelves.push(Shelf { id, title: o.title(), rows: o.rows(), now: o.rows().iter().map(|r| o.get(r.key).unwrap_or(f64::NAN)).collect(), base: o.rows().iter().map(|r| under.get(&key(id, r)).copied().unwrap_or_else(|| o.base(r))).collect(), presets: o.presets(), says: o.says() }) }
        });
        self.at = self.at.min(self.items().len() - 1);
    }
    pub(crate) fn lay_under(&mut self, to: Values) { if self.under != to { let was = std::mem::replace(&mut self.under, to); self.undone.extend(was.into_keys().filter(|k| !self.under.contains_key(k))) } }
    /// not all rows are shown, but those of every shelf that are asked for
    fn narrow(&self) -> bool { self.only || !self.find.is_empty() }
    fn wanted(&self, s: &Shelf, k: usize) -> bool {
        let r = &s.rows[k];
        let text = format!("{} {} {} {}", s.title, r.name, r.help, r.key).to_lowercase();
        (!self.only || !same(s.now[k], s.base[k])) && self.find.split_whitespace().all(|w| text.contains(w))
    }
    fn items(&self) -> Vec<Item> {
        let mut v = vec![Item::Find, Item::Only, Item::Load, Item::Keep, Item::Forget, Item::Clear];
        for (i, s) in self.shelves.iter().enumerate() {
            if self.narrow() {
                let rows: Vec<Item> = (0..s.rows.len()).filter(|k| self.wanted(s, *k)).map(|k| Item::Row(i, k)).collect();
                if !rows.is_empty() { v.push(Item::Shelf(i)); v.extend(rows) }
                continue
            }
            v.push(Item::Shelf(i));
            if self.out != Some(s.id) { continue }
            if !s.presets.is_empty() { v.push(Item::Set(i)) }
            v.extend((0..s.rows.len()).map(|k| Item::Row(i, k)));
            v.extend((0..s.says.len()).map(|k| Item::Say(i, k)));
        }
        v
    }
    /// puts a number where it is wanted; what is as it came is not kept
    fn put(&mut self, t: &mut Tuning, i: usize, k: usize, v: f64) {
        let s = &mut self.shelves[i];
        let (r, Some(v)) = (&s.rows[k], s.rows[k].fit(v)) else { return };
        let name = key(s.id, r);
        // (a car's own number may be between two steps: then the nearest is its own)
        if r.fit(s.base[k]).is_some_and(|b| same(b, v)) { s.now[k] = s.base[k]; if t.moved.remove(&name).is_some() { self.undone.push(name) } } else { s.now[k] = v; t.moved.insert(name, v); }
    }
    fn load(&mut self, t: &mut Tuning, to: Values) { let was = std::mem::replace(&mut t.moved, to); self.undone.extend(was.into_keys().filter(|k| !t.moved.contains_key(k))) }
    /// True: something is another, and is to be kept.
    pub(crate) fn act(&mut self, t: &mut Tuning, a: Act) -> bool {
        let items = self.items();
        let (n, item) = (items.len(), items[self.at.min(items.len() - 1)]);
        let by = match a { Act::Left => -1i64, Act::Right => 1, _ => 0 };
        let on = |i: usize, n: usize| (i as i64 + by).rem_euclid(n.max(1) as i64) as usize;
        match (item, a) {
            (_, Act::Up | Act::Down) => { self.at = if a == Act::Up { (self.at + n - 1) % n } else { (self.at + 1) % n }; self.set = 0; self.follow() }
            (_, Act::Back) => self.open = false,
            (Item::Find, Act::Take) => self.typing = true,
            (Item::Find, _) => self.find.clear(),
            (Item::Only, _) => { self.only = !self.only; self.from = 0 }
            (Item::Load, Act::Take) => { let Some(p) = t.presets.values().nth(self.preset).cloned() else { return false }; self.load(t, p); return true }
            (Item::Load, _) => self.preset = on(self.preset, t.presets.len()),
            (Item::Keep, Act::Take) => {
                if t.moved.is_empty() { return false }
                let name = (1..).map(|i| format!("Preset {i}")).find(|n| !t.presets.contains_key(n)).unwrap();
                t.presets.insert(name.clone(), t.moved.clone());
                self.preset = t.presets.keys().position(|k| *k == name).unwrap_or(0);
                return true
            }
            (Item::Forget, Act::Take) => { let Some(k) = t.presets.keys().nth(self.preset).cloned() else { return false }; t.presets.remove(&k); self.preset = 0; return true }
            (Item::Clear, Act::Take) => { self.load(t, Values::new()); return true }
            (Item::Shelf(i), _) => {
                let id = self.shelves[i].id;
                // (from among what was looked for to all that is there)
                if std::mem::take(&mut self.only) | !std::mem::take(&mut self.find).is_empty() { self.out = None }
                self.out = if a == Act::Left || a == Act::Take && self.out == Some(id) { None } else { Some(id) };
                // (what was folded over this one moved it up)
                self.at = self.items().iter().position(|x| *x == Item::Shelf(i)).unwrap_or(0);
                self.follow()
            }
            (Item::Set(i), Act::Take) => { for (k, v) in self.shelves[i].presets[self.set].1.iter().enumerate() { self.put(t, i, k, *v) } return true }
            (Item::Set(i), _) => self.set = on(self.set, self.shelves[i].presets.len()),
            (Item::Row(i, k), _) => {
                let (r, now, base) = (&self.shelves[i].rows[k], self.shelves[i].now[k], self.shelves[i].base[k]);
                let far = if self.run > RUN { 3.0 } else { 1.0 };
                let to = match a { Act::Take if r.switch() => 1.0 - now, Act::Take => base, _ => now + by as f64 * r.range[2] * far };
                self.put(t, i, k, to);
                return true
            }
            _ => {}
        }
        false
    }
    fn follow(&mut self) { let room = self.room.max(1); self.from = self.from.clamp((self.at + 1).saturating_sub(room), self.at) }
    /// a key as it goes down, and whether that is because it is held: was it the panel's, and is something to be kept
    pub(crate) fn key(&mut self, t: &mut Tuning, code: &str, again: bool) -> (bool, bool) {
        if code == "F6" { if !again { self.show(!self.open) } return (true, false) }
        if !self.open { return (false, false) }
        self.run = if again { self.run + 1 } else { 0 };
        if self.typing { self.typed(code, again); return (true, false) }
        let a = match code {
            "ArrowUp" => Act::Up, "ArrowDown" => Act::Down, "ArrowLeft" => Act::Left, "ArrowRight" => Act::Right, "Enter" | "NumpadEnter" | "Escape" if again => return (true, false), "Enter" | "NumpadEnter" => Act::Take, "Escape" => Act::Back,
            "Slash" => { (self.at, self.typing) = (0, true); self.follow(); return (true, false) }
            "PageUp" => { self.wheel(-1.0); return (true, false) } "PageDown" => { self.wheel(1.0); return (true, false) }
            _ => return (false, false),
        };
        (true, self.act(t, a))
    }
    /// a key while somebody types: they are known by where they are, and a letter is what an American keyboard has there
    fn typed(&mut self, code: &str, again: bool) {
        match code {
            // (done: on the first that was found)
            "Enter" | "NumpadEnter" | "ArrowDown" => {
                self.typing = again && self.typing;
                if !self.typing { self.at = self.items().iter().position(|i| matches!(i, Item::Row(..)) && !self.find.is_empty()).unwrap_or(0); self.follow() }
                return
            }
            "Escape" => { self.find.clear(); self.typing = false }
            "Backspace" => { self.find.pop(); }
            "Space" => if !self.find.is_empty() && !self.find.ends_with(' ') { self.find.push(' ') },
            _ => if let (Some(c), true) = (code.strip_prefix("Key").or(code.strip_prefix("Digit")).filter(|c| c.len() == 1), self.find.len() < 24) { self.find.push_str(&c.to_lowercase()) },
        }
        (self.at, self.from) = (0, 0)
    }
    pub(crate) fn show(&mut self, on: bool) { (self.open, self.bar, self.run, self.typing) = (on, None, 0, false); if on { self.follow() } }
    /// counts how often a pad's button has gone on by itself
    pub(crate) fn again(&mut self, on: bool) { self.run = if on { self.run + 1 } else { 0 } }
    /// What the game is to have of a pad: not the cross, and not the two buttons that choose here.
    pub(crate) fn rest(&mut self, mut p: Pad) -> Pad {
        if !self.open && !self.rests { return p }
        self.rests = self.open || p.connected && [0, 1].iter().any(|i| p.buttons[*i] > 0.5);
        if self.rests { for i in [0, 1, 12, 13, 14, 15] { p.buttons[i] = 0.0 } }
        p
    }
    /// The mouse, 0 to 1 across and down the picture, and whether it was pressed just now: is it over this, and is something to be kept.
    pub(crate) fn point(&mut self, t: &mut Tuning, [x, y]: [f64; 2], size: [u32; 2], pressed: bool) -> (bool, bool) {
        if !self.open { return (false, false) }
        let (b, d) = (self.place(size), dot(size));
        let (x, y) = ((x as f32 * size[0] as f32 - b[0]) / d, (y as f32 * size[1] as f32 - b[1]) / d);
        if let Some((i, k)) = self.bar {
            // (its owner may have gone)
            let Some(r) = self.shelves.get(i).and_then(|s| s.rows.get(k)) else { self.bar = None; return (true, false) };
            let [least, most, _] = r.range;
            self.put(t, i, k, least + (most - least) * f64::from(((x - AT) / LONG).clamp(0.0, 1.0)));
            return (true, false)
        }
        if !(-12.0..=WIDE + 12.0).contains(&x) || !(-10.0..=b[3] / d + 6.0).contains(&y) { return (false, false) }
        let (i, items) = ((y / STEP).floor() - HEAD as f32, self.items());
        if i < 0.0 || i as usize >= self.room || self.from + i as usize >= items.len() { return (true, false) }
        let to = self.from + i as usize;
        if to != self.at { (self.at, self.set) = (to, 0) }
        if !pressed { return (true, false) }
        self.run = 0;
        let arrow = if (AT - 4.0..AT + ARROW).contains(&x) { Some(Act::Left) } else if x > WIDE - 1.5 * ARROW { Some(Act::Right) } else { None };
        (true, match items[to] {
            Item::Row(i, k) if !self.shelves[i].rows[k].switch() => { if (AT - 4.0..=AT + LONG + 4.0).contains(&x) { self.bar = Some((i, k)); return self.point(t, [f64::from(x * d + b[0]) / f64::from(size[0]), 0.0], size, false) } false }
            Item::Load | Item::Set(_) => self.act(t, arrow.unwrap_or(Act::Take)),
            _ => self.act(t, Act::Take),
        })
    }
    /// The mouse's button came up. True: it had a bar, and that is to be kept.
    pub(crate) fn let_go(&mut self) -> bool { self.bar.take().is_some() }
    /// the list, some lines on
    pub(crate) fn wheel(&mut self, by: f64) {
        let (n, room) = (self.items().len(), self.room.max(1));
        self.from = (self.from as f64 + by.signum() * (room / 3).max(1) as f64).clamp(0.0, n.saturating_sub(room) as f64) as usize;
        self.at = self.at.clamp(self.from, (self.from + room - 1).min(n - 1))
    }
    /// its top left corner and its size, in dots of the picture
    pub(crate) fn place(&mut self, size: [u32; 2]) -> [f32; 4] { let (r, room) = self.lay(size); self.room = room; r }
    fn lay(&self, size: [u32; 2]) -> ([f32; 4], usize) {
        let d = dot(size);
        let room = ((size[1] as f32 / (STEP * d)) as usize).saturating_sub(HEAD + FOOT + 3).clamp(3, 40).min(self.items().len());
        ([18.0 * d, 16.0 * d, WIDE * d, (HEAD + room + FOOT) as f32 * STEP * d].map(f32::floor), room)
    }
    /// what it looks like: its place, and its lines
    pub(crate) fn sheet(&self, t: &Tuning, size: [u32; 2]) -> ([f32; 4], Vec<Line>) {
        let (place, room) = self.lay(size);
        let items = self.items();
        let moved = |s: &Shelf| s.rows.iter().filter(|r| t.moved.contains_key(&key(s.id, r))).count();
        let choice = |name: &str, is: String| Line { cells: vec![(0.0, name.into()), (AT, "‹".into()), (AT + ARROW, is), (WIDE - ARROW * 0.6, "›".into())], ..Line::default() };
        let mut v = vec![Line { cells: vec![(0.0, "Tuning".into()), (AT, match t.moved.len() { 0 => "all as it came".into(), n => format!("{n} moved") })], head: true, ..Line::default() }, line("")];
        for (i, item) in items.iter().enumerate().skip(self.from.min(items.len().saturating_sub(room))).take(room) {
            let l = match *item {
                Item::Load => choice("Preset", t.presets.keys().nth(self.preset).cloned().unwrap_or("none yet".into())),
                Item::Find => Line { cells: vec![(0.0, "Look for".into()), (AT, match (self.typing, self.find.is_empty()) { (true, _) => format!("{}|", self.find), (_, true) => "anything".into(), _ => self.find.clone() })], ..Line::default() },
                Item::Only => Line { cells: vec![(0.0, "Show".into()), (AT, if self.only { "what was moved" } else { "all" }.into())], ..Line::default() },
                Item::Keep => line("Keep all that is moved as a preset"), Item::Forget => line("Forget that preset"), Item::Clear => line("All as it came"),
                Item::Shelf(i) => { let s = &self.shelves[i]; Line { cells: vec![(0.0, format!("{} {}", if self.out == Some(s.id) { "–" } else { "+" }, s.title)), (NUMBER, match moved(s) { 0 => String::new(), n => format!("{n} moved") })], ..Line::default() } }
                Item::Set(i) => choice("   Set", self.shelves[i].presets[self.set.min(self.shelves[i].presets.len() - 1)].0.into()),
                Item::Row(i, k) => {
                    let s = &self.shelves[i];
                    let (r, v) = (&s.rows[k], s.now[k]);
                    let [least, most, _] = r.range;
                    Line { cells: vec![(0.0, format!("{} {}", if t.moved.contains_key(&key(s.id, r)) { "•" } else { "  " }, r.name)), (NUMBER, number(r, v))], bar: (!r.switch()).then_some((AT, ((v - least) / (most - least)).clamp(0.0, 1.0) as f32)), ..Line::default() }
                }
                Item::Say(i, k) => line(format!("   {}", self.shelves[i].says[k])),
            };
            v.push(Line { on: i == self.at, ..l })
        }
        let help = match items[self.at.min(items.len() - 1)] {
            Item::Find => [if self.typing { "Type a word of it. Enter: done. Escape: all again." } else { "Enter, or /: type a word. Left: all again." }.to_string(), String::new()], Item::Only => ["All numbers, or those that are not as they came.".into(), String::new()],
            Item::Load => ["Left and right: another. Enter, A: what is moved is what it says.".to_string(), String::new()], Item::Keep => ["It gets a number for a name.".into(), String::new()], Item::Forget => ["What is moved stays as it is.".into(), String::new()], Item::Clear => ["Presets stay.".into(), String::new()],
            Item::Shelf(_) | Item::Say(..) => ["Enter, A: open or shut it".into(), String::new()], Item::Set(_) => ["Enter, A: all of its numbers at once".into(), String::new()],
            Item::Row(i, k) => { let (s, r) = (&self.shelves[i], &self.shelves[i].rows[k]); [r.help.into(), if r.switch() { format!("Comes {}", number(r, s.base[k])) } else { format!("{} to {}, comes with {}. Enter, A: that again", number(r, r.range[0]), number(r, r.range[1]), number(r, s.base[k])) }] }
        };
        // (a long one goes on in the next line)
        let mut lines = vec![line("")];
        let cut = if help[0].chars().count() > 66 { help[0][..help[0].char_indices().nth(66).map_or(0, |c| c.0)].rfind(' ') } else { None };
        match cut { Some(c) => lines.extend([line(&help[0][..c]), line(help[0][c..].trim())]), None => lines.push(line(&help[0][..])) }
        lines.push(line(&help[1][..]));
        lines.truncate(FOOT);
        v.extend(lines);
        (place, v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{light::Sun, menu::{Menu, Settings}};
    use piedmont_engine::World;
    const SIZE: [u32; 2] = [1280, 720];
    /// one picture of a game with a menu
    fn picture(m: &mut Menu, w: &mut World, sun: &mut Sun) { m.turn(&mut |f| { sun.tuned(&w.numbers(), f); w.tuned(f) }); sun.told(w.numbers()) }
    fn at(m: &Menu, name: &str) -> usize { m.tuner.sheet(&m.now.tuning, SIZE).1.iter().position(|l| l.cells[0].1.trim_start_matches(['•', ' ', '+', '–']) == name).unwrap_or_else(|| panic!("no line {name}")) - HEAD + m.tuner.from }
    fn go(m: &mut Menu, w: &mut World, name: &str) { m.tuner.place(SIZE); for _ in 0..200 { let i = m.tuner.at; if m.tuner.sheet(&m.now.tuning, SIZE).1.iter().any(|l| l.on && l.cells[0].1.contains(name)) { return } m.key(w, "ArrowDown", false); assert_ne!(i, m.tuner.at) } panic!("no {name}") }
    #[test]
    fn the_keys_turn_a_number_and_it_is_kept() {
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::default(), true), Sun::default());
        assert!(m.key(&mut w, "F6", false) && m.tuner.open && !w.paused);
        picture(&mut m, &mut w, &mut sun);
        // (who drives goes on driving)
        assert!(!m.key(&mut w, "KeyW", false));
        go(&mut m, &mut w, "Light and picture");
        assert!(m.key(&mut w, "Enter", false));
        go(&mut m, &mut w, "Exposure");
        m.key(&mut w, "ArrowRight", false); m.key(&mut w, "ArrowRight", false);
        assert!(std::mem::take(&mut m.changed));
        picture(&mut m, &mut w, &mut sun);
        assert!((sun.film.exposure - 1.45).abs() < 1e-9);
        // another season has another sun, and it is told again
        sun = Sun::default();
        picture(&mut m, &mut w, &mut sun);
        assert!((sun.film.exposure - 1.45).abs() < 1e-9);
        // and so is another run of the program
        let mut v = Value::Null;
        m.now.write(&mut v);
        let (mut m, mut sun) = (Menu::new(Settings::read(&v), true), Sun::default());
        picture(&mut m, &mut w, &mut sun);
        assert!((sun.film.exposure - 1.45).abs() < 1e-9);
        m.key(&mut w, "F6", false);
        picture(&mut m, &mut w, &mut sun);
        go(&mut m, &mut w, "All as it came");
        m.key(&mut w, "Enter", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film == Default::default() && m.now.tuning.moved.is_empty());
        assert!(m.key(&mut w, "Escape", false) && !m.tuner.open && !m.open);
    }
    #[test]
    fn a_preset_comes_back_and_what_it_has_no_more_is_let_lie() {
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::read(&json!({ "tuning": { "light.exposure": 2.0, "gone.long_ago": 7, "light.contrast": "much" }, "presets": { "Dusk": { "light.saturation": 0.5, "gone.too": 1 } } })), true), Sun::default());
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.exposure == 2.0 && sun.film.contrast == 1.4);
        m.key(&mut w, "F6", false);
        picture(&mut m, &mut w, &mut sun);
        go(&mut m, &mut w, "Keep all");
        m.key(&mut w, "Enter", false);
        assert_eq!(m.now.tuning.presets.keys().collect::<Vec<_>>(), ["Dusk", "Preset 1"]);
        m.key(&mut w, "ArrowUp", false); m.key(&mut w, "ArrowLeft", false); m.key(&mut w, "Enter", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.saturation == 0.5 && sun.film.exposure == 1.35);
        m.key(&mut w, "ArrowRight", false); m.key(&mut w, "Enter", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.saturation == 1.2 && sun.film.exposure == 2.0);
        go(&mut m, &mut w, "Forget");
        m.key(&mut w, "Enter", false);
        assert_eq!(m.now.tuning.presets.keys().collect::<Vec<_>>(), ["Dusk"]);
    }
    /// what a game says goes until somebody turns the same number, and again once they let it be
    #[test]
    fn a_games_look_is_under_the_panel() {
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::default(), true), Sun::default());
        w.look(&json!({ "EXPOSURE": 0.7, "CONTRAST": 1.0 }), 0.0, piedmont_engine::looks::Ease::Linear);
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.exposure == 0.7);
        m.now.tuning.moved.insert("light.exposure".into(), 2.0);
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.exposure == 2.0 && sun.film.contrast == 1.0);
        m.now.tuning.moved.clear();
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.exposure == 0.7);
    }
    #[test]
    fn a_word_finds_rows_and_what_was_moved_can_be_seen_alone() {
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::default(), true), Sun::default());
        let names = |m: &Menu| m.tuner.items().iter().filter_map(|i| if let Item::Row(i, k) = i { Some(m.tuner.shelves[*i].rows[*k].name) } else { None }).collect::<Vec<_>>();
        m.key(&mut w, "F6", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(names(&m).is_empty());
        // while it is typed no letter drives, and what is typed is not kept as moved
        for k in ["Slash", "KeyG", "KeyR", "KeyA", "KeyV"] { assert!(m.key(&mut w, k, false)) }
        picture(&mut m, &mut w, &mut sun);
        assert_eq!(names(&m), ["Gravity"]);
        m.key(&mut w, "Enter", false);
        assert!(!m.key(&mut w, "KeyW", false));
        assert!(m.tuner.sheet(&m.now.tuning, SIZE).1.iter().any(|l| l.on && l.cells[0].1.contains("Gravity")));
        m.key(&mut w, "ArrowRight", false);
        m.key(&mut w, "Slash", false); m.key(&mut w, "Escape", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(names(&m).is_empty() && m.tuner.open);
        m.key(&mut w, "ArrowDown", false); m.key(&mut w, "Enter", false);
        assert_eq!(names(&m), ["Gravity"]);
        // from there to the whole of its shelf
        go(&mut m, &mut w, "Physics");
        m.key(&mut w, "Enter", false);
        assert!(!m.tuner.only && m.tuner.out == Some("physics"));
    }
    #[test]
    fn the_mouse_pulls_a_bar() {
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::default(), true), Sun::default());
        m.key(&mut w, "F6", false);
        picture(&mut m, &mut w, &mut sun);
        let on = |m: &Menu, i: usize, x: f32| { let (b, d) = (m.tuner.lay(SIZE).0, dot(SIZE)); [f64::from((b[0] + x * d) / 1280.0), f64::from((b[1] + ((i - m.tuner.from + HEAD) as f32 + 0.5) * STEP * d) / 720.0)] };
        let i = at(&m, "Light and picture");
        assert!(!m.point(&mut w, [0.9, 0.5], SIZE, true));
        assert!(m.point(&mut w, on(&m, i, 20.0), SIZE, true));
        picture(&mut m, &mut w, &mut sun);
        let i = at(&m, "Colour");
        m.point(&mut w, on(&m, i, AT + LONG / 2.0), SIZE, true);
        picture(&mut m, &mut w, &mut sun);
        assert!((sun.film.saturation - 1.25).abs() < 0.051 && !m.changed, "{}", sun.film.saturation);
        // pulled past its end, and off its line
        m.point(&mut w, [0.9, 0.9], SIZE, false);
        m.let_go();
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.saturation == 2.5 && m.changed);
        m.point(&mut w, on(&m, i, AT), SIZE, false);
        picture(&mut m, &mut w, &mut sun);
        assert_eq!(sun.film.saturation, 2.5);
        m.wheel(1.0);
        assert!(m.tuner.from + m.tuner.room <= m.tuner.items().len());
    }
    #[test]
    fn a_pad_opens_it_from_the_menu_and_goes_on_driving() {
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::default(), true), Sun::default());
        let mut press = |m: &mut Menu, w: &mut World, i: usize| { let mut p = Pad { connected: true, ..Pad::default() }; (p.buttons[i], p.buttons[7], p.axes[0]) = (1.0, 0.8, 0.9); let had = m.pad(w, p, 0.016); p.buttons[i] = 0.0; m.pad(w, p, 0.016); picture(m, w, &mut sun); had };
        press(&mut m, &mut w, 9);
        for _ in 0..30 { if m.lines(&w).iter().any(|l| l.on && l.cells[0].1 == "Tuning") { break } press(&mut m, &mut w, 13); }
        press(&mut m, &mut w, 0);
        assert!(m.tuner.open && !m.open && !w.paused);
        // (the menu keeps a pad to itself until it is let go of)
        m.pad(&mut w, Pad { connected: true, ..Pad::default() }, 0.016);
        let had = press(&mut m, &mut w, 13);
        assert!(had.buttons[13] == 0.0 && had.buttons[7] == 0.8 && had.axes[0] == 0.9 && m.tuner.at == 1);
        assert_eq!(press(&mut m, &mut w, 1).buttons[1], 0.0);
        assert!(!m.tuner.open && press(&mut m, &mut w, 1).buttons[1] == 1.0);
    }
    /// Every number anybody has can be read, written and told from another, in a world with a car in it.
    #[test]
    fn no_row_of_the_world_is_dead() {
        let (mut w, mut bad, mut ids) = (World::default(), vec![], vec![]);
        for car in w.offered() { if w.set_mode(&car, None).is_ok() && w.car.is_some() { w.tuned(&mut |o| if o.id() == "handling" { bad.extend(piedmont_tune::faults(o).into_iter().map(|f| format!("{car}: {f}"))) }) } }
        w.set_mode("drive", None).unwrap();
        w.tuned(&mut |o| { bad.extend(piedmont_tune::faults(o)); ids.push(o.id()) });
        assert_eq!(bad, Vec::<String>::new());
        assert!(ids.contains(&"handling"), "{ids:?}");
        let n = ids.len(); ids.sort_unstable(); ids.dedup();
        assert_eq!(ids.len(), n);
    }
}
