//! `Files` over a page's `fetch`: what is wanted goes out as names, the bytes come back by number, and what is to be
//! made of them is made here, a little for each picture.
use piedmont_engine::files::{Files, Work};
use std::{cell::RefCell, collections::HashMap, collections::VecDeque, fmt::Write, rc::Rc};

/// what every `Fetched` of a page shares; `left`: how much may still be made for this picture
#[derive(Default)]
pub struct Post { next: u32, asked: Vec<(u32, String)>, got: HashMap<u32, Result<Vec<u8>, String>>, pub left: u32 }
impl Post {
    pub fn wanted(&mut self) -> String { let mut s = String::new(); for (i, n) in self.asked.drain(..) { let _ = writeln!(s, "{i} {n}"); } s }
    pub fn arrived(&mut self, id: u32, bytes: Result<Vec<u8>, String>) { self.got.insert(id, bytes); }
}
pub struct Fetched<T> { post: Rc<RefCell<Post>>, out: VecDeque<(u32, Work<T>)> }
impl<T> Fetched<T> { pub fn new(post: Rc<RefCell<Post>>) -> Self { Fetched { post, out: VecDeque::new() } } }
impl<T> Files<T> for Fetched<T> {
    fn want(&mut self, w: Work<T>) {
        let p = &mut *self.post.borrow_mut();
        p.next += 1;
        match &w.name { Some(n) => p.asked.push((p.next, n.clone())), None => { p.got.insert(p.next, Ok(vec![])); } }
        self.out.push_back((p.next, w));
    }
    /// (a page cannot wait: it would keep the bytes from coming)
    fn arrived(&mut self, _: bool) -> Option<T> {
        let (w, bytes) = {
            let p = &mut *self.post.borrow_mut();
            if p.left == 0 { return None }
            let i = self.out.iter().position(|(id, _)| p.got.contains_key(id))?;
            p.left -= 1;
            let (id, w) = self.out.remove(i)?;
            (w, p.got.remove(&id)?)
        };
        Some(w.make(bytes))
    }
}
