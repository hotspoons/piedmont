fn decl(v: &Var) -> String { match v.len { Some(n) => format!("{} {}[{}]", v.ty, v.name, n), None => format!("{} {}", v.ty, v.name) } }

/// one stage input or output as the slots WGSL allows: (slot name, slot type, the expression it carries)
fn slots(v: &Var) -> Vec<(String, String, String)> {
    let mut out = vec![];
    for a in 0..v.len.unwrap_or(1) {
        let e = if v.len.is_some() { format!("{}[{a}]", v.name) } else { v.name.clone() };
        let n = if v.len.is_some() { format!("{}_{a}", v.name) } else { v.name.clone() };
        match cols(&v.ty) {
            Some((c, t)) => for k in 0..c { out.push((format!("{n}_c{k}_io"), t.to_string(), format!("{e}[{k}]"))) },
            None => out.push((format!("{n}_io"), v.ty.clone(), e)),
        }
    }
    out
}

fn wgsl(src: &str, stage: naga::ShaderStage) -> Result<String, String> {
    let mut fe = naga::front::glsl::Frontend::default();
    let m = fe.parse(&naga::front::glsl::Options::from(stage), src).map_err(|e| {
        let mut s = String::from("naga: ");
        for x in e.errors.iter().take(3) {
            let r = x.meta.to_range().unwrap_or(0..0);
            let a = r.start.saturating_sub(160); let b = (r.end + 80).min(src.len());
            let _ = write!(s, "{} at …{}⟦{}⟧{}…; ", x.kind, src.get(a..r.start).unwrap_or(""), src.get(r.clone()).unwrap_or(""), src.get(r.end..b).unwrap_or(""));
        }
        s
    })?;
    let info = naga::valid::Validator::new(naga::valid::ValidationFlags::all() ^ naga::valid::ValidationFlags::CONTROL_FLOW_UNIFORMITY, naga::valid::Capabilities::all())
        .validate(&m).map_err(|e| { let mut s = format!("validate: {e}"); let mut c = std::error::Error::source(&e); while let Some(x) = c { let _ = write!(s, " ← {x}"); c = x.source(); } s })?;
    let w = naga::back::wgsl::write_string(&m, &info, naga::back::wgsl::WriterFlags::empty()).map_err(|e| format!("wgsl: {e}"))?;
    Ok(format!("diagnostic(off, derivative_uniformity);\n{w}"))
}

fn json(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() { match c { '"' => o += "\\\"", '\\' => o += "\\\\", '\n' => o += "\\n", '\t' => o += "\\t", c if (c as u32) < 32 => {} c => o.push(c) } }
    o + "\""
}

#[derive(Default)]
struct Uni { name: String, ty: String, len: u32, at: u32, stride: u32 }
/// every leaf WebGL would answer for: `x`, `x[0]`, `lights[1].color`
fn leaves(v: &Var, name: String, at: u32, st: &Structs, out: &mut Vec<Uni>) -> Result<(), String> {
    let Some((_, fields)) = st.iter().find(|s| s.0 == v.ty) else {
        let mut p = 0; let (_, stride) = place(v, &mut p, st)?;
        out.push(Uni { name: if v.len.is_some() { format!("{name}[0]") } else { name }, ty: v.ty.clone(), len: v.len.unwrap_or(1), at, stride });
        return Ok(());
    };
    let one = size(&v.ty, st)?.0;
    for k in 0..v.len.unwrap_or(1) {
        let (base, mut p) = (at + k * one, 0);
        for f in fields {
            let (s, _) = place(f, &mut p, st)?;
            let n = if v.len.is_some() { format!("{name}[{k}].{}", f.name) } else { format!("{name}.{}", f.name) };
            leaves(f, n, base + p, st, out)?;
            p += s;
        }
    }
    Ok(())
}

