/**
 * The drawing-mode toolbar: one row, from what changes most to what changes least. First the pens
 * (tap = write with it, tap again = everything about that pen in one panel: type, color, width,
 * how the width behaves with the zoom, stroke), then what is not a pen (eraser, lasso, lines),
 * then the view, then the rest. A button with a corner mark opens its panel when tapped again.
 * Every item can be shown, hidden and moved (More options → Customize the bar).
 */
import { formatLength } from "./ruler-geometry";
import { grainAreas } from "../../geometry/grain";
import { GrainSvg } from "./grain";
import { Modal, setIcon, setTooltip, type App } from "obsidian";
import type { I18nKey, Translate } from "../../i18n";
import { strokePath } from "../../geometry/ink";
import { joinTopLane, LANE_RANK } from "../../ui/top-lane";
import type { LassoItem } from "./lasso-menu";

export type InkTool = "select" | "pen" | "fountain" | "ballpoint" | "pencil" | "marker" | "highlighter" | "eraser" | "line" | "arrow";
export const PEN_TOOLS = ["pen", "fountain", "ballpoint", "pencil", "marker", "highlighter"] as const;
export type PenTool = (typeof PEN_TOOLS)[number];

/** The default ink: near-black, drawn light in dark themes (see styles.css). */
export const INK_DEFAULT = "#1e1e1e";
export const PALETTE = [INK_DEFAULT, "#e03131", "#f08c00", "#ffd43b", "#2f9e44", "#1971c2", "#7048e8", "#ffffff"];

/** A saved pen: tool, color, width and pressure sensitivity, picked with one tap. */
export interface PenPreset {
	tool: PenTool;
	color: string;
	size: number;
	pressure: boolean;
	/** 0–1; absent (pens saved before it was a pen's own): the smoothing in use stays. */
	smoothing?: number;
	/** 0–1; absent: the tool's own. */
	opacity?: number;
	dash?: "dash" | "dot";
}

/** Most pens the rack holds. */
export const MAX_PENS = 16;

export interface DrawingSettings {
	tool: InkTool;
	color: string;
	recent: string[];
	sizes: Record<PenTool, number>;
	smoothing: number;
	eraserMode: "stroke" | "partial";
	eraserSize: number;
	/** Palm navigation: fingers and palm pan and zoom instead of drawing. */
	penOnly: boolean;
	recognize: boolean;
	holdMs: number;
	/** Strokes drawn on a card stick to it (move, copy and delete with it). */
	stickToCards: boolean;
	/** Stylus pressure changes the width; off: every stroke has one width. */
	pressure: boolean;
	/** How much the pen in use covers, 0–1; null: the tool's own. */
	opacity: number | null;
	/** The line of the pen in use: whole, dashes or dots. */
	dash: "" | "dash" | "dot";
	/** The pen rack. */
	pens: PenPreset[];
	/** New strokes join a nearby drawing; off: every stroke is its own drawing. */
	groupStrokes: boolean;
	/** The pen type the bar's pen button picks (pen, fountain, ballpoint, pencil, marker). */
	penKind: PenTool;
	/** The bar's items in the person's order (missing ones follow in their default place). */
	barOrder: string[];
	/** Items hidden from the bar; null: the default ones. */
	barHidden: string[] | null;
	/** The pen of the rack in use: what is changed about the pen is kept in it (-1: none). */
	penAt: number;
	/** Which bar the order and the hidden items were made for (see upgradeBar). */
	barVersion: number;
}

/** The pen bar's items in their default order (see PEN_BAR_GROUP). */
export const PEN_BAR_ITEMS = ["pens", "penType", "highlighter", "tool:pen", "tool:fountain", "tool:ballpoint", "tool:pencil", "tool:marker", "color", "palette", "size", "sizeSlider", "eraser", "select", "lines", "line", "arrow", "ruler", "pan", "palm", "more"] as const;
/** Hidden until shown: what the pens' own panel already holds, and the lines each on its own. */
export const PEN_BAR_HIDDEN: readonly string[] = ["penType", "highlighter", "tool:pen", "tool:fountain", "tool:ballpoint", "tool:pencil", "tool:marker", "color", "palette", "size", "sizeSlider", "line", "arrow", "palm"];
/** Pen types under the pen button. */
export const PEN_KINDS = ["pen", "fountain", "ballpoint", "pencil", "marker"] as const;

const PEN_BAR_GROUP = (id: string): string =>
	id === "pan" || id === "palm" ? "nav" : id === "more" ? "more" : ["eraser", "select", "lines", "line", "arrow", "ruler"].includes(id) ? "tools" : ["color", "palette", "size", "sizeSlider"].includes(id) ? "style" : "pens";

/** The bar's items as shown: the person's order, the others in their default place, hidden ones left out. */
export function penBarItems(s: Pick<DrawingSettings, "barOrder" | "barHidden">): string[] {
	const known = new Set<string>(PEN_BAR_ITEMS);
	const order = s.barOrder.filter((id) => known.has(id));
	for (const id of PEN_BAR_ITEMS) if (!order.includes(id)) order.splice(Math.min(order.length, PEN_BAR_ITEMS.indexOf(id)), 0, id);
	const hidden = new Set(s.barHidden ?? PEN_BAR_HIDDEN);
	return order.filter((id) => !hidden.has(id) || id === "more");
}

export const DRAWING_DEFAULTS: DrawingSettings = {
	tool: "pen",
	color: INK_DEFAULT,
	recent: [],
	sizes: { pen: 4, fountain: 4, ballpoint: 2, pencil: 3, marker: 10, highlighter: 22 },
	smoothing: 0.5,
	eraserMode: "stroke",
	eraserSize: 24,
	penOnly: false,
	recognize: true,
	holdMs: 600,
	stickToCards: true,
	pressure: true,
	opacity: null,
	dash: "",
	pens: [
		{ tool: "pen", color: INK_DEFAULT, size: 4, pressure: true },
		{ tool: "pen", color: "#1971c2", size: 2, pressure: true },
		{ tool: "marker", color: "#e03131", size: 10, pressure: false },
		{ tool: "highlighter", color: "#ffd43b", size: 22, pressure: false },
	],
	groupStrokes: false,
	penKind: "pen",
	barOrder: [],
	barHidden: null,
	penAt: 0,
	barVersion: 2,
};

