//! The computer's sound, by its own means: ALSA's library where there is one on Linux (PipeWire and PulseAudio answer to
//! it too), Audio Queues on a Mac, WASAPI on Windows. Elsewhere there is none yet, and the game is silent.
use crate::RATE;

/// makes the next pictures of sound, left and right in turn
pub type Fill = Box<dyn FnMut(&mut [f32]) + Send>;
pub use here::{first, open, Device, NAME};

#[cfg(target_os = "linux")]
mod here {
    use super::{Fill, RATE};
    use std::{ffi::{c_char, c_int, c_long, c_uint, c_ulong, c_void, CStr}, ptr::null_mut, sync::{atomic::{AtomicBool, Ordering}, Arc}, thread::JoinHandle};

    pub const NAME: &str = "ALSA";
    pub fn first() {}
    type Pcm = *mut c_void;
    /// The five things that are asked of the library. It is looked for when the game starts, so the program starts without it.
    #[derive(Clone, Copy)]
    struct Alsa { open: unsafe extern "C" fn(*mut Pcm, *const c_char, c_int, c_int) -> c_int, set: unsafe extern "C" fn(Pcm, c_int, c_int, c_uint, c_uint, c_int, c_uint) -> c_int, write: unsafe extern "C" fn(Pcm, *const c_void, c_ulong) -> c_long, recover: unsafe extern "C" fn(Pcm, c_int, c_int) -> c_int, close: unsafe extern "C" fn(Pcm) -> c_int, why: unsafe extern "C" fn(c_int) -> *const c_char }
    extern "C" fn hush() {}
    impl Alsa {
        fn find() -> Option<Alsa> {
            // SAFETY: the names are alsa-lib's, and the types are those of its documentation. The library stays loaded.
            unsafe {
                let l = libc::dlopen(c"libasound.so.2".as_ptr(), libc::RTLD_NOW);
                if l.is_null() { return None }
                let f = |n: &CStr| { let p = libc::dlsym(l, n.as_ptr()); (!p.is_null()).then_some(p) };
                // (it writes to the terminal when there is no device; what went wrong is said by `why`)
                if let Some(p) = f(c"snd_lib_error_set_handler") { std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*const c_void) -> c_int>(p)(hush as *const c_void); }
                Some(Alsa {
                    open: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut Pcm, *const c_char, c_int, c_int) -> c_int>(f(c"snd_pcm_open")?),
                    set: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(Pcm, c_int, c_int, c_uint, c_uint, c_int, c_uint) -> c_int>(f(c"snd_pcm_set_params")?),
                    write: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(Pcm, *const c_void, c_ulong) -> c_long>(f(c"snd_pcm_writei")?),
                    recover: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(Pcm, c_int, c_int) -> c_int>(f(c"snd_pcm_recover")?),
                    close: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(Pcm) -> c_int>(f(c"snd_pcm_close")?),
                    why: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(c_int) -> *const c_char>(f(c"snd_strerror")?),
                })
            }
        }
    }
    pub struct Device { over: Arc<AtomicBool>, thread: Option<JoinHandle<()>> }
    impl Drop for Device { fn drop(&mut self) { self.over.store(true, Ordering::Relaxed); if let Some(t) = self.thread.take() { let _ = t.join(); } } }
    struct Line(Pcm);
    // SAFETY: it is handed to the one thread that uses it from then on
    unsafe impl Send for Line {}
    const FRAMES: usize = 256;
    /// microseconds of sound that are on their way to the ears
    const AHEAD: c_uint = 50_000;
    pub fn open(mut fill: Fill) -> Result<Device, String> {
        let a = Alsa::find().ok_or("libasound.so.2 is not here")?;
        let why = |e: c_int| { /* SAFETY: a text that is always there */ unsafe { CStr::from_ptr((a.why)(e)) }.to_string_lossy().into_owned() };
        let mut pcm = null_mut();
        // SAFETY: as documented: 0 is playback, 14 is a 32-bit float of this byte order (little), 3 is interleaved
        unsafe {
            let e = (a.open)(&mut pcm, c"default".as_ptr(), 0, 0);
            if e < 0 { return Err(why(e)) }
            let e = (a.set)(pcm, if cfg!(target_endian = "big") { 15 } else { 14 }, 3, 2, RATE, 1, AHEAD);
            if e < 0 { (a.close)(pcm); return Err(why(e)) }
        }
        let (over, line) = (Arc::new(AtomicBool::new(false)), Line(pcm));
        let end = over.clone();
        let run = move || {
            let line = line;
            let mut b = [0.0; FRAMES * 2];
            'all: while !end.load(Ordering::Relaxed) {
                fill(&mut b);
                let mut at = 0;
                while at < FRAMES {
                    // SAFETY: as many frames as are left in `b`
                    let n = unsafe { (a.write)(line.0, b[at * 2..].as_ptr().cast(), (FRAMES - at) as c_ulong) };
                    // (it ran dry, or the computer slept: begin again; when the device is gone, that is the end of it)
                    if n < 0 { if unsafe { (a.recover)(line.0, n as c_int, 1) } < 0 { break 'all } } else { at += n as usize }
                }
            }
            // SAFETY: nobody else has it
            unsafe { (a.close)(line.0); }
        };
        std::thread::Builder::new().name("sound".into()).spawn(run).map(|t| Device { over, thread: Some(t) }).map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "macos")]