/// `points`: gl.POINTS, which WebGPU draws one pixel wide. The vertex shader is run for six corners of a
/// square per point, with the point's own attributes stepped per instance.
pub fn translate(vs: &str, fs: &str, points: bool) -> Result<String, String> {
    let (v, f) = (parse(&lex(vs, true)?)?, parse(&lex(fs, false)?)?);
    let (lv, lf) = (lean(&v, true).map_err(|e| format!("vertex: {e}"))?, lean(&f, false).map_err(|e| format!("fragment: {e}"))?);
    let mut structs: Structs = v.structs.clone();
    for s in &f.structs { if !structs.iter().any(|x| x.0 == s.0) { structs.push(s.clone()) } }

    // the block both stages share: GL's to WebGPU's depth in xy, the viewport in zw, then what is used
    let (mut block, mut unis, mut at) = (String::from("vec4 gpu_clip;\n"), vec![], 16u32);
    let mut samplers: Vec<(String, String)> = vec![];
    let mut seen = HashSet::new();
    let mut block_structs = BTreeSet::new();
    for u in v.uniforms.iter().chain(&f.uniforms) {
        if !seen.insert(&u.name) { continue }
        if is_sampler(&u.ty) {
            for k in 0..u.len.unwrap_or(1) {
                let n = if u.len.is_some() { format!("{}__at{k}", u.name) } else { u.name.clone() };
                if lv.used.contains(&n) || lf.used.contains(&n) { samplers.push((n, u.ty.clone())) }
            }
            continue;
        }
        if !lv.used.contains(&u.name) && !lf.used.contains(&u.name) { continue }
        let (s, _) = place(u, &mut at, &structs)?;
        leaves(u, u.name.clone(), at, &structs, &mut unis)?;
        if structs.iter().any(|s| s.0 == u.ty) { block_structs.insert(u.ty.clone()); }
        at += s;
        match (u.len, padded(&u.ty)) {
            (Some(n), Some((t, scalar))) => { let _ = writeln!(block, "{t} {}_A[{}];", u.name, if scalar { n.div_ceil(4) } else { n }); if scalar { return_scalar(&mut unis, n, &mut at, s) } }
            _ => { let ty = if u.ty == "bool" { "int" } else { &u.ty }; let _ = writeln!(block, "{};", decl(&Var { ty: ty.into(), ..u.clone() })); }
        }
    }

    let common = |used: &BTreeSet<String>, body: &Toks, own: &Structs| {
        let mut s = String::from("#version 450\n");
        // WGSL has no word for these
        if used.contains("isnan(") { s += "bool gpu_isnan(float x) { return (floatBitsToUint(x) & 0x7fffffffu) > 0x7f800000u; }\nbvec3 gpu_isnan(vec3 v) { return bvec3(gpu_isnan(v.x), gpu_isnan(v.y), gpu_isnan(v.z)); }\nbvec4 gpu_isnan(vec4 v) { return bvec4(gpu_isnan(v.x), gpu_isnan(v.y), gpu_isnan(v.z), gpu_isnan(v.w)); }\n" }
        if used.contains("isinf(") { s += "bool gpu_isinf(float x) { return (floatBitsToUint(x) & 0x7fffffffu) == 0x7f800000u; }\nbvec3 gpu_isinf(vec3 v) { return bvec3(gpu_isinf(v.x), gpu_isinf(v.y), gpu_isinf(v.z)); }\nbvec4 gpu_isinf(vec4 v) { return bvec4(gpu_isinf(v.x), gpu_isinf(v.y), gpu_isinf(v.z), gpu_isinf(v.w)); }\n" }
        for (n, fields) in &structs {
            if block_structs.contains(n) || (own.iter().any(|x| x.0 == *n) && (used.contains(n) || used.contains(&format!("{n}(")) || body.contains(n))) {
                // std140 rounds a struct up to 16 bytes, naga's WGSL does not: an array of them was read from the wrong place after its first
                let pad = if block_structs.contains(n) { let mut at = 0; for f in fields { if let Ok((z, _)) = place(f, &mut at, &structs) { at += z } } (at.next_multiple_of(16) - at) / 4 } else { 0 };
                let _ = writeln!(s, "struct {n} {{ {}{} }};", fields.iter().map(|v| decl(v) + ";").collect::<Vec<_>>().join(" "), (0..pad).map(|k| format!(" float gpu_pad{k};")).collect::<String>());
            }
        }
        let _ = writeln!(s, "layout(std140, set = 0, binding = 0) uniform GpuBlock {{\n{block}}};");
        for (i, (n, ty)) in samplers.iter().enumerate() {
            if !used.contains(n) { continue }
            let tex = ty.replacen("sampler", "texture", 1).replace("Shadow", "");
            let _ = writeln!(s, "layout(set = 1, binding = {}) uniform {tex} {n}_T;\nlayout(set = 1, binding = {}) uniform {} {n}_S;", i * 2, i * 2 + 1, if ty.ends_with("Shadow") { "samplerShadow" } else { "sampler" });
        }
        s
    };

    // ---- the vertex stage
    let mut s = common(&lv.used, &lv.body, &v.structs);
    let (mut head, mut tail) = (String::new(), String::new());
    let mut attrs = vec![];
    let mut loc = 0;
    for a in &v.ins {
        if !lv.used.contains(&a.name) { continue }
        attrs.push(format!("{{\"name\":{},\"type\":{},\"loc\":{loc}}}", json(&a.name), json(&a.ty)));
        let _ = writeln!(s, "{};", decl(a));
        for (n, t, e) in slots(a) { let _ = writeln!(s, "layout(location = {loc}) in {t} {n};"); let _ = writeln!(head, "{e} = {n};"); loc += 1 }
    }
    let point_uv = points && lf.used.contains("gl_PointCoord");
    let (mut out_loc, mut fin, mut fhead) = (0, String::new(), String::new());
    for o in &v.outs {
        let _ = writeln!(s, "{};", decl(o));
        if !lf.used.contains(&o.name) { continue }
        let fv = f.ins.iter().find(|x| x.name == o.name);
        let flat = if o.flat || fv.is_some_and(|x| x.flat) || integral(&o.ty) { "flat " } else { "" };
        for (n, t, e) in slots(o) {
            let _ = writeln!(s, "layout(location = {out_loc}) {flat}out {t} {n};");
            let _ = writeln!(tail, "{n} = {e};");
            let _ = writeln!(fin, "layout(location = {out_loc}) {flat}in {t} {n};");
            let _ = writeln!(fhead, "{e} = {n};");
            out_loc += 1;
        }
    }
    let mut body = lv.body.join(" ").replace(" ; ", ";\n");
    let size_used = lv.used.contains("gl_PointSize");
    if size_used { body = body.replace("gl_PointSize", "gpu_PointSize"); s += "float gpu_PointSize;\n" }
    if points {
        body = body.replace("gl_VertexIndex", "int(gl_InstanceIndex)");
        s += "vec2 gpu_corner() { int k = int(gl_VertexIndex) % 6; vec2 c = vec2(0.0); if (k == 1 || k == 2 || k == 4) c.x = 1.0; if (k == 2 || k == 4 || k == 5) c.y = 1.0; return c; }\n";
        let _ = writeln!(tail, "vec2 gpu_c = gpu_corner();\ngl_Position.xy += (gpu_c * 2.0 - 1.0) * max({}, 1.0) / gpu_clip.zw * gl_Position.w;", if size_used { "gpu_PointSize" } else { "1.0" });
    }
    if point_uv {
        let _ = writeln!(s, "layout(location = {out_loc}) out vec2 gpu_point_io;");
        let _ = writeln!(fin, "layout(location = {out_loc}) in vec2 gpu_point_io;\nvec2 gpu_point;");
        let _ = writeln!(tail, "gpu_point_io = vec2(gpu_c.x, 1.0 - gpu_c.y);");
        let _ = writeln!(fhead, "gpu_point = gpu_point_io;");
    }
    // rows of a texture run the way GL's do, so nothing that samples one has to know; the canvas is turned at the end
    let _ = write!(s, "{body}\nvoid main() {{\n{head}main_gl();\n{tail}gl_Position = vec4(gl_Position.x, -gl_Position.y, gl_Position.z * gpu_clip.x + gl_Position.w * gpu_clip.y, gl_Position.w);\n}}\n");
    let vw = wgsl(&s, naga::ShaderStage::Vertex).map_err(|e| format!("vertex: {e}"))?;

    // ---- the fragment stage
    let mut s = common(&lf.used, &lf.body, &f.structs);
    for i in &f.ins { if lf.used.contains(&i.name) { let _ = writeln!(s, "{};", decl(i)); } }
    s += &fin;
    let mut outs = vec![];
    for (k, o) in f.outs.iter().enumerate() {
        if !lf.used.contains(&o.name) { continue }
        let l = o.loc.unwrap_or(k as u32);
        outs.push(format!("{{\"loc\":{l},\"type\":{}}}", json(&o.ty)));
        let _ = writeln!(s, "layout(location = {l}) out {} {};", o.ty, o.name);
    }
    let body = lf.body.join(" ").replace(" ; ", ";\n").replace("gl_PointCoord", if point_uv { "gpu_point" } else { "vec2(0.5)" });
    let _ = write!(s, "{body}\nvoid main() {{\n{fhead}main_gl();\n}}\n");
    let fw = wgsl(&s, naga::ShaderStage::Fragment).map_err(|e| format!("fragment: {e}"))?;

    let mut j = format!("{{\"vertex\":{},\"fragment\":{},\"size\":{},\"attributes\":[{}],\"outputs\":[{}],\"depth\":{},\"uniforms\":[", json(&vw), json(&fw), at.next_multiple_of(16), attrs.join(","), outs.join(","), lf.used.contains("gl_FragDepth"));
    for (i, u) in unis.iter().enumerate() { let _ = write!(j, "{}{{\"name\":{},\"type\":{},\"len\":{},\"at\":{},\"stride\":{}}}", if i > 0 { "," } else { "" }, json(&u.name), json(&u.ty), u.len, u.at, u.stride); }
    j += "],\"samplers\":[";
    for (i, (n, t)) in samplers.iter().enumerate() {
        let _ = write!(j, "{}{{\"name\":{},\"type\":{},\"stages\":{}}}", if i > 0 { "," } else { "" }, json(&n.replace("__at", "[").pipe(|x| if x.contains('[') { x + "]" } else { x })), json(t), (lv.used.contains(n) as u32) | (lf.used.contains(n) as u32) << 1);
    }
    Ok(j + "]}")
}
trait Pipe: Sized { fn pipe<R>(self, f: impl FnOnce(Self) -> R) -> R { f(self) } }
impl Pipe for String {}
/// a packed scalar array: four to a slot
fn return_scalar(unis: &mut [Uni], n: u32, at: &mut u32, was: u32) {
    if let Some(u) = unis.last_mut() { u.stride = 4 }
    *at = *at - was + n.div_ceil(4) * 16;
}

