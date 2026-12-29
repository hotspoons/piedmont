//! A building as the renderer's corners: `massing.ts`, `dressing.ts` and `dressingdraw.ts` of the web game, in their
//! frame (x east, y NORTH, z up); only `Build::face` turns that into the renderer's. A row of shops is in
//! shops.rs. Not here: fire escapes, and the vent along a ridge, which there floats over every roof that is lower than it is thought to be.
use piedmont_core::Long;
use crate::building::*;
use crate::walls::skins;
use crate::drives::Garage;
use piedmont_engine::plan::{ears, within, Building};
use piedmont_render::{way, House};

// what a face is, as shaders/house.wgsl has it
const SIDING: f64 = 8.0;
const ROOF: f64 = 9.0;
const SHINGLE: f64 = 10.0;
const FOUNDATION: f64 = 11.0;
const PLAIN: f64 = 12.0;
const CAST: f64 = 13.0;
const WINDOW: f64 = 22.0;
const DOOR: f64 = 23.0;
const GARAGE: f64 = 24.0;
const SHUTTER: f64 = 25.0;
const LAMP: f64 = 26.0;
/// a corner's numbers beside where it is
type Say = ([f64; 4], [f64; 4], P);
const NOWHERE: P = [-1e4, 0.0];

/// `Far`: walls and a plain roof, for what is seen from half a kilometre on; `Bare`: the whole shape; `Whole`: with doors, windows and all on its walls
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Detail { Far, #[allow(dead_code)] Bare, Whole }
#[derive(Default)]
pub struct Build { pub v: Vec<House>, /** plain faces, those of tunnels first */ pub idx: Vec<u32>, /** how many of them are of tunnels */ pub deep: u32, /** the fronts of larger buildings */ pub fronts: Vec<u32>, /** what is being told of the building, where somebody asked: for its rooms */ pub told: Option<Told> }
/// What a building is, for whoever makes rooms in it (rooms/plan.rs). `ring`: against the clock; `eaves`: the top of its walls; `deck`: its flat roof;
/// `floors`: how high the ground floor is, a storey, the parapet, and how many there are; `street`: the point of a road it looks at
#[derive(Clone, Debug)]
pub struct Mass { pub ring: Vec<P>, pub seed: f64, pub style: i32, pub area: f64, pub height: f64, pub base: f64, pub foot: f64, pub eaves: f64, pub deck: f64, pub floors: [f64; 4], pub street: Option<P> }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum What { Door, Garage, Window, /** a step, a porch */ Solid, /** what stands on the roof: `at` is its middle, `n` the way it is wide */ Plant }
/// something on its walls: the middle of it, the way out, how wide, from where to where up and out
#[derive(Clone, Debug)]
pub struct Note { pub what: What, pub at: P, pub n: P, pub w: f64, pub z: P, pub out: P, pub tint: S }
#[derive(Default)]
pub struct Told { pub mass: Option<Mass>, pub notes: Vec<Note> }
impl Build {
    fn note(&mut self, what: What, at: P, n: P, w: f64, z: P, out: P, tint: S) { if let Some(t) = &mut self.told { t.notes.push(Note { what, at, n, w, z, out, tint }) } }
    /// a flat face, its corners in turn as seen from outside
    pub(crate) fn face(&mut self, p: &[S], tint: S, say: impl Fn(usize) -> Say) {
        piedmont_engine::files::looked(p.len());
        // the first corner of it that is one says which way it looks
        let n = (2..p.len()).map(|i| { let (a, b) = ([0, 1, 2].map(|k| p[i - 1][k] - p[0][k]), [0, 1, 2].map(|k| p[i][k] - p[0][k])); [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }).find(|n| n.iter().map(|v| v * v).sum::<f64>() > 1e-9);
        let Some(n) = n else { return };
        let l = n.iter().map(|v| v * v).sum::<f64>().sqrt();
        let n = way([n[0] / l, n[2] / l, -n[1] / l].map(|v| v as f32));
        let light = |c: f64| (if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }).min(0.86);
        let t = tint.map(|c| (light(c).sqrt() * 255.0).round() as u8);
        let first = self.v.len() as u32;
        let mut front = false;
        for (i, p) in p.iter().enumerate() {
            let (wall, kind, hill) = say(i);
            front = kind[0] < 7.5;
            self.v.push(House { at: [p[0] as f32, p[2] as f32, -p[1] as f32], n, tint: [t[0], t[1], t[2], 255], wall: wall.map(|v| v as f32), kind: kind.map(|v| v as f32), hill: hill.map(|v| v as f32) });
        }
        let to = if front { &mut self.fronts } else { &mut self.idx };
        for i in 2..p.len() as u32 { to.extend([first, first + i - 1, first + i]) }
    }
    pub fn plain(&mut self, p: &[S], tint: S) { self.face(p, tint, |_| ([0.0; 4], [PLAIN, 0.0, 0.0, 0.0], NOWHERE)) }
    /// concrete or cut stone; `say`: `along`, `below`, `over` and `each` of each corner, and `what` (cast_look.wgsl)
    pub fn cast(&mut self, p: &[S], tint: S, what: u8, say: impl Fn(usize) -> [f64; 4]) { self.face(p, tint, |i| (say(i), [CAST, f64::from(what), 0.0, 0.0], NOWHERE)) }
    /// a stretch of wall `w` wide from one height to another; `hill`: the ground at its two ends
    fn wall(&mut self, a: P, b: P, [z0, z1]: P, tint: S, kind: [f64; 4], hill: Option<P>) {
        let w = (b[0] - a[0]).long(b[1] - a[1]);
        let g = hill.map_or([NOWHERE; 2], |[g, h]| [g, h].map(|v| [v, (h - g) / w.max(1e-6)]));
        self.face(&[[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], tint, |i| ([[0.0, w, w, 0.0][i], w, z1 - z0, z0], kind, g[usize::from(i == 1 || i == 2)]));
    }
    pub(crate) fn deck(&mut self, ring: &[P], z: f64, tint: S) {
        // (one corner to a corner, whatever triangles meet there: `face` would go round it as a fan)
        let (first, was) = (self.v.len() as u32, self.idx.len());
        self.face(&ring.iter().map(|p| [p[0], p[1], z]).collect::<Vec<_>>(), tint, |i| ([ring[i][0], 1.0, ring[i][1], 0.0], [ROOF, 0.5, 1.0, 0.0], NOWHERE));
        if self.v.len() as u32 == first { return }
        for v in &mut self.v[first as usize..] { v.n = way([0.0, 1.0, 0.0]) }
        self.idx.truncate(was);
        self.idx.extend(ears(ring).iter().flatten().map(|i| first + *i as u32));
    }
    /// a box, its middle at `c`, `w` wide along what is left of `n` as one looks out, from `d[0]` to `d[1]` out and `z[0]` to `z[1]` up; `sides`: is its back seen, and its underside
    #[allow(clippy::too_many_arguments)]
    fn block(&mut self, c: P, n: P, w: f64, z: P, d: P, tint: S, [back, under]: [bool; 2]) {
        let at = |u: f64, v: f64, z: f64| [c[0] - n[1] * u * w / 2.0 + n[0] * v, c[1] + n[0] * u * w / 2.0 + n[1] * v, z];
        let ([lo, hi], [i, o]) = (z, d);
        self.plain(&[at(-1.0, o, lo), at(1.0, o, lo), at(1.0, o, hi), at(-1.0, o, hi)], tint);
        self.plain(&[at(1.0, o, lo), at(1.0, i, lo), at(1.0, i, hi), at(1.0, o, hi)], tint);
        self.plain(&[at(-1.0, i, lo), at(-1.0, o, lo), at(-1.0, o, hi), at(-1.0, i, hi)], tint);
        self.plain(&[at(-1.0, o, hi), at(1.0, o, hi), at(1.0, i, hi), at(-1.0, i, hi)], tint);
        if back { self.plain(&[at(1.0, i, lo), at(-1.0, i, lo), at(-1.0, i, hi), at(1.0, i, hi)], tint) }
        if under { self.plain(&[at(-1.0, i, lo), at(1.0, i, lo), at(1.0, o, lo), at(-1.0, o, lo)], tint) }
    }
    /// a pane against a wall, `grow` wider than what is in it on each side
    fn pane(&mut self, c: P, n: P, [w, h]: P, z: f64, out: f64, tint: S, kind: f64, id: f64) {
        let at = |u: f64, z: f64| [c[0] - n[1] * u * w / 2.0 + n[0] * out, c[1] + n[0] * u * w / 2.0 + n[1] * out, z];
        self.face(&[at(-1.0, z), at(1.0, z), at(1.0, z + h), at(-1.0, z + h)], tint, |i| ([[0.0, 1.0, 1.0, 0.0][i], [0.0, 0.0, 1.0, 1.0][i], w, h], [kind, id, 0.0, 0.0], NOWHERE));
    }

    /// `street`: the point of a road it looks at; `garage`: where its drive meets it; `detail`: how much of it is made
    pub fn building(&mut self, b: &Building, ground: Ground, street: Option<P>, garage: Option<Garage>, detail: Detail) { self.raise(b, ground, street, garage, detail, None) }
    /// `stand`: how it stands, where that is not for the hill alone to say
    pub fn raise(&mut self, b: &Building, ground: Ground, street: Option<P>, garage: Option<Garage>, detail: Detail, stand: Option<Stand>) {
        let whole = detail != Detail::Far;
        let mut r = ccw(&b.ring.iter().map(|p| [p[0], -p[1]]).collect::<Vec<_>>());
        if r.len() < 3 { return }
        let (key, area) = (r[0], b.area);
        let seed = hash2(key[0], key[1]);
        let style = style_of(b, seed);
        let Some(s) = stand.or_else(|| footing(&r, ground, b.height.max(2.4), style < 0)) else { return };
        let (base, h) = (s.base, s.height.max(2.4));
        let roof = roof_colour(h, area, hash2(key[1], key[0]));
        // (what has no front of a style is made of what its class is: its pattern goes before the point of its own number)
        let made = (style < 0).then(|| skins(b));
        let own = |pattern: f64| pattern + seed * 0.999;
        let wall = made.map_or_else(|| wall_colour(style, h, area, seed), |m| m.wall.tint);
        let rect = b.rect.filter(|r| style < 0 && area > 25.0 && area < 500.0 && h < 12.0 && r[2 - 1] > 3.0);
        let top = base + if rect.is_some() { h * 0.7 } else { h };
        let fl = (style >= 0).then(|| storeys(style, h, b.tag("building:levels").parse().unwrap_or(0.0)));
        let kind = fl.map_or([SIDING, own(made.map_or(0.0, |m| m.wall.pattern)), 1.0, 0.0], |f| [f64::from(style), seed, f[0], f[1]]);
        // from afar a house that nearly fills its box is the box
        if let Some(d) = rect.filter(|d| !whole && area > d[0] * d[1] * 0.8) {
            let c = [0, 1].map(|i| r.iter().map(|p| p[i]).sum::<f64>() / r.len() as f64);
            let (s, k) = d[2].to_radians().sin_cos();
            r = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(|[u, v]: P| [c[0] + k * u * d[0] - s * v * d[1], c[1] + s * u * d[0] + k * v * d[1]]).to_vec();
        }
        let hills = if style >= 0 { rises(&r, ground) } else { vec![] };
        let stone = one(&FOOTINGS, hash2(key[0] + 5.3, key[1]));
        if let Some(t) = &mut self.told {
            let f = fl.unwrap_or([h, STOREY, 0.0]);
            let deck = if fl.is_some() && offset(&r, -0.34).is_some_and(|q| sound(&r, &q)) { top - (f[2] * 0.8).min(0.9) } else { top };
            t.mass = Some(Mass { ring: r.clone(), seed, style, area, height: h, base, foot: s.foot, eaves: top, deck, floors: [f[0], f[1], f[2], 1.0 + ((h - f[2] - f[0]) / f[1]).round().max(0.0)], street })
        }
        for i in 0..r.len() {
            let (p, q) = (r[i], r[(i + 1) % r.len()]);
            if whole { self.wall(p, q, [base, top], wall, kind, hills.get(i).copied()) } else { self.wall(p, q, [if fl.is_none() { s.foot } else { base }, top], wall, kind, hills.get(i).copied()) }
            if s.foot < base && (whole || fl.is_some()) { self.wall(p, q, [s.foot, base], stone, [FOUNDATION, seed, 1.0, 0.0], None) }
        }
        match (rect, fl) {
            (Some(rect), _) => {
                let (gable, cover) = (made.map_or((wall, 0.0), |m| (m.gable.tint, m.gable.pattern)), made.and_then(|m| m.roof).map_or((roof, 0.0), |r| (r.tint, r.pattern)));
                self.gables(&r, rect, area, [base, top], h, (gable.0, own(gable.1)), (cover.0, own(cover.1)), whole)
            }
            // (nor does anybody see its parapet, but the lift house of a tower stands out against the sky)
            (_, Some(_)) if !whole => { self.deck(&r, top, roof); if h > 18.0 { self.plant(&r, style, seed, area, h, top, wall, roof, 1) } }
            (_, Some(f)) => self.flat_top(&r, [base, top], f, style, seed, area, wall, roof),
            _ => self.deck(&r, top, roof),
        }
        if detail == Detail::Whole && style < 0 { self.dress(&r, &b.ring, h, area, rect, &s, street, garage) }
    }
    /// A roof over every rectangle that the footprint is made of, its ridge along the longer side. `wall` and `roof`: their colours, and what they are made of with their own numbers.
    #[allow(clippy::too_many_arguments)]
    fn gables(&mut self, r: &[P], rect: S, area: f64, [base, eaves]: P, h: f64, (wall, gable): (S, f64), (roof, cover): (S, f64), whole: bool) {
        let c = [0, 1].map(|i| r.iter().map(|p| p[i]).sum::<f64>() / r.len() as f64);
        let (uy, ux) = rect[2].to_radians().sin_cos();
        let mut parts = if whole { carve(r, c, [ux, uy], (area.sqrt() / 40.0).max(0.5)) } else if r.len() == 4 { vec![] } else { carve(r, c, [ux, uy], (area.sqrt() / 12.0).max(0.8)) };
        if parts.is_empty() { parts.push([-rect[0] / 2.0, rect[0] / 2.0, -rect[1] / 2.0, rect[1] / 2.0]) }
        for [u0, u1, v0, v1] in parts {
            // (turned a quarter where the ridge runs across, so that there is one way to build it)
            let (w, d) = (u1 - u0, v1 - v0);
            let (x, y, [a0, a1, b0, b1]) = if w >= d { ([ux, uy], [-uy, ux], [u0, u1, v0, v1]) } else { ([-uy, ux], [-ux, -uy], [v0, v1, -u1, -u0]) };
            let (a0, a1, b0, b1) = (a0 - 0.3, a1 + 0.3, b0 - 0.3, b1 + 0.3);
            let at = |a: f64, b: f64, z: f64| [c[0] + x[0] * a + y[0] * b, c[1] + x[1] * a + y[1] * b, z];
            let rise = (h - (eaves - base)).min(w.min(d) * 0.45);
            let (ridge, m) = (eaves + rise, (b0 + b1) / 2.0);
            let slope = ((b1 - b0) / 2.0).long(rise) / rise.max(0.05);
            let on = |dir: P, p: S| (p[0] - c[0]) * dir[0] + (p[1] - c[1]) * dir[1] + 100.0;
            for p in [[at(a0, b0, eaves), at(a1, b0, eaves), at(a1, m, ridge), at(a0, m, ridge)], [at(a1, b1, eaves), at(a0, b1, eaves), at(a0, m, ridge), at(a1, m, ridge)]] { self.face(&p, roof, |i| ([on(x, p[i]), 1.0, 0.0, base], [SHINGLE, cover, slope, 0.0], NOWHERE)) }
            for p in [[at(a0, b1, eaves), at(a0, b0, eaves), at(a0, m, ridge)], [at(a1, b0, eaves), at(a1, b1, eaves), at(a1, m, ridge)]] { self.face(&p, wall, |i| ([on(y, p[i]), 1.0, 0.0, base], [SIDING, gable, 1.0, 0.0], NOWHERE)) }
        }
    }
    /// a roof set down behind a parapet with a coping, the mouldings of its style, and what stands on every flat roof
    #[allow(clippy::too_many_arguments)]
    fn flat_top(&mut self, r: &[P], [foot, top]: P, [low, _, parapet]: S, style: i32, seed: f64, area: f64, wall: S, roof: S) {
        let cap = wall.map(|v| (v * 1.15).min(1.0));
        let inner = offset(r, -0.34).filter(|q| sound(r, q));
        let deck = if inner.is_some() { top - (parapet * 0.8).min(0.9) } else { top };
        self.deck(inner.as_deref().unwrap_or(r), deck, roof);
        if let Some(q) = &inner {
            for i in 0..r.len() {
                let j = (i + 1) % r.len();
                self.plain(&[[r[i][0], r[i][1], top], [r[j][0], r[j][1], top], [q[j][0], q[j][1], top], [q[i][0], q[i][1], top]], cap);
                self.plain(&[[q[j][0], q[j][1], deck], [q[i][0], q[i][1], deck], [q[i][0], q[i][1], top], [q[j][0], q[j][1], top]], wall);
            }
        }
        let tall = top - foot;
        if style == CLASSICAL { self.band(r, 0.75, [top - parapet - 0.55, top - parapet + 0.25], cap); self.band(r, 0.28, [foot + low - 0.35, foot + low], cap) }
        else if style == 0 && tall > 8.0 && seed * 41.0 % 1.0 > 0.35 { self.band(r, 0.42, [top - 0.75, top - 0.12], cap) }
        else if style == RETAIL { self.band(r, 0.12, [top - 0.35, top + 0.02], cap) }
        self.plant(r, style, seed, area, tall, deck, wall, roof, 16);
    }
    /// a moulding round the building, proud of the wall; its underside slopes out
    pub(crate) fn band(&mut self, r: &[P], out: f64, [z0, z1]: P, tint: S) {
        let Some(q) = offset(r, out).filter(|q| sound(r, q)) else { return };
        let m = z0 + (z1 - z0) * 0.45;
        for i in 0..r.len() {
            let j = (i + 1) % r.len();
            if (r[j][0] - r[i][0]).long(r[j][1] - r[i][1]) < 0.05 { continue }
            let at = |p: P, z: f64| [p[0], p[1], z];
            self.plain(&[at(r[i], z0), at(r[j], z0), at(q[j], m), at(q[i], m)], tint);
            self.plain(&[at(q[i], m), at(q[j], m), at(q[j], z1), at(q[i], z1)], tint);
            self.plain(&[at(q[i], z1), at(q[j], z1), at(r[j], z1), at(r[i], z1)], tint);
        }
    }
    /// the lift house and the air handlers, most of what a skyline is made of from above
    #[allow(clippy::too_many_arguments)]
    fn plant(&mut self, r: &[P], style: i32, seed: f64, area: f64, tall: f64, deck: f64, wall: S, roof: S, most: usize) {
        if area < 180.0 || style == DECK { return }
        let mut rnd = (seed * 4_294_967_295.0) as u32;
        let mut next = move || { rnd = rnd.wrapping_mul(1_664_525).wrapping_add(1_013_904_223); f64::from(rnd) / 4_294_967_296.0 };
        for _ in 0..4 { next(); }
        let w = walls(r);
        let Some(long) = w.iter().copied().reduce(|a, b| if b.len > a.len { b } else { a }) else { return };
        let e = [0, 1].map(|i| (long.b[i] - long.a[i]) / long.len);
        let of = |i: usize, f: fn(f64, f64) -> f64| r.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0);
        let (lo, hi) = ([of(0, f64::min), of(1, f64::min)], [of(0, f64::max), of(1, f64::max)]);
        let mut placed: Vec<S> = vec![];
        let mut put = |me: &mut Self, next: &mut dyn FnMut() -> f64, [w, d, h]: S, side: S, lid: S| {
            for t in 0..10 {
                let mut at = |i: usize| { let u = next(); lo[i] + (hi[i] - lo[i]) * if t < 3 { 0.35 + 0.3 * u } else { u } };
                let (x, y) = (at(0), at(1));
                let round = w.long(d) / 2.0;
                if placed.iter().any(|p| (p[0] - x).long(p[1] - y) < p[2] + round + 0.6) { continue }
                let corner = |a: f64, b: f64, more: f64| { let (a, b) = (a * (w / 2.0 + more), b * (d / 2.0 + more)); [x + e[0] * a - e[1] * b, y + e[1] * a + e[0] * b] };
                if ![[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0], [0.0, 0.0]].iter().all(|[a, b]| { let p = corner(*a, *b, 1.8); within(r, p[0], p[1]) }) { continue }
                placed.push([x, y, round]);
                let c = [corner(-1.0, -1.0, 0.0), corner(1.0, -1.0, 0.0), corner(1.0, 1.0, 0.0), corner(-1.0, 1.0, 0.0)];
                for i in 0..4 { let (p, q) = (c[i], c[(i + 1) % 4]); me.plain(&[[p[0], p[1], deck], [q[0], q[1], deck], [q[0], q[1], deck + h], [p[0], p[1], deck + h]], side) }
                me.plain(&c.map(|p| [p[0], p[1], deck + h]), lid);
                me.note(What::Plant, [x, y], e, w, [deck, deck + h], [0.0, d], side);
                return;
            }
        };
        let (grey, pale, dark) = ([0.42, 0.42, 0.41], [0.55, 0.55, 0.53], [0.20; 3]);
        if tall > 12.0 {
            let k = (area.sqrt() / 28.0).min(1.6);
            let size = [7.0 * k + 3.0 * next(), 4.5 * k + 2.0 * next(), 3.4 + 1.6 * next()];
            put(self, &mut next, size, if style == CURTAIN { grey } else { wall }, roof);
            if area > 2200.0 { let size = [9.0 * next() + 6.0, 6.0, 3.0 + 1.4 * next()]; put(self, &mut next, size, grey, dark) }
        }
        for _ in 0..((area / if style == SHED { 900.0 } else { 260.0 }) as usize + 1).min(most) {
            let size = [1.6 + 2.6 * next(), 1.3 + 1.1 * next(), 1.1 + 0.9 * next()];
            let side = if next() > 0.5 { grey } else { pale };
            put(self, &mut next, size, side, dark);
        }
    }
}

/// Moves every edge of a ring out by `d` metres, or in, its corners mitred.
pub(crate) fn offset(r: &[P], d: f64) -> Option<Vec<P>> {
    let n = r.len();
    let out = |a: P, b: P| { let l = (b[0] - a[0]).long(b[1] - a[1]).max(1e-6); [(b[1] - a[1]) / l, -(b[0] - a[0]) / l] };
    (n > 2).then(|| (0..n).map(|i| {
        let (a, b) = (out(r[(i + n - 1) % n], r[i]), out(r[i], r[(i + 1) % n]));
        // a needle of a corner would throw its mitre metres out
        let m = d / (1.0 + a[0] * b[0] + a[1] * b[1]).max(0.5);
        [0, 1].map(|k| r[i][k] + (a[k] + b[k]) * m)
    }).collect())
}
/// does it still go the same way round, edge by edge?
pub(crate) fn sound(r: &[P], q: &[P]) -> bool { (0..r.len()).all(|i| { let j = (i + 1) % r.len(); (r[j][0] - r[i][0]) * (q[j][0] - q[i][0]) + (r[j][1] - r[i][1]) * (q[j][1] - q[i][1]) > 0.0 }) }
/// A footprint cut into rectangles in its own frame, the largest first (`carveRects`): from and to along `u`, and across.
fn carve(r: &[P], c: P, u: P, cell: f64) -> Vec<[f64; 4]> {
    let loc: Vec<P> = r.iter().map(|p| { let d = [p[0] - c[0], p[1] - c[1]]; [d[0] * u[0] + d[1] * u[1], -d[0] * u[1] + d[1] * u[0]] }).collect();
    let of = |i: usize, f: fn(f64, f64) -> f64| loc.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0);
    let (u0, u1, v0, v1) = (of(0, f64::min), of(0, f64::max), of(1, f64::min), of(1, f64::max));
    let (cols, rows) = ((((u1 - u0) / cell).ceil() as usize).max(1), (((v1 - v0) / cell).ceil() as usize).max(1));
    if cols * rows > 12_000 { return vec![] }
    let mut inside: Vec<bool> = (0..cols * rows).map(|i| within(&loc, u0 + ((i % cols) as f64 + 0.5) * cell, v0 + ((i / cols) as f64 + 0.5) * cell)).collect();
    let total = inside.iter().filter(|i| **i).count();
    let (mut out, mut covered) = (vec![], 0);
    while out.len() < 6 && (covered as f64) < total as f64 * 0.94 {
        let (mut best, mut high) = ([0usize; 5], vec![0usize; cols]);
        for r in 0..rows {
            for c in 0..cols { high[c] = if inside[r * cols + c] { high[c] + 1 } else { 0 } }
            let mut stack: Vec<usize> = vec![];
            for c in 0..=cols {
                let h = if c < cols { high[c] } else { 0 };
                while let Some(&t) = stack.last().filter(|t| high[**t] >= h) {
                    stack.pop();
                    let left = stack.last().map_or(0, |s| s + 1);
                    let area = high[t] * (c - left);
                    if area > best[0] { best = [area, r + 1 - high[t], r, left, c - 1] }
                }
                stack.push(c);
            }
        }
        let [area, r0, r1, c0, c1] = best;
        if area == 0 || ((c1 + 1 - c0).min(r1 + 1 - r0) as f64) * cell < 2.4 { break }
        for r in r0..=r1 { for c in c0..=c1 { inside[r * cols + c] = false; covered += 1 } }
        out.push([u0 + c0 as f64 * cell, u0 + (c1 + 1) as f64 * cell, v0 + r0 as f64 * cell, v0 + (r1 + 1) as f64 * cell]);
    }
    out
}

