// Where the sea is. The bake has no shape for tidal water: a survey lays open water flat at about the tide it was
// flown at, and the game draws a plane at `WATER_LEVEL_M` that shows wherever the ground is under it. Everything
// that has to know what is sea (the drawing, a boat, the map) asks this. No THREE, so a worker can.

/** the sea is drawn this far above its level, metres: over open water the ground lies within centimetres of it, and the two would flicker */
export const SEA_DRAW_LIFT = 0.35
/** ground lower than this, in metres above sea level, is under the sea when that stands at `level` */
export const seaLine = (level: number): number => level + SEA_DRAW_LIFT - 0.1
