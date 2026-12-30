/**
 * "Split into sheets" (29 Dec): a panel and, for the lines drawn by hand, a layer over the page. All of
 * it works on a draft: the grids really move only with Done, in one undo step; × or Esc leaves
 * everything as it was.
 */
import { setIcon } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { GridCut as Cut, GridFlow, GridSplit } from "../../data/schema";
import { optionsPanel, type PanelChoice } from "../../ui/options-panel";
import type { Box, Sheet } from "./layout";
import { areaOf, autoSplit, besideGrids, regions, sheetsOf, type Item, type Put } from "./split";

type Point = { x: number; y: number };

export interface SplitHost {
	el: HTMLElement;
	stage: HTMLElement;
	t: ModuleContext<object>["t"];
	paper(): Sheet;
	/** Every grid of the map (mothers first, each branch together) at its own size. */
	items(): Item[];
	/** Where they are on one endless page, to draw the lines over: as the map lies there, or by itself (`flow`). */
	places(items: readonly Item[], flow: GridFlow): ReadonlyMap<string, Point>;
	/** The map lies on its page as it was put by hand: the lines go over it as it is. */
	byHand: boolean;
	/** How it was split the last time, or how to start. */
	from: GridSplit & { flow: GridFlow };
	/** The endless page's layouts, to choose one. */
	flows(now: GridFlow, pick: (f: GridFlow) => void): PanelChoice[];
	show(puts: readonly Omit<Put, "sheet">[], mode: "sheets" | "endless"): void;
	fit(): void;
	zoom(): number;
	cam(): Point;
	toPage(x: number, y: number): Point;
	follow(e: PointerEvent, on: { move: (d: Point, at: PointerEvent) => void; end: (moved: boolean, at: PointerEvent | null) => void }): void;
	finish(puts: readonly Omit<Put, "sheet">[] | null, how: GridSplit | null): void;
}

/** Room around the map on the endless page (px of the page). */
const AROUND = 80;

export class SplitMode {
	private readonly panel: HTMLElement;
	private readonly layer: HTMLElement;
	private kind: "auto" | "hand" = "auto";
	private count = 0;
	private size = 100;
	private both = false;
	private flow: GridFlow;
	private shrink = true;
	private cuts: Cut[] = [];
	/** The map on one page, for the lines. */
	private map: (Item & Point)[] = [];
	private page: Box = { x: 0, y: 0, w: 1, h: 1 };
	private made: { puts: Put[]; sheets: number; needed: number; size: number } = { puts: [], sheets: 0, needed: 0, size: 1 };
	private drawing: { from: Point; to: Point } | null = null;
	private timer = 0;
	private sizes = "";
	private checks = 0;

	constructor(private readonly host: SplitHost) {
		const { from } = host;
		this.kind = from.kind;
		this.count = from.count ?? 0;
		this.size = from.size ?? 100;
		this.both = !!from.both;
		this.flow = from.flow;
		this.shrink = !from.real;
		this.cuts = [...(from.cuts ?? [])];
		this.layer = host.stage.createDiv({ cls: "opc-gp-cuts" });
		this.layer.addEventListener("pointerdown", this.onDown);
		this.panel = host.el.createDiv({ cls: "opc-zg-panel opc-gp-panel opc-gp-split-panel" });
		for (const type of ["pointerdown", "wheel", "contextmenu"]) this.panel.addEventListener(type, (e) => e.stopPropagation());
		this.work(true);
		this.settle();
	}

	destroy(): void {
		this.host.el.win.clearTimeout(this.timer);
		this.panel.remove();
		this.layer.remove();
	}

	cancel(): void {
		this.host.finish(null, null);
	}

	private done(): void {
		this.host.finish(this.made.puts, { kind: this.kind, count: this.count, size: this.size, both: this.both, flow: this.flow, cuts: this.cuts, real: !this.shrink });
	}

	/** Cards that finish drawing change the grids' sizes: worked out again until they rest. */
	private settle(): void {
		this.timer = this.host.el.win.setTimeout(() => {
			if (this.drawing) return this.settle();
			if (this.sizesNow() !== this.sizes) this.work(true);
			if (++this.checks < 5) this.settle();
		}, 250);
	}

	private sizesNow(): string {
		return this.host.items().map((i) => `${i.id}:${Math.round(i.w)}x${Math.round(i.h)}`).join(" ");
	}

	/** Another page size, or other sizes of the grids: all again. */
	work(look = false): void {
		const items = this.host.items();
		this.sizes = this.sizesNow();
		if (this.kind === "auto") {
			this.made = autoSplit(items, this.host.paper(), this.count, this.size / 100, this.both);
			this.host.show(this.made.puts, "sheets");
		} else {
			const at = this.host.places(items, this.flow);
			this.map = items.map((i) => ({ ...i, ...(at.get(i.id) ?? { x: 0, y: 0 }) }));
			const x = Math.min(...this.map.map((i) => i.x)) - AROUND;
			const y = Math.min(...this.map.map((i) => i.y)) - AROUND;
			this.page = { x, y, w: Math.max(...this.map.map((i) => i.x + i.w)) + AROUND - x, h: Math.max(...this.map.map((i) => i.y + i.h)) + AROUND - y };
			this.host.show(this.map, "endless");
			this.cutUp();
		}
		if (look) this.host.fit();
		this.fill();
		this.place();
	}