const samePen = (a: PenPreset, b: PenPreset) => a.tool === b.tool && a.color === b.color && a.size === b.size && a.pressure === b.pressure && a.opacity === b.opacity && a.dash === b.dash;

/**
 * Settings made for the bar before the pens held everything (28 Dec): its order and hidden items
 * meant other buttons, so the bar starts from the new default. The pen in use and a highlighter
 * (it had a button of its own) join the rack, so nothing that was at hand is lost.
 */
export function upgradeBar(s: DrawingSettings, version: unknown): DrawingSettings {
	if (version === 2) return s;
	const pens = [...s.pens];
	if (!pens.some((p) => p.tool === "highlighter")) {
		// A full rack gives up its last pen for it.
		pens.length = Math.min(pens.length, MAX_PENS - 1);
		pens.push({ tool: "highlighter", color: "#ffd43b", size: s.sizes.highlighter, pressure: false });
	}
	const tool = (PEN_TOOLS as readonly string[]).includes(s.tool) && s.tool !== "highlighter" ? (s.tool as PenTool) : s.penKind;
	const now: PenPreset = { tool, color: s.color, size: s.sizes[tool], pressure: s.pressure, smoothing: s.smoothing };
	let at = pens.findIndex((p) => samePen(p, now));
	if (at < 0 && pens.length < MAX_PENS) at = pens.unshift(now) && 0;
	return { ...s, pens, penAt: at, barOrder: [], barHidden: null, barVersion: 2 };
}

/** Brush widths the size controls accept. */
export const MIN_SIZE = 1;
export const MAX_SIZE = 60;

/** Keeps only well-formed pens (settings come from disk). */
export function sanitizePens(raw: unknown, fallback: PenPreset[]): PenPreset[] {
	if (!Array.isArray(raw)) return fallback;
	const pens: PenPreset[] = [];
	for (const p of raw as Partial<PenPreset>[]) {
		if (!p || typeof p !== "object") continue;
		if (!(PEN_TOOLS as readonly string[]).includes(p.tool as string)) continue;
		if (typeof p.color !== "string" || !p.color) continue;
		if (typeof p.size !== "number" || !(p.size >= MIN_SIZE && p.size <= MAX_SIZE)) continue;
		pens.push({ tool: p.tool as PenTool, color: p.color, size: p.size, pressure: p.pressure !== false, ...(typeof p.smoothing === "number" && p.smoothing >= 0 && p.smoothing <= 1 ? { smoothing: p.smoothing } : {}), ...(typeof p.opacity === "number" && p.opacity > 0 && p.opacity <= 1 ? { opacity: p.opacity } : {}), ...(p.dash === "dash" || p.dash === "dot" ? { dash: p.dash } : {}) });
	}
	return pens.slice(0, MAX_PENS);
}

const TOOLS: { tool: InkTool; icon: string; key: I18nKey }[] = [
	{ tool: "select", icon: "lasso", key: "drawing.tool.select" },
	{ tool: "pen", icon: "pen-tool", key: "drawing.tool.pen" },
	{ tool: "fountain", icon: "feather", key: "drawing.tool.fountain" },
	{ tool: "ballpoint", icon: "pen-line", key: "drawing.tool.ballpoint" },
	{ tool: "pencil", icon: "pencil", key: "drawing.tool.pencil" },
	{ tool: "marker", icon: "brush", key: "drawing.tool.marker" },
	{ tool: "highlighter", icon: "highlighter", key: "drawing.tool.highlighter" },
	{ tool: "eraser", icon: "eraser", key: "drawing.tool.eraser" },
	{ tool: "line", icon: "minus", key: "drawing.tool.line" },
	{ tool: "arrow", icon: "move-up-right", key: "drawing.tool.arrow" },
];

export interface ToolbarHost {
	t: Translate;
	settings(): DrawingSettings;
	/** Saves the change; `render: false` keeps the toolbar as it is (a slider being dragged). */
	update(patch: Partial<DrawingSettings>, render?: boolean): void;
	lockSelection(): void;
	/** The drag button is on: the pen, a finger or the mouse drags the view. */
	panning(): boolean;
	togglePan(): void;
	/** The ruler lies on the paper. */
	ruling(): boolean;
	toggleRuler(): void;
	/** The lassoed strokes' size and the length of their lines, in millimeters. */
	measure(): { width: number; height: number; length: number; strokes: number } | null;
	/** Scales the lassoed strokes. */
	resize(factor: number): void;
	close(): void;
	/** Names a color for people ("Red"), or returns it as is. */
	colorName(color: string): string;
	/** Tools this surface doesn't offer (a picked one of them counts as the pen). */
	hiddenTools?: InkTool[];
	/** Handwriting → text (the system turns pen writing into text), where offered. */
	handwrite?(): void;
	/** The lasso's strokes into a card (or out of it): the choice, by the button at `at`. */
	embed?(at: { x: number; y: number }): void;
	/** The lasso's strokes to another page (a link stays): the choice of page, by the button at `at`. */
	toPage?(at: { x: number; y: number }): void;
	/** Keeps a link to where the lasso's strokes are. */
	copyPlace?(): void;
	/** A note on the lasso's strokes. */
	annotate?(link?: boolean): void;
	/** Plays what was said while the lasso's strokes were written, if anything was recorded. */
	heard?(): (() => void) | null;
	/** Writes down what the lassoed strokes say. */
	writeDown?(): void;
	/** Tags for the lassoed strokes. */
	tag?(): void;
	/** The lassoed strokes as a line of the note's contents. */
	contents?(): void;
	/** Neat handwriting: the choices for the lassoed strokes, by the button at `at`. */
	neat?(at: { x: number; y: number }): void;
	/** The pen's width: kept on the paper, or the same on screen at every zoom (views that zoom far). */
	widthOnPaper?: { get(): boolean; set(on: boolean): void };
	/** For the bar's customization dialog. */
	app?: App;
}

export class InkToolbar {
	readonly el: HTMLElement;
	private moreEl: HTMLElement | null = null;

	constructor(
		parent: HTMLElement,
		private readonly host: ToolbarHost,
	) {
		this.el = parent.createDiv({ cls: "opc-ink-toolbar", attr: { role: "toolbar", "aria-label": host.t("drawing.toolbar") } });
		joinTopLane(parent, this.el, LANE_RANK.palette);
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.render();
	}

