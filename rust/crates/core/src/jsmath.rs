//! JavaScript's arithmetic where Rust's differs, so a port can be held to the same bits.
//!
//! `sin`, `cos`, `atan2` and `pow` come from the `libm` crate and never from `std`: `std` asks the platform, and
//! every platform answers a little differently in the last bit. So do browsers. With `libm` a native build and
//! the wasm agree with each other, which JavaScript in two browsers does not promise.
pub use libm::{acos, asin, atan, atan2, cos, exp, sin, tan, tanh};

/// `Math.pow`. Squares and fourth powers, which are most of them, are multiplied out.
pub fn pow(x: f64, y: f64) -> f64 {
    if y == 2.0 {
        x * x
    } else if y == 4.0 {
        (x * x) * (x * x)
    } else {
        libm::pow(x, y)
    }
}

/// V8's `Math.hypot`: scaled by the larger, summed with a correction.
pub fn hypot(a: f64, b: f64) -> f64 {
    let (a, b) = (a.abs(), b.abs());
    let m = a.max(b);
    if m == 0.0 {
        return 0.0;
    }
    let (mut sum, mut fix) = (0.0, 0.0);
    for v in [a, b] {
        let n = v / m;
        let q = n * n - fix;
        let p = sum + q;
        fix = (p - sum) - q;
        sum = p;
    }
    f64::sqrt(sum) * m
}

/// `Math.round`: halves go up, also below zero.
pub fn round(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `Math.sign`: 0 for 0, where `signum` says 1.
pub fn sign(v: f64) -> f64 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        0.0
    }
}

/// The xorshift the game seeds its traffic with (`rng` in game/traffic/traffic.ts).
#[derive(Clone)]
pub struct Rng(i32);
impl Rng {
    pub fn new(seed: u32) -> Self {
        Rng(if seed == 0 { 1 } else { seed as i32 })
    }
    pub fn next(&mut self) -> f64 {
        let mut s = self.0;
        s ^= s << 13;
        s ^= ((s as u32) >> 17) as i32;
        s ^= s << 5;
        self.0 = s;
        f64::from(s as u32 % 1_000_000) / 1e6
    }
}
