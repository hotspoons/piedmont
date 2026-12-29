//! What the weather IS, before anything draws it: `src/weather` of the web game. Metres, degrees Celsius, hPa, metres
//! a second; x east and z south. Real weather, which asks a service, is not here.
mod look;
pub mod relations;
mod simulated;
pub mod strike;
pub use look::{look, Falling, Falls, Look};
pub use relations::*;
pub use simulated::{Climate, Simulated};

/// one deck of cloud; four of them are always there, so that one hour can turn into the next without a step
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Layer { /** share of the sky it covers, 0 to 1 */ pub cover: f64, /** metres above the ground */ pub base: f64, pub top: f64, /** light lost a metre inside it */ pub extinction: f64, /** 0 an even sheet, 1 separate pieces */ pub broken: f64 }
/// `from`: the compass bearing it blows from
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wind { pub height: f64, pub speed: f64, pub from: f64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind { Rain, Sleet, Snow, Ice }
/// the air over one place at one time
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Air {
    pub temperature: f64, pub dew: f64, pub pressure: f64, /** lowest first */ pub winds: [Wind; 4], /** steady rain, mm an hour; the showers are the cells' */ pub rain: f64, pub kind: Kind, pub visibility: f64, /** energy for storms, J/kg */ pub cape: f64,
    /// cumulus; stratus and what it rains from; altocumulus and altostratus; cirrus
    pub heaps: Layer, pub low: Layer, pub mid: Layer, pub high: Layer,
}
/// one towering cloud: a shower, or a thunderstorm
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cell { pub x: f64, pub z: f64, pub radius: f64, pub base: f64, pub top: f64, /** 0 to 1: how much of the tower stands, and how much anvil has spread */ pub tower: f64, pub anvil: f64, /** at its middle, mm an hour */ pub rain: f64, /** a minute */ pub flashes: f64 }

/// the wind at a height, blended as a vector so that 350 and 10 degrees make north
pub fn wind_at(air: &Air, height: f64) -> [f64; 2] {
    let w = &air.winds;
    let mut i = 0;
    while i < w.len() - 2 && w[i + 1].height < height { i += 1 }
    let (a, b) = (w[i], w[i + 1]);
    let t = if b.height > a.height { ((height - a.height) / (b.height - a.height)).clamp(0.0, 1.0) } else { 0.0 };
    let go = |v: Wind| { let to = (v.from + 180.0).to_radians(); [to.sin() * v.speed, -to.cos() * v.speed] };
    let (p, q) = (go(a), go(b));
    [mix(p[0], q[0], t), mix(p[1], q[1], t)]
}
fn mix_layer(a: &Layer, b: &Layer, t: f64) -> Layer {
    // a deck that is not there has no height: the one that is keeps its own
    let h = if a.cover < 0.01 { 1.0 } else if b.cover < 0.01 { 0.0 } else { t };
    Layer { cover: mix(a.cover, b.cover, t), base: mix(a.base, b.base, h), top: mix(a.top, b.top, h), extinction: mix(a.extinction, b.extinction, h), broken: mix(a.broken, b.broken, h) }
}
pub fn mix_air(a: &Air, b: &Air, t: f64) -> Air {
    if t <= 0.0 { return *a }
    if t >= 1.0 { return *b }
    let m = |f: fn(&Air) -> f64| mix(f(a), f(b), t);
    Air {
        temperature: m(|v| v.temperature), dew: m(|v| v.dew), pressure: m(|v| v.pressure), rain: m(|v| v.rain), cape: m(|v| v.cape), visibility: 1.0 / m(|v| 1.0 / v.visibility),
        winds: b.winds.map(|w| {
            let (p, q) = (wind_at(a, w.height), wind_at(b, w.height));
            let (x, z) = (mix(p[0], q[0], t), mix(p[1], q[1], t));
            Wind { height: w.height, speed: x.hypot(z), from: ((-x).atan2(z).to_degrees() + 360.0) % 360.0 }
        }),
        kind: if b.rain > 0.05 && (t > 0.5 || a.rain <= 0.05) { b.kind } else { a.kind },
        heaps: mix_layer(&a.heaps, &b.heaps, t), low: mix_layer(&a.low, &b.low, t), mid: mix_layer(&a.mid, &b.mid, t), high: mix_layer(&a.high, &b.high, t),
    }
}

/// The weathers with a name, and the one made up from the place's climate. Their order is the WEATHER knob's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice { Clear, Rain, Sleet, Snow, Ice, Cloudy, Overcast, Storm, Simulated }
impl Choice {
    pub const ALL: [(&'static str, Choice); 9] = [("clear", Choice::Clear), ("rain", Choice::Rain), ("sleet", Choice::Sleet), ("snow", Choice::Snow), ("ice", Choice::Ice), ("cloudy", Choice::Cloudy), ("overcast", Choice::Overcast), ("storm", Choice::Storm), ("simulated", Choice::Simulated)];
    pub fn named(name: &str) -> Option<Self> { Self::ALL.iter().find(|c| c.0 == name).map(|c| c.1) }
    pub fn name(self) -> &'static str { Self::ALL.iter().find(|c| c.1 == self).unwrap().0 }
}
/// a weather with a name; the simulated one has none and is the clear one here
pub fn preset(c: Choice) -> Air {
    let layer = |cover, base, top, extinction, broken| Layer { cover, base, top, extinction, broken };
    // no cloud in this deck; its height is where it would be
    let none = |base, top| layer(0.0, base, top, 0.02, 1.0);
    let deck = |base, top| layer(1.0, base, top, 0.03, 0.15);
    let grey = |top| layer(1.0, 3000.0, top, 0.008, 0.0);
    let air = |temperature, dew, wind: f64, from: f64, pressure, visibility| Air {
        temperature, dew, pressure, visibility, rain: 0.0, kind: Kind::Rain, cape: 0.0,
        winds: [Wind { height: 10.0, speed: wind, from }, Wind { height: 1500.0, speed: wind * 1.8, from: from + 15.0 }, Wind { height: 5500.0, speed: wind * 2.6 + 4.0, from: from + 30.0 }, Wind { height: 11000.0, speed: wind * 3.0 + 12.0, from: from + 35.0 }],
        heaps: none(1200.0, 2200.0), low: none(500.0, 900.0), mid: none(3600.0, 4000.0), high: none(8500.0, 9500.0),
    };
    match c {
        // a fine day has some cumulus in it, and a few streaks of ice far up
        Choice::Clear | Choice::Simulated => Air { heaps: layer(0.32, condensation(27.0, 18.0), 2450.0, 0.034, 1.0), high: layer(0.3, 8800.0, 9600.0, 0.0008, 1.0), ..air(27.0, 18.0, 4.0, 255.0, 1019.0, 24_000.0) },
        Choice::Rain => Air { rain: 5.0, low: deck(420.0, 1500.0), mid: grey(4500.0), ..air(14.0, 12.5, 6.0, 120.0, 1003.0, 7500.0) },
        Choice::Sleet => Air { rain: 3.0, kind: Kind::Sleet, low: deck(380.0, 1600.0), mid: grey(4500.0), ..air(1.0, 0.0, 7.0, 50.0, 1004.0, 6300.0) },
        Choice::Snow => Air { rain: 1.5, kind: Kind::Snow, low: deck(350.0, 1700.0), mid: grey(5000.0), ..air(-3.0, -4.0, 4.5, 40.0, 1006.0, 5300.0) },
        Choice::Ice => Air { rain: 1.5, kind: Kind::Ice, low: Layer { extinction: 0.02, ..deck(450.0, 1000.0) }, ..air(-1.0, -2.0, 4.0, 60.0, 1010.0, 10_000.0) },
        Choice::Cloudy => Air { low: layer(0.72, 1150.0, 1650.0, 0.03, 1.0), mid: layer(0.35, 3800.0, 4100.0, 0.008, 1.0), ..air(18.0, 11.5, 5.0, 280.0, 1014.0, 26_000.0) },
        Choice::Overcast => Air { low: layer(1.0, 480.0, 950.0, 0.028, 0.1), ..air(11.0, 9.0, 4.5, 70.0, 1010.0, 14_000.0) },
        Choice::Storm => Air { cape: 2800.0, heaps: layer(0.42, condensation(30.0, 23.0), 2900.0, 0.036, 1.0), mid: layer(0.3, 4200.0, 4500.0, 0.008, 1.0), high: layer(0.35, 10_500.0, 11_800.0, 0.0008, 0.6), ..air(30.0, 23.0, 5.0, 215.0, 1006.0, 15_000.0) },
    }
}
/// the storm's towers: one all but overhead, the rest of the line coming up behind it
fn storm() -> Vec<Cell> {
    [[1500.0, 1000.0, 6200.0, 1.0, 45.0], [-15_000.0, 9000.0, 5200.0, 0.8, 30.0], [-8000.0, -16_000.0, 5600.0, 0.9, 35.0], [-34_000.0, 26_000.0, 6000.0, 1.0, 45.0], [24_000.0, -21_000.0, 4600.0, 0.5, 12.0]]
        .map(|[x, z, radius, anvil, rain]| Cell { x, z, radius, base: condensation(30.0, 23.0), top: 12_600.0, tower: 1.0, anvil, rain, flashes: rain / 8.0 }).to_vec()
}

piedmont_tune::knobs! {
    /// the clouds, against what the weather itself has
    pub struct Cover "clouds", "Clouds" in "clouds" {
        cover: "How much sky they cover", "x", [0.0, 3.0, 0.05], 1.0, "Each layer that is there, more or less of it. The light follows.";
        thick: "How dense they are", "x", [0.1, 5.0, 0.1], 1.0, "Thin ones let the sun through.";
        lift: "Higher or lower", "m", [-300.0, 4000.0, 50.0], 0.0, "Moves all layers up or down.";
        speed: "How fast they go", "x", [0.0, 30.0, 0.5], 1.0, "Against the wind up there. 0 holds them.";
    }
}
impl Cover {
    fn on(&self, air: Air) -> Air {
        let l = |l: Layer| Layer { cover: (l.cover * self.cover).min(1.0), base: (l.base + self.lift).max(60.0), top: (l.top + self.lift).max(110.0), extinction: l.extinction * self.thick, ..l };
        Air { heaps: l(air.heaps), low: l(air.low), mid: l(air.mid), high: l(air.high), ..air }
    }
}
/// seconds one choice takes to turn into the next
const TURN: f64 = 7.0;
/// What the weather is over the eye, and how one turns into another.
pub struct Weather {
    pub choice: Choice, /** with the rain of whatever cell stands there in it */ pub air: Air, pub cells: Vec<Cell>, /** 0 to 1, how grey a day it is here */ pub grey: f64,
    /// how it looks; how wet the ground is, how much water stands on it and how much lies on it, 0 to 1, and the colour of that
    pub look: Look, pub wet: f64, pub pool: f64, pub lain: f64, pub lies: u32, /** when the towers flash, and where */ pub lightning: strike::Lightning,
    /// what somebody has turned
    pub falling: Falling, pub clouds: Cover,
    /// puddles stand all the time, and not only after rain
    pub puddles: bool,
    simulated: Option<Simulated>, place: [f64; 2], before: Option<(Air, Vec<Cell>)>, turned: f64, last: f64, started: bool,
}
impl Weather {
    /// `place`: degrees east and north
    pub fn new(choice: Choice, place: [f64; 2]) -> Self { let air = preset(choice); Weather { puddles: false, falling: Falling::default(), clouds: Cover::default(), choice, air, cells: vec![], grey: 0.0, look: look(&air, 0.0), wet: 0.0, pool: 0.0, lain: 0.0, lies: 0xffffff, lightning: strike::Lightning::default(), simulated: (choice == Choice::Simulated).then(|| Simulated::new(place, None)), place, before: None, turned: 1.0, last: f64::NEG_INFINITY, started: false } }
    pub fn choose(&mut self, choice: Choice) {
        if choice == self.choice { return }
        // from what is up there now, not from what was chosen before: one may change one's mind half way
        self.before = self.started.then(|| (self.air, self.cells.clone()));
        self.turned = if self.before.is_some() { 0.0 } else { 1.0 };
        self.simulated = (choice == Choice::Simulated).then(|| Simulated::new(self.place, None));
        (self.choice, self.last) = (choice, f64::NEG_INFINITY);
    }
    pub fn turning(&self) -> bool { self.turned < 1.0 }
    /// `ms`: the world's clock; `dt`: real seconds; `clock`: a running one, seconds. True when anything moved: twice a second is plenty.
    pub fn tick(&mut self, ms: f64, dt: f64, [x, z]: [f64; 2], clock: f64) -> bool {
        self.turned = (self.turned + dt / TURN).min(1.0);
        self.soak(dt);
        self.lightning.tick(dt, &self.cells, [x, z]);
        if clock - self.last < 0.5 && clock >= self.last { return false }
        self.last = clock;
        let (mut air, mut cells) = match &mut self.simulated { Some(s) => (s.at(x, z, ms), s.cells(x, z, ms)), None => (preset(self.choice), if self.choice == Choice::Storm { storm() } else { vec![] }) };
        air = self.clouds.on(air);
        match &self.before {
            Some((a, c)) if self.turned < 1.0 => {
                let t = smooth(0.0, 1.0, self.turned);
                let fade = |c: &[Cell], k: f64| c.iter().map(|v| Cell { tower: v.tower * k, anvil: v.anvil * k, rain: v.rain * k, flashes: v.flashes * k, ..*v }).collect::<Vec<_>>();
                air = mix_air(a, &air, t);
                let mut both = fade(c, 1.0 - t);
                both.extend(fade(&cells, t));
                both.retain(|c| c.tower + c.anvil > 0.01);
                cells = both;
            }
            _ => self.before = None,
        }
        self.grey = overcast(&air, &cells, x, z, 0.0);
        let shower = rain_under(&cells, x, z);
        if shower > 0.05 {
            let rain = air.rain + shower;
            air = Air { rain, kind: if air.rain > 0.05 { air.kind } else if air.temperature > 1.5 { Kind::Rain } else { Kind::Snow }, visibility: air.visibility.min(mix(air.visibility, sight(0.7, rain, Kind::Rain), shower.min(1.0))), ..air };
        }
        (self.air, self.cells) = (air, cells);
        // (what a game begins with has been going on for a while)
        if !std::mem::replace(&mut self.started, true) { self.soak(1e9) }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// `node tools/weather-fixtures.mjs` writes what the web game's own files answer
    #[test]
    fn the_same_weather_as_the_page() {
        let of = |a: &Air| {
            let mut v = vec![a.temperature, a.dew, a.pressure, a.rain, a.visibility, a.cape, a.kind as i32 as f64];
            for w in &a.winds { v.extend([w.height, w.speed, w.from]) }
            for l in [&a.heaps, &a.low, &a.mid, &a.high] { v.extend([l.cover, l.base, l.top, l.extinction, l.broken]) }
            v
        };
        let mut n = 0;
        for l in include_str!("../../tests/fixtures/weather.txt").lines() {
            let mut f = l.split(' ');
            let (what, f) = (f.next().unwrap(), f.collect::<Vec<_>>());
            let (name, v): (&str, Vec<f64>) = (f[0], f[1..].iter().map(|v| v.parse().unwrap()).collect());
            let (got, want): (Vec<f64>, &[f64]) = match what {
                "preset" => { let a = preset(Choice::named(name).unwrap()); let mut g = of(&a); g.push(overcast(&a, &[], 0.0, 0.0, 0.0)); g.extend(wind_at(&a, 1200.0)); (g, &v) }
                "mix" => (of(&mix_air(&preset(Choice::Clear), &preset(Choice::Snow), v[0])), &v[1..]),
                _ => {
                    // place, x, z, ms, then the air and the cells
                    let mut s = Simulated::new([v[0], v[1]], None);
                    let c = s.cells(v[2], v[3], v[4]);
                    let mut g = of(&s.at(v[2], v[3], v[4]));
                    g.push(c.len() as f64);
                    g.extend([|c: &Cell| c.x, |c: &Cell| c.z, |c: &Cell| c.radius, |c: &Cell| c.base, |c: &Cell| c.top, |c: &Cell| c.tower, |c: &Cell| c.anvil, |c: &Cell| c.rain, |c: &Cell| c.flashes].map(|f| c.iter().map(f).sum::<f64>()));
                    (g, &v[5..])
                }
            };
            assert_eq!(got.len(), want.len(), "{l}");
            for (i, (a, b)) in got.iter().zip(want).enumerate() { assert!((a - b).abs() <= 1e-6 * b.abs().max(1.0), "{what} {name}, number {i}: {a} and not {b}") }
            n += 1;
        }
        assert!(n > 20, "{n}");
    }
    #[test]
    fn every_knob_changes_the_weather() {
        assert_eq!([piedmont_tune::faults(&mut Falling::default()), piedmont_tune::faults(&mut Cover::default())], [vec![], Vec::<String>::new()]);
        let play = |falling: Falling, clouds: Cover| {
            let mut w = Weather { falling, clouds, ..Weather::new(Choice::Clear, [-76.7, 39.0]) };
            let mut s = String::new();
            for (i, c) in [Choice::Clear, Choice::Snow, Choice::Clear].into_iter().enumerate() {
                w.choose(c);
                for k in 0..40 { w.tick(0.0, 0.4, [0.0; 2], (i * 40 + k) as f64 * 0.4); s += &format!("{:?} {:?} {} {} {}", w.air, w.look, w.wet, w.pool, w.lain) }
            }
            s
        };
        assert_eq!(piedmont_tune::idle(&Falling::default(), |f| play(*f, Cover::default())), Vec::<&str>::new());
        // (how fast they go is the picture's: view/clouds.rs)
        assert_eq!(piedmont_tune::idle(&Cover::default(), |c| play(Falling::default(), *c)), ["speed"]);
    }
    #[test]
    fn one_turns_into_the_next() {
        let mut w = Weather::new(Choice::Clear, [-76.7, 39.0]);
        assert!(w.tick(0.0, 0.0, [0.0; 2], 0.0) && !w.tick(0.0, 0.1, [0.0; 2], 0.1) && w.grey < 0.1 && w.wet == 0.0);
        w.choose(Choice::Rain);
        w.tick(0.0, 3.5, [0.0; 2], 1.0);
        assert!(w.turning() && w.air.rain > 1.0 && w.air.rain < 4.0, "{:?}", w.air);
        w.tick(0.0, 3.6, [0.0; 2], 2.0);
        assert!(!w.turning() && w.air == preset(Choice::Rain) && w.grey > 0.8, "{}", w.grey);
        w.tick(0.0, 2.0, [0.0; 2], 2.1);
        assert!(w.wet == 1.0 && w.pool == 1.0 && w.look.falls.density > 0.1 && w.look.grip < 0.9);
        // the street is dry again long before its pools are gone
        w.choose(Choice::Clear);
        w.tick(0.0, 9.0, [0.0; 2], 2.7);
        w.tick(0.0, 200.0, [0.0; 2], 2.8);
        assert!(w.wet < 0.1 && w.pool > 0.6, "{} {}", w.wet, w.pool);
        assert!(Weather::new(Choice::Snow, [0.0, 45.0]).tick(0.0, 0.0, [0.0; 2], 0.0));
        w.choose(Choice::Storm);
        w.tick(0.0, 9.0, [1500.0, 1000.0], 3.0);
        assert!(w.cells.len() == 5 && w.air.rain > 40.0);
    }
}
