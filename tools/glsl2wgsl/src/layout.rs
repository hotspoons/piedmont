//! std140, which for what is left after `lib.rs` has repacked small arrays is WGSL's uniform layout too.
use crate::parse::Var;

pub type Structs = Vec<(String, Vec<Var>)>;

/// (size, align)
pub fn size(ty: &str, structs: &Structs) -> Result<(u32, u32), String> {
    Ok(match ty {
        "float" | "int" | "uint" | "bool" => (4, 4),
        "vec2" | "ivec2" | "uvec2" => (8, 8),
        "vec3" | "ivec3" | "uvec3" => (12, 16),
        "vec4" | "ivec4" | "uvec4" => (16, 16),
        "mat3" => (48, 16),
        "mat4" => (64, 16),
        _ => {
            let (_, f) = structs.iter().find(|s| s.0 == ty).ok_or_else(|| format!("no layout for {ty}"))?;
            let mut at = 0;
            for v in f { let (s, _) = place(v, &mut at, structs)?; at += s }
            (at.next_multiple_of(16), 16)
        }
    })
}
/// move `at` to where `v` starts; answers its size and, for an array, the stride
pub fn place(v: &Var, at: &mut u32, structs: &Structs) -> Result<(u32, u32), String> {
    let (s, a) = size(&v.ty, structs)?;
    match v.len {
        Some(n) => { *at = at.next_multiple_of(16); let st = s.next_multiple_of(16); Ok((st * n, st)) }
        None => { *at = at.next_multiple_of(a); Ok((s, 0)) }
    }
}
