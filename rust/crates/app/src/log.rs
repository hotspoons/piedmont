//! Where a program says something that nobody started from a terminal: in a file, and in a box when it cannot go on.
use crate::options::bundled;
use piedmont_os::place;
#[cfg(not(windows))]
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

/// is everything said going to the file?
static FILE: AtomicBool = AtomicBool::new(false);

/// In a bundle or an installed game that was opened by a double click, all that is printed from here on goes to `place::log()`, what crates and
/// macOS itself print too. The log of the time before is kept as `piedmont.old.log`.
pub fn begin() {
    if !bundled() { return }
    // (only without any terminal: with `| tee` one still has the keys)
    if alone() { FILE.store(redirect(), Relaxed) }
    let old = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| { old(p); tell(&p.to_string()) }));
    #[cfg(windows)]
    crate::win::watch();
    #[cfg(windows)]
    let mac = crate::win::say();
    #[cfg(not(windows))]
    let said = |c: &str, a: &[&str]| Command::new(c).args(a).output().ok().map_or_else(String::new, |o| String::from_utf8_lossy(&o.stdout).split_whitespace().collect::<Vec<_>>().join(" "));
    #[cfg(not(windows))]
    let mac = if cfg!(target_os = "macos") { format!("macOS {} on {}", said("/usr/bin/sw_vers", &["-productVersion"]), said("/usr/sbin/sysctl", &["-n", "hw.model", "machdep.cpu.brand_string", "hw.memsize"])) } else { std::env::consts::OS.into() };
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |t| t.as_secs());
    println!("piedmont {} for {}, {mac}, {at} s since 1970", option_env!("PIEDMONT_VERSION").unwrap_or("(not a release)"), std::env::consts::ARCH);
}
#[cfg(not(windows))]
fn alone() -> bool { use std::io::IsTerminal; !std::io::stdin().is_terminal() && !std::io::stdout().is_terminal() && !std::io::stderr().is_terminal() }
#[cfg(windows)]
fn alone() -> bool { crate::win::mute() }
/// a new log; the one there was gets another name
fn file() -> Option<std::fs::File> {
    let f = place::log();
    if let Some(d) = f.parent() { let _ = std::fs::create_dir_all(d); }
    let _ = std::fs::rename(&f, f.with_extension("old.log"));
    std::fs::File::create(&f).ok()
}
#[cfg(unix)]
fn redirect() -> bool {
    use std::os::fd::AsRawFd;
    let Some(f) = file() else { return false };
    // (the two numbers go on meaning the file after `f` is closed)
    [1, 2].iter().all(|n| unsafe { libc::dup2(f.as_raw_fd(), *n) } >= 0)
}
#[cfg(windows)]
fn redirect() -> bool { file().is_some_and(crate::win::to) }
/// A box with what went wrong and where the rest of it is, for somebody without a terminal.
pub fn tell(e: &str) {
    // (nobody is there to close it while a package is looked over)
    if std::env::args().any(|a| a == "--check") || !FILE.load(Relaxed) || !cfg!(any(windows, target_os = "macos")) { return }
    let words = format!("{}\n\nMore is in {}\nPlease send that file to whoever gave you the game.", e.chars().take(900).collect::<String>(), place::log().display());
    #[cfg(windows)]
    crate::win::tell(&words);
    // (the words are an argument of the script and not a part of it)
    #[cfg(not(windows))]
    let _ = Command::new("/usr/bin/osascript").args(["-e", "on run a", "-e", "display dialog (item 1 of a) with title \"Piedmont\" buttons {\"OK\"} default button 1", "-e", "end run", "--", &words]).status();
}
