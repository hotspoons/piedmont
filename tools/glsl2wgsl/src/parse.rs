//! The top level of a shader: its structs, uniforms, inputs, outputs, globals and functions.
use crate::lex::{close, is_ident, split, Toks};
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Var { pub ty: String, pub name: String, pub len: Option<u32>, pub loc: Option<u32>, pub flat: bool }
#[derive(Clone, Debug)]
pub struct Param { pub ty: String, pub name: String }
#[derive(Clone, Debug)]
pub struct Func { pub name: String, pub ret: Toks, pub params: Vec<Param>, pub head: Vec<Toks>, pub body: Toks }
#[derive(Clone, Debug)]
pub enum Item { Global(Toks), Func(Func) }
#[derive(Default, Debug)]
pub struct Shader {
    pub structs: Vec<(String, Vec<Var>)>,
    pub uniforms: Vec<Var>,
    pub ins: Vec<Var>,
    pub outs: Vec<Var>,
    pub items: Vec<Item>,
}

pub fn is_sampler(t: &str) -> bool {
    (t.starts_with("sampler") || t.starts_with("isampler") || t.starts_with("usampler")) && t.len() > 7
}

fn eval(t: &[String], consts: &HashMap<String, u32>) -> Option<u32> {
    let mut v: Option<u32> = None;
    let mut op = "+".to_string();
    for s in t {
        if let Some(n) = s.trim_end_matches('u').parse::<u32>().ok().or_else(|| consts.get(s).copied()) {
            v = Some(match (v, op.as_str()) { (None, _) => n, (Some(a), "*") => a * n, (Some(a), "+") => a + n, (Some(a), "-") => a - n, (Some(a), "/") => a / n, _ => return None });
        } else { op = s.clone() }
    }
    v
}

fn declarators(ty: &str, t: &[String], consts: &HashMap<String, u32>, loc: Option<u32>, flat: bool) -> Result<Vec<Var>, String> {
    let mut ty = ty.to_string();
    let mut t = t;
    let mut pre = None;
    // `vec3[4] name` as well as `vec3 name[4]`
    if t.first().map(String::as_str) == Some("[") { let e = close(t, 0); pre = eval(&t[1..e], consts); t = &t[e + 1..]; }
    if ty == "struct" { ty = String::new() }
    split(t).into_iter().map(|d| {
        let len = if d.get(1).map(String::as_str) == Some("[") {
            let e = close(&d, 1);
            Some(eval(&d[2..e], consts).ok_or_else(|| format!("array size of {}", d[0]))?)
        } else { pre };
        Ok(Var { ty: ty.clone(), name: d[0].clone(), len, loc, flat })
    }).collect()
}

pub fn parse(t: &Toks) -> Result<Shader, String> {
    let mut s = Shader::default();
    let mut consts = HashMap::new();
    let mut i = 0;
    while i < t.len() {
        if t[i] == ";" { i += 1; continue }
        if t[i] == "precision" { while t[i] != ";" { i += 1 } continue }
        let start = i;
        let (mut kind, mut flat, mut loc) = ("", false, None);
        loop {
            match t[i].as_str() {
                "layout" => {
                    let e = close(t, i + 1);
                    for p in split(&t[i + 2..e]) { if p.len() == 3 && p[0] == "location" { loc = p[2].parse().ok() } }
                    i = e + 1;
                }
                "uniform" | "in" | "out" => { kind = match t[i].as_str() { "uniform" => "u", "in" => "i", _ => "o" }; i += 1 }
                "flat" => { flat = true; i += 1 }
                "centroid" => i += 1,
                _ => break,
            }
        }
        if t[i] == "struct" {
            let name = t[i + 1].clone();
            let e = close(t, i + 2);
            let mut fields = vec![];
            let mut k = i + 3;
            while k < e {
                let mut end = k; while t[end] != ";" { end += 1 }
                fields.extend(declarators(&t[k], &t[k + 1..end], &consts, None, false)?);
                k = end + 1;
            }
            s.structs.push((name.clone(), fields));
            // `struct X {…} a;` declares as well
            i = e + 1;
            if t[i] != ";" {
                let mut end = i; while t[end] != ";" { end += 1 }
                let vars = declarators(&name, &t[i..end], &consts, loc, flat)?;
                if kind == "u" { s.uniforms.extend(vars) } else { let mut g = vec![name]; g.extend_from_slice(&t[i..=end]); s.items.push(Item::Global(g)) }
                i = end;
            }
            i += 1;
            continue;
        }
        if !kind.is_empty() {
            if t.get(i + 1).map(String::as_str) == Some("{") { return Err(format!("uniform block {}", t[i])) }
            let mut end = i; while t[end] != ";" { end += 1 }
            let vars = declarators(&t[i], &t[i + 1..end], &consts, loc, flat)?;
            match kind { "u" => s.uniforms.extend(vars), "i" => s.ins.extend(vars), _ => s.outs.extend(vars) }
            i = end + 1;
            continue;
        }
        // a function has `name (` before any `=` or `;`
        let mut k = i;
        while k < t.len() && !matches!(t[k].as_str(), "(" | "=" | ";") { k += 1 }
        if k < t.len() && t[k] == "(" && is_ident(&t[k - 1]) && k - 1 > i {
            let e = close(t, k);
            if t[e + 1] == ";" { i = e + 2; continue } // a prototype: functions are defined before they are used
            let b = close(t, e + 1);
            let head: Vec<Toks> = if e == k + 1 || (e == k + 2 && t[k + 1] == "void") { vec![] } else { split(&t[k + 1..e]) };
            let params = head.iter().map(|p| {
                let q: Vec<&String> = p.iter().filter(|x| !matches!(x.as_str(), "in" | "out" | "inout" | "const")).collect();
                Param { ty: q[0].clone(), name: q.get(1).map(|x| x.to_string()).unwrap_or_default() }
            }).collect();
            s.items.push(Item::Func(Func { name: t[k - 1].clone(), ret: t[i..k - 1].to_vec(), params, head, body: t[e + 1..=b].to_vec() }));
            i = b + 1;
            continue;
        }
        let mut end = start; let mut d = 0;
        while d > 0 || t[end] != ";" { match t[end].as_str() { "(" | "[" | "{" => d += 1, ")" | "]" | "}" => d -= 1, _ => {} } end += 1 }
        let g = t[start..=end].to_vec();
        if g[0] == "const" && g[1] == "int" && g[3] == "=" { if let Some(v) = eval(&g[4..g.len() - 1], &consts) { consts.insert(g[2].clone(), v); } }
        s.items.push(Item::Global(g));
        i = end + 1;
    }
    Ok(s)
}
