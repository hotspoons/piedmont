//! The example of docs/dev/makers.md: a house of plain boxes, for whoever wants to see how little it takes. The same is to
//! be written as a WebAssembly module and in TypeScript, and to answer the same.
use crate::{Ask, Block, Corner, Detail, Door, Inner, Inside, Made, Maker, Making, Opens, Room, Solid, PLAIN};

/// A red box in the middle of where the building is, 6 m each way, with one room and a door to the south.
pub struct Boxes;
/// its colour outside, and inside
pub const RED: [u8; 4] = [201, 7, 9, 255];
pub const PALE: [u8; 4] = [225, 215, 190, 255];
const HALF: f64 = 3.0;
const HIGH: f64 = 3.2;
/// half its door's width, and its height
const DOOR: [f64; 2] = [0.6, 2.2];

/// four corners, against the clock as one looks at them
fn face(p: [[f64; 3]; 4], tint: [u8; 4]) -> [Corner; 4] {
    let (a, b) = ([0, 1, 2].map(|i| p[1][i] - p[0][i]), [0, 1, 2].map(|i| p[3][i] - p[0][i]));
    let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]].map(|v| if v.abs() < 1e-6 { 0 } else { i16::MAX * v.signum() as i16 });
    p.map(|at| Corner { at: at.map(|v| v as f32), n: [n[0], n[1], n[2], 0], tint, wall: [0.0; 4], kind: [PLAIN, 0.0, 0.0, 0.0], hill: [0.0; 2] })
}
/// a wall from `a` to `b` (x, z), seen from the side that has `a` on its left
fn wall(a: [f64; 2], b: [f64; 2], [lo, hi]: [f64; 2], tint: [u8; 4]) -> [Corner; 4] { face([[a[0], lo, a[1]], [b[0], lo, b[1]], [b[0], hi, b[1]], [a[0], hi, a[1]]], tint) }
fn triangles(f: &[[Corner; 4]]) -> Vec<Corner> { f.iter().flat_map(|f| [0, 1, 2, 0, 2, 3].map(|i| f[i])).collect() }

impl Maker for Boxes {
    fn make<'a>(&'a self, ask: &'a Ask<'a>, _: Inner<'a>, out: &'a mut Made) -> Making<'a> {
        Box::pin(async move {
            let [x, z] = ask.facts.mid;
            let at = |x, z| ask.near.ground.at(x, z);
            // (it stands on the higher ground of its middle and its door, and its walls go down into the rest)
            let floor = at(x, z).ok_or("no ground there")?.max(at(x, z + HALF + 0.5).unwrap_or(f64::MIN)) + 0.05;
            let (foot, top) = (floor - 2.0, floor + HIGH);
            let [nw, ne, se, sw] = [[x - HALF, z - HALF], [x + HALF, z - HALF], [x + HALF, z + HALF], [x - HALF, z + HALF]];
            let [left, right] = [[x - DOOR[0], z + HALF], [x + DOOR[0], z + HALF]];
            let flat = |y: f64, tint| face([[sw[0], y, sw[1]], [se[0], y, se[1]], [ne[0], y, ne[1]], [nw[0], y, nw[1]]], tint);
            let rest = [wall(se, ne, [foot, top], RED), wall(ne, nw, [foot, top], RED), wall(nw, sw, [foot, top], RED), flat(top, RED)];
            for f in std::iter::once(&wall(sw, se, [foot, top], RED)).chain(&rest) {
                let first = out.corners.len() as u32;
                out.corners.extend(f);
                out.plain.extend([0, 1, 2, 0, 2, 3].map(|i| first + i));
            }
            if ask.detail != Detail::Inside { return Ok(()) }
            // once more with its doorway open
            let mut show = triangles(&[wall(sw, left, [foot, top], RED), wall(right, se, [foot, top], RED), wall(left, right, [foot, floor], RED), wall(left, right, [floor + DOOR[1], top], RED)]);
            show.extend(triangles(&rest));
            let up = [floor, top - 0.1];
            let mut lid = flat(up[1], PALE);
            lid.reverse();
            for c in &mut lid { c.n[1] = -i16::MAX }
            let faces = triangles(&[flat(floor, PALE), lid, wall(ne, se, up, PALE), wall(nw, ne, up, PALE), wall(sw, nw, up, PALE), wall(left, sw, up, PALE), wall(se, right, up, PALE), wall(right, left, [floor + DOOR[1], up[1]], PALE)]);
            let solid = |p: [f64; 3], half: [f64; 3]| Solid::Box { at: p.map(|v| v as f32), turn: 0.0, half: half.map(|v| v as f32) };
            let (mid, tall, side) = (floor + HIGH / 2.0, HIGH / 2.0, (HALF - DOOR[0]) / 2.0);
            out.inside = Some(Box::new(Inside {
                plain: show.len(), show, faces, leaves: vec![vec![]],
                // (a table)
                things: vec![Block { m: [1.2, 0.0, 0.0, 0.0, 0.0, 0.8, 0.0, 0.0, 0.0, 0.0, 0.8, 0.0, x as f32, floor as f32 + 0.4, z as f32 - 1.5, 1.0], tint: [0.3, 0.18, 0.08, 1.0] }],
                doors: vec![Door { kind: Opens::Hinge, at: [x, floor, z + HALF], out: [0.0, 1.0], wide: 2.0 * DOOR[0], high: DOOR[1], garage: false, room: 0 }],
                rooms: vec![Room { ring: vec![nw, ne, se, sw], holes: vec![], floor, ceiling: up[1], level: 0 }],
                solids: vec![
                    solid([x, mid, z - HALF], [HALF, tall, 0.05]), solid([x - HALF, mid, z], [0.05, tall, HALF]), solid([x + HALF, mid, z], [0.05, tall, HALF]),
                    solid([x - DOOR[0] - side, mid, z + HALF], [side, tall, 0.05]), solid([x + DOOR[0] + side, mid, z + HALF], [side, tall, 0.05]),
                    solid([x, floor + 0.4, z - 1.5], [0.6, 0.4, 0.4]),
                ],
                floors: vec![solid([x, floor - 0.1, z], [HALF, 0.1, HALF])],
                ..Inside::default()
            }));
            Ok(())
        })
    }
}
