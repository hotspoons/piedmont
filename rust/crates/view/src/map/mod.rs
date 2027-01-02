//! The map: a small tilted picture of the streets ahead in the corner, and the whole of it when asked
//! (`game/map/gamemap.ts`). Both are the same drawing under the same camera. In the corner the camera follows the
//! player: the way they face is up, they are low in the picture so that most of it is what is ahead, and it is further
//! out the faster they go. Opened, it has the screen, the game stands still and the camera is the player's own: drag,
//! wheel, sticks or keys. Nothing keeps it inside of the map.
mod card;
mod cells;
mod credits;
mod find;
mod flight;
mod hop;
mod index;
mod ink;
mod lens;
mod sea;
mod shapes;
mod squares;
pub(crate) use card::far_text;
pub use credits::Credit;
pub use cells::short;
pub use squares::Made;
use card::{Act, Button};
use find::{Finder, Named};
use ink::{Kind, Mark, Me, Pen};
use lens::{follow, turn, Lens, FAR};
use piedmont_engine::{files::Files, input::{Input, Pad, Rests}, modes::row::Motion, race::Phase, route::{Ahead, Guide}, World};
use piedmont_render::{Gpu, Look, Mesh, Scene};
use squares::Squares;
use std::{collections::HashSet, f64::consts::FRAC_PI_2};

/// the small map, points of the interface: its size, and how far it is from the corner of the screen
const SMALL: [f64; 4] = [292.0, 180.0, 20.0, 26.0];
/// how the small map leans back, and how the whole one does at first and at most
const LEAN: f64 = 54.0 / 180.0 * std::f64::consts::PI;
const OPEN_LEAN: f64 = 0.62;
const MOST_LEAN: f64 = 1.08;
/// close enough to read, and wide enough to plan; and the closest and the furthest there is, points to a metre
const OPEN_SCALE: f64 = 0.28;
const CLOSEST: f64 = 6.0;
const FURTHEST: f64 = 0.0008;
const STEP: f64 = 1.4;
/// s: a press that is longer is another thing; m: who is that near to their own mark is there
const LONG: f64 = 0.5;
const THERE: f64 = 28.0;

/// what a mouse does, its button by the browser's number: 0 left, 1 middle, 2 right
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mouse { Move, Down(u8, /** with shift */ bool), Up(u8), /** as a page has it: more than nothing is towards you */ Wheel(f64) }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Hands { Mouse, Keys, Pad }
#[derive(Clone, PartialEq, Debug)]
enum By { Mouse, Key(String), Pad(usize) }
/// a place that is pressed on: short is one thing and long another
struct Press { by: By, at: [f64; 2], t: f64, spent: bool }
struct Drag { at: [f64; 2], gone: f64, turns: bool }
#[derive(Clone, Copy)]
struct Want { x: f64, y: f64, yaw: f64, pitch: f64, scale: f64 }

pub struct Atlas {
    /// it has the screen
    pub open: bool,
    /// where the player wants to go: metres east and north
    pub goal: Option<[f64; 2]>,
    /// a long press takes the player there; a game may say no
    pub teleport: bool,
    /// is the small one there
    pub shown: bool,
    /// The whole of it on paper and without its panels, as the menu has it under itself (`Menu::under`): where on the picture the player is, in parts of it, and points to a metre. The hands have nothing of it.
    pub paper: Option<[f64; 3]>,
    /// and in which colours
    pub(crate) print: crate::style::dress::Print,
    squares: Squares, view: Lens, /** of the screen it was last drawn on */ size: [u32; 2], want: Want, zoom: f64, pace: f64, started: bool,
    press: Option<Press>, drag: Option<Drag>, mouse: [f64; 2], hands: Hands, down: HashSet<String>, raw: Pad, /** what closed it and is still down */ rests: Rests, /** the triggers have been let go since it was opened */ eased: bool,
    buttons: Vec<Button>, news: Option<(String, f64)>, going: Option<hop::Going>, /** 0 folded, 1 those that ask to be named, 2 all */ credits: u8, fold: f64, ink: Vec<piedmont_render::Ink>, find: Finder, /** what was found where the player's mark is */ found: Option<([f64; 2], String)>,
    /// the way there: its points are east, north, and metres along it
    guide: Guide, way: Vec<cells::P>, drawn: (u32, f64), from: [f64; 2],
}
/// how many dots one point of the interface has: by the screen's height, and a narrow one by its width
pub fn unit(size: [u32; 2]) -> f64 { let [w, h] = size.map(f64::from); (h / 1080.0).max(0.75).min((w / 1100.0).max(0.45)) }
/// left, top, width and height of the small map, dots
pub(crate) fn corner(size: [u32; 2]) -> [f64; 4] { let u = unit(size); let [w, h, x, y] = SMALL.map(|v| (v * u).round()); [x, f64::from(size[1]) - y - h, w, h] }
/// how much of the screen's width the small map takes from what is written at its bottom left, dots
pub fn aside(size: [u32; 2]) -> f32 { let [x, _, w, _] = corner(size); (x + w) as f32 }
fn rgb(c: u32) -> [f32; 3] { [c >> 16, c >> 8 & 255, c & 255].map(|v| v as f32 / 255.0) }
/// how much of a thing is there at a scale: from `from` on, and at twice that all of it
fn seen(scale: f64, from: f64) -> f32 { if from <= 0.0 { 1.0 } else { (scale / from - 1.0).clamp(0.0, 1.0) as f32 } }
fn axis(p: &Pad, i: usize) -> f64 { if p.connected { piedmont_engine::input::shape(p.axes[i]) } else { 0.0 } }
fn pressed(p: &Pad, i: usize) -> bool { p.connected && p.buttons[i] > 0.5 }

