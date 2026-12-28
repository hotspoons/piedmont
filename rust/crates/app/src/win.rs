//! Windows: a program with a window has no terminal there, not even when it is started from one.
use std::{fs::File, os::windows::io::IntoRawHandle, ptr::null};
use windows_sys::Win32::{
    Foundation::{HANDLE, INVALID_HANDLE_VALUE},
    System::{Console::{AttachConsole, GetStdHandle, SetStdHandle, ATTACH_PARENT_PROCESS, STD_ERROR_HANDLE, STD_OUTPUT_HANDLE}, SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX}},
    UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND},
};

fn none(h: HANDLE) -> bool { h.is_null() || h == INVALID_HANDLE_VALUE }
/// does what is printed go nowhere?
// SAFETY: a question
pub fn mute() -> bool { unsafe { none(GetStdHandle(STD_OUTPUT_HANDLE)) && none(GetStdHandle(STD_ERROR_HANDLE)) } }
/// From here on what is printed goes there, what crates print too: Rust asks for the handle each time. The file stays open.
pub fn to(f: File) -> bool {
    let h: HANDLE = f.into_raw_handle().cast();
    // SAFETY: the handle is never closed
    unsafe { SetStdHandle(STD_OUTPUT_HANDLE, h) != 0 && SetStdHandle(STD_ERROR_HANDLE, h) != 0 }
}
/// Started from a terminal and not sent elsewhere, it writes in that terminal.
pub fn terminal() {
    // SAFETY: it fails where there is none, and then nothing is changed
    if mute() && unsafe { AttachConsole(ATTACH_PARENT_PROCESS) } != 0 && mute() { if let Ok(f) = File::options().read(true).write(true).open("CONOUT$") { to(f); } }
}
/// the version of Windows, the processor and the memory
pub fn say() -> String {
    #[link(name = "ntdll", kind = "raw-dylib")]
    unsafe extern "system" { /** OSVERSIONINFOW: its size, the version in three numbers, and what is not used here */ fn RtlGetVersion(v: *mut [u32; 69]) -> i32; }
    let mut v = [0; 69];
    v[0] = 276;
    // SAFETY: as documented, with the size filled in
    let gb = unsafe {
        RtlGetVersion(&mut v);
        let mut m: MEMORYSTATUSEX = std::mem::zeroed();
        m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        GlobalMemoryStatusEx(&mut m);
        m.ullTotalPhys >> 30
    };
    format!("Windows {}.{}.{} on {}, {} threads, {gb} GB", v[1], v[2], v[3], std::env::var("PROCESSOR_IDENTIFIER").unwrap_or_default(), std::thread::available_parallelism().map_or(0, |n| n.get()))
}
pub fn tell(words: &str) {
    let wide = |s: &str| s.encode_utf16().filter(|c| *c != 0).chain([0]).collect::<Vec<u16>>();
    let (words, title) = (wide(words), wide("Piedmont"));
    // SAFETY: two texts that end with a zero; without a window of its own it stands alone
    unsafe { MessageBoxW(null::<u8>().cast_mut().cast(), words.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR | MB_SETFOREGROUND); }
}
