//! The air traffic, heard (`fly` in `game/audio/worldsounds.ts`): of jets, propellers and rotors one each, the one that is heard best. A
//! sound needs its time from up there: each is heard from where it was when what one hears now left it, so an airliner is louder and
//! lower behind itself, and one 6 km up is 17 seconds ahead of its noise.
use crate::sfx::{At, Hand, Loops, Sfx};
use piedmont_core::Long;
use piedmont_engine::flights::{kinds::{Kind, Sort}, Shown};

const SOUND: f64 = 343.0;
/// a loop for each, and within how many m of it it is as loud as it gets
pub const OVER: [(&str, f64); 3] = [("plane.over.loop", 420.0), ("prop.over.loop", 130.0), ("heli.over.loop", 190.0)];
/// so many times that far off it is not heard any more
const FAR: f64 = 14.0;
/// times as loud as the web game has them: there an airliner 900 m up is 5 dB under an ordinary street by day
const LOUD: f64 = 2.0;
fn over(k: &Kind) -> Option<usize> { if k.rotor.is_some() { Some(2) } else if k.jet() { Some(0) } else if k.sort == Sort::Glider { None } else { Some(1) } }
fn apart(a: At, b: At) -> f64 { (a[0] - b[0]).long(a[1] - b[1]).long(a[2] - b[2]) }

/// Where it was when it made what is heard now, and how far off that is. (It flies straight for as long, near enough; and nothing here
/// flies as fast as its sound, so that every look back is nearer to it than the one before.)
pub fn then(at: At, vel: At, ear: At) -> (At, f64) {
    let v = apart(vel, [0.0; 3]);
    let k = if v > 0.8 * SOUND { 0.8 * SOUND / v } else { 1.0 };
    // |rel - vel t| = SOUND t
    let (rel, vel) = ([0, 1, 2].map(|i| at[i] - ear[i]), vel.map(|c| c * k));
    let dot = |a: At, b: At| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let (a, b, c) = (SOUND * SOUND - dot(vel, vel), dot(rel, vel), dot(rel, rel));
    let t = ((b * b + a * c).sqrt() - b) / a;
    ([0, 1, 2].map(|i| at[i] - vel[i] * t), SOUND * t)
}

#[derive(Default)]
struct Voice { who: String, loop_: Option<Hand>, level: f64, at: At, rate: f64 }
#[derive(Default)]
pub struct Overhead { voices: [Voice; 3] }
impl Overhead {
    pub fn tick<'a>(&mut self, s: &mut Sfx, dt: f64, all: impl Iterator<Item = &'a Shown>, ear: At) {
        // of each kind the best, and the one that is heard already
        let mut best: [Option<(&Shown, At, f64)>; 3] = [None; 3];
        let mut held = best;
        for c in all {
            let Some(k) = over(&c.kind).filter(|_| !c.ground && c.show >= 0.05) else { continue };
            let reach = OVER[k].1 * FAR;
            // (its sound is never more than five times as far off as it is, nor less than half)
            if apart(c.at, ear) > reach * 2.0 { continue }
            let (p, d) = then(c.at, c.vel, ear);
            if d >= reach { continue }
            if c.id == self.voices[k].who { held[k] = Some((c, p, d)) }
            if best[k].is_none_or(|b| d < b.2) { best[k] = Some((c, p, d)) }
        }
        for (k, v) in self.voices.iter_mut().enumerate() {
            // (it stays with one until another is a good deal nearer, and lets it fade before it goes over)
            let keeps = held[k].filter(|h| best[k].is_none_or(|b| b.2 > h.2 * 0.7));
            if keeps.is_none() && v.level < 0.02 { if let Some(b) = best[k] { v.who.clone_from(&b.0.id); held[k] = Some(b) } }
            let on = keeps.or(held[k].filter(|_| keeps.is_none() && v.level < 0.02));
            if let Some((c, p, d)) = held[k] {
                let near = -[0, 1, 2].iter().map(|i| (p[*i] - ear[*i]) * c.vel[*i]).sum::<f64>() / d.max(1.0);
                (v.at, v.rate) = (p, 1.0 / (1.0 - (near / SOUND).clamp(-0.5, 0.5)));
            }
            let want = on.map_or(0.0, |(c, _, d)| c.show * (FAR * (1.0 - d / (OVER[k].1 * FAR))).min(1.0));
            v.level += (want - v.level) * (1.0 - (-dt / 0.5).exp());
            if v.level < 1e-3 && want == 0.0 { v.level = 0.0 }
            if v.level == 0.0 && v.loop_.is_none() { continue }
            let h = *v.loop_.get_or_insert_with(|| s.round(OVER[k].0, None, Loops { near: OVER[k].1, linger: 6.0, ease: 0.1, over: LOUD, ..Loops::default() }));
            s.set(h, v.level, Some(v.at), v.rate, None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn it_is_heard_from_where_it_was() {
        // flying by at 100 m/s, 1000 m up: whatever left it there came here in just that time
        for x in [-6000.0, -500.0, 0.0, 500.0, 6000.0] {
            let (p, d) = then([x, 1000.0, 0.0], [100.0, 0.0, 0.0], [0.0; 3]);
            let t = (x - p[0]) / 100.0;
            assert!((apart(p, [0.0; 3]) - d).abs() < 1e-6 && (d / SOUND - t).abs() < 1e-9 && t > 0.0, "{x}: {p:?} {d}")
        }
        // and over head means long gone by: right over one it is heard 300 m back
        assert!(then([0.0, 1000.0, 0.0], [100.0, 0.0, 0.0], [0.0; 3]).0[0] < -290.0);
        assert!(then([1000.0, 0.0, 0.0], [900.0, 0.0, 0.0], [0.0; 3]).1.is_finite());
    }
}