mod here {
    use super::{Fill, RATE};
    use std::{ffi::c_void, ptr::{null, null_mut}};

    pub const NAME: &str = "an Audio Queue";
    unsafe extern "C" { fn pthread_set_qos_class_self_np(class: u32, less: i32) -> i32; }
    /// The thread this is called in makes what is heard: it goes before those that read maps, and onto a fast core.
    pub fn first() { /* SAFETY: 0x21 is QOS_CLASS_USER_INTERACTIVE, and it is about this thread alone */ unsafe { pthread_set_qos_class_self_np(0x21, 0); } }
    type Queue = *mut c_void;
    /// AudioStreamBasicDescription
    #[repr(C)]
    struct Kind { rate: f64, id: u32, flags: u32, packet: u32, per_packet: u32, frame: u32, channels: u32, bits: u32, zero: u32 }
    /// the beginning of an AudioQueueBuffer, which is all that is used of it
    #[repr(C)]
    struct Buffer { room: u32, data: *mut c_void, size: u32 }
    type Next = unsafe extern "C" fn(*mut c_void, Queue, *mut Buffer);
    #[link(name = "AudioToolbox", kind = "framework")]
    unsafe extern "C" {
        fn AudioQueueNewOutput(kind: *const Kind, next: Next, with: *mut c_void, run_loop: *const c_void, mode: *const c_void, flags: u32, out: *mut Queue) -> i32;
        fn AudioQueueAllocateBuffer(q: Queue, bytes: u32, out: *mut *mut Buffer) -> i32;
        fn AudioQueueEnqueueBuffer(q: Queue, b: *mut Buffer, packets: u32, of: *const c_void) -> i32;
        fn AudioQueueStart(q: Queue, at: *const c_void) -> i32;
        fn AudioQueueDispose(q: Queue, now: u8) -> i32;
    }
    /// three of these are on their way at a time: 32 ms
    const FRAMES: usize = 512;
    pub struct Device { queue: Queue, fill: *mut Fill }
    impl Drop for Device {
        fn drop(&mut self) {
            // SAFETY: it is disposed of at once, which waits for the last call of `next`, and only then the filler goes
            unsafe { AudioQueueDispose(self.queue, 1); drop(Box::from_raw(self.fill)) }
        }
    }
    unsafe extern "C" fn next(with: *mut c_void, q: Queue, b: *mut Buffer) {
        // SAFETY: `with` is the filler of `open`, called by one thread at a time, and the buffer has room for FRAMES
        unsafe {
            (*with.cast::<Fill>())(std::slice::from_raw_parts_mut((*b).data.cast(), FRAMES * 2));
            (*b).size = (FRAMES * 8) as u32;
            AudioQueueEnqueueBuffer(q, b, 0, null());
        }
    }
    pub fn open(fill: Fill) -> Result<Device, String> {
        let ok = |what: &str, e: i32| if e == 0 { Ok(()) } else { Err(format!("{what}: {e}")) };
        // 'lpcm'; 1 | 8: floats, packed
        let kind = Kind { rate: f64::from(RATE), id: 0x6c70_636d, flags: 9, packet: 8, per_packet: 1, frame: 8, channels: 2, bits: 32, zero: 0 };
        let fill = Box::into_raw(Box::new(fill));
        let mut q = null_mut();
        // SAFETY: as documented; without a run loop the queue has a thread of its own
        unsafe {
            if let Err(e) = ok("AudioQueueNewOutput", AudioQueueNewOutput(&kind, next, fill.cast(), null(), null(), 0, &mut q)) { drop(Box::from_raw(fill)); return Err(e) }
            let d = Device { queue: q, fill };
            for _ in 0..3 { let mut b = null_mut(); ok("AudioQueueAllocateBuffer", AudioQueueAllocateBuffer(q, (FRAMES * 8) as u32, &mut b))?; next(fill.cast(), q, b) }
            ok("AudioQueueStart", AudioQueueStart(q, null()))?;
            Ok(d)
        }
    }
}

