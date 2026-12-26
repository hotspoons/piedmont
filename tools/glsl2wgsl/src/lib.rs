//! three.js's finished GLSL ES 3.00, as WGSL, with the reflection a WebGL-shaped renderer needs.
//!
//! The game's shaders are three's chunks with ours hooked into them, and they stay the one source:
//! WebGL compiles them as they are, WebGPU gets them through here. naga does the translating; what
//! this adds is what separates WebGL's GLSL from the Vulkan GLSL naga reads: loose uniforms go into
//! one block, a sampler is split into its texture and its sampler (and a function that took one is
//! copied for each it is given), arrays and matrices leave the stage's inputs, and the clip space
//! is turned from GL's to WebGPU's.
mod layout;
mod lex;
mod parse;
use layout::{place, size, Structs};
use lex::{close, is_ident, lex, split, Toks};
use parse::{is_sampler, parse, Func, Item, Shader, Var};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt::Write;

fn toks(s: &str) -> Toks { s.split_whitespace().map(String::from).collect() }
/// arrays whose elements std140 pads and WGSL will not
fn padded(ty: &str) -> Option<(&'static str, bool)> {
    match ty { "float" => Some(("vec4", true)), "int" | "bool" => Some(("ivec4", true)), "uint" => Some(("uvec4", true)), "vec2" => Some(("vec4", false)), "ivec2" => Some(("ivec4", false)), "uvec2" => Some(("uvec4", false)), _ => None }
}
fn cols(ty: &str) -> Option<(u32, &'static str)> { match ty { "mat2" => Some((2, "vec2")), "mat3" => Some((3, "vec3")), "mat4" => Some((4, "vec4")), _ => None } }
fn integral(ty: &str) -> bool { ty == "int" || ty == "uint" || ty.starts_with("ivec") || ty.starts_with("uvec") }

struct Stage<'a> { vertex: bool, uniforms: HashMap<&'a str, &'a Var>, funcs: Vec<&'a Func>, used: BTreeSet<String> }

type Bind = BTreeMap<String, String>; // a sampler parameter → the global it stands for here
type Needs = HashMap<(String, usize), BTreeMap<String, Bind>>;

fn combined(ty: &str, g: &str) -> Toks { toks(&format!("{ty} ( {g}_T , {g}_S )")) }

impl<'a> Stage<'a> {
    /// `x` or `x[2]` as a sampler: its global name and how many tokens it took
    fn sampler(&self, t: &[String], bind: &Bind) -> Option<(String, String, usize)> {
        let name = bind.get(&t[0]).unwrap_or(&t[0]);
        if bind.contains_key(&t[0]) {
            let base = name.split("__at").next().unwrap();
            let u = self.uniforms.get(base)?;
            return Some((name.clone(), u.ty.clone(), 1));
        }
        let u = self.uniforms.get(name.as_str())?;
        if !is_sampler(&u.ty) { return None }
        if u.len.is_some() {
            if t.get(1).map(String::as_str) != Some("[") { return None }
            return Some((format!("{name}__at{}", t.get(2)?.parse::<u32>().ok()?), u.ty.clone(), 4));
        }
        Some((name.clone(), u.ty.clone(), 1))
    }
    fn rewrite(&mut self, t: &[String], bind: &Bind, needs: &mut Needs) -> Result<Toks, String> {
        let mut out = Toks::new();
        let mut i = 0;
        while i < t.len() {
            let s = &t[i];
            if !is_ident(s) || (i > 0 && t[i - 1] == ".") { out.push(s.clone()); i += 1; continue }
            let call = t.get(i + 1).map(String::as_str) == Some("(");
            if call {
                let e = close(t, i + 1);
                let args = split(&t[i + 2..e]);
                let f = self.funcs.iter().find(|f| f.name == *s && f.params.len() == args.len() && f.params.iter().any(|p| is_sampler(&p.ty))).copied();
                if let Some(f) = f {
                    let (mut b, mut tag, mut rest) = (Bind::new(), String::new(), vec![]);
                    for (p, a) in f.params.iter().zip(&args) {
                        if is_sampler(&p.ty) {
                            let (g, _, _) = self.sampler(a, bind).ok_or_else(|| format!("{s}: which sampler is {}", a.join(" ")))?;
                            tag += "_"; tag += &g;
                            b.insert(p.name.clone(), g);
                        } else { rest.push(self.rewrite(a, bind, needs)?) }
                    }
                    let name = format!("{s}__{tag}").replace("___", "_s_").replace("__", "_s_");
                    needs.entry((s.clone(), args.len())).or_default().insert(name.clone(), b);
                    out.push(name); out.push("(".into());
                    for (k, r) in rest.into_iter().enumerate() { if k > 0 { out.push(",".into()) } out.extend(r) }
                    out.push(")".into());
                    i = e + 1;
                    continue;
                }
                // no derivatives in a vertex shader, so no mip level of its own choosing
                if self.vertex && s == "texture" {
                    out.push("textureLod".into()); out.push("(".into());
                    out.extend(self.rewrite(&t[i + 2..e], bind, needs)?);
                    out.extend(toks(", 0.0 )"));
                    i = e + 1;
                    continue;
                }
                self.used.insert(format!("{s}("));
                out.push(match s.as_str() { "isnan" => "gpu_isnan".into(), "isinf" => "gpu_isinf".into(), _ => s.clone() }); i += 1;
                continue;
            }
            if let Some((g, ty, n)) = self.sampler(&t[i..], bind) {
                self.used.insert(g.clone());
                out.extend(combined(&ty, &g));
                i += n;
                continue;
            }
            if let Some(u) = self.uniforms.get(s.as_str()).copied() {
                self.used.insert(s.clone());
                if let (Some(_), Some((_, scalar))) = (u.len, padded(&u.ty)) {
                    if t.get(i + 1).map(String::as_str) != Some("[") { return Err(format!("whole array {s}")) }
                    let e = close(t, i + 1);
                    let ix = self.rewrite(&t[i + 2..e], bind, needs)?.join(" ");
                    let a = if scalar { format!("{s}_A [ ( {ix} ) >> 2 ] [ ( {ix} ) & 3 ]") } else { format!("{s}_A [ {ix} ] . xy") };
                    out.extend(toks(&if u.ty == "bool" { format!("( {a} != 0 )") } else { a }));
                    i = e + 1;
                    continue;
                }
                if u.ty == "bool" { out.extend(toks(&format!("( {s} != 0 )"))); i += 1; continue }
            }
            self.used.insert(s.clone());
            out.push(match s.as_str() { "gl_VertexID" => "gl_VertexIndex".into(), "gl_InstanceID" => "gl_InstanceIndex".into(), _ => s.clone() });
            i += 1;
        }
        Ok(out)
    }
}