	destroy(): void {
		this.closeMore();
		this.closePop();
		this.el.remove();
	}

	/** A small panel under a button of the bar (colors, size, pen types); one at a time. */
	private pop: { el: HTMLElement; id: string } | null = null;
	private popOff: (() => void) | null = null;

	private closePop(): void {
		this.pop?.el.remove();
		this.pop = null;
		this.popOff?.();
		this.popOff = null;
		this.el.toggleClass("has-panel", !!this.moreEl);
	}

	/** A press anywhere else puts a panel away; on the page it does only that (it would leave a dot there). */
	private pressOutside(close: () => void): () => void {
		const doc = this.el.doc;
		const outside = (e: PointerEvent) => {
			if (this.el.contains(e.target as Node)) return;
			close();
			if ((e.target as HTMLElement).closest?.(".opc-ink-overlay")) {
				e.preventDefault();
				e.stopImmediatePropagation();
			}
		};
		doc.addEventListener("pointerdown", outside, true);
		return () => doc.removeEventListener("pointerdown", outside, true);
	}

	private openPop(id: string, anchor: HTMLElement, build: (el: HTMLElement) => void): void {
		const again = this.pop?.id === id;
		this.closePop();
		if (again) return;
		this.closeMore();
		const el = this.el.createDiv({ cls: "opc-ink-pop" });
		this.el.addClass("has-panel");
		el.setCssStyles({ left: `${Math.max(0, anchor.offsetLeft + anchor.offsetWidth / 2)}px` });
		build(el);
		// Kept inside the view: a panel under the first or last button is wider than what is beside it.
		const view = this.el.parentElement?.getBoundingClientRect();
		const r = el.getBoundingClientRect();
		const over = view ? Math.min(0, view.right - 8 - r.right) || Math.max(0, view.left + 8 - r.left) : 0;
		if (over) el.style.marginInlineStart = `${over}px`;
		// It ends above the bar at the bottom, which lies over it in the paper; the rest scrolls.
		const bar = this.el.closest(".canvas-wrapper")?.querySelector(".canvas-card-menu")?.getBoundingClientRect();
		if (bar && bar.height > 0 && bar.top - r.top > 200) el.style.maxHeight = `${bar.top - r.top - 8}px`;
		this.pop = { el, id };
		this.popOff = this.pressOutside(() => this.closePop());
	}

	render(): void {
		const { t } = this.host;
		const s = this.host.settings();
		const open = this.pop?.id ?? null;
		const scroll = this.pop?.el.scrollTop ?? 0;
		this.closePop();
		const more = !!this.moreEl;
		this.closeMore();
		this.el.empty();
		// Another plugin's pencil bar sits at the top centre too: ours goes below it.
		this.el.toggleClass("mod-below-bar", !!this.el.parentElement?.querySelector(":scope > .canvas-pencil-bar"));
		const button = (icon: string, label: string, onClick: (b: HTMLElement) => void, active = false, cls = "") => {
			const b = this.el.createEl("button", { cls: `clickable-icon opc-ink-button ${cls}`, attr: { "aria-label": label, "aria-pressed": String(active) } });
			setIcon(b, icon);
			setTooltip(b, label, { placement: "bottom" });
			if (active) b.addClass("is-active");
			b.addEventListener("click", () => onClick(b));
			return b;
		};
		const panning = this.host.panning();
		const hidden = this.host.hiddenTools ?? [];
		const anchors = new Map<string, HTMLElement>();
		const toolInfo = (tool: InkTool) => TOOLS.find((x) => x.tool === tool)!;
		const toolButton = (tool: InkTool) => {
			if (hidden.includes(tool)) return;
			const info = toolInfo(tool);
			const active = !panning && (s.tool === tool || (tool === "pen" && hidden.includes(s.tool)));
			const b = button(info.icon, t(info.key), (el) => {
				// The eraser tapped again: its mode and size.
				if (active && tool === "eraser") return this.openPop("eraser", el, (p) => this.eraserPanel(p));
				this.pickTool(tool);
			}, active);
			if (tool === "eraser") {
				b.createSpan({ cls: "opc-ink-caret" });
				anchors.set("eraser", b);
			}
		};
		const penTool = (PEN_TOOLS as readonly string[]).includes(s.tool) ? (s.tool as PenTool) : null;
		const sizeOf = () => {
			const now = this.host.settings();
			return penTool ? now.sizes[penTool] : now.tool === "eraser" ? now.eraserSize : now.sizes.pen;
		};
		const setSize = (v: number, render: boolean) => {
			const now = this.host.settings();
			if (penTool) this.change({ sizes: { ...now.sizes, [penTool]: v } }, render);
			else if (now.tool === "eraser") this.host.update({ eraserSize: v }, render);
			else this.host.update({ sizes: { ...now.sizes, pen: v } }, render);
		};
		let group = "";
		const sep = (id: string) => {
			const g = PEN_BAR_GROUP(id);
			if (group && g !== group) this.el.createDiv({ cls: "opc-ink-separator" });
			group = g;
		};
		for (const id of penBarItems(s)) {
			const before = this.el.childElementCount;
			if (id === "more") {
				// Actions on the lasso's strokes, before the last buttons.
				if (this.host.handwrite) button("text-cursor-input", t("drawing.handwrite.button"), () => this.host.handwrite?.());
				sep(id);
				button("sliders-horizontal", t("drawing.more"), () => this.toggleMore());
				button("x", t("drawing.exit"), () => this.host.close(), false, "mod-close");
				continue;
			}
			sep(id);
			if (id === "penType") {
				const kind = (PEN_KINDS as readonly string[]).includes(s.tool) ? (s.tool as PenTool) : s.penKind;
				if (hidden.includes(kind)) continue;
				const active = !panning && s.tool === kind;
				const b = button(toolInfo(kind).icon, `${t(toolInfo(kind).key)} · ${t("drawing.penType")}`, (el) => {
					if (active) this.openPop("penType", el, (p) => this.penKindsPanel(p));
					else this.pickTool(kind);
				}, active, "opc-ink-pen-type");
				b.createSpan({ cls: "opc-ink-caret" });
				anchors.set(id, b);
			} else if (id.startsWith("tool:")) {
				const tool = id.slice(5) as InkTool;
				if (id === "tool:pen" && penBarItems(s).includes("penType")) continue;
				toolButton(tool);
			} else if (id === "highlighter" || id === "eraser" || id === "select" || id === "line" || id === "arrow") toolButton(id);
			else if (id === "lines") {
				const shown = (["line", "arrow"] as const).filter((x) => !hidden.includes(x));
				if (!shown.length) continue;
				const now = shown.find((x) => x === s.tool);
				const b = button(toolInfo(now ?? "line").icon, t("drawing.lines"), (el) => this.openPop("lines", el, (p) => this.linesPanel(p, shown)), !panning && !!now);
				b.createSpan({ cls: "opc-ink-caret" });
				anchors.set(id, b);
			} else if (id === "ruler") button("ruler", t("drawing.ruler"), () => this.host.toggleRuler(), this.host.ruling(), "opc-ink-ruler");
			else if (id === "pan") button("move", t("drawing.pan"), () => this.host.togglePan(), panning);
			else if (id === "palm") button("hand", t("drawing.palm"), () => this.host.update({ penOnly: !s.penOnly }), s.penOnly);
			else if (id === "pens") this.renderPens(anchors);
			else if (id === "color") {
				const b = this.el.createEl("button", { cls: "clickable-icon opc-ink-button opc-ink-color", attr: { "aria-label": t("drawing.color") } });
				b.createSpan({ cls: "opc-ink-color-dot" }).style.setProperty("--swatch", s.color);
				setTooltip(b, t("drawing.color"), { placement: "bottom" });
				b.addEventListener("click", () => this.openPop("color", b, (el) => this.colorPanel(el)));
				anchors.set(id, b);
			} else if (id === "palette") {
				const box = this.el.createDiv({ cls: "opc-ink-inline" });
				this.swatches(box);
			} else if (id === "size") {
				const b = this.el.createEl("button", { cls: "clickable-icon opc-ink-button opc-ink-size-button", attr: { "aria-label": t("drawing.size") } });
				const v = sizeOf();
				const d = Math.max(3, Math.min(18, Math.round(v / 2 + 2)));
				b.createSpan({ cls: "opc-ink-size-dot" }).setCssStyles({ width: `${d}px`, height: `${d}px` });
				b.createSpan({ cls: "opc-ink-size-label", text: String(v) });
				setTooltip(b, t("drawing.size"), { placement: "bottom" });
				b.addEventListener("click", () => this.openPop("size", b, (el) => this.sizeControls(el, sizeOf, setSize, true)));
				anchors.set(id, b);
			} else if (id === "sizeSlider") this.sizeControls(this.el.createDiv({ cls: "opc-ink-inline" }), sizeOf, setSize, false);
			if (this.el.childElementCount === before && group) group = PEN_BAR_GROUP(id);
		}
		// A panel open before the bar was drawn again stays open (a color picked, a size set).
		const keep = open ? anchors.get(open) : undefined;
		if (open && keep) keep.click();
		if (this.pop) (this.pop as { el: HTMLElement }).el.scrollTop = scroll;
		if (more) this.toggleMore();
	}

