//! The few buildings that somebody is close enough to walk into: their walls again with the doorways open, their doors,
//! and the rooms behind them. The piece of the map keeps its place on the card for the building it had; its corners are
//! nothing while this is drawn in its stead, and are written back when it is shut.
use super::*;

/// a door's leaf, or half of one, or one section; `kind`: 0 on hinges, 1 slides, 2 goes up in sections. `part`: which half, -1 or 1, or how high a section's middle is, m. `at`: the middle of the sill, `out`: the way out of the wall, x and z; `size`: of the whole door; `head`: m of room over it
#[derive(Clone, Debug)]
pub struct Leaf { pub v: Vec<House>, pub kind: u8, pub part: f32, pub at: [f32; 3], pub out: [f32; 2], pub size: [f32; 2], pub head: f32 }
/// All of these are triangles, corner by corner. `show`: what is seen from the street, the first `plain` of it as a house is painted and the rest as a front; `leaves`: of each door; `lamps`: with the storey each is on; `whole`: its corners as the piece has them.
#[derive(Clone, Debug)]
pub struct Inner { pub show: Vec<House>, pub plain: u32, pub rooms: Vec<House>, pub leaves: Vec<Vec<Leaf>>, pub things: Vec<Block>, pub lamps: Vec<(usize, Lamp)>, pub round: ([f32; 3], f32), pub whole: Vec<House> }

