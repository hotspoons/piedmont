//! piedmont-host <dist> <network.txt> [cars] : what hooks and scripts do and cost, without a browser.
use piedmont_core::{hooks::{Alone, Host, TRAFFIC_DECIDE}, drivers::StepOpts, net::Network, traffic::Traffic};
use piedmont_host::{modules::{Modules, Only}, script::{Library, World}};
use std::{path::Path, time::Instant};

const GAME: &str = "import { start } from '@apex/core'\nimport { play } from 'play'\nimport game from 'game:lamplighters'\n__log(JSON.stringify(await play(game, start(floor))))";
const LEARNERS: &str = "import { start } from '@apex/core'\nimport { digest } from 'play'\nimport setup from 'game:learners'\nconst t = start(floor)\nsetup()\nt.step(1 / 30, 900)\n__log(digest(t) + ' after 30 s with learners' + JSON.stringify(t.errors))";
const COST: &str = "import { start } from '@apex/core'\nimport { cost } from 'play'\nfor (const [k, v] of Object.entries(cost(start(floor)))) __log(k + ': ' + v)";
const THROWS: &str = "import { start } from '@apex/core'\nconst t = start(floor)\nt.define('bad', { decide() { throw new Error('no idea') } })\nfor (const c of t) t.assign(c, 'bad')\nt.step(1 / 30, 3)\n__log('a decider that throws: ' + JSON.stringify(t.errors) + ', and the cars drive on: ' + [...t].some((c) => c.v > 5))";

fn pace(t: &mut Traffic, h: &mut dyn Host) -> String {
    let mut a: Vec<f64> = (0..9).map(|_| { let from = Instant::now(); for _ in 0..40 { t.step(1.0 / 30.0, &StepOpts::default(), h) } from.elapsed().as_secs_f64() * 25.0 }).collect();
    a.sort_by(f64::total_cmp);
    format!("{:.4} ms ({:.4} to {:.4})", a[4], a[0], a[8])
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (dist, cars) = (Path::new(&a[1]), a.get(3).map_or(2000, |n| n.parse().unwrap()));
    let text = std::fs::read_to_string(&a[2]).unwrap();
    let fresh = || Traffic::new(Network::read(&text).unwrap(), 7, cars);
    let sample = std::fs::read(dist.join("sample.wasm")).unwrap();

    println!("== hooks: {cars} cars, a step (the middle of nine goes of 40)");
    println!("no hook                {}", pace(&mut fresh(), &mut Alone));
    for metered in [true, false] {
        for (name, on) in [("pre + post", 5), ("pre", 1), ("post", 4), ("replace", 2)] {
            let mut m = Modules::new(metered);
            m.add("sample", 0, &sample, 50_000_000).unwrap();
            m.guests[0].config(on);
            let mut h = Only::new(m, TRAFFIC_DECIDE);
            let p = pace(&mut fresh(), &mut h);
            let g = &h.m.guests[0];
            println!("{name:<11}{} {p}; in the hook {:.1} µs a call, faults {}", if metered { "metered  " } else { "unmetered" }, g.seconds / g.calls as f64 * 1e6, g.faults);
        }
    }
    for (name, on) in [("a module that traps", 9), ("one that never ends", 17)] {
        let mut m = Modules::default();
        m.add("sample", 0, &sample, 50_000_000).unwrap();
        m.guests[0].config(on);
        let (mut h, mut t, mut plain) = (Only::new(m, TRAFFIC_DECIDE), fresh(), fresh());
        for _ in 0..90 { t.step(1.0 / 30.0, &StepOpts::default(), &mut h); plain.step(1.0 / 30.0, &StepOpts::default(), &mut Alone) }
        let same = t.d.cars.iter().zip(&plain.d.cars).all(|(a, b)| a.x == b.x && a.v == b.v);
        println!("{name}: asked {} times and no more; the traffic is {} it would have been without: {}", h.m.guests[0].calls, if same { "what" } else { "NOT what" }, h.m.guests[0].last_fault.lines().last().unwrap_or(""));
    }

    type Run = fn(&mut World, &Library, &str) -> Result<(), String>;
    let engines: &[(&str, Run)] = &[
        #[cfg(feature = "v8")]
        ("V8", |w, l, s| piedmont_host::v8host::run(w, l, s, |s| println!("   {s}"))),
        #[cfg(feature = "quickjs")]
        ("QuickJS", |w, l, s| piedmont_host::quickjs::run(w, l, s, |s| println!("   {s}"))),
    ];
    for (name, run) in engines {
        println!("== {name}");
        for (what, main, n) in [("lamplighters.ts", GAME, 200), ("learners.ts", LEARNERS, cars), ("a decider for each car", COST, cars), ("faults", THROWS, 50)] {
            let lib = Library::new(dist);
            let mut w = World::new(Traffic::new(Network::read(&text).unwrap(), 7, n), Modules::default());
            let t = Instant::now();
            let r = run(&mut w, &lib, main);
            println!("   [{what}: {:.0} ms in all, {:.1} of them taking types off{}]", t.elapsed().as_secs_f64() * 1000.0, lib.strip_seconds.get() * 1000.0, r.err().map_or(String::new(), |e| format!(" FAILED: {e}")));
        }
    }
}
