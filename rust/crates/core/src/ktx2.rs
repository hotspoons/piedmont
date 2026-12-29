//! The photographs of a map as the bake packs them for a card: KTX2 with BasisLZ, which is ETC1S. A block of four by four
//! dots is one colour, one of eight spreads and two bits a dot; the colours and the patterns are each kept once. What
//! comes out is blocks a card takes as they are (ETC), or nearly (BC1), or plain dots where it takes neither.
//! After the "BasisLZ Bitstream Specification" of the Khronos Group's KTX 2.0. Nothing is trusted: what does not fit is an error.
use core::future::Future;

const MAGIC: [u8; 12] = [0xab, b'K', b'T', b'X', b' ', b'2', b'0', 0xbb, b'\r', b'\n', 0x1a, b'\n'];
/// how far each pattern's four steps are from the block's colour
const SPREAD: [[i32; 4]; 8] = [[-8, -2, 2, 8], [-17, -5, 5, 17], [-29, -9, 9, 29], [-42, -13, 13, 42], [-60, -18, 18, 60], [-80, -24, 24, 80], [-106, -33, 33, 106], [-183, -47, 47, 183]];

/// a colour of five bits each, and which spread
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct End { pub rgb: [u8; 3], pub spread: u8 }
impl End {
    /// its four colours, dark to light
    pub fn four(&self) -> [[u8; 3]; 4] { SPREAD[usize::from(self.spread & 7)].map(|s| self.rgb.map(|c| (i32::from(c << 3 | c >> 2) + s).clamp(0, 255) as u8)) }
}
/// `dots`: two bits for each, from the top left and along the rows, 0 the darkest
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Block { pub end: End, pub dots: u32 }
/// a picture, or a smaller copy of it, in blocks along the rows
pub struct Level { pub size: [u32; 2], pub blocks: Vec<Block> }

struct Bits<'a> { b: &'a [u8], at: usize }
impl Bits<'_> {
    fn look(&self, n: usize) -> u32 { let i = self.at / 8; let mut v = 0u64; for k in 0..5 { v |= u64::from(self.b.get(i + k).copied().unwrap_or(0)) << (8 * k) } ((v >> (self.at % 8)) & ((1u64 << n) - 1)) as u32 }
    fn get(&mut self, n: usize) -> u32 { let v = self.look(n); self.at += n; v }
    /// is anything read that is not there?
    fn over(&self) -> bool { self.at > self.b.len() * 8 + 32 }
    /// a number in pieces of so many bits, each with one more that says whether another follows
    fn number(&mut self, n: usize) -> u32 { let (mut v, mut up) = (0, 0); loop { let s = self.get(n + 1); v |= (s & ((1 << n) - 1)) << up; up += n; if s >> n == 0 || up > 28 { return v } } }
}
/// a Huffman code: for any 16 bits that may come, which symbol they begin with and how long it is
struct Code { fast: Vec<(u16, u8)>, bits: usize }
const EMPTY: &str = "a texture's code has no symbols";
impl Code {
    fn of(sizes: &[u8]) -> Result<Code, String> {
        let bits = usize::from(sizes.iter().copied().max().unwrap_or(0));
        if bits > 16 { return Err("a texture's code is too long".into()) }
        let mut fast = vec![(0, 0); 1 << bits];
        let mut code = 0u32;
        for n in 1..=bits {
            for (s, _) in sizes.iter().enumerate().filter(|s| usize::from(*s.1) == n) {
                if code >> n != 0 { return Err("a texture's code does not fit".into()) }
                // (they are read from the low end)
                let low = (code.reverse_bits() >> (32 - n)) as usize;
                for k in (low..1 << bits).step_by(1 << n) { fast[k] = (s as u16, n as u8) }
                code += 1;
            }
            code <<= 1;
        }
        Ok(Code { fast, bits })
    }
    fn read(b: &mut Bits) -> Result<Code, String> {
        const ORDER: [usize; 21] = [17, 18, 19, 20, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15, 16];
        let all = b.get(14) as usize;
        if all == 0 { return Ok(Code { fast: vec![(0, 0)], bits: 0 }) }
        let mut small = [0u8; 21];
        for o in &ORDER[..(b.get(5) as usize).min(21)] { small[*o] = b.get(3) as u8 }
        let small = Code::of(&small)?;
        let mut sizes: Vec<u8> = Vec::with_capacity(all);
        while sizes.len() < all {
            let (v, n) = match small.next(b)? {
                17 => (0, 3 + b.get(3)), 18 => (0, 11 + b.get(7)),
                s @ (19 | 20) => (*sizes.last().ok_or("a texture's code repeats nothing")?, if s == 19 { 3 + b.get(2) } else { 7 + b.get(7) }),
                s => (s as u8, 1),
            };
            for _ in 0..n { sizes.push(v) }
            if sizes.len() > all || b.over() { return Err("a texture's code runs over".into()) }
        }
        Code::of(&sizes)
    }
    fn next(&self, b: &mut Bits) -> Result<usize, String> {
        let (s, n) = self.fast[b.look(self.bits) as usize];
        if n == 0 { return Err(EMPTY.into()) }
        b.at += usize::from(n);
        Ok(usize::from(s))
    }
}