	private cutUp(): void {
		const { puts, sheets } = sheetsOf(this.map, regions(this.page, this.cuts).areas, this.host.paper(), this.shrink);
		this.made = { puts, sheets, needed: sheets, size: 1 };
	}

	// ---------- the panel ----------

	private fill(): void {
		const { t } = this.host;
		const p = optionsPanel(this.panel, { title: t("gridPages.split"), closeLabel: t("gridPages.split.cancel"), close: () => this.cancel() });
		const kind = (k: "auto" | "hand") => () => {
			if (this.kind === k) return;
			this.kind = k;
			this.work(true);
		};
		p.choices([
			{ id: "split-auto", icon: "wand-2", label: t("gridPages.split.auto"), on: this.kind === "auto", run: kind("auto") },
			{ id: "split-hand", icon: "scissors", label: t("gridPages.split.hand"), on: this.kind === "hand", run: kind("hand") },
		]);
		if (this.kind === "auto") {
			p.title(t("gridPages.split.auto.title"), t("gridPages.split.auto.info"));
			const way = (both: boolean) => () => ((this.both = both), this.work());
			p.choices([
				{ id: "split-beside", icon: "arrow-right", label: t("gridPages.split.beside"), on: !this.both, run: way(false) },
				{ id: "split-both", icon: "move-diagonal-2", label: t("gridPages.split.both"), on: this.both, run: way(true) },
			]);
			const most = Math.max(2, Math.min(40, this.host.items().length));
			p.slider({ id: "split-count", label: t("gridPages.split.count"), min: 0, max: most, step: 1, value: this.count, show: (v) => (v ? String(v) : t("gridPages.split.needed", { n: String(this.made.needed) })), change: (v) => ((this.count = v), this.work()) });
			p.slider({ id: "split-size", label: t("gridPages.split.size"), min: 10, max: 100, step: 5, value: this.size, show: (v) => `${v}%`, change: (v) => ((this.size = v), this.work()) });
		} else {
			p.title(t("gridPages.split.hand.title"), t("gridPages.split.hand.info"));
			// Or put there to be dragged.
			const lines = this.panel.createDiv({ cls: "opc-gp-split-lines" });
			for (const dir of ["col", "row"] as const) {
				const b = lines.createEl("button", { cls: `opc-gp-split-${dir}` });
				setIcon(b.createSpan(), dir === "col" ? "separator-vertical" : "separator-horizontal");
				b.createSpan({ text: t(dir === "col" ? "gridPages.split.down" : "gridPages.split.across") });
				p.press(b, () => this.addLine(dir));
			}
			if (!this.host.byHand) {
				p.title(t("gridPages.flow"));
				p.choices(
					this.host.flows(this.flow, (f) => {
						// Lines drawn over another layout part nothing sensible.
						if (f !== this.flow) this.cuts = [];
						this.flow = f;
						this.work(true);
					}),
				);
			}
			p.title(t("gridPages.split.big"));
			const big = (shrink: boolean) => () => {
				this.shrink = shrink;
				this.cutUp();
				this.fill();
			};
			p.choices([
				{ id: "split-shrink", icon: "minimize-2", label: t("gridPages.split.shrink"), on: this.shrink, run: big(true) },
				{ id: "split-real", icon: "file-stack", label: t("gridPages.split.real"), on: !this.shrink, run: big(false) },
			]);
		}
		// What it comes to, in words.
		const least = Math.round(Math.min(1, ...this.made.puts.map((x) => x.s / (this.host.items().find((i) => i.id === x.id)?.s ?? 1))) * 100);
		this.panel.createDiv({ cls: "opc-gp-split-result", text: `${t("gridPages.split.result", { n: String(this.made.sheets) })}${least < 100 ? ` · ${t("gridPages.split.least", { k: String(least) })}` : ""}` });
		const row = this.panel.createDiv({ cls: "opc-gp-split-buttons" });
		const button = (cls: string, text: string, run: () => void, off = false) => {
			const b = row.createEl("button", { cls, text });
			b.disabled = off;
			p.press(b, run);
		};
		if (this.kind === "hand") button("opc-gp-split-back", t("gridPages.split.undo"), () => (this.cuts.pop(), this.changed()), !this.cuts.length);
		button("opc-gp-split-cancel", t("gridPages.split.cancel"), () => this.cancel());
		button("mod-cta opc-gp-split-done", t("gridPages.split.done"), () => this.done());
		p.done();
		// What was pressed is gone: Esc still has to reach the pages.
		this.host.el.focus({ preventScroll: true });
	}

