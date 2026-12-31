/**
 * Children of a card as a grid in the column view: the Grid mode's own grid (toc.ts), laid over the place its
 * level has among the columns. Its arrangement, groups, drags, shared cells and menus are the Grid mode's;
 * here are only its place, its size on screen and what a tap does.
 */
import type { App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { gridOptionsHost } from "./api";
import type { Box, View } from "./column-layout";
import { TocView, type TocOptions } from "./toc";

/** Cards a column in a level never arranged by hand. */
export const PER_COLUMN = 3;

/**
 * How the column view builds its levels (30 Dec 18:42). "line": every level in a line, a grid only by the
 * sign. "last": the last level is always a grid, the ones before it in a line. "next": and beside that grid
 * its cards that have children. "names" is an extra to try: the names of each card's children in its cell.
 */
export const COLUMN_WAYS = ["line", "last", "next", "names"] as const;
export type ColumnWay = (typeof COLUMN_WAYS)[number];
/** The extras, not asked for: offered apart. */
export const EXTRA_WAYS: readonly ColumnWay[] = ["names"];
export const WAY_ICONS: Record<ColumnWay, string> = { line: "columns-3", last: "layout-grid", next: "between-vertical-start", names: "list-tree" };

/** Lines of three, beside a grid: as tall (or as wide) as a grid never arranged. */
export function threes(ids: readonly string[]): string[][] {
	const out: string[][] = [];
	for (let i = 0; i < ids.length; i += PER_COLUMN) out.push(ids.slice(i, i + PER_COLUMN));
	return out;
}

export interface ColumnGridsHost {
	page(mother: string): string;
	/** Screen px per px of the columns. */
	zoom(): number;
	options(): { width: number; fontSize: number; actualSize: boolean; cells: boolean };
	/** A grid drew again: its size may have changed. */
	drawn(): void;
	pan(dx: number, dy: number): void;
	/** A press on a grid's title. */
	title(evt: PointerEvent, mother: string): void;
	cell(cell: HTMLElement, card: HTMLElement, id: string, filled: Promise<void> | null): void;
	/** A tap or double tap on a card, or a tap beside the cards (""). */
	tap(id: string, twice: boolean): void;
	/** The bar's buttons changed (a tool of the grid turned on or off). */
	tools(): void;
}

export class ColumnGrids {
	private readonly layer: HTMLElement;
	private readonly views = new Map<string, TocView>();
	private readonly at = new Map<string, Box>();
	private readonly watcher: ResizeObserver;
	private dividing = false;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		parent: HTMLElement,
		private readonly host: ColumnGridsHost,
	) {
		this.layer = parent.createDiv({ cls: "opc-columns-grids" });
		// Late images and fonts change a grid's size.
		this.watcher = new ResizeObserver(() => this.host.drawn());
	}

	any(): boolean {
		return this.views.size > 0;
	}

	/** Exactly these grids, by mother: the ones there stay (drawn again), the others go. */
	show(mothers: readonly string[]): void {
		for (const [id, v] of [...this.views])
			if (!mothers.includes(id)) {
				this.watcher.unobserve(v.sheetElement());
				v.destroy();
				this.views.delete(id);
				this.at.delete(id);
			}
		for (const id of mothers) {
			const v = this.views.get(id);
			if (!v) this.make(id);
			else if (!v.isEditing()) v.refresh();
		}
		if (!mothers.length) this.dividing = false;
		this.layer.toggleClass("is-boxed", !this.host.options().cells);
	}

	private make(id: string): void {
		const view = new TocView(
			this.app,
			this.ctx,
			this.canvas,
			() => this.options(),
			(patch) => {
				if (patch.palette) gridOptionsHost.set?.({ palette: patch.palette });
			},
			() => undefined,
			{ page: this.host.page(id), parent: id },
			"zoom",
			{
				parent: this.layer,
				scale: () => this.host.zoom(),
				depth: () => 0,
				drawn: () => this.host.drawn(),
				pan: (dx, dy) => this.host.pan(dx, dy),
				pressed: () => undefined,
				grab: (e) => this.host.title(e, id),
				lasso: () => undefined,
				head: () => undefined,
				cell: (el, card, _children, filled) => {
					const face = el.querySelector<HTMLElement>(":scope > .opc-columns-card");
					if (face) this.host.cell(el, face, card, filled);
				},
				tap: (card, twice) => this.host.tap(card, twice),
				select: () => undefined,
				divide: () => {
					this.dividing = !this.dividing;
					for (const v of this.views.values()) v.setDividing(this.dividing);
					this.host.tools();
				},
			},
		);
		view.element().dataset.grid = id;
		view.paneAt = (x, y, from) =>
			[...this.views.values()].find((v) => {
				const r = v.element().getBoundingClientRect();
				return v !== from && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
			}) ?? null;
		this.views.set(id, view);
		this.watcher.observe(view.sheetElement());
	}

	/** The look of the grid with infinite zoom (its lines, groups, shared cells), the sizes of the columns. */
	private options(): TocOptions {
		const base = gridOptionsHost.get!();
		const o = this.host.options();
		return {
			...base,
			mode: "free",
			perRow: PER_COLUMN,
			cellWidth: o.width,
			fontSize: o.fontSize,
			lassoMenu: false,
			rememberView: false,
			cascade: false,
			cascadeAll: false,
			frame: { ...base.frame, padding: 0, minWidth: 0 },
			zoomGrid: { groupLook: "frames", paint: "fill", ...base.zoomGrid, actualSize: o.actualSize, table: true, clear: false, reveal: "zoom", subSize: "real", order: "columns", per: PER_COLUMN, tap: false, tapIn: false },
		};
	}

	element(mother: string): HTMLElement | null {
		return this.views.get(mother)?.element() ?? null;
	}

	holds(el: Node): boolean {
		return this.layer.contains(el);
	}

	/** A card or group is being dragged in one of them. */
	dragging(): boolean {
		return [...this.views.values()].some((v) => v.element().hasClass("is-dragging-cell"));
	}

	/** The place kept for a grid among the columns, as large as the grid. */
	size(mother: string, holder: HTMLElement): void {
		const s = this.views.get(mother)?.size();
		if (s) holder.setCssStyles({ width: `${s.w}px`, height: `${s.h}px` });
	}

	/** Where a part of a grid is in it (px of the grid). */
	boxOf(mother: string, el: HTMLElement): Box | null {
		const root = this.views.get(mother)?.sheetElement();
		if (!root?.contains(el)) return null;
		const k = this.host.zoom() || 1;
		const a = root.getBoundingClientRect();
		const r = el.getBoundingClientRect();
		return { x: (r.left - a.left) / k, y: (r.top - a.top) / k, w: r.width / k, h: r.height / k };
	}

	/** Where the levels put a grid. */
	put(mother: string, at: Box): void {
		this.at.set(mother, at);
	}

	/** The grids follow the view: their place, and their size on screen. */
	place(view: View): void {
		for (const [id, v] of this.views) {
			const at = this.at.get(id);
			if (!at) continue;
			const el = v.element();
			// A grid just made appears in its place; only then it glides with the levels.
			const fresh = !el.style.transform;
			if (fresh) el.style.transition = "none";
			el.style.transform = `translate(${view.x + at.x * view.zoom}px, ${view.y + at.y * view.zoom}px)`;
			v.rescale();
			if (fresh) {
				el.getBoundingClientRect();
				el.style.transition = "";
			}
		}
	}

	letGo(): void {
		for (const v of this.views.values()) v.letGo();
	}

	/** The grid's own buttons (undo, bars, lines, lock); the columns have their own "+" and lasso. */
	toolsInto(bar: HTMLElement): void {
		const view = [...this.views.values()].pop();
		if (!view) return;
		view.toolsInto(bar.createDiv({ cls: "opc-columns-gridtools" }));
		for (const b of Array.from(bar.querySelectorAll(".opc-columns-gridtools > :is(.opc-toc-add, .opc-toc-select, .opc-toc-picked)"))) b.remove();
	}

	destroy(): void {
		this.watcher.disconnect();
		for (const v of this.views.values()) v.destroy();
		this.views.clear();
		this.layer.remove();
	}
}