/// Is its first row the lowest one? The bake writes them so, for that is how the page's cards want them (bake/piedmont_bake/ktx2.py),
/// and the file says it: whoever wants the north on top has to turn it over.
pub fn from_below(b: &[u8]) -> bool {
    const KEY: &[u8] = b"KTXorientation\0";
    let four = |i: usize| b.get(i..i + 4).map_or(0, |b| u32::from_le_bytes(b.try_into().unwrap()) as usize);
    let said = four(56).checked_add(four(60)).and_then(|e| b.get(four(56)..e)).unwrap_or(&[]);
    said.windows(KEY.len()).position(|w| w == KEY).is_some_and(|i| said.get(i + KEY.len() + 1) == Some(&b'u'))
}
/// Every size of a picture, its rows as they are in the file. `rest` is where it can be told to go on another time.
pub async fn read<R: Future<Output = ()>>(b: &[u8], rest: impl Fn() -> R) -> Result<Vec<Level>, String> {
    let short = || "a texture ends in the middle".to_string();
    let four = |i: usize| b.get(i..i + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize).ok_or_else(short);
    let two = |i: usize| b.get(i..i + 2).map(|b| usize::from(u16::from_le_bytes([b[0], b[1]]))).ok_or_else(short);
    let part = |i: usize, n: usize| i.checked_add(n).and_then(|e| b.get(i..e)).ok_or_else(short);
    if b.get(..12) != Some(&MAGIC) { return Err("this is no KTX2 texture".into()) }
    let (wide, high, deep, layers, faces, count, scheme) = (four(20)?, four(24)?, four(28)?, four(32)?, four(36)?, four(40)?, four(44)?);
    if scheme != 1 || deep > 1 || layers > 1 || faces != 1 || wide == 0 || high == 0 || wide > 8192 || high > 8192 { return Err("this kind of KTX2 texture is not read here: only one picture in ETC1S".into()) }
    let count = count.clamp(1, 14);
    // what all sizes share: the colours, the patterns, and the codes the blocks are written in
    let shared = four(64)?;
    let (ends, patterns, ends_long, patterns_long, codes_long) = (two(shared)?, two(shared + 2)?, four(shared + 4)?, four(shared + 8)?, four(shared + 12)?);
    if ends == 0 || patterns == 0 { return Err("a texture has no colours".into()) }
    let at = shared + 20 + count * 20;
    let mut s = Bits { b: part(at, ends_long)?, at: 0 };
    let (near, spread) = ([Code::read(&mut s)?, Code::read(&mut s)?, Code::read(&mut s)?], Code::read(&mut s)?);
    let grey = s.get(1) == 1;
    let mut end = End { rgb: [16; 3], spread: 0 };
    let mut colours = Vec::with_capacity(ends);
    for _ in 0..ends {
        end.spread = (end.spread + spread.next(&mut s)? as u8) & 7;
        for c in 0..if grey { 1 } else { 3 } { let was = end.rgb[c]; end.rgb[c] = (was + near[if was <= 9 { 0 } else if was <= 21 { 1 } else { 2 }].next(&mut s)? as u8) & 31 }
        if grey { end.rgb = [end.rgb[0]; 3] }
        colours.push(end);
    }
    rest().await;
    let mut s = Bits { b: part(at + ends_long, patterns_long)?, at: 0 };
    if s.get(2) != 0 { return Err("a texture's patterns are somewhere else".into()) }
    let raw = s.get(1) == 1;
    let step = if raw { Code { fast: vec![], bits: 0 } } else { Code::read(&mut s)? };
    let mut dots = Vec::with_capacity(patterns);
    let mut row = [0u8; 4];
    for i in 0..patterns {
        for r in &mut row { *r = if raw || i == 0 { s.get(8) as u8 } else { *r ^ step.next(&mut s)? as u8 } }
        dots.push(u32::from_le_bytes(row));
    }
    if s.over() { return Err(short()) }
    let mut s = Bits { b: part(at + ends_long + patterns_long, codes_long)?, at: 0 };
    let (from, colour, pattern, again) = (Code::read(&mut s)?, Code::read(&mut s)?, Code::read(&mut s)?, Code::read(&mut s)?);
    let past = s.get(13) as usize;
    if past > 8192 { return Err("a texture remembers too much".into()) }
    let mut out = vec![];
    for l in 0..count {
        rest().await;
        let size = [(wide >> l).max(1), (high >> l).max(1)];
        let (w, h) = (size[0].div_ceil(4), size[1].div_ceil(4));
        let d = shared + 20 + l * 20;
        let whole = part(four(80 + 24 * l)?, four(88 + 24 * l)?)?;
        let (o, n) = (four(d + 4)?, four(d + 8)?);
        let mut s = Bits { b: o.checked_add(n).and_then(|e| whole.get(o..e)).ok_or_else(short)?, at: 0 };
        let mut blocks: Vec<Block> = Vec::with_capacity(w * h);
        // the patterns used last, the newest of them at the back half, and how the two rows of blocks took their colours
        let (mut used, mut turn) = (vec![0usize; past], past / 2);
        let (mut above, mut here, mut ways) = (vec![0usize; w], vec![0usize; w], vec![0usize; w.div_ceil(2)]);
        let (mut was_way, mut same, mut run, mut last) = (0, 0u32, 0u32, 0);
        for y in 0..h {
            if y % 32 == 31 { rest().await }
            let mut way = 0;
            for x in 0..w {
                if x % 2 == 0 {
                    if y % 2 == 0 {
                        if same > 0 { same -= 1 } else { let k = from.next(&mut s)?; if k == 256 { same = s.number(4) + 2 } else { was_way = k } }
                        (way, ways[x / 2]) = (was_way & 15, was_way >> 4);
                    } else { way = ways[x / 2] }
                }
                let k = match way & 3 {
                    0 => last, 1 => above[x], 2 => above[x.wrapping_sub(1).min(w - 1)],
                    _ => { let k = last + colour.next(&mut s)?; if k >= ends { k - ends } else { k } }
                };
                way >>= 2;
                (here[x], last) = (k, k);
                let mut p = patterns;
                if run > 0 { run -= 1 } else {
                    p = pattern.next(&mut s)?;
                    if p == patterns + past { let n = again.next(&mut s)? as u32; run = if n == 63 { s.number(7) + 2 } else { n + 2 }; p = patterns }
                }
                if p < patterns { if past > 0 { used[turn] = p; turn += 1; if turn == past { turn = past / 2 } } }
                else { let i = p - patterns; p = *used.get(i).ok_or("a texture remembers what never was")?; if i > 0 { used.swap(i, i / 2) } }
                blocks.push(Block { end: *colours.get(k).ok_or("a texture has a colour that is not there")?, dots: *dots.get(p).ok_or("a texture has a pattern that is not there")? });
            }
            core::mem::swap(&mut above, &mut here);
            if s.over() { return Err(short()) }
        }
        out.push(Level { size: size.map(|v| v as u32), blocks });
    }
    Ok(out)
}