	/** Changes the settings; what is changed about the pen in use is kept in its place on the rack. */
	private change(patch: Partial<DrawingSettings>, render = true): void {
		const s = { ...this.host.settings(), ...patch };
		const at = s.pens[s.penAt];
		if (at && !patch.pens && (PEN_TOOLS as readonly string[]).includes(s.tool)) {
			const tool = s.tool as PenTool;
			patch.pens = s.pens.map((p, i) => (i === s.penAt ? { tool, color: s.color, size: s.sizes[tool], pressure: s.pressure, smoothing: s.smoothing, ...(s.opacity !== null ? { opacity: s.opacity } : {}), ...(s.dash ? { dash: s.dash } : {}) } : p));
		}
		this.host.update(patch, render);
	}

	/** Another tool from a button of its own: the pen on the rack stays as it was. */
	private pickTool(tool: InkTool): void {
		const s = this.host.settings();
		const pen = (PEN_TOOLS as readonly string[]).includes(tool);
		this.host.update({ tool, ...(pen && s.pens[s.penAt]?.tool !== tool ? { opacity: null, dash: "" as const, penAt: s.pens.findIndex((p) => p.tool === tool && p.color === s.color && p.size === s.sizes[tool as PenTool]) } : {}) });
	}

	/** Writes with a pen of the rack. */
	private takePen(i: number, more: Partial<DrawingSettings> = {}): void {
		const s = this.host.settings();
		const pen = (more.pens ?? s.pens)[i];
		if (!pen) return;
		this.host.update({ ...more, penAt: i, tool: pen.tool, color: pen.color, pressure: pen.pressure, opacity: pen.opacity ?? null, dash: pen.dash ?? "", sizes: { ...s.sizes, [pen.tool]: pen.size }, ...(pen.smoothing !== undefined ? { smoothing: pen.smoothing } : {}), ...(pen.tool !== "highlighter" ? { penKind: pen.tool } : {}) });
	}

	/** What can be done with the lassoed strokes, for the menu beside them (LassoMenu). */
	selectionItems(): LassoItem[] {
		const { t } = this.host;
		const h = this.host;
		const at = (b: HTMLElement) => {
			const r = b.getBoundingClientRect();
			return { x: r.left, y: r.bottom + 4 };
		};
		const items: LassoItem[] = [];
		const add = (id: string, icon: string, name: I18nKey, label: string, run: (b: HTMLElement) => void, more = false, cls?: string) => items.push({ id, icon, name: t(name), label, run, more, ...(cls ? { cls } : {}) });
		if (h.neat) add("convert", "sparkles", "drawing.sel.convert", t("inkWords.neat"), (b) => h.neat?.(at(b)));
		if (h.copyPlace) add("link", "map-pin", "drawing.sel.link", t("drawing.sel.link.full"), () => h.copyPlace?.());
		if (h.toPage) add("page", "file-output", "drawing.sel.page", t("drawing.toPage.button"), (b) => h.toPage?.(at(b)));
		if (h.annotate) add("note", "message-circle-plus", "drawing.sel.note", t("infinitePaper.note.add"), () => h.annotate?.());
		if (h.annotate) add("noteLink", "file-symlink", "drawing.sel.noteLink", t("infinitePaper.noteLink.add"), () => h.annotate?.(true), true);
		const heard = h.heard?.();
		if (heard) add("heard", "volume-2", "drawing.sel.hear", t("infinitePaper.sound.heard"), heard);
		if (h.writeDown) add("write", "captions", "drawing.sel.write", t("inkWords.write"), () => h.writeDown?.(), true);
		if (h.tag) add("tag", "tag", "drawing.sel.tag", t("inkWords.tags.ink"), () => h.tag?.(), true);
		if (h.contents) add("contents", "list-tree", "drawing.sel.contents", t("infinitePaper.contents.fromInk"), () => h.contents?.(), true);
		if (h.embed) add("card", "square-plus", "drawing.sel.card", t("drawing.embedCard.button"), (b) => h.embed?.(at(b)), false, "opc-ink-embed");
		add("measure", "move-diagonal", "drawing.sel.measure", t("drawing.measure"), () => this.openPop("measure", this.el.querySelector<HTMLElement>(".opc-ink-button.is-active") ?? this.el, (p) => this.measurePanel(p)), true);
		add("lock", "lock", "drawing.sel.lock", t("drawing.lockSelection"), () => h.lockSelection(), true);
		return items;
	}

