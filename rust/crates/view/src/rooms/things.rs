//! The furniture, each piece as a handful of boxes (`interiors/things.ts`), sized to the place it was given and coloured
//! by its own number. A new piece is a new arm here and a rule in furnish.rs that asks for it. A box is in the piece's
//! own frame: across its front from the middle, out from its back, up from the floor.
use crate::building::S;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind { Sofa, Armchair, Rug, LowTable, Telly, Kitchen, Fridge, Dining, Bath, Toilet, Washstand, Bed, Wardrobe, Bookcase, Chest, Plant, FloorLamp, Picture, Shelving, Bench, Bin, Boxes, Rack, Pallet, Counter, Cooler, Gondola, ShelfWall, Rail, RailRound, TableSet, BarCounter, MirrorChair, Seat, Desk, Cabinet }
/// from and to: across, out and up
#[derive(Clone, Copy, Debug)]
pub struct Bit { pub lo: S, pub hi: S, pub tint: S }

const WOODS: [S; 5] = [[0.47, 0.32, 0.20], [0.62, 0.46, 0.30], [0.33, 0.22, 0.15], [0.72, 0.60, 0.44], [0.86, 0.85, 0.82]];
const CLOTHS: [S; 6] = [[0.40, 0.44, 0.50], [0.55, 0.50, 0.43], [0.30, 0.38, 0.34], [0.52, 0.31, 0.26], [0.24, 0.29, 0.40], [0.68, 0.64, 0.57]];
/// what stands on shelves, and hangs on rails
const GOODS: [S; 8] = [[0.72, 0.18, 0.14], [0.88, 0.66, 0.16], [0.18, 0.42, 0.66], [0.22, 0.50, 0.28], [0.86, 0.84, 0.78], [0.80, 0.42, 0.14], [0.42, 0.24, 0.46], [0.14, 0.16, 0.20]];
const BOOKS: [S; 6] = [[0.42, 0.16, 0.13], [0.16, 0.24, 0.36], [0.20, 0.32, 0.22], [0.70, 0.64, 0.52], [0.18, 0.17, 0.17], [0.62, 0.44, 0.18]];
const WEAR: [S; 14] = [CLOTHS[0], CLOTHS[1], CLOTHS[2], CLOTHS[3], CLOTHS[4], CLOTHS[5], GOODS[0], GOODS[1], GOODS[2], GOODS[3], GOODS[4], GOODS[5], GOODS[6], GOODS[7]];
const WHITE: S = [0.88, 0.88, 0.86];
const STEEL: S = [0.62, 0.63, 0.65];
const DARK: S = [0.13, 0.13, 0.14];
const STONE: S = [0.36, 0.35, 0.35];
const CARD: S = [0.66, 0.51, 0.34];
const LEAF: S = [0.18, 0.35, 0.15];
const LINEN: S = [0.90, 0.89, 0.86];
const CHROME: S = [0.75, 0.76, 0.78];
fn shade(c: S, k: f64) -> S { c.map(|v| v * k) }

