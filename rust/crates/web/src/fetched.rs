//! `Files` over a page's `fetch`: what is wanted goes out as names, the bytes come back by number, and what is to be
//! made of them is made here, a little for each picture.
use piedmont_engine::files::{doing, slice, Files, Making, Work};
use std::{cell::RefCell, collections::{HashMap, HashSet, VecDeque}, fmt::Write, rc::Rc};

/// Files that are fetched before the first of them is needed. All of a map's at once would lie here for a minute, unread.
const AHEAD: usize = 16;
/// what every `Fetched` of a page shares; `until`: when to stop making things for this picture, s
#[derive(Default)]
pub struct Post { next: u32, asked: VecDeque<(u32, String)>, /** and before all those */ soon: VecDeque<(u32, String)>, /** asked of the page and not made into anything yet */ open: usize, got: HashMap<u32, Result<Vec<u8>, String>>, /** on their way for somebody who is gone */ gone: HashSet<u32>, pub until: f64, /** ms of making in all */ pub all: f64, /** ms at a time that things were made here, since this was last asked */ pub made: Vec<f64> }
impl Post {
    pub fn wanted(&mut self) -> String { let mut s = String::new(); while self.open < AHEAD { let Some((i, n)) = self.soon.pop_front().or_else(|| self.asked.pop_front()) else { break }; self.open += 1; let _ = writeln!(s, "{i} {n}"); } s }
    pub fn arrived(&mut self, id: u32, bytes: Result<Vec<u8>, String>) { if self.gone.remove(&id) { self.open -= 1 } else { self.got.insert(id, bytes); } }
}
pub struct Fetched<T> { post: Rc<RefCell<Post>>, out: VecDeque<(u32, Work<T>)>, now: Option<Making<T>> }
impl<T> Fetched<T> { pub fn new(post: Rc<RefCell<Post>>) -> Self { Fetched { post, out: VecDeque::new(), now: None } } }
impl<T> Drop for Fetched<T> {
    /// what it still waited for is nobody's: what was not fetched yet is not, and the rest makes room as it comes
    fn drop(&mut self) {
        let p = &mut *self.post.borrow_mut();
        for (id, w) in &self.out {
            let n = p.asked.len() + p.soon.len();
            p.asked.retain(|a| a.0 != *id);
            p.soon.retain(|a| a.0 != *id);
            let sent = w.name.is_some() && n == p.asked.len() + p.soon.len();
            if p.got.remove(id).is_some() { if sent { p.open -= 1 } } else if sent { p.gone.insert(*id); }
        }
    }
}
impl<T> Files<T> for Fetched<T> {
    fn want(&mut self, w: Work<T>) {
        let p = &mut *self.post.borrow_mut();
        p.next += 1;
        match &w.name { Some(n) => { let to = if w.first { &mut p.soon } else { &mut p.asked }; to.push_back((p.next, n.clone())) } None => { p.got.insert(p.next, Ok(vec![])); } }
        self.out.push_back((p.next, w));
    }
    /// (a page cannot wait: it would keep the bytes from coming)
    fn arrived(&mut self, _: bool) -> Option<T> {
        let (from, until) = (crate::now(), self.post.borrow().until);
        let mut made = None;
        while made.is_none() && crate::now() < until {
            if self.now.is_none() {
                let p = &mut *self.post.borrow_mut();
                let Some(i) = self.out.iter().position(|(id, w)| w.first && p.got.contains_key(id)).or_else(|| self.out.iter().position(|(id, _)| p.got.contains_key(id))) else { break };
                let Some((bytes, (_, w))) = self.out.get(i).and_then(|o| p.got.remove(&o.0)).zip(self.out.remove(i)) else { break };
                if w.name.is_some() { p.open -= 1 }
                doing(std::any::type_name::<T>());
                self.now = Some(w.make(bytes));
            }
            slice(crate::now, until);
            made = self.now.as_mut().and_then(Making::more);
            if made.is_some() { self.now = None }
        }
        let ms = (crate::now() - from) * 1000.0;
        if ms > 0.0 { let p = &mut *self.post.borrow_mut(); p.made.push(ms); p.all += ms }
        made
    }
}