	/** A line through the middle of what is seen, there to be dragged. */
	private addLine(dir: "row" | "col"): void {
		const r = this.host.stage.getBoundingClientRect();
		const p = this.host.toPage(r.left + r.width / 2, r.top + r.height / 2);
		const { page } = this;
		const down = dir === "col";
		const [lo, size, from, wide] = down ? [page.x, page.w, page.y, page.h] : [page.y, page.h, page.x, page.w];
		const mid = down ? p.x : p.y;
		const now = regions(page, this.cuts).areas.length;
		// Another line there already: a little further on.
		for (const by of [0, 0.12, -0.12, 0.24, -0.24, 0.36, -0.36]) {
			const at = Math.min(lo + size * 0.96, Math.max(lo + size * 0.04, mid)) + size * by;
			const c = besideGrids({ dir, at, from, to: from + wide }, this.map, 70 / this.host.zoom());
			if (this.cuts.some((o) => o.dir === dir && Math.abs(o.at - c.at) < size * 0.03) || regions(page, [...this.cuts, c]).areas.length <= now) continue;
			this.cuts.push(c);
			break;
		}
		this.changed();
	}

	private changed(): void {
		this.cutUp();
		this.fill();
		this.place();
	}

	// ---------- the lines ----------

	/** The camera or the lines changed: areas, their numbers and the lines where they are on screen. */
	place(): void {
		const { layer } = this;
		layer.toggle(this.kind === "hand");
		if (this.kind !== "hand") return;
		layer.empty();
		const z = this.host.zoom();
		const cam = this.host.cam();
		const px = (b: Box) => ({ left: `${(b.x - cam.x) * z}px`, top: `${(b.y - cam.y) * z}px`, width: `${b.w * z}px`, height: `${b.h * z}px` });
		const now = this.drawing ? this.cutOf(this.drawing.from, this.drawing.to) : null;
		const { areas, lines } = regions(this.page, now ? [...this.cuts, now] : this.cuts);
		const used = new Set(this.map.map((i) => areaOf(i, areas)));
		let n = 0;
		areas.forEach((a, i) => {
			// An area with no grid makes no sheet.
			if (!used.has(i)) return;
			const el = layer.createDiv({ cls: "opc-gp-area", attr: { "data-odd": String(n % 2) } });
			el.setCssStyles(px(a));
			el.createSpan({ cls: "opc-gp-area-n", text: String(++n) });
		});
		for (const l of lines) {
			const el = layer.createDiv({ cls: `opc-gp-cut${l.w ? "" : " is-down"}${now && l.cut === this.cuts.length ? " is-new" : ""}`, attr: { "data-cut": String(l.cut) } });
			el.setCssStyles({ left: `${(l.x - cam.x) * z}px`, top: `${(l.y - cam.y) * z}px`, ...(l.w ? { width: `${l.w * z}px` } : { height: `${l.h * z}px` }) });
			setIcon(el.createSpan({ cls: "opc-gp-cut-x", attr: { "aria-label": this.host.t("gridPages.split.delete") } }), "x");
		}
	}

	private cutOf(a: Point, b: Point): Cut | null {
		const z = this.host.zoom();
		const across = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
		if (Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * z < 14) return null;
		const c: Cut = across ? { dir: "row", at: (a.y + b.y) / 2, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) } : { dir: "col", at: (a.x + b.x) / 2, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) };
		return besideGrids(c, this.map, 70 / z);
	}

	private readonly onDown = (e: PointerEvent): void => {
		if (e.button > 0) return;
		e.preventDefault();
		e.stopPropagation();
		const line = (e.target as HTMLElement).closest<HTMLElement>(".opc-gp-cut");
		const n = line ? Number(line.dataset.cut) : -1;
		const old = this.cuts[n];
		const from = this.host.toPage(e.clientX, e.clientY);
		this.host.follow(e, {
			move: (d, at) => {
				if (old) this.cuts[n] = { ...old, at: old.at + (old.dir === "col" ? d.x : d.y) };
				else this.drawing = { from, to: this.host.toPage(at.clientX, at.clientY) };
				this.place();
			},
			end: (moved, at) => {
				const drawn = this.drawing;
				this.drawing = null;
				if (old) {
					// A line dragged moves; tapped, it goes.
					if (moved && at) this.cuts[n] = besideGrids(this.cuts[n]!, this.map, 70 / this.host.zoom());
					else if (at) this.cuts.splice(n, 1);
					else this.cuts[n] = old;
				} else if (moved && at && drawn) {
					const c = this.cutOf(drawn.from, drawn.to);
					// A line that parts nothing is not kept.
					if (c && regions(this.page, [...this.cuts, c]).areas.length > regions(this.page, this.cuts).areas.length) this.cuts.push(c);
				}
				this.changed();
			},
		});
	};
}
