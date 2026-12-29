//! The materials of a model as the card has them, and their pictures, which together stay within what they may take: the
//! largest are halved until they do. How large a picture is, is read from its first bytes before anything is unpacked.
use crate::{glb::{Cover, Lies, Limits, Material}, Pace};
use std::{collections::HashMap, future::Future, io::Cursor, pin::Pin};

/// dots of a picture, four bytes each
#[derive(Clone, Debug, Default)]
pub struct Dots { pub size: [u32; 2], pub rgba: Vec<u8> }
/// A picture on its way to the card, with its smaller copies. `light`: it is colours, and not numbers
#[derive(Clone, Debug)]
pub struct Picture { pub levels: Vec<Dots>, pub light: bool }
impl Picture { pub fn weight(&self) -> usize { self.levels.iter().map(|l| l.rgba.len()).sum() } }
/// One of a material's pictures: which, and how it lies
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Laid { pub picture: usize, pub lies: Lies }
/// A material: numbers, and which pictures it has. Of `how`, green is the roughness and blue the metal; of `shade`, red is what the sky reaches, and `shades` how much that counts.
#[derive(Clone, Debug)]
pub struct Look { pub name: String, pub colour: [f32; 4], pub metal: f32, pub rough: f32, pub glow: [f32; 3], pub bumps: f32, pub coat: f32, pub cover: Cover, pub shades: f32, pub base: Option<Laid>, pub how: Option<Laid>, pub normal: Option<Laid>, pub glows: Option<Laid>, pub shade: Option<Laid> }
/// Somebody who unpacks a picture, no larger than so many dots a side. An app does it on its threads (`unpacked`), a page has the browser do it.
pub type Unpack = dyn Fn(Vec<u8>, u32) -> Pin<Box<dyn Future<Output = Result<Dots, String>> + Send>> + Send + Sync;

fn reader(b: &[u8]) -> Option<image::ImageReader<Cursor<&[u8]>>> { image::ImageReader::new(Cursor::new(b)).with_guessed_format().ok().filter(|r| r.format().is_some()) }
/// how large it says it is
pub fn size_of(b: &[u8]) -> Option<[u32; 2]> { reader(b)?.into_dimensions().ok().map(|s| [s.0, s.1]).filter(|s| s[0] > 0 && s[1] > 0) }
/// half as large each way, or where it is one dot wide that way as it is
fn halved(d: &Dots, light: bool) -> Dots {
    let [w, h] = d.size;
    let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
    let mut rgba = Vec::with_capacity((nw * nh * 4) as usize);
    for y in 0..nh { for x in 0..nw {
        let at = [[x * 2, y * 2], [x * 2 + 1, y * 2], [x * 2, y * 2 + 1], [x * 2 + 1, y * 2 + 1]].map(|[x, y]| ((y.min(h - 1) * w + x.min(w - 1)) * 4) as usize);
        for c in 0..4 {
            let v = at.map(|a| u32::from(d.rgba[a + c]));
            // (light adds up as light: the mean of the squares)
            rgba.push(if light && c < 3 { f64::from(v.iter().map(|v| v * v).sum::<u32>() / 4).sqrt().round() as u8 } else { ((v.iter().sum::<u32>() + 2) / 4) as u8 })
        }
    } }
    Dots { size: [nw, nh], rgba }
}
/// by the crate `image`, in one go: for whoever has a thread for it
pub fn unpacked(b: &[u8], side: u32) -> Result<Dots, String> {
    let most = Limits::default().side;
    let mut r = reader(b).ok_or("it is no PNG, JPEG or WebP")?;
    let mut l = image::Limits::default();
    (l.max_image_width, l.max_image_height, l.max_alloc) = (Some(most), Some(most), Some(700 << 20));
    r.limits(l);
    let i = r.decode().map_err(|_| "it is damaged or too large".to_string())?.into_rgba8();
    let mut d = Dots { size: [i.width(), i.height()], rgba: i.into_raw() };
    while d.size[0].max(d.size[1]) > side.max(1) { d = halved(&d, true) }
    Ok(d)
}
async fn with_copies(d: Dots, light: bool, pace: &Pace) -> Picture {
    let mut levels = vec![d];
    while levels[levels.len() - 1].size != [1, 1] { let n = halved(&levels[levels.len() - 1], light); pace.did(n.rgba.len() / 8).await; levels.push(n) }
    Picture { levels, light }
}
/// what a picture and its copies take
fn weight([w, h]: [u32; 2]) -> usize { w as usize * h as usize * 16 / 3 }
fn capped(s: [u32; 2], side: u32) -> [u32; 2] { let mut s = s; while s[0].max(s[1]) > side { s = s.map(|v| (v / 2).max(1)) } s }

