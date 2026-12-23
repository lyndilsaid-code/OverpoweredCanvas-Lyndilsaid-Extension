/**
 * Grid pages (23 Dec spec, session 14): a map laid out as grids on sheets (or one endless page).
 * Each card with children is a grid: its text as the title, its children as cells, arranged as
 * the grid view arranges that level (the same stored arrangement, so arranging it in the grid
 * shows here). It starts with the first grid; a cell whose children have no grid yet has an
 * indicator: drag it where the child grid should go (or tap it for a place beside its mother).
 * Grids move freely by their title; pushed past a sheet's edge they start the next sheet and
 * are joined by page links instead of a connector. A child grid can be taken into its mother's
 * grid (shown under its cell, as a sub-group), which brings up indicators for its own cells.
 * Text size and border are inherited from the mother grid unless a grid has its own.
 */
import { Component, Menu, setIcon, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import { logTrace } from "../../core/log";
import { SCHEMA_KEY, type GridPlace, type TocArrangement, type TocTree } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { canvasDirection, mutate } from "../shared";
import { CardFaces } from "../presentation/card-face";
import { mapModel } from "../presentation/map-model";
import { orderedChildren } from "../presentation/walk";
import { isSep, normalize } from "../presentation/toc-layout";
import { gridLookHost, gridOpenHost } from "../presentation/api";
import { A4, lookOf, placeNear, sheetAt, sheetCount, sheetTop, snap, type Box, type GridMode } from "./layout";

export interface GridPagesOptions {
	/** Text size of grids with no size of their own (px). */
	font: number;
	/** Border of grids with none of their own (px). */
	border: number;
	/** Width of a cell (px). */
	cellWidth: number;
}

type Places = Record<string, GridPlace>;

const ZOOM_MIN = 0.2;
const ZOOM_MAX = 3;
const DRAG_PX = 6;

export class GridPagesView {
	readonly el: HTMLElement;
	private scroller!: HTMLElement;
	private world!: HTMLElement;
	private owner = new Component();
	private faces: CardFaces;
	private zoom = 1;
	private destroyed = false;
	private gen = 0;
	private kids: (id: string) => string[] = () => [];
	private mother = new Map<string, string>();
	private tops: string[] = [];
	private touches = new Map<number, { x: number; y: number }>();
	private pinch: { d: number; z: number } | null = null;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		readonly canvas: CanvasLike,
		private readonly options: () => GridPagesOptions,
		private readonly onClose: (reopen: boolean) => void,
		private readonly start: string | null,
	) {
		this.faces = new CardFaces(app, ctx, canvas);
		this.owner.load();
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-gp", attr: { dir: "ltr", tabindex: "-1" } });
		this.el.addEventListener("keydown", (e) => {
			if (e.key === "Escape") {
				e.preventDefault();
				this.close();
			}
		});
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		void this.render();
		this.el.focus({ preventScroll: true });
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.owner.unload();
		this.el.remove();
	}

	close(reopen = false): void {
		this.destroy();
		this.onClose(reopen);
	}

	private t(key: I18nKey, vars?: Record<string, string>): string {
		return this.ctx.t(key, vars);
	}

	// ---------- data ----------

	private stored(): { mode: GridMode; grids: Places } {
		const g = (this.ctx.data.root(this.canvas).get() as { gridPages?: { mode?: GridMode; grids: Places } }).gridPages;
		return { mode: g?.mode ?? "sheets", grids: { ...(g?.grids ?? {}) } };
	}

	private save(next: { mode: GridMode; grids: Places }): void {
		mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ gridPages: next } as never));
		void this.render();
	}

	private setPlace(id: string, patch: Partial<GridPlace> | null): void {
		const s = this.stored();
		if (patch === null) delete s.grids[id];
		else s.grids[id] = { ...(s.grids[id] ?? { x: A4.margin, y: A4.margin }), ...patch };
		logTrace("grid pages:", id, patch === null ? "removed" : JSON.stringify(patch));
		this.save(s);
	}

	private readTree(): void {
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const cache = new Map<string, string[]>();
		this.kids = (id) => {
			let k = cache.get(id);
			if (!k) cache.set(id, (k = orderedChildren(nodes, edges, id, rtl, order).map((n) => n.id)));
			return k;
		};
		this.mother.clear();
		for (const e of edges) if (!this.mother.has(e.to)) this.mother.set(e.to, e.from);
		const roots = [...nodes.values()].filter((n) => !edges.some((e) => e.to === n.id)).sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
		const start = this.start && nodes.has(this.start) ? [this.start] : roots;
		this.tops = start.filter((id) => this.kids(id).length);
	}

	/** The grid's cells, arranged as the grid view arranges that level. */
	private arrangement(id: string): TocArrangement {
		const root = this.ctx.data.root(this.canvas).get() as { tocLayouts?: Record<string, TocArrangement> };
		const perRow = gridLookHost.look?.()?.perRow ?? 3;
		return normalize(root.tocLayouts?.[id], this.kids(id), perRow);
	}

	private node(id: string): CanvasNodeLike | undefined {
		return this.canvas.nodes.get(id);
	}

	/** Grids shown on the page: the first ones, and every grid placed under one shown. */
	private shown(places: Places): string[] {
		const out: string[] = [];
		const seen = new Set<string>();
		const visit = (id: string) => {
			if (seen.has(id)) return;
			seen.add(id);
			out.push(id);
			for (const k of this.kids(id)) if (this.kids(k).length && places[k]) visit(k);
		};
		for (const t of this.tops) visit(t);
		return out;
	}

	// ---------- drawing ----------

	private button(parent: HTMLElement, cls: string, icon: string, label: string, run: (b: HTMLElement) => void, active = false): HTMLElement {
		const b = parent.createEl("button", { cls: `clickable-icon opc-gp-${cls}`, attr: { "aria-label": label } });
		setIcon(b, icon);
		b.toggleClass("is-active", active);
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			run(b);
		});
		return b;
	}

	async render(): Promise<void> {
		if (this.destroyed) return;
		const gen = ++this.gen;
		const keepTop = this.scroller?.scrollTop ?? 0;
		const keepLeft = this.scroller?.scrollLeft ?? 0;
		this.owner.unload();
		this.owner = new Component();
		this.owner.load();
		this.el.empty();
		this.readTree();
		const { mode, grids } = this.stored();
		const o = this.options();
		this.renderBar(mode, grids);
		this.scroller = this.el.createDiv({ cls: "opc-gp-scroll" });
		this.scroller.addEventListener("pointerdown", this.onPinchDown);
		this.scroller.addEventListener("pointermove", this.onPinchMove);
		this.scroller.addEventListener("pointerup", this.onPinchUp);
		this.scroller.addEventListener("pointercancel", this.onPinchUp);
		const sizer = this.scroller.createDiv({ cls: "opc-gp-sizer" });
		this.world = sizer.createDiv({ cls: "opc-gp-world" });
		this.world.toggleClass("is-endless", mode === "endless");
		const sheetsEl = this.world.createDiv({ cls: "opc-gp-sheets" });
		const svg = this.el.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.classList.add("opc-gp-lines");
		this.world.appendChild(svg);
		const layer = this.world.createDiv({ cls: "opc-gp-layer" });
		const pending: Promise<void>[] = [];
		const ids = this.shown(grids);
		if (!ids.length) this.world.createDiv({ cls: "opc-gp-empty", text: this.t("gridPages.empty") });
		// The first grids with no place yet: stacked at the top of the first sheet.
		let nextY = A4.margin;
		const outer = ids.filter((id) => !(grids[id]?.inside && this.mother.has(id) && ids.includes(this.mother.get(id)!)));
		for (const id of outer) {
			const place = grids[id] ?? { x: A4.margin, y: nextY };
			const el = this.gridEl(layer, id, grids, ids, pending, o);
			el.style.left = `${place.x}px`;
			el.style.top = `${place.y}px`;
			if (!grids[id]) {
				el.addClass("is-unplaced");
				nextY += 400;
			}
		}
		await Promise.all(pending);
		if (gen !== this.gen || this.destroyed) return;
		// Measured: the sheets, the world's size, connectors and page links.
		const boxes = new Map<string, Box>();
		for (const el of Array.from(layer.querySelectorAll<HTMLElement>(":scope > .opc-gp-grid"))) boxes.set(el.dataset.id!, { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
		const count = sheetCount([...boxes.values()], mode);
		let wide = mode === "endless" ? 0 : A4.w;
		let tall = mode === "endless" ? 0 : sheetTop(count) - A4.gap;
		for (const b of boxes.values()) {
			wide = Math.max(wide, b.x + b.w + A4.margin);
			tall = Math.max(tall, b.y + b.h + A4.margin);
		}
		if (mode === "sheets")
			for (let k = 0; k < count; k++) {
				const sh = sheetsEl.createDiv({ cls: "opc-gp-sheet" });
				sh.setCssStyles({ top: `${sheetTop(k)}px`, width: `${A4.w}px`, height: `${A4.h}px` });
				sh.createDiv({ cls: "opc-gp-sheet-n", text: String(k + 1) });
			}
		this.world.setCssStyles({ width: `${wide}px`, height: `${tall}px` });
		svg.setAttribute("width", String(wide));
		svg.setAttribute("height", String(tall));
		this.drawLinks(svg, layer, boxes, mode);
		this.applyZoom();
		this.scroller.scrollTop = keepTop;
		this.scroller.scrollLeft = keepLeft;
	}

	private renderBar(mode: GridMode, grids: Places): void {
		const bar = this.el.createDiv({ cls: "opc-gp-bar" });
		bar.createSpan({ cls: "opc-gp-title", text: this.t("gridPages.title") });
		const tools = bar.createDiv({ cls: "opc-gp-tools" });
		this.button(tools, "mode", mode === "sheets" ? "file-text" : "infinity", this.t(mode === "sheets" ? "gridPages.toEndless" : "gridPages.toSheets"), () => this.setMode(mode === "sheets" ? "endless" : "sheets"));
		this.button(tools, "place-all", "layout-dashboard", this.t("gridPages.placeAll"), () => this.placeAll());
		this.button(tools, "restart", "eraser", this.t("gridPages.restart"), () => this.save({ mode, grids: {} }), !Object.keys(grids).length);
		this.button(tools, "zoom-out", "zoom-out", this.t("gridPages.zoomOut"), () => this.zoomBy(1 / 1.25));
		this.button(tools, "zoom-in", "zoom-in", this.t("gridPages.zoomIn"), () => this.zoomBy(1.25));
		this.button(tools, "close", "x", this.t("gridPages.close"), () => this.close());
	}

	/** On sheets or on one endless page: the grids keep their place on the page (moved off an edge on sheets). */
	private setMode(mode: GridMode): void {
		const s = this.stored();
		if (mode === "sheets")
			for (const [id, p] of Object.entries(s.grids)) {
				if (p.inside) continue;
				const el = this.world.querySelector<HTMLElement>(`.opc-gp-layer > .opc-gp-grid[data-id="${CSS.escape(id)}"]`);
				s.grids[id] = { ...p, ...snap({ x: p.x, y: p.y, w: el?.offsetWidth ?? 200, h: el?.offsetHeight ?? 100 }, "sheets") };
			}
		this.save({ ...s, mode });
	}

	/** One grid: a title bar (drag it), its cells as the grid arranges them, nested grids inside cells. */
	private gridEl(parent: HTMLElement, id: string, grids: Places, ids: string[], pending: Promise<void>[], o: GridPagesOptions, nested = false): HTMLElement {
		const look = lookOf(id, (x) => (grids[x]?.inside || ids.includes(this.mother.get(x) ?? "") ? this.mother.get(x) : undefined), grids, { font: o.font, border: o.border });
		const el = parent.createDiv({ cls: `opc-gp-grid${nested ? " is-nested" : ""}`, attr: { "data-id": id } });
		el.style.setProperty("--opc-gp-font", `${look.font}px`);
		el.style.setProperty("--opc-gp-border", `${look.border}px`);
		el.style.setProperty("--opc-gp-cell", `${o.cellWidth}px`);
		const head = el.createDiv({ cls: "opc-gp-head" });
		const n = this.node(id);
		if (n) {
			const face = head.createDiv({ cls: "opc-columns-card opc-gp-face is-title", attr: { dir: "auto", "data-id": id } });
			const f = this.faces.fill(face, n, { actual: false, font: look.font, canvasFont: this.faces.canvasFontSize() }, this.owner);
			this.faces.tintBackground(face);
			if (f) pending.push(f);
		}
		const tools = head.createDiv({ cls: "opc-gp-head-tools" });
		const hasMother = this.mother.has(id) && ids.includes(this.mother.get(id)!);
		if (nested) this.button(tools, "out", "log-out", this.t("gridPages.out"), () => this.takeOut(id));
		else if (hasMother) this.button(tools, "into", "log-in", this.t("gridPages.into"), () => this.setPlace(id, { inside: true }));
		this.button(tools, "arrange", "layout-grid", this.t("gridPages.arrange"), () => this.arrangeInGrid(id));
		this.button(tools, "look", "type", this.t("gridPages.look"), (b) => this.lookMenu(b, id, look));
		if (hasMother && !nested) this.button(tools, "remove", "x", this.t("gridPages.remove"), () => this.setPlace(id, null));
		if (!nested) head.addEventListener("pointerdown", (e) => this.dragGrid(e, el, id));
		const body = el.createDiv({ cls: "opc-gp-body" });
		for (const row of this.arrangement(id).rows) {
			const r = body.createDiv({ cls: "opc-gp-row" });
			for (const block of row) this.treeEl(r, block.tree, grids, ids, pending, o);
		}
		return el;
	}

	private treeEl(parent: HTMLElement, tree: TocTree, grids: Places, ids: string[], pending: Promise<void>[], o: GridPagesOptions): void {
		if (typeof tree !== "string") {
			const box = parent.createDiv({ cls: `opc-gp-split is-${tree.dir}${tree.group ? " is-group" : ""}` });
			for (const t of tree.items) this.treeEl(box, t, grids, ids, pending, o);
			return;
		}
		if (isSep(tree)) return;
		const n = this.node(tree);
		if (!n) return;
		const cell = parent.createDiv({ cls: "opc-gp-cell", attr: { "data-id": tree } });
		const face = cell.createDiv({ cls: "opc-columns-card opc-gp-face", attr: { dir: "auto", "data-id": tree } });
		const f = this.faces.fill(face, n, { actual: false, font: this.options().font, canvasFont: this.faces.canvasFontSize() }, this.owner);
		this.faces.tintBackground(face);
		if (f) pending.push(f);
		if (!this.kids(tree).length) return;
		cell.addClass("has-kids");
		const place = grids[tree];
		if (place?.inside) {
			// Taken into its mother's grid: shown under its cell, as a sub-group.
			cell.addClass("has-inside");
			this.gridEl(cell, tree, grids, [...ids, tree], pending, o, true);
		} else if (!place) {
			const dot = cell.createDiv({ cls: "opc-gp-dot", attr: { "data-id": tree, "aria-label": this.t("gridPages.dot") } });
			setIcon(dot, "arrow-right");
			dot.addEventListener("pointerdown", (e) => this.dragDot(e, tree));
		}
	}

	/** Connectors from a cell to its child grid (on the same sheet), else page links at both ends. */
	private drawLinks(svg: SVGSVGElement, layer: HTMLElement, boxes: Map<string, Box>, mode: GridMode): void {
		const wr = this.world.getBoundingClientRect();
		const z = this.zoom || 1;
		const at = (el: Element) => {
			const r = el.getBoundingClientRect();
			return { x: (r.left - wr.left) / z, y: (r.top - wr.top) / z, w: r.width / z, h: r.height / z };
		};
		for (const [id, child] of boxes) {
			const m = this.mother.get(id);
			const cell = m ? layer.querySelector<HTMLElement>(`.opc-gp-grid[data-id="${CSS.escape(m)}"] .opc-gp-cell[data-id="${CSS.escape(id)}"]`) : null;
			if (!cell) continue;
			const c = at(cell);
			const from = { x: c.x + c.w, y: c.y + c.h / 2 };
			const to = { x: child.x, y: child.y + 18 };
			if (mode === "sheets" && sheetAt(from.y, mode) !== sheetAt(to.y, mode)) {
				// Another sheet: a link at each end (a tap goes to the other end).
				const pa = sheetAt(to.y, mode) + 1;
				const pb = sheetAt(from.y, mode) + 1;
				const out = cell.createDiv({ cls: "opc-gp-link is-out", text: `→ ${this.t("gridPages.page", { n: String(pa) })}`, attr: { "data-to": id } });
				out.addEventListener("pointerdown", (e) => e.stopPropagation());
				out.addEventListener("click", () => this.scrollToGrid(id));
				const head = layer.querySelector<HTMLElement>(`:scope > .opc-gp-grid[data-id="${CSS.escape(id)}"] .opc-gp-head`);
				const back = head?.createDiv({ cls: "opc-gp-link is-back", text: `← ${this.t("gridPages.page", { n: String(pb) })}`, attr: { "data-to": m! } });
				back?.addEventListener("pointerdown", (e) => e.stopPropagation());
				back?.addEventListener("click", () => this.scrollToGrid(m!));
				continue;
			}
			const p = this.el.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path");
			const dx = Math.max(24, (to.x - from.x) / 2);
			p.setAttribute("d", `M${from.x} ${from.y} C${from.x + dx} ${from.y} ${to.x - dx} ${to.y} ${to.x} ${to.y}`);
			p.classList.add("opc-gp-line");
			p.dataset.to = id;
			svg.appendChild(p);
		}
	}

	private scrollToGrid(id: string): void {
		const el = this.world.querySelector<HTMLElement>(`.opc-gp-grid[data-id="${CSS.escape(id)}"]`);
		if (!el) return;
		this.scroller.scrollTo({ top: Math.max(0, el.offsetTop * this.zoom - 40), left: Math.max(0, el.offsetLeft * this.zoom - 40), behavior: "smooth" });
		el.addClass("is-flash");
		window.setTimeout(() => el.removeClass("is-flash"), 900);
	}

	private lookMenu(b: HTMLElement, id: string, look: { font: number; border: number }): void {
		const m = new Menu();
		const own = this.stored().grids[id];
		m.addItem((i) => i.setTitle(`${this.t("gridPages.font")}: ${look.font}px  +`).setIcon("plus").onClick(() => this.setPlace(id, { ...(own ?? this.placeOf(id)), font: Math.min(72, look.font + 2) })));
		m.addItem((i) => i.setTitle(`${this.t("gridPages.font")}: ${look.font}px  −`).setIcon("minus").onClick(() => this.setPlace(id, { ...(own ?? this.placeOf(id)), font: Math.max(6, look.font - 2) })));
		m.addItem((i) => i.setTitle(`${this.t("gridPages.border")}: ${look.border}px  +`).setIcon("plus").onClick(() => this.setPlace(id, { ...(own ?? this.placeOf(id)), border: Math.min(12, look.border + 1) })));
		m.addItem((i) => i.setTitle(`${this.t("gridPages.border")}: ${look.border}px  −`).setIcon("minus").onClick(() => this.setPlace(id, { ...(own ?? this.placeOf(id)), border: Math.max(0, look.border - 1) })));
		if (own && (own.font !== undefined || own.border !== undefined))
			m.addItem((i) => i.setTitle(this.t("gridPages.lookInherit")).setIcon("rotate-ccw").onClick(() => {
				const st = this.stored();
				const { font: _f, border: _b, ...rest } = own;
				st.grids[id] = rest;
				this.save(st);
			}));
		const r = b.getBoundingClientRect();
		m.showAtPosition({ x: r.left, y: r.bottom });
	}

	/** Where a grid is now on the page (also one with no place stored yet). */
	private placeOf(id: string): GridPlace {
		const el = this.world.querySelector<HTMLElement>(`.opc-gp-layer > .opc-gp-grid[data-id="${CSS.escape(id)}"]`);
		return { x: el?.offsetLeft ?? A4.margin, y: el?.offsetTop ?? A4.margin };
	}

	/** Out of the mother's grid: back where it was before (or beside its mother). */
	private takeOut(id: string): void {
		const s = this.stored();
		const p = s.grids[id];
		if (!p) return;
		const { inside: _i, ...rest } = p;
		s.grids[id] = rest;
		this.save(s);
	}

	/** The grid view at this level (its arrangement, groups and columns are what this page shows). */
	private arrangeInGrid(id: string): void {
		const n = this.node(id);
		if (!n || !gridOpenHost.open) return;
		this.close(true);
		gridOpenHost.open(this.canvas, n);
	}

	/** Places every child grid that has none, each beside its mother (breadth first). */
	placeAll(): void {
		const s = this.stored();
		const boxes: Box[] = [];
		const sizeOf = (id: string) => ({ w: Math.min(A4.w - 2 * A4.margin, 40 + Math.min(this.kids(id).length, gridLookHost.look?.()?.perRow ?? 3) * this.options().cellWidth), h: 60 + Math.ceil(this.kids(id).length / (gridLookHost.look?.()?.perRow ?? 3)) * 70 });
		const queue = [...this.tops];
		const boxOf = new Map<string, Box>();
		let y = A4.margin;
		for (const t of this.tops) {
			const el = this.world.querySelector<HTMLElement>(`.opc-gp-layer > .opc-gp-grid[data-id="${CSS.escape(t)}"]`);
			const p = s.grids[t] ?? { x: A4.margin, y };
			s.grids[t] = { ...p };
			const b = { x: p.x, y: p.y, w: el?.offsetWidth ?? sizeOf(t).w, h: el?.offsetHeight ?? sizeOf(t).h };
			boxOf.set(t, b);
			boxes.push(b);
			y = b.y + b.h + 40;
		}
		while (queue.length) {
			const id = queue.shift()!;
			for (const k of this.kids(id)) {
				if (!this.kids(k).length) continue;
				queue.push(k);
				const el = this.world.querySelector<HTMLElement>(`.opc-gp-layer > .opc-gp-grid[data-id="${CSS.escape(k)}"]`);
				if (s.grids[k]) {
					const p = s.grids[k];
					if (!p.inside) {
						const b = { x: p.x, y: p.y, w: el?.offsetWidth ?? sizeOf(k).w, h: el?.offsetHeight ?? sizeOf(k).h };
						boxOf.set(k, b);
						boxes.push(b);
					}
					continue;
				}
				const mb = boxOf.get(id);
				if (!mb) continue;
				const size = sizeOf(k);
				const at = placeNear(mb, size, boxes, this.stored().mode);
				s.grids[k] = at;
				const b = { ...at, ...size };
				boxOf.set(k, b);
				boxes.push(b);
			}
		}
		this.save(s);
	}

	// ---------- pointer ----------

	private toWorld(e: PointerEvent): { x: number; y: number } {
		const r = this.world.getBoundingClientRect();
		return { x: (e.clientX - r.left) / this.zoom, y: (e.clientY - r.top) / this.zoom };
	}

	/** Drags a grid by its title; let go, it keeps its place (on sheets, inside one sheet). */
	private dragGrid(e: PointerEvent, el: HTMLElement, id: string): void {
		if (e.button > 0 || this.touches.size > 1) return;
		e.stopPropagation();
		const start = this.toWorld(e);
		const x0 = el.offsetLeft;
		const y0 = el.offsetTop;
		let moved = false;
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			const p = this.toWorld(ev);
			if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * this.zoom < DRAG_PX) return;
			moved = true;
			el.addClass("is-dragging");
			el.style.left = `${x0 + p.x - start.x}px`;
			el.style.top = `${y0 + p.y - start.y}px`;
		};
		const up = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", up, true);
			if (!moved) return;
			const at = snap({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }, this.stored().mode);
			this.setPlace(id, at);
		};
		const win = this.el.ownerDocument.defaultView!;
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", up, true);
		win.addEventListener("pointercancel", up, true);
	}

	/** An indicator: dragged, the child grid goes where it is let go; tapped, beside its mother. */
	private dragDot(e: PointerEvent, id: string): void {
		e.stopPropagation();
		e.preventDefault();
		const start = this.toWorld(e);
		let ghost: HTMLElement | null = null;
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			const p = this.toWorld(ev);
			if (!ghost && Math.hypot(p.x - start.x, p.y - start.y) * this.zoom < DRAG_PX) return;
			ghost ??= this.world.createDiv({ cls: "opc-gp-ghost", text: this.title(id) });
			ghost.style.left = `${p.x}px`;
			ghost.style.top = `${p.y}px`;
		};
		const up = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", up, true);
			const size = { w: 40 + Math.min(this.kids(id).length, gridLookHost.look?.()?.perRow ?? 3) * this.options().cellWidth, h: 140 };
			const mode = this.stored().mode;
			if (ghost) {
				const p = this.toWorld(ev);
				ghost.remove();
				this.setPlace(id, snap({ x: p.x, y: p.y, ...size }, mode));
				return;
			}
			const m = this.mother.get(id);
			const mel = m ? this.world.querySelector<HTMLElement>(`.opc-gp-layer > .opc-gp-grid[data-id="${CSS.escape(m)}"]`) ?? this.world.querySelector<HTMLElement>(`.opc-gp-grid[data-id="${CSS.escape(m)}"]`)?.closest<HTMLElement>(".opc-gp-layer > .opc-gp-grid") : null;
			const taken = Array.from(this.world.querySelectorAll<HTMLElement>(".opc-gp-layer > .opc-gp-grid")).map((g) => ({ x: g.offsetLeft, y: g.offsetTop, w: g.offsetWidth, h: g.offsetHeight }));
			const mb = mel ? { x: mel.offsetLeft, y: mel.offsetTop, w: mel.offsetWidth, h: mel.offsetHeight } : { x: A4.margin, y: A4.margin, w: 0, h: 0 };
			this.setPlace(id, placeNear(mb, size, taken, mode));
		};
		const win = this.el.ownerDocument.defaultView!;
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", up, true);
		win.addEventListener("pointercancel", up, true);
	}

	private title(id: string): string {
		const n = this.node(id);
		const text = (n?.getData() as { text?: string } | undefined)?.text ?? "";
		return text.replace(/[#*_=[\]]/g, "").trim().slice(0, 40) || "…";
	}

	private applyZoom(): void {
		const w = this.world.offsetWidth;
		const h = this.world.offsetHeight;
		this.world.style.transform = `scale(${this.zoom})`;
		const sizer = this.world.parentElement;
		sizer?.setCssStyles({ width: `${w * this.zoom}px`, height: `${h * this.zoom}px` });
	}

	private zoomBy(f: number): void {
		this.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom * f));
		this.applyZoom();
	}

	private readonly onWheel = (e: WheelEvent): void => {
		if (!(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		this.zoomBy(Math.exp(-e.deltaY / 300));
	};

	private readonly onPinchDown = (e: PointerEvent): void => {
		if (e.pointerType !== "touch") return;
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.touches.size === 2) {
			const [a, b] = [...this.touches.values()];
			this.pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), z: this.zoom };
		}
	};

	private readonly onPinchMove = (e: PointerEvent): void => {
		if (!this.touches.has(e.pointerId)) return;
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (!this.pinch || this.touches.size < 2) return;
		const [a, b] = [...this.touches.values()];
		this.zoom = this.pinch.z;
		this.zoomBy(Math.hypot(a!.x - b!.x, a!.y - b!.y) / Math.max(1, this.pinch.d));
	};

	private readonly onPinchUp = (e: PointerEvent): void => {
		this.touches.delete(e.pointerId);
		if (this.touches.size < 2) this.pinch = null;
	};
}

/** For the tutorial: whether a card's grid has a place on the grid pages of this canvas. */
export function gridPlaced(raw: Record<string, unknown>, id: string): boolean {
	const root = raw[SCHEMA_KEY] as { gridPages?: { grids?: Record<string, unknown> } } | undefined;
	return !!root?.gridPages?.grids?.[id];
}
