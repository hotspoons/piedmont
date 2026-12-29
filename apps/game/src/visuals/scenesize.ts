// How many pixels the scene is drawn with, which is not always how many the canvas has.
//
// Resizing a canvas stops the game for a third of a second: the browser waits for the GPU and makes the whole
// swap chain again. `auto` detail takes a step in resolution whenever a machine falls behind, which is just when it
// cannot afford that. So the canvas keeps the screen's size, the post chain's targets are what shrinks, and the
// chain's last pass stretches the picture over the canvas. Whoever measures in pixels of the SCENE asks here.
export const sceneSize = { ratio: 1, width: 1, height: 1 }

/** `ratio` is pixels to a CSS pixel; the page is `w` by `h` of those */
export function setSceneSize(ratio: number, w: number, h: number): void {
  sceneSize.ratio = ratio
  sceneSize.width = Math.max(1, Math.floor(w * ratio))
  sceneSize.height = Math.max(1, Math.floor(h * ratio))
}
