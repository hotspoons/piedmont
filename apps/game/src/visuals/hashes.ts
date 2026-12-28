// Random numbers in a shader, by place. The usual `fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5)` is not to be used
// for a place on a map: ten kilometres from its middle the number in the sin() is past what a float keeps, and on some
// graphics cards every cell then gets the same answer: a grid. These take no sine, and wrap the place first.

/** `float name(vec2 p)`: 0 to 1, the same for the same whole numbers; it comes round again after 4093 of them */
export const hash2 = (name: string): string => `float ${name}(vec2 p) { vec3 q = fract(vec3(mod(p, 4093.0).xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`
