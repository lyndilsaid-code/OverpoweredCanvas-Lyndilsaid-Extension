/**
 * The furniture of the furnished rooms: every piece is drawn for the number of cards it holds (`n`
 * places, each a card wide), against the wall, its top at TOP_Y, where the cards' objects stand.
 * Measures in widths of a card; z = 0 is the wall and the piece reaches DEEP into the room. And the
 * kinds of rooms: floor, walls and what stands in the corners. The order of both lists is saved with
 * maps (loci.ts): only ever add at the end.
 */
import type { Rgb } from "./boxes";
import type { Kit } from "./shapes";

export const TOP_Y = 0.5;
export const DEEP = 0.46;

const L: Rgb = [0.94, 0.92, 0.86];
const D: Rgb = [0.22, 0.22, 0.25];
const W: Rgb = [0.6, 0.42, 0.27];
const G: Rgb = [0.32, 0.6, 0.34];
const Y: Rgb = [0.92, 0.74, 0.28];
const M: Rgb = [0.68, 0.71, 0.75];
const B: Rgb = [0.55, 0.76, 0.9];
const S: Rgb = [0.63, 0.62, 0.6];
const H = TOP_Y;
const Z = DEEP / 2;
const dark = (c: Rgb, k = 0.72): Rgb => [c[0] * k, c[1] * k, c[2] * k];

/** Something at each of the `n` places. */
const each = (n: number, run: (x: number, i: number) => void) => { for (let i = 0; i < n; i++) run(i - (n - 1) / 2, i); };
const legs = (k: Kit, w: number, h: number, t: number, c: Rgb) => { for (const x of [-1, 1]) for (const z of [0.08, DEEP - 0.06]) k.box(x * (w / 2 - t), 0, z, t, h, t, c); };

