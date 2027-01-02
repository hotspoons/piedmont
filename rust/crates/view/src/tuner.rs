//! The tuning panel: every number somebody owns (`piedmont_tune::Tuned`), turned while the game goes on beside it. F6 or
//! the menu opens it; the arrows, a pad's cross or the mouse work it, and everything else still drives. It knows none of
//! the numbers: the host hands it the owners for every picture (`turn`), and whoever is not there has no rows. Only what
//! was moved is kept, by name; a name that nobody has any more is let lie.
use crate::{menu::Act, style::{self, thin, unit, Kind, Sheet, BESIDE, BROW, LEG, THIN}};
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
struct Shelf { id: &'static str, title: &'static str, rows: &'static [Row], span: Vec<[f64; 3]>, now: Vec<f64>, base: Vec<f64>, presets: &'static [(&'static str, &'static [f64])], says: Vec<String> }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Item { Find, Only, Load, Keep, Forget, Clear, Shelf(usize), Set(usize), Row(usize, usize), Say(usize, usize) }
/// in points: how wide it is where there is room, and how wide the arrows of a choice are
const WIDE: f32 = 440.0;
const ARROW: f32 = 30.0;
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
    /// the game's units: metres and km/h, or feet and mph
    pub metric: bool,
}
fn key(id: &str, r: &Row) -> String { format!("{id}.{}", r.key) }
fn same(a: f64, b: f64) -> bool { (a - b).abs() <= 1e-6 * a.abs().max(b.abs()).max(1e-3) }
const FT: f64 = 3.280_84;
const MPH: f64 = 2.236_936;
const MI: f64 = 1.609_344;
/// a length, a speed, or a rate of them, in the units the game is showing
fn shown(r: &Row, span: [f64; 3], v: f64, metric: bool) -> (f64, &'static str, f64) {
    if metric { return (v, r.unit, span[2]) }
    let far = span[0].abs().max(span[1].abs());
    match r.unit {
        "m" if far < 2.0 => (v / 0.0254, "in", span[2] / 0.0254),
        "m" => (v * FT, "ft", span[2] * FT),
        "cm" => (v / 2.54, "in", span[2] / 2.54),
        "m/s" => (v * MPH, "mph", span[2] * MPH),
        "m/s²" => (v * FT, "ft/s²", span[2] * FT),
        "/km" => (v * MI, "/mi", span[2] * MI),
        "per km²" => (v * MI * MI, "per mi²", span[2] * MI * MI),
        "/m" => (v / FT, "/ft", span[2] / FT),
        "px/m" => (v / FT, "px/ft", span[2] / FT),
        _ => (v, r.unit, span[2]),
    }
}
/// help written in metres, feet and the rest when the game is not metric
fn help_in(help: &str, metric: bool) -> String {
    if metric { return help.into() }
    let mut out = String::new();
    let mut rest = help;
    while !rest.is_empty() {
        let used = number_len(rest);
        if used > 0 {
            let n: f64 = rest[..used].parse().unwrap_or(0.0);
            let after = rest[used..].trim_start();
            if let Some((scale, unit, skip)) = unit_after(after) {
                let shown = (n * scale * 10.0).round() / 10.0;
                out.push_str(format!("{shown:.1}").trim_end_matches('0').trim_end_matches('.'));
                out.push(' ');
                out.push_str(unit);
                rest = &after[skip..];
                continue;
            }
        }
        let ch = rest.chars().next().unwrap();
        out.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    out.replace("Metres", "Feet").replace("metres", "feet").replace("Meters", "Feet").replace("meters", "feet")
        .replace("kilometer", "mile").replace("kilometre", "mile").replace("Kilometer", "Mile").replace("Kilometre", "Mile")
        .replace("centimeter", "inch").replace("centimetre", "inch")
}
fn number_len(s: &str) -> usize {
    let b = s.as_bytes();
    let mut i = usize::from(b.first() == Some(&b'-'));
    let start = i;
    while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') { i += 1 }
    if i > start && s[..i].parse::<f64>().is_ok() { i } else { 0 }
}
fn unit_after(s: &str) -> Option<(f64, &'static str, usize)> {
    for (word, scale, unit) in [("km/h", 1.0 / MI, "mph"), ("m/s²", FT, "ft/s²"), ("m/s", MPH, "mph"), ("km²", MI * MI, "mi²"), ("km", MI, "mi"), ("cm", 1.0 / 2.54, "in"), ("mm", 1.0 / 25.4, "in"), ("kg", 2.204_62, "lb"), ("m", FT, "ft")] {
        if let Some(rest) = s.strip_prefix(word) {
            if rest.chars().next().is_none_or(|c| !c.is_ascii_alphabetic()) { return Some((scale, unit, word.len())) }
        }
    }
    None
}
/// as many figures as a step has
fn number(r: &Row, span: [f64; 3], v: f64, metric: bool) -> String {
    if r.switch() { return if v > 0.5 { "on" } else { "off" }.into() }
    let (v, unit, step) = shown(r, span, v, metric);
    let n = if !metric && unit != r.unit { if step >= 1.0 { 0 } else if step >= 0.1 { 1 } else { 2 } } else { (0..5).find(|n| { let s = step * 10f64.powi(*n); (s - s.round()).abs() < 1e-6 }).unwrap_or(5) as usize };
    format!("{v:.n$} {unit}").trim_end().into()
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
                let to = match t.moved.get(&k).or(under.get(&k)) { Some(v) => r.fit_in(o.span(r), *v), None if undone.contains(&k) => Some(o.base(r)), None => None };
                if let (Some(to), Some(is)) = (to, o.get(r.key)) { if !same(to, is) { o.set(r.key, to) } }
            }
            if open { shelves.push(Shelf { id, title: o.title(), rows: o.rows(), span: o.rows().iter().map(|r| o.span(r)).collect(), now: o.rows().iter().map(|r| o.get(r.key).unwrap_or(f64::NAN)).collect(), base: o.rows().iter().map(|r| under.get(&key(id, r)).copied().unwrap_or_else(|| o.base(r))).collect(), presets: o.presets(), says: o.says() }) }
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
    /// the first shelf of this title: shelves that share a title are one section
    fn head(&self, title: &str) -> usize { self.shelves.iter().position(|s| s.title == title).unwrap_or(0) }
    fn opened(&self, title: &str) -> bool { self.out.is_some_and(|id| self.shelves.iter().any(|s| s.id == id && s.title == title)) }
    fn items(&self) -> Vec<Item> {
        let mut v = vec![Item::Find, Item::Only, Item::Load, Item::Keep, Item::Forget, Item::Clear];
        for (i, s) in self.shelves.iter().enumerate() {
            if self.head(s.title) != i { continue }
            let kin: Vec<usize> = self.shelves.iter().enumerate().filter(|(_, o)| o.title == s.title).map(|(j, _)| j).collect();
            if self.narrow() {
                let rows: Vec<Item> = kin.iter().flat_map(|&j| (0..self.shelves[j].rows.len()).filter(move |&k| self.wanted(&self.shelves[j], k)).map(move |k| Item::Row(j, k))).collect();
                if !rows.is_empty() { v.push(Item::Shelf(i)); v.extend(rows) }
                continue
            }
            v.push(Item::Shelf(i));
            if !self.opened(s.title) { continue }
            for j in kin {
                let o = &self.shelves[j];
                if !o.presets.is_empty() { v.push(Item::Set(j)) }
                v.extend((0..o.rows.len()).map(|k| Item::Row(j, k)));
                v.extend((0..o.says.len()).map(|k| Item::Say(j, k)));
            }
        }
        v
    }
    /// puts a number where it is wanted; what is as it came is not kept
    fn put(&mut self, t: &mut Tuning, i: usize, k: usize, v: f64) {
        let s = &mut self.shelves[i];
        let (r, Some(v)) = (&s.rows[k], s.rows[k].fit_in(s.span[k], v)) else { return };
        let name = key(s.id, r);
        // (a car's own number may be between two steps: then the nearest is its own)
        if r.fit_in(s.span[k], s.base[k]).is_some_and(|b| same(b, v)) { s.now[k] = s.base[k]; if t.moved.remove(&name).is_some() { self.undone.push(name) } } else { s.now[k] = v; t.moved.insert(name, v); }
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
                let (r, now, base, span) = (&self.shelves[i].rows[k], self.shelves[i].now[k], self.shelves[i].base[k], self.shelves[i].span[k]);
                let far = if self.run > RUN { 3.0 } else { 1.0 };
                let to = match a { Act::Take if r.switch() => 1.0 - now, Act::Take => base, _ => now + by as f64 * span[2] * far };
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
        let (b, d, to) = (self.place(size), unit(size), [x, y]);
        let (x, y) = (x as f32 * size[0] as f32 / d - b[0], y as f32 * size[1] as f32 / d - b[1]);
        let (from, long) = thin(b[2]);
        if let Some((i, k)) = self.bar {
            // (its owner may have gone)
            let Some(_) = self.shelves.get(i).and_then(|s| s.rows.get(k)) else { self.bar = None; return (true, false) };
            let [least, most, _] = self.shelves[i].span[k];
            self.put(t, i, k, least + (most - least) * f64::from(((x - from) / long).clamp(0.0, 1.0)));
            return (true, false)
        }
        if !(0.0..=b[2]).contains(&x) || !(0.0..=b[3]).contains(&y) { return (false, false) }
        let (i, items) = (((y - BROW) / THIN).floor(), self.items());
        if i < 0.0 || i as usize >= self.room || self.from + i as usize >= items.len() { return (true, false) }
        let row = self.from + i as usize;
        if row != self.at { (self.at, self.set) = (row, 0) }
        if !pressed { return (true, false) }
        self.run = 0;
        let arrow = if (from..from + ARROW).contains(&x) { Some(Act::Left) } else if x > b[2] - BESIDE - ARROW { Some(Act::Right) } else { None };
        (true, match items[row] {
            Item::Row(i, k) if !self.shelves[i].rows[k].switch() => { if (from - 6.0..=from + long + 6.0).contains(&x) { self.bar = Some((i, k)); return self.point(t, to, size, false) } false }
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
    /// its top left corner and its size, in points
    pub(crate) fn place(&mut self, size: [u32; 2]) -> [f32; 4] { let (r, room) = self.lay(size); self.room = room; r }
    fn lay(&self, size: [u32; 2]) -> ([f32; 4], usize) {
        let [w, h] = size.map(|v| v as f32 / unit(size));
        let wide = WIDE.min(w - 16.0);
        // (what one drives and how fast stands under it, where there is the height)
        let room = (((h - if h < 600.0 { 24.0 } else { 122.0 } - BROW - LEG) / THIN).max(3.0) as usize).min(40).min(self.items().len());
        ([20.0f32.min((w - wide) / 2.0), 12.0, wide, BROW + room as f32 * THIN + LEG], room)
    }
    /// what it looks like: its place, and what is on it
    pub(crate) fn sheet(&self, t: &Tuning, size: [u32; 2]) -> ([f32; 4], Sheet) {
        let (place, room) = self.lay(size);
        let items = self.items();
        let over = self.from.min(items.len().saturating_sub(room));
        let moved = |s: &Shelf| s.rows.iter().filter(|r| t.moved.contains_key(&key(s.id, r))).count();
        let row = |name: &str, kind: Kind| style::Item { name: name.into(), kind, ..Default::default() };
        let many = |n: usize| if n == 0 { String::new() } else { format!("{n} changed") };
        let rows = items.iter().skip(over).take(room).map(|item| match *item {
            Item::Load => row("Preset", Kind::Step(t.presets.keys().nth(self.preset).cloned().unwrap_or("None saved".into()))),
            Item::Find => row("Search", Kind::Field { says: self.find.clone(), typing: self.typing }),
            Item::Only => row("Show", Kind::Choice { of: vec!["All".into(), "Changed".into()], at: usize::from(self.only) }),
            Item::Keep => row("Save changes as a preset", Kind::Act), Item::Forget => row("Delete this preset", Kind::Act), Item::Clear => row("Reset all to defaults", Kind::Act),
            Item::Shelf(i) => { let s = &self.shelves[i]; let n: usize = self.shelves.iter().filter(|o| o.title == s.title).map(&moved).sum(); style::Item { value: many(n), ..row(s.title, Kind::Fold(self.narrow() || self.opened(s.title))) } }
            Item::Set(i) => row("Built-in preset", Kind::Step(self.shelves[i].presets[self.set.min(self.shelves[i].presets.len() - 1)].0.into())),
            Item::Row(i, k) => {
                let s = &self.shelves[i];
                let (r, v, span) = (&s.rows[k], s.now[k], s.span[k]);
                let [least, most, _] = span;
                style::Item { moved: t.moved.contains_key(&key(s.id, r)), ..row(r.name, if r.switch() { Kind::Switch(v > 0.5) } else { Kind::Slide { part: ((v - least) / (most - least)) as f32, says: number(r, span, v, self.metric) } }) }
            }
            Item::Say(i, k) => row(&help_in(&self.shelves[i].says[k], self.metric), Kind::Info(String::new())),
        }).collect();
        let help = match items[self.at.min(items.len() - 1)] {
            Item::Find => [if self.typing { "Type part of a name. Enter: done. Escape: clear." } else { "Enter or /: type to search. Left: clear." }.to_string(), String::new()], Item::Only => ["All settings, or only those you changed.".into(), String::new()],
            Item::Load => ["Left and right: pick one. Enter or A: load it.".to_string(), String::new()], Item::Keep => ["Saves it under the next free number.".into(), String::new()], Item::Forget => ["Your current changes stay.".into(), String::new()], Item::Clear => ["Saved presets are kept.".into(), String::new()],
            Item::Shelf(_) | Item::Say(..) => ["Enter or A: open or close".into(), String::new()], Item::Set(_) => ["Left and right: pick one. Enter or A: apply it to this group.".into(), String::new()],
            Item::Row(i, k) => { let (s, r) = (&self.shelves[i], &self.shelves[i].rows[k]); let span = s.span[k]; [help_in(r.help, self.metric), if r.switch() { format!("Default: {}", number(r, span, s.base[k], self.metric)) } else { format!("{} to {}, default {}. Enter or A: reset", number(r, span, span[0], self.metric), number(r, span, span[1], self.metric), number(r, span, s.base[k], self.metric)) }] }
        };
        (place, Sheet { title: "Tuning panel".into(), value: if t.moved.is_empty() { "Defaults".into() } else { many(t.moved.len()) }, rows, on: self.at.checked_sub(over).filter(|i| *i < room), over, all: items.len(), help })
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
    fn at(m: &Menu, name: &str) -> usize { m.tuner.sheet(&m.now.tuning, SIZE).1.rows.iter().position(|l| l.name == name).unwrap_or_else(|| panic!("no line {name}")) + m.tuner.from }
    fn hand(m: &Menu) -> String { let s = m.tuner.sheet(&m.now.tuning, SIZE).1; s.on.map_or(String::new(), |i| s.rows[i].name.clone()) }
    fn go(m: &mut Menu, w: &mut World, name: &str) { m.tuner.place(SIZE); for _ in 0..200 { let i = m.tuner.at; if hand(m).contains(name) { return } m.key(w, "ArrowDown", false); assert_ne!(i, m.tuner.at) } panic!("no {name}") }
    #[test]
    fn the_keys_turn_a_number_and_it_is_kept() {
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::default(), true), Sun::default());
        assert!(m.key(&mut w, "F6", false) && m.tuner.open && !w.paused);
        picture(&mut m, &mut w, &mut sun);
        // (who drives goes on driving)
        assert!(!m.key(&mut w, "KeyW", false));
        go(&mut m, &mut w, "Lighting and color");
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
        go(&mut m, &mut w, "Reset all");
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
        go(&mut m, &mut w, "Save changes");
        m.key(&mut w, "Enter", false);
        assert_eq!(m.now.tuning.presets.keys().collect::<Vec<_>>(), ["Dusk", "Preset 1"]);
        m.key(&mut w, "ArrowUp", false); m.key(&mut w, "ArrowLeft", false); m.key(&mut w, "Enter", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.saturation == 0.5 && sun.film.exposure == 1.35);
        m.key(&mut w, "ArrowRight", false); m.key(&mut w, "Enter", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.saturation == 1.2 && sun.film.exposure == 2.0);
        go(&mut m, &mut w, "Delete");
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
        assert_eq!(hand(&m), "Gravity");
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
        let on = |m: &Menu, i: usize, x: f32| { let b = m.tuner.lay(SIZE).0; [f64::from((b[0] + x) / 1280.0), f64::from((b[1] + BROW + ((i - m.tuner.from) as f32 + 0.5) * THIN) / 720.0)] };
        let i = at(&m, "Lighting and color");
        assert!(!m.point(&mut w, [0.9, 0.5], SIZE, true));
        assert!(m.point(&mut w, on(&m, i, 20.0), SIZE, true));
        picture(&mut m, &mut w, &mut sun);
        let i = at(&m, "Saturation");
        m.point(&mut w, on(&m, i, thin(WIDE).0 + thin(WIDE).1 / 2.0), SIZE, true);
        picture(&mut m, &mut w, &mut sun);
        assert!((sun.film.saturation - 1.25).abs() < 0.051 && !m.changed, "{}", sun.film.saturation);
        // pulled past its end, and off its line
        m.point(&mut w, [0.9, 0.9], SIZE, false);
        m.let_go();
        picture(&mut m, &mut w, &mut sun);
        assert!(sun.film.saturation == 2.5 && m.changed);
        m.point(&mut w, on(&m, i, thin(WIDE).0), SIZE, false);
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
        for _ in 0..30 { { let f = m.face(&w); if f.nav[f.at].name == "Tuning panel" { break } } press(&mut m, &mut w, 13); }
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
    #[test]
    fn the_panel_shows_the_game_units() {
        let look = Row { key: "ahead", name: "Look ahead", unit: "m", range: [0.0, 25.0, 0.5], base: 6.0, help: "How far in front of the car the camera aims.", scene: "drive" };
        let short = Row { key: "suspensionRest", name: "Suspension length", unit: "m", range: [0.05, 1.2, 0.01], base: 0.3, help: "Length with no weight on it.", scene: "drive" };
        let speed = Row { key: "topSpeed", name: "Rev limit speed", unit: "m/s", range: [5.0, 200.0, 1.0], base: 40.0, help: "", scene: "drive" };
        assert_eq!(number(&look, look.range, 6.0, false), "20 ft");
        assert_eq!(number(&look, look.range, 6.0, true), "6.0 m");
        assert_eq!(number(&short, short.range, 0.3, false), "11.8 in");
        assert_eq!(number(&speed, speed.range, 40.0, false), "89 mph");
        assert_eq!(help_in("Metres above sea level. Never more than 35 cm. A car of 1500 kg.", false), "Feet above sea level. Never more than 13.8 in. A car of 3306.9 lb.");
        assert_eq!(help_in("Metres above sea level.", true), "Metres above sea level.");
        let (mut w, mut m, mut sun) = (World::default(), Menu::new(Settings::default(), true), Sun::default());
        m.key(&mut w, "F6", false);
        picture(&mut m, &mut w, &mut sun);
        assert!(!m.tuner.metric);
        m.now.metric = true;
        picture(&mut m, &mut w, &mut sun);
        assert!(m.tuner.metric);
    }
}