impl Atlas {
    /// `files`: of the map the world is on
    pub fn new(files: Box<dyn Files<Made>>) -> Atlas {
        let view = Lens { x: 0.0, y: 0.0, yaw: FRAC_PI_2, pitch: LEAN, scale: 1.0, ax: 0.5, ay: 0.8, w: 1.0, h: 1.0 };
        Atlas {
            open: false, goal: None, teleport: true, shown: true, paper: None, print: crate::style::dress::PRINT, squares: Squares::new(files), view, size: [1; 2], want: Want { x: 0.0, y: 0.0, yaw: FRAC_PI_2, pitch: OPEN_LEAN, scale: OPEN_SCALE }, zoom: 1.0, pace: 0.0, started: false,
            press: None, drag: None, mouse: [0.0; 2], hands: Hands::Mouse, down: HashSet::new(), raw: Pad::default(), rests: Default::default(), eased: false, buttons: vec![], news: None, going: None, credits: 1, fold: 14.0, ink: vec![], find: Finder::default(), found: None, guide: Guide::default(), way: vec![], drawn: (0, 0.0), from: [0.0; 2],
        }
    }
    /// metres by road to where the player wants to go, and across country from where the roads end
    pub fn left(&self) -> Option<f64> { self.guide.follow.as_ref().map(|f| f.left()) }
    /// every name on the squares that are drawn; what is found for what is typed; and whether more names are still to come
    pub fn labels(&self) -> Vec<std::sync::Arc<str>> { self.squares.labels() }
    pub fn hits(&self) -> impl Iterator<Item = (&str, [f64; 2])> { self.find.hits.iter().map(|h| (h.name.as_str(), h.at)) }
    pub fn reads(&self) -> bool { self.squares.index.is_none() || self.squares.reads() }
    /// who made the map's data; empty until that is known
    pub fn credits(&self) -> &[Credit] { self.squares.index.as_ref().map_or(&[], |i| &i.credits) }

    // ---- what the hands do -------------------------------------------------------------------------