export const FURNITURE: readonly (readonly [string, (k: Kit, n: number, c: Rgb) => void])[] = [
	["table", (k, n, c) => { k.box(0, H - 0.06, Z, n * 0.98, 0.06, DEEP, c); legs(k, n * 0.94, H - 0.06, 0.06, dark(c)); }],
	["chest of drawers", (k, n, c) => { k.box(0, 0.04, Z, n * 0.94, H - 0.08, DEEP * 0.92, c); k.box(0, H - 0.04, Z, n * 0.98, 0.04, DEEP, dark(c)); each(n, (x) => { for (const y of [0.08, 0.27]) { k.box(x, y, DEEP * 0.96, 0.8, 0.16, 0.02, dark(c, 1.15)); k.bar(x, y + 0.08, DEEP * 0.99, 0.025, 0.03, Y, "z", 6); } }); }],
	["bookcase", (k, n, c) => { k.box(0, 0, 0.02, n * 0.98, H, 0.04, dark(c)); for (const y of [0, 0.23, H - 0.04]) k.box(0, y, Z, n * 0.98, 0.04, DEEP * 0.9, c); each(n + 1, (x) => k.box(Math.max(-n * 0.47, Math.min(n * 0.47, x)), 0, Z, 0.04, H, DEEP * 0.9, c)); const hues = [[0.75, 0.3, 0.28], [0.28, 0.45, 0.68], Y, G, L] as const; each(n, (x, i) => { for (const y of [0.04, 0.27]) for (let j = 0; j < 7; j++) k.box(x - 0.36 + j * 0.11, y, Z + 0.06, 0.08, 0.12 + ((i * 3 + j * 5 + (y > 0.1 ? 2 : 0)) % 4) * 0.018, 0.24, hues[(i + j * 2 + (y > 0.1 ? 1 : 0)) % 5]!); }); }],
	["cabinet", (k, n, c) => { k.box(0, 0.05, Z, n * 0.96, H - 0.09, DEEP * 0.9, c); k.box(0, H - 0.04, Z, n * 0.98, 0.04, DEEP, L); k.box(0, 0, Z, n * 0.9, 0.05, DEEP * 0.8, D); each(n, (x) => { for (const s of [-1, 1]) { k.box(x + s * 0.22, 0.09, DEEP * 0.95, 0.4, H - 0.18, 0.02, dark(c, 1.12)); k.box(x + s * 0.05, 0.24, DEEP * 0.98, 0.02, 0.1, 0.03, M); } }); }],
	["bench", (k, n, c) => { k.box(0, H - 0.08, Z, n * 0.98, 0.08, DEEP, W); each(n + 1, (x) => k.taper(x * 0.94, 0, Z, 0.24, DEEP, 0.12, DEEP * 0.8, H - 0.08, c)); }],
	["console", (k, n, c) => { k.box(0, H - 0.05, Z * 0.8, n * 0.98, 0.05, DEEP * 0.8, L); k.box(0, H - 0.14, Z * 0.8, n * 0.92, 0.09, DEEP * 0.7, c); for (const x of [-1, 1]) for (const z of [0.07, 0.32]) k.turned(x * (n * 0.45), 0, z, [[0.05, 0], [0.025, 0.12], [0.06, 0.3], [0.03, H - 0.14]], c, 6); }],
	["workbench", (k, n, c) => { k.box(0, H - 0.1, Z, n * 0.98, 0.1, DEEP, W); legs(k, n * 0.94, H - 0.1, 0.1, dark(W)); k.box(0, 0.12, Z, n * 0.88, 0.05, DEEP * 0.8, dark(W)); each(n, (x, i) => { k.box(x, 0.17, Z, 0.4, 0.18, 0.3, i % 2 ? D : c); k.box(x, 0.35, Z, 0.16, 0.04, 0.05, M); }); }],
	["kitchen counter", (k, n, c) => { k.box(0, 0, Z, n * 0.96, 0.06, DEEP * 0.8, D); k.box(0, 0.06, Z, n * 0.98, H - 0.1, DEEP * 0.94, L); k.box(0, H - 0.04, Z, n, 0.04, DEEP, c); each(n, (x, i) => { k.box(x, 0.1, DEEP * 0.96, 0.84, 0.32, 0.02, i % 2 ? c : dark(L, 0.92)); k.box(x, 0.36, DEEP * 0.99, 0.5, 0.02, 0.03, M); }); }],
	["stove", (k, n, c) => { k.box(0, 0, Z, n * 0.98, H, DEEP * 0.94, c); each(n, (x) => { k.box(x, 0.06, DEEP * 0.96, 0.68, 0.24, 0.02, D); k.box(x, 0.1, DEEP * 0.98, 0.5, 0.13, 0.015, Y); for (let i = 0; i < 4; i++) k.bar(x - 0.24 + i * 0.16, 0.4, DEEP * 0.97, 0.035, 0.04, L, "z", 6); }); }],
	["bathtub", (k, n, c) => { k.taper(0, 0.08, Z, n * 0.84, DEEP * 0.7, n * 0.98, DEEP, H - 0.14, L); k.box(0, H - 0.06, Z, n, 0.06, DEEP * 1.04, c, B); for (const x of [-1, 1]) for (const z of [0.12, 0.34]) k.drum(x * n * 0.38, 0, z, 0.05, 0.03, 0.09, Y, 6); }],
	["bed", (k, n, c) => { k.box(0, 0.08, Z, n * 0.98, 0.14, DEEP, W); legs(k, n * 0.96, 0.1, 0.07, W); k.box(0, 0.22, Z, n * 0.94, 0.16, DEEP * 0.94, L); k.box(n * 0.12, 0.3, Z + 0.01, n * 0.72, H - 0.3, DEEP * 0.98, c); k.box(-n * 0.38, 0.38, Z, n * 0.18, 0.1, DEEP * 0.8, L); k.box(-n * 0.49, 0, Z, 0.05, 0.66, DEEP, W); }],
	["sofa", (k, n, c) => { k.box(0, 0.08, Z, n * 0.98, 0.18, DEEP, dark(c)); each(n, (x) => k.box(x * 0.92, 0.26, Z + 0.05, 0.86, 0.12, DEEP * 0.76, c)); k.box(0, 0.26, 0.05, n * 0.98, H - 0.26, 0.1, c); for (const x of [-1, 1]) k.box(x * (n * 0.49 - 0.05), 0.08, Z, 0.1, H - 0.08, DEEP, dark(c, 0.86)); k.box(0, H - 0.03, 0.12, n * 0.98, 0.03, 0.24, c); legs(k, n * 0.9, 0.08, 0.06, D); }],
	["piano", (k, n, c) => { k.box(0, 0.24, 0.13, n * 0.98, H - 0.24, 0.26, c); k.box(0, 0.2, Z, n * 0.98, 0.08, DEEP, dark(c)); k.box(0, 0.28, 0.35, n * 0.9, 0.025, 0.15, L); for (let i = 0; i < n * 7; i++) if (i % 7 !== 2 && i % 7 !== 6) k.box(-n * 0.45 + ((i + 1) * n * 0.9) / (n * 7), 0.305, 0.31, 0.05, 0.02, 0.09, D); for (const x of [-1, 1]) k.box(x * n * 0.45, 0, 0.36, 0.07, 0.2, 0.07, dark(c)); k.box(0, 0, 0.1, n * 0.92, 0.2, 0.16, dark(c)); }],
	["aquarium", (k, n, c) => { k.box(0, 0, Z, n * 0.96, 0.12, DEEP * 0.9, c); k.box(0, 0.12, Z, n * 0.94, H - 0.16, DEEP * 0.84, B); k.box(0, H - 0.04, Z, n * 0.98, 0.04, DEEP, c); each(n, (x, i) => { k.taper(x + 0.1, 0.26, DEEP * 0.9, 0.2, 0.02, 0.02, 0.02, 0.09, i % 2 ? Y : [0.9, 0.42, 0.3]); k.taper(x - 0.28, 0.12, DEEP * 0.9, 0.12, 0.02, 0.02, 0.02, 0.24, G); k.drum(x + 0.3, 0.12, DEEP * 0.8, 0.09, 0.02, 0.1, S, 6); }); }],
	["billiard table", (k, n, c) => { k.box(0, H - 0.14, Z, n * 0.98, 0.14, DEEP, W, c); each(n * 2, (x) => k.bar(x * 0.48, H - 0.07, DEEP, 0.045, 0.02, D, "z", 6)); for (const x of [-1, 1]) for (const z of [0.1, 0.36]) k.turned(x * n * 0.43, 0, z, [[0.05, 0], [0.09, 0.2], [0.06, H - 0.14]], dark(W), 6); }],
	["barrels", (k, n, c) => each(n, (x) => { k.turned(x, 0, Z, [[0.22, 0], [0.28, 0.24], [0.22, H]], W, 10); for (const y of [0.08, 0.38]) k.drum(x, y, Z, 0.265, 0.265, 0.045, c, 10); })],
	["crates", (k, n, c) => each(n, (x, i) => { k.box(x, 0, Z, 0.78, H, DEEP * 0.94, i % 2 ? dark(W, 1.15) : W); for (const y of [0.02, H - 0.1]) k.box(x, y, DEEP * 0.97, 0.78, 0.08, 0.03, c); k.beam([x - 0.32, 0.1, DEEP * 0.97], [x + 0.32, 0.42, DEEP * 0.97], 0.02, 0.07, c); })],
	["altar", (k, n, c) => { k.box(0, 0, Z, n * 0.98, 0.08, DEEP, S); k.box(0, 0.08, Z, n * 0.86, H - 0.14, DEEP * 0.78, dark(S, 1.15)); k.box(0, H - 0.06, Z, n * 0.98, 0.06, DEEP, S); each(n, (x) => k.box(x, 0.14, DEEP * 0.88, 0.5, 0.26, 0.02, c)); }],
	["pedestals", (k, n, c) => each(n, (x) => { k.box(x, 0, Z, 0.5, 0.08, DEEP * 0.9, S); k.drum(x, 0.08, Z, 0.17, 0.14, H - 0.15, L, 10); k.box(x, H - 0.07, Z, 0.56, 0.07, DEEP * 0.96, c); })],
	["fireplace", (k, n, c) => { k.box(0, H - 0.06, Z, n, 0.06, DEEP, c); k.box(0, 0, 0.1, n * 0.94, H - 0.06, 0.2, D); each(n + 1, (x) => k.box(Math.max(-n * 0.46, Math.min(n * 0.46, x)), 0, Z * 0.9, 0.16, H - 0.06, DEEP * 0.84, S)); each(n, (x) => { k.bar(x, 0.06, 0.26, 0.05, 0.5, W, "x", 6); for (const [d, h] of [[-0.12, 0.2], [0, 0.28], [0.13, 0.17]] as const) k.drum(x + d, 0.1, 0.26, 0.07, 0.005, h, d ? [0.93, 0.5, 0.18] : Y, 5); }); }],
	["trunk", (k, n, c) => { k.box(0, 0, Z, n * 0.94, 0.32, DEEP * 0.94, c); k.taper(0, 0.32, Z, n * 0.96, DEEP, n * 0.9, DEEP * 0.7, H - 0.32, dark(c)); each(n, (x) => { for (const s of [-0.3, 0.3]) k.box(x + s, 0, Z, 0.07, 0.34, DEEP, W); k.box(x, 0.24, DEEP * 0.98, 0.14, 0.14, 0.03, Y); }); }],
	["market stall", (k, n, c) => { k.box(0, H - 0.05, Z, n, 0.05, DEEP, W); k.box(0, 0.06, Z, n * 0.94, H - 0.11, DEEP * 0.8, L); for (let i = 0; i < n * 4; i += 2) k.box(-n * 0.47 + (i + 0.5) * (n * 0.94) / (n * 4), 0.06, DEEP * 0.86, (n * 0.94) / (n * 4), H - 0.11, 0.04, c); for (const x of [-1, 1]) k.bar(x * n * 0.36, 0.09, DEEP * 0.94, 0.09, 0.04, D, "z", 8); }],
	["display case", (k, n, c) => { k.box(0, 0, Z, n * 0.98, 0.14, DEEP, c); k.box(0, 0.14, Z, n * 0.94, H - 0.18, DEEP * 0.9, B); k.box(0, H - 0.04, Z, n * 0.98, 0.04, DEEP, c); each(n, (x, i) => { k.box(x - 0.2, 0.14, DEEP * 0.9, 0.2, 0.18, 0.03, i % 2 ? L : Y); k.drum(x + 0.18, 0.14, DEEP * 0.84, 0.1, 0.02, 0.2, i % 2 ? Y : [0.8, 0.45, 0.6], 6); }); }],
	["planter", (k, n, c) => { k.taper(0, 0, Z, n * 0.88, DEEP * 0.76, n * 0.98, DEEP, H - 0.08, c); k.box(0, H - 0.08, Z, n * 0.94, 0.06, DEEP * 0.92, [0.4, 0.28, 0.2]); each(n * 3, (x, i) => { k.drum(x * 0.32, H - 0.06, DEEP * 0.86, 0.02, 0.1, 0.12, G, 5); if (i % 2) k.drum(x * 0.32, H + 0.04, DEEP * 0.86, 0.05, 0.02, 0.04, i % 4 === 1 ? Y : L, 6); }); }],
	["logs", (k, n, c) => { for (const [y, z] of [[0.12, 0.12], [0.12, 0.35], [0.31, 0.24]] as const) k.bar(0, y, z, 0.12, n * 0.96, y > 0.2 ? dark(W, 1.12) : W, "x", 10); k.box(0, H - 0.08, Z, n * 0.94, 0.08, DEEP * 0.84, c); }],
	["steps", (k, n, c) => { for (let i = 0; i < 4; i++) k.box(0, i * (H / 4), (DEEP - i * 0.05) / 2, n * (1 - i * 0.02), H / 4, DEEP - i * 0.05, i % 2 ? c : S); }],
	["laboratory bench", (k, n, c) => { k.box(0, H - 0.05, Z, n, 0.05, DEEP, D); each(n, (x, i) => { if (i % 2) k.box(x, 0.05, Z, 0.9, H - 0.1, DEEP * 0.86, c); else { k.box(x - 0.42, 0, Z, 0.05, H - 0.05, DEEP * 0.8, M); k.box(x + 0.42, 0, Z, 0.05, H - 0.05, DEEP * 0.8, M); k.box(x, 0.16, Z, 0.8, 0.03, DEEP * 0.7, M); k.drum(x + 0.12, 0.19, Z, 0.1, 0.04, 0.18, c, 7); } k.box(x, 0.32, DEEP * 0.92, 0.3, 0.02, 0.03, L); }); }],
	["washing machines", (k, n, c) => each(n, (x) => { k.box(x, 0, Z, 0.86, H, DEEP * 0.94, L); k.bar(x, 0.21, DEEP * 0.96, 0.17, 0.05, c, "z", 12); k.bar(x, 0.21, DEEP * 1.01, 0.12, 0.03, B, "z", 12); k.box(x, 0.42, DEEP * 0.96, 0.78, 0.05, 0.02, D); k.bar(x + 0.3, 0.445, DEEP * 0.98, 0.025, 0.03, c, "z", 6); })],
	["pipes", (k, n, c) => { for (const [y, z] of [[0.12, 0.14], [0.36, 0.14], [0.22, 0.34]] as const) k.bar(0, y, z, 0.1, n * 0.98, y === 0.22 ? c : M, "x", 8); each(n, (x) => { k.bar(x, 0.22, 0.34, 0.13, 0.08, D, "x", 8); k.bar(x, 0.24, DEEP, 0.08, 0.03, Y, "z", 6); }); k.box(0, H - 0.05, Z, n * 0.98, 0.05, DEEP, dark(M)); }],
	["bar counter", (k, n, c) => { k.box(0, 0.05, Z, n * 0.94, H - 0.11, DEEP * 0.74, c); k.box(0, H - 0.06, Z, n, 0.06, DEEP, W); k.box(0, 0, Z, n * 0.96, 0.05, DEEP * 0.8, D); k.bar(0, 0.11, DEEP * 0.98, 0.022, n * 0.94, Y, "x", 6); each(n * 2, (x) => k.box(x * 0.48, 0.1, DEEP * 0.88, 0.3, 0.28, 0.02, dark(c, 1.18))); }],
	["wall of stones", (k, n, c) => { for (let r = 0; r < 3; r++) for (let i = 0; i <= n * 2; i++) { const x = -n / 2 + (i + (r % 2 ? 0.5 : 0)) * 0.5; const w = Math.min(0.47, (n / 2 - Math.abs(x)) * 2 + 0.24); if (w > 0.15 && Math.abs(x) <= n / 2) k.box(Math.max(-n / 2 + w / 2, Math.min(n / 2 - w / 2, x)), r * 0.145, Z, w, 0.135, DEEP * 0.9, dark(S, 0.86 + ((i * 7 + r * 5) % 4) * 0.09)); } k.box(0, H - 0.07, Z, n, 0.07, DEEP, c); }],
	["train wagon", (k, n, c) => { k.box(0, 0.12, Z, n * 0.98, H - 0.16, DEEP * 0.9, c); k.box(0, H - 0.04, Z, n, 0.04, DEEP, D); each(n, (x) => { for (const s of [-0.24, 0.24]) { k.box(x + s, 0.27, DEEP * 0.94, 0.3, 0.13, 0.02, B); k.bar(x + s, 0.1, DEEP * 0.9, 0.1, 0.06, D, "z", 8); } }); k.box(0, 0.18, DEEP * 0.94, n * 0.98, 0.03, 0.02, Y); }],
	["columns", (k, n, c) => { k.box(0, 0, Z, n, 0.07, DEEP, S); each(n * 2, (x) => { k.drum(x * 0.5, 0.07, Z, 0.075, 0.06, H - 0.17, L, 8); k.box(x * 0.5, H - 0.13, Z, 0.19, 0.04, 0.19, L); }); k.box(0, H - 0.09, Z, n, 0.09, DEEP * 0.94, c); }],
	["boat", (k, n, c) => { k.taper(0, 0, Z, n * 0.7, DEEP * 0.4, n * 0.98, DEEP, H - 0.12, c); k.box(0, H - 0.12, Z, n, 0.05, DEEP * 1.03, L); k.box(0, H - 0.07, Z, n * 0.94, 0.07, DEEP * 0.9, W); each(n, (x) => k.bar(x, 0.24, DEEP * 0.9, 0.08, 0.05, B, "z", 8)); }],
	["hay bales", (k, n, c) => each(n, (x) => { k.bar(x, 0.24, Z, 0.24, 0.9, [0.88, 0.74, 0.4], "x", 10); for (const s of [-0.22, 0.22]) k.bar(x + s, 0.24, Z, 0.245, 0.05, c, "x", 10); k.box(x, H - 0.05, Z, 0.8, 0.05, 0.3, [0.8, 0.66, 0.34]); })],
	["market shelves", (k, n, c) => { k.box(0, 0, 0.03, n * 0.98, H, 0.06, D); for (const [y, d] of [[0, DEEP], [0.23, DEEP * 0.86], [H - 0.04, DEEP * 0.94]] as const) k.box(0, y, d / 2, n * 0.98, 0.04, d, M); each(n, (x, i) => { for (let j = 0; j < 4; j++) { k.drum(x - 0.33 + j * 0.22, 0.04, 0.3, 0.075, 0.075, 0.15, (i + j) % 2 ? c : Y, 7); k.box(x - 0.33 + j * 0.22, 0.27, 0.24, 0.15, 0.13, 0.2, (i + j) % 3 ? L : c); } }); }],
];

