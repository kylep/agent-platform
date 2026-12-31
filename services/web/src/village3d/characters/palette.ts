// Every colour of the cast, as 0x numbers. Mesh colours are [base, layer 1, layer 2, ...]; the layer
// shapes are baked into the GLBs by build/cast.mjs.
export type CastId = 'pai' | 'kai' | 'olu' | 'mara' | 'ivo' | 'tessa' | 'ben' | 'neri' | 'sol'

const CREAM = 0xfff0d2, WHITE = 0xfffaf0, INK = 0x35202a, SAKURA = 0xff9db8, CHARCOAL = 0x40333d

export interface Look {
  meshes: Record<string, number[]>
  /** eyelid / skin around the eyes, brows, blush, glow at the bottom of the eye */
  lid: number; brow: number; blush: number; glow: number
}
export const LOOK: Record<CastId, Look> = {
  pai: { meshes: { body: [0x6fcf9f, 0x2fb5ab, 0x1d8f8e, 0x3fa67f], head: [0x7ad8a6, 0xc4f0c4, 0x3fa67f], shell: [0x7f9a35, 0xf3d38a, 0x4f6a22, 0x9dba48], belt: [0xd9b27a, 0x9c6b3c, 0xffc63d] }, lid: 0x7ad8a6, brow: 0x2e7f64, blush: 0xff8f86, glow: 0x1f9c93 },
  kai: { meshes: { body: [0xffe7bd, WHITE, SAKURA, CHARCOAL], head: [0xffe7bd, WHITE, 0xff8fb0, CHARCOAL], scarf: [0xf2557f] }, lid: 0xffe7bd, brow: 0xb5764a, blush: 0xff86a0, glow: 0xb8506c },
  olu: { meshes: { body: [0xffb320, CHARCOAL, CHARCOAL, 0xffe9b0], head: [0xffb320, 0xffdf94, CHARCOAL] }, lid: 0xffdf94, brow: 0x5a3b2c, blush: 0xff8a5c, glow: 0xb5661c },
  mara: { meshes: { body: [0xc3b2dc, WHITE], head: [0xc3b2dc, WHITE, 0xff9fb4], overalls: [0xf04a56, 0xff7d78, 0xffd23f] }, lid: 0xc3b2dc, brow: 0x7b5f9c, blush: 0xff8fae, glow: 0x7a4fa8 },
  ivo: { meshes: { body: [0x8fb4d6, WHITE], head: [0x8fb4d6, 0xffb0b4, 0xb9d2e8], vest: [0xf2b233, 0xc97f1c] }, lid: 0x8fb4d6, brow: 0x4a6f98, blush: 0xff9aa4, glow: 0x2f6fae },
  tessa: { meshes: { body: [CREAM, 0x8a5140, 0xffdfae], head: [0xffe3b5, 0x8a5140, 0xff9f94] }, lid: 0xffe3b5, brow: 0x8a5140, blush: 0xff8a78, glow: 0x9a5428 },
  ben: { meshes: { body: [0xb06a3c], head: [0xb06a3c, 0xffdcab, 0xffb27a], overalls: [0x3577d6, 0x5b99ee, 0xffd23f] }, lid: 0xb06a3c, brow: 0x5e3018, blush: 0xff7a58, glow: 0x8a4a1c },
  neri: { meshes: { body: [0x35509c, WHITE, 0xff9a2e], head: [0x35509c, WHITE, 0xff9a2e], hat: [0xff5f6e, WHITE] }, lid: WHITE, brow: 0x35509c, blush: 0xff9aa8, glow: 0x2c58b8 },
  sol: { meshes: { body: [0xffc858, CREAM, 0xe2571f], head: [0xffc858, CREAM, 0xff9a5a], mane: [0xf06a24, 0xffa02e], scarf: [0x18a79a] }, lid: 0xffc858, brow: 0xa24a16, blush: 0xff7a50, glow: 0xa34c12 },
}
/** Layers that fade instead of ending in a crisp line: mesh name -> layer index -> softness. */
export const SOFT: Record<string, number[]> = { head: [0.012, 0.01, 0.01], body: [0.01, 0.01, 0.01, 0.01], shell: [0.006, 0.02, 0.05] }

/** Plain materials by GLB material name: colour, roughness, metalness, clearcoat. */
export const PLAIN: Record<string, [number, number, number, number]> = {
  ink: [INK, 0.35, 0, 0], brow: [INK, 0.6, 0, 0], nose: [INK, 0.18, 0, 1], pinknose: [0xf0637f, 0.25, 0, 0.8], brownnose: [0x7a3522, 0.2, 0, 1],
  mouth: [0x6b1f2e, 0.6, 0, 0], tongue: [0xff7a86, 0.5, 0, 0.3], brass: [0xf0b437, 0.26, 0.75, 0.4], dial: [0xfff7e2, 0.4, 0, 1], wood: [0xd99a55, 0.65, 0, 0],
  leather: [0x8a4c2c, 0.6, 0, 0], lens: [0x9fe3f5, 0.08, 0.1, 1], chalk: [0xfdfbf4, 0.95, 0, 0], bow: [0xe5484d, 0.55, 0, 0], petal: [0xff7fae, 0.6, 0, 0],
  pollen: [0xffcf3d, 0.6, 0, 0], leaf: [0x5cb947, 0.55, 0, 0.2], spike: [0x7a4536, 0.6, 0, 0.15], steel: [0xb9c9d6, 0.3, 0.55, 0.3], tomato: [0xef4b3e, 0.45, 0, 0.4],
  teal: [0x1fae9f, 0.35, 0, 0.6], soil: [0x7a4a30, 0.9, 0, 0], bark: [0x9a5f36, 0.8, 0, 0], endgrain: [0xf0c584, 0.7, 0, 0], stone: [0xa9b4c2, 0.75, 0, 0],
  clay: [0xd9744a, 0.75, 0, 0], straw: [0xf0c65a, 0.8, 0, 0],
}
export const EYE = { ball: 0x2a1820, shine: 0xffffff }
export const WING = 0xf2fbff, WING_VEIN = 0xffd27a
export const RIM = { warm: 0xffb16a, sky: 0xcfe8ff, shade: 0xa86468 }
export const GLYPH = { heart: 0xff3f63, note: 0xffb21f, bang: 0xff7a1f, query: 0x3d8bff, huff: 0xffffff, zed: 0x8fa8ff, tear: 0x6fd0ff, spark: 0xffd83d }
/** Dev page only. */
export const STAGE = { sky: 0xbfe9f5, grass: 0x9ed45f, sun: 0xffe8c4, hemiSky: 0xdff1ff, hemiGround: 0xc9b48a, ink: 0x2c2430 }
