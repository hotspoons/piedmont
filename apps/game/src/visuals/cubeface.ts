// One face of a cube capture: what `CubeCamera.update` does for all six, so a capture can be spread
// over frames (three 0.185: the target and face, the mip level, XR off, the reversed-depth clear).
import * as THREE from 'three'

export function renderCubeFace(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cube: THREE.CubeCamera, target: THREE.WebGLCubeRenderTarget, face: number): void {
  // shadows do not change between the six faces, and neither is the frame in XR
  const shadow = renderer.shadowMap.autoUpdate, xr = renderer.xr.enabled
  renderer.shadowMap.autoUpdate = false
  renderer.xr.enabled = false
  if (cube.coordinateSystem !== renderer.coordinateSystem) {
    cube.coordinateSystem = renderer.coordinateSystem
    cube.updateCoordinateSystem()
  }
  const was = renderer.getRenderTarget(), wasFace = renderer.getActiveCubeFace(), wasMip = renderer.getActiveMipmapLevel()
  renderer.setRenderTarget(target, face, cube.activeMipmapLevel)
  if (renderer.state.buffers.depth.getReversed() && renderer.autoClear === false) renderer.clearDepth()
  renderer.render(scene, cube.children[face] as THREE.Camera)
  renderer.setRenderTarget(was, wasFace, wasMip)
  renderer.shadowMap.autoUpdate = shadow
  renderer.xr.enabled = xr
}