/** Floor patterns. */
type Floor = "planks" | "checks" | "rug" | "plain" | "strips";

export interface RoomKind {
	name: string;
	wall: Rgb;
	floor: Rgb;
	/** The second color of the floor, and of the foot of the walls. */
	other: Rgb;
	pattern: Floor;
	/** What stands in a corner (its middle at 0, about 0.4 wide, up to `h` high). */
	corner(k: Kit, h: number): void;
	/** Pieces that belong there; each room picks from these first. */
	pieces: readonly string[];
}

const tree = (k: Kit, h: number, top: Rgb) => { k.drum(0, 0, 0, 0.18, 0.2, 0.2, W, 8); k.drum(0, 0.2, 0, 0.04, 0.04, h * 0.4, dark(W), 6); k.turned(0, h * 0.4, 0, [[0.1, 0], [0.24, h * 0.16], [0.2, h * 0.36], [0.02, h * 0.5]], top, 8); };

export const ROOMS: readonly RoomKind[] = [
	{ name: "library", wall: [0.86, 0.8, 0.68], floor: [0.62, 0.44, 0.3], other: [0.5, 0.33, 0.22], pattern: "planks", corner: (k, h) => { k.box(0, 0, 0, 0.36, h * 0.9, 0.36, W); for (let i = 0; i < 4; i++) for (const s of [0, 1]) k.box(0, h * (0.05 + i * 0.21), 0, s ? 0.4 : 0.28, h * 0.12, s ? 0.28 : 0.4, [[0.75, 0.3, 0.28], [0.3, 0.45, 0.66], Y, G][i] as unknown as Rgb); }, pieces: ["bookcase", "chest of drawers", "table", "sofa", "fireplace", "console"] },
	{ name: "kitchen", wall: [0.93, 0.9, 0.8], floor: [0.95, 0.95, 0.92], other: [0.8, 0.4, 0.34], pattern: "checks", corner: (k, h) => { k.box(0, 0, 0, 0.38, h * 0.72, 0.38, L); k.box(0.0, h * 0.44, 0.0, 0.39, 0.02, 0.39, D); k.box(0, h * 0.72, 0, 0.42, 0.03, 0.42, [0.8, 0.4, 0.34]); }, pieces: ["kitchen counter", "stove", "table", "cabinet", "washing machines", "market shelves"] },
	{ name: "laboratory", wall: [0.84, 0.91, 0.93], floor: [0.86, 0.9, 0.92], other: [0.6, 0.78, 0.84], pattern: "checks", corner: (k, h) => { k.drum(0, 0, 0, 0.17, 0.17, h * 0.6, M, 10); k.dome(0, h * 0.6, 0, 0.17, 0.12, M, 10); k.drum(0, h * 0.25, 0, 0.175, 0.175, 0.1, [0.25, 0.6, 0.75], 10); }, pieces: ["laboratory bench", "aquarium", "cabinet", "display case", "pipes", "workbench"] },
	{ name: "greenhouse", wall: [0.8, 0.91, 0.8], floor: [0.72, 0.62, 0.46], other: [0.5, 0.68, 0.42], pattern: "strips", corner: (k, h) => tree(k, h, G), pieces: ["planter", "logs", "bench", "crates", "wall of stones", "barrels"] },
	{ name: "music room", wall: [0.72, 0.55, 0.62], floor: [0.55, 0.36, 0.26], other: [0.72, 0.28, 0.34], pattern: "rug", corner: (k, h) => { for (const [i, x] of [-0.12, 0, 0.12].entries()) { k.drum(x, 0, 0, 0.05, 0.05, h * (0.6 + (i % 2) * 0.24), Y, 8); k.drum(x, h * (0.6 + (i % 2) * 0.24), 0, 0.05, 0.005, 0.08, Y, 8); } k.box(0, 0, 0, 0.4, 0.2, 0.24, W); }, pieces: ["piano", "sofa", "steps", "pedestals", "console", "trunk"] },
	{ name: "castle hall", wall: [0.68, 0.67, 0.66], floor: [0.58, 0.57, 0.56], other: [0.48, 0.47, 0.47], pattern: "checks", corner: (k, h) => { k.box(0, 0, 0, 0.4, 0.08, 0.4, S); k.drum(0, 0.08, 0, 0.15, 0.15, h * 0.84, S, 8); k.box(0, h * 0.84 + 0.08, 0, 0.38, 0.08, 0.38, S); }, pieces: ["altar", "fireplace", "trunk", "bench", "wall of stones", "columns"] },
	{ name: "ship", wall: [0.6, 0.76, 0.86], floor: [0.76, 0.6, 0.42], other: [0.62, 0.46, 0.3], pattern: "planks", corner: (k, h) => { k.drum(0, 0, 0, 0.05, 0.03, h * 1.25, W, 6); k.box(0, h * 0.95, 0, 0.5, 0.03, 0.04, W); k.taper(0, h * 0.42, 0, 0.46, 0.02, 0.36, 0.02, h * 0.5, L); }, pieces: ["boat", "barrels", "crates", "trunk", "logs", "bar counter"] },
	{ name: "temple", wall: [0.94, 0.89, 0.78], floor: [0.9, 0.85, 0.74], other: [0.78, 0.62, 0.36], pattern: "rug", corner: (k, h) => { k.box(0, 0, 0, 0.4, 0.08, 0.4, L); k.drum(0, 0.08, 0, 0.14, 0.11, h * 0.86, L, 10); k.drum(0, h * 0.86, 0, 0.12, 0.2, 0.1, Y, 10); }, pieces: ["columns", "altar", "pedestals", "steps", "bench", "console"] },
	{ name: "workshop", wall: [0.8, 0.72, 0.6], floor: [0.6, 0.6, 0.6], other: [0.88, 0.66, 0.24], pattern: "strips", corner: (k, h) => { k.box(0, 0, 0, 0.36, h * 0.5, 0.36, [0.76, 0.26, 0.22]); for (let i = 1; i < 4; i++) k.box(0, h * 0.5 * (i / 4), 0, 0.38, 0.02, 0.38, D); k.box(0, h * 0.5, 0, 0.12, h * 0.3, 0.04, M); }, pieces: ["workbench", "pipes", "crates", "chest of drawers", "logs", "barrels"] },
	{ name: "bathroom", wall: [0.72, 0.88, 0.9], floor: [0.96, 0.97, 0.97], other: [0.36, 0.62, 0.7], pattern: "checks", corner: (k, h) => { k.drum(0, 0, 0, 0.2, 0.2, 0.06, L, 10); k.drum(0, 0.06, 0, 0.02, 0.02, h * 0.9, M, 6); k.drum(0, h * 0.86, 0.06, 0.12, 0.04, 0.07, M, 8); }, pieces: ["bathtub", "washing machines", "cabinet", "pipes", "bench", "kitchen counter"] },
	{ name: "bedroom", wall: [0.86, 0.79, 0.9], floor: [0.74, 0.6, 0.48], other: [0.62, 0.5, 0.74], pattern: "rug", corner: (k, h) => { k.drum(0, 0, 0, 0.16, 0.14, 0.05, D, 8); k.drum(0, 0.05, 0, 0.02, 0.02, h * 0.66, Y, 6); k.drum(0, h * 0.62, 0, 0.21, 0.13, 0.28, [0.95, 0.85, 0.6], 10); }, pieces: ["bed", "chest of drawers", "sofa", "console", "trunk", "cabinet"] },
	{ name: "station", wall: [0.86, 0.66, 0.52], floor: [0.72, 0.72, 0.7], other: [0.93, 0.8, 0.3], pattern: "strips", corner: (k, h) => { k.drum(0, 0, 0, 0.1, 0.06, 0.2, D, 8); k.drum(0, 0.2, 0, 0.03, 0.03, h * 0.6, D, 6); k.bar(0, h * 0.6 + 0.28, 0, 0.17, 0.1, D, "z", 12); k.bar(0, h * 0.6 + 0.28, 0, 0.14, 0.12, L, "z", 12); }, pieces: ["train wagon", "bench", "trunk", "display case", "market shelves", "pipes"] },
	{ name: "market", wall: [0.96, 0.84, 0.56], floor: [0.84, 0.72, 0.56], other: [0.8, 0.46, 0.3], pattern: "planks", corner: (k, h) => { for (let i = 0; i < 3; i++) k.box(i % 2 ? 0.03 : -0.02, i * 0.26, 0, 0.36 - i * 0.05, 0.25, 0.36 - i * 0.05, i % 2 ? G : W); k.drum(0, 0.7, 0, 0.02, 0.02, Math.max(0.1, h * 0.8 - 0.65), W, 5); k.drum(0, h * 0.8, 0, 0.3, 0.01, 0.16, [0.86, 0.34, 0.3], 8); }, pieces: ["market stall", "crates", "barrels", "hay bales", "market shelves", "bar counter"] },
	{ name: "games room", wall: [0.5, 0.62, 0.56], floor: [0.4, 0.32, 0.3], other: [0.24, 0.5, 0.42], pattern: "rug", corner: (k, h) => { k.box(0, 0, 0, 0.34, h * 0.62, 0.34, [0.45, 0.3, 0.7]); k.box(0, h * 0.34, 0, 0.26, h * 0.2, 0.36, B); k.taper(0, h * 0.62, 0, 0.34, 0.34, 0.34, 0.12, 0.14, Y); }, pieces: ["billiard table", "bar counter", "sofa", "display case", "table", "piano"] },
	{ name: "desert camp", wall: [0.93, 0.78, 0.6], floor: [0.92, 0.82, 0.6], other: [0.76, 0.42, 0.3], pattern: "rug", corner: (k, h) => { k.drum(0, 0, 0, 0.14, 0.14, h * 0.6, G, 8); k.dome(0, h * 0.6, 0, 0.14, 0.12, G, 8); k.box(0.16, h * 0.26, 0, 0.14, 0.09, 0.09, G); k.drum(0.22, h * 0.26, 0, 0.06, 0.06, h * 0.2, G, 6); }, pieces: ["hay bales", "wall of stones", "trunk", "logs", "steps", "pedestals"] },
	{ name: "ice palace", wall: [0.8, 0.9, 0.98], floor: [0.9, 0.95, 1], other: [0.6, 0.78, 0.94], pattern: "checks", corner: (k, h) => { for (const [x, z, s] of [[0, 0, 1], [0.12, 0.08, 0.6], [-0.12, 0.06, 0.72]] as const) { k.drum(x, 0, z, 0.06 * s + 0.03, 0.1 * s, h * 0.6 * s, B, 6); k.drum(x, h * 0.6 * s, z, 0.1 * s, 0.005, h * 0.24 * s, L, 6); } }, pieces: ["aquarium", "display case", "columns", "steps", "altar", "fireplace"] },
];

/** The pieces of each kind of room, by their number. */
export const PIECES_OF: readonly (readonly number[])[] = ROOMS.map((r) => r.pieces.map((p) => FURNITURE.findIndex(([name]) => name === p)));
