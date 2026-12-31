// `?rust` in the page's address: the Rust core does the map tiles and the clouds' noise. Off, nothing of it is loaded.
export const rust = typeof location !== 'undefined' && new URLSearchParams(location.search).has('rust') ? import('./pool').then((m) => m.pagePool()) : null
