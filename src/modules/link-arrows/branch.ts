/** A card and all that hangs under it, copied under a card of another map. */
import type { OpcNode } from "../../data/schema";
import type { DropItem } from "../note-blocks/api";

/** The branch of `root` as cards to make, and its cards in the order they will be made (each mother before her children). */
export function branchOf(root: string, kidsOf: (id: string) => readonly string[], textOf: (id: string) => string): { item: DropItem; ids: string[] } {
	const ids: string[] = [];
	const seen = new Set([root]);
	const walk = (id: string): DropItem => {
		ids.push(id);
		// (A card with two mothers goes under the first; a circle ends.)
		const kids = kidsOf(id).filter((k) => !seen.has(k));
		kids.forEach((k) => seen.add(k));
		return { text: textOf(id), children: kids.map(walk) };
	};
	return { item: walk(root), ids };
}

const LOOK = [
	"shape", "border", "borderWidth", "borderColor", "background", "autoBackground", "align", "valign", "fontSize", "font", "fontFamily", "fontWeight", "header", "dir",
	"autoResize", "autoWidth", "autoFit", "autoWrap", "sizedByHand", "inkText", "cardPattern", "styles", "fill", "stroke", "strokeWidth", "opacity", "sticky", "cellColor", "cellKidsColor",
] as const satisfies readonly (keyof OpcNode)[];

/** What a card also keeps when it moves to another map for good. */
const OWN = ["flash", "mapKidsShape", "mapKidsShow", "slide", "crop"] as const satisfies readonly (keyof OpcNode)[];

/** What only its own map can hold: a card with any of it is copied, never taken away. */
const TIED = ["locked", "drawingCard", "paperCard", "innerOf", "ghostOf", "line", "strokes", "guide", "portal", "kanban", "query", "queryOwner"] as const satisfies readonly (keyof OpcNode)[];
export const staysBehind = (from: Readonly<OpcNode>): boolean => TIED.some((k) => !!from[k]);

/** What a copied card takes from the one it was copied from: how it looks, never where it was (`whole`: with what it learned, for a move). */
export function lookOf(from: Readonly<OpcNode>, whole = false): Partial<OpcNode> {
	return Object.fromEntries([...LOOK, ...(whole ? OWN : [])].map((k) => [k, from[k] === undefined ? undefined : structuredClone(from[k])])) as Partial<OpcNode>;
}
