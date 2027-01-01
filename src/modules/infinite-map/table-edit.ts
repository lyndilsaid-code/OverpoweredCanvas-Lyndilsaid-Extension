/**
 * Editing the indented table. How a card's children are arranged and grouped is the Grid mode's own
 * arrangement (`tocLayouts`), changed with the same functions, so both show the same groups.
 */
import type { Menu } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { addSubmenu } from "../../ui/submenu";
import type { TocArrangement } from "../../data/schema";
import { gridLookHost } from "../presentation/api";
import { readPresets, swatchItem, type ColorChoice } from "../presentation/card-menu";
import { mapModel } from "../presentation/map-model";
import { cardsOf, findSub, groupCells, groupsAround, moveIn, normalize, restyle, styleOfGroup, ungroup, type Side, type TocGroupStyle, type TocMoving } from "../presentation/toc-layout";
import { orderedChildren } from "../presentation/walk";
import { canvasDirection, mutate } from "../shared";
import type { Rgb } from "../space-3d/boxes";
import type { ModelSplit } from "../space-3d/model";
import { gridOf } from "../space-3d/model-grid";
import type { Rect } from "./indent-table";
import { isBeside, placeOn, type Place } from "../../ui/place-signs";

/** Where something is dropped: beside the cell of `ref`, in it, or in a group with it. `box`: that cell on screen. */
export interface TableSpot {
	ref: string;
	side: Place;
	box: Rect;
}