impl Block {
    /// as a card reads ETC1, and ETC2 with it
    pub fn etc(&self) -> [u8; 8] {
        let c = self.end.rgb.map(|c| c << 3);
        let (mut high, mut low) = (0u16, 0u16);
        // (it goes down the columns, and its steps are in an order of their own)
        for y in 0..4 { for x in 0..4 { let v = [3, 2, 0, 1][(self.dots >> ((y * 4 + x) * 2) & 3) as usize]; let i = x * 4 + y; high |= (v >> 1) << i; low |= (v & 1) << i } }
        let ([a, b], [d, e]) = (high.to_be_bytes(), low.to_be_bytes());
        [c[0], c[1], c[2], self.end.spread << 5 | self.end.spread << 2 | 2, a, b, d, e]
    }
    /// nearly the same as BC1: its darkest and its lightest, and two between them
    pub fn bc1(&self) -> [u8; 8] {
        let c = self.end.four();
        let five = |c: [u8; 3]| { let r = |v: u8, n: u32| (u32::from(v) * n + 127) / 255; (r(c[0], 31) << 11 | r(c[1], 63) << 5 | r(c[2], 31)) as u16 };
        let (hi, lo) = (five(c[3]), five(c[0]));
        let mut dots = 0u32;
        // (two that are the same mean something else, and then any dot is the first)
        if hi != lo { for i in 0..16 { dots |= [1, 3, 2, 0][(self.dots >> (i * 2) & 3) as usize] << (i * 2) } }
        let ([a, b], [d, e], [f, g, h, i]) = (hi.to_le_bytes(), lo.to_le_bytes(), dots.to_le_bytes());
        [a, b, d, e, f, g, h, i]
    }
}
impl Level {
    /// the last row first. Only where its rows fill whole blocks, or it is less than one high: is it?
    pub fn turned(&mut self) -> bool {
        let (w, h) = (self.size[0].div_ceil(4) as usize, self.size[1]);
        if h > 4 && h % 4 != 0 { return false }
        self.blocks = self.blocks.chunks(w).rev().flatten().copied().collect();
        let h = h.min(4);
        for b in &mut self.blocks { b.dots = (0..h).fold(0, |d, y| d | (b.dots >> (8 * y) & 255) << (8 * (h - 1 - y))) }
        true
    }
    /// its dots: red, green, blue and 255
    pub fn dots(&self) -> Vec<u8> {
        let [w, h] = self.size.map(|v| v as usize);
        let mut out = vec![255; w * h * 4];
        for (i, b) in self.blocks.iter().enumerate() {
            let (c, bx, by) = (b.end.four(), i % w.div_ceil(4) * 4, i / w.div_ceil(4) * 4);
            for y in 0..4.min(h - by) { for x in 0..4.min(w - bx) { let o = ((by + y) * w + bx + x) * 4; out[o..o + 3].copy_from_slice(&c[(b.dots >> ((y * 4 + x) * 2) & 3) as usize]) } }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_block_goes_to_a_card_as_it_is() {
        let b = Block { end: End { rgb: [16, 8, 31], spread: 2 }, dots: 0b11_10_01_00 };
        assert_eq!(b.end.four()[0], [103, 37, 226]);
        // the first row, dark to light: 3, 2, 0, 1 as the card counts them, at 0, 4, 8 and 12 from the end; the rest dark
        let e = b.etc();
        assert_eq!(e[..4], [128, 64, 248, 2 << 5 | 2 << 2 | 2]);
        assert_eq!((u16::from_be_bytes([e[4], e[5]]), u16::from_be_bytes([e[6], e[7]])), (0xffff & !(1 << 8 | 1 << 12), 0xffff & !(1 << 4 | 1 << 8)));
        assert_eq!(b.bc1()[4], 0b00_10_11_01);
    }
    #[test]
    fn it_is_turned_over_dot_by_dot() {
        for h in [16u32, 4, 2, 1] {
            let blocks = (0..2 * h.div_ceil(4)).map(|i| Block { end: End { rgb: [i as u8 * 3; 3], spread: 3 }, dots: 0x9e37_79b9u32.wrapping_mul(i + 1) }).collect();
            let mut l = Level { size: [8, h], blocks };
            let was = l.dots();
            assert!(l.turned());
            assert_eq!(l.dots(), was.chunks(32).rev().flatten().copied().collect::<Vec<_>>(), "{h} high");
        }
        assert!(!Level { size: [4, 6], blocks: vec![] }.turned());
    }
    #[test]
    fn a_file_says_which_way_up_it_is() {
        let file = |way: &[u8]| { let mut b = vec![0u8; 80]; b[56] = 80; let kv = [&[18, 0, 0, 0][..], b"KTXorientation\0", way, b"\0"].concat(); b[60] = kv.len() as u8; b.extend(kv); b };
        assert!(from_below(&file(b"ru")));
        assert!(!from_below(&file(b"rd")) && !from_below(b"nothing") && !from_below(&[255; 80]));
    }
    #[test]
    fn rubbish_is_refused() {
        assert!(crate::at_once(read(b"nothing", || core::future::ready(()))).is_err());
        let mut b = MAGIC.to_vec();
        b.resize(400, 7);
        assert!(crate::at_once(read(&b, || core::future::ready(()))).is_err());
    }
}
