//! Two who look at one world from places ten kilometres apart, one in a storm and one beside it: in the real game, on a real map,
//! each has in every frame the weather he has where he plays alone, and it is drawn so. (The ground is still loaded round the first
//! alone, so what the other one sees is drawn in his own game, with the weather out of the one they share.)
use piedmont::{engine::{car::Controls, weather::{strike::Lightning, Choice, Weather}, Game, Start}, gpu};
use piedmont_os::{Disk, Place};
use piedmont_render::{Gpu, Scene, COLOR};
use piedmont_view::{light::{Sun, SEASONS}, Dress, Words};

const DT: f64 = 1.0 / 60.0;
const FRAMES: usize = 900;
const SIZE: [u32; 2] = [480, 270];
/// metres east and south: under the first tower of the storm, and out of its rain
const UNDER: [f64; 2] = [1500.0, 1000.0];
const BESIDE: [f64; 2] = [-1471.0, -8881.0];
type V = [f64; 3];

/// all that one has of the weather. (Lightning is everybody's: where it strikes depends on who must not be struck.)
fn told(w: &Weather) -> String { format!("{:?} {:?} {} {:?} {} {} {} {}", w.air, w.cells, w.grey, w.look, w.wet, w.pool, w.lain, w.lies) }
struct Played { g: Game, files: Place, eyes: Vec<V>, had: Vec<Vec<String>> }
/// A game that begins at a place, whose car drives or stands; `other`: where somebody else looks from in each frame.
fn play(at: [f64; 2], drives: bool, other: Option<&[V]>) -> Played {
    let map = std::env::var("PIEDMONT_MAP").unwrap_or("/workspace/piedmont/data/sites/crofton-bowie-md".into());
    let (site, files) = piedmont_os::map(&Place::find(&map, None).unwrap()).unwrap();
    let mut g = Game::new(Start { traffic: 0, weather: Choice::Storm, at: Some(at), ..Start::default() }, Some(site)).unwrap();
    g.world.patient = true;
    g.ready(true).unwrap();
    let (mut eyes, mut had) = (vec![], vec![vec![]; 1 + usize::from(other.is_some())]);
    for i in 0..FRAMES {
        // (the weather is changed on the way, and changed again before it has turned)
        match i { 400 => g.world.weather.choose(Choice::Snow), 600 => g.world.weather.choose(Choice::Storm), _ => {} }
        g.world.hands = Some(Controls { throttle: if drives { 1.0 } else { 0.0 }, ..Controls::default() });
        g.world.others = other.iter().map(|o| o[i]).collect();
        g.frame(DT);
        eyes.push(g.world.camera.eye);
        for (n, had) in had.iter_mut().enumerate() { g.world.weather.see(n); had.push(told(&g.world.weather)) }
        g.world.weather.see(0)
    }
    Played { g, files, eyes, had }
}
/// what is seen from where the camera of this game is
fn shot(gpu: &Gpu, p: &mut Played) -> Vec<u8> {
    let mut s = Scene::new(gpu, COLOR, &piedmont_view::stuff());
    Dress::new(Box::new(Disk::new(&p.files, "scene")), SEASONS[0].1.day, 1).sync(gpu, &mut s, p.g.world.site.as_mut(), true);
    let (mut sun, canvas) = (Sun::default(), gpu.canvas(SIZE));
    for _ in 0..4 {
        piedmont_view::draw(gpu, &mut s, &mut sun, &p.g.world, Some(&Words::default()), Some(DT), &canvas.create_view(&Default::default()), SIZE);
        gpu::finish(gpu).unwrap();
    }
    let c = gpu.copy(&canvas, |_| ());
    gpu::finish(gpu).unwrap();
    c.rgb().unwrap()
}
fn keep(name: &str, rgb: &[u8]) {
    let Ok(to) = std::env::var("PIEDMONT_SHOTS") else { return };
    let mut p = png::Encoder::new(std::fs::File::create(format!("{to}/apart-{name}.png")).unwrap(), SIZE[0], SIZE[1]);
    p.set_color(png::ColorType::Rgb);
    p.write_header().unwrap().write_image_data(rgb).unwrap()
}

/// `PIEDMONT_SHOTS`: a folder for the pictures
#[test]
#[ignore = "needs data/sites/crofton-bowie-md and a card, or VK_DRIVER_FILES with one of software"]
fn two_far_apart_have_the_weather_each_has_alone() {
    let (under, mut beside) = (play(UNDER, false, None), play(BESIDE, true, None));
    let mut both = play(UNDER, false, Some(&beside.eyes));
    let (from, to) = (beside.eyes[0], beside.eyes[FRAMES - 1]);
    let far = |a: V, b: V| (a[0] - b[0]).hypot(a[2] - b[2]);
    println!("{:.0} m apart; the other one drove {:.0} m; {} looked", far(under.eyes[FRAMES - 1], to), far(from, to), both.g.world.weather.lookers());
    assert!(far(under.eyes[FRAMES - 1], to) > 9000.0 && far(from, to) > 50.0 && both.g.world.weather.lookers() == 2);
    assert_eq!(both.eyes, under.eyes, "the first is somewhere else because somebody looks");
    for (n, alone) in [&under, &beside].into_iter().enumerate() {
        let wrong: Vec<usize> = (0..FRAMES).filter(|i| both.had[n][*i] != alone.had[0][*i]).collect();
        assert!(wrong.is_empty(), "{n}: {} frames are others than alone, the first {}: {} and alone {}", wrong.len(), wrong[0], both.had[n][wrong[0]], alone.had[0][wrong[0]]);
    }
    // (or none of this proves a thing)
    let differ = (0..FRAMES).filter(|i| both.had[0][*i] != both.had[1][*i]).count();
    println!("{differ} of {FRAMES} frames are not the same for both");
    assert!(differ > FRAMES / 2);

    let gpu = gpu::open(gpu::instance(gpu::backends(None).unwrap()), None, false).unwrap().0;
    // (a flash is over in a moment, and is everybody's)
    for p in [&mut beside, &mut both] { p.g.world.weather.lightning = Lightning::default() }
    let alone = shot(&gpu, &mut beside);
    std::mem::swap(&mut beside.g.world.weather, &mut both.g.world.weather);
    beside.g.world.weather.see(1);
    let shared = shot(&gpu, &mut beside);
    beside.g.world.weather.see(0);
    let first = shot(&gpu, &mut beside);
    for (name, p) in [("alone", &alone), ("shared", &shared), ("with-the-weather-of-the-first", &first)] { keep(name, p) }
    let off = |a: &[u8], b: &[u8]| a.chunks_exact(3).zip(b.chunks_exact(3)).filter(|(a, b)| a != b).count();
    println!("dots that are others than alone: {}; with the weather of the first: {}", off(&alone, &shared), off(&alone, &first));
    assert_eq!(off(&alone, &shared), 0);
    assert!(off(&alone, &first) > 5000)
}
