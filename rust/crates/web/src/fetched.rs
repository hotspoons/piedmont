//! `Files` over a page's `fetch`: what is wanted goes out as names, the bytes come back by number, and what is to be
//! made of them is made here, a little for each picture.
use piedmont_engine::files::{Files, Making, Work};
use std::{cell::RefCell, collections::HashMap, collections::VecDeque, fmt::Write, rc::Rc};

/// what every `Fetched` of a page shares; `until`: when to stop making things for this picture, s
#[derive(Default)]
pub struct Post { next: u32, asked: Vec<(u32, String)>, got: HashMap<u32, Result<Vec<u8>, String>>, pub until: f64, /** ms at a time that things were made here, since this was last asked */ pub made: Vec<f64> }
impl Post {
    pub fn wanted(&mut self) -> String { let mut s = String::new(); for (i, n) in self.asked.drain(..) { let _ = writeln!(s, "{i} {n}"); } s }
    pub fn arrived(&mut self, id: u32, bytes: Result<Vec<u8>, String>) { self.got.insert(id, bytes); }
}
pub struct Fetched<T> { post: Rc<RefCell<Post>>, out: VecDeque<(u32, Work<T>)>, now: Option<Making<T>> }
impl<T> Fetched<T> { pub fn new(post: Rc<RefCell<Post>>) -> Self { Fetched { post, out: VecDeque::new(), now: None } } }
impl<T> Files<T> for Fetched<T> {
    fn want(&mut self, w: Work<T>) {
        let p = &mut *self.post.borrow_mut();
        p.next += 1;
        match &w.name { Some(n) => p.asked.push((p.next, n.clone())), None => { p.got.insert(p.next, Ok(vec![])); } }
        self.out.push_back((p.next, w));
    }
    /// (a page cannot wait: it would keep the bytes from coming)
    fn arrived(&mut self, _: bool) -> Option<T> {
        let (from, until) = (crate::now(), self.post.borrow().until);
        let mut made = None;
        while made.is_none() && crate::now() < until {
            if self.now.is_none() {
                let p = &mut *self.post.borrow_mut();
                let Some(i) = self.out.iter().position(|(id, _)| p.got.contains_key(id)) else { break };
                let Some((bytes, (_, w))) = self.out.get(i).and_then(|o| p.got.remove(&o.0)).zip(self.out.remove(i)) else { break };
                self.now = Some(w.make(bytes));
            }
            made = self.now.as_mut().and_then(Making::more);
            if made.is_some() { self.now = None }
        }
        let ms = (crate::now() - from) * 1000.0;
        if ms > 0.0 { self.post.borrow_mut().made.push(ms) }
        made
    }
}
