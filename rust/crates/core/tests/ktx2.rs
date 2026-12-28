//! Real photographs of a map against the page's own transcoder: `PIEDMONT_WEB=<map>/web cargo test -p piedmont-core --test ktx2 -- --ignored`
use core::future::ready;
#[test]
#[ignore = "needs a map's files"]
fn every_dot_is_the_same() {
    let dir = std::path::PathBuf::from(std::env::var("PIEDMONT_WEB").unwrap_or("/workspace/piedmont/data/sites/crofton-md/web".into()));
    for l in include_str!("fixtures/ktx2.txt").lines() {
        let mut p = l.split(' ');
        let name = p.next().unwrap();
        let b = std::fs::read(dir.join(name)).or_else(|_| std::fs::read(dir.join("outer").join(name))).unwrap();
        let t = std::time::Instant::now();
        let levels = piedmont_core::at_once(piedmont_core::ktx2::read(&b, || ready(()))).unwrap();
        println!("{name}: {:?}", t.elapsed());
        for (want, l) in p.zip(&levels) {
            let sum = l.dots().iter().fold(0x811c9dc5u32, |h, v| (h ^ u32::from(*v)).wrapping_mul(0x01000193));
            assert_eq!(want, format!("{}x{}:{sum:x}", l.size[0], l.size[1]), "{name}");
        }
    }
}
