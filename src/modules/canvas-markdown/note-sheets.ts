/**
 * A4 sheets in notes with pages (Lyndilsaid Extension): with A4 sheets on (the page button of
 * Text pages, or the one in the note's pages bar), the reading view of a note made from a canvas
 * shows the page as sheets of A4 paper, one at a time, as the text pages of the canvas do. The
 * editor stays one long page, to write in.
 */
import { Component, MarkdownRenderer, MarkdownView, setIcon, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { navControl } from "../../ui/nav-controls";
import { pourIntoSheets, SHEET_HEIGHT, SHEET_MARGIN } from "../text-pages/sheets";
import { attachSheetZoom, type SheetZoom } from "../text-pages/sheet-zoom";
import { sheetsHost } from "../text-pages/sheets-host";

/** A sideways swipe at least this long turns the sheet (px). */
const SWIPE = 60;
/** How long pictures may take to load before the text is poured into sheets (ms). */
const PICTURES_WAIT = 1500;

interface Drawn {
	/** What was drawn: the page and its text. */
	sig: string;
	stage: HTMLElement;
	nav: HTMLElement;
	sheets: HTMLElement[];
	at: number;
	owner: Component;
	zoom: SheetZoom | null;
}

/** What the sheets need from the note's pages. */
export interface SheetsPaging {
	/** Turns to the page before or after (false: there is none). `last`: start at its last sheet. */
	turn(view: MarkdownView, step: 1 | -1): boolean;
}

/**
 * Every line of the outline on a line of its own (each is a card), as the editor shows them:
 * a line followed by another ends with a hard break. Code blocks stay as they are.
 */
export function hardBreaks(markdown: string): string {
	const lines = markdown.split("\n");
	let fence = false;
	return lines
		.map((line, i) => {
			if (/^\s*(```|~~~)/.test(line)) {
				fence = !fence;
				return line;
			}
			const next = lines[i + 1];
			if (fence || !line.trim() || next === undefined || !next.trim() || /^\s*(```|~~~)/.test(next) || / {2}$/.test(line) || /^\s*#{1,6}\s/.test(line) || /^\s*\|/.test(line)) return line;
			return `${line}  `;
		})
		.join("\n");
}

/** A paragraph split at its line breaks into one paragraph per line (they sit close together). */
function splitLines(p: HTMLElement): void {
	const parts: HTMLElement[] = [];
	let current: HTMLElement | null = null;
	for (const node of Array.from(p.childNodes)) {
		if (node.nodeName === "BR") {
			current = null;
			continue;
		}
		if (!current) {
			current = createEl("p", { cls: "opc-sheet-line", attr: { dir: "auto" } });
			parts.push(current);
		}
		current.appendChild(node);
	}
	if (parts.length < 2) return;
	parts[parts.length - 1]!.addClass("is-last");
	p.replaceWith(...parts);
}

export class NoteSheets {
	private readonly drawn = new WeakMap<MarkdownView, Drawn>();
	/** Where to start on the next page drawn: its first or its last sheet. */
	private readonly startAt = new WeakMap<MarkdownView, "first" | "last">();

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly paging: SheetsPaging,
	) {}

	/** Whether this view shows sheets now. */
	active(view: MarkdownView): boolean {
		return sheetsHost.enabled && sheetsHost.on && view.getMode() === "preview";
	}

	/** Shows `markdown` (the page `page` of the note) as sheets in the view, or takes them away. */
	update(view: MarkdownView, page: string, markdown: string | null): void {
		const before = this.drawn.get(view);
		if (markdown === null || !this.active(view)) {
			if (before) this.remove(view, before);
			view.containerEl.removeClass("opc-md-sheeted");
			return;
		}
		const sig = `${page}\u0000${markdown}`;
		if (before?.sig === sig && before.stage.isConnected) return;
		if (before) this.remove(view, before);
		void this.draw(view, sig, markdown).catch((e) => logError("[overpowered-canvas] note sheets: draw", e));
	}

	detach(view: MarkdownView): void {
		const before = this.drawn.get(view);
		if (before) this.remove(view, before);
		view.containerEl.removeClass("opc-md-sheeted");
	}

	private remove(view: MarkdownView, d: Drawn): void {
		d.zoom?.destroy();
		d.owner.unload();
		d.stage.remove();
		d.nav.remove();
		this.drawn.delete(view);
	}

	private async draw(view: MarkdownView, sig: string, markdown: string): Promise<void> {
		const path = view.file?.path ?? "";
		const rtl = view.containerEl.querySelector(".markdown-reading-view .markdown-preview-view")?.getAttribute("dir") === "rtl";
		view.containerEl.addClass("opc-md-sheeted");
		const stage = view.contentEl.createDiv({ cls: "opc-sheet-stage opc-md-sheet-stage" });
		const box = stage.createDiv({ cls: "opc-sheet-box" });
		const frame = box.createDiv({ cls: "opc-sheet-frame" });
		const nav = view.contentEl.createDiv({ cls: "opc-sheet-nav opc-md-sheet-nav" });
		const owner = new Component();
		owner.load();
		const d: Drawn = { sig, stage, nav, sheets: [], at: 0, owner, zoom: null };
		this.drawn.set(view, d);
		const shell = (parent: HTMLElement) => {
			const page = parent.createDiv({ cls: "markdown-preview-view markdown-rendered opc-text-page", attr: { dir: rtl ? "rtl" : "ltr" } });
			return page.createDiv({ cls: "markdown-preview-sizer markdown-preview-section" });
		};
		// The page laid out at the sheet's width, then poured into sheets.
		const measuring = frame.createDiv({ cls: "opc-sheet is-measuring" });
		const flow = shell(measuring);
		await MarkdownRenderer.render(this.app, hardBreaks(markdown), flow, path, owner);
		// Blocks wrapped in a section of their own are poured as the blocks themselves.
		for (const wrap of Array.from(flow.children) as HTMLElement[]) if (wrap.tagName === "DIV" && /(^|\s)el-/.test(wrap.className) && wrap.childElementCount) wrap.replaceWith(...Array.from(wrap.childNodes));
		// Lines of one paragraph (each a card) can go on over the next sheet.
		for (const p of Array.from(flow.children) as HTMLElement[]) if (p.tagName === "P" && p.querySelector(":scope > br")) splitLines(p);
		await this.picturesLoaded(flow);
		if (this.drawn.get(view) !== d) return;
		const roots = pourIntoSheets(flow, () => shell(frame.createDiv({ cls: "opc-sheet" })), SHEET_HEIGHT - 2 * SHEET_MARGIN);
		measuring.remove();
		d.sheets = roots.map((r) => r.closest<HTMLElement>(".opc-sheet")!);
		d.sheets.forEach((el, i) => el.createDiv({ cls: "opc-sheet-number", text: String(i + 1) }));
		// Links in the sheets open as links in the note do.
		frame.addEventListener("click", (evt) => {
			const link = (evt.target as HTMLElement).closest<HTMLAnchorElement>("a.internal-link");
			if (!link) return;
			evt.preventDefault();
			const target = link.getAttribute("data-href") ?? link.getAttribute("href") ?? "";
			if (target) void this.app.workspace.openLinkText(target, path, evt.ctrlKey || evt.metaKey);
		});
		// Previous / next: sheet by sheet, then on to the page before or after.
		const button = (icon: string, label: string, step: 1 | -1) => {
			const b = nav.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			navControl(b, () => this.step(view, step));
			return b;
		};
		button(rtl ? "chevron-right" : "chevron-left", this.ctx.t("textPages.sheet.previous"), -1);
		nav.createSpan({ cls: "opc-sheet-count" });
		button(rtl ? "chevron-left" : "chevron-right", this.ctx.t("textPages.sheet.next"), 1);
		if (rtl) nav.setAttr("dir", "rtl");
		// Swipe sideways to turn the sheet.
		let swipe: { id: number; x: number; y: number } | null = null;
		stage.addEventListener("pointerdown", (e) => {
			// A second finger is a pinch, not a swipe.
			if (!e.isPrimary) swipe = null;
			else if (e.pointerType !== "mouse") swipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
		});
		stage.addEventListener("pointerup", (e) => {
			if (!swipe || swipe.id !== e.pointerId) return;
			const dx = e.clientX - swipe.x;
			const dy = e.clientY - swipe.y;
			swipe = null;
			if (Math.abs(dx) < SWIPE || Math.abs(dx) < 2 * Math.abs(dy) || d.zoom?.scrollsSideways()) return;
			this.step(view, (dx < 0) !== rtl ? 1 : -1);
		});
		stage.addEventListener("pointercancel", () => (swipe = null));
		// The sheet fits the view (whole or its width), zoomed with the buttons or a pinch.
		d.zoom = attachSheetZoom(stage, box, frame, nav, this.ctx.t);
		const start = this.startAt.get(view);
		this.startAt.delete(view);
		this.show(view, start === "last" ? d.sheets.length - 1 : 0);
	}

	private show(view: MarkdownView, index: number): void {
		const d = this.drawn.get(view);
		if (!d || !d.sheets.length) return;
		d.at = Math.max(0, Math.min(d.sheets.length - 1, index));
		d.sheets.forEach((el, j) => el.toggleClass("is-current", j === d.at));
		d.nav.querySelector(".opc-sheet-count")?.setText(this.ctx.t("textPages.sheet.of", { sheet: d.at + 1, sheets: d.sheets.length }));
	}

	/** The next or previous sheet; past the first or last, the page before or after. */
	private step(view: MarkdownView, step: 1 | -1): void {
		const d = this.drawn.get(view);
		if (!d) return;
		const next = d.at + step;
		if (next >= 0 && next < d.sheets.length) return this.show(view, next);
		this.startAt.set(view, step > 0 ? "first" : "last");
		if (!this.paging.turn(view, step)) this.startAt.delete(view);
	}

	/** Waits (a little) for the pictures, which change the height of the text when they load. */
	private async picturesLoaded(el: HTMLElement): Promise<void> {
		const loading = Array.from(el.querySelectorAll("img")).filter((img) => !img.complete);
		if (!loading.length) return;
		const loaded = Promise.all(
			loading.map(
				(img) =>
					new Promise<void>((done) => {
						img.addEventListener("load", () => done(), { once: true });
						img.addEventListener("error", () => done(), { once: true });
					}),
			),
		);
		await Promise.race([loaded, new Promise<void>((done) => window.setTimeout(done, PICTURES_WAIT))]);
	}
}