#[cfg(windows)]
mod here {
    use super::{Fill, RATE};
    use std::{sync::{atomic::{AtomicBool, Ordering}, Arc}, thread::JoinHandle, time::{Duration, Instant}};
    use windows::{core::{w, Result as Did, PCWSTR}, Win32::{Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0}, Media::Audio::*, System::{Com::*, Threading::{AvSetMmThreadCharacteristicsW, CreateEventW, GetCurrentThread, SetThreadPriority, WaitForSingleObject, THREAD_PRIORITY_ABOVE_NORMAL}}}};

    pub const NAME: &str = "WASAPI";
    /// this thread goes before those that only make things
    pub fn first() { /* SAFETY: it is about this thread alone */ unsafe { let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL); } }

    pub struct Device { over: Arc<AtomicBool>, thread: Option<JoinHandle<()>> }
    impl Drop for Device { fn drop(&mut self) { self.over.store(true, Ordering::Relaxed); if let Some(t) = self.thread.take() { let _ = t.join(); } } }
    /// sound that is on its way to the ears, in units of 100 ns: 30 ms
    const AHEAD: i64 = 300_000;
    /// how often it is asked whether the player chose another device
    const LOOK: Duration = Duration::from_secs(1);

    /// the name of the device that Windows plays through now
    fn chosen(all: &IMMDeviceEnumerator) -> Did<(IMMDevice, Vec<u16>)> {
        // SAFETY: the text is ours to give back, and is copied before
        unsafe {
            let d = all.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let id = d.GetId()?;
            let name = id.as_wide().to_vec();
            CoTaskMemFree(Some(id.0.cast()));
            Ok((d, name))
        }
    }
    struct Line { client: IAudioClient, to: IAudioRenderClient, room: u32, more: HANDLE, id: Vec<u16> }
    impl Drop for Line { fn drop(&mut self) { /* SAFETY: ours, and nobody waits for it any more */ unsafe { let _ = self.client.Stop(); let _ = CloseHandle(self.more); } } }
    impl Line {
        /// The device is shared with other programs. Windows turns what comes, two channels of floats, into whatever the device takes.
        fn open(all: &IMMDeviceEnumerator) -> Did<Line> {
            let kind = WAVEFORMATEX { wFormatTag: 3, nChannels: 2, nSamplesPerSec: RATE, nAvgBytesPerSec: RATE * 8, nBlockAlign: 8, wBitsPerSample: 32, cbSize: 0 };
            // SAFETY: as documented; 3 is WAVE_FORMAT_IEEE_FLOAT
            unsafe {
                let (d, id) = chosen(all)?;
                let client: IAudioClient = d.Activate(CLSCTX_ALL, None)?;
                client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, AHEAD, 0, &kind, None)?;
                let (room, to) = (client.GetBufferSize()?, client.GetService()?);
                let l = Line { client, to, room, more: CreateEventW(None, false, false, PCWSTR::null())?, id };
                l.client.SetEventHandle(l.more)?;
                Ok(l)
            }
        }
        /// fills what is free of the buffer
        fn feed(&self, fill: &mut Fill) -> Did<()> {
            // SAFETY: GetBuffer gives room for as many frames as were asked for, of two floats each
            unsafe {
                let n = self.room.saturating_sub(self.client.GetCurrentPadding()?);
                if n == 0 { return Ok(()) }
                let b = self.to.GetBuffer(n)?;
                fill(std::slice::from_raw_parts_mut(b.cast(), n as usize * 2));
                self.to.ReleaseBuffer(n, 0)
            }
        }
        /// until it is over (true), or the device is gone or another was chosen (false)
        fn play(&self, all: &IMMDeviceEnumerator, fill: &mut Fill, over: &AtomicBool) -> Did<bool> {
            self.feed(fill)?;
            // SAFETY: it is open
            unsafe { self.client.Start()? }
            let (mut look, mut heard) = (Instant::now(), Instant::now());
            while !over.load(Ordering::Relaxed) {
                // SAFETY: the event lives as long as this
                if unsafe { WaitForSingleObject(self.more, 100) } == WAIT_OBJECT_0 { heard = Instant::now() }
                self.feed(fill)?;
                // (a device that says nothing for so long has gone without a word)
                if heard.elapsed() > LOOK * 3 { return Ok(false) }
                if look.elapsed() > LOOK { look = Instant::now(); if chosen(all).is_ok_and(|c| c.1 != self.id) { return Ok(false) } }
            }
            Ok(true)
        }
    }
    /// The sound's thread. While there is no device it goes on at the same pace and nobody hears it, so that what the game
    /// says is not kept for later, and looks for one every second.
    fn run(mut fill: Fill, over: &AtomicBool) {
        // SAFETY: this thread's own; COM stays there until the thread is over
        let all: Did<IMMDeviceEnumerator> = unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let mut task = 0;
            let _ = AvSetMmThreadCharacteristicsW(w!("Audio"), &mut task);
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        };
        let all = match all { Ok(a) => a, Err(e) => { eprintln!("piedmont: no sound: {e}"); return unheard(&mut fill, over, Duration::MAX) } };
        let mut said = false;
        while !over.load(Ordering::Relaxed) {
            match Line::open(&all).and_then(|l| { if std::mem::take(&mut said) { println!("sound: there is a device again") } l.play(&all, &mut fill, over) }) {
                Ok(true) => return,
                Ok(false) => println!("sound: another device"),
                Err(e) => { if !std::mem::replace(&mut said, true) { eprintln!("piedmont: no sound for now: {e}") } unheard(&mut fill, over, LOOK) }
            }
        }
    }
    fn unheard(fill: &mut Fill, over: &AtomicBool, long: Duration) {
        let (from, mut b, mut made) = (Instant::now(), [0.0; 960], 0);
        while from.elapsed() < long && !over.load(Ordering::Relaxed) {
            fill(&mut b);
            made += 10;
            std::thread::sleep(Duration::from_millis(made).saturating_sub(from.elapsed()));
        }
    }
    pub fn open(fill: Fill) -> Result<Device, String> {
        let over = Arc::new(AtomicBool::new(false));
        let end = over.clone();
        std::thread::Builder::new().name("sound".into()).spawn(move || run(fill, &end)).map(|t| Device { over, thread: Some(t) }).map_err(|e| e.to_string())
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
mod here {
    pub const NAME: &str = "nothing";
    pub fn first() {}
    pub struct Device;
    pub fn open(_: super::Fill) -> Result<Device, String> { Err("there is no sound on this system yet".into()) }
}
