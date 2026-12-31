//! The ground, the roads and the houses of a map as the renderer's pieces, made as the engine's tiles come and go.
use piedmont_core::Long;
use image::{imageops::thumbnail, RgbaImage};
use piedmont_engine::plan::{from_ring, strip, within, Crop, FRONT, PAVED};
use piedmont_engine::{doors::{self, Home, Want}, bridge::{shape, Deck}, bridgework::{cast, rail, Face, Rail}, lots, parked, part::{Part as Laid, Poi}, files::{breath, doing, Files, Work}, outer::Id, plan::{Building, Plan, Zone}, site::{Key, Site, Tile}, solid::foot, stand::Post, water::Wet};
use piedmont_engine::{green::{self, Green}, night::Town as Town_};
use crate::{bare::Bare, building::{ccw, footing, hash2, storeys, style_of, DECK}, far::{Fars, Shape}, rooms, shops::Row, signs::{Host, Logos}, drives::Town, house::{Build, Detail}, street::Streets, trees::{self, Grove}};
use crate::makers::{kind, near};
use piedmont_core::terrain::rim;
use piedmont_make::{Ask, Layer, Table};
use piedmont_render::{way, Corner, Foot, Form, Gpu, Level, Band, Noise, Part, Inner, Photo, Piece, Plant, Scene};
use std::{collections::{BTreeMap, BTreeSet}, sync::Arc};

/// how many pieces are asked for before the first of them is there
const AHEAD: usize = 12;
/// m: what grows here is made before a piece that is further off
const SOON: f64 = 300.0;
/// a piece that was made, and of which tile; or something that grows here
pub enum Made { Piece { of: Arc<Tile>, piece: Box<Piece> }, /** by the time its turn came it was far behind */ Left(Key, bool), Plant(Box<Plant>), /** a tile of the far ground: its shape and its photograph's name, and then all of it */ Land(Id, f64, Result<(Shape, Option<String>), String>), Far(Id, Shape, Photo, bool), Bark(usize, Vec<u8>), /** the map's logos, and the sheet they are on */ Logos(Option<Box<Logos>>), Brands(Photo), Noise(Box<Noise>), /** what towns leave of the stars, and the Milky Way */ Night(Option<Town_>), /** when it is green here */ Green(Option<Green>), Band(Box<Band>), /** a building's rooms, none where there is no way in, and what lay round it */ Home(doors::Id, Key, Arc<Town>, Option<(Arc<Home>, Box<Inner>)>) }
/// `files` answers under the map's `web` directory, as the engine's do
pub struct Dress {
    /// who makes what
    makers: Arc<Table>,
    files: Box<dyn Files<Made>>, asked: BTreeSet<(Key, bool)>, have: BTreeMap<Key, bool>, town: Option<Arc<Town>>, day: f64, /** when it is green here was asked for */ green: bool, /** what grows here, and how much of it is being made */ grove: Option<Arc<Grove>>, /** none: nobody has said yet whether there are any */ logos: Option<Option<Arc<Logos>>>, growing: usize, /** the noise clouds are cut from was asked for */ cut: bool, /** and is there */ sky: bool, /** so were the towns' light, and the Milky Way */ night: [bool; 2], pub at_once: usize, /** m: how high over the ground whoever looks is */ pub up: f64, /** made before all others, near or not */ pub need: Vec<Key>, far: Fars, /** buildings whose rooms are being made, and the town of the last on a large map */ homes: BTreeSet<doors::Id>, round: Option<(Key, Arc<Town>)> }