	/** The colors: the palette and the recent ones, and one of your own. */
	private swatches(box: HTMLElement): void {
		const { t } = this.host;
		const s = this.host.settings();
		const colors = [...new Set([...PALETTE, ...s.recent])].slice(0, PALETTE.length + 6);
		for (const color of colors) {
			const b = box.createEl("button", { cls: "opc-ink-swatch", attr: { "aria-label": this.host.colorName(color), "aria-pressed": String(color === s.color) } });
			b.style.setProperty("--swatch", color);
			if (color === s.color) b.addClass("is-active");
			b.addEventListener("click", () => this.change({ color }));
		}
		const custom = box.createEl("input", { type: "color", cls: "opc-ink-custom-color", attr: { "aria-label": t("drawing.customColor") } });
		custom.value = /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#000000";
		// iPad sends `input` while choosing and `change` only when its picker is put away (which a
		// tap outside can skip): the pen takes the color on both (15 Dec).
		let timer = 0;
		const take = () => {
			window.clearTimeout(timer);
			const now = this.host.settings();
			const hex = custom.value.toLowerCase();
			if (now.color === hex) return;
			const recent = [hex, ...now.recent.filter((c) => c !== hex)].slice(0, 6);
			this.change({ color: hex, recent });
		};
		custom.addEventListener("input", () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(take, 250);
		});
		custom.addEventListener("change", take);
	}

	private colorPanel(el: HTMLElement): void {
		this.swatches(el.createDiv({ cls: "opc-ink-pop-row opc-ink-pop-colors" }));
	}

	/** Pen types: picking one makes the bar's pen button that pen. */
	private penKindsPanel(el: HTMLElement): void {
		const { t } = this.host;
		const s = this.host.settings();
		const hidden = this.host.hiddenTools ?? [];
		for (const kind of PEN_KINDS) {
			if (hidden.includes(kind)) continue;
			const info = TOOLS.find((x) => x.tool === kind)!;
			const row = el.createEl("button", { cls: "opc-ink-pop-item", attr: { "aria-pressed": String(s.tool === kind) } });
			if (s.tool === kind) row.addClass("is-active");
			setIcon(row.createSpan({ cls: "opc-ink-pop-icon" }), info.icon);
			row.createSpan({ text: t(info.key) });
			row.addEventListener("click", () => {
				this.closePop();
				this.host.update({ tool: kind, penKind: kind, penAt: -1 });
			});
		}
	}

	private eraserPanel(el: HTMLElement): void {
		const { t } = this.host;
		const s = this.host.settings();
		for (const mode of ["stroke", "partial"] as const) {
			const row = el.createEl("button", { cls: "opc-ink-pop-item", attr: { "aria-pressed": String(s.eraserMode === mode) } });
			if (s.eraserMode === mode) row.addClass("is-active");
			row.createSpan({ text: t(mode === "stroke" ? "drawing.eraser.stroke" : "drawing.eraser.partial") });
			row.addEventListener("click", () => this.host.update({ eraserMode: mode }));
		}
		const sizeOf = () => this.host.settings().eraserSize;
		this.sizeControls(el.createDiv({ cls: "opc-ink-pop-row" }), sizeOf, (v, render) => this.host.update({ eraserSize: v }, render), true);
	}

	/** A slider, the exact number, and (in the panel) a few sizes to tap. */
	private sizeControls(box: HTMLElement, sizeOf: () => number, setSize: (v: number, render: boolean) => void, presets: boolean): void {
		const { t } = this.host;
		const clamp = (v: number) => Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(v * 10) / 10));
		if (presets) {
			const row = box.createDiv({ cls: "opc-ink-pop-row opc-ink-size-presets" });
			for (const v of [1, 2, 4, 8, 16, 32]) {
				const b = row.createEl("button", { cls: "clickable-icon opc-ink-size-preset", attr: { "aria-label": String(v) } });
				if (v === sizeOf()) b.addClass("is-active");
				const d = Math.max(2, Math.min(22, Math.round(v * 0.7 + 1)));
				b.createSpan({ cls: "opc-ink-size-dot" }).setCssStyles({ width: `${d}px`, height: `${d}px` });
				b.addEventListener("click", () => setSize(v, true));
			}
		}
		const sizeBox = box.createDiv({ cls: "opc-ink-size-box" });
		const size = sizeBox.createEl("input", { type: "range", cls: "opc-ink-size", attr: { min: String(MIN_SIZE), max: String(MAX_SIZE), step: "1", "aria-label": t("drawing.size") } });
		const exact = sizeBox.createEl("input", { type: "number", cls: "opc-ink-size-number", attr: { min: String(MIN_SIZE), max: String(MAX_SIZE), step: "1", inputmode: "decimal", "aria-label": t("drawing.sizeExact") } });
		// Not a text field until pressed or focused: the system's handwriting input (Scribble on
		// iPad) would otherwise take pen strokes written near the bar as text for it.
		exact.readOnly = true;
		const unlock = () => (exact.readOnly = false);
		exact.addEventListener("pointerdown", () => {
			unlock();
			// A press that didn't end in the field (a drag, a cancel) locks it again.
			exact.win.setTimeout(() => {
				if (exact.doc.activeElement !== exact) exact.readOnly = true;
			}, 600);
		});
		exact.addEventListener("focus", unlock);
		exact.addEventListener("blur", () => (exact.readOnly = true));
		size.value = exact.value = String(sizeOf());
		setTooltip(size, t("drawing.size"), { placement: "bottom" });
		setTooltip(exact, t("drawing.sizeExact"), { placement: "bottom" });
		// Dragging must not rebuild the toolbar (that drops the slider under the pointer): save
		// while it moves, redraw once it is let go.
		size.addEventListener("input", () => {
			exact.value = size.value;
			setSize(Number(size.value), false);
		});
		size.addEventListener("change", () => setSize(Number(size.value), true));
		exact.addEventListener("input", () => {
			const v = Number(exact.value);
			if (!exact.value || !Number.isFinite(v) || v < MIN_SIZE || v > MAX_SIZE) return;
			size.value = String(v);
			setSize(clamp(v), false);
		});
		const commitExact = () => {
			const v = Number(exact.value);
			const next = exact.value && Number.isFinite(v) ? clamp(v) : sizeOf();
			exact.value = size.value = String(next);
			setSize(next, true);
		};
		exact.addEventListener("change", commitExact);
		exact.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter") {
				e.preventDefault();
				exact.blur();
			} else if (e.key === "Escape") {
				e.preventDefault();
				exact.value = String(sizeOf());
				exact.blur();
			}
		});
	}

	/** The pen rack: a tap writes with the pen, a tap on the one in use (or holding any) opens its panel. */
	private renderPens(anchors: Map<string, HTMLElement>): void {
		const { t } = this.host;
		const s = this.host.settings();
		const pens = s.pens;
		pens.forEach((pen, i) => {
			const active = !this.host.panning() && s.penAt === i && s.tool === pen.tool;
			const b = this.el.createEl("button", { cls: "clickable-icon opc-ink-pen", attr: { "aria-pressed": String(active) } });
			b.style.setProperty("--swatch", pen.color);
			b.toggleClass("is-active", active);
			setIcon(b, TOOLS.find((x) => x.tool === pen.tool)?.icon ?? "pen-tool");
			// Its color and its width, as a line under the pen.
			b.createSpan({ cls: "opc-ink-pen-line" }).setCssStyles({ height: `${Math.max(2, Math.min(8, Math.round(pen.size / 3 + 1)))}px` });
			const label = t("drawing.pens.label", {
				tool: t(TOOLS.find((x) => x.tool === pen.tool)!.key),
				color: this.host.colorName(pen.color),
				size: String(pen.size),
				pressure: pen.pressure ? t("drawing.pens.pressure") : t("drawing.pens.noPressure"),
			});
			b.setAttribute("aria-label", label);
			setTooltip(b, active ? `${label} · ${t("drawing.pens.again")}` : label, { placement: "bottom" });
			if (active) {
				b.createSpan({ cls: "opc-ink-caret" });
				anchors.set("pen", b);
			}
			let heldAt = 0;
			const panel = () => {
				heldAt = Date.now();
				if (!active) {
					// Its panel is about the pen in use: it becomes that first (the bar is drawn again).
					this.openNext = true;
					this.takePen(i);
				} else this.openPop("pen", b, (el) => this.penPanel(el, i));
			};
			b.addEventListener("click", () => {
				if (Date.now() - heldAt < 600) return;
				if (active) this.openPop("pen", b, (el) => this.penPanel(el, i));
				else this.takePen(i);
			});
			b.dataset.opcHold = "";
			b.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				e.stopPropagation();
				if (Date.now() - heldAt > 600) panel();
			});
			// Touch and pen: hold for the panel.
			b.addEventListener("pointerdown", (e) => {
				if (e.pointerType === "mouse") return;
				const timer = b.win.setTimeout(panel, 500);
				const clear = () => {
					b.win.clearTimeout(timer);
					for (const type of ["pointerup", "pointercancel", "pointerleave"]) b.removeEventListener(type, clear);
				};
				for (const type of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(type, clear);
			});
		});
		if (pens.length < MAX_PENS) {
			const add = this.el.createEl("button", { cls: "clickable-icon opc-ink-button opc-ink-pen-add", attr: { "aria-label": t("drawing.pens.add") } });
			setIcon(add, "plus");
			setTooltip(add, t("drawing.pens.add"), { placement: "bottom" });
			// A copy of the pen in use, with its panel open to make it another one.
			add.addEventListener("click", () => {
				const tool = (PEN_TOOLS as readonly string[]).includes(s.tool) ? (s.tool as PenTool) : s.penKind;
				const pen: PenPreset = { tool, color: s.color, size: s.sizes[tool], pressure: s.pressure, smoothing: s.smoothing };
				this.openNext = true;
				this.takePen(pens.length, { pens: [...pens, pen] });
			});
		}
		const now = anchors.get("pen");
		if (this.openNext && now) {
			this.openNext = false;
			// Once the bar is whole again.
			window.setTimeout(() => now.isConnected && !this.pop && now.click(), 0);
		}
	}

	/** The pen just picked opens its panel when the bar is drawn. */
	private openNext = false;

	/** A titled part of a panel. */
	private part(el: HTMLElement, title: string): HTMLElement {
		const part = el.createDiv({ cls: "opc-ink-part" });
		part.createDiv({ cls: "opc-ink-part-title", text: title });
		return part;
	}

	/** A few choices of which one is on, side by side. */
	/** How large the lassoed strokes are, with the size to give them instead. */
	private measurePanel(el: HTMLElement): void {
		const { t } = this.host;
		el.addClass("opc-ink-measure");
		const now = this.host.measure();
		if (!now) return;
		const box = this.part(el, t("drawing.measure"));
		// In the unit the width reads best in, for both.
		const larger = Math.max(now.width, now.height);
		const [unit, one] = larger >= 1000 ? ["m", 1000] : larger >= 5 ? ["cm", 10] : larger >= 0.005 ? ["mm", 1] : ["µm", 0.001];
		const field = (key: "drawing.measure.width" | "drawing.measure.height", mm: number) => {
			const row = box.createEl("label", { cls: "opc-ink-more-row" });
			row.createSpan({ text: `${t(key)} (${unit})` });
			const input = row.createEl("input", { type: "number", attr: { min: "0", step: "any", inputmode: "decimal" } });
			input.value = String(Number((mm / one).toPrecision(4)));
			input.disabled = !(mm > 0);
			input.addEventListener("keydown", (e) => e.key === "Enter" && input.blur());
			input.addEventListener("change", () => {
				const want = Number(input.value) * one;
				if (want > 0 && mm > 0) this.host.resize(Math.min(1000, Math.max(0.001, want / mm)));
				el.empty();
				this.measurePanel(el);
			});
		};
		field("drawing.measure.width", now.width);
		field("drawing.measure.height", now.height);
		const row = box.createDiv({ cls: "opc-ink-more-row" });
		row.createSpan({ text: t("drawing.measure.length") });
		row.createSpan({ text: formatLength(now.length) });
		this.choice(box, [0.5, 0.75, 1.5, 2].map((f) => ({ label: `×${f}`, on: false, pick: () => {
			this.host.resize(f);
			el.empty();
			this.measurePanel(el);
		} })));
	}

	private choice(el: HTMLElement, options: { label: string; on: boolean; pick: () => void }[]): void {
		const box = el.createDiv({ cls: "opc-ink-choice" });
		for (const o of options) {
			const b = box.createEl("button", { text: o.label, attr: { "aria-pressed": String(o.on) } });
			b.toggleClass("is-active", o.on);
			b.addEventListener("click", o.pick);
		}
	}

	/** Everything about one pen: how it writes now, type, color, width, width and zoom, stroke. */
	private penPanel(el: HTMLElement, i: number): void {
		const { t } = this.host;
		const s = this.host.settings();
		const tool = s.tool as PenTool;
		el.addClass("opc-ink-pen-panel");
		const sample = el.createSvg("svg", { cls: "opc-ink-sample", attr: { viewBox: "0 0 300 56" } });
		const path = sample.createSvg("path");
		let grain: GrainSvg | null = null;
		const draw = () => {
			const now = this.host.settings();
			const pts = Array.from({ length: 41 }, (_x, k) => ({ x: 20 + k * 6.5, y: 28 + Math.sin(k / 5) * 12, p: now.pressure ? 0.15 + 0.7 * Math.sin((k / 40) * Math.PI) : 0.5 }));
			if (tool === "pencil") {
				grain ??= new GrainSvg(sample);
				grain.set(grainAreas(pts, Math.min(40, now.sizes[tool]), now.smoothing, !now.pressure), now.color, 1 / (el.win.devicePixelRatio || 1), 0, 0);
				return;
			}
			path.setAttribute("d", strokePath(pts, tool, Math.min(40, now.sizes[tool]), now.smoothing, !now.pressure, now.dash || undefined));
			path.style.opacity = String(now.opacity ?? (tool === "highlighter" ? 0.35 : 1));
			path.setAttribute("fill", now.color);
			path.setAttribute("opacity", tool === "highlighter" ? "0.4" : "1");
		};
		draw();

		const types = this.part(el, t("drawing.penType")).createDiv({ cls: "opc-ink-types" });
		for (const kind of PEN_TOOLS) {
			if ((this.host.hiddenTools ?? []).includes(kind)) continue;
			const info = TOOLS.find((x) => x.tool === kind)!;
			const b = types.createEl("button", { cls: "opc-ink-type", attr: { "aria-pressed": String(kind === tool) } });
			b.toggleClass("is-active", kind === tool);
			setIcon(b.createSpan({ cls: "opc-ink-pop-icon" }), info.icon);
			b.createSpan({ text: t(info.key) });
			// Another type starts at that type's own width.
			b.addEventListener("click", () => this.change({ tool: kind, ...(kind !== "highlighter" ? { penKind: kind } : {}) }));
		}
		this.swatches(this.part(el, t("drawing.color")).createDiv({ cls: "opc-ink-pop-row opc-ink-pop-colors" }));

		const width = this.part(el, t("drawing.size"));
		this.sizeControls(width, () => this.host.settings().sizes[tool], (v, render) => {
			this.change({ sizes: { ...this.host.settings().sizes, [tool]: v } }, render);
			window.setTimeout(draw, 0);
		}, true);
		const lock = this.host.widthOnPaper;
		if (lock) {
			const on = lock.get();
			const part = this.part(el, t("drawing.zoomWidth"));
			const set = (v: boolean) => {
				lock.set(v);
				this.render();
			};
			this.choice(part, [
				{ label: t("drawing.zoomWidth.screen"), on: !on, pick: () => set(false) },
				{ label: t("drawing.zoomWidth.paper"), on, pick: () => set(true) },
			]);
			part.createDiv({ cls: "opc-ink-note", text: t(on ? "drawing.zoomWidth.paperDesc" : "drawing.zoomWidth.screenDesc") });
		}

		const stroke = this.part(el, t("drawing.strokePart"));
		const row = stroke.createEl("label", { cls: "opc-ink-more-row" });
		row.createSpan({ text: t("drawing.smoothing") });
		const smoothing = row.createEl("input", { type: "range", attr: { min: "0", max: "100" } });
		smoothing.value = String(Math.round(s.smoothing * 100));
		smoothing.addEventListener("input", () => {
			this.change({ smoothing: Number(smoothing.value) / 100 }, false);
			window.setTimeout(draw, 0);
		});
		this.toggleRow(stroke, t("drawing.pressure"), s.pressure, (v) => this.change({ pressure: v }));
		const cover = stroke.createEl("label", { cls: "opc-ink-more-row" });
		cover.createSpan({ text: t("drawing.opacity") });
		const opacity = cover.createEl("input", { type: "range", attr: { min: "10", max: "100", step: "5" } });
		const own = tool === "highlighter" ? 0.35 : 1;
		opacity.value = String(Math.round((s.opacity ?? own) * 100));
		opacity.addEventListener("input", () => {
			const v = Number(opacity.value) / 100;
			this.change({ opacity: Math.abs(v - own) < 0.01 ? null : v }, false);
			window.setTimeout(draw, 0);
		});
		if (tool !== "pencil")
			this.choice(this.part(el, t("drawing.dash")), ([["", "drawing.dash.solid"], ["dash", "drawing.dash.dash"], ["dot", "drawing.dash.dot"]] as const).map(([v, label]) => ({ label: t(label), on: s.dash === v, pick: () => this.change({ dash: v }) })));

		if (s.pens.length > 1) {
			const remove = el.createEl("button", { cls: "opc-ink-pop-item opc-ink-pen-remove" });
			setIcon(remove.createSpan({ cls: "opc-ink-pop-icon" }), "trash-2");
			remove.createSpan({ text: t("drawing.pens.remove") });
			remove.addEventListener("click", () => {
				this.closePop();
				this.takePen(Math.max(0, i - 1), { pens: s.pens.filter((_, j) => j !== i) });
			});
		}
	}

	/** Lines, arrows, and shapes the pen draws made straight. */
	private linesPanel(el: HTMLElement, shown: readonly ("line" | "arrow")[]): void {
		const { t } = this.host;
		const s = this.host.settings();
		for (const tool of shown) {
			const info = TOOLS.find((x) => x.tool === tool)!;
			const row = el.createEl("button", { cls: "opc-ink-pop-item", attr: { "aria-pressed": String(s.tool === tool) } });
			row.toggleClass("is-active", s.tool === tool);
			setIcon(row.createSpan({ cls: "opc-ink-pop-icon" }), info.icon);
			row.createSpan({ text: t(info.key) });
			row.addEventListener("click", () => {
				this.closePop();
				this.host.update({ tool });
			});
		}
		this.toggleRow(el, t("drawing.recognize"), s.recognize, (v) => this.host.update({ recognize: v }));
	}

	private toggleRow(el: HTMLElement, label: string, value: boolean, onChange: (v: boolean) => void): void {
		const row = el.createEl("label", { cls: "opc-ink-more-row" });
		row.createSpan({ text: label });
		const cb = row.createEl("input", { type: "checkbox" });
		cb.checked = value;
		cb.addEventListener("change", () => onChange(cb.checked));
	}

	private moreOff: (() => void) | null = null;

	private closeMore(): void {
		this.moreOff?.();
		this.moreOff = null;
		this.moreEl?.remove();
		this.moreEl = null;
		this.el.toggleClass("has-panel", !!this.pop);
	}

	/** What is set once and left: the drawing on the page, the hand, the bar itself. */
	private toggleMore(): void {
		if (this.moreEl) return this.closeMore();
		this.closePop();
		const { t } = this.host;
		const s = this.host.settings();
		const el = (this.moreEl = this.el.createDiv({ cls: "opc-ink-more" }));
		this.el.addClass("has-panel");
		this.moreOff = this.pressOutside(() => this.closeMore());
		const page = this.part(el, t("drawing.morePage"));
		this.toggleRow(page, t("drawing.recognize"), s.recognize, (v) => this.host.update({ recognize: v }));
		this.toggleRow(page, t("drawing.stickToCards"), s.stickToCards, (v) => this.host.update({ stickToCards: v }));
		this.toggleRow(page, t("drawing.groupStrokes"), s.groupStrokes, (v) => this.host.update({ groupStrokes: v }));
		const hand = this.part(el, t("drawing.moreHand"));
		this.toggleRow(hand, t("drawing.palm"), s.penOnly, (v) => this.host.update({ penOnly: v }));
		const app = this.host.app;
		if (app) {
			const custom = this.part(el, t("drawing.moreBar")).createEl("button", { text: t("drawing.bar.customize"), cls: "opc-ink-more-customize" });
			custom.addEventListener("click", () => {
				this.toggleMore();
				new PenBarModal(app, this.host).open();
			});
		}
	}
}