/// what one stage says once everything it does not reach is gone
struct Lean { body: Toks, used: BTreeSet<String> }

fn lean(sh: &Shader, vertex: bool) -> Result<Lean, String> {
    let mut st = Stage {
        vertex,
        uniforms: sh.uniforms.iter().map(|u| (u.name.as_str(), u)).collect(),
        funcs: sh.items.iter().filter_map(|i| if let Item::Func(f) = i { Some(f) } else { None }).collect(),
        used: BTreeSet::new(),
    };
    let mut needs = Needs::new();
    let mut wanted: HashSet<String> = HashSet::from(["main".into()]);
    let mut parts: Vec<Toks> = vec![];
    for it in sh.items.iter().rev() {
        match it {
            Item::Global(g) => {
                // `const float X = …;` and `vec3 x;`: kept if anybody after it says its name
                let names: Vec<&String> = split(&g[..g.len() - 1]).iter().enumerate().filter_map(|(k, d)| {
                    let e = d.iter().position(|x| x == "=" || x == "[").unwrap_or(d.len());
                    let n = d[..e].last()?.clone();
                    let _ = k; g.iter().find(|x| **x == n)
                }).collect();
                if !names.iter().any(|n| st.used.contains(*n)) { continue }
                let r = st.rewrite(g, &Bind::new(), &mut needs)?;
                for u in st.used.iter() { if let Some(n) = u.strip_suffix('(') { wanted.insert(n.into()); } }
                parts.push(r);
            }
            Item::Func(f) => {
                let sampled = f.params.iter().any(|p| is_sampler(&p.ty));
                let copies: Vec<(String, Bind)> = if sampled { needs.remove(&(f.name.clone(), f.params.len())).unwrap_or_default().into_iter().collect() }
                    else if wanted.contains(&f.name) { vec![(if f.name == "main" { "main_gl".into() } else { f.name.clone() }, Bind::new())] } else { vec![] };
                for (name, bind) in copies {
                    let mut o = st.rewrite(&f.ret, &Bind::new(), &mut needs)?;
                    o.push(name); o.push("(".into());
                    let mut n = 0;
                    for (p, h) in f.params.iter().zip(&f.head) {
                        if is_sampler(&p.ty) { continue }
                        if n > 0 { o.push(",".into()) }
                        n += 1;
                        // `in` is what a parameter is anyway, and naga will not have it beside `const`
                        o.extend(h.iter().filter(|x| !matches!(x.as_str(), "in" | "const")).cloned());
                    }
                    o.push(")".into());
                    o.extend(st.rewrite(&f.body, &bind, &mut needs)?);
                    for u in st.used.iter() { if let Some(n) = u.strip_suffix('(') { wanted.insert(n.into()); } }
                    parts.push(o);
                }
            }
        }
    }
    parts.reverse();
    Ok(Lean { body: parts.concat(), used: st.used })
}

include!("emit.rs");