struct Bits { seed: f64, out: Vec<Bit> }
impl Bits {
    /// a number for each thing that varies, 0 to 1
    fn r(&self, k: f64) -> f64 { let s = (self.seed * 9127.1 + k * 78.233).sin() * 43758.5453; s - s.floor() }
    fn of(&self, l: &[S], k: f64) -> S { l[((self.r(k) * l.len() as f64) as usize).min(l.len() - 1)] }
    fn b(&mut self, u0: f64, u1: f64, v0: f64, v1: f64, z0: f64, z1: f64, tint: S) { if u1 - u0 > 1e-3 && v1 - v0 > 1e-3 && z1 - z0 > 1e-3 { self.out.push(Bit { lo: [u0, v0, z0], hi: [u1, v1, z1], tint }) } }
    fn legs(&mut self, w: f64, v0: f64, v1: f64, top: f64, t: f64, c: S) { for u in [-w / 2.0, w / 2.0 - t] { for v in [v0, v1 - t] { self.b(u, u + t, v, v + t, 0.0, top, c) } } }
    /// `back`: which side of it that is, across and out
    fn chair(&mut self, u: f64, v: f64, back: [i8; 2], c: S) {
        const H: f64 = 0.21;
        self.b(u - H, u + H, v - H, v + H, 0.42, 0.47, c);
        for a in [-H, H - 0.04] { for b in [-H, H - 0.04] { self.b(u + a, u + a + 0.04, v + b, v + b + 0.04, 0.0, 0.42, shade(c, 0.8)) } }
        let side = |k: i8, m: f64| match k { 0 => (m - H, m + H), 1 => (m + H - 0.04, m + H), _ => (m - H, m - H + 0.04) };
        let ((a, b), (e, f)) = (side(back[0], u), side(back[1], v));
        self.b(a, b, e, f, 0.5, 0.9, c)
    }
    /// things side by side on a shelf, of uneven heights and with a gap here and there
    #[allow(clippy::too_many_arguments)]
    fn stock(&mut self, u: [f64; 2], v: [f64; 2], z: f64, room: f64, list: &[S], k: f64, wide: f64, full: f64) {
        let (mut at, mut n) = (u[0], 0.0);
        while at < u[1] - wide * 0.6 && n < 40.0 {
            let w = (u[1] - at).min(wide * (0.6 + 0.8 * self.r(k + n)));
            if self.r(k + n + 50.0) < full { let (h, c) = (room * (0.55 + 0.4 * self.r(k + n + 100.0)), self.of(list, k + n + 150.0)); self.b(at + 0.005, at + w - 0.005, v[0], v[1], z, z + h, c) }
            at += w; n += 1.0;
        }
    }
    fn shelves(&mut self, w: f64, d: f64, h: f64, n: usize, c: S) {
        let q = w / 2.0;
        self.b(-q, -q + 0.03, 0.0, d, 0.0, h, c); self.b(q - 0.03, q, 0.0, d, 0.0, h, c); self.b(-q, q, 0.0, 0.012, 0.0, h, shade(c, 0.85));
        for i in 0..=n { let z = 0.04 + i as f64 * (h - 0.06) / n as f64; self.b(-q + 0.03, q - 0.03, 0.012, d - 0.01, z, z + 0.02, c) }
    }
}
pub fn bits(what: Kind, [w, d, h]: S, seed: f64) -> Vec<Bit> {
    let (mut b, q) = (Bits { seed, out: vec![] }, w / 2.0);
    let (wood, cloth) = (b.of(&WOODS, 1.0), b.of(&CLOTHS, 1.0));
    match what {
        Kind::Sofa => {
            let (c, n, from) = (cloth, if w > 2.0 { 3 } else { 2 }, -q + 0.18);
            let seat = (w - 0.36) / f64::from(n);
            b.b(-q + 0.02, q - 0.02, 0.04, d - 0.03, 0.09, 0.27, shade(c, 0.85)); b.legs(w - 0.1, 0.06, d - 0.06, 0.09, 0.06, DARK);
            b.b(-q + 0.05, q - 0.05, 0.0, 0.2, 0.2, h, c);
            for s in [-q, q - 0.17] { b.b(s, s + 0.17, 0.0, d - 0.02, 0.12, 0.6, c) }
            for i in 0..n { let u = from + f64::from(i) * seat; b.b(u + 0.01, u + seat - 0.01, 0.2, d, 0.27, 0.44, shade(c, 1.08)); b.b(u + 0.02, u + seat - 0.02, 0.18, 0.34, 0.44, h - 0.05, shade(c, 1.04)) }
            let p = b.of(&GOODS, 2.0); b.b(from + 0.02, from + 0.42, 0.34, 0.46, 0.45, 0.8, p)
        }
        Kind::Armchair => {
            let c = cloth;
            b.b(-q, q, 0.02, d - 0.04, 0.1, 0.3, shade(c, 0.85)); b.b(-q + 0.1, q - 0.1, 0.0, 0.2, 0.3, h, c);
            b.b(-q, -q + 0.14, 0.0, d - 0.03, 0.12, 0.6, c); b.b(q - 0.14, q, 0.0, d - 0.03, 0.12, 0.6, c); b.b(-q + 0.15, q - 0.15, 0.2, d, 0.3, 0.45, shade(c, 1.08)); b.legs(w - 0.1, 0.05, d - 0.08, 0.1, 0.05, DARK)
        }
        Kind::Rug => { b.b(-q, q, 0.0, d, 0.003, h, shade(cloth, 0.8)); b.b(-q + 0.12, q - 0.12, 0.12, d - 0.12, h, h + 0.003, cloth) }
        Kind::LowTable => {
            b.b(-q, q, 0.0, d, h - 0.04, h, wood); b.legs(w - 0.08, 0.04, d - 0.04, h - 0.04, 0.05, shade(wood, 0.8)); b.b(-q + 0.06, q - 0.06, 0.06, d - 0.06, 0.12, 0.14, wood);
            let (x, y) = (b.of(&BOOKS, 2.0), b.of(&BOOKS, 3.0)); b.b(-0.2, 0.06, 0.14, 0.34, h, h + 0.03, x); b.b(-0.18, 0.04, 0.16, 0.33, h + 0.03, h + 0.055, y)
        }
        Kind::Telly => {
            b.b(-q, q, 0.0, d, 0.1, 0.48, wood); b.legs(w - 0.1, 0.03, d - 0.03, 0.1, 0.05, DARK);
            for s in [-1.0, 0.0, 1.0] { b.b(s * w / 3.0 - w / 6.0 + 0.01, s * w / 3.0 + w / 6.0 - 0.01, d, d + 0.012, 0.13, 0.45, shade(wood, 1.1)) }
            b.b(-0.18, 0.18, d * 0.3, d * 0.7, 0.48, 0.5, DARK); b.b(-0.03, 0.03, d * 0.45, d * 0.55, 0.5, 0.56, DARK); b.b(-w * 0.42, w * 0.42, d * 0.45, d * 0.55, 0.54, h, [0.04, 0.045, 0.05])
        }
        Kind::Kitchen => {
            let (c, top) = (b.of(&[WHITE, [0.42, 0.50, 0.46], [0.30, 0.36, 0.44], WOODS[1], [0.70, 0.68, 0.63]], 1.0), if b.r(2.0) < 0.5 { STONE } else { WOODS[3] });
            b.b(-q, q, 0.0, d - 0.09, 0.0, 0.1, DARK); b.b(-q, q, 0.0, d - 0.04, 0.1, h - 0.04, shade(c, 0.92)); b.b(-q, q, 0.0, d, h - 0.04, h, top);
            let n = (w / 0.6).round().max(3.0);
            let (s, hob) = (w / n, 1.0 + (b.r(3.0) * (n - 2.0)).floor());
            for i in 0..n as usize {
                let u = -q + i as f64 * s;
                if i as f64 == hob { b.b(u + 0.01, u + s - 0.01, d - 0.04, d - 0.015, 0.14, h - 0.07, STEEL); b.b(u + 0.06, u + s - 0.06, d - 0.015, d, 0.68, 0.71, CHROME); b.b(u + 0.04, u + s - 0.04, 0.08, d - 0.08, h, h + 0.012, DARK) }
                else { b.b(u + 0.01, u + s - 0.01, d - 0.04, d - 0.02, 0.12, h - 0.06, c); b.b(u + s * 0.3, u + s * 0.7, d - 0.02, d - 0.005, h - 0.13, h - 0.115, CHROME) }
            }
            // the sink is at the other end from the hob
            let u = if hob > n / 2.0 { -q + 0.1 } else { q - 0.65 };
            b.b(u, u + 0.55, 0.1, d - 0.12, h - 0.002, h + 0.006, CHROME); b.b(u + 0.26, u + 0.29, 0.06, 0.09, h, h + 0.26, CHROME); b.b(u + 0.26, u + 0.29, 0.06, 0.24, h + 0.24, h + 0.27, CHROME)
        }
        Kind::Fridge => { let c = if b.r(1.0) < 0.5 { WHITE } else { STEEL }; b.b(-q, q, 0.0, d - 0.05, 0.03, h, shade(c, 0.92)); b.b(-q, q, d - 0.05, d, 0.05, h * 0.36, c); b.b(-q, q, d - 0.05, d, h * 0.37, h, c); b.b(q - 0.1, q - 0.07, d, d + 0.03, h * 0.45, h * 0.8, CHROME) }
        Kind::Dining => {
            let s = if b.r(2.0) < 0.6 { wood } else { b.of(&CLOTHS, 3.0) };
            b.b(-q, q, 0.0, d, h - 0.04, h, wood); b.legs(w - 0.1, 0.05, d - 0.05, h - 0.04, 0.06, shade(wood, 0.85));
            for u in [-w / 4.0, w / 4.0] { b.chair(u, -0.1, [0, -1], s); b.chair(u, d + 0.1, [0, 1], s) }
            let p = b.of(&GOODS, 4.0); b.b(-0.1, 0.1, d / 2.0 - 0.1, d / 2.0 + 0.1, h, h + 0.09, p)
        }
        Kind::Bath => {
            b.b(-q, q, 0.0, d, 0.0, h - 0.04, shade(WHITE, 0.96)); b.b(-q, q, 0.0, 0.07, h - 0.04, h, WHITE); b.b(-q, q, d - 0.07, d, h - 0.04, h, WHITE);
            b.b(-q, -q + 0.09, 0.07, d - 0.07, h - 0.04, h, WHITE); b.b(q - 0.09, q, 0.07, d - 0.07, h - 0.04, h, WHITE); b.b(-q + 0.09, q - 0.09, 0.07, d - 0.07, h - 0.04, h - 0.035, shade(WHITE, 0.72));
            b.b(-q + 0.03, -q + 0.07, d / 2.0 - 0.02, d / 2.0 + 0.02, h, h + 0.12, CHROME); b.b(-q + 0.03, -q + 0.17, d / 2.0 - 0.015, d / 2.0 + 0.015, h + 0.1, h + 0.13, CHROME)
        }
        Kind::Toilet => {
            b.b(-q, q, 0.0, 0.17, 0.38, h, WHITE); b.b(-q - 0.01, q + 0.01, 0.0, 0.18, h, h + 0.02, shade(WHITE, 0.95)); b.b(-0.1, 0.1, 0.05, d - 0.18, 0.0, 0.3, shade(WHITE, 0.94));
            b.b(-q + 0.02, q - 0.02, 0.14, d, 0.28, 0.4, WHITE); b.b(-q + 0.01, q - 0.01, 0.16, d, 0.4, 0.43, shade(WHITE, 0.9)); b.b(-0.03, 0.03, 0.17, 0.18, h - 0.1, h - 0.07, CHROME)
        }
        Kind::Washstand => {
            b.b(-q + 0.02, q - 0.02, 0.0, d - 0.03, 0.08, 0.78, wood); b.b(-q, q, 0.0, d, 0.78, 0.84, WHITE); b.b(-0.2, 0.2, 0.1, d - 0.08, 0.84, 0.845, shade(WHITE, 0.72)); b.b(-0.015, 0.015, 0.05, 0.08, 0.84, 1.0, CHROME); b.b(-0.012, 0.012, 0.05, 0.18, 0.98, 1.0, CHROME);
            b.b(-0.006, 0.006, d - 0.035, d - 0.025, 0.12, 0.74, shade(wood, 0.6)); b.b(-q + 0.05, q - 0.05, 0.0, 0.03, 1.1, 1.85, shade(STEEL, 0.9)); b.b(-q + 0.07, q - 0.07, 0.03, 0.032, 1.12, 1.83, [0.7, 0.75, 0.78])
        }
        Kind::Bed => {
            let k = b.of(&CLOTHS, 2.0);
            b.b(-q - 0.04, q + 0.04, 0.0, 0.06, 0.0, h, wood); b.b(-q, q, 0.06, d, 0.12, 0.3, wood); b.legs(w, 0.1, d, 0.12, 0.07, wood); b.b(-q + 0.02, q - 0.02, 0.07, d - 0.02, 0.3, 0.5, LINEN);
            b.b(-q - 0.02, q + 0.02, 0.62, d + 0.01, 0.32, 0.55, k); b.b(-q + 0.1, -0.05, 0.1, 0.5, 0.5, 0.62, WHITE); b.b(0.05, q - 0.1, 0.1, 0.5, 0.5, 0.62, WHITE)
        }
        Kind::Wardrobe => { b.b(-q, q, 0.0, d - 0.02, 0.05, h, shade(wood, 0.9)); b.b(-q + 0.01, -0.005, d - 0.02, d, 0.08, h - 0.03, wood); b.b(0.005, q - 0.01, d - 0.02, d, 0.08, h - 0.03, wood); b.b(-0.05, -0.03, d, d + 0.02, 0.9, 1.1, CHROME); b.b(0.03, 0.05, d, d + 0.02, 0.9, 1.1, CHROME) }
        Kind::Bookcase => { b.shelves(w, d, h, 5, wood); for i in 0..5 { let i = f64::from(i); b.stock([-q + 0.04, q - 0.04], [0.03, d - 0.06], 0.06 + i * (h - 0.06) / 5.0 + 0.02, (h - 0.06) / 5.0 - 0.03, &BOOKS, 10.0 + i * 200.0, 0.06, 0.85) } }
        Kind::Chest => {
            b.b(-q, q, 0.0, d - 0.02, 0.08, h, shade(wood, 0.9)); b.legs(w, 0.0, d - 0.02, 0.08, 0.05, shade(wood, 0.7));
            for i in 0..3 { let z = 0.11 + f64::from(i) * (h - 0.14) / 3.0; b.b(-q + 0.02, q - 0.02, d - 0.02, d, z, z + (h - 0.14) / 3.0 - 0.02, wood); b.b(-0.08, 0.08, d, d + 0.015, z + 0.1, z + 0.115, CHROME) }
            // a lamp on it
            let c = b.of(&GOODS, 2.0); b.b(-q + 0.14, -q + 0.26, d / 2.0 - 0.06, d / 2.0 + 0.06, h, h + 0.24, c); b.b(-q + 0.05, -q + 0.35, d / 2.0 - 0.15, d / 2.0 + 0.15, h + 0.24, h + 0.45, LINEN)
        }
        Kind::Plant => {
            let pot = if b.r(1.0) < 0.5 { [0.62, 0.38, 0.27] } else { WHITE };
            b.b(-0.15, 0.15, q - 0.15, q + 0.15, 0.0, 0.3, pot); b.b(-0.02, 0.02, q - 0.02, q + 0.02, 0.3, h * 0.7, WOODS[2]);
            for i in 0..9 { let i = f64::from(i); let (u, v, z, s) = ((b.r(2.0 + i) - 0.5) * (w - 0.1), q + (b.r(12.0 + i) - 0.5) * (w - 0.1), h * (0.4 + 0.5 * b.r(22.0 + i)), 0.05 + 0.06 * b.r(32.0 + i)); let c = shade(LEAF, 0.8 + 0.5 * b.r(42.0 + i)); b.b(u - s, u + s, v - s, v + s, z, z + 0.04 + s, c) }
        }
        Kind::FloorLamp => { b.b(-0.13, 0.13, q - 0.13, q + 0.13, 0.0, 0.03, DARK); b.b(-0.012, 0.012, q - 0.012, q + 0.012, 0.03, h - 0.28, DARK); b.b(-0.17, 0.17, q - 0.17, q + 0.17, h - 0.3, h, LINEN) }
        Kind::Picture => {
            let (a, c, rim, up, r) = (b.of(&GOODS, 1.0), b.of(&CLOTHS, 2.0), if b.r(3.0) < 0.5 { DARK } else { WOODS[0] }, b.r(4.0), b.r(5.0));
            b.b(-q, q, 0.0, d, 0.0, h, rim); b.b(-q + 0.04, q - 0.04, d, d + 0.004, 0.04, h - 0.04, LINEN); b.b(-q + 0.09, q - 0.09, d + 0.004, d + 0.006, 0.09, h * (0.35 + 0.2 * up), c); b.b(-w * 0.15, w * (0.1 + 0.2 * r), d + 0.006, d + 0.008, h * 0.4, h - 0.12, a)
        }
        Kind::Shelving => { b.shelves(w, d, h, 4, STEEL); for i in 0..4 { let i = f64::from(i); if b.r(5.0 + i) < 0.7 { b.stock([-q + 0.05, q - 0.05], [0.03, d - 0.04], 0.08 + i * (h - 0.06) / 4.0, (h - 0.06) / 4.0 - 0.06, &[CARD, CARD, GOODS[2], DARK, GOODS[4]], 20.0 + i * 200.0, 0.32, 0.6) } } }
        Kind::Bench => {
            let c = WOODS[1];
            b.b(-q, q, 0.0, d, h - 0.06, h, c); b.legs(w, 0.0, d, h - 0.06, 0.08, shade(c, 0.8)); b.b(-q + 0.05, q - 0.05, 0.04, d - 0.04, 0.2, 0.23, c);
            b.b(-q + 0.1, -q + 0.55, 0.1, 0.34, h, h + 0.24, GOODS[0]); b.b(w * 0.15, w * 0.15 + 0.16, d - 0.2, d + 0.02, h, h + 0.14, STEEL); b.stock([-q + 0.1, q - 0.1], [0.08, 0.36], 0.23, 0.35, &[CARD, GOODS[2], DARK], 10.0, 0.34, 0.6)
        }
        Kind::Bin => { let c = b.of(&[[0.15, 0.24, 0.17], [0.14, 0.20, 0.34], [0.20, 0.20, 0.21]], 1.0); b.b(-q + 0.04, q - 0.04, 0.05, d - 0.06, 0.05, h - 0.06, c); b.b(-q, q, 0.0, d, h - 0.08, h, shade(c, 1.2)); b.b(-q, -q + 0.05, 0.0, 0.18, 0.0, 0.18, DARK); b.b(q - 0.05, q, 0.0, 0.18, 0.0, 0.18, DARK) }
        Kind::Boxes => { let t = 0.8 + 0.2 * b.r(1.0); b.b(-q, q, 0.0, d, 0.0, h * 0.5, CARD); b.b(-q + 0.05, w * 0.35, 0.03, d - 0.05, h * 0.5, h * t, shade(CARD, 1.1)); b.b(-q, q, d * 0.45, d * 0.55, h * 0.5, h * 0.5 + 0.004, [0.78, 0.72, 0.58]) }
        Kind::Rack => {
            b.legs(w, 0.0, d, h, 0.09, [0.13, 0.25, 0.48]);
            for i in 0..3 {
                let i = f64::from(i);
                let z = 0.12 + i * (h - 0.2) / 3.0;
                for v in [0.0, d - 0.05] { b.b(-q, q, v, v + 0.05, z, z + 0.1, [0.85, 0.40, 0.10]) }
                b.b(-q + 0.05, q - 0.05, 0.04, d - 0.04, z + 0.1, z + 0.12, WOODS[3]);
                for s in [-1.0, 1.0] { let k = i * 2.0 + s; if b.r(k + 5.0) < 0.75 { let (t, c) = (0.35 + 0.35 * b.r(k + 20.0), b.of(&[CARD, CARD, shade(CARD, 0.85), GOODS[4], GOODS[2]], k + 40.0)); b.b(s * w * 0.24 - 0.5, s * w * 0.24 + 0.5, 0.08, d - 0.08, z + 0.12, z + 0.12 + t, c) } }
            }
        }
        Kind::Pallet => {
            b.b(-q, q, 0.0, d, 0.1, 0.14, WOODS[3]);
            for u in [-q, -0.05, q - 0.1] { b.b(u, u + 0.1, 0.0, d, 0.0, 0.1, WOODS[1]) }
            let (top, less) = (h * (0.5 + 0.5 * b.r(1.0)), 0.15 * b.r(2.0)); b.b(-q + 0.04, -0.01, 0.04, d - 0.04, 0.14, top, CARD); b.b(0.01, q - 0.04, 0.04, d - 0.04, 0.14, top - less, shade(CARD, 0.92))
        }
        Kind::Counter => {
            let (top, p) = (if b.r(2.0) < 0.5 { STONE } else { shade(wood, 0.7) }, b.of(&GOODS, 3.0));
            b.b(-q, q, 0.08, d - 0.05, 0.0, h - 0.05, wood); b.b(-q - 0.03, q + 0.03, 0.0, d, h - 0.05, h, top);
            // the till looks at whoever is behind it
            b.b(-0.17, 0.17, d * 0.5, d * 0.5 + 0.03, h + 0.06, h + 0.32, DARK); b.b(-0.05, 0.05, d * 0.42, d * 0.6, h, h + 0.06, DARK); b.b(w * 0.28, w * 0.28 + 0.2, d * 0.55, d * 0.55 + 0.2, h, h + 0.12, p)
        }
        Kind::Cooler => {
            b.b(-q, q, 0.0, 0.08, 0.0, h, WHITE); b.b(-q, -q + 0.05, 0.0, d, 0.0, h, STEEL); b.b(q - 0.05, q, 0.0, d, 0.0, h, STEEL); b.b(-q, q, 0.0, d, h - 0.14, h, STEEL); b.b(-q, q, 0.0, d, 0.0, 0.22, STEEL); b.b(-q + 0.05, q - 0.05, d - 0.12, d - 0.08, h - 0.17, h - 0.14, WHITE);
            for i in 0..4 { let i = f64::from(i); let z = 0.24 + i * 0.4; b.b(-q + 0.05, q - 0.05, 0.08, d - 0.12, z, z + 0.02, WHITE); b.stock([-q + 0.07, q - 0.07], [0.12, d - 0.16], z + 0.02, 0.32, &GOODS, 10.0 + i * 200.0, 0.17, 0.95) }
        }
        Kind::Gondola => {
            let (n, list) = (((h - 0.14) / 0.36).round(), [1.0, 2.0, 3.0].map(|k| b.of(&GOODS, k)));
            b.b(-q, q, d / 2.0 - 0.02, d / 2.0 + 0.02, 0.0, h, WHITE); b.b(-q, q, 0.0, d, 0.0, 0.14, STEEL);
            for i in 0..n as usize { let z = 0.14 + i as f64 * (h - 0.14) / n; for (v0, v1, k) in [(0.02, d / 2.0 - 0.03, 0.0), (d / 2.0 + 0.03, d - 0.02, 1.0)] { if i > 0 { b.b(-q, q, v0, v1, z, z + 0.02, WHITE) } b.stock([-q + 0.02, q - 0.02], [v0 + 0.02, v1 - 0.02], z + 0.02, (h - 0.14) / n - 0.05, &list, 10.0 + i as f64 * 200.0 + k * 1000.0, 0.2, 0.93) } }
        }
        Kind::ShelfWall => { b.shelves(w, d, h, 5, WHITE); for i in 0..5 { let i = f64::from(i); b.stock([-q + 0.05, q - 0.05], [0.04, d - 0.05], 0.08 + i * (h - 0.06) / 5.0, (h - 0.06) / 5.0 - 0.06, &GOODS, 10.0 + i * 200.0, 0.19, 0.88) } }
        Kind::Rail => {
            b.legs(w, d / 2.0 - 0.02, d / 2.0 + 0.02, h, 0.035, CHROME); b.b(-q, q, d / 2.0 - 0.015, d / 2.0 + 0.015, h - 0.03, h, CHROME);
            let (mut u, mut i) = (-q + 0.08, 0.0);
            while u < q - 0.1 { let (t, low, c) = (0.05 + 0.05 * b.r(10.0 + i), 0.35 * b.r(60.0 + i), b.of(&WEAR, 110.0 + i)); b.b(u, u + t, 0.06, d - 0.06, h - 0.75 - low, h - 0.06, c); u += t + 0.012; i += 1.0 }
        }
        Kind::RailRound => {
            let m = d / 2.0;
            b.b(-0.03, 0.03, m - 0.03, m + 0.03, 0.0, h, CHROME); b.b(-q, q, m - 0.02, m + 0.02, h - 0.03, h, CHROME); b.b(-0.02, 0.02, 0.0, d, h - 0.03, h, CHROME); b.b(-0.3, 0.3, m - 0.3, m + 0.3, 0.0, 0.03, CHROME);
            for i in 0..28 { let (cu, cv) = [(1.0, 0.0), (0.0, 1.0), (-1.0, 0.0), (0.0, -1.0)][i % 4]; let (t, k) = (0.1 + (i / 4) as f64 * 0.075, i as f64); let (u, v, l) = (cu * t, m + cv * t, if cu != 0.0 { [0.028, 0.2] } else { [0.2, 0.028] }); let (low, c) = (0.25 * b.r(40.0 + k), b.of(&WEAR, 10.0 + k)); b.b(u - l[0], u + l[0], v - l[1], v + l[1], h - 0.72 - low, h - 0.05, c) }
        }
        Kind::TableSet => {
            let (s, t, m, p) = (if b.r(2.0) < 0.5 { DARK } else { wood }, 0.42, d / 2.0, b.of(&GOODS, 3.0));
            b.b(-t, t, m - t, m + t, h - 0.035, h, wood); b.b(-0.04, 0.04, m - 0.04, m + 0.04, 0.03, h - 0.035, DARK); b.b(-0.25, 0.25, m - 0.25, m + 0.25, 0.0, 0.03, DARK);
            b.chair(0.0, 0.24, [0, -1], s); b.chair(0.0, d - 0.24, [0, 1], s);
            if w > 1.3 { b.chair(-q + 0.21, m, [-1, 0], s); b.chair(q - 0.21, m, [1, 0], s) }
            b.b(-0.05, 0.05, m - 0.05, m + 0.05, h, h + 0.13, p)
        }
        Kind::BarCounter => {
            b.b(-q, q, 0.0, 0.4, 0.0, 0.95, shade(wood, 0.8)); b.b(-q, q, 0.0, 0.03, 0.95, 2.1, shade(wood, 0.6));
            for z in [1.25, 1.6] { b.b(-q, q, 0.03, 0.24, z, z + 0.03, wood) }
            b.stock([-q + 0.05, q - 0.05], [0.06, 0.16], 1.28, 0.28, &[GOODS[3], GOODS[1], GOODS[5], [0.75, 0.80, 0.78], GOODS[0]], 10.0, 0.11, 0.85); b.stock([-q + 0.05, q - 0.05], [0.06, 0.16], 1.63, 0.28, &[GOODS[3], GOODS[1], GOODS[4], GOODS[7]], 300.0, 0.11, 0.85);
            b.b(-q, q - 0.7, d - 0.62, d - 0.1, 0.0, h - 0.05, wood); b.b(-q - 0.03, q - 0.67, d - 0.68, d, h - 0.05, h, STONE);
            let mut u = -q + 0.4;
            while u < q - 0.9 { b.b(u - 0.17, u + 0.17, d + 0.1, d + 0.44, 0.7, 0.75, DARK); b.b(u - 0.03, u + 0.03, d + 0.24, d + 0.3, 0.03, 0.7, CHROME); b.b(u - 0.18, u + 0.18, d + 0.09, d + 0.45, 0.0, 0.03, CHROME); u += 0.75 }
        }
        Kind::MirrorChair => {
            b.b(-0.42, 0.42, 0.0, 0.03, 0.85, h, DARK); b.b(-0.38, 0.38, 0.03, 0.035, 0.89, h - 0.04, [0.74, 0.79, 0.82]); b.b(-q + 0.05, q - 0.05, 0.0, 0.34, 0.72, 0.77, WHITE);
            b.b(-0.28, 0.28, d - 0.72, d - 0.18, 0.44, 0.56, DARK); b.b(-0.26, 0.26, d - 0.16, d - 0.06, 0.56, 1.05, DARK); b.b(-0.05, 0.05, d - 0.5, d - 0.4, 0.03, 0.44, CHROME); b.b(-0.27, 0.27, d - 0.72, d - 0.18, 0.0, 0.03, CHROME);
            for u in [-0.33, 0.28] { b.b(u, u + 0.05, d - 0.66, d - 0.2, 0.56, 0.72, DARK) }
        }
        Kind::Seat => { b.b(-q + 0.05, q - 0.05, 0.05, d, 0.32, 0.45, cloth); b.b(-q + 0.05, q - 0.05, 0.02, 0.12, 0.45, h, cloth); b.legs(w - 0.08, 0.05, d - 0.02, 0.32, 0.04, DARK) }
        Kind::Desk => {
            let (c, k, v) = (b.of(&[WOODS[3], WHITE, WOODS[1]], 1.0), b.of(&CLOTHS, 2.0), d - 0.72);
            b.b(-q, q, v, d, 0.7, 0.735, c); b.legs(w - 0.04, v + 0.03, d - 0.03, 0.7, 0.05, STEEL); b.b(-q, q, d - 0.03, d, 0.35, h, k); b.b(q - 0.45, q - 0.05, v + 0.05, d - 0.08, 0.05, 0.62, STEEL);
            b.b(-0.28, 0.28, d - 0.26, d - 0.23, 0.84, 1.16, DARK); b.b(-0.1, 0.1, d - 0.32, d - 0.16, 0.735, 0.75, DARK); b.b(-0.02, 0.02, d - 0.25, d - 0.22, 0.75, 0.86, DARK); b.b(-0.22, 0.2, v + 0.14, v + 0.27, 0.735, 0.755, DARK);
            b.b(-0.24, 0.24, v - 0.5, v - 0.04, 0.42, 0.5, DARK); b.b(-0.22, 0.22, v - 0.56, v - 0.5, 0.52, 1.0, DARK); b.b(-0.03, 0.03, v - 0.3, v - 0.24, 0.08, 0.42, STEEL); b.b(-0.26, 0.26, v - 0.3, v - 0.24, 0.03, 0.08, STEEL); b.b(-0.03, 0.03, v - 0.53, v - 0.01, 0.03, 0.08, STEEL)
        }
        Kind::Cabinet => {
            let c = if b.r(1.0) < 0.5 { STEEL } else { WHITE };
            b.b(-q, q, 0.0, d - 0.02, 0.0, h, shade(c, 0.9));
            for u in [-q + 0.01, 0.005] { for i in 0..4 { let z = 0.04 + f64::from(i) * (h - 0.06) / 4.0; b.b(u, u + q - 0.015, d - 0.02, d, z, z + (h - 0.06) / 4.0 - 0.015, c); b.b(u + w / 4.0 - 0.07, u + w / 4.0 + 0.05, d, d + 0.012, z + 0.16, z + 0.175, DARK) } }
        }
    }
    b.out
}