    pub fn show(&mut self, w: &mut World, on: bool) {
        if on == self.open || (on && w.site.is_none()) { return }
        (self.open, w.paused, self.press, self.drag, self.started, self.eased) = (on, on, None, None, false, false);
        self.down.clear();
        self.find.open = false;
        w.input.let_go();
        if !on { return }
        // from where the small one looks, and over it from straight behind to north
        let at = place(w);
        (self.view.x, self.view.y) = (at.0.at[0], at.0.at[1]);
        let u = self.view.w / SMALL[0];
        self.want = Want { x: at.0.at[0], y: at.0.at[1], yaw: self.view.yaw + turn(self.view.yaw, FRAC_PI_2), pitch: OPEN_LEAN, scale: (self.view.scale / u.max(0.1) * 0.6).max(OPEN_SCALE) };
    }
    /// the whole of it, and looking at a place: metres east and north, and points to a metre
    pub fn see(&mut self, w: &mut World, [x, y, scale]: [f64; 3]) { self.show(w, true); (self.want.x, self.want.y, self.want.scale) = (x, y, scale.clamp(FURTHEST, CLOSEST)) }
    /// A key by the browser's name, as it goes down, or down again by being held. True: it was the map's. Asked before the menu.
    pub fn key(&mut self, w: &mut World, code: &str, again: bool) -> bool {
        if self.flying() {
            if !again { match code { "Space" | "Enter" | "NumpadEnter" => self.sooner(), "Escape" => self.stay(w), _ => {} } }
            return true
        }
        let is = |a: &str| w.input.keys.get(a).is_some_and(|k| k.iter().any(|k| k == code));
        let (maps, nearer, further, usual) = (is("map"), is("mapIn"), is("mapOut"), is("mapReset"));
        if !self.open {
            if w.paused || w.site.is_none() { return false }
            match code {
                _ if maps => if !again { self.hands = Hands::Keys; self.show(w, true) },
                _ if nearer => self.closer(STEP),
                _ if further => self.closer(1.0 / STEP),
                _ if usual => self.zoom = 1.0,
                _ => return false,
            }
            return true
        }
        if self.find.open { self.hands = Hands::Keys; if let Some(h) = self.find.key(code, again, place(w).0.at) { self.choose(h) } return true }
        if again { return true }
        self.hands = Hands::Keys;
        if code == "Slash" { self.finding(); return true }
        if maps || code == "Escape" { self.leave(w); return true }
        match code {
            "KeyX" | "Enter" | "NumpadEnter" | "Space" => self.pressing(By::Key(code.into()), self.middle()),
            "Digit0" | "Numpad0" | "Home" => self.back(w),
            "KeyC" => self.unfold(),
            _ => {}
        }
        self.down.insert(code.into());
        true
    }
    /// somebody wants to find something: until they have it the keys are for writing
    fn finding(&mut self) { self.find.open = true; self.press = None; self.down.clear() }
    /// the player's mark goes there, and the map looks at it
    fn choose(&mut self, h: Named) {
        self.find.open = false;
        let at = h.at.map(f64::round);
        (self.goal, self.found) = (Some(at), Some((at, h.name)));
        (self.want.x, self.want.y, self.want.scale) = (at[0], at[1], self.want.scale.max(0.5))
    }
    pub fn key_up(&mut self, code: &str) { self.down.remove(code); self.let_up(&By::Key(code.into())) }
    /// Once a picture and before the menu, with the pad as it is: what is left of it for the menu and the game.
    pub fn pad(&mut self, w: &mut World, p: Pad) -> Pad {
        let was = std::mem::replace(&mut self.raw, p);
        let edge = |i: usize| pressed(&p, i) && !pressed(&was, i);
        if self.flying() {
            if edge(0) { self.sooner() } else if edge(1) { self.stay(w) }
            self.rests.hold(&p);
            return Pad { connected: p.connected, ..Pad::default() }
        }
        // the D-pad's down opens it, unless a game or the player has that for something else; never a trigger
        let free = w.board.menu.is_none() && !w.input.taken("b13");
        let own = |a: &str| w.input.of(a, true).iter().any(|c| Input::far(&p, c) > 0.5 && Input::far(&was, c) <= 0.5);
        let (maps, nearer, further, usual) = (own("map"), own("mapIn"), own("mapOut"), own("mapReset"));
        if !self.open {
            let here = !w.paused && w.site.is_some();
            if here && nearer { self.closer(STEP) }
            if here && further { self.closer(1.0 / STEP) }
            if here && usual { self.zoom = 1.0 }
            if (edge(13) && free || maps) && here { self.hands = Hands::Pad; self.show(w, true); self.rests.hold(&p) }
            // (the button that closed it is not also a jump)
            else { return self.rests.over(p) }
        } else {
            self.rests.hold(&p);
            if (0..17).any(edge) || p.axes.iter().any(|a| p.connected && a.abs() > 0.3) { self.hands = Hands::Pad }
            if edge(1) || edge(9) || edge(13) || maps { self.leave(w) }
            else {
                for i in [0, 2] { if edge(i) { self.pressing(By::Pad(i), self.middle()) } else if !pressed(&p, i) { self.let_up(&By::Pad(i)) } }
                if edge(3) || edge(11) { self.back(w) }
                if edge(8) { self.unfold() }
            }
        }
        Pad { connected: p.connected, ..Pad::default() }
    }
    /// The mouse, 0 to 1 across and down the picture. True: it was the map's.
    pub fn pointer(&mut self, w: &mut World, at: [f64; 2], size: [u32; 2], m: Mouse) -> bool {
        if self.flying() { return true }
        let at = [at[0] * f64::from(size[0]), at[1] * f64::from(size[1])];
        let u = unit(size);
        if !self.open {
            let [x, y, w_, h] = corner(size);
            let over = self.shown && !w.paused && w.site.is_some() && at[0] >= x && at[1] >= y && at[0] < x + w_ && at[1] < y + h;
            match m {
                Mouse::Down(0, _) if over => self.press = Some(Press { by: By::Mouse, at, t: 0.0, spent: true }),
                Mouse::Up(0) if self.press.take().is_some() => if over { self.hands = Hands::Mouse; self.show(w, true) },
                Mouse::Wheel(d) if over => self.closer(wheel(d)),
                _ => return false,
            }
            return true
        }
        let was = std::mem::replace(&mut self.mouse, at);
        if m != Mouse::Move || was != at { self.hands = Hands::Mouse }
        match m {
            Mouse::Down(b, shift) => {
                if b == 0 { if let Some(a) = self.buttons.iter().rev().find(|b| b.has(at)).map(|b| b.act) { self.act(w, a); return true } }
                self.find.open = false;
                let shift = shift || self.down.contains("ShiftLeft") || self.down.contains("ShiftRight");
                self.drag = Some(Drag { at, gone: 0.0, turns: b != 0 || shift });
                if b == 0 && !shift { self.pressing(By::Mouse, at) }
            }
            Mouse::Move => {
                let Some(d) = &mut self.drag else { return true };
                let by = [at[0] - d.at[0], at[1] - d.at[1]];
                d.gone += by[0].abs() + by[1].abs();
                // (a hand that clicks shakes)
                if d.gone < 5.0 * u { return true }
                d.at = at;
                let turns = d.turns;
                if self.press.as_ref().is_some_and(|p| p.by == By::Mouse && !p.spent) { self.press = None }
                let mut v = self.wanted();
                if turns { v.yaw += by[0] / u * 0.006; v.pitch = (v.pitch - by[1] / u * 0.005).clamp(0.0, MOST_LEAN) }
                else { let g = v.ground(at[0] - by[0], at[1] - by[1]); v.hold(g, at[0], at[1]) }
                // under the hand it does not lag behind
                self.view = v;
                self.wants(&v, u);
            }
            Mouse::Up(b) => { self.drag = None; if b == 0 { self.let_up(&By::Mouse) } }
            Mouse::Wheel(d) => {
                // about the pointer: the ground under it stays under it
                let mut v = self.wanted();
                let g = v.ground(at[0], at[1]);
                v.scale = (v.scale * wheel(d)).clamp(FURTHEST * u, CLOSEST * u);
                v.hold(g, at[0], at[1]);
                self.wants(&v, u);
            }
        }
        true
    }
    /// the camera as it will be once it has come to rest
    fn wanted(&self) -> Lens { let w = self.want; Lens { x: w.x, y: w.y, yaw: w.yaw, pitch: w.pitch, scale: w.scale * self.unit(), ax: 0.5, ay: 0.5, ..self.view } }
    fn wants(&mut self, v: &Lens, u: f64) { self.want = Want { x: v.x, y: v.y, yaw: v.yaw, pitch: v.pitch, scale: v.scale / u } }
    fn unit(&self) -> f64 { unit([self.view.w as u32, self.view.h as u32]) }
    fn middle(&self) -> [f64; 2] { [self.view.w / 2.0, self.view.h / 2.0] }
    fn closer(&mut self, by: f64) { if self.open { self.want.scale = (self.want.scale * by).clamp(FURTHEST, CLOSEST) } else { self.zoom = (self.zoom * by).clamp(0.12, 4.0) } }
    fn back(&mut self, w: &World) { let at = place(w).0.at; self.want = Want { x: at[0], y: at[1], yaw: self.want.yaw + turn(self.want.yaw, FRAC_PI_2), pitch: OPEN_LEAN, scale: OPEN_SCALE } }
    fn unfold(&mut self) { (self.credits, self.fold) = ((self.credits + 1) % 3, f64::INFINITY) }
    fn leave(&mut self, w: &mut World) { if self.going.is_some() { self.stay(w) } self.show(w, false) }
    fn pressing(&mut self, by: By, at: [f64; 2]) { if self.press.is_none() && self.going.is_none() { self.press = Some(Press { by, at, t: 0.0, spent: false }) } }
    fn let_up(&mut self, by: &By) { if self.press.as_ref().is_some_and(|p| p.by == *by) { let p = self.press.take().unwrap(); if !p.spent { self.mark(p.at) } } }
    /// the mark of where to go, where it is pointed at; on the mark itself, it goes
    fn mark(&mut self, at: [f64; 2]) {
        let g = self.view.ground(at[0], at[1]);
        let on = self.goal.is_some_and(|m| (g[0] - m[0]).hypot(g[1] - m[1]) * self.view.scale < 18.0 * self.unit());
        self.goal = (!on).then(|| g.map(f64::round));
    }
    fn act(&mut self, w: &mut World, a: Act) {
        match a {
            Act::Close => self.leave(w),
            Act::North => self.want.yaw += turn(self.want.yaw, FRAC_PI_2),
            Act::Closer => self.closer(STEP),
            Act::Further => self.closer(1.0 / STEP),
            Act::Back => self.back(w),
            Act::See(at) => { (self.want.x, self.want.y, self.want.scale) = (at[0], at[1], self.want.scale.max(0.5)) }
            Act::Go => if let Some(at) = self.goal { self.hop(w, at) },
            Act::Remove => self.goal = None,
            Act::Credits => self.unfold(),
            Act::Find => self.finding(),
            Act::Found(i) => if let Some(h) = self.find.hits.get(i).cloned() { self.choose(h) },
        }
    }
    /// something to be read for a while: on the map, or by whoever reads what the world says
    fn say(&mut self, w: &mut World, s: &str) { if self.open { self.news = Some((s.into(), 5.0)) } else { w.said.push(s.into()) } }

