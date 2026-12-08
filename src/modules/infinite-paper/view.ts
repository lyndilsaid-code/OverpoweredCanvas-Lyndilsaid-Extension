/**
 * The Infinite paper (Lyndilsaid Extension, Part 3, phase 1): a view of the canvas made for drawing,
 * over the board like the infinite map, with a zoom that goes far beyond the board's.
 *
 * - The camera is a board point and a zoom, in full precision (doubles). It stops where a board
 *   unit would get finer than the numbers can keep (render.ts: maxZoom), many thousands of times
 *   deeper than the board allows.
 * - Ink drawn here is the board's own ink (carrier cards), drawn through the drawing module. Each
 *   new stroke keeps its points at the size it was drawn on screen (`inkScale`, a power of two), so
 *   a line drawn a million times deep is stored as precisely as one drawn on the board.
 * - The pen and the mouse draw; fingers move (one) and zoom (two) at any time, even with the pen
 *   tool on; a palm resting while the pen writes is ignored (the drawing module's palm guard).
 * - Everything is drawn by render.ts on one 2D canvas, only what is on screen.
 */
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import { Notice, setIcon, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { inkHost, type InkSurface } from "../drawing/api";
import { carrierFrame } from "../drawing/carriers";
import { unpack } from "../../geometry/ink";
import { colorAt } from "../node-borders";
import { capturePointer, nodeType } from "../shared";
import { drawPaper, inkBucket, maxZoom, MIN_ZOOM, type DrawStats, type PaperCamera, type PaperCard, type PaperCarrier, type PaperTheme } from "./render";

export interface PaperHost {
	close(): void;
	/** The view moved: remember it (debounced by the host). */
	moved(cam: PaperCamera): void;
}

/** Zoom steps of the bar's buttons and of the wheel. */
/** The writing zoom kept for each note (this session): "back to my writing size". */
const writingZooms = new Map<string, number>();
const FLY_MS = 420;

/** A card's first line of text, as a label. */
function firstLine(text: string): string {
	for (const raw of text.split("\n")) {
		const line = raw.replace(/^[#>\-*+\s]+|[*_`~=]+/g, "").trim();
		if (line) return line.length > 80 ? `${line.slice(0, 80)}…` : line;
	}
	return "";
}

export class InfinitePaper {
	readonly el: HTMLElement;
	private readonly board: HTMLCanvasElement;
	private readonly g: CanvasRenderingContext2D | null;
	private readonly bar: HTMLElement;
	private zoomLabel: HTMLElement | null = null;
	private cam: PaperCamera;
	private cards: PaperCard[] = [];
	private carriers: PaperCarrier[] = [];
	private modelDirty = true;
	private theme: PaperTheme | null = null;
	private frame = 0;
	private fly = 0;
	private pointers = new Map<number, { x: number; y: number }>();
	private pan: { id: number; x: number; y: number } | null = null;
	private pinch: { d: number; mx: number; my: number } | null = null;
	private inking = false;
	/** "Write at this size": the next tap on a stroke takes the zoom it was written at. */
	private picking = false;
	private settleWaiters: (() => void)[] = [];
	/** The live stroke's layer (the drawing module's) and the frame of its units. */
	private preview: { layer: SVGGElement; frame: { x: number; y: number; s: number } } | null = null;
	private resizer: ResizeObserver;
	private size = { w: 0, h: 0, dpr: 1 };
	private destroyed = false;
	/** What the last frame drew (tests). */
	lastStats: DrawStats | null = null;
	lastDrawMs = 0;

	constructor(
		readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		private readonly host: PaperHost,
		start: PaperCamera | null,
	) {
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-paper" });
		this.board = this.el.createEl("canvas", { cls: "opc-paper-canvas" });
		this.g = this.board.getContext("2d");
		this.bar = this.el.createDiv({ cls: "opc-paper-bar", attr: { role: "toolbar" } });
		this.cam = start && [start.cx, start.cy, start.z].every(Number.isFinite) && start.z > 0 ? { ...start } : { cx: canvas.x, cy: canvas.y, z: canvas.scale || 1 };
		this.cam = this.clamp(this.cam);
		// "Write at this size": the tap goes to the picker before the pen can draw.
		this.el.addEventListener("pointerdown", this.onPick, true);
		this.el.addEventListener("pointerdown", this.onDown);
		this.el.addEventListener("pointermove", this.onMove);
		this.el.addEventListener("pointerup", this.onUp);
		this.el.addEventListener("pointercancel", this.onCancel);
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		this.el.addEventListener("keydown", this.onKey);
		this.el.addEventListener("contextmenu", (e) => e.preventDefault());
		this.el.tabIndex = -1;
		this.resizer = new ResizeObserver(() => this.request());
		this.resizer.observe(this.el);
		this.renderBar();
		this.request();
		this.el.focus({ preventScroll: true });
		// It opens ready to draw.
		if (!canvas.readonly) this.toggleInk();
	}

	// ---------- the model ----------

	/** The board changed: drawn again on the next frame. */
	boardChanged(): void {
		this.modelDirty = true;
		this.request();
	}

	/** Theme or settings changed. */
	refresh(): void {
		this.theme = null;
		this.boardChanged();
	}

	private build(): void {
		this.modelDirty = false;
		const cards: PaperCard[] = [];
		const carriers: PaperCarrier[] = [];
		for (const n of this.canvas.nodes.values()) {
			const extra = this.ctx.data.node(n).get();
			const type = nodeType(n);
			if (extra.kind === "ink" && type === "text") {
				carriers.push({ id: n.id, frame: carrierFrame(n, extra), strokes: extra.strokes ?? [], box: { x: n.x, y: n.y, width: n.width, height: n.height }, zIndex: n.zIndex });
				continue;
			}
			const label = type === "group" ? (n.label ?? "") : type === "text" ? firstLine(n.text ?? "") : type === "file" ? (n.file?.basename ?? n.filePath ?? "") : String((n.getData() as { url?: string }).url ?? "");
			const fill = n.color ? colorAt(n.nodeEl, n.color) : "";
			const usable = fill && !fill.includes("var(");
			cards.push({ id: n.id, x: n.x, y: n.y, w: n.width, h: n.height, fill: usable ? fill : "", border: usable ? fill : "", label, group: type === "group", zIndex: n.zIndex });
		}
		// Groups under everything, then the board's own order.
		cards.sort((a, b) => Number(b.group) - Number(a.group) || a.zIndex - b.zIndex);
		carriers.sort((a, b) => a.zIndex - b.zIndex);
		this.cards = cards;
		this.carriers = carriers;
	}

	private readTheme(): PaperTheme {
		const s = getComputedStyle(this.el);
		const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
		return {
			dark: this.el.doc.body.hasClass("theme-dark"),
			card: v("--background-primary-alt", "#f5f5f5"),
			border: v("--background-modifier-border", "#ccc"),
			text: v("--text-normal", "#222"),
			font: v("--font-text", "sans-serif"),
		};
	}

	// ---------- drawing ----------

	private request(): void {
		if (this.frame || this.destroyed) return;
		this.frame = this.el.win.requestAnimationFrame(() => {
			this.frame = 0;
			this.draw();
		});
	}

	/** Draws now (the next frame does it anyway; tests call it). */
	draw(): void {
		if (this.destroyed) return;
		const t0 = performance.now();
		if (this.modelDirty) this.build();
		const box = this.el.getBoundingClientRect();
		const dpr = this.el.win.devicePixelRatio || 1;
		const w = Math.max(1, Math.round(box.width));
		const h = Math.max(1, Math.round(box.height));
		if (w !== this.size.w || h !== this.size.h || dpr !== this.size.dpr) {
			this.size = { w, h, dpr };
			this.board.width = Math.round(w * dpr);
			this.board.height = Math.round(h * dpr);
			this.board.style.width = `${w}px`;
			this.board.style.height = `${h}px`;
		}
		this.theme ??= this.readTheme();
		if (this.g) this.lastStats = drawPaper(this.g, w, h, dpr, this.cam, this.cards, this.carriers, this.theme);
		this.placeLayer();
		this.updateZoomLabel();
		this.lastDrawMs = performance.now() - t0;
		const waiters = this.settleWaiters;
		this.settleWaiters = [];
		for (const done of waiters) done();
	}

	// ---------- the camera ----------

	private clamp(cam: PaperCamera): PaperCamera {
		const z = Math.min(maxZoom(cam.cx, cam.cy), Math.max(MIN_ZOOM, cam.z));
		return z === cam.z ? cam : { ...cam, z };
	}

	private mid(): { x: number; y: number } {
		const r = this.el.getBoundingClientRect();
		return { x: r.width / 2, y: r.height / 2 };
	}

	/** The board point under a point on screen (client px). */
	toBoard(clientX: number, clientY: number): { x: number; y: number } {
		const r = this.el.getBoundingClientRect();
		return { x: this.cam.cx + (clientX - r.left - r.width / 2) / this.cam.z, y: this.cam.cy + (clientY - r.top - r.height / 2) / this.cam.z };
	}

	camera(): PaperCamera {
		return { ...this.cam };
	}

	setCamera(cam: PaperCamera): void {
		if (![cam.cx, cam.cy, cam.z].every(Number.isFinite) || cam.z <= 0) return;
		this.cam = this.clamp(cam);
		this.host.moved(this.cam);
		this.request();
	}

	/** Zooms by `factor` keeping the point under (clientX, clientY) still. */
	zoomAt(factor: number, clientX: number, clientY: number): void {
		if (!Number.isFinite(factor) || factor <= 0) return;
		const p = this.toBoard(clientX, clientY);
		const r = this.el.getBoundingClientRect();
		const z = this.clamp({ ...this.cam, z: this.cam.z * factor }).z;
		this.setCamera({ z, cx: p.x - (clientX - r.left - r.width / 2) / z, cy: p.y - (clientY - r.top - r.height / 2) / z });
	}

	panBy(dx: number, dy: number): void {
		this.setCamera({ ...this.cam, cx: this.cam.cx - dx / this.cam.z, cy: this.cam.cy - dy / this.cam.z });
	}

	private zoomBy(factor: number): void {
		const r = this.el.getBoundingClientRect();
		this.flyTo({ ...this.cam, z: this.cam.z * factor }, r.left + r.width / 2, r.top + r.height / 2);
	}

	/** Glides to `to` (zoom evenly in scale). */
	flyTo(to: PaperCamera, _x?: number, _y?: number): void {
		this.stopFly();
		const from = { ...this.cam };
		const target = this.clamp(to);
		const t0 = performance.now();
		const la = Math.log(from.z);
		const lb = Math.log(target.z);
		const step = () => {
			const t = Math.min(1, (performance.now() - t0) / FLY_MS);
			const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
			const z = Math.exp(la + (lb - la) * e);
			// The middle keeps pace with the zoom (a long trip far out does not rush past close in).
			let w = e;
			if (Math.abs(lb - la) > 1e-6) w = (1 / from.z - 1 / z) / (1 / from.z - 1 / target.z);
			this.setCamera({ z, cx: from.cx + (target.cx - from.cx) * w, cy: from.cy + (target.cy - from.cy) * w });
			this.fly = t < 1 ? this.el.win.requestAnimationFrame(step) : 0;
		};
		this.fly = this.el.win.requestAnimationFrame(step);
	}

	private stopFly(): void {
		if (this.fly) this.el.win.cancelAnimationFrame(this.fly);
		this.fly = 0;
	}

	/** Back to the board's own size (100%) where the view is. */
	actualSize(): void {
		this.flyTo({ ...this.cam, z: 1 });
	}

	/** The whole drawing (ink and cards) in view. */
	fitAll(): void {
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		if (this.modelDirty) this.build();
		const add = (x: number, y: number, w: number, h: number) => {
			minX = Math.min(minX, x);
			minY = Math.min(minY, y);
			maxX = Math.max(maxX, x + w);
			maxY = Math.max(maxY, y + h);
		};
		for (const c of this.cards) add(c.x, c.y, c.w, c.h);
		for (const c of this.carriers) add(c.box.x, c.box.y, c.box.width, c.box.height);
		if (!Number.isFinite(minX)) return;
		const r = this.el.getBoundingClientRect();
		const z = Math.min((r.width * 0.9) / Math.max(1, maxX - minX), (r.height * 0.9) / Math.max(1, maxY - minY));
		this.flyTo({ cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, z });
	}

	// ---------- the bar ----------

	private renderBar(): void {
		const bar = this.bar;
		bar.empty();
		const t = this.ctx.t;
		const button = (icon: string, label: string, run: () => void, active = false) => {
			const b = bar.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.toggleClass("is-active", active);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				run();
			});
			return b;
		};
		const step = this.step();
		button("zoom-out", t("infinitePaper.zoomOut"), () => this.zoomBy(fasterFactor(1 / step, navSpeed.z)));
		this.zoomLabel = bar.createEl("button", { cls: "opc-paper-zoom", attr: { "aria-label": t("infinitePaper.actualSize") } });
		this.zoomLabel.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.zoomLabel.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.actualSize();
		});
		button("zoom-in", t("infinitePaper.zoomIn"), () => this.zoomBy(fasterFactor(step, navSpeed.z)));
		navSpeedHost.mountChip?.(bar, "clickable-icon opc-paper-button");
		button("maximize", t("infinitePaper.fit"), () => this.fitAll());
		// Writing at the same size: a zoom to come back to, and a stroke's own size.
		const key = this.canvas.view.file?.path ?? "";
		const kept = writingZooms.get(key);
		const keepBtn = button("bookmark", t(kept ? "infinitePaper.writingZoom.go" : "infinitePaper.writingZoom.keep"), () => {
			const z = writingZooms.get(key);
			if (z) this.zoomBy(z / this.cam.z);
			else this.keepWritingZoom();
		}, !!kept);
		// A long press (right click) keeps the zoom of now instead.
		keepBtn.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.keepWritingZoom();
		});
		let hold = 0;
		keepBtn.addEventListener("pointerdown", () => {
			hold = this.el.win.setTimeout(() => {
				hold = -1;
				this.keepWritingZoom();
			}, 600);
		});
		keepBtn.addEventListener("pointerup", (e) => {
			if (hold === -1) {
				e.preventDefault();
				keepBtn.addEventListener("click", (c) => c.stopImmediatePropagation(), { once: true, capture: true });
			}
			this.el.win.clearTimeout(hold);
			hold = 0;
		});
		button("pipette", t("infinitePaper.pickSize"), () => {
			this.picking = !this.picking;
			this.renderBar();
		}, this.picking);
		if (!this.canvas.readonly) {
			button("undo-2", t("infinitePaper.undo"), () => this.canvas.undo());
			button("redo-2", t("infinitePaper.redo"), () => this.canvas.redo());
			if (inkHost.api) button("pen-tool", t("drawing.command"), () => this.toggleInk(), this.inking);
		}
		button("x", t("infinitePaper.close"), () => this.host.close());
		this.updateZoomLabel();
	}

	private step(): number {
		const v = Number((this.ctx.settings as { zoomStep?: number }).zoomStep);
		return Number.isFinite(v) && v > 1 ? v : 1.6;
	}

	/** Keeps the zoom of now as this note's writing zoom (the bookmark button goes back to it). */
	private keepWritingZoom(): void {
		writingZooms.set(this.canvas.view.file?.path ?? "", this.cam.z);
		new Notice(this.ctx.t("infinitePaper.writingZoom.kept", { zoom: this.zoomText(this.cam.z) }));
		this.renderBar();
	}

	private zoomText(z: number): string {
		return z >= 0.01 ? `${Math.round(z * 100).toLocaleString()}%` : `1:${Math.round(1 / z).toLocaleString()}`;
	}

	/**
	 * "Write at this size": the stroke under (clientX, clientY), and the zoom at which the pen
	 * draws it again at the same size (its width over the pen's width). Null: no stroke there.
	 */
	private strokeZoomAt(clientX: number, clientY: number): number | null {
		if (this.modelDirty) this.build();
		const p = this.toBoard(clientX, clientY);
		const reach = 14 / this.cam.z;
		let best: { d: number; z: number } | null = null;
		for (const c of this.carriers) {
			const b = c.box;
			if (p.x < b.x - reach || p.y < b.y - reach || p.x > b.x + b.width + reach || p.y > b.y + b.height + reach) continue;
			const k = c.frame.s ?? 1;
			for (const s of c.strokes) {
				const width = s.size * k;
				for (const q of unpack(s.pts)) {
					const d = Math.hypot(q.x * k + c.frame.x - p.x, q.y * k + c.frame.y - p.y);
					if (d > reach + width / 2 || (best && d >= best.d)) continue;
					const pen = inkHost.api?.penSize?.(s.tool) ?? 0;
					if (pen > 0 && width > 0) best = { d, z: pen / width };
				}
			}
		}
		return best?.z ?? null;
	}

	private updateZoomLabel(): void {
		const el = this.zoomLabel;
		if (!el) return;
		const z = this.cam.z;
		const text = this.zoomText(z);
		if (el.textContent !== text) el.setText(text);
	}

	// ---------- input ----------

	private onPick = (e: PointerEvent) => {
		if (!this.picking || (e.target as HTMLElement).closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar")) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		this.picking = false;
		this.renderBar();
		const z = this.strokeZoomAt(e.clientX, e.clientY);
		if (z === null) return void new Notice(this.ctx.t("infinitePaper.pickSize.none"));
		// The point under the pen stays put; the pen now draws that stroke's width.
		this.stopFly();
		this.zoomAt(z / this.cam.z, e.clientX, e.clientY);
		new Notice(this.ctx.t("infinitePaper.pickSize.done", { zoom: this.zoomText(this.cam.z) }));
	};

	private onDown = (e: PointerEvent) => {
		if ((e.target as HTMLElement).closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar")) return;
		if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
		e.preventDefault();
		this.stopFly();
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		capturePointer(this.el, e.pointerId);
		if (this.pointers.size === 2) {
			const [a, b] = [...this.pointers.values()];
			this.pan = null;
			this.pinch = { d: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), mx: (a!.x + b!.x) / 2, my: (a!.y + b!.y) / 2 };
			return;
		}
		if (this.pointers.size > 2) return;
		this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
	};

	private onMove = (e: PointerEvent) => {
		if (!this.pointers.has(e.pointerId)) return;
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.pinch && this.pointers.size >= 2) {
			const [a, b] = [...this.pointers.values()];
			const d = Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y));
			const mx = (a!.x + b!.x) / 2;
			const my = (a!.y + b!.y) / 2;
			// The navigation speed is already in the fingers' positions (the speed layer moves them).
			this.panBy(mx - this.pinch.mx, my - this.pinch.my);
			this.zoomAt(d / this.pinch.d, mx, my);
			this.pinch = { d, mx, my };
			return;
		}
		const p = this.pan;
		if (!p || p.id !== e.pointerId) return;
		this.panBy((e.clientX - p.x) * navSpeed.k, (e.clientY - p.y) * navSpeed.k);
		p.x = e.clientX;
		p.y = e.clientY;
	};

	private onUp = (e: PointerEvent) => {
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.pan?.id === e.pointerId) this.pan = null;
		// One finger left after a pinch: it goes on moving the view.
		if (this.pointers.size === 1 && !this.pan) {
			const [id, p] = [...this.pointers][0]!;
			this.pan = { id, x: p.x, y: p.y };
		}
	};

	private onCancel = (e: PointerEvent) => {
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.pan?.id === e.pointerId) this.pan = null;
	};

	private onWheel = (e: WheelEvent) => {
		if ((e.target as HTMLElement).closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar")) return;
		e.preventDefault();
		this.stopFly();
		const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
		if (e.ctrlKey || e.metaKey) this.zoomAt(fasterFactor(Math.exp((-e.deltaY * unit) / 200), navSpeed.z), e.clientX, e.clientY);
		else this.panBy(-e.deltaX * unit * navSpeed.k, -e.deltaY * unit * navSpeed.k);
	};

	private onKey = (e: KeyboardEvent) => {
		if (e.key === "Escape" && !this.inking) {
			e.preventDefault();
			this.host.close();
		}
	};

	// ---------- ink ----------

	toggleInk(): void {
		const api = inkHost.api;
		if (!api) return;
		if (this.inking) {
			api.stop(this.canvas);
			return;
		}
		// The board's own drawing mode (or another view's) gives way.
		if (api.active(this.canvas)) api.stop(this.canvas);
		this.inking = true;
		this.el.addClass("is-inking");
		this.renderBar();
		api.start(this.canvas, this.inkSurface(), () => {
			this.inking = false;
			this.preview = null;
			this.el.removeClass("is-inking");
			if (!this.destroyed) this.renderBar();
		});
	}

	isInking(): boolean {
		return this.inking;
	}

	/** Puts the live stroke's layer where its units are on screen now. */
	private placeLayer(): void {
		const p = this.preview;
		if (!p) return;
		const r = this.mid();
		const m = this.cam.z * p.frame.s;
		const tx = (p.frame.x - this.cam.cx) * this.cam.z + r.x;
		const ty = (p.frame.y - this.cam.cy) * this.cam.z + r.y;
		p.layer.setAttribute("transform", `matrix(${m} 0 0 ${m} ${tx} ${ty})`);
	}

	/**
	 * Where the pen draws: anywhere on the paper, in board units. The pen keeps its width on screen
	 * at every zoom, and new ink is stored at the size it is drawn (inkScale).
	 */
	private inkSurface(): InkSurface {
		return {
			host: this.el,
			inkOnly: true,
			fingersNavigate: true,
			toCanvas: (x, y) => this.toBoard(x, y),
			scale: () => this.cam.z,
			penScale: () => 1 / this.cam.z,
			inkScale: () => inkBucket(this.cam.z),
			layerFrame: () => this.preview?.frame ?? { x: this.cam.cx, y: this.cam.cy, s: inkBucket(this.cam.z) },
			placePreview: (svg, layer, x, y) => {
				if (svg.parentElement !== this.el) this.el.insertBefore(svg, this.bar);
				// The layer's units start where the pen is, at the zoom's size: small numbers at any depth.
				const at = Number.isFinite(x) ? this.toBoard(x, y) : { x: this.cam.cx, y: this.cam.cy };
				this.preview = { layer, frame: { x: at.x, y: at.y, s: inkBucket(this.cam.z) } };
				this.placeLayer();
			},
			view: {
				get: () => this.camera(),
				set: (state) => this.setCamera(state as PaperCamera),
			},
			settled: () =>
				new Promise<void>((resolve) => {
					this.settleWaiters.push(resolve);
					this.boardChanged();
				}),
			pan: (dx, dy) => this.panBy(dx, dy),
			zoom: (factor, x, y) => this.zoomAt(factor, x, y),
		};
	}

	/** Draws a wave in the middle of the view with the pen tool, as a pen would (tutorial demo). */
	demoStroke(): void {
		if (!this.inking) this.toggleInk();
		const overlay = this.el.querySelector<HTMLElement>(".opc-ink-overlay");
		if (!overlay) return;
		const r = this.el.getBoundingClientRect();
		const id = 7001;
		const fire = (type: string, x: number, y: number) =>
			overlay.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure: 0.5, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		const x0 = r.left + r.width * 0.3;
		const y0 = r.top + r.height * 0.45;
		const n = 30;
		fire("pointerdown", x0, y0);
		for (let i = 1; i < n; i++) fire("pointermove", x0 + (r.width * 0.4 * i) / (n - 1), y0 + Math.sin(i / 3) * 30);
		fire("pointerup", x0 + r.width * 0.4, y0 + Math.sin((n - 1) / 3) * 30);
	}

	// ---------- the end ----------

	destroy(): void {
		this.destroyed = true;
		this.stopFly();
		if (this.frame) this.el.win.cancelAnimationFrame(this.frame);
		if (this.inking) inkHost.api?.stop(this.canvas);
		this.resizer.disconnect();
		this.el.remove();
		for (const done of this.settleWaiters) done();
		this.settleWaiters = [];
	}
}