type Id = [u64; 2];
#[derive(Clone)]
pub(super) struct In { key: (u32, u32), whole: Arc<Vec<House>>, leaves: Arc<Vec<Vec<Leaf>>>, lamps: Arc<Vec<(usize, Lamp)>>, pub round: ([f32; 3], f32), show: (wgpu::Buffer, u32, u32), rooms: (wgpu::Buffer, u32), things: (wgpu::Buffer, u32), leaf: (wgpu::Buffer, u32), t: Vec<f64>, /** the storey somebody is on */ within: Option<usize>, pub weight: u64 }
impl In {
    /// can anybody see into it?
    pub fn seen(&self) -> bool { self.within.is_some() || self.t.iter().any(|t| *t > 0.0) }
    fn storey(&self) -> impl Iterator<Item = Lamp> + '_ { let on = self.within.or(self.t.iter().any(|t| *t > 0.0).then_some(0)); self.lamps.iter().filter(move |l| Some(l.0) == on).map(|l| l.1) }
}
fn turned([x, y, z]: [f32; 3], [a, b, c]: [f32; 3], by: f32) -> [f32; 3] {
    let (s, k) = by.sin_cos();
    let d = (a * x + b * y + c * z) * (1.0 - k);
    [x * k + (b * z - c * y) * s + a * d, y * k + (c * x - a * z) * s + b * d, z * k + (a * y - b * x) * s + c * d]
}
/// a leaf's corners with the door open so far (`Interiors.place`)
fn hung(l: &Leaf, open: f64, out: &mut Vec<House>) {
    let raw = open as f32;
    let (t, [w, h], n) = (raw * raw * (3.0 - 2.0 * raw), l.size, l.out);
    // along the wall, as the halves are numbered
    let a = [n[1], -n[0]];
    // about which place, which way round, how far, and then where to
    let (about, axis, by, to) = match l.kind {
        0 => { let u = -w / 2.0 + 0.03; ([l.at[0] + a[0] * u, 0.0, l.at[2] + a[1] * u], [0.0, 1.0, 0.0], t * 1.5, [0.0; 3]) }
        1 => { let (s, back) = (l.part * (w / 2.0 - 0.05) * t, (raw * 8.0).min(1.0) * 0.07); ([0.0; 3], [0.0, 1.0, 0.0], 0.0, [a[0] * s - n[0] * back, 0.0, a[1] * s - n[1] * back]) }
        _ => {
            // up its track, round the bend at the head, and back under the ceiling
            let s = l.part + t * (h + 0.12);
            let over = s - h;
            let bend = (over / 0.36).clamp(0.0, 1.0) * std::f32::consts::FRAC_PI_2;
            let up = if over <= 0.0 { s } else { h + l.head * bend.sin() } - l.part;
            let back = (t * 10.0).min(1.0) * 0.06 + if over <= 0.0 { 0.0 } else if over < 0.36 { 0.24 * (1.0 - bend.cos()) } else { 0.24 + over - 0.36 };
            ([l.at[0], l.at[1] + l.part, l.at[2]], [a[0], 0.0, a[1]], -bend, [-n[0] * back, up, -n[1] * back])
        }
    };
    out.extend(l.v.iter().map(|v| {
        let p = turned([0, 1, 2].map(|i| v.at[i] - about[i]), axis, by);
        let m = turned([0, 1, 2].map(|i| f32::from(v.n[i]) / 32767.0), axis, by);
        House { at: [0, 1, 2].map(|i| p[i] + about[i] + to[i]), n: way(m), ..*v }
    }));
}
impl Up {
    /// a building's corners are nothing, or what they were
    fn hide(&self, g: &Gpu, id: Id, whole: &[House], gone: bool) -> Option<[u32; 2]> {
        let (Some((_, [a, b])), Some((v, ..))) = (self.stood.iter().find(|s| s.0 == id), &self.houses) else { return None };
        if (b - a) as usize != whole.len() { return None }
        let one = core::mem::size_of::<House>();
        if gone { g.queue.write_buffer(v, u64::from(*a) * one as u64, &vec![0; whole.len() * one]) } else { g.queue.write_buffer(v, u64::from(*a) * one as u64, bytes(whole)) }
        Some([*a, *b])
    }
}
impl Scene {
    /// The building is drawn hollow from now on. False: the piece it is on has another one there.
    pub fn open(&mut self, g: &Gpu, id: Id, key: (u32, u32), n: &Inner) -> bool {
        self.shut(g, id);
        let Some(of) = self.pieces.get(&key).and_then(|u| u.hide(g, id, &n.whole, true)) else { return false };
        let buffer = |b: &[u8]| { let to = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("inner"), size: (b.len() as u64).max(16), usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false }); if !b.is_empty() { g.queue.write_buffer(&to, 0, b) } to };
        let mut leaf = vec![];
        for l in n.leaves.iter().flatten() { hung(l, 0.0, &mut leaf) }
        let all = [bytes(&n.show), bytes(&n.rooms), bytes(&n.things), bytes(&leaf)];
        if let Some(t) = &mut self.tracer { t.open(g, id, key, of, n, &leaf) }
        self.inners.insert(id, In {
            key, whole: Arc::new(n.whole.clone()), leaves: Arc::new(n.leaves.clone()), lamps: Arc::new(n.lamps.clone()), round: n.round, t: vec![0.0; n.leaves.len()], within: None, weight: all.iter().map(|b| b.len() as u64).sum(),
            show: (buffer(all[0]), n.plain, n.show.len() as u32), rooms: (buffer(all[1]), n.rooms.len() as u32), things: (buffer(all[2]), n.things.len() as u32), leaf: (buffer(all[3]), leaf.len() as u32),
        });
        true
    }
    /// and as the piece has it
    pub fn shut(&mut self, g: &Gpu, id: Id) { if let Some(i) = self.inners.remove(&id) { if let Some(u) = self.pieces.get(&i.key) { u.hide(g, id, &i.whole, false); } if let Some(t) = &mut self.tracer { t.shut(id, &i.whole) } } }
    /// those that are open
    pub fn opened(&self) -> impl Iterator<Item = Id> + '_ { self.inners.keys().copied() }
    /// `t`: how far each of its doors is open; `within`: the storey somebody is on
    pub fn swing(&mut self, g: &Gpu, id: Id, t: &[f64], within: Option<usize>) {
        let Some(i) = self.inners.get_mut(&id) else { return };
        i.within = within;
        if i.t == t { return }
        i.t = t.to_vec();
        let mut leaf = Vec::with_capacity(i.leaf.1 as usize);
        for (ls, t) in i.leaves.iter().zip(t) { for l in ls { hung(l, *t, &mut leaf) } }
        if leaf.len() == i.leaf.1 as usize { g.queue.write_buffer(&i.leaf.0, 0, bytes(&leaf)) }
        if let Some(t) = &mut self.tracer { t.swing(g, id, &leaf) }
    }
    /// a piece came that has a building that is open
    pub(super) fn again(&mut self, g: &Gpu, key: (u32, u32)) {
        let (up, tracer) = (&self.pieces[&key], &mut self.tracer);
        self.inners.retain(|id, i| {
            if i.key != key { return true }
            let of = up.hide(g, *id, &i.whole, true);
            if let Some(t) = tracer { match of { Some(of) => t.again(*id, of), None => t.shut(*id, &[]) } }
            of.is_some()
        })
    }
    pub(super) fn room_lamps(&self) -> Vec<Lamp> { self.inners.values().flat_map(In::storey).collect() }
    /// what keeps the sun and the grass out of them
    pub(super) fn walls<'a>(all: &'a BTreeMap<Id, In>, holds: impl Fn(([f32; 3], f32)) -> bool + 'a) -> impl Iterator<Item = (&'a wgpu::Buffer, u32)> + 'a { all.values().filter(move |i| holds(i.round)).flat_map(|i| [(&i.show.0, i.show.2), (&i.leaf.0, i.leaf.1), (&i.rooms.0, if i.seen() { i.rooms.1 } else { 0 })]).filter(|b| b.1 > 0) }
    pub(super) fn inside(&self, r: &mut wgpu::RenderPass, sight: &[f32; 16]) -> [u32; 2] {
        let mut sum = [0; 2];
        let all: Vec<&In> = self.inners.values().filter(|i| in_view(sight, i.round)).collect();
        let mut draw = |r: &mut wgpu::RenderPass, b: &wgpu::Buffer, part: std::ops::Range<u32>| if !part.is_empty() { r.set_vertex_buffer(0, b.slice(..)); sum[0] += part.len() as u32 / 3; sum[1] += 1; r.draw(part, 0..1) };
        r.set_pipeline(&self.house);
        r.set_bind_group(1, &self.names.2, &[]);
        for i in &all { draw(r, &i.show.0, 0..i.show.1); draw(r, &i.leaf.0, 0..i.leaf.1); if i.seen() { draw(r, &i.rooms.0, 0..i.rooms.1) } }
        r.set_pipeline(&self.front);
        for i in &all { draw(r, &i.show.0, i.show.1..i.show.2) }
        r.set_pipeline(&self.stuff);
        for i in all.iter().filter(|i| i.seen() && i.things.1 > 0) { r.set_vertex_buffer(0, i.things.0.slice(..)); r.draw(0..36, 0..i.things.1); sum[0] += i.things.1 * 12; sum[1] += 1 }
        sum
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    /// a metre of a door in a wall that looks south
    fn leaf(kind: u8, part: f32) -> Leaf {
        let v = |x: f32, y: f32| House { at: [x, y, 0.0], n: way([0.0, 0.0, 1.0]), tint: [0; 4], wall: [0.0; 4], kind: [0.0; 4], hill: [0.0; 2] };
        Leaf { v: vec![v(-0.5, 0.0), v(0.5, 0.0), v(0.5, 2.0)], kind, part, at: [0.0; 3], out: [0.0, 1.0], size: [1.0, 2.0], head: 0.2 }
    }
    #[test]
    fn doors_open_inwards_aside_and_up() {
        let at = |l: &Leaf, t: f64| { let mut v = vec![]; hung(l, t, &mut v); v };
        for l in [leaf(0, 0.0), leaf(1, 1.0), leaf(2, 0.3)] { for (a, b) in at(&l, 0.0).iter().zip(&l.v) { for i in 0..3 { assert!((a.at[i] - b.at[i]).abs() < 1e-5) } } }
        // on its hinges: nothing of it comes out, and its far edge is a door's width in
        let v = at(&leaf(0, 0.0), 1.0);
        assert!(v.iter().all(|v| v.at[2] < 0.04) && v.iter().any(|v| v.at[2] < -0.9), "{v:?}");
        // aside: half its width and no higher
        let v = at(&leaf(1, 1.0), 1.0);
        assert!((v[0].at[0] + 0.5).abs() > 0.4 && v[0].at[1] == 0.0);
        // up: all of it over the head of the door and behind the wall
        let v = at(&leaf(2, 0.3), 1.0);
        assert!(v.iter().all(|v| v.at[2] < 1e-3), "{v:?}");
    }
}
