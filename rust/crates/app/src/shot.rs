//! The game with no window: sixty pictures' worth of play a second, as fast as it goes, and the last one drawn. The
//! ground is waited for, so the same command ends in the same place every time.
use crate::{atlas, dress, gpu::{backends, finish, instance, open, scene, shot}, hear, options::{press, sounds, Options}, table};
use piedmont_engine::{clock::Times, Game};
use piedmont_host::live::Program;
use piedmont_speaker::Tape;
use piedmont_render::{Gpu, Pane, Scene, COLOR};
use piedmont_view::{News, Words};
use std::{cell::RefCell, rc::Rc, time::Instant};

const DT: f64 = 1.0 / 60.0;
/// A picture that lacks what was given to it is none, and whoever asked hears of it: it is not written, and the program says so by its exit code
fn lacks(s: &piedmont_render::Scene) -> Result<(), String> { s.tracer.as_ref().and_then(|t| t.missing()).map_or(Ok(()), |m| Err(format!("the picture is not whole: {m}"))) }
pub fn run(mut g: Game, o: &Options, program: Option<Rc<RefCell<Program>>>) -> Result<(), String> {
    g.world.patient = true;
    let (mut news, mut times) = (News::default(), Times::default());
    let (n, from) = ((o.end().unwrap_or(2.0) / DT).round() as u64, g.world.here());
    let mut tape = o.sound.is_some().then(|| Tape::new(&sounds())).transpose()?;
    if let Some(t) = &mut tape { t.ears.sfx.volumes(o.volumes) }
    let mut gone = 0.0;
    for i in 0..n {
        press(o, &mut g.world, i as f64 * DT);
        let (was, t) = (g.world.here(), Instant::now());
        g.frame(DT);
        times.add(t.elapsed().as_secs_f64());
        let at = g.world.here();
        gone += (at[0] - was[0]).hypot(at[2] - was[2]);
        if let Some(t) = &mut tape { let sky = o.sky(&g.world); t.tick(&mut g.world, DT, &sky) }
        hear(&mut news, &mut g.world);
    }
    if let (Some(t), Some(f)) = (&tape, &o.sound) { println!("{}: {}\n{}", f.display(), t.write(f)?, t.ears.state()) }
    let w = &g.world;
    let at = w.here();
    println!("{:.1} s played in {} steps: from {:.1} east, {:.1} north to {:.3}, {:.3}, {:.3} up; {gone:.0} m driven", w.time, w.steps, from[0], -from[2], at[0], -at[2], at[1]);
    if let Some(c) = &w.car { println!("{:.1} m/s, {} wheels down, damage {:.2}", c.state.speed, c.state.grounded, c.state.damage) }
    let [mid, slow, slower, most] = times.say();
    println!("simulation, ms for a picture's worth: {mid:.2} in the middle, {slow:.2} at 95 %, {slower:.2} at 99 %, {most:.2} at most (the ground is waited for)");
    table(&g);
    if let Some(p) = program { println!("the game: {}", p.borrow_mut().state(&mut g.world)) }
    let Some(out) = &o.shot else { return Ok(()) };
    if let Some(l) = o.looks.first() { stand(&mut g, *l, true) }
    let (gpu, traced) = open(instance(backends(o.backend.as_deref())?), None, o.rays.borrow().on)?;
    println!("{}", gpu.say());
    let from = Instant::now();
    let mut s = scene(&gpu, COLOR, &traced, &o.rays);
    let made = from.elapsed().as_secs_f64();
    let mut dress = dress(o, &g);
    dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
    println!("made for the card in {:.2} s: {made:.2} s what everything is made of, and then all that can be seen from here", from.elapsed().as_secs_f64());
    let size = o.size.map(|v| v.min(gpu.most()));
    let canvas = gpu.canvas(size);
    let (view, mut times) = (canvas.create_view(&Default::default()), Times::default());
    let (mut card, mut sun) = (Times::default(), o.sun(&g.world));
    let mut map = atlas(o);
    if let Some(at) = o.whole { map.see(&mut g.world, at) }
    if o.look.is_none() || map.open { let t = Instant::now(); map.settle(&gpu, &mut s, &mut g.world, size); println!("the map: {:.2} s", t.elapsed().as_secs_f64()) }
    for (k, v) in &o.set {
        let mut done = false;
        piedmont_view::owners(&mut sun, &mut s, &mut g.world, &mut |t| if let Some(r) = k.strip_prefix(t.id()).and_then(|k| k.strip_prefix('.')).and_then(|k| t.rows().iter().find(|r| r.key == k)) { if let Some(v) = r.fit(*v) { t.set(r.key, v); done = true } });
        if !done { return Err(format!("--set: nobody has a number called {k}")) }
    }
    if o.panes { return panes(&gpu, &mut s, &mut g, o, size, out) }
    if let Some(l) = o.film { return film(&gpu, &mut s, &mut g, o, &mut dress, &canvas, size, out, l) }
    let aside = piedmont_view::map::aside(size);
    for i in 0..11 {
        let t = Instant::now();
        piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, (o.look.is_none() && !map.open).then_some(&Words { news: &news.lines(), panel: &[], menu: None, aside, gear: None }), None, &view, size);
        finish(&gpu)?;
        // (only a picture tells that it takes the Milky Way)
        if i == 0 && s.wants_band() { dress.sync(&gpu, &mut s, g.world.site.as_mut(), true) }
        for ms in s.took().into_iter().flatten() { card.add(ms / 1000.0) }
        // (the first one makes things)
        if i > 0 { times.add(t.elapsed().as_secs_f64()) }
    }
    let [mid, .., most] = times.say();
    println!("{} triangles in {} draws at {}x{}: {mid:.1} ms a picture, {most:.1} at most", s.triangles, s.draws, size[0], size[1]);
    // (whatever is still on its way belongs into the picture)
    for _ in 0..100 { if s.tracer.as_ref().is_none_or(|t| t.built()) { break } piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &view, size); finish(&gpu)? }
    if let Some(t) = &s.tracer { println!("{}", t.say()) }
    lacks(&s)?;
    if !card.is_empty() { println!("{:.2} ms of it on the card, by its own clock: {:.2?}", card.say()[0], s.parts()) }
    println!("MB on the card: {:?}", s.holds().map(|(k, b)| (k, b / 1_000_000)));
    shot(&gpu, &canvas, out)?;
    println!("{}", out.display());
    for (n, l) in o.looks.iter().enumerate().skip(1) {
        stand(&mut g, *l, true);
        dress.sync(&gpu, &mut s, g.world.site.as_mut(), true);
        let mut card = Times::default();
        for _ in 0..4 {
            piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &view, size);
            finish(&gpu)?;
            for ms in s.took().into_iter().flatten() { card.add(ms / 1000.0) }
        }
        for _ in 0..100 { if s.tracer.as_ref().is_none_or(|t| t.built()) { break } piedmont_view::draw(&gpu, &mut s, &mut sun, &g.world, None, None, &view, size); finish(&gpu)? }
        lacks(&s)?;
        let out = out.with_file_name(format!("{}-{}.png", out.file_stem().unwrap_or_default().to_string_lossy(), n + 1));
        shot(&gpu, &canvas, &out)?;
        println!("{}: {} triangles in {} draws, {:.2} ms on the card", out.display(), s.triangles, s.draws, card.say()[0]);
    }
    Ok(())
}
/// The camera stands there. `load`: the map comes to be round it too
fn stand(g: &mut Game, ([x, y, up, round, pitch, fov], over): ([f64; 6], bool), load: bool) {
    let ((s, c), (sp, cp)) = (round.to_radians().sin_cos(), pitch.to_radians().sin_cos());
    let w = &mut g.world;
    if let Some(s) = w.site.as_mut().filter(|_| load) { s.settle(x, -y); s.reach_out([x, -y], true) }
    let up = up + if over { w.site.as_ref().and_then(|s| s.ground(x, -y)).unwrap_or(0.0) } else { 0.0 };
    (w.camera.eye, w.camera.at, w.camera.up, w.camera.fov) = ([x, up, -y], [x + s * cp, up + sp, -y - c * cp], [0.0, 1.0, 0.0], fov);
    // (it may rain here and not there)
    if load { w.weather.tick(w.date, 0.0, [x, -y], w.time + 1.0); }
}
/// A row of pictures as in play, along the places of `--look`, or without any from behind who drives as `--keys` and `--auto` say: what is built up from one to the next, and eyes that get used to where one is, are as whoever plays has them.
#[allow(clippy::too_many_arguments)]
fn film(gpu: &Gpu, s: &mut Scene, g: &mut Game, o: &Options, dress: &mut piedmont_view::Dress, canvas: &wgpu::Texture, size: [u32; 2], out: &std::path::Path, [long, each]: [f64; 2]) -> Result<(), String> {
    let (view, mut sun, dt, all) = (canvas.create_view(&Default::default()), o.sun(&g.world), 1.0 / each, &o.looks);
    // (two seconds in the first place, so that eyes are used to it)
    let (first, n, every) = ((2.0 * each).round() as i64, (long * each).round() as i64, (each / 2.0).round().max(1.0) as i64);
    let mut took = [(); 3].map(|()| Times::default());
    let (mut slow, mut made) = (vec![], [0; 3]);
    for i in -first..=n {
        let from = Instant::now();
        if all.is_empty() { press(o, &mut g.world, (i + first) as f64 * dt); g.frame(dt); } else {
            let at = (i.max(0) as f64 / n.max(1) as f64) * (all.len() - 1) as f64;
            let k = (at as usize).min(all.len().saturating_sub(2));
            let (a, b) = (all[k], all[(k + 1).min(all.len() - 1)]);
            g.world.time += dt;
            stand(g, (std::array::from_fn(|i| a.0[i] + (b.0[i] - a.0[i]) * (at - k as f64)), a.1), true);
        }
        dress.sync(gpu, s, g.world.site.as_mut(), true);
        let t = Instant::now();
        piedmont_view::draw(gpu, s, &mut sun, &g.world, None, Some(dt), &view, size);
        let here = t.elapsed().as_secs_f64();
        finish(gpu)?;
        let before = std::mem::replace(&mut made, s.tracer.as_ref().map_or([0; 3], |t| t.made()));
        if i >= 0 { slow.push((t.elapsed().as_secs_f64(), here, i as f64 * dt, std::array::from_fn::<u64, 3, _>(|k| made[k] - before[k]))) }
        // (the first ones make things)
        if i >= 0 { took[0].add(t.elapsed().as_secs_f64()); if let Some([a, b, _]) = s.tracer.as_ref().and_then(|t| t.took()) { took[1].add(a / 1000.0); took[2].add(b / 1000.0) } }
        if i < 0 || i % every != 0 { continue }
        let to = out.with_file_name(format!("{}-f{:02}.png", out.file_stem().unwrap_or_default().to_string_lossy(), i / every + 1));
        shot(gpu, canvas, &to)?;
        println!("{}: {:.1} s, {:.0} ms to get there and draw it, eyes {:.2}", to.display(), i as f64 * dt, from.elapsed().as_secs_f64() * 1000.0, s.tracer.as_ref().map_or(1.0, |t| t.eyes()));
    }
    let [all, traced, rest] = took.map(|t| if t.is_empty() { "nobody tells".into() } else { format!("{:.1} ms, {:.1} at 95 %", t.say()[0], t.say()[1]) });
    println!("a picture in play, waited for: {all}; of it tracing by the card's clock {traced}; denoising {rest}; by parts, of the rest: {:.2?}", s.parts());
    slow.sort_by(|a, b| b.0.total_cmp(&a.0));
    println!("the slowest: {}", slow.iter().take(10).map(|(all, here, at, [w, s, g])| format!("at {at:.2} s {:.1} ms, {:.1} of them here ({w} wholes, {s} structures, {g} times grass)", all * 1e3, here * 1e3)).collect::<Vec<_>>().join("; "));
    println!("without any of these in it: {:.1} ms in the middle, {} of {} pictures", { let mut v: Vec<f64> = slow.iter().filter(|s| s.3 == [0; 3]).map(|s| s.0 * 1e3).collect(); v.sort_by(f64::total_cmp); v.get(v.len() / 2).copied().unwrap_or(0.0) }, slow.iter().filter(|s| s.3 == [0; 3]).count(), slow.len());
    if let Some(t) = &s.tracer { println!("{}", t.say()) }
    lacks(s)
}
/// All the places of `--look` in one picture, as a split screen has them, and what each view costs: a row of pictures, a sixtieth of a second apart.
fn panes(gpu: &Gpu, s: &mut Scene, g: &mut Game, o: &Options, size: [u32; 2], out: &std::path::Path) -> Result<(), String> {
    let n = o.looks.len();
    if !(1..=4).contains(&n) { return Err(format!("--panes wants one to four --look, and there are {n}")) }
    if s.tracer.is_some() { return Err("--panes: the ray tracer keeps what it knows for one who looks, not for several".into()) }
    let ([w, h], across, down) = (size, if n > 1 { 2 } else { 1 }, if n > 2 { 2 } else { 1 });
    let canvas = gpu.canvas(size);
    let to = canvas.create_view(&Default::default());
    // whose it is, where he looks, how long he took here, and on the card
    let mut all: Vec<_> = (0..n as u32).map(|i| (s.first.take().unwrap_or_else(|| s.view(gpu)), o.sun(&g.world), Pane { origin: [i % across * (w / across), i / across * (h / down)], size: [w / across, h / down] }, Times::default(), Times::default())).collect();
    let mut whole = Times::default();
    for i in 0..150 {
        g.world.time += DT;
        let from = Instant::now();
        for (n, ((v, sun, pane, here, card), l)) in all.iter_mut().zip(&o.looks).enumerate() {
            stand(g, *l, false);
            let t = Instant::now();
            piedmont_view::draw_in(gpu, s, v, sun, &g.world, None, Some(DT), &to, *pane, n == 0);
            // (the first ones make things)
            if i >= 30 { here.add(t.elapsed().as_secs_f64()) }
            for ms in v.took().into_iter().flatten() { if i >= 30 { card.add(ms / 1000.0) } }
        }
        finish(gpu)?;
        if i >= 30 { whole.add(from.elapsed().as_secs_f64()) }
    }
    let mb = |b: u64| (b as f64 / 1e5).round() / 10.0;
    for (n, (v, _, pane, here, card)) in all.iter().enumerate() {
        let on = if card.is_empty() { "the card does not tell its time".into() } else { format!("{:.2} ms on the card, {:.2} at 95 %", card.say()[0], card.say()[1]) };
        println!("view {}, {}x{}: {:.2} ms here, {:.2} at 95 %; {on}; {} MB: {:?}", n + 1, pane.size[0], pane.size[1], here.say()[0], here.say()[1], mb(v.weight()), v.holds().map(|(k, b)| (k, mb(b))));
    }
    println!("all of it: {:.2} ms a picture, waited for; and what all views share, MB: {:?}", whole.say()[0], s.holds().map(|(k, b)| (k, mb(b))));
    shot(gpu, &canvas, out)?;
    println!("{}", out.display());
    Ok(())
}
