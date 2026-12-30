//! Where whoever drives sits, and what is round them: the measures of the room behind a windscreen, out of a vehicle's own
//! file, and by rule from those how high and how far forward the eyes are. Nobody puts them there by hand: a low car's are
//! low, a lorry's high, and one that a game or a mod brings has its own.
use crate::car::V;
use serde_json::Value;

/// What one sees of one's own vehicle from within.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Cockpit { /** all of it */ #[default] Full, /** the dials, or the glass with its numbers, and nothing round them */ Instruments, /** as it was before there were any */ Off }
impl Cockpit {
    pub const ALL: [Cockpit; 3] = [Cockpit::Full, Cockpit::Instruments, Cockpit::Off];
    /// as it is kept, and as a vehicle's file says it
    pub fn name(self) -> &'static str { match self { Cockpit::Full => "full", Cockpit::Instruments => "instruments", Cockpit::Off => "off" } }
    pub fn named(s: &str) -> Option<Cockpit> { Cockpit::ALL.into_iter().find(|c| c.name() == s) }
}

/// What of a lofted body (`Spec` of view/src/figures/loft.rs) matters to whoever sits in it, in the body's own metres: half its length and
/// width, the sill, the belt line at the cowl, where the glasshouse meets the body and where its roof runs, front and rear, how high that is, its half
/// width at the belt and at the roof, and the middle pillar. A test of the view crate holds these to the bodies.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cast { pub long: f64, pub wide: f64, pub sill: f64, pub cowl: f64, pub cabin: [f64; 2], pub roof: [f64; 2], pub top: f64, pub waist: f64, pub crown: f64, pub pillar: f64 }
/// coupe, sedan, SUV, pickup and van
pub const CASTS: [Cast; 5] = [
    Cast { long: 2.22, wide: 0.95, sill: 0.2, cowl: 0.88, cabin: [0.98, -1.75], roof: [0.18, -0.72], top: 1.3, waist: 0.8, crown: 0.58, pillar: -0.62 },
    Cast { long: 2.38, wide: 0.92, sill: 0.22, cowl: 0.95, cabin: [1.02, -1.62], roof: [0.2, -0.98], top: 1.47, waist: 0.79, crown: 0.6, pillar: -0.32 },
    Cast { long: 2.34, wide: 0.96, sill: 0.3, cowl: 1.1, cabin: [1.12, -2.2], roof: [0.36, -1.88], top: 1.72, waist: 0.84, crown: 0.68, pillar: -0.26 },
    Cast { long: 2.95, wide: 1.015, sill: 0.42, cowl: 1.2, cabin: [1.2, -0.95], roof: [0.45, -0.75], top: 1.95, waist: 0.88, crown: 0.72, pillar: 0.0 },
    Cast { long: 2.75, wide: 0.98, sill: 0.32, cowl: 1.25, cabin: [1.95, -2.66], roof: [1.1, -2.6], top: 2.45, waist: 0.92, crown: 0.8, pillar: 0.35 },
];
/// what is round the room
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shell { /** one of `CASTS` */ Loft(usize), /** a lorry's cab */ Cab, /** a bus */ Hall }
/// m: how far behind the glass, and over the floor, a head is; and how much room there is over the eyes
const UPRIGHT: f64 = 1.2;
const OVER: f64 = 0.15;
/// how much of the windscreen is under the eyes
const SHARE: f64 = 0.62;
/// and how much at least
const LEAST: f64 = 0.3;

