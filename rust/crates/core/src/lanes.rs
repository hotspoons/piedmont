//! One, two or four numbers at a time, behind one name, so an algorithm is written once. `f64` and `f32` are the
//! plain versions; `f64x2` and `f32x4` are SSE2, NEON or wasm simd128, whichever the build has (the `wide` crate).
use core::ops::{Add, Mul, Sub};
use wide::{f32x4, f64x2};

pub trait Num: Copy + Default + Send + Sync {
    fn of(v: f64) -> Self;
    fn to(self) -> f64;
}
impl Num for f64 {
    #[inline(always)]
    fn of(v: f64) -> f64 { v }
    #[inline(always)]
    fn to(self) -> f64 { self }
}
impl Num for f32 {
    #[inline(always)]
    fn of(v: f64) -> f32 { v as f32 }
    #[inline(always)]
    fn to(self) -> f64 { f64::from(self) }
}

pub trait Lanes: Copy + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> {
    type E: Num;
    const N: usize;
    fn splat(v: Self::E) -> Self;
    fn load(s: &[Self::E]) -> Self;
    fn store(self, s: &mut [Self::E]);
    fn least(self, o: Self) -> Self;
    fn root(self) -> Self;
}
macro_rules! one {
    ($t:ty) => {
        impl Lanes for $t {
            type E = $t;
            const N: usize = 1;
            #[inline(always)]
            fn splat(v: $t) -> $t { v }
            #[inline(always)]
            fn load(s: &[$t]) -> $t { s[0] }
            #[inline(always)]
            fn store(self, s: &mut [$t]) { s[0] = self }
            #[inline(always)]
            fn least(self, o: $t) -> $t { if o < self { o } else { self } }
            #[inline(always)]
            fn root(self) -> $t { self.sqrt() }
        }
    };
}
one!(f64);
one!(f32);
macro_rules! many {
    ($t:ty, $e:ty, $n:expr) => {
        impl Lanes for $t {
            type E = $e;
            const N: usize = $n;
            #[inline(always)]
            fn splat(v: $e) -> $t { <$t>::splat(v) }
            #[inline(always)]
            fn load(s: &[$e]) -> $t { let a: [$e; $n] = s[..$n].try_into().unwrap(); <$t>::from(a) }
            #[inline(always)]
            fn store(self, s: &mut [$e]) { s[..$n].copy_from_slice(&self.to_array()) }
            #[inline(always)]
            fn least(self, o: $t) -> $t { self.fast_min(o) }
            #[inline(always)]
            fn root(self) -> $t { self.sqrt() }
        }
    };
}
many!(f64x2, f64, 2);
many!(f32x4, f32, 4);
