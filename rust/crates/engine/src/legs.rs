//! Can one drive there, and back again? Over the streets as the traffic knows them, with their one-way streets and with the turns
//! there are, from data to data. A way by the roads of a whole map (`route.rs`) comes from a file that is read when somebody asks for
//! one; this is for a level that is made at once and must not send anybody where no road goes.
use piedmont_core::net::Network;

/// a road of the network, and metres along its line
pub type At = (usize, f64);
/// m: a car that has just gone by its turning still gets it
const SLACK: f64 = 5.0;

pub struct Legs<'a> { net: &'a Network, /** for every road, there and back: where one comes in from, by which stretch, how far along that, and how far along this */ into: Vec<Vec<(usize, f64, f64)>> }
impl<'a> Legs<'a> {
    pub fn new(net: &'a Network) -> Self {
        let mut into = vec![vec![]; net.roads.len() * 2];
        for (k, arms) in net.ahead.iter().enumerate() { for a in arms { for m in net.moves(*a) { let b = net.arms[m.arm]; into[b.road * 2 + 1 - b.dir].push((k, net.arms[*a].line, b.out)) } } }
        Legs { net, into }
    }
    /// where a place (metres east and north) is on the road of that name
    pub fn at(&self, id: &str, p: [f64; 2]) -> Option<At> {
        self.net.roads.iter().enumerate().filter(|r| r.1.id == id).map(|(i, r)| {
            let n = (r.length / 5.0).ceil().max(1.0) as usize;
            let (d, s) = (0..=n).map(|k| { let s = r.length * k as f64 / n as f64; let q = r.line.at(s); ((q[0] - p[0]).hypot(q[1] - p[1]), s) }).min_by(|a, b| a.0.total_cmp(&b.0)).unwrap_or((f64::MAX, 0.0));
            (d, (i, s))
        }).min_by(|a, b| a.0.total_cmp(&b.0)).filter(|a| a.0 < 30.0).map(|a| a.1)
    }
    /// The roads one can go to from there and come back from: for each where that begins and where it ends, metres along its line.
    /// Whoever is on a road that goes both ways can turn round on it.
    pub fn round(&self, at: At) -> Vec<Option<[f64; 2]>> {
        let (there, back) = (self.flood(at, false), self.flood(at, true));
        (0..self.net.roads.len()).map(|r| {
            // (a road that goes one way is driven along its line)
            let (a, b) = (there[r * 2]?, back[r * 2]?);
            (a <= b + SLACK).then_some([a, b])
        }).collect()
    }
    /// for every stretch from where on it can be reached; `back`: up to where one still gets to `at` from it
    fn flood(&self, (road, s): At, back: bool) -> Vec<Option<f64>> {
        let mut out: Vec<Option<f64>> = vec![None; self.into.len()];
        let mut todo = vec![];
        let put = |out: &mut Vec<Option<f64>>, todo: &mut Vec<usize>, k: usize, t: f64| {
            let r = &self.net.roads[k / 2];
            let all = if back { r.length } else { 0.0 };
            for (k, t) in if r.two_way { [(k, all), (k ^ 1, all)] } else { [(k, t); 2] } {
                if out[k].is_none_or(|o| if back { t > o } else { t < o }) { out[k] = Some(t); todo.push(k) }
            }
        };
        put(&mut out, &mut todo, road * 2, s);
        while let Some(k) = todo.pop() {
            let t = out[k].unwrap_or(0.0);
            if back { for &(from, line, here) in &self.into[k] { if here <= t + SLACK { put(&mut out, &mut todo, from, line) } } }
            else { for a in &self.net.ahead[k] { if self.net.arms[*a].line >= t - SLACK { for m in self.net.moves(*a) { let b = self.net.arms[m.arm]; put(&mut out, &mut todo, b.road * 2 + 1 - b.dir, b.out) } } } }
        }
        out
    }
}
/// is it on what `round` said?
pub fn on(round: &[Option<[f64; 2]>], (road, s): At) -> bool { round[road].is_some_and(|[a, b]| s >= a - SLACK && s <= b + SLACK) }

#[cfg(test)]
mod tests {
    use super::*;
    /// A square of streets, a one-way street that leaves it for good, one that comes in from outside, and one that nothing joins
    #[test]
    fn it_is_no_errand_where_one_cannot_come_back_from() {
        let mut t = String::from("W 3.6\n");
        for r in ["a 2 1 11 - 0 0 200 0", "b 1 0 11 - 200 0 200 200", "c 1 0 11 - 200 200 0 200", "d 1 0 11 - 0 200 0 0", "out 1 0 11 - 200 0 400 0", "in 1 0 11 - -200 0 0 0", "alone 2 1 11 - 0 900 200 900"] { t += &format!("R {r}\n") }
        let net = Network::read(&t).unwrap();
        let l = Legs::new(&net);
        let of = |id: &str, x: f64, y: f64| l.at(id, [x, y]).unwrap();
        for from in [of("a", 100.0, 0.0), of("c", 100.0, 200.0)] {
            let all = l.round(from);
            assert_eq!(["a", "b", "c", "d", "out", "in", "alone"].map(|id| { let k = net.roads.iter().position(|r| r.id == id).unwrap(); on(&all, (k, 100.0)) }), [true, true, true, true, false, false, false]);
        }
        assert!(l.at("alone", [100.0, 0.0]).is_none() && l.at("nowhere", [0.0, 0.0]).is_none());
    }
}
