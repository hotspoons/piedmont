//! What a weather looks like and does to the ground: `lookOf` and `Precipitation.tick` of `visuals/weather.ts`.
use super::{preset, relations::*, wind_at, Air, Choice, Kind, Weather};

/// `density`: particles a cubic metre of a box `side` wide that goes with the eye; `fall` and `drift`: metres a second; `long` and `wide`: of one, m; `flutter`: how much it wanders as it falls
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Falls { pub density: f64, pub side: f64, pub fall: f64, pub drift: f64, pub long: f64, pub wide: f64, pub tint: u32, pub opacity: f64, pub flutter: f64 }
/// `fog`: how many times thicker the haze is than the season's; `tint`: the colour of what shuts the sky; `wet`, `settles`: how much of either it comes to, 0 to 1; `lies`: the colour of what lies;
/// `grip`: what a tyre keeps; `thaw` and `dry`: how fast that goes, against the plain rates
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look { pub falls: Falls, pub fog: f64, pub tint: u32, pub wet: f64, pub settles: f64, pub lies: u32, pub grip: f64, pub thaw: f64, pub dry: f64 }

piedmont_tune::knobs! {
    /// what falls and what it leaves, against what the weather itself says
    pub struct Falling "rain", "Rain and snow" in "weather" {
        much: "Rain and snow amount", "x", [0.0, 4.0, 0.05], 1.0, "Drops or flakes in the air, relative to the weather." in "rain";
        seen: "Rain and snow visibility", "x", [0.0, 4.0, 0.05], 1.0, "How much each drop or flake covers." in "rain";
        drift: "Wind drift", "x", [0.0, 5.0, 0.1], 1.0, "How far the wind carries it as it falls." in "rain";
        side: "Rain and snow range", "x", [0.3, 2.0, 0.05], 1.0, "Size of the area around the camera it falls in. Larger needs more drops." in "rain";
        soak: "Wetting speed", "/s", [0.01, 2.0, 0.01], 0.5, "How fast the ground gets wet. 0.5 is two seconds.";
        dry: "Drying speed", "/s", [0.0, 0.2, 0.001], 0.006, "How fast the ground dries on a mild day. 0 keeps it wet.";
        drain: "Puddle drain speed", "/s", [0.0, 0.1, 0.0005], 0.0015, "How fast puddles go away after everything else is dry.";
        settle: "Snow buildup speed", "/s", [0.0, 0.5, 0.002], 0.012, "How fast snow settles on the ground.";
        melt: "Snow melt speed", "/s", [0.0, 0.5, 0.005], 0.06, "How fast it melts on a mild day.";
        lies: "Snow depth", "x", [0.0, 2.0, 0.05], 1.0, "How much snow stays on the ground, relative to the weather.";
        grip: "Wet grip", "x", [0.2, 1.5, 0.05], 1.0, "Tire grip in this weather, relative to normal.";
    }
}

/// what falls of each kind, and what it does when it falls as hard as the weather of that name has it
fn kind(k: Kind) -> (Falls, Look) {
    let f = |density, side, fall, drift, long, wide, tint, opacity, flutter| Falls { density, side, fall, drift, long, wide, tint, opacity, flutter };
    let l = |falls, tint, wet, settles, lies, grip| (falls, Look { falls, fog: 1.0, tint, wet, settles, lies, grip, thaw: 1.0, dry: 1.0 });
    match k {
        Kind::Rain => l(f(0.45, 38.0, 14.0, 2.2, 0.6, 0.006, 0xc8d4e0, 0.26, 0.05), 0x8f98a2, 1.0, 0.0, 0xffffff, 0.82),
        Kind::Sleet => l(f(0.08, 48.0, 10.0, 2.6, 0.22, 0.02, 0xdfe8f0, 0.35, 0.35), 0x9aa2aa, 0.85, 0.35, 0xf0f4f8, 0.55),
        Kind::Snow => l(f(0.03, 105.0, 1.3, 1.6, 0.055, 0.055, 0xffffff, 0.95, 1.0), 0xc6ccd2, 0.2, 1.0, 0xedf0f3, 0.5),
        // freezing rain: barely anything to be seen in the air, and everything on the ground
        Kind::Ice => l(f(0.05, 34.0, 13.0, 1.4, 0.4, 0.005, 0xd4e2ee, 0.1, 0.05), 0xa8b0b8, 1.0, 0.55, 0xdfe9f2, 0.22),
    }
}
/// `grey`: `overcast`
pub fn look(air: &Air, grey: f64) -> Look {
    let falls = air.rain > 0.08;
    let (f, of) = kind(air.kind);
    let meant = preset(match air.kind { Kind::Rain => Choice::Rain, Kind::Sleet => Choice::Sleet, Kind::Snow => Choice::Snow, Kind::Ice => Choice::Ice });
    let much = if falls { air.rain / meant.rain } else { 0.0 };
    let some = (much * 1.6).clamp(0.0, 1.0);
    let blow = |a: &Air| { let w = wind_at(a, 10.0); w[0].hypot(w[1]) };
    Look {
        falls: Falls { density: if falls { f.density * much.powf(0.7).clamp(0.0, 2.2) } else { 0.0 }, drift: f.drift * (blow(air) / blow(&meant)).clamp(0.2, 3.0), opacity: f.opacity * mix(0.6, 1.0, some), ..f },
        fog: (24_000.0 / air.visibility).clamp(0.5, 12.0), tint: if falls { of.tint } else { 0x9aa1a8 }, wet: of.wet * some, settles: of.settles * (much * 2.5).clamp(0.0, 1.0), lies: of.lies, grip: mix(1.0, of.grip, some),
        // on frozen ground nothing thaws, and what is wet dries by the sun
        thaw: ((air.temperature + 0.5) / 6.0).clamp(0.0, 2.0), dry: mix(0.35, 1.4, smooth(0.0, 26.0, air.temperature)) * mix(1.2, 0.6, grey),
    }
}
/// how much water stands on a dry day for somebody who wants puddles all the time
pub(super) const ALWAYS: f64 = 0.6;
impl Weather {
    /// at once, and not over the minutes a street takes to dry
    pub fn puddle(&mut self, on: bool) { if self.puddles != on { self.puddles = on; let to = |pool: f64, wet| if on { pool.max(ALWAYS) } else { wet }; self.pool = to(self.pool, self.wet); for o in &mut self.all { o.pool = to(o.pool, o.wet) } } }
    /// the ground takes up what falls, and gives it off, a little in every picture
    pub(super) fn soak(&mut self, dt: f64) {
        let (mut l, k) = (look(&self.air, self.grey), self.falling);
        let f = &mut l.falls;
        (f.density, f.opacity, f.drift, f.side) = (f.density * k.much, (f.opacity * k.seen).min(1.0), f.drift * k.drift, f.side * k.side);
        (l.settles, l.grip) = ((l.settles * k.lies).min(1.0), l.grip * k.grip);
        let go = |v: f64, to: f64, up: f64, down: f64| v + (to - v).clamp(-down * dt, up * dt);
        self.wet = go(self.wet, l.wet, k.soak, k.dry * l.dry);
        self.pool = go(self.pool, self.wet, k.soak, k.drain);
        if self.puddles { self.pool = self.pool.max(ALWAYS) }
        self.lain = go(self.lain, l.settles, k.settle, k.melt * l.thaw);
        if l.settles > 0.0 { self.lies = l.lies }
        self.look = l;
    }
}
