//! `Files` where there is one thread for everything, as in a page: what is wanted goes out as names, the bytes come back
//! by number, and what is to be made of them is made here, a little for each picture. What is nearest is made first, whoever asked for it.
use crate::files::{doing, slice, Files, Making, Work};
use std::{cell::RefCell, collections::{BTreeMap, HashMap, HashSet, VecDeque}, fmt::Write, rc::Rc};

/// Files that are fetched before the first of them is needed. All of a map's at once would lie here for a minute, unread.
const AHEAD: usize = 16;
/// what every `Fetched` of a page shares; `until`: when to stop making things for this picture, s
#[derive(Default)]
pub struct Post { next: u32, asked: Vec<(f64, u32, String)>, /** asked of the page and not made into anything yet */ open: usize, got: HashMap<u32, Result<Vec<u8>, String>>, /** on their way for somebody who is gone */ gone: HashSet<u32>, /** those of them the page has not been told of */ cut: Vec<u32>, /** somebody is on their way to a place that is not there yet: the ground waits for no scenery */ pub ground: bool, /** how far off each piece of scenery is that was asked for, and whether it is being made */ scenery: BTreeMap<u32, (f64, bool)>, pub until: f64, /** ms of making in all */ pub all: f64, /** ms at a time that things were made here, since this was last asked */ pub made: Vec<f64> }
impl Post {
    /// a number and a name to a line, the nearest first
    pub fn wanted(&mut self) -> String {
        let mut s = String::new();
        while self.open < AHEAD { let Some(i) = least(self.asked.iter().map(|a| a.0)) else { break }; let (_, id, n) = self.asked.remove(i); self.open += 1; let _ = writeln!(s, "{id} {n}"); }
        s
    }
    /// what need not come any more, since this was last asked
    pub fn cut(&mut self) -> Vec<u32> { std::mem::take(&mut self.cut) }
    /// this one is not wanted any more; true: nobody has fetched it yet
    fn drop(&mut self, id: u32) -> bool {
        let n = self.asked.len();
        self.asked.retain(|a| a.1 != id);
        if n != self.asked.len() { return true }
        if self.got.remove(&id).is_some() { self.open -= 1 } else { self.gone.insert(id); self.cut.push(id) }
        false
    }
    pub fn arrived(&mut self, id: u32, bytes: Result<Vec<u8>, String>) { if self.gone.remove(&id) { self.open -= 1 } else { self.got.insert(id, bytes); } }
}
/// which is the least, the first of those that are alike
pub fn least(v: impl Iterator<Item = f64>) -> Option<usize> { v.enumerate().min_by(|a, b| a.1.total_cmp(&b.1)).map(|m| m.0) }
/// `ground`: this one is asked first in each picture, and leaves the time to the scenery when that has something nearer to make
pub struct Fetched<T> { post: Rc<RefCell<Post>>, clock: fn() -> f64, ground: bool, most: f64, out: VecDeque<(u32, Work<T>)>, now: Option<(u32, f64, Making<T>)> }
impl<T> Fetched<T> { pub fn new(post: Rc<RefCell<Post>>, clock: fn() -> f64, ground: bool) -> Self { Fetched { post, clock, ground, most: f64::INFINITY, out: VecDeque::new(), now: None } }
    /// nothing that is asked for here counts as further off than this: somebody is looking at an open map, say
    pub fn within(mut self, most: f64) -> Self { self.most = most; self }
}
impl<T> Drop for Fetched<T> {
    /// what it still waited for is nobody's: what was not fetched yet is not, and the rest makes room as it comes
    fn drop(&mut self) {
        let p = &mut *self.post.borrow_mut();
        if let Some(n) = &self.now { p.scenery.remove(&n.0); }
        for (id, w) in &self.out {
            p.scenery.remove(id);
            if w.name.is_some() { p.drop(*id); } else { p.got.remove(id); }
        }
    }
}
impl<T> Files<T> for Fetched<T> {
    fn want(&mut self, w: Work<T>) {
        let off = w.off.min(self.most);
        let w = w.off(off);
        let p = &mut *self.post.borrow_mut();
        p.next += 1;
        match &w.name { Some(n) => p.asked.push((w.off, p.next, n.clone())), None => { p.got.insert(p.next, Ok(vec![])); } }
        if !self.ground { p.scenery.insert(p.next, (w.off, false)); }
        self.out.push_back((p.next, w));
    }
    /// (a page cannot wait: it would keep the bytes from coming)
    fn arrived(&mut self, _: bool) -> Option<T> {
        // (what was left behind is not waited for: whoever wanted it is told so, and it makes room for what is wanted now)
        for (id, w) in self.out.iter_mut().filter(|o| o.1.name.is_some() && o.1.left()) { let p = &mut *self.post.borrow_mut(); p.drop(*id); w.name = None; p.got.insert(*id, Ok(vec![])); }
        let (from, until) = ((self.clock)(), self.post.borrow().until);
        let mut made = None;
        while made.is_none() && (self.clock)() < until {
            let p = &mut *self.post.borrow_mut();
            let next = if let Some(n) = &self.now { (usize::MAX, n.1) } else {
                let there: Vec<(usize, f64)> = self.out.iter().enumerate().filter(|(_, o)| p.got.contains_key(&o.0)).map(|(i, o)| (i, o.1.off)).collect();
                let Some(i) = least(there.iter().map(|t| t.1)) else { break };
                there[i]
            };
            if self.ground && !p.ground && p.scenery.iter().any(|(id, (off, begun))| *off < next.1 && (*begun || p.got.contains_key(id))) { break }
            if self.now.is_none() {
                let Some((bytes, (id, w))) = self.out.get(next.0).and_then(|o| p.got.remove(&o.0)).zip(self.out.remove(next.0)) else { break };
                if w.name.is_some() { p.open -= 1 }
                if let Some(s) = p.scenery.get_mut(&id) { s.1 = true }
                doing(std::any::type_name::<T>());
                self.now = Some((id, w.off, w.make(bytes)));
            }
            slice(self.clock, until);
            made = self.now.as_mut().and_then(|n| n.2.more());
            if made.is_some() { if let Some(n) = self.now.take() { p.scenery.remove(&n.0); } }
        }
        let ms = ((self.clock)() - from) * 1000.0;
        if ms > 0.0 { let p = &mut *self.post.borrow_mut(); p.made.push(ms); p.all += ms }
        made
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{atomic::{AtomicBool, Ordering::Relaxed}, Arc};
    #[test]
    fn what_was_left_makes_room() {
        let post = Rc::new(RefCell::new(Post { until: 1.0, ..Post::default() }));
        let mut f: Fetched<(usize, usize)> = Fetched::new(post.clone(), || 0.0, true);
        let gone = Arc::new(AtomicBool::new(false));
        for i in 0..40 { let g = gone.clone(); f.want(Work::new(Some(format!("old{i}")), move |b| async move { (i, b.unwrap().len()) }).off(1.0).unless(move || g.load(Relaxed))) }
        let ids = |s: String| s.lines().map(|l| l.split(' ').next().unwrap().parse::<u32>().unwrap()).collect::<Vec<_>>();
        let sent = ids(post.borrow_mut().wanted());
        assert_eq!(sent.len(), AHEAD);
        post.borrow_mut().arrived(sent[0], Ok(vec![0; 9]));
        assert_eq!(f.arrived(false), Some((0, 9)));
        gone.store(true, Relaxed);
        f.want(Work::new(Some("new".into()), |b| async move { (99, b.unwrap().len()) }).off(5.0));
        // all the old ones are done with, and those that are on their way need not come
        let mut told = vec![];
        while let Some(t) = f.arrived(false) { told.push(t) }
        assert_eq!((told.len(), told.iter().all(|t| t.1 == 0)), (39, true));
        assert_eq!(post.borrow_mut().cut(), sent[1..]);
        let new = post.borrow_mut().wanted();
        assert!(new.ends_with(" new\n"), "{new}");
        for i in &sent[1..] { post.borrow_mut().arrived(*i, Err("cut".into())) }
        post.borrow_mut().arrived(ids(new)[0], Ok(vec![1; 4]));
        assert_eq!((f.arrived(false), post.borrow().open), (Some((99, 4)), 0));
    }
}
