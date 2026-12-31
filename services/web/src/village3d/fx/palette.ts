// Every colour the effects use. Numbers, not CSS strings: `css()` turns one
// into a canvas colour.
import { Color } from "three";

export const C = {
  ink: 0x4b3340,
  white: 0xffffff,
  cream: 0xfff6e3,
  paper: 0xffefd0,
  shadow: 0x2b3a5c,

  red: 0xff5a5f,
  coral: 0xff7f6b,
  pink: 0xff86b3,
  blush: 0xffc2d4,
  orange: 0xff9a3d,
  amber: 0xffbf3f,
  yellow: 0xffd84d,
  lemon: 0xfff09a,
  lime: 0xa6e05a,
  green: 0x4cc36b,
  leaf: 0x3fa65a,
  pine: 0x2c8a63,
  teal: 0x2fc4b2,
  sky: 0x6fd0ff,
  blue: 0x3f9bf0,
  navy: 0x4564c8,
  violet: 0x9a7bf2,
  plum: 0x7a5bd0,

  bark: 0xa9653b,
  barkDark: 0x7e4529,
  wood: 0xdb9a58,
  woodLight: 0xffcf8f,
  straw: 0xf0cf72,
  reed: 0x9dbb52,
  cattail: 0x8c4f30,
  stone: 0xa9b4c4,
  stoneLight: 0xd3dce8,
  stoneDark: 0x7d899d,
  clay: 0xe0764a,
  clayLight: 0xf59d6c,
  soil: 0x80503a,
  dust: 0xfff1d6,
  dustShade: 0xe6cfa6,
  steam: 0xffffff,
  splash: 0xdff5ff,
  gold: 0xffc42e,
  angry: 0xff6a55,
  grey: 0xb4b8c4,
  bubbleUnder: 0xe9efff,
  bubbleRim: 0xb9c6e6,
  flagWait: 0xffc94a,
  pole: 0xfff3dc,
  flagWrong: 0x9aa3bd,

  // Dev page only.
  grass: 0xb2eb76,
  haze: 0xc0e6f5,
} as const;

/** Party colours for confetti; bright enough to read on grass and on sky. */
export const CONFETTI = [C.red, C.yellow, C.sky, C.pink, C.white, C.violet, C.orange, C.teal] as const;

/** One accent per character when the caller does not supply one. */
export const ACCENTS = [C.red, C.blue, C.violet, C.teal, C.pink, C.orange, C.navy, C.plum] as const;

export function css(n: number, alpha = 1): string {
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

const cache = new Map<number, Color>();
/** The colour in three's linear working space, shared: do not modify it. */
export function lin(n: number): Color {
  let c = cache.get(n);
  if (!c) cache.set(n, (c = new Color(n)));
  return c;
}
