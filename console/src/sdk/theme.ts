/*
 * A theme is a name, light or dark, and seven colours. The rest of what the page is drawn in, the roles, is worked out
 * here. The engine's styles and every widget ask for a role, never for a colour (--th-<role>).
 */

export const COLOURS = ['ground', 'panel', 'text', 'accent', 'good', 'warn', 'bad'] as const
export type Colour = (typeof COLOURS)[number]
/** sub: text that comes second; dim: third; mark: a mark that says nothing; fill: a bar's empty part; raised: what stands
 *  over the page (a menu); doing, waiting: work; one, two, three: the series of a drawing; corner: how round, 1 as drawn
 *  and 0 square; glow: the light behind the page. */
export const ROLES = [...COLOURS, 'sub', 'dim', 'line', 'fill', 'mark', 'raised', 'doing', 'waiting', 'one', 'two', 'three', 'corner', 'font', 'shadow', 'glow'] as const
export type Role = (typeof ROLES)[number]
export type Theme = { id: string; name: string; mode: 'light' | 'dark'; colours: Record<Colour, string>; /** Any role said rather than worked out. */ more?: Partial<Record<Exclude<Role, Colour>, string>>; /** Its colours are the page's own tokens, which its host tests; they cannot be judged here. */ own?: true }

const mix = (a: string, p: number, b: string) => `color-mix(in srgb, ${a} ${p}%, ${b})`
/** How much of the text is in what stands after it, over the ground. */
export const SUB = 68, DIM = 52
export function rolesOf({ mode, colours: c, more }: Theme): Record<Role, string> {
  return {
    ...c,
    sub: mix(c.text, SUB, 'transparent'), dim: mix(c.text, DIM, 'transparent'), line: mix(c.text, 14, 'transparent'), fill: mix(c.text, 13, c.panel), mark: mix(c.text, 45, c.panel), raised: c.panel,
    doing: c.accent, waiting: mix(c.accent, 45, c.bad), one: c.accent, two: mix(c.bad, 70, c.accent), three: mix(c.good, 70, c.accent),
    corner: '1', font: 'inherit', shadow: mode === 'dark' ? 'rgb(0 0 0 / .5)' : 'rgb(0 0 0 / .18)', glow: mix(c.accent, mode === 'dark' ? 14 : 10, 'transparent'),
    ...more,
  }
}
/** The roles as a style: what a sheet sets on the page. */
export const styleOf = (t: Theme): string => `:root{color-scheme:${t.mode};${Object.entries(rolesOf(t)).map(([k, v]) => `--th-${k}:${v}`).join(';')}}`

type Rgb = readonly [number, number, number]
const HEX = /^#[0-9a-f]{6}$/i
const rgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as unknown as Rgb
const over = (a: Rgb, p: number, b: Rgb): Rgb => a.map((x, i) => x * p + b[i]! * (1 - p)) as unknown as Rgb
const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const light = (c: Rgb) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2])
/** How well one reads on the other, 1 to 21 (WCAG 2). */
export const contrast = (a: Rgb, b: Rgb): number => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05) }
// Machado, Oliveira and Fernandes 2009, whole loss of one cone, on linear light.
const EYES: Record<string, readonly number[]> = {
  anyone: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  'a reader who sees no red': [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  'a reader who sees no green': [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  'a reader who sees no blue': [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
}
const oklab = ([r, g, b]: Rgb): Rgb => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.4217914621 * m - 0.8086757660 * s]
}
const asSeen = (c: Rgb, eye: readonly number[]): Rgb => { const l = c.map(linear); return oklab([0, 3, 6].map(i => Math.max(0, eye[i]! * l[0]! + eye[i + 1]! * l[1]! + eye[i + 2]! * l[2]!)) as unknown as Rgb) }
/** How far apart two colours are to an eye (OKLab). */
export const apart = (a: string, b: string, eye: readonly number[] = EYES.anyone!): number => { const [p, q] = [asSeen(rgb(a), eye), asSeen(rgb(b), eye)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) }

/** What is asked of a theme's colours: how far good, warn and bad stand apart. */
export const APART = 0.045
/** What is wrong with a theme, in words for who reads the menu; none: it goes on. */
export function wrongWith(t: Theme): string[] {
  const out: string[] = []
  if (!/^[a-z][a-z0-9-]*$/.test(t.id ?? '')) out.push('it has no id')
  if (!t.name?.trim()) out.push('it has no name')
  if (t.mode !== 'light' && t.mode !== 'dark') out.push('it does not say light or dark')
  const missing = COLOURS.filter(k => !t.colours?.[k])
  if (missing.length) return [...out, `it has no colour for ${missing.join(', ')}`]
  for (const k of Object.keys(t.more ?? {})) if (!(ROLES as readonly string[]).includes(k)) out.push(`there is no role called ${k}`)
  if (t.own) return out
  const odd = COLOURS.filter(k => !HEX.test(t.colours[k]))
  if (odd.length) return [...out, `${odd.join(', ')} is not a colour written #rrggbb`]
  const c = Object.fromEntries(COLOURS.map(k => [k, rgb(t.colours[k])])) as Record<Colour, Rgb>
  for (const on of ['ground', 'panel'] as const) {
    const asks: [string, Rgb, number][] = [['text', c.text, 4.5], ['second text', over(c.text, SUB / 100, c[on]), 4.5], ['dim text', over(c.text, DIM / 100, c[on]), 3], ['accent', c.accent, 3], ...(['good', 'warn', 'bad'] as const).map((k): [string, Rgb, number] => [k, c[k], on === 'panel' ? 3 : 2.5])]
    for (const [name, x, least] of asks) { const n = contrast(x, c[on]); if (n < least) out.push(`${name} on its ${on} reads at ${n.toFixed(1)} to 1, and ${least} is asked`) }
  }
  for (const [a, b] of [['good', 'warn'], ['warn', 'bad'], ['good', 'bad']] as const)
    for (const [who, eye] of Object.entries(EYES)) if (apart(t.colours[a], t.colours[b], eye) < APART) { out.push(`${a} and ${b} look the same to ${who}`); break }
  return out
}
