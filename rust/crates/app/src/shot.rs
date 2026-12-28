//! The game with no window: sixty pictures' worth of play a second, as fast as it goes, and the last one drawn. The
//! ground is waited for, so the same command ends in the same place every time.
use crate::{gpu::{backends, instance, Gpu, COLOR}, hud, options::{press, Options}, scene::{blocks, Scene}, table, News};
use piedmont_engine::{clock::Times, Game};
use piedmont_host::live::Program;
use std::{cell::RefCell, rc::Rc, time::Instant};

const DT: f64 = 1.0 / 60.0;
pub fn run(mut g: Game, o: &Options, program: Option<Rc<RefCell<Program>>>) -> Result<(), String> {
    g.world.patient = true;
    let (mut news, mut times) = (News::default(), Times::default());
    let (n, from) = ((o.end().unwrap_or(2.0) / DT).round() as u64, g.world.here());
    let mut gone = 0.0;
    for i in 0..n {
        press(o, &mut g.world.input, i as f64 * DT);
        let (was, t) = (g.world.here(), Instant::now());
        g.frame(DT);
        times.add(t.elapsed().as_secs_f64());
        let at = g.world.here();
        gone += (at[0] - was[0]).hypot(at[2] - was[2]);
        news.hear(&mut g.world);
    }
    let w = &g.world;
    let at = w.here();
    println!("{:.1} s played in {} steps: from {:.1} east, {:.1} north to {:.3}, {:.3}, {:.3} up; {gone:.0} m driven", w.time, w.steps, from[0], -from[2], at[0], -at[2], at[1]);
    if let Some(c) = &w.car { println!("{:.1} m/s, {} wheels down, damage {:.2}", c.state.speed, c.state.grounded, c.state.damage) }
    let [mid, slow, slower, most] = times.say();
    println!("simulation, ms for a picture's worth: {mid:.2} in the middle, {slow:.2} at 95 %, {slower:.2} at 99 %, {most:.2} at most (the ground is waited for)");
    table(&g);
    if let Some(p) = program { println!("the game: {}", p.borrow_mut().state(&mut g.world)) }
    let Some(out) = &o.shot else { return Ok(()) };
    let gpu = Gpu::new(instance(backends(o.backend.as_deref())?), None)?;
    println!("{}", gpu.say());
    let mut s = Scene::new(&gpu, g.world.site.as_ref(), COLOR);
    s.sync(&gpu, g.world.site.as_ref(), true);
    let canvas = gpu.canvas(o.size);
    let (view, mut times) = (canvas.create_view(&Default::default()), Times::default());
    let (blocks, page) = (blocks(&g.world), hud::page(&g.world, &news.lines(), o.size));
    for i in 0..11 {
        let t = Instant::now();
        s.draw(&gpu, &g.world.camera, &blocks, &page, &view, o.size);
        gpu.finish()?;
        // (the first one makes things)
        if i > 0 { times.add(t.elapsed().as_secs_f64()) }
    }
    let [mid, .., most] = times.say();
    println!("{} triangles at {}x{}: {mid:.1} ms a picture, {most:.1} at most", s.triangles, o.size[0], o.size[1]);
    gpu.shot(&canvas, out)?;
    println!("{}", out.display());
    Ok(())
}
