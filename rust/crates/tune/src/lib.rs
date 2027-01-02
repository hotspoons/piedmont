//! Numbers that can be turned while the game runs, each described beside the code that owns it (`knobs!`), so that a
//! subsystem that goes takes its rows with it. A panel is handed the owners (`Tuned`) and knows nothing of any one of
//! them; there is no list of all numbers anywhere. Each row names the scene its number shows in, and a test
//! (`app/tests/tuning.rs`) goes there, moves it to both ends, and fails if neither the game nor the picture is another.

/// One number. `range`: the least, the most and the step; a step of 1 from 0 to 1 is a switch. `base`: what it comes with; `scene`: where it shows, one of those the test can play.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Row { pub key: &'static str, pub name: &'static str, pub unit: &'static str, pub range: [f64; 3], pub base: f64, pub help: &'static str, pub scene: &'static str }
impl Row {
    /// the nearest to `v` that it can be; none for what is no number
    pub fn fit(&self, v: f64) -> Option<f64> { self.fit_in(self.range, v) }
    /// the same, in a range that is this map's and not the row's own
    pub fn fit_in(&self, [least, most, step]: [f64; 3], v: f64) -> Option<f64> {
        // (cut to what is written: 0.65 and not 0.6500000000000001)
        v.is_finite().then(|| { let v = (least + ((v.clamp(least, most) - least) / step).round() * step).min(most); (v * 1e6).round() / 1e6 })
    }
    pub fn switch(&self) -> bool { self.range == [0.0, 1.0, 1.0] }
}
/// Whoever has numbers to be turned. `set` is given what `Row::fit` gave back.
pub trait Tuned {
    /// what a kept value is known by, with the row's key behind it: `light.exposure`
    fn id(&self) -> &'static str;
    fn title(&self) -> &'static str;
    fn rows(&self) -> &'static [Row];
    /// none: it has no such row
    fn get(&self, key: &str) -> Option<f64>;
    fn set(&mut self, key: &str, v: f64);
    /// what it comes with, where that is another for each: a car's own handling
    fn base(&self, row: &Row) -> f64 { row.base }
    /// the least, the most and the step, where those are this map's: a water level runs from the lowest ground here to the highest
    fn span(&self, row: &Row) -> [f64; 3] { row.range }
    /// sets of values that have a name, each a value for every one of `rows`, in their order
    fn presets(&self) -> &'static [(&'static str, &'static [f64])] { &[] }
    /// lines that are only read: what it does just now
    fn says(&self) -> Vec<String> { vec![] }
}
/// A struct of numbers with the rows that describe them. A number without a description cannot be written this way.
///
/// ```
/// piedmont_tune::knobs! {
///     /// how it rains
///     pub struct Rain "rain", "Rain" in "rain" {
///         much: "How much", "x", [0.0, 3.0, 0.05], 1.0, "Drops in the air, against what the weather has.";
///         soak: "Ground gets wet", "/s", [0.01, 2.0, 0.01], 0.5, "How fast." in "weather";
///     }
/// }
/// assert_eq!(Rain::default().much, 1.0);
/// ```
#[macro_export]
macro_rules! knobs {
    ($(#[$doc:meta])* $v:vis struct $n:ident $id:literal, $title:literal in $scene:literal { $($f:ident: $name:literal, $unit:literal, [$least:expr, $most:expr, $step:expr], $base:expr, $help:literal $(in $at:literal)?;)+ }) => {
        $(#[$doc])* #[derive(Clone, Copy, Debug, PartialEq)] $v struct $n { $(#[doc = $help] pub $f: f64),+ }
        impl Default for $n { fn default() -> Self { $n { $($f: $base),+ } } }
        $crate::knobs! { for $n $id, $title in $scene { $($f: $name, $unit, [$least, $most, $step], $base, $help $(in $at)?;)+ } }
    };
    // (some numbers of a struct that has more to it)
    (for $n:ident $id:literal, $title:literal in $scene:literal { $($f:ident: $name:literal, $unit:literal, [$least:expr, $most:expr, $step:expr], $base:expr, $help:literal $(in $at:literal)?;)+ }) => {
        impl $n { pub const ROWS: &'static [$crate::Row] = &[$($crate::Row { key: stringify!($f), name: $name, unit: $unit, range: [$least, $most, $step], base: $base, help: $help, scene: $crate::scene(&[$scene $(, $at)?]) }),+]; }
        impl $crate::Tuned for $n {
            fn id(&self) -> &'static str { $id }
            fn title(&self) -> &'static str { $title }
            fn rows(&self) -> &'static [$crate::Row] { Self::ROWS }
            fn get(&self, key: &str) -> Option<f64> { match key { $(stringify!($f) => Some(self.$f),)+ _ => None } }
            fn set(&mut self, key: &str, v: f64) { match key { $(stringify!($f) => self.$f = v,)+ _ => {} } }
        }
    };
}
/// a row's own scene if it names one, or its owner's
pub const fn scene(s: &[&'static str]) -> &'static str { s[s.len() - 1] }
/// What is wrong with an owner's rows, for its tests: one that cannot be what it comes with, or that keeps nothing.
pub fn faults(t: &mut dyn Tuned) -> Vec<String> {
    let mut bad = vec![];
    let id = t.id();
    for (i, r) in t.rows().iter().enumerate() {
        let [least, most, step] = t.span(r);
        let base = t.base(r);
        if !(least < most && step > 0.0) { bad.push(format!("{id}.{}: a range of {least} to {most} by {step}", r.key)) }
        if r.fit_in(t.span(r), base).is_none_or(|v| (v - base).abs() > step * 0.51) || base < least || base > most { bad.push(format!("{id}.{}: it comes with {base}, which it cannot be", r.key)) }
        if r.name.is_empty() || r.help.is_empty() { bad.push(format!("{id}.{}: nobody can tell what it does", r.key)) }
        if t.rows()[..i].iter().any(|o| o.key == r.key) { bad.push(format!("{id}.{}: twice", r.key)) }
        let Some(was) = t.get(r.key) else { bad.push(format!("{id}.{}: it cannot be read", r.key)); continue };
        let to = r.fit_in(t.span(r), if (most - was).abs() > (was - least).abs() { most } else { least }).unwrap_or(least);
        t.set(r.key, to);
        if t.get(r.key).is_none_or(|v| (v - to).abs() > 1e-4 * to.abs().max(1.0)) { bad.push(format!("{id}.{}: set to {to}, it is {:?}", r.key, t.get(r.key))) }
        t.set(r.key, was);
    }
    for (n, v) in t.presets() { if v.len() != t.rows().len() || t.rows().iter().zip(*v).any(|(r, v)| *v < r.range[0] || *v > r.range[1]) { bad.push(format!("{id}, preset {n}: not a value for every row, or one out of its range")) } }
    bad
}
/// The rows that change nothing: `seen` is all that comes of the numbers, written out, and it is the same with the row at both ends of its range.
pub fn idle<T: Tuned + Clone>(t: &T, seen: impl Fn(&T) -> String) -> Vec<&'static str> {
    let of = |r: &Row, v: f64| { let mut t = t.clone(); t.set(r.key, v); seen(&t) };
    t.rows().iter().filter(|r| of(r, r.range[0]) == of(r, r.range[1])).map(|r| r.key).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    knobs! {
        struct Two "two", "Two" in "day" {
            much: "Much", "x", [0.0, 2.0, 0.05], 1.0, "How much.";
            on: "On", "", [0.0, 1.0, 1.0], 0.0, "Whether." in "night";
        }
    }
    #[test]
    fn a_struct_of_numbers_describes_itself() {
        let mut t = Two::default();
        assert_eq!(faults(&mut t), Vec::<String>::new());
        assert_eq!(t, Two { much: 1.0, on: 0.0 });
        t.set("much", 1.5);
        assert!(t.much == 1.5 && t.get("much") == Some(1.5) && t.get("none").is_none() && Two::ROWS[1].switch());
        assert_eq!([Two::ROWS[0].scene, Two::ROWS[1].scene], ["day", "night"]);
        assert_eq!([Two::ROWS[0].fit(0.6123), Two::ROWS[0].fit(9.0), Two::ROWS[0].fit(f64::NAN)], [Some(0.6), Some(2.0), None]);
    }
    /// a row that reads or writes nothing is found
    #[test]
    fn a_dead_row_is_a_fault() {
        struct Dead;
        impl Tuned for Dead {
            fn id(&self) -> &'static str { "dead" }
            fn title(&self) -> &'static str { "Dead" }
            fn rows(&self) -> &'static [Row] { Two::ROWS }
            fn get(&self, key: &str) -> Option<f64> { (key == "much").then_some(1.0) }
            fn set(&mut self, _: &str, _: f64) {}
        }
        let f = faults(&mut Dead);
        assert!(f.len() == 2 && f[0].contains("dead.much: set to") && f[1].contains("dead.on: it cannot be read"), "{f:?}");
    }
}