/// The room of who drives, m from the ground under the middle of the vehicle: x ahead, y up, z to the right.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Room {
    pub shell: Shell, /** what the body's own metres are multiplied by */ pub scale: V,
    /// the windscreen's lower and its upper edge, in the middle: ahead and up
    pub cowl: [f64; 2], pub header: [f64; 2], /** half of how wide it is, at its foot and at its top */ pub screen: [f64; 2],
    /// where the room ends behind, how high its roof and its floor are, half its width at the belt and at the roof
    pub back: f64, pub roof: f64, pub floor: f64, pub half: [f64; 2],
    /// the window beside the driver: from where to where, ahead, and up
    pub side: [[f64; 2]; 2],
}
impl Room {
    /// None: there is no room in it, as on a motorcycle
    pub fn of(def: &Value, size: V) -> Option<Room> {
        // (whoever made a model of their own made its inside, or none: nothing of ours is put into it)
        if def["model"]["gltf"].is_string() { return None }
        Self::by(def, size)
    }
    /// The same of any vehicle that long, wide and high: for a model of somebody's own it says where the eyes would be, and no more.
    pub fn by(def: &Value, size: V) -> Option<Room> {
        let m = &def["model"];
        if m["figure"].is_string() { return None }
        let [l, w, h] = size;
        // (nobody sits inside anything narrower than the smallest of cars)
        if w < 1.2 { return None }
        if let Some(p) = m["parts"].as_array() { return Self::blocks(p) }
        // (as `Body::of` of the view crate chooses a body)
        let said = m["loft"].as_str().and_then(|s| ["coupe", "sedan", "suv", "pickup", "van"].iter().position(|n| *n == s));
        let Some(k) = said.or_else(|| (l / 2.0 <= 2.9).then_some(if h > 1.6 { 2 } else if h < 1.36 { 0 } else { 1 })) else {
            // a truck of which nothing says what it looks like
            let half = w / 2.0 - 0.08;
            return Some(Room { shell: Shell::Cab, scale: [1.0; 3], cowl: [l / 2.0 - 0.03, h * 0.5], header: [l / 2.0 - 0.03, h * 0.8], screen: [half * 0.9; 2], back: l / 2.0 - 2.1, roof: h * 0.88, floor: h * 0.28, half: [half; 2], side: [[l / 2.0 - 1.5, l / 2.0 - 0.45], [h * 0.52, h * 0.8]] })
        };
        let (c, s) = (&CASTS[k], [l / 2.0 / CASTS[k].long, h / CASTS[k].top, w / 2.0 / CASTS[k].wide]);
        // (how high the glass begins and ends of the way to the roof, and how far back it has come there: `body` of loft.rs)
        let (y0, rise) = (c.cowl + 0.015, c.top - 0.05 - c.cowl);
        let at = |v: f64| [(c.cabin[0] + (c.roof[0] - c.cabin[0]) * v * 0.94) * s[0], (y0 + rise * (v * std::f64::consts::FRAC_PI_2).sin().powf(0.92)) * s[1]];
        let (cowl, header) = (at(0.07), at(0.88));
        let half = [(c.waist - 0.03) * s[2], (c.crown - 0.03) * s[2]];
        Some(Room { shell: Shell::Loft(k), scale: s, cowl, header, screen: [half[0] - 0.16 * s[2], half[1] - 0.1 * s[2]], back: c.cabin[1] * s[0], roof: (c.top - 0.05) * s[1], floor: (c.sill + 0.1) * s[1], half, side: [[(c.pillar + 0.05) * s[0], (c.cabin[0] - 0.2) * s[0]], [cowl[1], header[1]]] })
    }
    /// A lorry or a bus: the foremost pane is its windscreen, and the painted block that is on is the cab (`Large::of` of the view crate).
    fn blocks(parts: &[Value]) -> Option<Room> {
        let v3 = |v: &Value| Some([v[0].as_f64()?, v[1].as_f64()?, v[2].as_f64()?]);
        let all: Vec<(V, V, bool)> = parts.iter().filter(|p| p["shape"] == "block").filter_map(|p| Some((v3(&p["at"])?, v3(&p["size"])?, p["glass"] == true))).collect();
        let ends = |b: &(V, V, bool), i: usize| [b.0[i] - b.1[i] / 2.0, b.0[i] + b.1[i] / 2.0];
        let s = all.iter().filter(|b| b.2 && b.1[0] < 0.1 && b.0[0] > 0.0).max_by(|a, b| a.0[0].total_cmp(&b.0[0]))?;
        let [y0, y1] = ends(s, 1);
        let panes: Vec<_> = all.iter().filter(|b| b.2 && b.1[2] < 0.1 && b.0[2] < 0.0).collect();
        let hall = all.iter().filter(|b| b.2 && b.1[2] < 0.1).count() > 4;
        let beside = panes.iter().max_by(|a, b| a.0[0].total_cmp(&b.0[0])).map(|b| [ends(b, 0), ends(b, 1)]);
        let whole = |b: &&(V, V, bool)| !b.2 && ends(b, 1)[0] < y0 && ends(b, 1)[1] > y1 && ends(b, 0)[1] <= s.0[0] + 0.12;
        if !hall {
            let b = all.iter().filter(whole).filter(|b| b.1[0] < 3.2 && b.1[1] > 1.2 && (ends(b, 0)[1] - s.0[0]).abs() < 0.12).max_by(|a, b| a.1[1].total_cmp(&b.1[1]))?;
            let ([x0, x1], [lo, t]) = (ends(b, 0), ends(b, 1));
            let foot = y0 - 0.07;
            let lean = ((t - foot) * 0.3).min(b.1[0] * 0.3);
            // (its line goes from two centimetres behind the front to five under the roof)
            let run = (lean + 0.03 - 0.02) / (t - 0.05 - foot);
            let x = |y: f64| x1 - 0.02 - run * (y - foot);
            let top = y1.min(t - 0.13);
            let wide = b.1[2] / 2.0;
            return Some(Room { shell: Shell::Cab, scale: [1.0; 3], cowl: [x(y0), y0], header: [x(top), top], screen: [(s.1[2] / 2.0).min(wide - 0.2); 2], back: x0 + 0.06, roof: t - 0.07, floor: lo + 0.38, half: [wide - 0.06; 2], side: beside.unwrap_or([[x1 - 1.4, x1 - 0.5], [y0, y1]]) })
        }
        let body = all.iter().filter(|b| !b.2 && ends(b, 1)[0] <= y0 + 0.2 && ends(b, 1)[1] > y1 - 0.1 && b.1[0] > 6.0).min_by(|a, b| a.1[2].total_cmp(&b.1[2]))?;
        let lo = all.iter().filter(|b| !b.2).map(|b| ends(b, 1)[0]).fold(f64::MAX, f64::min);
        let half = body.1[2] / 2.0 - 0.05;
        Some(Room { shell: Shell::Hall, scale: [1.0; 3], cowl: [s.0[0] - 0.03, y0], header: [s.0[0] - 0.03, y1], screen: [(s.1[2] / 2.0).min(half); 2], back: ends(body, 0)[0] + 0.1, roof: y1.max(ends(body, 1)[1]), floor: lo + 0.36, half: [half; 2], side: beside? })
    }
    /// how far ahead the windscreen is at a height
    pub fn glass(&self, y: f64) -> f64 { let k = ((y - self.cowl[1]) / (self.header[1] - self.cowl[1]).max(1e-6)).clamp(0.0, 1.0); self.cowl[0] + (self.header[0] - self.cowl[0]) * k }
    /// How steep the windscreen is: 1 upright as a bus's, 0 as flat as it is long.
    pub fn steep(&self) -> f64 { 1.0 - ((self.cowl[0] - self.header[0]) / (self.header[1] - self.cowl[1]).max(1e-6)).clamp(0.0, 1.0) }
    /// Where the eyes are. Up: so that a little more than half of the windscreen is under them, but with room for a head over them, and no
    /// higher over the floor than somebody who sits upright. Ahead: behind the windscreen's upper edge, further where it is steep, for there the wheel lies flatter before one.
    pub fn eye(&self) -> V {
        let y = (self.cowl[1] + SHARE * (self.header[1] - self.cowl[1])).min(self.roof - OVER).min(self.floor + UPRIGHT);
        // (where the dash is high the seat is, too: nobody drives with their chin on it)
        let y = y.max(self.cowl[1] + LEAST * (self.header[1] - self.cowl[1]));
        let x = (self.header[0] - 0.2).min(self.glass(y) - 0.55 - 0.35 * self.steep());
        [x, y, -(self.half[0] - 0.42).clamp(0.2, 0.8)]
    }
}