    // ---- every picture -----------------------------------------------------------------------------

    fn step(&mut self, w: &mut World, size: [u32; 2], dt: f64) {
        self.travel(w, dt);
        let (me, speed, up) = place(w);
        if !self.open && up < 40.0 && self.goal.is_some_and(|g| (g[0] - me.at[0]).hypot(g[1] - me.at[1]) < THERE) { self.goal = None }
        self.guide(w, me, dt);
        if self.find.open { self.squares.name(me.at) }
        // (not more in one picture than nobody notices)
        let mut n = 0;
        while n < LEARN && !self.squares.names.is_empty() { let v = self.squares.names.remove(0); n += v.len(); self.find.learn(v, me.at) }
        let u = unit(size);
        let [_, _, sw, sh] = corner(size);
        (self.view.w, self.view.h) = if self.whole() { (f64::from(size[0]), f64::from(size[1])) } else { (sw, sh) };
        if let Some([x, y, scale]) = self.paper.filter(|_| !self.open) {
            let v = &mut self.view;
            (v.yaw, v.pitch, v.scale, v.ax, v.ay) = (FRAC_PI_2, OPEN_LEAN, scale * u, 0.5, 0.5);
            v.hold(me.at, x * v.w, y * v.h);
            self.started = false;
            return
        }
        if !self.open {
            let k = |rate: f64| if self.started { 1.0 - (-rate * dt).exp() } else { 1.0 };
            // speed is taken in slowly: a map that breathes with the pedal cannot be read
            self.pace += (speed - self.pace) * k(1.1);
            let v = &mut self.view;
            (v.x, v.y, v.ax, v.ay) = (me.at[0], me.at[1], 0.5, 0.8);
            v.yaw += turn(v.yaw, me.yaw) * k(12.0);
            v.pitch += (LEAN - v.pitch) * k(8.0);
            v.scale *= (follow(self.pace, up, self.zoom) * u / v.scale).powf(k(6.0));
            self.started = true;
            return
        }
        if let Some((_, t)) = &mut self.news { *t -= dt; if *t <= 0.0 { self.news = None } }
        if self.credits == 1 { self.fold -= dt; if self.fold <= 0.0 { self.credits = 0 } }
        self.hold(size, dt);
        if let Some(p) = &mut self.press {
            p.t += dt;
            if p.t >= LONG && !p.spent && self.teleport { p.spent = true; let at = self.view.ground(p.at[0], p.at[1]); self.hop(w, at) }
        }
        let (v, a, k) = (&mut self.view, self.want, 1.0 - (-13.0 * dt).exp());
        for (v, to) in [(&mut v.x, a.x), (&mut v.y, a.y), (&mut v.yaw, a.yaw), (&mut v.pitch, a.pitch), (&mut v.ax, 0.5), (&mut v.ay, 0.5)] { *v += (to - *v) * k }
        v.scale *= (a.scale * u / v.scale).powf(k);
    }
    /// where the player wants to go, or else where the game wants them
    fn aim(&self, w: &World) -> Option<[f64; 2]> { self.goal.or(w.goal().map(|(at, _)| [at[0], -at[1]])) }
    /// keeps the way there; it is for whoever goes by road, and for whoever looks at the whole map to plan
    fn guide(&mut self, w: &mut World, me: Me, dt: f64) {
        let road = w.rider.as_ref().map_or(w.car.is_some(), |r| r.row.on_foot() || matches!(r.row.motion, Motion::Wheels(_)));
        let to = self.aim(w).filter(|_| self.going.is_none() && (road || self.open && self.goal.is_some()));
        if let Some((a, r)) = self.squares.way.take() { if self.guide.found(&a, r) { self.say(w, "No road goes there from here") } }
        if let Some(a) = self.guide.step(to, [me.at[0], me.at[1], w.here()[1]], me.yaw, dt) { self.squares.seek(a) }
        // (whoever draws the road ahead reads it from the world)
        let (stamp, aim) = (self.guide.stamp, self.aim(w));
        if w.get::<Ahead>().is_none_or(|a| a.stamp != stamp || a.to != aim) { w.put(Ahead::of(&self.guide, aim)) }
        else if let (Some(a), Some(f)) = (w.get_mut::<Ahead>(), &self.guide.follow) { a.along = f.along }
    }
    /// what is left of the way, on the card whenever it is another or some of it is behind the player
    fn lay(&mut self, g: &Gpu, s: &mut Scene, me: Me) {
        let along = self.guide.follow.as_ref().map_or(0.0, |f| f.along);
        if self.drawn.0 == self.guide.stamp && (along - self.drawn.1).abs() < 2.0 { return }
        if self.drawn.0 != self.guide.stamp { self.way = self.guide.follow.as_ref().map_or(vec![], |f| thin(&f.route)) }
        self.drawn = (self.guide.stamp, along);
        let mut m = Mesh::default();
        if let Some(f) = &self.guide.follow {
            let r = f.rest()[0];
            let mut line = vec![[r[0], r[1], 0.0]];
            line.extend(self.way[self.way.partition_point(|p| p[2] <= along + 0.5)..].iter().map(|p| [p[0], p[1], 0.0]));
            self.from = [r[0], r[1]];
            cells::ribbon(&mut m, &line, 2.6, cells::WAY, self.from, None, false, true, false);
        } else { self.from = me.at }
        s.chart.way(g, &m)
    }
    /// the keys and the sticks that are held
    fn hold(&mut self, size: [u32; 2], dt: f64) {
        let dt = dt.min(0.1);
        let key = |c: &[&str]| if c.iter().any(|c| self.down.contains(*c)) { 1.0 } else { 0.0 };
        let p = &self.raw;
        let (l, r) = if p.connected { (p.buttons[6], p.buttons[7]) } else { (0.0, 0.0) };
        // a trigger that is down as it opens does nothing until it has been let go
        self.eased |= l < 0.1 && r < 0.1;
        let pull = if self.eased { r - l } else { 0.0 };
        let (mut x, mut y) = (key(&["KeyD", "ArrowRight"]) - key(&["KeyA", "ArrowLeft"]) + axis(p, 0), key(&["KeyW", "ArrowUp"]) - key(&["KeyS", "ArrowDown"]) - axis(p, 1));
        let (spin, lean) = (key(&["KeyE"]) - key(&["KeyQ"]) + axis(p, 2), key(&["KeyF"]) - key(&["KeyR"]) + axis(p, 3));
        let zoom = key(&["Equal", "NumpadAdd", "PageUp"]) - key(&["Minus", "NumpadSubtract", "PageDown"]) + pull;
        let l = x.hypot(y);
        if l > 1.0 { x /= l; y /= l }
        let w = &mut self.want;
        let far = f64::from(size[0].min(size[1])) * 0.95 * dt / self.view.scale;
        let (s, c) = w.yaw.sin_cos();
        w.x += (c * y + s * x) * far;
        w.y += (s * y - c * x) * far;
        w.yaw -= spin * 1.7 * dt;
        w.pitch = (w.pitch - lean * 1.1 * dt).clamp(0.0, MOST_LEAN);
        w.scale = (w.scale * (zoom * 1.9 * dt).exp()).clamp(FURTHEST, CLOSEST);
    }
    /// Everything that is on the map: where the game wants the player, what they left standing, what lies about.
    fn marks(&self, w: &World) -> Vec<Mark> {
        let mut v: Vec<Mark> = w.board.marks.iter().map(|m| Mark { at: [m.at[0], -m.at[2]], kind: Kind::Thing, icon: "", label: String::new(), held: false }).collect();
        // (what the player got off before what the game has put there)
        for kept in [false, true] { v.extend(w.left.iter().filter(|l| l.kept == kept).map(|l| Mark { at: [l.stood.at[0], -l.stood.at[2]], kind: Kind::Yours, icon: crate::ways::left(l), label: l.name().into(), held: false })) }
        if let Some(s) = w.races().filter(|s| s.phase == Phase::Idle && !w.race_rests()) { v.extend(s.courses.iter().filter_map(|c| Some(Mark { at: c.entry?.at, kind: Kind::Thing, icon: "", label: c.name.clone(), held: false }))) }
        v.extend(w.goal().iter().map(|(at, what)| Mark { at: [at[0], -at[1]], kind: Kind::Goal, icon: "", label: what.clone(), held: true }));
        v.extend(self.goal.map(|at| {
            let found = self.found.as_ref().filter(|f| f.0 == at).map(|f| f.1.as_str());
            let city = self.squares.town(at);
            let label = match (found, city.as_deref()) { (Some(n), Some(c)) if n != c => format!("{n} · {c}"), (Some(n), _) => n.into(), (None, Some(c)) => c.into(), _ => String::new() };
            Mark { at, kind: Kind::Own, icon: "", label, held: true }
        }));
        v.extend(crate::aircraft::marks(w).into_iter().map(|(icon, label, at)| Mark { at, kind: Kind::Air, icon, label: label.into(), held: false }));
        // (those the picture may reach: a large map has very many)
        let l = &self.view;
        let far = (l.w + l.h) * 3.0 / l.scale;
        v.extend(w.stunts().into_iter().flat_map(|s| &s.list).filter(|f| (f.at[0] - l.x).hypot(f.at[1] - l.y) < far).filter_map(|f| Some(Mark { at: f.at, kind: Kind::Stunt, icon: ink::stunt(&f.piece)?.0, label: f.name.clone(), held: false })));
        v
    }
    /// it has all of the picture
    fn whole(&self) -> bool { self.open || self.paper.is_some() }
    /// is there any of it to be drawn
    pub fn there(&self) -> bool { self.squares.index.is_some() }
    /// can any of it be drawn, or will it never be?
    pub fn begun(&self) -> bool { self.squares.index.is_some() || self.squares.why.is_some() }
    /// is there nothing yet of the place it looks at, as after a leap?
    pub fn bare(&self) -> bool { self.squares.bare() }
    /// is anything of it still being made
    pub fn busy(&self) -> bool { self.squares.busy() }
    /// the size of the squares in the last picture (0: the finest), how many of them the map has there, how many are not here, and how many of those are bare
    pub fn lacks(&self) -> [usize; 4] { self.squares.lacks() }
    /// for whoever asks how things stand: the races there are and where each begins, metres east and north, or how far the making of them is
    pub fn races(&self, w: &World) -> serde_json::Value {
        let (map, asked) = self.squares.stands();
        let starts: Vec<_> = w.races().into_iter().flat_map(|s| &s.courses).map(|c| serde_json::json!([c.name, c.entry.map(|e| e.at)])).collect();
        serde_json::json!({ "there": starts.len(), "starts": starts, "rests": w.race_rests(), "wanted": w.wants_races(), "map": map, "asked": asked })
    }
    /// the same of the stunts there are: what each is called, its piece, where it is, metres east and north, whether it stands there yet, and where that is on the screen, dots, by the map as it is now
    pub fn stunts(&self, w: &World) -> serde_json::Value {
        let [x, y, ..] = if self.open { [0.0; 4] } else { corner([self.size[0], self.size[1]]) };
        w.stunts().map_or(serde_json::json!([]), |s| s.list.iter().map(|f| { let q = self.view.project(f.at[0], f.at[1]); serde_json::json!({ "name": f.name, "piece": f.piece, "at": f.at, "stands": s.stands(&f.id), "dot": (q.deep > 0.0).then_some([q.x + x, q.y + y]) }) }).collect())
    }
    /// Once a picture, after the world has moved and before it is drawn. `hidden`: something else is in front of the small one.
    pub fn draw(&mut self, g: &Gpu, s: &mut Scene, w: &mut World, size: [u32; 2], dt: f64, hidden: bool) { self.picture(g, s, w, size, dt, hidden, false) }
    /// the same with all that belongs to it: for a picture that nobody waits for
    pub fn settle(&mut self, g: &Gpu, s: &mut Scene, w: &mut World, size: [u32; 2]) { for _ in 0..4000 { self.picture(g, s, w, size, 1.0, false, true); if !self.squares.waiting() { break } } self.picture(g, s, w, size, 0.0, false, true) }
    #[allow(clippy::too_many_arguments)]
    fn picture(&mut self, g: &Gpu, s: &mut Scene, w: &mut World, size: [u32; 2], dt: f64, hidden: bool, wait: bool) {
        if w.site.is_none() { if s.chart.ready() { s.chart.hide() } return }
        self.size = size;
        self.step(w, size, dt);
        // (when all else that a map begins with has been asked for)
        if w.time > 6.0 && w.wants_races() { let at = w.here(); self.squares.race([at[0], -at[2]]) }
        if let Some(doc) = self.squares.races.take().filter(|_| w.wants_races()) { let bad = w.set_rule_races(&doc); w.said.extend(bad) }
        let l = self.view;
        let u = unit(size);
        let scale = l.scale / u;
        let mut sheets = self.squares.sync(g, s, &l, l.scale, wait);
        if !s.chart.ready() { return }
        if !self.whole() && (hidden || w.aloft.on || w.board.hidden || w.hides("minimap") || !self.shown || self.squares.index.is_none()) { s.chart.hide(); return }
        if self.squares.index.is_none() { sheets.clear() }
        let mut p = Pen { out: std::mem::take(&mut self.ink), u, paper: self.paper.map(|_| self.print) };
        p.out.clear();
        let (marks, me) = (self.marks(w), place(w).0);
        self.lay(g, s, me);
        // straight on from where the road ends, or all of it where there is no road
        let line = self.aim(w).and_then(|to| match &self.guide.follow { Some(f) => f.route.line.last().filter(|_| f.route.short > 40.0).map(|e| [[e[0], e[1]], to]), None => (self.goal.is_some() || self.guide.none).then_some([me.at, to]) });
        ink::write(&mut p, &l, Some(me), &marks, &self.squares.written(&sheets), line, self.whole());
        if self.paper.is_some() { self.buttons.clear() } else if self.open { self.buttons = card::panels(&mut p, self, w, &marks) } else { card::small(&mut p, &l, self.guide.follow.as_ref().and_then(|f| f.next()).map(|(t, far)| (t.left, far)), w.wishes.metric) }
        let far = l.away();
        let haze = if l.pitch > 0.3 { [far * (1.0 + (FAR - 1.0) * 0.35), far * FAR * 0.86] } else { [far * 40.0, far * 50.0] };
        let whole = self.whole();
        let at = if whole { [0, 0, size[0], size[1]] } else { corner(size).map(|v| v as u32) };
        let with = |c: u32, a: f32| { let [r, g, b] = rgb(c); [r, g, b, a] };
        let (lines, fills, roof, casing, ground) = if self.paper.is_some() { let p = self.print; (p.lines, p.fills, p.roof, p.casing, p.ground) } else { (cells::LINES.map(|l| l.0), cells::FILLS, 0x343a40, 0x14171a, 0x1b1f22) };
        s.chart.look(g, &Look {
            clip: l.clip(), at, round: if whole { 0.0 } else { (7.0 * u) as f32 }, dot: u as f32, focal: l.focal() as f32, haze: [haze[0], haze[1], haze[1], haze[1] * 1.6].map(|v| v as f32),
            lines: std::array::from_fn(|i| with(lines[i], seen(scale, cells::LINES[i].2))), least: cells::LINES.map(|l| l.1), fills: fills.map(|c| with(c, 1.0)), roof: with(roof, seen(scale, 0.16)), casing: rgb(casing), ground: rgb(ground),
            sheets: &sheets, runs: cells::ORDER.map(|k| k.iter().any(|k| seen(scale, cells::LINES[*k as usize].2) > 0.0)), shadow: scale > 0.08, way: self.guide.follow.is_some().then(|| [(self.from[0] - l.x) as f32, (self.from[1] - l.y) as f32]), ink: &p.out, whole, veil: !whole,
        }, size);
        self.ink = p.out;
    }
}
/// names that are learnt between two pictures
const LEARN: usize = 1000;
/// a way with fewer points where it is straight, each with how far along it is
fn thin(r: &piedmont_engine::route::Route) -> Vec<cells::P> {
    let mut v: Vec<cells::P> = r.line.iter().zip(&r.s).map(|(p, s)| [p[0], p[1], *s]).collect();
    if v.len() > 2 { v = cells::simplify(&v, 0.5) }
    v
}
/// how much closer one turn of a wheel goes
fn wheel(d: f64) -> f64 { (-d.signum() * (d.abs() * 0.0022).min(0.35)).exp() }
/// where the player is and which way they go, on the map; how fast; and how high over the ground
fn place(w: &World) -> (Me, f64, f64) {
    let (at, (f, speed)) = (w.here(), w.heading());
    let up = w.rider.as_ref().filter(|r| !r.state.grounded).and_then(|_| Some(at[1] - w.ground(at[0], at[2])?)).unwrap_or(0.0).max(0.0);
    (Me { at: [at[0], -at[2]], yaw: (-f[1]).atan2(f[0]) }, speed, up)
}