// ---- the C side, for WebAssembly: write the two sources, call, read a length and a JSON string ("!" first: an error)
#[no_mangle]
pub extern "C" fn gpu_alloc(n: usize) -> *mut u8 { let mut v = Vec::<u8>::with_capacity(n); let p = v.as_mut_ptr(); std::mem::forget(v); p }
#[no_mangle]
pub unsafe extern "C" fn gpu_free(p: *mut u8, n: usize) { drop(Vec::from_raw_parts(p, 0, n)) }
#[no_mangle]
pub unsafe extern "C" fn gpu_translate(v: *const u8, vn: usize, f: *const u8, fln: usize, points: u32) -> *mut u8 {
    let get = |p, n| String::from_utf8_lossy(std::slice::from_raw_parts(p, n)).into_owned();
    let r = translate(&get(v, vn), &get(f, fln), points != 0).unwrap_or_else(|e| format!("!{e}"));
    let mut out = (r.len() as u32).to_le_bytes().to_vec();
    out.extend_from_slice(r.as_bytes());
    out.shrink_to_fit();
    let p = out.as_mut_ptr(); std::mem::forget(out); p
}

#[cfg(test)]
mod tests {
    #[test]
    fn structs_in_an_array_keep_std140s_stride() {
        let v = "#version 300 es\nvoid main() { gl_Position = vec4(0.0); }";
        let f = "#version 300 es\nprecision highp float;\nstruct S { float a; float b; float c; float d; vec2 e; };\nuniform S s[2];\nout vec4 o;\nvoid main() { o = vec4(s[0].a, s[1].a, s[1].e); }";
        let j = super::translate(v, f, false).unwrap();
        assert!(j.contains("gpu_pad1") && !j.contains("gpu_pad2"), "{j}");
    }
}
