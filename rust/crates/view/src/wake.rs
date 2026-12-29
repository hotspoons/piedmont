//! What a boat leaves on the water and throws up (`engine::wake`), as the renderer wants it: a strip of triangles along its way, each corner of
//! which says where in the wake it is, and soft dots of spray. The waves and the foam are made of that on the card (shaders/wash.wgsl).
use piedmont_engine::{wake::{Mark, LIFE}, World};
use piedmont_render::{Puff, Wash, Washes};

/// How wide the arms of a wake open, for each metre back: as Kelvin found for whatever goes slowly, and narrower the faster it skims
fn opens(m: &Mark) -> f64 { let fast = m.speed / (9.81 * m.long).sqrt(); 0.354 * (1.3 / fast.max(1.3)) }
fn corner(m: &Mark, now: f64, side: f64) -> Wash {
    let (age, open) = ((now - m.t).max(0.0), opens(m));
    let back = m.speed * age;
    let wide = m.half + (back * open).min(45.0) + 2.0 + 0.12 * back.min(60.0);
    let (r, k) = (m.right, wide * side);
    Wash { at: [m.at[0] + r[0] * k, m.at[1] + r[1] * k].map(|v| v as f32), right: r.map(|v| v as f32), on: [k, age, back, m.speed].map(|v| v as f32), boat: [m.half, m.long, m.power * ((LIFE - age) / 3.0).clamp(0.0, 1.0), open].map(|v| v as f32) }
}
/// all of it, and what the two maps of it are to have in their middle
pub fn washes(w: &World) -> Washes {
    let mut out = vec![];
    // (up to the bow as it is now, which is a little ahead of the last mark)
    let now = w.rider.as_ref().filter(|r| matches!(r.row.motion, piedmont_engine::modes::row::Motion::Boat(_))).map(|r| &r.state);
    for (i, way) in w.wake.ways.iter().enumerate() {
        let mut marks: Vec<Mark> = way.iter().copied().collect();
        if let (Some(s), Some(l), true) = (now, marks.last().copied(), i + 1 == w.wake.ways.len()) {
            let d = l.long * 0.46 * if s.speed < 0.0 { -1.0 } else { 1.0 };
            let at = [s.at[0] + s.yaw.sin() * d, s.at[2] - s.yaw.cos() * d];
            if (at[0] - l.at[0]).hypot(at[1] - l.at[1]) > 0.02 { marks.push(Mark { at, t: w.time, ..l }) }
        }
        for m in marks.windows(2) {
            if m[0].power + m[1].power <= 0.0 { continue }
            for (a, b) in [(-1.0, 0.0), (0.0, 1.0)] {
                let q = [corner(&m[0], w.time, a), corner(&m[0], w.time, b), corner(&m[1], w.time, b), corner(&m[1], w.time, a)];
                out.extend([0, 1, 2, 0, 2, 3].map(|i| q[i]))
            }
        }
    }
    let mid = w.wake.ways.last().and_then(|w| w.back()).map_or([0.0; 2], |m| [m.at[0] + m.right[1] * -14.0, m.at[1] + m.right[0] * 14.0]);
    Washes { corners: out, mid }
}
pub fn spray(w: &World) -> impl Iterator<Item = Puff> + '_ {
    w.wake.drops.iter().map(|d| {
        let k = d.age / d.lives;
        Puff { at: d.at.map(|v| v as f32), size: (d.size * (0.22 + k * 0.7)) as f32, colour: [0.9, 0.95, 0.97], alpha: (0.42 * (k * 8.0).min(1.0) * (1.0 - k).powf(1.2)) as f32, axis: [0.0; 4], own: 0.0, seed: d.seed as f32, more: [0.0; 2] }
    })
}
