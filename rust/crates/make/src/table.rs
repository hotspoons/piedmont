//! Who makes what: one table for the built-in and for everybody else's.
//! Asked first is the outermost layer that has somebody for the name; in a layer the finest name, and of the same name whoever came last.
use crate::{Ask, Made, Maker};
use std::{future::Future, pin::Pin};
use std::sync::{atomic::{AtomicU32, AtomicU64, Ordering::Relaxed}, Arc, Mutex};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Layer { BuiltIn, Plugin, Game }
/// What somebody makes things for: all of a name, or fewer. Everything that is named has to fit.
#[derive(Clone, Default, Debug)]
pub struct Claim { /** these alone */ pub ids: Vec<[u64; 2]>, /** west, north, east, south, m */ pub area: Option<[f64; 4]>, /** a tag of the map, and what it is */ pub tag: Option<(String, String)> }
impl Claim {
    fn fits(&self, a: &Ask) -> bool {
        let [x, z] = a.facts.mid;
        (self.ids.is_empty() || self.ids.contains(&a.id)) && self.area.is_none_or(|[w, n, e, s]| x >= w && x <= e && z >= n && z <= s) && self.tag.as_ref().is_none_or(|(k, v)| a.facts.tag(k) == v)
    }
}
struct Row { name: String, by: String, layer: Layer, claim: Claim, maker: Arc<dyn Maker>, asked: AtomicU64, corners: AtomicU64, failed: AtomicU32 }
/// what a maker has done so far
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Said { pub name: String, pub by: String, pub version: u32, pub asked: u64, pub corners: u64, pub failed: u32 }
/// so many times somebody may fail before nobody asks them any more
const PATIENCE: u32 = 3;

/// A copy asks the same makers, and what they did and what went wrong is told by either.
#[derive(Clone, Default)]
pub struct Table { /** the one that is asked first comes first */ rows: Vec<Arc<Row>>, wrong: Arc<Mutex<Vec<String>>> }
impl Table {
    /// `name`: `building.house`, or `building` for all of them; `by`: whose it is, for the report
    pub fn put(&mut self, layer: Layer, name: &str, by: &str, claim: Claim, maker: Arc<dyn Maker>) {
        let fine = |n: &str| n.split('.').count();
        let at = self.rows.iter().position(|r| (layer, fine(name)) >= (r.layer, fine(&r.name))).unwrap_or(self.rows.len());
        self.rows.insert(at, Arc::new(Row { name: name.into(), by: by.into(), layer, claim, maker, asked: 0.into(), corners: 0.into(), failed: 0.into() }));
    }
    /// The layer whose maker is asked for such a thing; none: nobody makes it.
    pub fn whose(&self, ask: &Ask) -> Option<Layer> { self.next(0, ask).map(|i| self.rows[i].layer) }
    fn next(&self, from: usize, ask: &Ask) -> Option<usize> {
        let named = |n: &str| ask.kind.strip_prefix(n).is_some_and(|r| r.is_empty() || r.starts_with('.'));
        (from..self.rows.len()).find(|i| { let r = &self.rows[*i]; named(&r.name) && r.failed.load(Relaxed) < PATIENCE && r.claim.fits(ask) })
    }
    /// Has it made. Who made it: the layer; none: nobody could, and `out` is empty.
    pub async fn make(&self, ask: &Ask<'_>, out: &mut Made) -> Option<Layer> { self.from(0, ask, out).await }
    /// Has it made beside all that is in `all`. The engine's own maker writes straight onto it, as there is nothing to
    /// check and a town is many corners to copy; what anybody else makes is made on `sheet`, looked at, and added.
    pub async fn add(&self, ask: &Ask<'_>, all: &mut Made, sheet: &mut Made) -> Option<Layer> {
        let mut from = 0;
        if let Some(i) = self.next(0, ask).filter(|i| self.rows[*i].layer == Layer::BuiltIn) {
            let (r, was) = (&self.rows[i], [all.corners.len(), all.plain.len(), all.fronts.len()]);
            let said = r.maker.make(ask, Inner { table: self, from: i + 1 }, all).await;
            r.asked.fetch_add(1, Relaxed);
            let Err(e) = said else { r.corners.fetch_add((all.corners.len() - was[0]) as u64, Relaxed); return Some(Layer::BuiltIn) };
            all.corners.truncate(was[0]);
            all.plain.truncate(was[1]);
            all.fronts.truncate(was[2]);
            self.failed(r, e);
            from = i + 1
        }
        let who = self.from(from, ask, sheet).await;
        let first = all.corners.len() as u32;
        all.corners.extend_from_slice(&sheet.corners);
        all.plain.extend(sheet.plain.iter().map(|i| first + i));
        all.fronts.extend(sheet.fronts.iter().map(|i| first + i));
        all.openings.extend_from_slice(&sheet.openings);
        who
    }
    fn failed(&self, r: &Row, e: String) {
        r.failed.fetch_add(1, Relaxed);
        if let Ok(mut w) = self.wrong.lock() { w.push(format!("{} by {}: {e}", r.name, r.by)) }
    }
    async fn from(&self, mut from: usize, ask: &Ask<'_>, out: &mut Made) -> Option<Layer> {
        while let Some(i) = self.next(from, ask) {
            let r = &self.rows[i];
            out.clear();
            let said = r.maker.make(ask, Inner { table: self, from: i + 1 }, out).await;
            r.asked.fetch_add(1, Relaxed);
            // (the built-in ones are tested, and there are a great many of what they make)
            let wrong = match said { Err(e) => Some(e), Ok(()) if r.layer == Layer::BuiltIn => None, Ok(()) => out.wrong() };
            let Some(e) = wrong else { r.corners.fetch_add(out.corners.len() as u64, Relaxed); return Some(r.layer) };
            self.failed(r, e);
            from = i + 1;
        }
        out.clear();
        None
    }
    pub fn said(&self) -> Vec<Said> { self.rows.iter().map(|r| Said { name: r.name.clone(), by: r.by.clone(), version: r.maker.version(), asked: r.asked.load(Relaxed), corners: r.corners.load(Relaxed), failed: r.failed.load(Relaxed) }).collect() }
    /// what went wrong since somebody last asked
    pub fn wrong(&self) -> Vec<String> { self.wrong.lock().map(|mut w| std::mem::take(&mut *w)).unwrap_or_default() }
}
/// Everybody a maker stands before: what would be there without it.
#[derive(Clone, Copy)]
pub struct Inner<'a> { table: &'a Table, from: usize }
impl Inner<'_> {
    /// has them make it, into an `out` of its own or the maker's
    pub fn make<'b>(&'b self, ask: &'b Ask<'b>, out: &'b mut Made) -> Pin<Box<dyn Future<Output = Option<Layer>> + Send + 'b>> { Box::pin(self.table.from(self.from, ask, out)) }
}