/** Customize the pen bar: each item shown or hidden, and moved up or down. */
class PenBarModal extends Modal {
	constructor(
		app: App,
		private readonly host: ToolbarHost,
	) {
		super(app);
	}

	override onOpen(): void {
		this.modalEl.addClass("opc-pen-bar-modal");
		this.setTitle(this.host.t("drawing.bar.customize"));
		this.draw();
	}

	private label(id: string): string {
		const { t } = this.host;
		if (id.startsWith("tool:")) return t(TOOLS.find((x) => x.tool === id.slice(5))!.key);
		const tool = TOOLS.find((x) => x.tool === id);
		if (tool) return t(tool.key);
		const keys: Record<string, I18nKey> = { penType: "drawing.penType", pan: "drawing.pan", palm: "drawing.palm", pens: "drawing.bar.pens", color: "drawing.color", palette: "drawing.bar.palette", size: "drawing.size", sizeSlider: "drawing.bar.sizeSlider", lines: "drawing.lines", more: "drawing.more" };
		return t(keys[id] ?? "drawing.more");
	}

	private draw(): void {
		const { t } = this.host;
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("p", { cls: "setting-item-description", text: t("drawing.bar.hint") });
		const s = this.host.settings();
		const known = new Set<string>(PEN_BAR_ITEMS);
		const order = s.barOrder.filter((id) => known.has(id));
		for (const id of PEN_BAR_ITEMS) if (!order.includes(id)) order.splice(Math.min(order.length, PEN_BAR_ITEMS.indexOf(id)), 0, id);
		const hidden = new Set(s.barHidden ?? PEN_BAR_HIDDEN);
		const save = (patch: Partial<DrawingSettings>) => {
			this.host.update(patch);
			window.setTimeout(() => this.draw(), 30);
		};
		order.forEach((id, i) => {
			const row = contentEl.createDiv({ cls: "opc-ink-bar-row" });
			if (id !== "more") {
				const cb = row.createEl("input", { type: "checkbox" });
				cb.checked = !hidden.has(id);
				cb.addEventListener("change", () => {
					const next = new Set(hidden);
					if (cb.checked) next.delete(id);
					else next.add(id);
					save({ barHidden: [...next] });
				});
			}
			row.createSpan({ cls: "opc-ink-bar-name", text: this.label(id) });
			const move = (by: number, icon: string, label: string) => {
				const b = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
				setIcon(b, icon);
				b.disabled = i + by < 0 || i + by >= order.length;
				b.addEventListener("click", () => {
					const next = [...order];
					[next[i], next[i + by]] = [next[i + by]!, next[i]!];
					save({ barOrder: next });
				});
			};
			move(-1, "arrow-up", t("drawing.bar.up"));
			move(1, "arrow-down", t("drawing.bar.down"));
		});
		const reset = contentEl.createEl("button", { text: t("common.reset") });
		reset.addEventListener("click", () => save({ barOrder: [], barHidden: null }));
	}
}
