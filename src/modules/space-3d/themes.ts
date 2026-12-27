/**
 * Looks for the furnished rooms seen from inside: every theme has rooms of its own and the furniture
 * that belongs in them. They only change how a room is drawn: which object a card is tied to, and
 * which cards share a piece, stay as saved with the map (loci.ts), so a theme can be changed freely.
 */
import type { Rgb } from "./boxes";
import { FURNITURE, ROOMS, type RoomKind } from "./furniture";
import { hashOf, type Kit } from "./shapes";

export const SPACE_THEMES = ["mixed", "medieval", "future", "magic", "gardens"] as const;
export type SpaceTheme = (typeof SPACE_THEMES)[number];

const STONE: Rgb = [0.6, 0.59, 0.57];
const DARK: Rgb = [0.2, 0.21, 0.26];
const WOOD: Rgb = [0.48, 0.33, 0.21];
const GOLD: Rgb = [0.9, 0.72, 0.3];
const LEAF: Rgb = [0.3, 0.58, 0.33];
const FIRE: Rgb = [0.96, 0.58, 0.2];
const GLOW: Rgb = [0.35, 0.86, 0.95];
const STEEL: Rgb = [0.62, 0.67, 0.74];
const VIOLET: Rgb = [0.6, 0.42, 0.85];
const WHITE: Rgb = [0.95, 0.95, 0.93];

export interface Look extends RoomKind {
	/** Under the open sky: no ceiling. */
	open?: boolean;
}

const torch = (k: Kit, h: number) => {
	k.drum(0, 0, 0, 0.14, 0.1, 0.06, DARK, 8);
	k.drum(0, 0.06, 0, 0.025, 0.025, h * 0.6, DARK, 6);
	k.drum(0, h * 0.6, 0, 0.05, 0.12, 0.1, DARK, 8);
	k.turned(0, h * 0.6 + 0.08, 0, [[0.09, 0], [0.1, 0.08], [0.01, 0.28]], FIRE, 7);
};
const armor = (k: Kit, h: number) => {
	k.box(0, 0, 0, 0.36, 0.08, 0.36, WOOD);
	for (const x of [-0.07, 0.07]) k.drum(x, 0.08, 0, 0.055, 0.05, h * 0.32, STEEL, 7);
	k.taper(0, h * 0.32 + 0.06, 0, 0.18, 0.13, 0.32, 0.18, h * 0.26, STEEL);
	for (const x of [-0.18, 0.18]) k.drum(x, h * 0.3, 0, 0.035, 0.05, h * 0.27, STEEL, 6);
	k.dome(0, h * 0.62, 0, 0.09, 0.17, STEEL, 8);
	k.box(0, h * 0.67, 0.08, 0.1, 0.02, 0.03, DARK);
	k.drum(0.24, 0.08, 0.05, 0.015, 0.015, h * 0.8, WOOD, 5);
	k.drum(0.24, h * 0.8 + 0.08, 0.05, 0.045, 0.004, 0.14, STEEL, 5);
};
const pillar = (k: Kit, h: number, c: Rgb, head: Rgb) => {
	k.box(0, 0, 0, 0.4, 0.1, 0.4, c);
	k.drum(0, 0.1, 0, 0.14, 0.12, h, c, 10);
	k.taper(0, h, 0, 0.22, 0.22, 0.42, 0.42, 0.14, head);
};
const reactor = (k: Kit, h: number) => {
	k.drum(0, 0, 0, 0.2, 0.18, 0.14, DARK, 10);
	k.drum(0, 0.14, 0, 0.11, 0.11, h * 0.72, GLOW, 10);
	for (let i = 0; i < 4; i++) k.drum(0, 0.24 + i * h * 0.17, 0, 0.15, 0.15, 0.04, STEEL, 10);
	k.drum(0, 0.14 + h * 0.72, 0, 0.18, 0.2, 0.12, DARK, 10);
};
const screen = (k: Kit, h: number) => {
	k.box(0, 0, 0, 0.38, h * 0.86, 0.36, DARK);
	for (let i = 0; i < 4; i++) k.box(0, h * (0.1 + i * 0.19), 0, 0.3, 0.05, 0.38, i % 2 ? GLOW : [0.45, 0.9, 0.6]);
	k.box(0, h * 0.86, 0, 0.42, 0.04, 0.4, STEEL);
};
const crystal = (k: Kit, h: number) => {
	k.drum(0, 0, 0, 0.2, 0.16, 0.12, STONE, 7);
	for (const [x, z, s, c] of [[0, 0, 1, VIOLET], [0.11, 0.06, 0.6, GLOW], [-0.1, 0.07, 0.7, [0.9, 0.5, 0.8] as Rgb]] as const) {
		k.drum(x, 0.1, z, 0.05 * s, 0.09 * s, h * 0.5 * s, c, 6);
		k.drum(x, 0.1 + h * 0.5 * s, z, 0.09 * s, 0.004, h * 0.22 * s, c, 6);
	}
};
const cauldron = (k: Kit, h: number) => {
	k.drum(0, 0, 0, 0.14, 0.16, 0.05, FIRE, 7);
	k.turned(0, 0.06, 0, [[0.1, 0], [0.19, 0.12], [0.19, 0.24], [0.15, 0.3]], DARK, 10);
	k.drum(0, 0.34, 0, 0.14, 0.13, 0.03, [0.45, 0.85, 0.4], 10);
	for (let i = 0; i < 4; i++) k.dome((i % 2 ? 0.05 : -0.04) * (1 + i * 0.3), 0.42 + i * h * 0.11, 0, 0.05 - i * 0.008, 0.08, [0.6, 0.92, 0.55], 6);
};
const plant = (k: Kit, h: number, top: Rgb) => {
	k.taper(0, 0, 0, 0.26, 0.26, 0.36, 0.36, 0.2, [0.72, 0.44, 0.32]);
	k.drum(0, 0.2, 0, 0.035, 0.03, h * 0.34, WOOD, 6);
	k.turned(0, h * 0.42, 0, [[0.08, 0], [0.24, h * 0.14], [0.2, h * 0.32], [0.02, h * 0.46]], top, 8);
};
const fountain = (k: Kit, h: number) => {
	k.drum(0, 0, 0, 0.24, 0.25, 0.16, STONE, 10, [0.45, 0.72, 0.9]);
	k.drum(0, 0.14, 0, 0.05, 0.05, h * 0.32, STONE, 8);
	k.drum(0, 0.14 + h * 0.32, 0, 0.05, 0.16, 0.06, STONE, 10, [0.45, 0.72, 0.9]);
	k.drum(0, 0.2 + h * 0.32, 0, 0.03, 0.005, 0.18, [0.6, 0.84, 0.96], 6);
};