#[cfg(test)]
mod tests {
    use crate::vehicles::Library;
    #[test]
    fn eyes_are_as_high_as_the_vehicle_is() {
        let l = Library::default();
        let at = |id: &str| { let d = l.car(id, None).unwrap(); (d.room.unwrap_or_else(|| panic!("{id} has no room")), d.seat()) };
        // from a low car to a lorry, each higher than the one before
        let up: Vec<(&str, f64)> = ["supercar", "muscle", "drive", "pickup", "panel-van", "city-bus", "box-truck"].into_iter().map(|id| (id, at(id).1[1])).collect();
        println!("{up:?}");
        assert!(up.windows(2).all(|w| w[0].1 < w[1].1 + 0.06), "{up:?}");
        assert!(up[0].1 > 0.9 && up[0].1 < 1.05 && (up[2].1 - 1.2).abs() < 0.08 && up[6].1 > 2.0 && up[6].1 < 2.4, "{up:?}");
        for id in l.ids().map(String::from).collect::<Vec<_>>() {
            let Ok(d) = l.car(&id, None) else { continue };
            let Some(r) = d.room else { continue };
            let [x, y, z] = d.seat();
            // behind the glass, under the roof, over the floor, left of the middle, and one sees out ahead
            assert!(r.glass(y) - x > 0.5 && y < r.roof - 0.1 && y > r.floor + 0.68 && z < -0.15 && z > -r.half[0] + 0.3, "{id}: {:?} in {r:?}", d.seat());
            assert!(y > r.cowl[1] + 0.12 && y < r.header[1] - 0.05, "{id}: {y} in {r:?}");
        }
        assert!(l.car("road-bike", None).unwrap().room.is_none());
        // A model of somebody's own: from the place it names, or by its size; and nothing of ours is put into it.
        let mut l = Library::default();
        for (id, eye) in [("named", r#","cockpit":{"eye":[0.21,1.33,-0.4]}"#), ("bare", "")] { l.add(&format!(r#"{{"vehicle":1,"id":"{id}","name":"X","extends":"everyday-car","model":{{"gltf":"x.glb"}}{eye}}}"#)).unwrap(); }
        let (a, b) = (l.car("named", None).unwrap(), l.car("bare", None).unwrap());
        assert!(a.room.is_none() && b.room.is_none() && a.seat() == [0.21, 1.33, -0.4]);
        assert!(b.seat()[1] > 1.0 && b.seat()[1] < b.size[2] - 0.1, "{:?} in {:?}", b.seat(), b.size);
    }
}
