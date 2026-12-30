//! Where a map's files are: a folder, or a web address with a copy of what was fetched kept on the disk.
//!
//! The manifest is asked for each time (by its tag, so that one that has not changed is not sent again), and what is
//! kept of a map is kept under the manifest it belongs to: a map that was baked again starts anew, and its old files
//! go. Without a network a map plays as far as it was seen before.
//!
//! A map whose files are named by what is in them (tools/name-files.py) has an `index.json` that says which is which. Then
//! only that is asked for each time, and what is kept is kept for good: it is the same file in the next bake.
use piedmont_engine::papers::PAPERS;
use std::{collections::HashMap, fs, io::Write, path::{Path, PathBuf}, sync::{Arc, Mutex, OnceLock}, time::{Duration, SystemTime}};

/// bytes: what all maps together may keep on the disk
pub const KEEP: u64 = 6 << 30;
/// a file larger than this is not one of a map's
const LARGEST: u64 = 1 << 30;

#[derive(Clone)]
pub enum Place { Folder(PathBuf, Names), Web(Arc<Web>) }
pub struct Web { agent: ureq::Agent, base: String, kept: PathBuf, names: Names }
/// what the files of a map are really called, by the names the engine has for them; empty: just so
#[derive(Clone, Default)]
pub struct Names(Arc<HashMap<String, String>>);
impl Names {
    /// out of a map's index.json, if it is one
    fn of(b: &[u8]) -> Option<Names> {
        let v: serde_json::Value = serde_json::from_slice(b).ok()?;
        if v["format"] != "piedmont-files-1" { return None }
        let one = |(k, h): (&String, &serde_json::Value)| { let h = h.as_str().filter(|h| h.len() > 8 && h.bytes().all(|c| c.is_ascii_alphanumeric()))?; Some((k.clone(), format!("by/{}/{h}{}", &h[..2], k.rfind('.').map_or("", |i| &k[i..])))) };
        Some(Names(Arc::new(v["files"].as_object()?.iter().filter_map(one).collect())))
    }
    fn at<'a>(&'a self, name: &'a str) -> &'a str { self.0.get(name).map_or(name, |n| n) }
}
const INDEX: &str = "index.json";

