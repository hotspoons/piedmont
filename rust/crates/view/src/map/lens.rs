//! The map's camera: a tilted view of a flat drawing, and the sums both ways (`game/map/mapview.ts`). The drawing is in
//! metres east and NORTH of the map's anchor. The camera looks at a place on it, which lies at the anchor of the
//! picture: low in the small map, so that most of it is what is ahead. Nothing holds it inside of the map.

/// `yaw`: the way that is up on the picture, counter-clockwise from east; `pitch`: the lean from straight down; `scale`:
/// dots to a metre at the place it looks at, which is at `ax`, `ay` of the picture; `w`, `h`: dots
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lens { pub x: f64, pub y: f64, pub yaw: f64, pub pitch: f64, pub scale: f64, pub ax: f64, pub ay: f64, pub w: f64, pub h: f64 }
/// how far the eye is from the picture, in heights of it: longer is flatter
const LONG: f64 = 1.5;
/// ground further off than so many times what is looked at is not drawn: it would be a line
pub const FAR: f64 = 5.0;
/// `deep`: metres from the eye; the scale there is `focal() / deep`
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Spot { pub x: f64, pub y: f64, pub deep: f64 }

impl Lens {
    pub fn focal(&self) -> f64 { LONG * self.h.max(1.0) }
    /// metres from the eye to what it looks at
    pub fn away(&self) -> f64 { self.focal() / self.scale }
    pub fn project(&self, x: f64, y: f64) -> Spot { self.lift(x, y, 0.0) }
    pub fn lift(&self, x: f64, y: f64, z: f64) -> Spot {
        let (dx, dy, (s, c), (sp, cp), f) = (x - self.x, y - self.y, self.yaw.sin_cos(), self.pitch.sin_cos(), self.focal());
        let (right, ahead) = (dx * s - dy * c, dx * c + dy * s);
        let deep = f / self.scale + ahead * sp - z * cp;
        let k = f / deep.max(1e-6);
        Spot { x: self.w * self.ax + right * k, y: self.h * self.ay - (ahead * cp + z * sp) * k, deep }
    }
    /// the ground under a dot of the picture; past the far edge, the ground there
    pub fn ground(&self, sx: f64, sy: f64) -> [f64; 2] {
        let (f, (sp, cp)) = (self.focal(), self.pitch.sin_cos());
        let d = f / self.scale;
        let (x, y) = ((sx - self.w * self.ax) / f, (self.h * self.ay - sy) / f);
        let (den, most) = (cp - y * sp, d * FAR);
        let ahead = if den > 1e-4 { most.min(y * d / den) } else { most };
        let (right, (s, c)) = (x * (d + ahead * sp), self.yaw.sin_cos());
        [self.x + ahead * c + right * s, self.y + ahead * s - right * c]
    }
    /// a box round the ground in sight: west, south, east, north
    pub fn sees(&self) -> [f64; 4] {
        let p = [[0.0, 0.0], [self.w, 0.0], [0.0, self.h], [self.w, self.h]].map(|[x, y]| self.ground(x, y));
        let of = |i: usize, f: fn(f64, f64) -> f64| p.iter().map(|p| p[i]).reduce(f).unwrap();
        [of(0, f64::min), of(1, f64::min), of(0, f64::max), of(1, f64::max)]
    }
    /// may some of a box be in the picture: one round it is, or is not far from it
    pub fn has(&self, b: [f64; 4]) -> bool {
        let r = (b[2] - b[0]).hypot(b[3] - b[1]) / 2.0;
        let p = self.project((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0);
        if p.deep <= r * 1.1 { return p.deep > -r }
        // (a ball round it, as small as its far side makes it)
        let reach = |v: f64, share: f64, size: f64| (v.abs() * p.deep - r * self.focal()) / (p.deep + r) < size * share.max(1.0 - share);
        p.deep - r < self.away() * FAR && reach(p.x - self.w * self.ax, self.ax, self.w) && reach(p.y - self.h * self.ay, self.ay, self.h)
    }
    /// columns, for places told from what it looks at; depth 0 at the eye and 1 far off
    pub fn clip(&self) -> [f32; 16] {
        let ((s, c), (sp, cp), f, d) = (self.yaw.sin_cos(), self.pitch.sin_cos(), self.focal(), self.away());
        let (kx, ky, sx, sy) = (2.0 * f / self.w, 2.0 * f / self.h, 2.0 * self.ax - 1.0, 1.0 - 2.0 * self.ay);
        let (near, far) = (d * 0.05, d * (FAR + 2.0));
        let (a, b) = (far / (far - near), -near * far / (far - near));
        let w = [c * sp, s * sp, -cp, d];
        let x = [kx * s, -kx * c, 0.0, 0.0];
        let y = [ky * c * cp, ky * s * cp, ky * sp, 0.0];
        std::array::from_fn(|i| { let (col, row) = (i / 4, i % 4); (match row { 0 => x[col] + sx * w[col], 1 => y[col] + sy * w[col], 2 => a * w[col] + if col == 3 { b } else { 0.0 }, _ => w[col] }) as f32 })
    }
    /// goes to where the ground that was at a dot is under it again: a drag, or a closer look at what is pointed at
    pub fn hold(&mut self, was: [f64; 2], sx: f64, sy: f64) { let now = self.ground(sx, sy); self.x += was[0] - now[0]; self.y += was[1] - now[1] }
}
/// the short way round from one heading to another
pub fn turn(from: f64, to: f64) -> f64 { (to - from).sin().atan2((to - from).cos()) }
/// The small map's scale: close on foot, and further out the faster one goes, so that a bend is seen about as many
/// seconds ahead at any speed; from the air one wants the town and not the street.
pub fn follow(speed: f64, up: f64, zoom: f64) -> f64 { (zoom / (1.0 + speed.max(0.0) * 0.055 + (up - 20.0).max(0.0) * 0.004)).clamp(0.02, 4.0) }
/// a place held inside the picture's edge, on the way to it from `c`
pub fn to_edge(w: f64, h: f64, margin: f64, c: [f64; 2], d: [f64; 2]) -> [f64; 2] {
    let l = d[0].hypot(d[1]).max(1e-9);
    let u = d.map(|v| v / l);
    let t = |u: f64, c: f64, w: f64| if u > 0.0 { (w - margin - c) / u } else if u < 0.0 { (margin - c) / u } else { f64::INFINITY };
    let t = t(u[0], c[0], w).min(t(u[1], c[1], h)).max(0.0);
    [c[0] + u[0] * t, c[1] + u[1] * t]
}

#[cfg(test)]
mod tests {
    use super::*;
    const L: Lens = Lens { x: 1200.0, y: -300.0, yaw: 0.7, pitch: 0.9, scale: 1.4, ax: 0.5, ay: 0.8, w: 380.0, h: 234.0 };
    #[test]
    fn a_dot_and_its_ground_are_one_place() {
        for (x, y) in [(10.0, 100.0), (190.0, 187.0), (370.0, 230.0)] { let g = L.ground(x, y); let p = L.project(g[0], g[1]); assert!((p.x - x).hypot(p.y - y) < 1e-6, "{p:?}") }
        // and the card's sums are the same
        let (m, g) = (L.clip(), [1290.0, -250.0, 5.0]);
        let v = [g[0] - L.x, g[1] - L.y, g[2], 1.0];
        let row = |r: usize| (0..4).map(|c| f64::from(m[c * 4 + r]) * v[c]).sum::<f64>();
        let (p, w) = (L.lift(g[0], g[1], g[2]), row(3));
        assert!(((row(0) / w + 1.0) / 2.0 * L.w - p.x).abs() < 1e-2 && ((1.0 - row(1) / w) / 2.0 * L.h - p.y).abs() < 1e-2 && (w - p.deep).abs() < 1e-2 && (0.0..1.0).contains(&(row(2) / w)));
    }
    #[test]
    fn what_is_seen_is_said_to_be() {
        for i in 0..19 { for j in 0..12 { let g = L.ground(f64::from(i) * 20.0, 5.0 + f64::from(j) * 19.0); for s in [30.0, 1000.0] { let b = [(g[0] / s).floor() * s, (g[1] / s).floor() * s, (g[0] / s).floor() * s + s, (g[1] / s).floor() * s + s]; if (g[0] - L.x).hypot(g[1] - L.y) < L.away() * 3.0 { assert!(L.has(b), "{i} {j} {s}") } } } }
        let (s, c) = L.yaw.sin_cos();
        assert!(!L.has([L.x - c * 5000.0, L.y - s * 5000.0, L.x - c * 5000.0 + 50.0, L.y - s * 5000.0 + 50.0]));
    }
    #[test]
    fn what_is_pointed_at_stays_there_however_near_one_comes() {
        let (mut l, was) = (L, L.ground(40.0, 60.0));
        l.scale *= 2.7;
        l.hold(was, 40.0, 60.0);
        let now = l.ground(40.0, 60.0);
        assert!((now[0] - was[0]).hypot(now[1] - was[1]) < 0.5, "{was:?} {now:?}");
        assert_eq!(to_edge(100.0, 50.0, 5.0, [50.0, 25.0], [1.0, 0.0]), [95.0, 25.0]);
        assert!(follow(40.0, 0.0, 1.0) < follow(5.0, 0.0, 1.0) && follow(5.0, 400.0, 1.0) < follow(5.0, 0.0, 1.0));
    }
}
