//! Pieces of the game with no platform in them. The host (a browser tab, a native program, a test) brings the
//! bytes, the threads and the screen; this turns bytes into heights, meshes, noise and moving cars.
//!
//! Every module is a port of one TypeScript file and says which. `port` functions follow it line by line and give
//! the same bits; the faster ones beside them say how far they may differ, and the tests hold them to it.
pub mod bind;
pub mod drivers;
pub mod geo;
pub mod hooks;
pub mod jsmath;
pub mod lanes;
pub mod net;
pub mod noise;
pub mod pack;
pub mod terrain;
pub mod traffic;