type Ctx = ModuleContext<object>;
/** As the Grid mode counts them, for a level never arranged by hand. */
const perRow = () => gridLookHost.look?.()?.perRow ?? 3;
const newId = () => `b-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

/** The arrangement of each card's children; `always` false for one: only where one was made by hand (rows need no other). `columns`: a level never arranged there goes in columns of so many cards. */
export function tableSplit(ctx: Ctx, canvas: CanvasLike, kidsOf: (id: string) => string[], always: (id: string) => boolean, columns: number | null = null): (id: string, kids: readonly string[]) => ModelSplit | null {
	const stored = ctx.data.root(canvas).get().tocLayouts ?? {};
	const slots = readPresets(canvas.wrapperEl.doc);
	const pen = canvas.wrapperEl.doc.createElement("canvas").getContext("2d");
	const known = new Map<string, Rgb | null>();
	const color = (c: string): Rgb | null => {
		if (known.has(c)) return known.get(c)!;
		const css = c.startsWith("#") ? c : slots[c];
		let out: Rgb | null = null;
		if (css && pen) {
			pen.fillStyle = "#000000";
			pen.fillStyle = css;
			const m = /^#(..)(..)(..)$/.exec(String(pen.fillStyle));
			if (m) out = [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255];
		}
		known.set(c, out);
		return out;
	};
	const grid = gridOf(ctx, canvas, kidsOf, color, columns);
	return (id, kids) => (always(id) || stored[id] ? grid(id, kids) : null);
}

/** The place in cell `ref` a point is over: beside it on one of `sides`; in its middle, in it or in a group with it. */
export function tableDrop(ref: string, box: Rect, x: number, y: number, sides: readonly Side[]): TableSpot {
	return { ref, side: placeOn(box, x, y, sides), box };
}

/** The children of a card now, in order. */
function childrenOf(ctx: Ctx, canvas: CanvasLike, mother: string): string[] {
	const { nodes, edges, order } = mapModel(ctx, canvas);
	return orderedChildren(nodes, edges, mother, canvasDirection(canvas) === "rtl", order).map((k) => k.id);
}

function arrangementOf(ctx: Ctx, canvas: CanvasLike, mother: string): { arr: TocArrangement; children: string[]; stored: boolean } {
	const stored = ctx.data.root(canvas).get().tocLayouts?.[mother];
	const children = childrenOf(ctx, canvas, mother);
	return { arr: normalize(stored, children, perRow()), children, stored: !!stored };
}

function write(ctx: Ctx, canvas: CanvasLike, mother: string, arr: TocArrangement): void {
	const root = ctx.data.root(canvas);
	root.set({ tocLayouts: { ...(root.get().tocLayouts ?? {}), [mother]: arr } });
}

/** The cards in group or sub-group `id`. */
export function cardsOfGroup(arr: TocArrangement, id: string): string[] {
	const block = arr.rows.flat().find((b) => b.id === id);
	const tree = block?.tree ?? findSub(arr, id)?.split;
	return tree ? cardsOf(tree) : [];
}

/** Inside the caller's undo step: cards already moved under `mother` take their place in her arrangement. */
export function tableMove(ctx: Ctx, canvas: CanvasLike, mother: string, ids: string[], spot: TableSpot | undefined, grid: boolean): void {
	const { arr, children, stored } = arrangementOf(ctx, canvas, mother);
	if (!stored && !grid && spot?.side !== "group") return;
	if (!spot || spot.side === "in" || !ids.length || ids.includes(spot.ref)) {
		if (stored) write(ctx, canvas, mother, arr);
		return;
	}
	let next = arr;
	if (spot.side === "group") {
		// A group of the two; of a card that is in one already, a sub-group there.
		const block = arr.rows.flat().find((b) => cardsOf(b.tree).includes(spot.ref));
		const alone = !block || typeof block.tree === "string";
		let ref = spot.ref;
		ids.forEach((id, i) => {
			next = moveIn(next, { kind: "card", card: id }, { kind: i || alone ? "cell" : "sub", card: ref, side: "bottom" }, children, newId());
			ref = id;
		});
		return write(ctx, canvas, mother, next);
	}
	if (!isBeside(spot.side)) return;
	// One after the other in a table that goes down: before and after, as in one that goes right (a grid's sides are its own).
	const side: Side = grid ? spot.side : spot.side === "left" ? "top" : spot.side === "right" ? "bottom" : spot.side;
	// A group's cards all together: the group moves, with its outline.
	const whole = groupsAround(arr, ids[0]!).find((g) => {
		const c = cardsOfGroup(arr, g);
		return c.length === ids.length && c.every((k) => ids.includes(k));
	});
	if (whole) {
		const moving: TocMoving = arr.rows.flat().some((b) => b.id === whole) ? { kind: "block", block: whole } : { kind: "sub", sub: whole };
		next = moveIn(arr, moving, { kind: "cell", card: spot.ref, side, stack: true }, children, newId());
	} else {
		let ref = spot.ref;
		let at: Side = side;
		for (const id of ids) {
			next = moveIn(next, { kind: "card", card: id }, { kind: "cell", card: ref, side: at, stack: true }, children, newId());
			ref = id;
			at = side === "left" || side === "right" ? "right" : "bottom";
		}
	}
	write(ctx, canvas, mother, next);
}

/** Makes these sisters a group (a sub-group, when they are in one). One undo step. */
export function groupSisters(ctx: Ctx, canvas: CanvasLike, mother: string, cards: readonly string[]): boolean {
	const { arr, children } = arrangementOf(ctx, canvas, mother);
	const next = groupCells(arr, cards, children, newId());
	if (next === arr) return false;
	mutate(ctx, canvas, () => write(ctx, canvas, mother, next));
	return true;
}

export interface GroupMenuHost {
	ctx: Ctx;
	canvas: CanvasLike;
	doc: Document;
	mother: string;
	card: string;
	/** The chosen cards that are sisters of `card` (with it). */
	cards: string[];
	colors(): ColorChoice[];
	pick(now: string | undefined, done: (hex: string) => void): void;
	select(cards: string[]): void;
	done(): void;
}

const WIDTHS = [1, 2, 3, 4, 6, 8, 12];
const LINES = ["solid", "dashed", "dotted"] as const;

/** Menu items: group the chosen cells; for each group round the card, its outline, choose it whole, undo it. */
export function groupItems(menu: Menu, h: GroupMenuHost): void {
	const t = h.ctx.t;
	if (h.cards.length > 1) menu.addItem((i) => i.setTitle(t("infiniteMap.table.group.make", { n: h.cards.length })).setIcon("group").onClick(() => groupSisters(h.ctx, h.canvas, h.mother, h.cards) && h.done()));
	const { arr } = arrangementOf(h.ctx, h.canvas, h.mother);
	const save = (next: TocArrangement) => {
		mutate(h.ctx, h.canvas, () => write(h.ctx, h.canvas, h.mother, next));
		h.done();
	};
	const around = groupsAround(arr, h.card).sort((a, b) => cardsOfGroup(arr, b).length - cardsOfGroup(arr, a).length);
	around.forEach((id, depth) =>
		addSubmenu(
			menu,
			t(depth ? "infiniteMap.table.subgroup" : "infiniteMap.table.group"),
			"box-select",
			(m) => {
				const now = styleOfGroup(arr, id) ?? {};
				const set = (patch: TocGroupStyle) => save(restyle(arr, id, patch));
				m.addItem((i) => i.setTitle(t("infiniteMap.table.group.select")).setIcon("lasso").onClick(() => h.select(cardsOfGroup(arr, id))));
				m.addItem((i) => i.setTitle(t("infiniteMap.table.group.undo")).setIcon("ungroup").onClick(() => save(ungroup(arr, id))));
				m.addSeparator();
				m.addItem((i) => i.setTitle(t("infiniteMap.table.group.width")).setIsLabel?.(true));
				for (const px of WIDTHS) m.addItem((i) => i.setTitle(t("presentation.toc.style.width", { px })).setIcon("minus").setChecked(now.width === px).onClick(() => set({ width: px })));
				m.addSeparator();
				for (const line of LINES) m.addItem((i) => i.setTitle(t(`presentation.toc.line.${line}`)).setIcon(line === "solid" ? "minus" : "ellipsis").setChecked((now.line ?? "solid") === line).onClick(() => set({ line })));
				m.addSeparator();
				m.addItem((i) => i.setTitle(t("infiniteMap.table.group.color")).setIsLabel?.(true));
				for (const c of h.colors()) if (c.css) swatchItem(m, c.title, c.css, now.color === c.value, () => set({ color: c.value, colorSet: true }));
				m.addItem((i) => i.setTitle(t("presentation.toc.style.pick")).setIcon("pipette").onClick(() => h.pick(now.color, (hex) => set({ color: hex, colorSet: true }))));
			},
			h.doc,
		),
	);
}