/// a picture as colours, or as numbers
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Use { Light(usize), Plain(usize) }
impl Use { fn image(self) -> usize { let (Use::Light(i) | Use::Plain(i)) = self; i } }
/// The looks, their pictures, and what was left out or made smaller, in words. `images`: as they are in the file.
pub async fn skins(all: &[Material], images: Vec<Vec<u8>>, budget: usize, unpack: &Unpack, pace: &Pace) -> (Vec<Look>, Vec<Picture>, Vec<String>) {
    let (mut notes, most) = (vec![], Limits::default().side);
    let sizes: Vec<Option<[u32; 2]>> = images.iter().map(|b| size_of(b).filter(|s| s[0].max(s[1]) <= most)).collect();
    let good = |l: Option<Lies>| l.filter(|l| sizes[l.image].is_some());
    let uses = |m: &Material| { let of = |l, how: fn(usize) -> Use| good(l).map(|l| (how(l.image), l)); [of(m.base, Use::Light), of(m.glows, Use::Light), of(m.normal, Use::Plain), of(m.how, Use::Plain), of(m.shade.filter(|_| m.shades > 0.0), Use::Plain)] };
    let mut wanted: Vec<Use> = vec![];
    for (u, _) in all.iter().flat_map(uses).flatten() { if !wanted.contains(&u) { wanted.push(u) } }
    let lost = all.iter().flat_map(|m| [m.base, m.how, m.normal, m.shade, m.glows]).flatten().filter(|l| sizes[l.image].is_none()).map(|l| l.image).collect::<std::collections::BTreeSet<_>>().len();
    /* ---- how large each may be ---- */
    let size = |u: &Use| sizes[u.image()].unwrap();
    let mut sides: Vec<u32> = wanted.iter().map(|u| { let s = size(u); s[0].max(s[1]).min(4096) }).collect();
    let full = sides.clone();
    while wanted.iter().zip(&sides).map(|(u, s)| weight(capped(size(u), *s))).sum::<usize>() > budget {
        // the heaviest; of those alike what is not its colour first
        let Some(k) = (0..wanted.len()).filter(|k| sides[*k] > 64).max_by_key(|k| (weight(capped(size(&wanted[*k]), sides[*k])), !matches!(wanted[*k], Use::Light(_)))) else { break };
        sides[k] /= 2
    }
    if sides != full { notes.push(format!("Its pictures are larger than there is room for: {} of {} are drawn at a half or less.", sides.iter().zip(&full).filter(|s| s.0 < s.1).count(), full.len())) }
    /* ---- each unpacked as often as it is wanted, and no two at once ---- */
    let (mut pictures, mut place, mut broken): (Vec<Picture>, HashMap<Use, usize>, usize) = (vec![], HashMap::new(), lost);
    for (u, side) in wanted.iter().zip(sides) {
        let d = match unpack(images[u.image()].clone(), side).await { Ok(d) if d.size[0] > 0 && d.size[1] > 0 && d.rgba.len() == d.size[0] as usize * d.size[1] as usize * 4 => Some(d), _ => None };
        let Some(d) = d else { broken += 1; continue };
        place.insert(*u, pictures.len());
        pictures.push(with_copies(d, matches!(u, Use::Light(_)), pace).await)
    }
    if broken > 0 { notes.push(format!("{broken} of its pictures cannot be read and {} left out.", if broken == 1 { "is" } else { "are" })) }
    let looks = all.iter().map(|m| {
        let [base, glows, normal, how, shade] = uses(m).map(|u| u.and_then(|(u, lies)| Some(Laid { picture: *place.get(&u)?, lies })));
        // (a colour that is only there to be hidden by its picture is no colour when that is gone)
        Look { name: m.name.clone(), colour: m.colour, metal: if m.how.is_some() && how.is_none() { m.metal.min(0.2) } else { m.metal }, rough: m.rough, glow: if m.glows.is_some() && glows.is_none() { [0.0; 3] } else { m.glow }, bumps: m.bumps, coat: m.coat, cover: m.cover, shades: m.shades, base, how, normal, glows, shade }
    }).collect();
    (looks, pictures, notes)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn png(w: u32, h: u32, c: [u8; 4]) -> Vec<u8> { let mut o = vec![]; image::RgbaImage::from_pixel(w, h, image::Rgba(c)).write_to(&mut Cursor::new(&mut o), image::ImageFormat::Png).unwrap(); o }
    #[test]
    fn pictures_stay_within_what_they_may_take_and_a_broken_one_is_told() {
        let lies = |image| Some(Lies { image, set: 0, by: [0.0; 2], scale: [1.0; 2], turn: 0.0 });
        let m = Material { base: lies(0), how: lies(1), shade: lies(2), normal: lies(3), ..Material::plain() };
        let images = vec![png(512, 256, [200, 10, 10, 255]), png(256, 256, [0, 90, 30, 255]), png(64, 64, [77, 0, 0, 255]), b"no picture at all".to_vec()];
        let go = |budget| crate::now(skins(std::slice::from_ref(&m), images.clone(), budget, &|b, s| Box::pin(async move { unpacked(&b, s) }), &Pace::none()));
        let (l, p, notes) = go(64 << 20);
        assert_eq!((p.len(), notes.len(), l[0].normal), (3, 1, None), "{notes:?}");
        assert_eq!((p[l[0].how.unwrap().picture].levels[0].rgba[1], p[l[0].shade.unwrap().picture].levels[0].rgba[0]), (90, 77));
        assert!(p[l[0].base.unwrap().picture].levels.len() == 10);
        let (_, p, notes) = go(200_000);
        assert!(p.iter().map(Picture::weight).sum::<usize>() <= 201_000 && notes.len() == 2);
    }
}
