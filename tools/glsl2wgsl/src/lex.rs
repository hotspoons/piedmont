//! Preprocess a GLSL ES 3.00 source and hand it back as plain token strings.
use pp_rs::pp::Preprocessor;
use pp_rs::token::{Punct, TokenValue};

pub type Toks = Vec<String>;

fn punct(p: Punct) -> &'static str {
    use Punct::*;
    match p {
        AddAssign => "+=", SubAssign => "-=", MulAssign => "*=", DivAssign => "/=", ModAssign => "%=",
        LeftShiftAssign => "<<=", RightShiftAssign => ">>=", AndAssign => "&=", XorAssign => "^=", OrAssign => "|=",
        Increment => "++", Decrement => "--", LogicalAnd => "&&", LogicalOr => "||", LogicalXor => "^^",
        LessEqual => "<=", GreaterEqual => ">=", EqualEqual => "==", NotEqual => "!=", LeftShift => "<<", RightShift => ">>",
        LeftBrace => "{", RightBrace => "}", LeftParen => "(", RightParen => ")", LeftBracket => "[", RightBracket => "]",
        LeftAngle => "<", RightAngle => ">", Semicolon => ";", Comma => ",", Colon => ":", Dot => ".", Equal => "=", Bang => "!",
        Minus => "-", Tilde => "~", Plus => "+", Star => "*", Slash => "/", Percent => "%", Pipe => "|", Caret => "^",
        Ampersand => "&", Question => "?",
    }
}

const DROP: [&str; 5] = ["highp", "mediump", "lowp", "invariant", "smooth"];

/// A shader without `#version 300 es` (a RawShaderMaterial) is GLSL ES 1.00: the names it uses are turned into 3.00's.
pub fn lex(src: &str, vertex: bool) -> Result<Toks, String> {
    let mut pp = Preprocessor::new(src);
    let _ = pp.add_define("GL_ES", "1");
    let mut out = Toks::new();
    for t in pp {
        let t = t.map_err(|(e, l)| {
            let a = (l.start as usize).saturating_sub(80).min(src.len());
            let b = (l.end as usize + 40).min(src.len());
            format!("preprocess: {e:?} at …{}…", src.get(a..b).unwrap_or(""))
        })?;
        match t.value {
            TokenValue::Ident(s) => { if !DROP.contains(&s.as_str()) { out.push(s) } }
            TokenValue::Integer(i) => out.push(if i.signed { i.value.to_string() } else { format!("{}u", i.value) }),
            TokenValue::Float(f) => {
                let s = format!("{:?}", f.value);
                // a literal past the largest float is infinity in GLSL ES; the biggest finite one does here
                out.push(if s.contains("inf") { "3.4028234e38".into() } else { s })
            }
            TokenValue::Punct(p) => out.push(punct(p).into()),
            _ => {}
        }
    }
    if !src.trim_start().starts_with("#version 300") {
        for t in out.iter_mut() {
            let n = match t.as_str() { "attribute" => "in", "varying" => if vertex { "out" } else { "in" }, "gl_FragColor" => "pc_fragColor", "texture2D" | "textureCube" => "texture", "texture2DLodEXT" => "textureLod", _ => continue };
            *t = n.into();
        }
        if out.iter().any(|t| t == "pc_fragColor") { out.splice(0..0, ["layout", "(", "location", "=", "0", ")", "out", "vec4", "pc_fragColor", ";"].map(String::from)); }
    }
    Ok(out)
}

pub fn is_ident(s: &str) -> bool {
    s.as_bytes().first().is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
}

/// index of the bracket that closes the one at `i`
pub fn close(t: &[String], i: usize) -> usize {
    let mut d = 0i32;
    for (k, s) in t.iter().enumerate().skip(i) {
        match s.as_str() {
            "(" | "[" | "{" => d += 1,
            ")" | "]" | "}" => { d -= 1; if d == 0 { return k } }
            _ => {}
        }
    }
    t.len() - 1
}

/// split on commas at depth 0
pub fn split(t: &[String]) -> Vec<Toks> {
    let mut out = vec![];
    let (mut d, mut cur) = (0, Toks::new());
    for s in t {
        match s.as_str() {
            "(" | "[" | "{" => d += 1,
            ")" | "]" | "}" => d -= 1,
            "," if d == 0 => { out.push(std::mem::take(&mut cur)); continue }
            _ => {}
        }
        cur.push(s.clone());
    }
    if !cur.is_empty() { out.push(cur) }
    out
}