const look = (name: string, wall: Rgb, floor: Rgb, other: Rgb, pattern: RoomKind["pattern"], corner: RoomKind["corner"], pieces: string[], open = false): Look => ({ name, wall, floor, other, pattern, corner, pieces, open });

const LOOKS: Record<Exclude<SpaceTheme, "mixed">, readonly Look[]> = {
	medieval: [
		look("throne room", [0.66, 0.6, 0.56], [0.5, 0.48, 0.47], [0.62, 0.2, 0.22], "rug", torch, ["altar", "steps", "columns", "trunk"]),
		look("armory", [0.58, 0.58, 0.6], [0.44, 0.43, 0.43], [0.36, 0.35, 0.36], "checks", armor, ["trunk", "workbench", "barrels", "bench"]),
		look("tavern", [0.78, 0.66, 0.5], [0.5, 0.35, 0.23], [0.4, 0.27, 0.17], "planks", torch, ["bar counter", "barrels", "table", "fireplace"]),
		look("crypt", [0.5, 0.52, 0.55], [0.38, 0.39, 0.42], [0.3, 0.31, 0.34], "checks", (k, h) => pillar(k, h, STONE, STONE), ["wall of stones", "altar", "pedestals", "trunk"]),
		look("scriptorium", [0.8, 0.74, 0.62], [0.56, 0.42, 0.3], [0.34, 0.24, 0.17], "strips", torch, ["bookcase", "chest of drawers", "table", "bench"]),
	],
	future: [
		look("bridge", [0.78, 0.83, 0.9], [0.32, 0.36, 0.44], [0.24, 0.56, 0.72], "strips", screen, ["laboratory bench", "console", "display case", "cabinet"]),
		look("reactor", [0.42, 0.47, 0.56], [0.26, 0.29, 0.36], [0.2, 0.62, 0.68], "checks", reactor, ["pipes", "aquarium", "workbench", "cabinet"]),
		look("cabin", [0.92, 0.93, 0.95], [0.7, 0.73, 0.78], [0.86, 0.5, 0.26], "rug", reactor, ["sofa", "bed", "cabinet", "display case"]),
		look("hydroponics", [0.8, 0.9, 0.86], [0.58, 0.64, 0.66], [0.36, 0.72, 0.5], "strips", (k, h) => plant(k, h, [0.35, 0.75, 0.55]), ["planter", "aquarium", "pipes", "laboratory bench"]),
		look("neon arcade", [0.3, 0.25, 0.42], [0.2, 0.18, 0.28], [0.85, 0.3, 0.62], "checks", screen, ["display case", "billiard table", "bar counter", "washing machines"]),
	],
	magic: [
		look("wizard's tower", [0.42, 0.38, 0.6], [0.34, 0.27, 0.42], [0.86, 0.7, 0.34], "rug", crystal, ["bookcase", "pedestals", "trunk", "console"]),
		look("potion cellar", [0.46, 0.56, 0.5], [0.4, 0.38, 0.34], [0.3, 0.28, 0.26], "checks", cauldron, ["laboratory bench", "barrels", "cabinet", "crates"]),
		look("crystal cave", [0.62, 0.72, 0.88], [0.46, 0.5, 0.66], [0.7, 0.52, 0.86], "checks", crystal, ["wall of stones", "pedestals", "aquarium", "steps"]),
		look("star hall", [0.2, 0.22, 0.38], [0.26, 0.28, 0.46], [0.9, 0.78, 0.42], "rug", (k, h) => pillar(k, h, [0.36, 0.38, 0.6], GOLD), ["columns", "altar", "display case", "piano"]),
	],
	gardens: [
		look("cloister", [0.8, 0.74, 0.64], [0.46, 0.66, 0.38], [0.76, 0.7, 0.6], "rug", (k, h) => pillar(k, h, STONE, STONE), ["wall of stones", "columns", "bench", "altar"], true),
		look("rose garden", [0.36, 0.56, 0.36], [0.5, 0.7, 0.42], [0.82, 0.74, 0.6], "rug", (k, h) => plant(k, h, [0.86, 0.42, 0.5]), ["planter", "bench", "steps", "wall of stones"], true),
		look("kiosk", [0.88, 0.9, 0.86], [0.8, 0.78, 0.74], [0.4, 0.6, 0.62], "checks", fountain, ["market stall", "bench", "pedestals", "planter"], true),
		look("orchard", [0.66, 0.54, 0.38], [0.52, 0.68, 0.36], [0.6, 0.5, 0.34], "strips", (k, h) => plant(k, h, LEAF), ["crates", "logs", "hay bales", "barrels"], true),
		look("winter garden", [0.84, 0.92, 0.92], [0.78, 0.82, 0.8], WHITE, "checks", (k, h) => plant(k, h, LEAF), ["planter", "aquarium", "columns", "sofa"]),
	],
};

/** How a room looks; `above`: the look of the room before it, which it never repeats. */
export function lookOf(theme: SpaceTheme, id: string, saved: number, above?: Look): Look {
	if (theme === "mixed") return ROOMS[saved]!;
	const all = LOOKS[theme];
	const k = hashOf(id) % all.length;
	return all[k] === above ? all[(k + 1) % all.length]! : all[k]!;
}

/** The piece of furniture drawn for a saved one. */
export function pieceOf(theme: SpaceTheme, at: Look, saved: number): number {
	if (theme === "mixed") return saved;
	return FURNITURE.findIndex(([name]) => name === at.pieces[saved % at.pieces.length]);
}

export const allLooks = (): Look[] => Object.values(LOOKS).flat();