impl Place {
    /// `map`: a baked map's directory (or the `web` one in it), its web address, or a map's name, which is looked for
    /// in `data`: a folder or an address with `sites/<name>` or `<name>` under it.
    pub fn find(map: &str, data: Option<&str>) -> Result<Place, String> {
        if web(map) { return Ok(Place::Web(Arc::new(Web::new(&format!("{}/", map.trim_end_matches('/'))))) ) }
        if Path::new(map).is_dir() { return Ok(Place::Folder(inner(Path::new(map)), Names::default())) }
        let plain = plain(map);
        let Some(data) = data.filter(|d| !d.is_empty() && plain) else { return Err(format!("no map at {map}{}", if plain { format!(".\nSay where maps are: --data <folder or address>, or {{\"data\": \"<folder or address>\"}} in {}, or put them in {}", settings().display(), settings().with_file_name("sites").display()) } else { String::new() })) };
        if web(data) { return Ok(Place::Web(Arc::new(Web::new(&format!("{}/sites/{map}/web/", data.trim_end_matches('/')))))) }
        [Path::new(data).join("sites").join(map), Path::new(data).join(map)].iter().find(|d| d.is_dir()).map(|d| Place::Folder(inner(d), Names::default())).ok_or_else(|| format!("no map called {map} in {data}"))
    }
    /// the manifest, and the place its files are at from now on
    pub fn open(&self) -> Result<(String, Place), String> {
        match self {
            Place::Folder(d, _) => {
                let names = fs::read(d.join(INDEX)).ok().and_then(|b| Names::of(&b)).unwrap_or_default();
                fs::read_to_string(d.join(names.at("manifest.json"))).map(|t| (t, Place::Folder(d.clone(), names))).map_err(|e| format!("no map at {}: {e}", d.display()))
            }
            Place::Web(w) => {
                if let Some(names) = w.fresh(INDEX).ok().and_then(|b| Names::of(&b)) {
                    let p = Place::Web(Arc::new(Web { agent: w.agent.clone(), base: w.base.clone(), kept: w.kept.clone(), names }));
                    return String::from_utf8(p.read("manifest.json")?).map(|t| (t, p)).map_err(|_| format!("{}manifest.json is not text", w.base))
                }
                let bytes = w.fresh("manifest.json")?;
                let text = String::from_utf8(bytes).map_err(|_| format!("{}manifest.json is not text", w.base))?;
                let kept = w.kept.join(format!("{:016x}", hash(text.as_bytes())));
                // what belongs to another manifest is of no use any more
                for d in fs::read_dir(&w.kept).into_iter().flatten().flatten().filter(|d| d.path().is_dir() && d.path() != kept) { let _ = fs::remove_dir_all(d.path()); }
                Ok((text, Place::Web(Arc::new(Web { agent: w.agent.clone(), base: w.base.clone(), kept, names: Names::default() }))))
            }
        }
    }
    /// Another map in the same place, opened once: one drives into it (`piedmont_engine::joined`).
    fn other(&self, map: &str) -> Result<Place, String> {
        type All = Mutex<HashMap<String, Arc<Mutex<Option<Place>>>>>;
        static ALL: OnceLock<All> = OnceLock::new();
        if !plain(map) { return Err(format!("{map} is no name of a map")) }
        let at = match self {
            Place::Folder(d, _) => Place::Folder(d.ancestors().nth(2).ok_or_else(|| format!("no maps beside {}", d.display()))?.join(map).join("web"), Names::default()),
            Place::Web(w) => Place::Web(Arc::new(Web::new(&format!("{}/{map}/web/", w.base.strip_suffix("/web/").and_then(|b| b.rsplit_once('/')).ok_or_else(|| format!("no maps beside {}", w.base))?.0)))),
        };
        let one = ALL.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner()).entry(at.to_string()).or_default().clone();
        let mut one = one.lock().unwrap_or_else(|e| e.into_inner());
        if one.is_none() { *one = Some(at.open()?.1) }
        one.clone().ok_or_else(|| format!("no map called {map}"))
    }
    pub fn read(&self, name: &str) -> Result<Vec<u8>, String> {
        if let Some((map, file)) = name.strip_prefix('@').and_then(|n| n.split_once('/')) { return self.other(map)?.read(file) }
        match self {
            Place::Folder(d, names) => { let f = d.join(names.at(name)); fs::read(&f).map_err(|e| format!("{}: {e}", f.display())) }
            Place::Web(w) => {
                let name = w.names.at(name);
                // (a map says these names, and a map can be anybody's)
                if !Path::new(name).components().all(|c| matches!(c, std::path::Component::Normal(_))) { return Err(format!("{name} is not a file of a map")) }
                let f = w.kept.join(name);
                if let Ok(b) = fs::read(&f) { return Ok(b) }
                let (b, _) = w.get(name, None)?.ok_or("nothing came")?;
                keep(&f, &b);
                Ok(b)
            }
        }
    }
    /// what people have put beside the map (`piedmont_engine::papers`), as much of it as there is
    pub fn papers(&self) -> Vec<(String, String)> {
        let one = |name: &str| match self {
            Place::Folder(d, _) => fs::read(d.parent()?.join(name)).ok(),
            Place::Web(w) => { let up = Web { agent: w.agent.clone(), base: w.base.strip_suffix("web/")?.into(), kept: w.kept.clone(), names: Names::default() }; Some(up.get(name, None).ok()??.0) }
        };
        let read = |name: &'static str| one(name).and_then(|b| String::from_utf8(b).ok()).map(|t| (name.to_string(), t));
        std::thread::scope(|s| PAPERS.map(|n| s.spawn(move || read(n))).into_iter().filter_map(|t| t.join().ok().flatten()).collect())
    }
    /// how many threads read here: a disk is quick, and an address is waited for
    pub fn hands(&self) -> usize { let n = std::thread::available_parallelism().map_or(2, |n| n.get() / 2); match self { Place::Folder(..) => n.clamp(1, 6), Place::Web(_) => n.clamp(6, 10) } }
}
/// The maps a folder or an address has, those this engine can read, as far as that shows: what each is asked for by, and what people call it, if `sites/index.json` says so. An address has only what is in that file.
pub fn maps(data: &str) -> Vec<(String, Option<String>)> {
    let named = |list: &serde_json::Value| -> Vec<(String, Option<String>)> { list["sites"].as_array().into_iter().flatten().filter(|s| s["layers"].as_array().is_none_or(|l| l.iter().any(|l| l == "pyramid"))).filter_map(|s| Some((s["slug"].as_str()?.to_string(), s["name"].as_str().map(String::from)))).collect() };
    let mut v = if web(data) {
        let w = Web::new(&format!("{}/sites/", data.trim_end_matches('/')));
        let list = w.get("index.json", None).ok().flatten().and_then(|(b, _)| serde_json::from_slice::<serde_json::Value>(&b).ok()).unwrap_or_default();
        named(&list)
    } else {
        let d = Path::new(data);
        let d = if d.join("sites").is_dir() { d.join("sites") } else { d.to_path_buf() };
        let known = fs::read(d.join("index.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).map_or(vec![], |l| named(&l));
        fs::read_dir(d).into_iter().flatten().flatten().filter(|e| { let at = inner(&e.path()); at.join(INDEX).is_file() || at.join("manifest.json").is_file() && at.join("pyr").is_dir() }).map(|e| { let n: String = e.file_name().to_string_lossy().into(); let called = known.iter().find(|k| k.0 == n).and_then(|k| k.1.clone()); (n, called) }).collect()
    };
    v.retain(|n| plain(&n.0));
    v.sort();
    v
}
fn web(s: &str) -> bool { s.starts_with("https://") || s.starts_with("http://") }
fn plain(name: &str) -> bool { !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') }
impl std::fmt::Display for Place { fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { match self { Place::Folder(d, _) => write!(f, "{}", d.display()), Place::Web(w) => write!(f, "{}", w.base) } } }

impl Web {
    fn new(base: &str) -> Self {
        // (it is said once for the whole program, and whoever said it before is right)
        #[allow(deprecated)] // (it says ring has no post-quantum keys yet; what is fetched here is public)
        let _ = rustls::crypto::ring::default_provider().install_default();
        let agent = ureq::Agent::config_builder().timeout_connect(Some(Duration::from_secs(10))).timeout_global(Some(Duration::from_secs(120))).user_agent("piedmont").build().into();
        Web { agent, base: base.into(), kept: cache().join("maps").join(format!("{:016x}", hash(base.as_bytes()))), names: Names::default() }
    }
    /// A file and its tag; none: it is still the one that has `tag`. What fails on the way is tried twice more.
    fn get(&self, name: &str, tag: Option<&str>) -> Result<Option<(Vec<u8>, String)>, String> {
        let url = format!("{}{name}", self.base);
        let mut wait = 300;
        loop {
            let mut q = self.agent.get(&url);
            if let Some(t) = tag { q = q.header("If-None-Match", t) }
            let r = q.call().and_then(|mut r| {
                if r.status().as_u16() == 304 { return Ok(None) }
                let said = |k: &str| r.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                let (tag, kind) = (said("etag"), said("content-type"));
                Ok(Some((r.body_mut().with_config().limit(LARGEST).read_to_vec()?, tag, kind)))
            });
            match r {
                Ok(None) => return Ok(None),
                // a server that answers every address with a page of its own has no such file
                Ok(Some((_, _, kind))) if kind.starts_with("text/html") => return Err(format!("{url}: there is a web page there and not a map's file")),
                Ok(Some((b, tag, _))) => return Ok(Some((b, tag))),
                Err(ureq::Error::StatusCode(c)) if c < 500 => return Err(format!("{url}: {c}")),
                Err(e) if wait > 1000 => return Err(format!("{url}: {e}")),
                Err(_) => { std::thread::sleep(Duration::from_millis(wait)); wait *= 3 }
            }
        }
    }
    /// one of the few files that change under their names: asked for each time, by its tag
    fn fresh(&self, name: &str) -> Result<Vec<u8>, String> {
        let (f, t) = (self.kept.join(name), self.kept.join(name).with_extension("tag"));
        let old = fs::read(&f).ok();
        let tag = fs::read_to_string(&t).ok().filter(|t| old.is_some() && !t.is_empty());
        match (self.get(name, tag.as_deref()), old) {
            (Ok(Some((b, tag))), _) => { keep(&f, &b); keep(&t, tag.as_bytes()); Ok(b) }
            (Ok(None), Some(b)) => Ok(b),
            (Err(e), Some(b)) => { eprintln!("piedmont: {e}; the copy on this disk is used"); Ok(b) }
            (Err(e), None) => Err(e),
            (Ok(None), None) => Err(format!("{}{name} did not come", self.base)),
        }
    }
}
/// a map's `web` directory, given that or the directory over it (which has a manifest.json too, the bake's own)
fn inner(at: &Path) -> PathBuf { if at.join("web/manifest.json").exists() || at.join("web").join(INDEX).exists() { at.join("web") } else { at.to_path_buf() } }
/// Put there whole or not at all; a disk that is full or shut only means that it is fetched again.
fn keep(f: &Path, b: &[u8]) {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let part = f.with_extension(format!("{}-{}.part", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let put = || -> std::io::Result<()> { fs::create_dir_all(f.parent().unwrap_or(Path::new(".")))?; fs::File::create(&part)?.write_all(b)?; fs::rename(&part, f) };
    if put().is_err() { let _ = fs::remove_file(&part); }
}
/// the same number for the same bytes on every machine (FNV-1a)
fn hash(b: &[u8]) -> u64 { b.iter().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3)) }
fn home(windows: &str, mac: &str, xdg: &str, else_: &str) -> PathBuf {
    let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    let home = || var("HOME").unwrap_or_else(std::env::temp_dir);
    if cfg!(windows) { var(windows).unwrap_or_else(std::env::temp_dir).join("Piedmont") } else if cfg!(target_vendor = "apple") { home().join(mac).join("Piedmont") } else { var(xdg).unwrap_or_else(|| home().join(else_)).join("piedmont") }
}
/// where this program may keep what it can fetch again; `PIEDMONT_CACHE` is another place
pub fn cache() -> PathBuf { std::env::var_os("PIEDMONT_CACHE").map_or_else(|| home("LOCALAPPDATA", "Library/Caches", "XDG_CACHE_HOME", ".cache"), PathBuf::from) }
/// where a player's own settings are
pub fn settings() -> PathBuf { home("APPDATA", "Library/Application Support", "XDG_CONFIG_HOME", ".config").join("settings.json") }
/// where a program that was started without a terminal writes what it says
pub fn log() -> PathBuf { if cfg!(target_vendor = "apple") { home("", "Library/Logs", "", "").join("piedmont.log") } else { cache().join("piedmont.log") } }
/// Lets the oldest files go until no more than `most` bytes are kept, on a thread of its own.
pub fn tidy(most: u64) { std::thread::spawn(move || trim(&cache().join("maps"), most)); }
fn trim(dir: &Path, most: u64) {
    fn all(d: &Path, out: &mut Vec<(SystemTime, u64, PathBuf)>) {
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() { all(&e.path(), out) } else { out.push((m.modified().unwrap_or(SystemTime::UNIX_EPOCH), m.len(), e.path())) }
        }
    }
    let mut v = vec![];
    all(dir, &mut v);
    let mut sum: u64 = v.iter().map(|f| f.1).sum();
    if sum <= most { return }
    v.sort();
    for (_, n, f) in v { if sum <= most / 5 * 4 { break } if fs::remove_file(&f).is_ok() { sum -= n } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{BufRead, BufReader}, net::TcpListener, sync::atomic::{AtomicUsize, Ordering::SeqCst}};
    /// a server that has one map, and counts what it is asked for; `gone`: it answers nothing any more
    fn server(manifest: &'static str) -> (String, Arc<AtomicUsize>, Arc<AtomicUsize>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let (at, asked, gone) = (format!("http://{}", l.local_addr().unwrap()), Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
        let (n, g) = (asked.clone(), gone.clone());
        std::thread::spawn(move || for s in l.incoming() {
            let mut s = s.unwrap();
            if g.load(SeqCst) == 1 { continue }
            let (mut first, mut same) = (String::new(), false);
            let mut r = BufReader::new(s.try_clone().unwrap());
            r.read_line(&mut first).unwrap();
            loop { let mut h = String::new(); if r.read_line(&mut h).unwrap() < 3 { break } same |= h.to_lowercase().starts_with("if-none-match") && h.contains("\"one\"") }
            n.fetch_add(1, SeqCst);
            let (code, body, kind) = match first.split(' ').nth(1).unwrap() { _ if same => ("304 Not Modified", "", "application/json"), "/sites/town/web/manifest.json" => ("200 OK", manifest, "application/json"), "/sites/town/web/p/a.pack" => ("200 OK", "ground", "application/octet-stream"), "/sites/town/web/page" => ("200 OK", "<html>", "text/html"), _ => ("404 Not Found", "", "text/plain") };
            let _ = write!(s, "HTTP/1.1 {code}\r\ncontent-type: {kind}\r\netag: \"one\"\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        });
        (at, asked, gone)
    }
    #[test]
    fn a_map_from_an_address_is_kept_and_plays_without_a_network() {
        let dir = std::env::temp_dir().join(format!("piedmont-place-{}", std::process::id()));
        std::env::set_var("PIEDMONT_CACHE", &dir);
        let (at, asked, gone) = server("{\"a\":1}");
        let (text, p) = Place::find("town", Some(&at)).unwrap().open().unwrap();
        assert_eq!((text.as_str(), p.read("p/a.pack").unwrap(), p.read("p/a.pack").unwrap()), ("{\"a\":1}", b"ground".to_vec(), b"ground".to_vec()));
        // (its index, which it has not, its manifest and one file)
        assert_eq!(asked.load(SeqCst), 3);
        // (a map beside it by its name, and nothing else that is beside it)
        assert_eq!(p.read("@town/p/a.pack").unwrap(), b"ground");
        assert!(p.read("@city/p/a.pack").is_err() && p.read("@../x").is_err() && p.read("@town/../../x").is_err());
        asked.store(3, SeqCst);
        assert!(p.read("nothing").unwrap_err().ends_with("404") && p.read("page").unwrap_err().contains("web page") && p.read("../../x").unwrap_err().contains("not a file"));
        // it has not changed, and is not sent again
        let n = asked.load(SeqCst);
        assert_eq!(Place::find("town", Some(&at)).unwrap().open().unwrap().0, "{\"a\":1}");
        assert_eq!(asked.load(SeqCst), n + 2);
        gone.store(1, SeqCst);
        let (text, p) = Place::find("town", Some(&at)).unwrap().open().unwrap();
        assert_eq!((text.as_str(), p.read("p/a.pack").unwrap()), ("{\"a\":1}", b"ground".to_vec()));
        trim(&dir, 3);
        assert!(p.read("p/a.pack").is_err());
        let _ = fs::remove_dir_all(dir);
    }
    #[test]
    fn a_file_is_found_by_what_is_in_it() {
        let d = std::env::temp_dir().join(format!("piedmont-named-{}", std::process::id()));
        let web = d.join("web");
        for (f, b) in [("by/aa/aa11111111.json", "{}"), ("by/bb/bb22222222.pack", "ground"), (INDEX, r#"{"format":"piedmont-files-1","files":{"manifest.json":"aa11111111","p/a.pack":"bb22222222","p/b.pack":"../../../x"}}"#)] { fs::create_dir_all(web.join(f).parent().unwrap()).unwrap(); fs::write(web.join(f), b).unwrap() }
        let (text, p) = Place::find(&d.to_string_lossy(), None).unwrap().open().unwrap();
        assert_eq!((text.as_str(), p.read("p/a.pack").unwrap()), ("{}", b"ground".to_vec()));
        assert!(p.read("p/b.pack").is_err());
        let _ = fs::remove_dir_all(d);
    }
    #[test]
    fn a_folder_says_which_maps_it_has() {
        let d = std::env::temp_dir().join(format!("piedmont-maps-{}", std::process::id()));
        for f in ["sites/town/web/pyr", "sites/city/web/pyr", "sites/old/web"] { fs::create_dir_all(d.join(f)).unwrap() }
        for f in ["town", "city", "old"] { fs::write(d.join("sites").join(f).join("web/manifest.json"), "{}").unwrap() }
        assert_eq!((maps(&d.to_string_lossy()), maps(&d.join("sites").to_string_lossy()), maps("/nowhere")), (vec![("city".to_string(), None), ("town".into(), None)], vec![("city".to_string(), None), ("town".into(), None)], vec![]));
        let _ = fs::remove_dir_all(d);
    }
    #[test]
    fn a_map_that_is_nowhere_says_where_it_was_looked_for() {
        assert!(Place::find("town", None).err().unwrap().contains("--data"));
        assert!(Place::find("town", Some("/nowhere")).err().unwrap().contains("/nowhere"));
        assert!(Place::find("a/b", Some("/nowhere")).err().unwrap().contains("a/b"));
    }
}
