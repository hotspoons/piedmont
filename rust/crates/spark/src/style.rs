//! The part of CSS that text layers are drawn with. Whatever else a `style` says is kept by name in `not`, so that it can be told
//! and is not lost in silence.
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Side { Start, Middle, End }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shadow { pub off: [f64; 2], pub blur: f64, pub ink: [f32; 4] }
/// lengths in dots of the stage; `line`: one line's height in sizes of a letter; `pad`: top, right, bottom, left
#[derive(Clone, Debug, PartialEq)]
pub struct Style { pub size: f64, pub weight: f64, pub line: f64, pub space: f64, pub ink: [f32; 4], pub back: [f32; 4], pub round: f64, pub pad: [f64; 4], pub shadow: Option<Shadow>, /** where the lines stand in the box, across and down, and where each is among them */ pub place: [Side; 2], pub lines: Side, /** what this cannot do */ pub not: Vec<String> }
impl Default for Style {
    fn default() -> Self { Style { size: 56.0, weight: 800.0, line: 1.1, space: 0.0, ink: [1.0; 4], back: [0.0; 4], round: 0.0, pad: [0.0; 4], shadow: Some(Shadow { off: [0.0, 2.0], blur: 14.0, ink: [0.0, 0.0, 0.0, 0.6] }), place: [Side::Middle; 2], lines: Side::Middle, not: vec![] } }
}
impl Style {
    pub fn read(v: &Value) -> Style {
        let mut s = Style::default();
        // (in the order they are written: a later one wins)
        for (k, v) in v.as_object().into_iter().flatten() {
            let v = match v { Value::String(v) => v.trim().to_string(), v => v.to_string() };
            if s.one(k, &v).is_none() { s.not.push(format!("{k}: {v}")) }
        }
        s
    }
    fn one(&mut self, k: &str, v: &str) -> Option<()> {
        match k {
            "fontSize" => self.size = px(v)?,
            "fontWeight" => self.weight = weight(v)?,
            "lineHeight" => self.line = v.parse().ok().or_else(|| Some(px(v)? / self.size))?,
            "letterSpacing" => self.space = if v == "normal" { 0.0 } else { px(v)? },
            // "600 28px/1.2 a family, another": the family is always ours, for now
            "font" => {
                let words: Vec<&str> = v.split_whitespace().collect();
                let i = words.iter().position(|w| w.contains("px"))?;
                let (size, line) = words[i].split_once('/').map_or((words[i], Some(1.2)), |(s, l)| (s, l.parse().ok()));
                (self.size, self.line, self.weight) = (px(size)?, line?, if i == 0 { 400.0 } else { weight(words[i - 1])? })
            }
            "color" => self.ink = colour(v)?,
            "background" | "backgroundColor" => self.back = colour(v)?,
            "borderRadius" => self.round = px(v)?,
            "padding" => { let p: Vec<f64> = v.split_whitespace().map(px).collect::<Option<_>>()?; self.pad = match p[..] { [a] => [a; 4], [a, b] => [a, b, a, b], [a, b, c] => [a, b, c, b], [a, b, c, d] => [a, b, c, d], _ => return None } }
            "justifyContent" => self.place[0] = side(v)?,
            "alignItems" => self.place[1] = side(v)?,
            "textAlign" => self.lines = side(v)?,
            "textShadow" => self.shadow = if v == "none" { None } else { Some(shadow(v)?) },
            _ => return None,
        }
        Some(())
    }
}
fn px(v: &str) -> Option<f64> { v.strip_suffix("px").or((v == "0").then_some("0"))?.parse().ok().filter(|v: &f64| v.is_finite()) }
fn weight(v: &str) -> Option<f64> { match v { "normal" => Some(400.0), "bold" => Some(700.0), v => v.parse().ok() } }
fn side(v: &str) -> Option<Side> { Some(match v { "flex-start" | "start" | "left" => Side::Start, "center" => Side::Middle, "flex-end" | "end" | "right" => Side::End, _ => return None }) }
/// one shadow and no more: "0 2px 14px rgba(0,0,0,.6)"
fn shadow(v: &str) -> Option<Shadow> {
    let (at, ink) = v.split_at(v.find('#').or_else(|| v.find("rgb")).or_else(|| Some(v.rfind(' ')? + 1))?);
    let n: Vec<f64> = at.split_whitespace().map(px).collect::<Option<_>>()?;
    Some(Shadow { off: [*n.first()?, *n.get(1)?], blur: n.get(2).copied().unwrap_or(0.0), ink: colour(ink.trim())? })
}
/// red, green, blue and cover, 0 to 1, as they are written and not as light
pub fn colour(v: &str) -> Option<[f32; 4]> {
    if let Some(h) = v.strip_prefix('#') {
        let n: Vec<u32> = h.chars().map(|c| c.to_digit(16)).collect::<Option<_>>()?;
        let n: Vec<u32> = match n.len() { 3 | 4 => n.iter().map(|d| d * 17).collect(), 6 | 8 => n.chunks(2).map(|d| d[0] * 16 + d[1]).collect(), _ => return None };
        return Some([0, 1, 2, 3].map(|i| n.get(i).map_or(1.0, |v| *v as f32 / 255.0)))
    }
    if let Some(a) = v.strip_prefix("rgba(").or(v.strip_prefix("rgb(")).and_then(|a| a.strip_suffix(')')) {
        let n: Vec<f32> = a.split([',', ' ', '/']).filter(|p| !p.is_empty()).map(|p| p.parse().ok()).collect::<Option<_>>()?;
        if !(3..=4).contains(&n.len()) { return None }
        return Some([n[0] / 255.0, n[1] / 255.0, n[2] / 255.0, n.get(3).copied().unwrap_or(1.0)].map(|v| v.clamp(0.0, 1.0)))
    }
    match v { "white" => Some([1.0; 4]), "black" => Some([0.0, 0.0, 0.0, 1.0]), "transparent" => Some([0.0; 4]), _ => None }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn what_sparks_say_is_understood() {
        let s = Style::read(&json!({ "font": "600 28px/1 system-ui, sans-serif", "background": "rgba(0, 0, 0,.5)", "borderRadius": "999px", "padding": "0 18px", "textShadow": "1px 2px 3px #f00", "justifyContent": "flex-start", "letterSpacing": "-2px" }));
        assert_eq!((s.size, s.weight, s.line, s.space, s.back, s.round, s.pad, s.place[0]), (28.0, 600.0, 1.0, -2.0, [0.0, 0.0, 0.0, 0.5], 999.0, [0.0, 18.0, 0.0, 18.0], Side::Start));
        assert_eq!(s.shadow, Some(Shadow { off: [1.0, 2.0], blur: 3.0, ink: [1.0, 0.0, 0.0, 1.0] }));
        assert_eq!(Style::read(&json!({ "textShadow": "0 0 4px rgba(1,2,3,.5)" })).shadow.unwrap().blur, 4.0);
        assert!(s.not.is_empty() && Style::read(&json!({ "textShadow": "none" })).shadow.is_none());
    }
    #[test]
    fn what_is_not_there_is_named() {
        let s = Style::read(&json!({ "background": "linear-gradient(red, blue)", "fontSize": "2em", "mixBlendMode": "screen", "color": "#fff" }));
        assert_eq!((s.not.len(), s.size), (3, 56.0));
    }
}