impl Dress {
    /// `day`: of the year, for what is on the trees; `at_once`: how many pieces go to the card in one picture
    pub fn new(files: Box<dyn Files<Made>>, day: f64, at_once: usize) -> Self { Dress { makers: Arc::new(crate::built_in()), files, asked: BTreeSet::new(), have: BTreeMap::new(), town: None, day, green: false, grove: None, logos: None, growing: 0, cut: false, sky: false, night: [false; 2], at_once, up: 0.0, need: vec![], far: Fars::default(), homes: BTreeSet::new(), round: None } }
    /// with what others make in it (`World::makers`), and not the engine's own things alone
    pub fn with(self, theirs: &Table) -> Self { Dress { makers: Arc::new(crate::makers::below(theirs)), ..self } }
    /// Brings what is on the card in line with the tiles there are; `all`: waits until it is, where one can wait.
    pub fn sync(&mut self, g: &Gpu, scene: &mut Scene, site: Option<&mut Site>, all: bool) {
        let Some(site) = site else { return };
        // (a large map's towns are read a piece at a time, and each tile makes its own out of what lies round it)
        if site.pieces() { self.town = None } else if self.town.as_ref().is_none_or(|t| !Arc::ptr_eq(&t.plan, &site.plan)) { self.town = Some(Arc::new(Town::new(site.plan.clone()))) }
        // (one that went and came again between two pictures is another one: it knows nothing of what stands on it)
        let Site { tiles, drawn, .. } = site;
        drawn.retain(|k, _| tiles.contains_key(k));
        self.have.retain(|k, fine| tiles.get(k).is_some_and(|t| t.fine != *fine || drawn.get(k).is_some_and(|d| Arc::ptr_eq(d, t))));
        scene.keep(|k| tiles.contains_key(&k));
        let [x, z] = site.last();
        for k in scene.from(site.outer.finest(), [x, z, self.up]) { self.have.remove(&k); }
        for k in scene.stale() { self.have.remove(&k); }
        // (what is on the trees goes by it)
        if !std::mem::replace(&mut self.green, true) { let lat = site.place[1]; self.growing += 1; self.files.want(Work::new(Some("greenness.json".into()), move |b| async move { Made::Green(b.ok().and_then(|b| Green::read(&b, lat))) }).first()) }
        if self.grove.is_none() {
            let w = Arc::new(Grove::of(site.place));
            for (i, b) in w.barks().iter().enumerate() { let b = *b; self.growing += 1; self.files.want(Work::new(None, move |_| async move { doing("bark"); Made::Bark(i, trees::sheet::bark(b).await) }).off(SOON)) }
            self.grove = Some(w);
            self.growing += 1;
            self.files.want(Work::new(Some("logos.json".into()), |b| async move { Made::Logos(b.ok().and_then(|b| Logos::read(&b)).map(Box::new)) }).first());
        }
        // (when what is seen first is there: the ground matters more than the sky)
        if !self.cut && (all || self.need.is_empty() && !self.have.is_empty()) { self.cut = true; self.growing += 1; self.files.want(Work::new(None, |_| async { doing("clouds"); Made::Noise(Box::new(crate::clouds::noise().await)) }).first()) }
        if !std::mem::replace(&mut self.night[0], true) { self.growing += 1; self.files.want(Work::new(Some("nightsky.json".into()), |b| async move { Made::Night(b.ok().and_then(|b| Town_::read(&b))) }).off(SOON)) }
        // (few places are dark enough, or high enough over the towns)
        if scene.wants_band() && !std::mem::replace(&mut self.night[1], true) { self.growing += 1; self.files.want(Work::new(None, |_| async { doing("milky way"); Made::Band(Box::new(crate::night::band().await)) })) }
        // (not all at once: by the time the last one is made, something else may be nearer)
        let mut next = site.nearest();
        next.sort_by_key(|t| !self.need.contains(&t.key));
        for t in next {
            if !all && self.asked.len() >= AHEAD { break }
            // (a piece has the logos on its signs from the start)
            let Some(logos) = self.logos.clone() else { break };
            if self.have.get(&t.key) == Some(&t.fine) || self.asked.contains(&(t.key, t.fine)) { continue }
            let (town, laid, wet) = (self.town.clone(), site.laid(t.key), site.wet.clone());
            if town.is_none() && laid.is_none() { continue }
            self.asked.insert((t.key, t.fine));
            let ((off, left), gone) = (site.far(t.key), site.far(t.key).1);
            let off = if self.need.contains(&t.key) { 0.0 } else { off };
            let (t, new, grove, form, bare, makers) = (t.clone(), !scene.has(t.key), self.grove.clone().unwrap(), g.form(), site.bare.clone(), self.makers.clone());
            self.files.want(Work::new(t.photo.clone().filter(|_| new), move |b| async move {
                if left() { return Made::Left(t.key, t.fine) }
                let (town, wet, more) = match (town, laid) { (Some(t), _) => (t, wet, None), (None, Some((parts, lo, hi))) => { doing("plan"); let (p, w) = (Plan::join(&parts, lo, hi).await, Wet::join(parts.iter().map(|p| &p.water), lo, hi)); (Arc::new(Town::new(Arc::new(p))), Arc::new(w), Some((parts, [lo, hi]))) } _ => unreachable!("there is one or the other") };
                let piece = Box::new(piece(&makers, &t, &town, &wet, &grove, logos.as_deref(), new.then_some((b, form)), more, Bare(&bare)).await);
                Made::Piece { of: t, piece }
            }).off(off).unless(gone));
        }
        self.far(g, scene, site, all);
        self.rooms(g, scene, site);
        let mut put = 0;
        while let Some(m) = self.files.arrived(all && !(self.asked.is_empty() && self.growing == 0 && self.far.waiting() == 0 && self.homes.is_empty())) {
            let (of, piece) = match m {
                Made::Piece { of, piece } => (of, piece),
                Made::Left(key, fine) => { self.asked.remove(&(key, fine)); continue }
                Made::Plant(p) => { self.growing -= 1; scene.plant(g, &p); if all { continue } break }
                Made::Land(id, off, l) => { self.far.land(id, off, l, g.form(), &mut *self.files); continue }
                Made::Far(id, l, p, bad) => { self.far.put(g, scene, id, &l, &p, bad); if all { continue } break }
                Made::Logos(l) => {
                    self.growing -= 1;
                    let l = l.map(|l| Arc::new(*l));
                    if let Some(l) = l.as_ref().filter(|l| !l.file.is_empty()) { self.growing += 1; self.files.want(Work::new(Some(l.file.clone()), |b| async move { doing("logos"); Made::Brands(photograph(b, Form::Dots).await) }).off(SOON)) }
                    self.logos = Some(l);
                    // (what waited for them is asked for)
                    if all { return self.sync(g, scene, Some(site), all) }
                    continue
                }
                Made::Brands(p) => { self.growing -= 1; scene.brands(g, &p); continue }
                Made::Home(id, key, town, h) => {
                    self.homes.remove(&id);
                    self.round = Some((key, town));
                    // (not where it was let go meanwhile, or its ground is another by now)
                    let stands = site.doors.open.contains_key(&id);
                    if !(stands || site.doors.wants(id)) || self.have.get(&key) != Some(&true) { continue }
                    let h = h.and_then(|(h, i)| scene.open(g, id, key, &i).then_some(h));
                    if !stands { site.doors.give(id, h) }
                    if all { continue } break
                }
                Made::Noise(n) => { self.growing -= 1; self.sky = true; scene.cut(g, &n); continue }
                Made::Green(w) => {
                    self.growing -= 1;
                    site.green = w;
                    let (grove, day, shift) = (self.grove.clone().expect("it was asked for with the rest"), self.day, green::shift(w.as_ref(), site.place[1]));
                    scene.bud(g, &grove.bud(day, shift));
                    for (row, species, kinds, bark) in grove.all() { self.growing += 1; self.files.want(Work::new(None, move |_| async move { doing("plant"); Made::Plant(Box::new(Grove::grow(row, species, kinds, bark, day, shift).await)) }).off(SOON)) }
                    continue
                }
                Made::Night(t) => { self.growing -= 1; site.night = t; continue }
                Made::Band(b) => { self.growing -= 1; scene.unroll(g, &b); if all { continue } break }
                Made::Bark(i, b) => { self.growing -= 1; scene.bark(g, i, &b); continue }
            };
            let (key, fine) = (of.key, of.fine);
            self.asked.remove(&(key, fine));
            // (a tile that was let go or changed while it was being made is not wanted any more)
            // Nor is one without its photograph, if the piece that had it is gone: it is asked for again.
            if site.tiles.get(&key).is_some_and(|t| Arc::ptr_eq(t, &of)) && (piece.photo.is_some() || scene.has(key)) { scene.put(g, key, &piece); self.have.insert(key, fine); site.drawn.insert(key, of); site.weighs(key, fine, scene.weight(key)) }
            // one a picture is enough to keep up, and does not show
            put += 1;
            if !all && put >= self.at_once { break }
        }
        self.far(g, scene, site, all);
    }
    /// The buildings somebody is near: their rooms are asked for, their doors stand as the engine says, and those that were left are as they were.
    fn rooms(&mut self, g: &Gpu, scene: &mut Scene, site: &mut Site) {
        let gone: Vec<_> = scene.opened().filter(|id| !site.doors.open.contains_key(id)).collect();
        for id in gone { scene.shut(g, id) }
        for (id, o) in &site.doors.open { scene.swing(g, *id, &o.t, site.doors.inside.filter(|i| i.0 == *id).map(|i| i.1)) }
        // (those the engine has hollow and this scene does not, for it is a new one, come first)
        let new: Vec<Want> = site.doors.open.iter().filter(|(id, _)| !scene.opened().any(|o| o == **id)).map(|(id, o)| Want { id: *id, key: o.home.key, mid: id.map(f64::from_bits) }).collect();
        for (n, w) in new.iter().chain(&site.doors.want).enumerate() {
            // (two at a time: whoever goes on by did not need the rest)
            if self.homes.len() >= 2 { break }
            if self.homes.contains(&w.id) || self.have.get(&w.key) != Some(&true) { continue }
            let Some(t) = site.tiles.get(&w.key).cloned() else { continue };
            let town = self.town.clone().or_else(|| self.round.as_ref().filter(|r| r.0 == w.key).map(|r| r.1.clone()));
            let laid = if town.is_none() { site.laid(w.key) } else { None };
            if town.is_none() && laid.is_none() { continue }
            self.homes.insert(w.id);
            let (id, key, makers) = (w.id, w.key, self.makers.clone());
            self.files.want(Work::new(None, move |_| async move {
                let town = match (town, laid) { (Some(t), _) => t, (None, Some((parts, lo, hi))) => { doing("plan"); Arc::new(Town::new(Arc::new(Plan::join(&parts, lo, hi).await))) } _ => unreachable!("there is one or the other") };
                doing("rooms");
                let i = town.plan.buildings.iter().position(|b| b.mid.map(f64::to_bits) == id);
                let h = match i { Some(i) => rooms::open(&makers, &t, &town, i).await, None => None };
                Made::Home(id, key, town, h)
            }).off(n as f64));
        }
    }
    fn far(&mut self, g: &Gpu, scene: &mut Scene, site: &mut Site, all: bool) { let (up, coarse) = (self.up, scene.coarse()); self.far.sync(g, scene, site, &mut *self.files, self.have.keys().copied().filter(|k| !coarse.contains(k)), self.grove.as_ref(), up, all) }
    /// is what grows here ready, and every piece one stands on or sees before one within `r` as it is to be seen? (The clouds may come later.)
    pub fn ready(&self, site: &Site, x: f64, z: f64, way: [f64; 2], r: f64) -> bool { self.growing <= usize::from(self.cut && !self.sky) && site.ahead(x, z, way, r).all(|k| self.have.contains_key(&k) && self.have.get(&k) == site.tiles.get(&k).map(|t| &t.fine)) }
    /// is this one on the card, and is it whole?
    pub fn shows(&self, k: Key) -> Option<bool> { self.have.get(&k).copied() }
    /// pieces that are on the card
    pub fn done(&self) -> usize { self.have.len() }
    /// tiles of the far ground that are on the card, and that are asked for
    pub fn horizon(&self) -> [usize; 2] { [self.far.done(), self.far.waiting()] }
    /// pieces that are being made, and what grows
    pub fn waiting(&self) -> usize { self.asked.len() + self.growing }
    /// nothing is on its way, after a `sync`: there is nothing more that it would ask for
    pub fn rests(&self) -> bool { self.waiting() + self.far.waiting() + self.homes.len() == 0 }
    /// how much is still to come, for whoever shows it
    pub fn left(&self, site: &Site) -> usize { self.waiting() + self.far.waiting() + self.homes.len() + site.tiles.iter().filter(|(k, t)| self.have.get(k) != Some(&t.fine)).count() }
}
/// `photo`: the photograph's bytes, or why there are none; none at all where the card has it already
/// `more`: of a large map, the pieces round about, and between which corners `town` has them
async fn piece(makers: &Table, t: &Tile, town: &Town, wet: &Wet, grove: &Grove, logos: Option<&Logos>, photo: Option<(Result<Vec<u8>, String>, Form)>, more: Option<(Vec<Arc<Laid>>, [[f64; 2]; 2])>, bare: Bare<'_>) -> Piece {
    if t.fine {
        doing("rows of bays");
        let c = [t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0), t.spot(1.0, 1.0)];
        let of = |f: fn(f64, f64) -> f64| [0, 1].map(|i| c.iter().map(|p| p[i]).reduce(f).unwrap());
        let (parts, known) = more.unwrap_or((vec![], [[f64::MIN; 2], [f64::MAX; 2]]));
        lots::lay(&town.plan, &parts, of(f64::min), of(f64::max), known).await;
    }
    let m = &t.mesh;
    t.beds.get_or_init(|| piedmont_engine::streams::Beds::of(wet, &town.plan));
    // (a mesh counts up from the south and a photograph down from the north)
    doing("ground");
    const SOME: usize = 8192;
    let mut ground: Vec<Corner> = Vec::with_capacity(m.pos.len() / 3 + 4096);
    for ((p, n), u) in m.pos.chunks(SOME * 3).zip(m.norm.chunks(SOME * 3)).zip(m.uv.chunks(SOME * 2)) {
        ground.extend(p.chunks_exact(3).zip(n.chunks_exact(3)).zip(u.chunks_exact(2)).map(|((p, n), u)| Corner { at: [p[0], p[1], p[2]], n: way([n[0], n[1], n[2]]), uv: [u[0], 1.0 - u[1]] }));
        breath().await;
    }
    let mut idx: Vec<u32> = Vec::with_capacity(m.idx.len() + 8192);
    for i in m.idx.chunks(65_536) { idx.extend_from_slice(i); breath().await }
    breath().await;
    doing("upkeep");
    let kept = crate::kept::Map::of(t, town).await;
    doing("streets");
    let s = Streets::new(t, town, &kept).await;
    doing("roads");
    let mut s = s.all().await;
    bare.roads(&s.ways, &mut s.idx);
    // (the wall round the edge begins at the posts there, and goes down with them)
    let edge = rim(m.cols, m.rows);
    for (c, down) in ground.iter_mut().zip(s.sunk.iter().chain(edge.iter().chain(&edge).map(|r| &s.sunk[*r]))) { c.at[1] -= down }
    doing("streams");
    let mut props = crate::brook::cut(t, &town.plan, &s.sunk, &mut ground, &mut idx).await;
    if t.fine { crate::water::shores(t, wet, &mut ground).await }
    doing("houses");
    let mut posts = vec![];
    let (Build { v: mut houses, idx: mut house_idx, deep, fronts, .. }, wires, mut lamps, mut feet, windows, stood) = stands(makers, t, town, logos, &mut posts).await;
    bare.lamps(&mut lamps, |r| { let at = houses[r.start].at; for v in &mut houses[r] { v.at = at } });
    let plain = house_idx.len() as u32;
    house_idx.extend(fronts);
    for b in s.banks { let f = ground.len() as u32; ground.extend(b); idx.extend([f, f + 2, f + 1, f + 1, f + 2, f + 3]) }
    crate::tunnels::open(&town.plan.decks.mouths, t.spot(0.5, 0.5), &mut ground, &mut idx).await;
    if t.fine { doing("parked cars"); let mut cars = parked::all(t, &town.plan, &s.made).await; bare.cars(&mut cars); let _ = t.cars.set(cars); }
    props.extend(s.ties);
    doing("props");
    props.extend(crate::tunnels::glass(t, &town.plan));
    let (first, mut own) = (props.len() as u32, vec![]);
    props.extend(crate::props::stood(t, &town.plan, &mut posts, &mut own).await);
    bare.things(&mut props);
    bare.posts(&mut posts);
    // (of what can be broken off, each its own part of all this)
    feet.extend(own.into_iter().map(|f| Foot { part: match f.part { Part::Props(a, b) => Part::Props(first + a, first + b), p => p }, ..f }));
    // (how well the place is kept where each stands, for what weather does to it)
    for (i, p) in props.iter_mut().enumerate() { p.tint[0][3] = (kept.at(f64::from(p.m[0][3]), f64::from(p.m[2][3])) * 254.0).round() as u8; if i % 512 == 511 { breath().await } }
    doing("cover");
    let cover = cover(t, town, &kept).await;
    doing("water");
    let (water, water_idx) = crate::water::lie(t, wet).await;
    doing("trees");
    let c = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)].map(|(u, v)| t.spot(u, v));
    let drawn = piedmont_engine::water::Drawn::of(wet, [0, 1].map(|i| c.iter().map(|p| p[i]).fold(f64::MAX, f64::min) - 8.0), [0, 1].map(|i| c.iter().map(|p| p[i]).fold(f64::MIN, f64::max) + 8.0)).await;
    let (mut trees, planted) = trees::stand(t, town, grove, &drawn).await;
    doing("litter");
    let bits = crate::litter::strew(t, town, &drawn).await;
    doing("undergrowth");
    let mut low = crate::under::grow(t, town, grove, &kept, &drawn, cover.as_ref().map(|c| &c[0].rgba[..]), &houses, &stood, &posts).await;
    // what lies about is lifted onto the streets, and no trunk comes up through them
    breath().await;
    doing("onto the streets");
    let mut high: Vec<f64> = bits.iter().map(|b| b.1).collect();
    if t.fine {
        let (a, b) = (trees.len(), trees.len() + low.len());
        let all: Vec<[f32; 2]> = trees.iter().chain(&low).map(|t| [t.at[0], t.at[2]]).chain(bits.iter().map(|b| [b.0.x as f32, b.0.z as f32])).collect();
        let mut gone = vec![false; b];
        trees::over_streets(&all, &s.ways, &s.idx, |n, c| {
            if n >= b { let (bit, ground) = &bits[n - b]; if let Some(y) = crate::litter::on(bit, *ground, c) { high[n - b] = high[n - b].max(y) } }
            // (a tree may stand in the pavement before a house, as it does in any town)
            else if !gone[n] && !(n < a && c[0].kind[..2] == [crate::street::WALK, crate::street::PAVEMENT]) { gone[n] = trees::through(if n < a { trees[n].at } else { low[n - a].at }, c) }
        }).await;
        let mut gone = gone.into_iter();
        trees.retain(|_| !gone.next().unwrap());
        low.retain(|_| !gone.next().unwrap());
        breath().await;
    }
    let litter = crate::litter::put_down(bits, high, &kept).await;
    trees.extend(planted);
    bare.trees(&mut trees);
    bare.trees(&mut low);
    for (k, some) in trees.chunks(2048).enumerate() {
        breath().await;
        let trunks = trees::trunks(some, grove);
        feet.extend(trunks.iter().enumerate().map(|(i, p)| Foot { at: foot(p.at), part: Part::Tree((k * 2048 + i) as u32) }));
        posts.extend(trunks);
    }
    breath().await;
    feet.extend(lamps.iter().enumerate().flat_map(|(i, l)| [l.2, Foot { at: l.2.at, part: Part::Lamp(i as u32) }]));
    posts.extend(lamps.iter().map(|l| l.1));
    let mut lamps: Vec<_> = lamps.into_iter().map(|l| l.0).collect();
    lamps.extend(windows);
    lamps.extend(crate::tunnels::lamps(t, &town.plan));
    let _ = t.posts.set(piedmont_engine::solid::Posts::of(posts));
    breath().await;
    doing("photograph");
    let photo = match photo { Some((b, form)) => Some(photograph(b, form).await), None => None };
    breath().await;
    let mut grid = 0xcbf2_9ce4_8422_2325u64;
    for i in idx.chunks(65_536) { for w in i.chunks(2) { grid = (grid ^ (u64::from(w[0]) | u64::from(*w.last().unwrap()) << 32)).wrapping_mul(0x9e37_79b9_7f4a_7c15).rotate_left(29) } breath().await }
    Piece { lamps, props, ground, idx, grid, houses, house_idx, deep, plain, ways: s.ways, way_idx: s.idx, water, water_idx, photo, cover, trees, low, litter, wires, feet, stood }
}
/// a photograph out of its file: as `form` where it is packed for a card, and any other in dots
pub(crate) async fn photograph(b: Result<Vec<u8>, String>, form: Form) -> Photo {
    let Ok(b) = b else { return Photo::default() };
    if let Some(p) = crate::far::packed(&b, form).await { return p }
    let p = image::load_from_memory(&b).ok().map(|p| p.to_rgba8());
    breath().await;
    Photo { form: Form::Dots, levels: p.map_or(vec![], levels) }
}
/// what grows on a tile, as shaders/ground.wgsl reads it
/// `kept`: how well each place is kept, for two dots by two at once
async fn cover(t: &Tile, town: &Town, kept: &crate::kept::Map) -> Option<Vec<Level>> {
    const N: u32 = 256;
    const EACH: u32 = 4;
    const REACH: f64 = 12.0;
    let c = t.crowns.as_ref().filter(|_| t.fine)?;
    let plan: &Plan = &town.plan;
    let of = |i: u32| {
        let at = |v: u32| (f64::from(v * EACH) + f64::from(EACH) / 2.0) / f64::from(N);
        let p = t.spot(at(i % (N / EACH)), at(i / (N / EACH)));
        // a highway's own ground is mown, whatever field the map says it runs through
        let mown = || plan.roads.edge(p[0], p[1], |w| plan.roads[w].rank < 4.0).is_some_and(|h| h.d < 14.0);
        match plan.zone(p[0], p[1]) { Some(Zone::Kept) => 0, _ if mown() => 0, Some(Zone::Rural) => 255, None => plan.roads.line(p[0], p[1], 64.0).map_or(191, |h| if plan.roads[h.who].rank >= 5.5 { 0 } else { 255 }) }
    };
    let mut tall: Vec<u8> = vec![];
    for i in 0..N / EACH { tall.extend((0..N / EACH).map(|k| of(i * (N / EACH) + k))); if i % 2 == 1 { breath().await } }
    // where a field is, for four dots at once: 1 tilled for corn and 3 for soy, 4 its edge that nobody plants, 2 sown so thick that it is a meadow that ripens
    let fields = crate::under::fields(t, town);
    let mut field: Vec<u8> = vec![];
    if !fields.is_empty() { for i in 0..N / 2 { for k in 0..N / 2 {
        let p = t.spot((f64::from(k) + 0.5) / f64::from(N / 2), (f64::from(i) + 0.5) / f64::from(N / 2));
        field.push(fields.iter().find(|(l, _)| (0..2).all(|i| p[i] >= l.lo[i] && p[i] <= l.hi[i]) && crate::under::worked(t, town, l, p[0], p[1], 0.7)).map_or(0, |(l, c)| match c { Crop::Corn | Crop::Soy if !crate::under::worked(t, town, l, p[0], p[1], crate::under::EDGE_OF) => 4, Crop::Corn => 1, Crop::Soy => 3, _ => 2 }));
    } breath().await } }
    // How far past a road's edge each dot is, up to 12 m, by going along the roads: a crew mows there under any crown.
    let (from, [over, down]) = (t.spot(0.0, 0.0), [t.spot(1.0, 0.0), t.spot(0.0, 1.0)].map(|p| { let o = t.spot(0.0, 0.0); [(p[0] - o[0]) / f64::from(N), (p[1] - o[1]) / f64::from(N)] }));
    // (a tile lies a little askew: some metres from one end to the other)
    let (step, askew) = ([over[0], down[1]], f64::from(N) * over[1].abs().max(down[0].abs()));
    let mut edge = vec![255u8; (N * N) as usize];
    // where the town is dense, how far each dot is from a kerb and from a wall as well, and how the street there runs
    const ALL: usize = (N * N) as usize;
    let mut dense: Vec<f64> = vec![];
    for i in 0..=8 { for k in 0..=8 { let p = t.spot(f64::from(k) / 8.0, f64::from(i) / 8.0); dense.push(plan.density(p[0], p[1])) } breath().await }
    // (the dots that a house can have a pavement on)
    let span = |b: &piedmont_engine::plan::Building, i: usize| { let (a, c) = b.ring.iter().fold((f64::MAX, f64::MIN), |v, p| (v.0.min(p[i]), v.1.max(p[i]))); let reach = FRONT + askew; let (a, c) = ((a - reach - from[i]) / step[i], (c + reach - from[i]) / step[i]); (a.min(c).max(0.0) as usize)..(a.max(c).clamp(-1.0, f64::from(N) - 1.0) + 1.0) as usize };
    let mut near: Vec<usize> = vec![];
    for (i, b) in plan.buildings.iter().enumerate() { if i % 64 == 63 { breath().await } if (0..2).all(|k| !span(b, k).is_empty()) { near.push(i) } }
    let mut urban = dense.iter().any(|d| *d >= PAVED[2]);
    for i in &near { if plan.fronts(*i).is_some_and(|f| f.town()) { urban = true } breath().await }
    let (mut kerb, mut wall) = if urban { (vec![(99f32, 0u8); ALL], vec![(99f32, false); ALL]) } else { (vec![], vec![]) };
    let turned = |d: [f64; 2]| (d[1].atan2(d[0]).rem_euclid(std::f64::consts::FRAC_PI_2) / std::f64::consts::FRAC_PI_2 * 128.0) as u8 & 127;
    for r in plan.roads.iter() {
        let reach = r.half + r.off.abs() + if urban { FRONT } else { REACH } + askew;
        for (n, w) in r.line.windows(2).enumerate() {
            if n % 8 == 7 { breath().await }
            let dot = |i: usize| { let (a, b) = ((w[0][i].min(w[1][i]) - reach - from[i]) / step[i], (w[0][i].max(w[1][i]) + reach - from[i]) / step[i]); (a.min(b).max(0.0) as usize)..(a.max(b).clamp(-1.0, f64::from(N) - 1.0) + 1.0) as usize };
            let (xs, ys) = (dot(0), dot(1));
            if xs.is_empty() || ys.is_empty() { continue }
            let len = (w[1][0] - w[0][0]).long(w[1][1] - w[0][1]).max(1e-9);
            let d = [(w[1][0] - w[0][0]) / len, (w[1][1] - w[0][1]) / len];
            for y in ys { for x in xs.clone() {
                let p = [0, 1].map(|i| from[i] + (x as f64 + 0.5) * over[i] + (y as f64 + 0.5) * down[i] - w[0][i]);
                let (along, right) = (p[0] * d[0] + p[1] * d[1], p[1] * d[0] - p[0] * d[1] - r.off);
                let far = right.long(along - along.clamp(0.0, len)) - r.half;
                let e = &mut edge[y * N as usize + x];
                *e = (*e).min((64.0 + 191.0 * (far / REACH).clamp(0.0, 1.0)) as u8);
                if urban && r.kerbed && (far as f32) < kerb[y * N as usize + x].0 { kerb[y * N as usize + x] = (far as f32, turned(d)) }
            } }
        }
        breath().await;
    }
    // (first those that have something paved before them, and then the rest, which can only take a dot from them)
    // (these dots are some metres wide: outside a town a pavement is laid and not painted, `Streets::front`)
    let fronts = |i: usize| plan.fronts(i).filter(|f| f.town());
    near.sort_by_key(|i| fronts(*i).is_none());
    if urban { for (b, fronts) in near.iter().map(|i| (&plan.buildings[*i], fronts(*i))) {
        let (xs, ys) = (span(b, 0), span(b, 1));
        for y in ys { for x in xs.clone() {
            let i = y * N as usize + x;
            if wall[i].0 <= 0.0 || fronts.is_none() && !wall[i].1 { continue }
            piedmont_engine::files::looked(b.ring.len());
            let p = [0, 1].map(|i| from[i] + (x as f64 + 0.5) * over[i] + (y as f64 + 0.5) * down[i]);
            let Some(f) = fronts else { if (from_ring(&b.ring, p[0], p[1]) as f32) < wall[i].0 || within(&b.ring, p[0], p[1]) { wall[i] = (0.0, false) } continue };
            let f = f.at(&b.ring, p[0], p[1], f64::from(kerb[i].0.max(0.0)));
            if (f.wall as f32) < wall[i].0 { wall[i] = (f.wall as f32, f.paved); if f.paved && kerb[i].0 >= 20.0 { kerb[i] = (19.9, turned(f.run)) } }
        } }
        breath().await;
    } }
    let floor = |x: u32, y: u32| {
        let i = (y * N + x) as usize;
        if !urban { return false }
        if wall[i].1 { return true }
        let (u, v) = ((f64::from(x) + 0.5) / 32.0, (f64::from(y) + 0.5) / 32.0);
        let (c, r) = ((u as usize).min(7), (v as usize).min(7));
        let at = |r: usize, c: usize| dense[r * 9 + c];
        let row = |r: usize| at(r, c) + (at(r, c + 1) - at(r, c)) * (u - c as f64);
        strip(row(r) + (row(r + 1) - row(r)) * (v - r as f64), f64::from(kerb[i].0.max(0.0)))
    };
    let rgba = RgbaImage::from_fn(N, N, |x, y| {
        let (i, k) = ((x as usize * 2 + 1) * c.w / (2 * N as usize), (y as usize * 2 + 1) * c.h / (2 * N as usize));
        let (mut red, mut green) = (((f32::from(c.data[k * c.w + i]) / 4.0 - 1.5) * 60.0).clamp(0.0, 255.0) as u8, (kept.all[(y / 2 * (N / 2) + x / 2) as usize] * 255.0).round() as u8);
        // (how the street runs goes into their last bits, where a town may be paved)
        if urban { let a = kerb[(y * N + x) as usize]; if a.0 < 20.0 { (red, green) = (red & 0xf0 | a.1 >> 3, green & 0xf8 | a.1 & 7) } }
        let high = tall[((y / EACH) * (N / EACH) + x / EACH) as usize];
        image::Rgba([red, green, match field.get((y / 2 * (N / 2) + x / 2) as usize) { Some(1) => 45, Some(3) => 49, Some(4) => 42, _ if floor(x, y) => 0, Some(2) => 160, _ => 64 + (u32::from(high) * 191 / 255) as u8 }, edge[(y * N + x) as usize]])
    });
    Some(levels(rgba))
}
/// a picture and its smaller copies
pub(crate) fn levels(first: RgbaImage) -> Vec<Level> {
    let mut all = vec![first];
    while let Some(l) = all.last().filter(|l| l.width() > 1 && l.height() > 1) { let next = thumbnail(l, l.width() / 2, l.height() / 2); all.push(next) }
    all.into_iter().map(|l| Level { size: [l.width(), l.height()], rgba: l.into_raw() }).collect()
}
/// what stands on it: every building whose middle is on this tile, whole where the tile is fine
async fn stands(makers: &Table, t: &Tile, town: &Town, logos: Option<&Logos>, posts: &mut Vec<Post>) -> (Build, Vec<[[f32; 3]; 2]>, Vec<(piedmont_render::Lamp, Post, Foot)>, Vec<Foot>, Vec<piedmont_render::Lamp>, Vec<([u64; 2], [u32; 2])>) {
    let (mut feet, mut stood) = (vec![], vec![]);
    let (mut out, mut windows) = (Build::default(), vec![]);
    // (who is in a building of this tile may be a little beyond it)
    let mid = t.spot(0.5, 0.5);
    let pois: Vec<&Poi> = town.plan.pois.iter().map(|p| &**p).filter(|p| t.fine && (p.at[0] - mid[0]).abs().max((-p.at[1] - mid[1]).abs()) < 700.0).collect();
    // (a tunnel's walls come first: from inside nothing else here is seen)
    decks(t, town, true, &mut out, &mut feet).await;
    out.deep = out.idx.len() as u32;
    let (ground, lie, mut made) = (|x: f64, y: f64| t.beside(x, -y), |x: f64, z: f64| t.beside(x, z), piedmont_make::Made::default());
    for (i, b) in town.plan.buildings.iter().enumerate() {
        if t.ground(b.mid[0], b.mid[1]).is_none() { continue }
        breath().await;
        let first = out.v.len() as u32;
        let detail = if t.fine { Detail::Near } else { Detail::Far };
        let near = near(town, i, &lie, detail, &[]);
        let who = out.made(makers, &Ask { kind: kind(b), id: b.mid.map(f64::to_bits), detail, facts: b, near, shell: None }, &mut made).await;
        if t.fine {
            // (its own corners, without the names on it: they stay when it is walked into)
            stood.push((b.mid.map(f64::to_bits), [first, out.v.len() as u32]));
            let first = out.v.len();
            // (where the names go on somebody else's house, nobody here knows)
            if who == Some(Layer::BuiltIn) { sign(b, || crate::shops::row(b, &near, &ground), &ground, &pois, town, logos, &mut out, &mut windows) }
            out.kept(first, near.kept)
        }
    }
    decks(t, town, false, &mut out, &mut feet).await;
    let wires = crate::pylon::lines(t, &town.plan.power, &mut out, posts, &mut feet).await;
    doing("lamps");
    let lamps = crate::lamps::all(t, &town.plan, &mut out).await;
    (out, wires, lamps, feet, windows, stood)
}
/// puts up the names of whoever is in a building
#[allow(clippy::too_many_arguments)]
fn sign(b: &Building, row: impl FnOnce() -> Option<Row>, ground: crate::building::Ground, pois: &[&Poi], town: &Town, logos: Option<&Logos>, out: &mut Build, lamps: &mut Vec<piedmont_render::Lamp>) {
    let of = |i: usize, f: fn(f64, f64) -> f64| b.ring.iter().map(|p| p[i]).reduce(f).unwrap_or(0.0);
    let (lo, hi) = ([of(0, f64::min), -of(1, f64::max)], [of(0, f64::max), -of(1, f64::min)]);
    let here: Vec<&Poi> = pois.iter().copied().filter(|p| (0..2).all(|i| p.at[i] >= lo[i] && p.at[i] <= hi[i])).collect();
    if (here.is_empty() && b.tag("name").is_empty()) || b.ring.len() < 3 { return }
    let ring = ccw(&b.ring.iter().map(|p| [p[0], -p[1]]).collect::<Vec<_>>());
    let key = ring[0];
    let style = style_of(b, hash2(key[0], key[1]));
    if style < 0 || style == DECK { return }
    let row = row();
    let row = row.as_ref();
    let host = match row {
        Some(Row::Village(v)) => Host { b, ring: [(0.0, 0.0), (0.0, -v.f.d), (v.f.l, -v.f.d), (v.f.l, 0.0)].map(|(s, o)| v.f.at(s, o)).to_vec(), over: v.eave - 0.6, row: true, village: Some(v), key },
        _ => {
            let own = if row.is_none() { footing(&ring, ground, b.height.max(2.4), false) } else { None };
            let Some((base, high)) = own.as_ref().or(match row { Some(Row::Plain(s) | Row::Town(s)) => Some(s), _ => None }).map(|s| (s.base, s.height)) else { return };
            // the band over the shop window, as shaders/front.wgsl has it
            let band = (storeys(style, high, b.tag("building:levels").parse().unwrap_or(0.0))[0] - 1.05).min(3.4) + 0.47;
            if band < 2.4 { return }
            Host { b, ring, over: base + band, row: row.is_some() || style == crate::building::RETAIL && high < 9.0 && b.area > 450.0, village: None, key }
        }
    };
    out.names(&host, &here, town, logos, lamps);
}
/// How rain and wheels come at a concrete face of a deck: what it is and the numbers of each of its corners, for `cast_look`. `near`: the cut the last one was at.
fn weathers(d: &Deck, f: &Face, stone: bool, near: &mut usize) -> (u8, [[f64; 4]; 4]) {
    let far = |k: usize, p: &[f64; 3]| (d.rows[k].p[0] - p[0]).long(d.rows[k].p[1] - p[2]);
    // (its faces come one cut after the other)
    let mut at = |p: &[f64; 3]| {
        let mut k = (*near).min(d.rows.len() - 1);
        while k + 1 < d.rows.len() && far(k + 1, p) < far(k, p) { k += 1 }
        while k > 0 && far(k - 1, p) < far(k, p) { k -= 1 }
        *near = k;
        let r = &d.rows[k];
        (r.s + (p[0] - r.p[0]) * r.d[0] + (p[2] - r.p[1]) * r.d[1], [p[0] - r.p[0], p[2] - r.p[1]])
    };
    let s = [0, 1, 2, 3].map(|i| at(&f.at[i]));
    let long = |a: usize, b: usize| (f.at[b][0] - f.at[a][0]).long(f.at[b][2] - f.at[a][2]);
    let runs = (s[0].0 - s[2].0).abs() > 0.8 * long(0, 3).max(long(1, 2)) && (s[0].0 - s[1].0).abs() < 0.3;
    // what stands across the deck is measured along itself
    let (a, b) = if long(0, 1) > long(1, 2) { (0, 1) } else { (1, 2) };
    let l = long(a, b).max(1e-6);
    let way = [(f.at[b][0] - f.at[a][0]) / l, (f.at[b][2] - f.at[a][2]) / l];
    let (lo, hi) = f.at.iter().fold((f64::MAX, f64::MIN), |v, p| (v.0.min(p[1]), v.1.max(p[1])));
    let parapet = matches!(d.work.rail, Rail::Barrier | Rail::Balustrade);
    let u = [0, 1, 2].map(|i| f.at[1][i] - f.at[0][i]);
    let v = [0, 1, 2].map(|i| f.at[2][i] - f.at[1][i]);
    let (nx, nz) = (u[1] * v[2] - u[2] * v[1], u[0] * v[1] - u[1] * v[0]);
    let inward = nx * s[0].1[0] + nz * s[0].1[1] < 0.0;
    // under a parapet the rain comes from the top of that
    let from = if f.rail.is_none() && runs && parapet && hi - lo > 0.05 { 0.85 } else { 0.0 };
    let stands = f.rail.is_some() && inward;
    let what = if stone { 2 } else { u8::from(stands) };
    let each = if stone || !runs { 0.0 } else { 6.0 };
    let foot = if stands { 0.0 } else { 9.6 };
    (what, [0, 1, 2, 3].map(|i| { let p = f.at[i]; [if runs { s[i].0 } else { p[0] * way[0] + p[2] * way[1] }, hi - p[1] + from, p[1] - lo + foot, each] }))
}
/// The bridges here, or the tunnels: each belongs a piece at a time to the ground it is over, or under.
async fn decks(t: &Tile, town: &Town, deep: bool, out: &mut Build, feet: &mut Vec<Foot>) {
    let mut wet = crate::water::Piers::default();
    for d in town.plan.decks.all.iter().filter(|d| d.under.is_some() == deep) {
        let mine: Vec<bool> = d.rows.windows(2).map(|w| t.ground((w[0].p[0] + w[1].p[0]) / 2.0, (w[0].p[1] + w[1].p[1]) / 2.0).is_some()).collect();
        if !mine.contains(&true) { continue }
        let (mut had, mut near) = (BTreeSet::new(), 0);
        for f in shape(&town.plan, d, &|k| mine[k], &|p| t.beside(p[0], p[1])) {
            if f.paved || !f.seen { continue }
            if f.solid && f.rail.is_none() { wet.face(&f.at) }
            let first = out.v.len() as u32;
            let at = f.at.map(|p| [p[0], -p[2], p[1]]);
            match cast(f.tint).filter(|_| !deep) { Some(stone) => { let (what, say) = weathers(d, &f, stone, &mut near); out.cast(&at, f.tint, what, |i| say[i]) } None => out.plain(&at, f.tint) }
            let Some((k, side)) = f.rail else { continue };
            let to = out.v.len() as u32;
            // (its faces follow each other for the most part)
            let p = rail(d, k as usize, side);
            let at = foot(p.at);
            if let Some(Foot { at: a, part: Part::Walls(_, b, _) }) = feet.last_mut() { if *a == at && *b == first { *b = to; continue } }
            let loose = had.insert((k, side)).then(|| crate::props::slab(&p, f.tint));
            feet.push(Foot { at, part: Part::Walls(first, to, loose) })
        }
        breath().await;
    }
    if !deep { let _ = t.piers.set(wet.all()); }
}
#[cfg(test)]
pub(crate) use timing::town;
/// the buildings of a tile alone, and which corners each has
#[cfg(test)]
pub(crate) async fn houses(makers: &Table, t: &Tile, town: &Town) -> (Vec<piedmont_render::House>, Vec<([u64; 2], [u32; 2])>) { let (b, .., stood) = stands(makers, t, town, None, &mut vec![]).await; (b.v, stood) }
#[cfg(test)]
pub(crate) mod timing {
    use super::*;
    use std::time::Instant;
    /// Where the ground is laid bare because its photograph is pale (`paved` in shaders/spot.wgsl), and trees were measured in the
    /// same place: the photograph lies wrong there, or it is older or younger than the trees. How many such places there are, and how many if
    /// the photograph lay with its north down.
    #[test]
    #[ignore = "reads a baked map's photographs"]
    fn pale_ground_has_no_trees_on_it() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        let (mut found, mut seen) = ([(0, 0.0); 2], BTreeSet::new());
        for i in 0..21 * 21 {
        s.settle(f64::from(i % 21 - 10) * 1200.0, f64::from(i / 21 - 10) * 1200.0);
        for t in s.nearest().into_iter().filter(|t| t.fine) {
            if !seen.insert(t.key) { continue }
            let (Some(c), Some(p)) = (&t.crowns, &t.photo) else { continue };
            let photo = std::fs::read(format!("{map}/web/{p}")).map_err(|e| e.to_string());
            let photo = Work::new(None, |b| async move { photograph(b, Form::Dots).await }).make(photo).finish();
            // (the shader asks for a copy between two and three times halved)
            let l = &photo.levels[2];
            let [w, h] = l.size.map(|v| v as usize);
            let (o, a, b) = (t.spot(0.0, 0.0), t.spot(1.0, 0.0), t.spot(0.0, 1.0));
            let each = (a[0] - o[0]).long(a[1] - o[1]) * (b[0] - o[0]).long(b[1] - o[1]) / (w * h) as f64;
            for (turned, found) in found.iter_mut().enumerate() {
                let bare: Vec<bool> = (0..w * h).map(|i| {
                    let (x, y) = (i % w, i / w);
                    let k = (if turned == 1 { h - 1 - y } else { y } * w + x) * 4;
                    let c3 = [0, 1, 2].map(|j| { let v = f64::from(l.rgba[k + j]) / 255.0; ((if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }) * 1.7).min(0.75) });
                    let (hi, lo) = (c3.iter().copied().fold(0.0, f64::max), c3.iter().copied().fold(1.0, f64::min));
                    let step = |a: f64, b: f64, v: f64| { let t = ((v - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) };
                    let crown = c.data[((y * 2 + 1) * c.h / (2 * h)) * c.w + (x * 2 + 1) * c.w / (2 * w)];
                    step(0.2, 0.3, hi) * step(0.16, 0.08, (hi - lo) / hi.max(0.02)) > 0.5 && f64::from(crown) / 4.0 > 3.5
                }).collect();
                let mut seen = vec![false; w * h];
                for i in 0..w * h {
                    if !bare[i] || seen[i] { continue }
                    let (mut more, mut n) = (vec![i], 0);
                    seen[i] = true;
                    while let Some(i) = more.pop() {
                        n += 1;
                        let (x, y) = (i % w, i / w);
                        for (ok, k) in [(x > 0, i.wrapping_sub(1)), (x + 1 < w, i + 1), (y > 0, i.wrapping_sub(w)), (y + 1 < h, i + w)] { if ok && bare[k] && !seen[k] { seen[k] = true; more.push(k) } }
                    }
                    if f64::from(n) * each >= 400.0 { *found = (found.0 + 1, found.1 + f64::from(n) * each / 1e4) }
                }
            }
        }
        }
        println!("{} tiles, pale places of 400 m2 and more under trees: {} ({:.1} ha); with the photographs upside down {} ({:.1} ha)", seen.len(), found[0].0, found[0].1, found[1].0, found[1].1);
        assert!(found[0].1 * 4.0 < found[1].1);
    }
    /// A made-up town on one small tile: streets on a hillside with walks and houses, a wider road, a row of shops with its car park, a stream, a trail, fences and trees.
    pub(crate) async fn town() -> (Tile, Arc<Town>, Arc<Wet>) { town_with(|_| ()).await }
    /// the same with something changed in what the map says
    async fn town_with(change: impl Fn(&mut serde_json::Value)) -> (Tile, Arc<Town>, Arc<Wet>) {
        use piedmont_core::{geo::{tile_bounds, Anchor, TileFrame}, terrain::Raster};
        const N: usize = 81;
        let (z, key) = (16, (37_610, 46_970));
        let [w, s, e, n] = tile_bounds(z, key.0, key.1);
        let anchor = Anchor::new((w + e) / 2.0, (s + n) / 2.0, 0.0);
        let high = |x: f64, y: f64| 40.0 + 0.02 * x + 3.0 * (x / 60.0).sin() * (y / 75.0).cos();
        // (some 240 m wide and 300 m long)
        let data = (0..N * N).map(|i| high(((i % N) as f64 / 80.0 - 0.5) * 240.0, (0.5 - (i / N) as f64 / 80.0) * 300.0) as f32).collect();
        let crowns = piedmont_engine::site::Crowns { w: 60, h: 60, data: (0..3600).map(|i| if (i / 60 + i % 60) % 5 < 2 || i % 60 > 48 { 48 } else { 0 }).collect() };
        let t = Tile::of(key, Raster { w: N, h: N, data }, &TileFrame { bounds: [w, s, e, n], anchor }, None, Some(crowns), true).await;
        let line = |a: [f64; 2], b: [f64; 2]| -> Vec<[f64; 2]> { (0..=20).map(|i| [0, 1].map(|k| a[k] + (b[k] - a[k]) * f64::from(i) / 20.0)).collect() };
        let rect = |x: f64, y: f64, w: f64, d: f64| vec![[x - w / 2.0, y - d / 2.0], [x + w / 2.0, y - d / 2.0], [x + w / 2.0, y + d / 2.0], [x - w / 2.0, y + d / 2.0]];
        let (mut roads, mut walks, mut houses, mut drives) = (vec![], vec![], vec![], vec![]);
        for (i, y) in [-110.0, -40.0, 30.0].into_iter().enumerate() {
            roads.push(serde_json::json!({ "id": format!("e{i}"), "name": format!("{i} Street"), "highway": "residential", "lanes": 2, "coords": line([-200.0, y], [200.0, y]) }));
            for side in [-1.0, 1.0] {
                walks.push(serde_json::json!({ "kind": "sidewalk", "width_m": 1.5, "coords": line([-200.0, y + side * 7.0], [200.0, y + side * 7.0]) }));
                for k in 0..11 {
                    let (x, y) = (-108.0 + f64::from(k) * 21.0, y + side * 20.0);
                    houses.push(serde_json::json!({ "ring": rect(x, y, 12.0, 9.0), "area_m2": 108, "height_m": 7, "rect": { "w": 12, "d": 9, "yaw_deg": 0 }, "tags": { "building": "house" } }));
                    if k % 3 == 0 { drives.push(serde_json::json!({ "service": "driveway", "width_m": 3, "coords": [[x + 8.0, y], [x + 8.0, y - side * 17.0]] })) }
                }
            }
        }
        for (i, x) in [-80.0, 70.0].into_iter().enumerate() { roads.push(serde_json::json!({ "id": format!("n{i}"), "name": format!("{i} Avenue"), "highway": "residential", "lanes": 2, "coords": line([x, -200.0], [x, 90.0]) })) }
        houses.push(serde_json::json!({ "ring": rect(-20.0, 132.0, 70.0, 16.0), "area_m2": 1120, "height_m": 6, "rect": { "w": 70, "d": 16, "yaw_deg": 0 }, "tags": { "building": "retail" } }));
        let banks = [6, 10, 14, 20, 6, 10, 14, 20].repeat(21);
        let mut m = serde_json::json!({
            "spine": { "id": "main", "name": "Main Road", "highway": "secondary", "lanes": 4, "coords": line([-200.0, 80.0], [200.0, 84.0]) },
            "branches": roads, "sidewalks": walks, "driveways": drives, "buildings": houses,
            "parking": [{ "kind": "surface", "surface": "asphalt", "ring": rect(-20.0, 108.0, 80.0, 28.0) }],
            "pois": [{ "kind": "shop=books", "name": "Books", "x": -35, "y": 132 }, { "kind": "amenity=cafe", "name": "Corner Cafe", "x": 0, "y": 132 }],
            "landuse": [{ "class": "residential", "ring": rect(0.0, -30.0, 260.0, 180.0) }, { "class": "retail", "ring": rect(-20.0, 118.0, 100.0, 60.0) }, { "class": "wood", "ring": rect(95.0, 118.0, 60.0, 60.0) }],
            "trails": [{ "kind": "footway", "surface": "gravel", "coords": line([60.0, 95.0], [118.0, 148.0]) }],
            "barriers": [{ "kind": "fence", "height_m": 1.6, "coords": line([-110.0, -75.0], [110.0, -75.0]) }],
            "water": { "lines": [{ "id": "run", "width_m": 3, "bed": "gravel", "rough": "5".repeat(21), "pts": (0..21).map(|i| { let y = 90.0 + f64::from(i) * 3.0; [80.0 + 8.0 * (f64::from(i) / 3.0).sin(), y, high(84.0, y) - 1.5] }).collect::<Vec<_>>(), "banks": banks }] },
        });
        change(&mut m);
        let part = Arc::new(piedmont_engine::part::Part::of(&m, &Default::default()));
        let wet = Arc::new(Wet::read(&m["water"]));
        (t, Arc::new(Town::new(Arc::new(Plan::join(&[part], [-500.0; 2], [500.0; 2]).await))), wet)
    }
    /// Before a shop there is pavement wherever the plan says so, laid from its wall to the kerb, and none on the asphalt.
    #[test]
    fn a_pavement_is_laid_where_the_plan_says() {
        let (all, bare, over) = Work::new(None, move |_| async move {
            // (every third house sells something)
            let (t, town, _) = town_with(|m| for b in m["buildings"].as_array_mut().unwrap().iter_mut().step_by(3) { b["tags"]["building"] = "retail".into() }).await;
            let kept = crate::kept::Map::of(&t, &town).await;
            let s = Streets::new(&t, &town, &kept).await.all().await;
            let under = |x: f64, z: f64, which: &dyn Fn([u8; 4]) -> bool| s.idx.chunks_exact(3).any(|i| {
                let c = [0, 1, 2].map(|k| s.ways[i[k] as usize]);
                if !which(c[0].kind) { return false }
                let p = c.map(|c| [f64::from(c.at[0]), f64::from(c.at[2])]);
                let side = [0, 1, 2].map(|k| { let (a, b) = (p[k], p[(k + 1) % 3]); (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) });
                side.iter().all(|v| *v >= -1e-6) || side.iter().all(|v| *v <= 1e-6)
            });
            let on = |x: f64, z: f64, walk: bool| under(x, z, &|k| (k[0] == crate::street::WALK) == walk);
            let (mut all, mut bare, mut over) = (0, 0, 0);
            for i in 0..90 { for k in 0..110 {
                let p = t.spot((f64::from(i) + 0.5) / 90.0, (f64::from(k) + 0.5) / 110.0);
                // (a car park has asphalt of its own)
                if town.plan.inside(p[0], p[1], 0.0) || town.plan.parked(p[0], p[1]) { continue }
                let road = town.plan.roads.edge_in(p[0], p[1], 1.0, |_| true).map_or(1.0, |h| h.d);
                if town.plan.floored(p[0], p[1]) && road > 0.3 { all += 1; bare += usize::from(!on(p[0], p[1], true) && !on(p[0], p[1], false)) }
                if road < -0.3 { over += usize::from(on(p[0], p[1], true)) }
                // (nor on what is asphalt between two streets, inside the kerb round their corner)
                else if under(p[0], p[1], &|k| k[..2] == [crate::street::WALK, crate::street::PAVEMENT]) { over += usize::from(under(p[0], p[1], &|k| k[0] == crate::street::ROAD)) }
            } }
            (all, bare, over)
        }).make(Ok(vec![])).finish();
        println!("{all} places are paved, {bare} of them bare; {over} on the asphalt");
        assert!(all > 100 && bare * 50 < all && over == 0, "{all} {bare} {over}");
    }
    /// Whoever asks a block for the roads near gets the same answer as whoever asks the plan.
    #[test]
    fn a_block_knows_the_roads_near_it() {
        Work::new(None, move |_| async move {
            let (_, town, _) = town().await;
            let mut some = 0;
            for i in -8..8 { for k in -8..8 {
                let lo = [f64::from(i) * 24.0, f64::from(k) * 24.0];
                let close = town.plan.close(lo, lo.map(|v| v + 24.0), 9.0);
                for n in 0..64 {
                    let (x, z) = (lo[0] + f64::from(n % 8) * 3.4, lo[1] + f64::from(n / 8) * 3.4);
                    for reach in [4.0, 9.0] { let (a, b) = (close.edge_in(x, z, reach), town.plan.edge_in(x, z, reach)); assert!(a == b, "{x} {z}: {a:?} and {b:?}"); some += usize::from(a.is_some()) }
                }
            } }
            assert!(some > 5000, "{some}");
        }).make(Ok(vec![])).finish()
    }
    /// How much work each kind of thing on a tile is, in what is looked at for it (`files::looked`), and how much of that at
    /// most between two breaths. Work and not time, so that a busy machine changes nothing. Where this fails, look first
    /// whether what is new asks for every point what it could ask once for a tile, looks further than it means (`Ways::edge_in`),
    /// or goes on too long without a `breath`. If it is worth its work, write the new number here and say so in the commit.
    #[test]
    fn a_tile_is_no_more_work_than_it_was() {
        const MOST: f64 = 9_000.0;
        const WAS: &[(&str, f64)] = &[("car parks", 2_432.0), ("corners", 2_223.0), ("cover", 2_608.0), ("drives", 15_052.0), ("fronts", 0.0), ("ground", 9.0), ("houses", 36_258.0), ("lamps", 3_973.0), ("lanes", 6_846.0), ("litter", 111_581.0), ("onto the streets", 41_095.0), ("parked cars", 4_025.0), ("photograph", 0.0), ("props", 169.0), ("roads", 327_876.0), ("rows of bays", 13_493.0), ("streams", 118_968.0), ("streets", 18_959.0), ("trails", 2_661.0), ("trees", 59_566.0), ("undergrowth", 64_557.0), ("upkeep", 115_611.0), ("upkeep of the streets", 12.0), ("walks", 167_682.0), ("water", 628.0)];
        let run = || {
            Work::new(None, move |_| async move {
                let (t, town, wet) = town().await;
                let grove = Grove::of([-76.7, 39.0]);
                piedmont_engine::files::slice(piedmont_engine::files::work, f64::INFINITY);
                let before = piedmont_engine::files::long();
                let p = piece(&crate::built_in(), &t, &town, &wet, &grove, None, None, None, Bare(&[])).await;
                assert!(p.ways.len() > 1000 && p.houses.len() > 1000 && !p.trees.is_empty() && !p.props.is_empty() && !p.water.is_empty());
                assert!(before.is_empty());
                piedmont_engine::files::long()
            }).make(Ok(vec![])).finish()
        };
        // (on a thread of its own: what was counted before is another test's)
        let all = std::thread::spawn(run).join().unwrap();
        println!("{}", all.iter().map(|(k, [_, sum])| format!("(\"{k}\", {sum:.0}.0), ")).collect::<String>());
        println!("the longest: {:?}", all.iter().map(|(k, v)| (v[0].round(), k)).max_by(|a, b| a.0.total_cmp(&b.0)));
        let mut bad = vec![];
        for (k, [most, sum]) in &all {
            if *most > MOST { bad.push(format!("{k}: {most:.0} between two breaths, and no more than {MOST:.0} should be")) }
            let was = WAS.iter().find(|w| w.0 == *k).map_or(0.0, |w| w.1);
            if *sum > was * 1.15 + 200.0 { bad.push(format!("{k}: {sum:.0}, which was {was:.0}")) }
        }
        let sum = |i: &mut dyn Iterator<Item = f64>| i.sum::<f64>();
        let (now, was) = (sum(&mut all.values().map(|v| v[1])), sum(&mut WAS.iter().map(|w| w.1)));
        if now < was * 0.7 { bad.push(format!("all of it is {now:.0} and was {was:.0}: that is much better, and the numbers here should say so")) }
        assert!(bad.is_empty(), "a tile takes more work than it did:\n{}", bad.join("\n"));
    }
    /// s: what this thread has had of a processor
    fn own_time() -> f64 { let mut t = libc::timespec { tv_sec: 0, tv_nsec: 0 }; unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut t) }; t.tv_sec as f64 + t.tv_nsec as f64 / 1e9 }
    /// Every piece of a real map, and the longest that any goes on without a breath: a page has a few milliseconds.
    #[test]
    #[ignore = "reads a baked map; says how long each piece takes"]
    fn no_piece_holds_its_breath() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        // the middle of the map; and where most of its brooks with measured banks run together, within 2.5 km of there
        s.settle(0.0, 0.0);
        let parts: Vec<_> = s.nearest().into_iter().filter_map(|t| s.laid(t.key)).flat_map(|l| l.0).collect();
        let points = |w: &Wet| w.streams.iter().filter(|b| b.banks.is_some()).flat_map(|b| b.pts.iter().map(|p| [p[0], -p[1]])).filter(|p| p[0].hypot(p[1]) < 2500.0).map(|p| p.map(f64::to_bits)).collect::<Vec<_>>();
        let brooks: BTreeSet<[u64; 2]> = parts.iter().flat_map(|p| points(&p.water)).chain(points(&s.wet)).collect();
        let brooks: Vec<[f64; 2]> = brooks.into_iter().map(|p| p.map(f64::from_bits)).collect();
        let round = |a: &[f64; 2]| brooks.iter().filter(|b| (a[0] - b[0]).hypot(a[1] - b[1]) < 300.0).count();
        let brook = brooks.iter().step_by(8).max_by_key(|a| round(a)).copied();
        for (what, at) in [("in the middle", Some([0.0; 2])), ("by the brooks", brook)] {
            let Some(at) = at else { println!("AT no brooks here"); continue };
            println!("AT {what}, {at:.0?}");
            timed(&map, &mut s, at);
        }
    }
    /// the town and the water a tile is made with: a map in pieces has both in them
    async fn round(town: Option<Arc<Town>>, laid: Option<(Vec<Arc<Laid>>, [f64; 2], [f64; 2])>, wet: Arc<Wet>) -> Option<(Arc<Town>, Arc<Wet>)> {
        match (town, laid) { (Some(t), _) => Some((t, wet)), (_, Some((parts, lo, hi))) => Some((Arc::new(Town::new(Arc::new(Plan::join(&parts, lo, hi).await))), Arc::new(Wet::join(parts.iter().map(|p| &p.water), lo, hi)))), _ => None }
    }
    fn timed(map: &str, s: &mut Site, at: [f64; 2]) {
        s.settle(at[0], at[1]);
        let town = (!s.pieces()).then(|| Arc::new(Town::new(s.plan.clone())));
        let grove = Arc::new(Grove::of(s.place));
        let (mut most, mut sums) = (0f64, [(0, 0.0, 0.0); 2]);
        let mut card = BTreeMap::new();
        // a number each for all that lies in the streets, the ground, what stands about, and how much of the rest there is: the same as before where a change should change nothing
        let mut look = [0u64; 4];
        for t in s.nearest() {
            let (t, town, laid, grove, wet) = (t.clone(), town.clone(), s.laid(t.key), grove.clone(), s.wet.clone());
            let photo = std::fs::read(format!("{map}/web/{}", t.photo.clone().unwrap_or_default())).map_err(|e| e.to_string());
            let (key, fine) = (t.key, t.fine);
            let run = |w: &mut dyn FnMut() -> bool| { let (mut all, mut worst, mut n) = (0.0, (0.0, 0, ""), 0); loop { let at = Instant::now(); let done = w(); let ms = at.elapsed().as_secs_f64() * 1e3; all += ms; if ms > worst.0 { worst = (ms, n, piedmont_engine::files::did()) } n += 1; if done { break (all, worst, n) } } };
            let mut out = None;
            let mut w = Work::new(None, move |_| round(town, laid, wet)).make(Ok(vec![]));
            let first = run(&mut || { out = w.more(); out.is_some() });
            let Some((town, wet)) = out.flatten() else { println!("{key:?} has no plan"); continue };
            let mut p = None;
            let mut w = Work::new(None, move |b| async move { piece(&crate::built_in(), &t, &town, &wet, &grove, None, Some((b, Form::Etc)), None, Bare(&[])).await }).make(photo);
            let (all, worst, n) = run(&mut || { p = w.more(); p.is_some() });
            let p = p.unwrap();
            {
                let mut mix = |k: usize, v: u32| look[k] = (look[k] ^ u64::from(v)).wrapping_mul(0x9e37_79b9_7f4a_7c15).rotate_left(29);
                for w in &p.ways { for v in w.at { mix(0, v.to_bits()) } for v in [w.road[0], w.road[1], w.road[2], w.lane[0], w.lane[1], w.lane[3]] { mix(0, v.to_bits()) } }
                for v in &p.way_idx { mix(0, *v) }
                for c in &p.ground { for v in c.at { mix(1, v.to_bits()) } for v in c.n { mix(1, v as u32) } }
                for v in &p.idx { mix(1, *v) }
                for c in p.props.iter().chain(&p.litter) { for r in c.m { for v in r { mix(2, v.to_bits()) } } for v in c.tint { mix(2, u32::from_le_bytes(v)) } }
                for c in &p.houses { for v in c.at.iter().chain(&c.wall).chain(&c.kind).chain(&c.hill) { mix(3, v.to_bits()) } mix(3, u32::from_le_bytes(c.tint)); for v in c.n { mix(3, v as u32) } }
                for v in &p.house_idx { mix(3, *v) }
                for w in p.trees.iter().chain(&p.low) { for v in w.at { mix(3, v.to_bits()) } mix(3, w.tall.to_bits()); mix(3, u32::from_le_bytes(w.set)); for v in w.lean { mix(3, v as u32) } }
                mix(3, p.trees.len() as u32); mix(3, p.houses.len() as u32); mix(3, p.feet.len() as u32); mix(3, p.lamps.len() as u32);
            }
            let size = |l: &[Level]| l.iter().map(|l| l.rgba.len()).sum::<usize>();
            for (k, n) in [("ground", p.ground.len() * 28 + p.idx.len() * 4), ("ways", p.ways.len() * 56 + p.way_idx.len() * 4), ("houses", p.houses.len() * 64 + p.house_idx.len() * 4), ("trees", p.trees.len() * 24), ("water", p.water.len() * 36), ("photo", p.photo.as_ref().map_or(0, |p| size(&p.levels))), ("cover", p.cover.as_deref().map_or(0, size))] { *card.entry(k).or_insert(0) += n }
            let sum = &mut sums[usize::from(fine)]; *sum = (sum.0 + 1, sum.1 + first.0, sum.2 + all);
            if fine || worst.0 > 4.0 || first.1.0 > 4.0 { println!("{key:?} {} plan {:.1} ms, the longest {:.1}; {all:.1} ms in {n} breaths, the longest {:.1} (the {}th, {}); {} corners of streets, {} of houses, {} trees", if fine { "fine" } else { "coarse" }, first.0, first.1.0, worst.0, worst.1, worst.2, p.ways.len(), p.houses.len(), p.trees.len()) }
            most = most.max(worst.0).max(first.1.0);
        }
        // Once more without a stop, for what the time goes into: this thread's own time, which others on the machine do not add to, and the least of five.
        for fine in [false, true] {
            let mut least: BTreeMap<&str, [f64; 2]> = BTreeMap::new();
            for _ in 0..5 {
                let mut now: BTreeMap<&str, [f64; 2]> = BTreeMap::new();
                for t in s.nearest().into_iter().filter(|t| t.fine == fine).take(8) {
                    let photo = std::fs::read(format!("{map}/web/{}", t.photo.clone().unwrap_or_default())).map_err(|e| e.to_string());
                    let (t, town, laid, grove, wet) = (t.clone(), town.clone(), s.laid(t.key), grove.clone(), s.wet.clone());
                    now = std::thread::spawn(move || {
                        piedmont_engine::files::slice(own_time, f64::INFINITY);
                        Work::new(None, move |b| async move {
                            piedmont_engine::files::doing("plan");
                            let Some((town, wet)) = round(town, laid, wet).await else { return };
                            piece(&crate::built_in(), &t, &town, &wet, &grove, None, Some((b, Form::Etc)), None, Bare(&[])).await;
                        }).make(photo).finish();
                        for (k, v) in piedmont_engine::files::long() { let e = now.entry(k).or_default(); *e = [e[0].max(v[0]), e[1] + v[1]] }
                        now
                    }).join().unwrap();
                }
                for (k, v) in now { let e = least.entry(k).or_insert([f64::MAX; 2]); *e = [e[0].min(v[0]), e[1].min(v[1])] }
            }
            let mut all: Vec<_> = least.into_iter().collect();
            all.sort_by(|a, b| b.1[1].total_cmp(&a.1[1]));
            println!("OWN up to eight, {}: {:.0} ms", if fine { "fine" } else { "coarse" }, all.iter().map(|a| a.1[1]).sum::<f64>());
            for (k, [most, sum]) in all { println!("OWN   {k:<24} {sum:7.1} ms, the longest step {most:5.1}") }
        }
        println!("coarse, then fine: how many, their plans and the rest, ms: {sums:.0?}");
        println!("the longest breath: {most:.1} ms");
        println!("streets, ground, things and the rest: {look:x?}");
        println!("kB on the card: {:?}", card.iter().map(|(k, n)| (k, n / 1000)).collect::<Vec<_>>());
    }
    /// Trunks that stand on what is laid and drawn, whoever laid it, or in a house: counted from the piece itself and not by the rule that keeps them off it.
    #[test]
    #[ignore = "reads a baked map; says how many trees stand where none can"]
    fn no_tree_stands_on_paving() {
        use crate::street::{DRIVE, LAID, ROAD, WALK};
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        let grove = Arc::new(Grove::of(s.place));
        let (mut done, mut trees, mut on, mut some) = (BTreeSet::new(), 0, [0usize; 5], vec![]);
        for at in [[0.0, 0.0], [600.0, 0.0], [-600.0, 0.0], [0.0, 600.0], [0.0, -600.0]] {
            s.settle(at[0], at[1]);
            let town = (!s.pieces()).then(|| Arc::new(Town::new(s.plan.clone())));
            for t in s.nearest().into_iter().filter(|t| t.fine).cloned().collect::<Vec<_>>() {
                if !done.insert(t.key) { continue }
                let (town, laid, grove, wet, of) = (town.clone(), s.laid(t.key), grove.clone(), s.wet.clone(), t.clone());
                let made = Work::new(None, move |_| async move {
                    let town = match (town, laid) { (Some(t), _) => t, (_, Some((parts, lo, hi))) => Arc::new(Town::new(Arc::new(Plan::join(&parts, lo, hi).await))), _ => return None };
                    let p = piece(&crate::built_in(), &of, &town, &wet, &grove, None, None, None, Bare(&[])).await;
                    Some((p, town))
                }).make(Ok(vec![])).finish();
                let Some((p, town)) = made else { continue };
                let isles: Vec<[f64; 2]> = town.plan.lots.iter().flat_map(|l| l.laid().iter().flat_map(|h| h.isles.iter().map(|i| i.at)).collect::<Vec<_>>()).collect();
                trees += p.trees.len();
                for w in &p.trees {
                    let [x, y, z] = w.at;
                    // (an island of a car park is a kerb with earth in it, on the asphalt)
                    if isles.iter().any(|i| (i[0] - f64::from(x)).abs() + (i[1] - f64::from(z)).abs() < 0.1) { continue }
                    let under = p.way_idx.chunks_exact(3).find_map(|i| {
                        let c = [0, 1, 2].map(|k| &p.ways[i[k] as usize]);
                        let kind = [ROAD, DRIVE, WALK, LAID].iter().position(|k| *k == c[0].kind[0] && c[0].kind[..2] != [WALK, crate::street::PAVEMENT])?;
                        let side = |a: usize, b: usize| (c[b].at[0] - c[a].at[0]) * (z - c[a].at[2]) - (c[b].at[2] - c[a].at[2]) * (x - c[a].at[0]);
                        let d = [side(0, 1), side(1, 2), side(2, 0)];
                        // (what goes over it on a bridge is not under it)
                        ((d.iter().all(|v| *v > 0.0) || d.iter().all(|v| *v < 0.0)) && (c[0].at[1] - y).abs() < 1.2).then_some(kind)
                    });
                    let house = town.plan.buildings.iter().any(|b| piedmont_engine::plan::within(&b.ring, f64::from(x), f64::from(z)));
                    if let Some(k) = under.or(house.then_some(4)) { on[k] += 1; if some.len() < 6 { some.push((k, [x.round(), z.round()])) } }
                }
            }
        }
        println!("PAVING {}: {} tiles, {trees} trees; on roads and car parks {}, drives {}, walks {}, trails {}, in houses {}", map.rsplit('/').next().unwrap(), done.len(), on[0], on[1], on[2], on[3], on[4]);
        println!("PAVING some: {some:?}");
        assert!(std::env::var("COUNT").is_ok() || on.iter().sum::<usize>() == 0, "trees on paving: {on:?}");
    }
    /// Trunks in open water, as it is drawn: deeper than a hand and a bit, or further out than a step. Marsh and swamp are none.
    #[test]
    #[ignore = "reads a baked map; says how many trees stand where none can"]
    fn no_tree_stands_in_water() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        let grove = Arc::new(Grove::of(s.place));
        // round the largest of its ponds as well as round its middle
        let mut ponds: Vec<_> = s.wet.ponds.iter().filter(|p| !p.wetland && p.area < 4e5 && p.ring.iter().all(|q| q[0].abs() < 4000.0 && q[1].abs() < 4000.0)).cloned().collect();
        ponds.sort_by(|a, b| b.area.total_cmp(&a.area));
        let spots: Vec<[f64; 2]> = [[0.0, 0.0], [600.0, 0.0], [-600.0, 0.0], [0.0, 600.0], [0.0, -600.0]].into_iter().chain(ponds.iter().take(8).map(|p| [p.ring[0][0], -p.ring[0][1]])).collect();
        let (mut done, mut trees, mut low, mut bad, mut some, mut leaning) = (BTreeSet::new(), 0, 0, [0; 2], vec![], 0);
        for at in spots {
            s.settle(at[0], at[1]);
            let town = (!s.pieces()).then(|| Arc::new(Town::new(s.plan.clone())));
            for t in s.nearest().into_iter().filter(|t| t.fine).cloned().collect::<Vec<_>>() {
                if !done.insert(t.key) { continue }
                let (town, laid, grove, wet, of) = (town.clone(), s.laid(t.key), grove.clone(), s.wet.clone(), t.clone());
                let made = Work::new(None, move |_| async move {
                    let (town, wet) = match (town, laid) { (Some(t), _) => (t, wet), (_, Some((parts, lo, hi))) => { let w = Wet::join(parts.iter().map(|p| &p.water), lo, hi); (Arc::new(Town::new(Arc::new(Plan::join(&parts, lo, hi).await))), Arc::new(w)) } _ => return None };
                    let p = piece(&crate::built_in(), &of, &town, &wet, &grove, None, None, None, Bare(&[])).await;
                    let c = [of.spot(0.0, 0.0), of.spot(1.0, 1.0)];
                    let drawn = piedmont_engine::water::Drawn::of(&wet, [0, 1].map(|i| c[0][i].min(c[1][i]) - 30.0), [0, 1].map(|i| c[0][i].max(c[1][i]) + 30.0)).await;
                    Some((p, drawn))
                }).make(Ok(vec![])).finish();
                let Some((p, drawn)) = made else { continue };
                (trees, low) = (trees + p.trees.len(), low + p.low.len());
                leaning += p.trees.iter().filter(|t| t.lean != [0; 2]).count();
                for (k, w) in p.trees.iter().map(|t| (0, t)).chain(p.low.iter().map(|t| (1, t))) {
                    let (x, z) = (f64::from(w.at[0]), f64::from(w.at[2]));
                    if trees::drowned(&|x, z| drawn.deep(x, z, t.ground(x, z)?), x, z) { bad[k] += 1; if some.len() < 6 { some.push((k, [x.round(), z.round()])) } }
                }
            }
        }
        println!("WATER {}: {} tiles, {trees} trees, {leaning} of them lean over it, {} stand in it; of {low} low plants {}", map.rsplit('/').next().unwrap(), done.len(), bad[0], bad[1]);
        println!("WATER some: {some:?}");
        assert!(std::env::var("COUNT").is_ok() || bad == [0; 2], "in the water: {bad:?}");
    }
    /// How far short of its road a drive ends, over all of a map's drives near five places: those the map has, and those the engine lays.
    #[test]
    #[ignore = "reads a baked map; says how many drives end before their road"]
    fn every_drive_reaches_its_road() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let mut s = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        // up to so many metres short, and further
        const TO: [f64; 7] = [0.05, 0.5, 1.0, 2.0, 4.0, 8.0, f64::MAX];
        let (mut seen, mut had, mut made, mut some) = (std::collections::HashSet::new(), [0usize; 7], [0usize; 7], vec![]);
        for at in [[0.0, 0.0], [600.0, 0.0], [-600.0, 0.0], [0.0, 600.0], [0.0, -600.0]] {
            s.settle(at[0], at[1]);
            let small = (!s.pieces()).then(|| Arc::new(Town::new(s.plan.clone())));
            for t in s.nearest().into_iter().filter(|t| t.fine).cloned().collect::<Vec<_>>() {
                let laid = s.laid(t.key);
                let town = match (small.clone(), laid) { (Some(t), _) => t, (_, Some((parts, lo, hi))) => Work::new(None, move |_| async move { Arc::new(Town::new(Arc::new(Plan::join(&parts, lo, hi).await))) }).make(Ok(vec![])).finish(), _ => continue };
                let plan = &town.plan;
                let short = |p: [f64; 2]| plan.roads.edge(p[0], p[1], |_| true).map_or(f64::MAX, |h| h.d);
                let key = |p: [f64; 2]| p.map(|v| (v * 10.0).round() as i64);
                for (i, r) in plan.paths.iter().enumerate().filter(|(_, r)| r.name == "driveway") {
                    let (a, b) = (r.line[0], r.line[r.line.len() - 1]);
                    let (da, db) = (short(a), short(b));
                    let (p, d) = if da < db { (a, da) } else { (b, db) };
                    if t.ground(p[0], p[1]).is_none() || !seen.insert(key(p)) { continue }
                    // (one that comes off a lane, another drive or a car park has no road to reach)
                    let joins = plan.paths.iter().enumerate().any(|(k, o)| k != i && o.line.windows(2).any(|w| { let v = [w[1][0] - w[0][0], w[1][1] - w[0][1]]; let u = (((p[0] - w[0][0]) * v[0] + (p[1] - w[0][1]) * v[1]) / (v[0] * v[0] + v[1] * v[1]).max(1e-9)).clamp(0.0, 1.0); (p[0] - w[0][0] - v[0] * u).long(p[1] - w[0][1] - v[1] * u) < o.half + 0.3 })) || plan.lots.iter().any(|l| l.has(p[0], p[1]));
                    if joins { continue }
                    let k = TO.iter().position(|t| d <= *t).unwrap();
                    had[k] += 1;
                    if (2..6).contains(&k) && some.len() < 8 { some.push(([p[0].round(), p[1].round()], (d * 10.0).round() / 10.0)) }
                }
                for (i, b) in plan.buildings.iter().enumerate() {
                    if t.ground(b.mid[0], b.mid[1]).is_none() { continue }
                    let Some(d) = &town.house(i).drive else { continue };
                    let p = [d.line[0][0], -d.line[0][1]];
                    if !seen.insert(key(p)) { continue }
                    let on = plan.paths.line(p[0], p[1], 6.0).is_some_and(|h| h.to < plan.paths[h.who].half + 0.3) || plan.lots.iter().any(|l| l.has(p[0], p[1]));
                    if !on { made[TO.iter().position(|t| short(p) <= *t).unwrap()] += 1 }
                }
            }
        }
        println!("DRIVES {}: short by up to 0.05, 0.5, 1, 2, 4, 8 m and more: the map's {had:?}, the engine's own {made:?}", map.rsplit('/').next().unwrap());
        println!("DRIVES some: {some:?}");
    }
    /// A drive along a real street with all that stands beside it, as a page drives: nothing is waited for.
    #[test]
    #[ignore = "drives on a baked map"]
    fn a_drive_down_a_street() {
        let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-md".into());
        let site = piedmont_os::site(std::path::Path::new(&map)).unwrap();
        let mut g = piedmont_engine::Game::new(piedmont_engine::Start { traffic: 0, ..Default::default() }, Some(site)).unwrap();
        while !g.ready(true).unwrap() {}
        let grove = Arc::new(Grove::of(g.world.site.as_ref().unwrap().place));
        let mut town = None;
        let (mut all, mut did, mut most, mut stood) = (vec![], 0, 0, 0);
        for i in 0..60 * 40 {
            let s = g.world.site.as_mut().unwrap();
            if i % 30 == 0 { for t in s.nearest().into_iter().filter(|t| t.fine && t.posts.get().is_none()).take(if i == 0 { 99 } else { 1 }).cloned().collect::<Vec<_>>() {
                if !s.pieces() && town.is_none() { town = Some(Arc::new(Town::new(s.plan.clone()))) }
                let (town, laid, grove, wet) = (town.clone(), s.laid(t.key), grove.clone(), s.wet.clone());
                let mut w = Work::new(None, move |_| async move {
                    let town = match (town, laid) { (Some(t), _) => t, (_, Some((parts, lo, hi))) => Arc::new(Town::new(Arc::new(Plan::join(&parts, lo, hi).await))), _ => return };
                    piece(&crate::built_in(), &t, &town, &wet, &grove, None, None, None, Bare(&[])).await;
                }).make(Ok(vec![]));
                while w.more().is_none() {}
            } }
            g.world.cruise(16.0, 1.0 / 60.0);
            let at = Instant::now();
            g.frame(1.0 / 60.0);
            all.push(at.elapsed().as_secs_f64() * 1e3);
            // (what comes with the first ground is there before anybody sees it)
            let s = &g.world.solid;
            (did, most, stood) = (did + s.did, most.max(s.did), stood.max(s.posts()));
            // and nobody gets to where the trees are not solid yet
            if i % 60 == 29 {
                let (at, site) = (g.world.here(), g.world.site.as_ref().unwrap());
                let near = site.tiles.values().filter_map(|t| t.posts.get()).map(|p| p.near(at[0], at[2], 25.0)).sum::<usize>();
                assert!(s.posts() >= near, "{} of {near} posts at {} s", s.posts(), i / 60);
            }
        }
        let went = g.world.here();
        println!("{} done in all, {most} in one step at most, {stood} posts at a time at most", did);
        assert!(most <= 2 * piedmont_engine::solid::STEP && stood > 50);
        all.sort_by(f64::total_cmp);
        println!("a picture's steps: {:.2} ms in the middle, {:.2} at 95 %, {:.2} at 99 %, {:.2} at most; now at {went:.0?}", all[1200], all[2280], all[2376], all[2399]);
    }
}
