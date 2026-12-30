/**
 * The children of a card as a grid in the column view (30 Dec): the Grid mode's own arrangement of that
 * level with its groups and sub-groups, or three cards a column when it was never arranged.
 */
import type { ModelSplit } from "../space-3d/model";

/** Cards a column in a level never arranged by hand. */
export const PER_COLUMN = 3;

export type GridPart = string | { dir: "row" | "col"; items: GridPart[]; group?: { color: string | null; width: number; line: string; depth: number } };

/** Thickest line round a group, by how deep it is: always thinner than the lines between the cells. */
const GROUP_WIDTHS = [3, 2];

/** What to draw: only these cards, each once; the ones the arrangement does not have come in a row at the end. */
export function gridParts(split: ModelSplit | null, kids: readonly string[]): GridPart {
	const left = new Set(kids);
	const walk = (s: ModelSplit, depth: number): GridPart | null => {
		const g = s.group;
		const items: GridPart[] = [];
		// A group named after a card: that card comes first in it.
		if (g?.name && left.delete(g.name)) items.push(g.name);
		for (const i of s.items) {
			const part = typeof i === "string" ? (left.delete(i) ? i : null) : walk(i, depth + (g ? 1 : 0));
			if (part) items.push(part);
		}
		if (!items.length) return null;
		if (!g) return items.length === 1 ? items[0]! : { dir: s.dir, items };
		const most = GROUP_WIDTHS[Math.min(depth, GROUP_WIDTHS.length - 1)]!;
		const color = g.color ? `rgb(${g.color.map((v) => Math.round(v * 255)).join(",")})` : null;
		return { dir: s.dir, items, group: { color, width: Math.min(most, Math.max(1, g.width ?? most)), line: g.line ?? "solid", depth } };
	};
	const top = split ? walk(split, 0) : null;
	const rest = [...left];
	const rows: GridPart[] = top ? [top] : [];
	if (rest.length) {
		const columns: GridPart[] = [];
		for (let i = 0; i < rest.length; i += PER_COLUMN) columns.push({ dir: "col", items: rest.slice(i, i + PER_COLUMN) });
		rows.push(columns.length === 1 ? columns[0]! : { dir: "row", items: columns });
	}
	return rows.length === 1 && typeof rows[0] !== "string" ? rows[0]! : { dir: "col", items: rows };
}

/** Draws it in `el`; `card` fills in one card. Cells share the room left over, so there are no holes. */
export function drawGridParts(el: HTMLElement, part: GridPart, card: (cell: HTMLElement, id: string) => void): void {
	const walk = (into: HTMLElement, p: GridPart, inGroup: boolean) => {
		if (typeof p === "string") return card(into.createDiv({ cls: inGroup ? "opc-columns-grid-item" : "opc-columns-grid-cell" }), p);
		let box = into;
		if (p.group) {
			// A group sits in a cell of the grid, a sub-group in its group.
			if (!inGroup) box = into.createDiv({ cls: "opc-columns-grid-cell" });
			box = box.createDiv({ cls: `opc-columns-grid-group is-${p.dir}${p.group.depth ? " is-sub" : ""}` });
			box.setCssStyles({ borderWidth: `${p.group.width}px`, borderStyle: p.group.line, ...(p.group.color ? { borderColor: p.group.color } : {}) });
		} else box = into.createDiv({ cls: `opc-columns-grid-split is-${p.dir}${inGroup ? " is-inner" : ""}` });
		for (const i of p.items) walk(box, i, inGroup || !!p.group);
	};
	walk(el, part, false);
}
