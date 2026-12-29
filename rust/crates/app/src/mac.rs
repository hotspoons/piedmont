//! The menus of a Mac, and three functions of macOS that winit names and Apple does not document. A program that asks the system for a function
//! it does not have stops before its first line, so these are here instead, and the linker takes them before the system's.
#![allow(non_snake_case)]
use objc2::{runtime::Sel, sel};
use objc2_app_kit::{NSApplication, NSEventModifierFlags, NSMenu, NSMenuItem};
use objc2_foundation::{MainThreadMarker, NSString};
use std::ffi::c_void;

/// Two menus more beside the one winit makes (about, hide, quit): the whole screen, and the window. What they do the system does,
/// and the window tells the game of it. Closing has no key: command and W lie too near to the W one drives with.
pub fn menus() {
    let Some(m) = MainThreadMarker::new() else { return };
    let app = NSApplication::sharedApplication(m);
    // SAFETY: on the main thread, and every selector is one that a window of the system's knows
    unsafe {
        let Some(bar) = app.mainMenu() else { return };
        if bar.numberOfItems() > 1 { return }
        let menu = |title: &str, items: &[(&str, Sel, &str, NSEventModifierFlags)]| {
            let (title, head) = (NSString::from_str(title), NSMenuItem::new(m));
            let menu = NSMenu::initWithTitle(m.alloc(), &title);
            for (name, does, key, with) in items {
                let i = NSMenuItem::initWithTitle_action_keyEquivalent(m.alloc(), &NSString::from_str(name), Some(*does), &NSString::from_str(key));
                i.setKeyEquivalentModifierMask(*with);
                menu.addItem(&i)
            }
            head.setSubmenu(Some(&menu));
            bar.addItem(&head);
            menu
        };
        let command = NSEventModifierFlags::NSEventModifierFlagCommand;
        menu("View", &[("Enter Full Screen", sel!(toggleFullScreen:), "f", command | NSEventModifierFlags::NSEventModifierFlagControl)]);
        let window = menu("Window", &[("Minimize", sel!(performMiniaturize:), "m", command), ("Zoom", sel!(performZoom:), "", command), ("Close", sel!(performClose:), "", command)]);
        app.setWindowsMenu(Some(&window));
    }
}

/// Which kind of keyboard it is: 40 is the American one. It matters only for the letters a key writes, and the game goes by where a key is.
#[unsafe(no_mangle)]
extern "C" fn LMGetKbdType() -> u8 { 40 }
/// These two blur what is behind a window one can see through, which the game's is not.
#[unsafe(no_mangle)]
extern "C" fn CGSMainConnectionID() -> *mut c_void { std::ptr::null_mut() }
#[unsafe(no_mangle)]
extern "C" fn CGSSetWindowBackgroundBlurRadius(_: *mut c_void, _: isize, _: i64) -> i32 { 0 }