const DOORS: [S; 7] = [[0.42, 0.12, 0.10], [0.12, 0.19, 0.30], [0.13, 0.13, 0.14], [0.36, 0.22, 0.14], [0.16, 0.27, 0.21], [0.82, 0.81, 0.77], [0.25, 0.36, 0.42]];
const GARAGES: [S; 4] = [[0.36, 0.33, 0.29], [0.55, 0.50, 0.42], [0.30, 0.22, 0.17], [0.42, 0.44, 0.45]];
const SHUTTERS: [S; 5] = [[0.14, 0.15, 0.16], [0.17, 0.23, 0.32], [0.17, 0.27, 0.21], [0.36, 0.14, 0.13], [0.33, 0.30, 0.27]];
const DOOR_W: f64 = 0.91;
impl Build {
    /// Doors, windows and the rest (`planDressing`). `given`: the ring as the map has it, whose first corner is the house's number.
    #[allow(clippy::too_many_arguments)]
    fn dress(&mut self, r: &[P], given: &[P], height: f64, area: f64, rect: Option<S>, s: &Stand, street: Option<P>, garage: Option<Garage>) {
        let (w, base) = (walls(r), s.base);
        let Some(front) = front(&w, street) else { return };
        let (cls, high) = (class(height, area), if rect.is_some() { height * 0.7 } else { height });
        let (floors, hash) = ((high / STOREY).round().max(1.0), house_hash([given[0][0], -given[0][1]]));
        let house = cls == Class::House;
        let shop = matches!(cls, Class::Shop | Class::Block);
        let bays = |len: f64| along(len, 0.9, 0.75, 1.5 + f64::from((hash >> 3) % 5) * 0.22);
        let id = |p: P, z: f64| f64::from((hash & 511) * 8 + (pane_id([p[0], p[1], z]) & 7));
        // two things never share a hole
        let mut taken: Vec<(usize, f64, f64)> = vec![];
        let free = |taken: &[(usize, f64, f64)], i: usize, t: f64, w: f64| !taken.iter().any(|(k, a, b)| *k == i && t + w / 2.0 > a - 0.4 && t - w / 2.0 < b + 0.4);
        // THE HILL: the ground along a wall runs straight between its corners, and nothing opens under it
        let corner = |p: P| r.iter().position(|q| *q == p).map_or(base, |i| s.grounds[i]);
        let hill = |i: usize, t: f64| { let (a, b) = (corner(w[i].a), corner(w[i].b)); a + (b - a) * (t / w[i].len).clamp(0.0, 1.0) };
        let floor = |i: usize, t: f64| ((hill(i, t) - base - 0.12) / STOREY).ceil().max(0.0).min(floors - 1.0);
        if cls != Class::Shed {
            let fw = w[front];
            let planned = garage.filter(|g| g.wall == front);
            let flip = planned.map_or(fw.a[0] + fw.a[1] < fw.b[0] + fw.b[1], |g| g.t > fw.len / 2.0);
            if let Some(g) = planned { taken.push((front, g.t - g.w / 2.0, g.t + g.w / 2.0)) }
            let want = fw.len * if flip { 0.32 } else { 0.68 };
            let mut t = want.max(DOOR_W / 2.0 + 0.4).min(fw.len - DOOR_W / 2.0 - 0.4);
            if house { for (i, x) in bays(fw.len).into_iter().enumerate() { if i == 0 || (x - want).abs() < (t - want).abs() { t = x } } }
            if let Some(g) = planned.filter(|_| !free(&taken, front, t, DOOR_W)) { let (lo, hi) = (g.t - g.w / 2.0, fw.len - g.t - g.w / 2.0); t = if lo > hi { lo / 2.0 } else { fw.len - hi / 2.0 } }
            let door_floor = floor(front, t);
            let sill = base + door_floor * STOREY;
            let lawn = sill.min(hill(front, t));
            let drop = sill - lawn;
            let p = fw.at(t, 0.0);
            self.pane(p, fw.n, [DOOR_W + 0.2, 2.03 + 0.1], sill, 0.035, if house { DOORS[(hash >> 7) as usize % DOORS.len()] } else { [0.36, 0.20, 0.14] }, DOOR, id(p, sill));
            self.note(What::Door, p, fw.n, DOOR_W, [sill, sill + 2.03], [0.0; 2], if house { DOORS[(hash >> 7) as usize % DOORS.len()] } else { [0.36, 0.20, 0.14] });
            taken.push((front, t - DOOR_W / 2.0, t + DOOR_W / 2.0));
            let porch = house && (hash >> 11) % 3 > 0 && high > 2.75 && fw.len > 5.0;
            if porch {
                let wide = if (hash >> 13) % 2 == 1 { 2.4 } else { (fw.len - 0.4).min(3.6) };
                let c = t.max(wide / 2.0).min(fw.len - wide / 2.0);
                let (at, foot) = (|u: f64| fw.at(u, 0.0), sill - (drop + 0.3).max(0.3));
                self.block(at(c), fw.n, wide, [foot, foot + (drop + 0.36).max(0.36)], [-0.02, 1.68], [0.66, 0.64, 0.62], [false, false]);
                self.note(What::Solid, at(c), fw.n, wide, [foot, foot + (drop + 0.36).max(0.36)], [-0.02, 1.68], [0.0; 3]);
                self.block(at(c), fw.n, wide - 0.05, [sill + 2.32, sill + 2.52], [-0.02, 1.58], [0.90, 0.90, 0.87], [false, true]);
                self.block(at(c), fw.n, wide + 0.3, [sill + 2.52, sill + 2.64], [-0.02, 1.68], [0.34, 0.32, 0.31], [false, true]);
                for k in [-1.0, 1.0] { let q = at(c + k * (wide / 2.0 - 0.12)); self.block(q, fw.n, 0.14, [sill + 0.06, sill + 2.32], [1.42, 1.56], [0.92, 0.92, 0.90], [true, false]); self.note(What::Solid, q, fw.n, 0.14, [sill + 0.06, sill + 2.32], [1.42, 1.56], [0.0; 3]) }
            }
            // down to the lawn, a block to a tread
            let step = [0.66, 0.64, 0.61];
            let treads = ((drop - 0.1) / 0.18).ceil().min(17.0) - 1.0;
            for k in 0..treads.max(0.0) as usize {
                let (k, out) = (k as f64, if porch { 1.6 } else { 0.9 } + k as f64 * 0.28 - 0.02);
                self.block(p, fw.n, 1.5, [lawn - 0.3, lawn + drop - (k + 1.0) * 0.18], [out, out + 0.3], step, [out > 0.0, false]);
                self.note(What::Solid, p, fw.n, 1.5, [lawn - 0.3, lawn + drop - (k + 1.0) * 0.18], [out, out + 0.3], step);
            }
            if !porch {
                let (z, d, tint) = if treads > 0.0 { ([lawn - 0.3, lawn + drop - 0.02], [-0.02, 0.9], step) } else { ([sill - 0.36, sill], [-0.02, 0.58], [0.72, 0.70, 0.68]) };
                self.block(p, fw.n, 1.5, z, d, tint, [false; 2]);
                self.note(What::Solid, p, fw.n, 1.5, z, d, tint)
            }
            if house {
                let lt = if t + DOOR_W / 2.0 + 0.32 < fw.len - 0.15 { t + DOOR_W / 2.0 + 0.32 } else { t - DOOR_W / 2.0 - 0.32 };
                let q = fw.at(lt, 0.0);
                self.pane(q, fw.n, [0.15, 0.27], sill + 1.68, 0.13, [0.10; 3], if (hash >> 23) % 3 > 0 { LAMP } else { LAMP + 1.0 }, id(q, sill + 1.68));
                let bt = t + DOOR_W / 2.0 + 0.45;
                if bt < fw.len - 0.3 { self.trim(fw.at(bt, 0.0), fw.n, 0.3, [sill + 1.3, sill + 1.55], 0.05, [0.24, 0.25, 0.28]); taken.push((front, bt - 0.2, bt + 0.2)) }
                if let Some(g) = garage.filter(|g| g.wall < w.len()) {
                    let gw = w[g.wall];
                    let pad = hill(g.wall, g.t - g.w / 2.0).max(hill(g.wall, g.t + g.w / 2.0)) + 0.03;
                    let slab = pad.max(base.min(g.z));
                    let q = gw.at(g.t, 0.0);
                    self.pane(q, gw.n, [g.w + 0.2, 2.13 + 0.1], slab, 0.035, if hash % 3 == 0 { GARAGES[(hash >> 9) as usize % GARAGES.len()] } else { [0.80, 0.79, 0.76] }, GARAGE, id(q, slab));
                    self.note(What::Garage, q, gw.n, g.w, [slab, slab + 2.13], [0.0; 2], if hash % 3 == 0 { GARAGES[(hash >> 9) as usize % GARAGES.len()] } else { [0.80, 0.79, 0.76] });
                    if g.wall != front { taken.push((g.wall, g.t - g.w / 2.0, g.t + g.w / 2.0)) }
                }
            }
            /* ---- windows ---- */
            // the front first, then the longest: which holds what where two would share a wall is settled in this order
            for (i, w) in w.iter().enumerate() {
                for k in 0..floors as usize {
                    let (k, up) = (k as f64, k as f64 * STOREY);
                    let low = k == floor(i, w.len / 2.0);
                    // width, height, sill
                    let (size, store) = if shop && low && (i == front || w.len > 8.0) { ([2.4, 2.7, 0.15], true) } else if house && low && i == front && (hash >> 17) % 3 == 0 { ([1.8, 1.3, 0.95], false) } else { ([0.9, 1.5, 0.9], false) };
                    let [pw, mut ph, mut sill] = size;
                    // it has to fit under the eaves, with some wall over it: the sill comes down, then the glass shrinks
                    let room = high - up;
                    if sill + ph + 0.3 > room { sill = sill.min((room - ph - 0.25).max(0.3)); if sill + ph + 0.25 > room { ph = room - sill - 0.25 } }
                    if ph < 0.6 { continue }
                    let shutters = house && i == front && (hash >> 19) % 2 == 0;
                    let at = if house { bays(w.len) } else { along(w.len, pw, if shop && low { 0.4 } else { 0.6 }, if shop { if low { 0.3 } else { 1.2 } } else { 2.5 }) };
                    for t in at {
                        if t - pw / 2.0 < 0.3 || t + pw / 2.0 > w.len - 0.3 || base + sill + up < hill(i, t) + 0.12 { continue }
                        if (low || (i == front && k == door_floor)) && !free(&taken, i, t, pw) { continue }
                        let (p, z) = (w.at(t, 0.0), base + sill + up);
                        if store {
                            if i == front { self.trim(p, w.n, pw + 0.14, [z - 0.07, z + ph + 0.07], 0.02, [0.26, 0.26, 0.27]) }
                            self.pane(p, w.n, [pw, ph], z, 0.05, [0.13, 0.17, 0.21], 21.0, f64::from(pane_id([p[0], p[1], z])));
                        } else { self.pane(p, w.n, [pw + 0.17, ph + 0.17], z - 0.085, 0.035, [0.10, 0.13, 0.17], WINDOW, id(p, z)) }
                        self.note(What::Window, p, w.n, pw, [z, z + ph], [0.0; 2], [0.0; 3]);
                        if low { taken.push((i, t - pw / 2.0, t + pw / 2.0)) }
                        if shutters && pw < 1.0 { for s in [-1.0, 1.0] {
                            let u = t + s * (pw / 2.0 + 0.29);
                            if u >= 0.25 && u <= w.len - 0.25 { let q = w.at(u, 0.0); self.pane(q, w.n, [0.38, ph], z, 0.035, SHUTTERS[(hash >> 21) as usize % SHUTTERS.len()], SHUTTER, id(q, z)) }
                        } }
                    }
                }
            }
        }
        let fw = w[front];
        if shop && 3.1 < high { for t in along(fw.len, 3.0, 0.4, 0.6) { self.block(fw.at(t, 0.0), fw.n, 3.0, [base + 2.55, base + 2.8], [-0.02, 1.18], [0.50, 0.16, 0.16], [false; 2]) } }
        let (eave, pale) = (base + high, [0.86, 0.86, 0.83]);
        if cls != Class::Block {
            for w in &w { self.trim(w.mid, w.n, w.len, [eave - 0.12, eave], 0.08, pale) }
            // a downpipe at the corner farthest from the street
            let far = street.map_or((front + w.len() / 2) % w.len(), |s| { let d = |i: usize| (w[i].a[0] - s[0]).long(w[i].a[1] - s[1]); (0..w.len()).reduce(|a, b| if d(b) > d(a) { b } else { a }).unwrap_or(0) });
            self.block(w[far].a, w[far].n, 0.075, [hill(far, 0.0), eave], [-0.02, 0.055], pale, [false; 2]);
        }
        if let Some(rect) = rect {
            let c = [0, 1].map(|i| r.iter().map(|p| p[i]).sum::<f64>() / r.len() as f64);
            let yaw = -rect[2].to_radians();
            let n = [yaw.sin(), yaw.cos()];
            let (uy, ux) = rect[2].to_radians().sin_cos();
            if house { let z = base + height * 0.9; self.block([c[0] + ux * rect[0] * 0.25, c[1] + uy * rect[0] * 0.25], n, 0.9, [z, z + 1.8], [-0.02, 0.58], [0.48, 0.33, 0.28], [true, false]) }
        }
        if cls != Class::Shed {
            let i = if w.len() > 1 { (front + 1) % w.len() } else { front };
            let t = (w[i].len * 0.7).max(0.8).min(w[i].len - 0.8);
            let z = hill(i, t);
            self.block(w[i].at(t, 0.0), w[i].n, 0.8, [z, z + 0.9], [0.25, 1.05], [0.60, 0.62, 0.61], [true, false]);
            let t = (w[i].len * 0.25).max(0.4).min(w[i].len - 0.4);
            let z = hill(i, t) + 1.2;
            self.trim(w[i].at(t, 0.0), w[i].n, 0.4, [z, z + 0.5], 0.05, [0.76, 0.76, 0.73]);
        }
    }
    /// one flat piece standing off a wall
    fn trim(&mut self, c: P, n: P, w: f64, [lo, hi]: P, out: f64, tint: S) {
        let at = |u: f64, z: f64| [c[0] - n[1] * u * w / 2.0 + n[0] * out, c[1] + n[0] * u * w / 2.0 + n[1] * out, z];
        self.plain(&[at(-1.0, lo), at(1.0, lo), at(1.0, hi), at(-1.0, hi)], tint);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drives::{floor, Town};
    use piedmont_engine::plan::{Plan, Road, Ways};
    use std::sync::Arc;
    /// `node tools/house-fixtures.mjs` writes what the web game's own files build
    #[test]
    fn the_same_houses_as_the_page() {
        let rows: Vec<Vec<&str>> = include_str!("../tests/fixtures/houses.txt").lines().map(|l| l.split('\t').collect()).collect();
        let mut plan = Plan::read(&serde_json::from_str(&format!("{{\"buildings\":[{}]}}", rows.iter().map(|r| r[0]).collect::<Vec<_>>().join(","))).unwrap());
        plan.roads = Ways::new(vec![Road { line: (-10..80).map(|i| [f64::from(i) * 50.0, 0.0]).collect(), half: 4.0, ..Road::default() }]);
        let town = Town::new(Arc::new(plan));
        let ground = |x: f64, y: f64| Some(40.0 + 0.05 * x - 0.08 * y);
        let sums = |b: &Build| {
            let mut s = [0.0f64; 5];
            for t in b.idx.chunks_exact(3).chain(b.fronts.chunks_exact(3)) {
                let [a, b, c] = [0, 1, 2].map(|k| b.v[t[k] as usize].at.map(f64::from));
                let (u, v) = ([0, 1, 2].map(|k| b[k] - a[k]), [0, 1, 2].map(|k| c[k] - a[k]));
                let area = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]].iter().map(|v| v * v).sum::<f64>().sqrt() / 2.0;
                let mid = |k: usize| area * (a[k] + b[k] + c[k]) / 3.0;
                for (s, v) in s.iter_mut().zip([1.0, area, mid(0), -mid(2), mid(1)]) { *s += v }
            }
            s
        };
        let mut wrong = vec![];
        for (i, r) in rows.iter().enumerate() {
            let (b, h) = (&town.plan.buildings[i], town.house(i));
            let ring: Vec<P> = b.ring.iter().map(|p| [p[0], -p[1]]).collect();
            let garage = h.garage.map(|g| Garage { z: floor(&ring, &g, &ground), ..g });
            let (mut bare, mut whole) = (Build::default(), Build::default());
            bare.building(b, &ground, None, None, Detail::Bare);
            whole.building(b, &ground, h.street, garage, Detail::Whole);
            let (m, w) = (sums(&bare), sums(&whole));
            let d = h.drive.as_ref().map_or([0.0; 4], |d| [d.line.len() as f64, d.line.iter().map(|p| p[0]).sum(), d.line.iter().map(|p| p[1]).sum(), d.half.iter().sum()]);
            let have: Vec<f64> = [f64::from(style_of(b, hash2(ccw(&ring)[0][0], ccw(&ring)[0][1])))].into_iter().chain(m).chain([0, 1, 2, 3, 4].map(|k| w[k] - m[k])).chain(d).collect();
            let want: Vec<f64> = r[1..].iter().map(|v| v.parse().unwrap()).collect();
            // (a corner is kept to some tenths of a millimetre so far from the middle, and a trim is centimetres wide)
            if have.iter().zip(&want).any(|(a, b)| (a - b).abs() > 0.05 + b.abs() * 5e-5) { wrong.push(format!("{i} {}\n  have {have:.2?}\n  want {want:.2?}", b.tag("building"))) }
        }
        assert!(wrong.is_empty(), "{} of {}:\n{}", wrong.len(), rows.len(), wrong.join("\n"));
    }
}