#[cfg(test)]
mod tests {
    use super::*;
    use piedmont_engine::files::Nobody;
    const SIZE: [u32; 2] = [1920, 1080];
    fn world() -> World { let mut w = World::default(); w.site = Some(site()); w }
    fn site() -> piedmont_engine::site::Site {
        use piedmont_engine::site::{Beside, Site};
        Site::read(r#"{"slug": "x", "bbox": [-1000, -1000, 1000, 1000], "frame": {"anchor": {"lon": -76.7, "lat": 39, "h": 0}}, "layers": {"pyramid": {"dir": "pyr", "zmax": 14, "zmin": 14, "list": [{"z": 14, "x": 4701, "y": 6284, "dem": {"zmin": 0, "zscale": 1}}]}}}"#.into(), Beside { bridges: None, outer: None }, Box::new(Nobody)).unwrap()
    }
    fn whole() -> (Atlas, World) { let (mut a, mut w) = (Atlas::new(Box::new(Nobody)), world()); a.step(&mut w, SIZE, 0.0); a.show(&mut w, true); for _ in 0..200 { a.step(&mut w, SIZE, 0.05) } (a, w) }
    #[test]
    fn keys_a_pad_and_a_click_open_it_and_the_left_trigger_does_not() {
        let (mut a, mut w) = (Atlas::new(Box::new(Nobody)), world());
        a.step(&mut w, SIZE, 0.0);
        assert!(!a.key(&mut w, "KeyW", false) && a.key(&mut w, "KeyN", false) && a.open && w.paused);
        assert!(a.key(&mut w, "KeyW", false) && a.key(&mut w, "Escape", false) && !a.open && !w.paused);
        let pad = |b: &[usize]| { let mut p = Pad { connected: true, ..Pad::default() }; for i in b { p.buttons[*i] = 1.0 } p };
        assert_eq!(a.pad(&mut w, pad(&[6])).buttons[6], 1.0);
        assert!(!a.open);
        assert_eq!(a.pad(&mut w, pad(&[13])), pad(&[]));
        assert!(a.open);
        a.pad(&mut w, pad(&[]));
        // B closes it, and is no jump or horn after that until it has been let go
        assert_eq!((a.pad(&mut w, pad(&[1])), a.open, w.paused), (pad(&[]), false, false));
        assert_eq!(a.pad(&mut w, pad(&[1])), pad(&[]));
        a.pad(&mut w, pad(&[]));
        assert_eq!(a.pad(&mut w, pad(&[1])), pad(&[1]));
        let at = [100.0 / 1920.0, 950.0 / 1080.0];
        assert!(!a.pointer(&mut w, [0.5, 0.5], SIZE, Mouse::Down(0, false)) && a.pointer(&mut w, at, SIZE, Mouse::Down(0, false)) && a.pointer(&mut w, at, SIZE, Mouse::Up(0)) && a.open);
    }
    #[test]
    fn nothing_holds_it_inside_of_the_map() {
        let (mut a, mut w) = whole();
        a.key(&mut w, "KeyD", false);
        for _ in 0..200 { a.step(&mut w, SIZE, 0.05) }
        a.key_up("KeyD");
        assert!(a.view.x > 10_000.0, "{}", a.view.x);
        a.key(&mut w, "Equal", false);
        for _ in 0..200 { a.step(&mut w, SIZE, 0.05) }
        assert!((a.view.scale - CLOSEST).abs() < 1e-6 && a.view.x > 10_000.0);
        a.key(&mut w, "Home", false);
        a.key_up("Equal");
        for _ in 0..200 { a.step(&mut w, SIZE, 0.05) }
        assert!(a.view.x.abs() < 0.1 && a.view.y.abs() < 0.1);
    }
    #[test]
    fn a_name_that_is_typed_is_found_and_marked() {
        let (mut a, mut w) = whole();
        a.squares.names.push(vec![Named { what: find::What::Road, name: "Nettle Lane".into(), about: "residential".into(), at: [420.4, -310.2] }]);
        a.key(&mut w, "Slash", false);
        // (N is the map's own key and W moves it: not while somebody writes)
        for k in ["KeyN", "KeyE", "KeyT"] { assert!(a.key(&mut w, k, false)) }
        a.step(&mut w, SIZE, 0.05);
        assert!(a.open && a.find.text == "net" && a.find.hits.len() == 1);
        a.key(&mut w, "Enter", false);
        assert_eq!((a.goal, a.find.open), (Some([420.0, -310.0]), false));
        for _ in 0..200 { a.step(&mut w, SIZE, 0.05) }
        assert!((a.view.x - 420.0).abs() < 0.1 && a.marks(&w).iter().any(|m| m.kind == Kind::Own && m.label == "Nettle Lane"));
        // Escape shuts the field, and only then the map
        a.key(&mut w, "Slash", false);
        a.key(&mut w, "Escape", false);
        assert!(a.open && !a.find.open);
        a.key(&mut w, "Escape", false);
        assert!(!a.open);
    }
    #[test]
    fn stunts_are_on_the_small_map_and_the_whole_one() {
        let (mut a, mut w) = (Atlas::new(Box::new(Nobody)), world());
        a.step(&mut w, SIZE, 0.0);
        let f = |id: &str, piece: &str, x: f64| serde_json::json!({ "id": id, "name": id, "piece": piece, "at": [x, 40], "yaw_deg": 0 });
        assert!(w.set_stunts(&serde_json::json!({ "fixtures": [f("a", "loop", 10.0), f("b", "straight", 90.0), f("c", "jump", 200.0)] })).is_empty());
        let of = |a: &Atlas, w: &World| a.marks(w).into_iter().filter(|m| m.kind == Kind::Stunt).map(|m| (m.at, m.icon)).collect::<Vec<_>>();
        assert_eq!(of(&a, &w), [([10.0, 40.0], "loop"), ([200.0, 40.0], "jump")]);
        a.show(&mut w, true);
        assert_eq!(of(&a, &w).len(), 2);
    }
    #[test]
    fn a_short_press_marks_and_the_same_again_takes_it_away() {
        let (mut a, mut w) = whole();
        let click = |a: &mut Atlas, w: &mut World, x: f64, y: f64| { a.pointer(w, [x, y], SIZE, Mouse::Down(0, false)); a.step(w, SIZE, 0.05); a.pointer(w, [x, y], SIZE, Mouse::Up(0)); };
        click(&mut a, &mut w, 0.4, 0.4);
        let (m, g) = (a.goal.unwrap(), a.view.ground(0.4 * 1920.0, 0.4 * 1080.0));
        assert!((m[0] - g[0]).hypot(m[1] - g[1]) < 1.0);
        click(&mut a, &mut w, 0.402, 0.4);
        assert_eq!(a.goal, None);
        // X marks what is in the middle, and a drag marks nothing
        a.key(&mut w, "KeyX", false);
        a.key_up("KeyX");
        assert!(a.goal.is_some_and(|g| g[0].hypot(g[1]) < 1.0));
        a.pointer(&mut w, [0.2, 0.5], SIZE, Mouse::Down(0, false));
        a.pointer(&mut w, [0.3, 0.5], SIZE, Mouse::Move);
        a.pointer(&mut w, [0.3, 0.5], SIZE, Mouse::Up(0));
        assert!(a.goal.is_some() && a.view.x < -100.0);
    }
}
