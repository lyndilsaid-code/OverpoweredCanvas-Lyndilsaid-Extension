/**
 * A small sheet for the pen inside a page of text (notes between the lines). It writes with the pens
 * of the drawing bar, and grows when the writing comes near its foot. A finger scrolls the book.
 */
import type { Stroke } from "../../data/schema";
import { eraseFrom, hitsStroke, pack, unpack, type InkPoint } from "../../geometry/ink";
import { penSamples } from "../../core/pen-samples";
import { PEN_GRACE_MS } from "../../ui/palm-guard";
import { inkHost, type InkPad, type PadPen } from "../drawing/api";
import { paintStroke } from "../drawing/paint";
import { slowScreen } from "../infinite-paper/api";
import { capturePointer, randomId } from "../shared";

export interface PadInk {
	w: number;
	h: number;
	strokes: Stroke[];
}

export const PAD_HEIGHT = 170;
/** Writing this near the foot makes the sheet longer, by this much (px). */
const NEAR_FOOT = 44;
const LONGER = 110;
const GROW_MS = 500;
const UNDO = 100;
/** Widest canvas side (px): a longer one fails on a tablet. */
const MOST = 4000;

const PLAIN: PadPen = { tool: "pen", color: "#1e1e1e", size: 3, pressure: true };

function lowest(ink: PadInk): number {
	let low = 0;
	for (const s of ink.strokes) for (let i = 1; i < s.pts.length; i += 3) low = Math.max(low, s.pts[i]! + s.size / 2);
	return low;
}
/** The height its strokes need to be read. */
export const inkFoot = (ink: PadInk): number => Math.min(ink.h, Math.ceil(lowest(ink) + 12));

/** How tall the sheet must be for these strokes (its own units). */
export function padHeight(ink: PadInk): number {
	const low = lowest(ink);
	return low > ink.h - NEAR_FOOT ? Math.ceil(low + LONGER) : ink.h;
}

export class NotePad implements InkPad {
	readonly el: HTMLElement;
	private readonly canvas: HTMLCanvasElement;
	private readonly live: HTMLCanvasElement;
	private past: Stroke[][] = [];
	private points: InkPoint[] = [];
	private press: { id: number; erase: boolean; before: Stroke[] } | null = null;
	private finger: { id: number; y: number; x: number } | null = null;
	private penAt = -Infinity;
	private frame = 0;
	private grow = 0;
	/** Strokes not painted yet: a fast screen of its own shows them. */
	private held = false;
	private scroller: HTMLElement | null = null;
	erasing = false;
	editable = false;
	private seen: ResizeObserver;

	constructor(parent: HTMLElement, private ink: PadInk, private readonly host: { dark(): boolean; changed(ink: PadInk): void; drawn(): void }) {
		this.el = parent.createDiv({ cls: "opc-note-pad" });
		this.canvas = this.el.createEl("canvas");
		this.live = this.el.createEl("canvas", { cls: "opc-note-pad-live" });
		this.el.addEventListener("pointerdown", (e) => this.down(e));
		// A pen that comes over it: the fast ink of a screen that has one is made ready here.
		this.el.addEventListener("pointerenter", (e) => {
			if (this.editable && e.pointerType === "pen") inkHost.pad = this;
		});
		this.el.addEventListener("pointermove", (e) => this.move(e));
		this.el.addEventListener("pointerup", (e) => this.up(e));
		this.el.addEventListener("pointercancel", (e) => this.up(e));
		this.el.addEventListener("contextmenu", (e) => this.editable && e.preventDefault());
		// The Pencil would scroll the book.
		for (const type of ["touchstart", "touchmove"] as const) this.el.addEventListener(type, (e) => this.editable && e.preventDefault(), { passive: false });
		this.seen = new ResizeObserver(() => this.fit());
		this.seen.observe(this.el);
	}

	setInk(ink: PadInk): void {
		if (this.press) return;
		this.ink = ink;
		this.fit();
	}

	get strokes(): readonly Stroke[] {
		return this.ink.strokes;
	}

	/** Screen px per unit of the sheet: a sheet written on a wider column is made smaller, never larger. */
	private scale(): number {
		return Math.min(1, (this.el.clientWidth || this.ink.w) / this.ink.w);
	}

	private dpr(): number {
		return this.el.win.devicePixelRatio || 1;
	}

	private fit(): void {
		const w = this.el.clientWidth;
		if (!w) return;
		// A sheet with nothing on it is as wide as the column now.
		if (!this.ink.strokes.length) this.ink = { ...this.ink, w };
		// Only read: no empty room under the writing.
		const h = Math.round((this.editable ? this.ink.h : inkFoot(this.ink)) * this.scale());
		this.el.style.height = `${h}px`;
		const dpr = Math.min(this.dpr(), MOST / Math.max(w, h));
		for (const c of [this.canvas, this.live]) {
			const [cw, ch] = [Math.round(w * dpr), Math.round(h * dpr)];
			if (c.width !== cw || c.height !== ch) [c.width, c.height] = [cw, ch];
		}
		this.paint();
	}

	private context(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; k: number } | null {
		const g = c.getContext("2d");
		if (!g || !c.width) return null;
		g.setTransform(1, 0, 0, 1, 0, 0);
		g.clearRect(0, 0, c.width, c.height);
		const k = (c.width / Math.max(1, this.el.clientWidth)) * this.scale();
		g.setTransform(k, 0, 0, k, 0, 0);
		return { g, k };
	}

	paint(): void {
		this.held = false;
		const at = this.context(this.canvas);
		if (at) for (const s of this.ink.strokes) paintStroke(at.g, s, this.host.dark(), at.k);
		this.context(this.live);
	}

	// ---------- InkPad ----------

	box(): { left: number; top: number; right: number; bottom: number } | null {
		if (!this.editable || !this.el.isConnected) return null;
		const r = this.el.getBoundingClientRect();
		const s = (this.scroller ??= this.el.closest<HTMLElement>(".opc-pdf-scroll"))?.getBoundingClientRect();
		const b = { left: Math.max(r.left, s?.left ?? 0), top: Math.max(r.top, s?.top ?? 0), right: Math.min(r.right, s?.right ?? Infinity), bottom: Math.min(r.bottom, s?.bottom ?? Infinity) };
		return b.right - b.left > 4 && b.bottom - b.top > 4 ? b : null;
	}

	pen(): PadPen | null {
		if (this.erasing) return null;
		const p = this.current();
		return { ...p, size: p.size * this.scale() };
	}

	show(): void {
		if (this.held) this.paint();
	}

	private current(): PadPen {
		const pens = inkHost.api?.pens?.();
		return pens?.list[pens.at] ?? PLAIN;
	}

	// ---------- writing ----------

	setEditable(on: boolean): void {
		this.editable = on;
		this.el.toggleClass("is-writing", on);
		if (on) inkHost.pad = this;
		else {
			this.fit();
			this.cancel();
			if (inkHost.pad === this) inkHost.pad = null;
			this.show();
		}
	}

	private at(e: PointerEvent): InkPoint {
		const r = this.el.getBoundingClientRect();
		// (A page being pinched is shown scaled.)
		const k = this.scale() * (r.width / Math.max(1, this.el.offsetWidth) || 1);
		return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, p: e.pointerType === "mouse" ? 0.5 : e.pressure, ...(e.pointerType === "pen" ? { tiltX: e.tiltX, tiltY: e.tiltY } : {}) };
	}

	private down(e: PointerEvent): void {
		if (!this.editable) return;
		e.preventDefault();
		e.stopPropagation();
		const finger = e.pointerType === "touch";
		if (finger) {
			// A palm beside the pen does nothing.
			if (this.press || performance.now() - this.penAt < PEN_GRACE_MS) return;
			if (this.penAt > 0 || (inkHost.api?.penOnly?.() ?? true)) {
				this.finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
				return;
			}
		}
		if (e.pointerType === "mouse" && e.button !== 0) return;
		if (!finger) {
			this.penAt = performance.now();
			this.finger = null;
		}
		inkHost.pad = this;
		window.clearTimeout(this.grow);
		capturePointer(this.el, e.pointerId);
		const erase = this.erasing || e.button === 5 || !!(e.buttons & 34);
		if (erase) this.show();
		this.press = { id: e.pointerId, erase, before: this.ink.strokes };
		this.points = [this.at(e)];
		if (erase) this.rub(this.points[0]!);
	}

	private move(e: PointerEvent): void {
		const f = this.finger;
		if (f && f.id === e.pointerId) {
			const el = (this.scroller ??= this.el.closest<HTMLElement>(".opc-pdf-scroll"));
			if (this.held) this.show();
			slowScreen.onMove?.();
			if (el) el.scrollTop -= e.clientY - f.y;
			[f.x, f.y] = [e.clientX, e.clientY];
			return;
		}
		if (!this.press || this.press.id !== e.pointerId) return;
		e.stopPropagation();
		if (e.pointerType !== "touch") this.penAt = performance.now();
		for (const q of penSamples(e)) {
			const p = this.at(q);
			if (this.press.erase) this.rub(p);
			else this.points.push(p);
		}
		if (!this.press.erase && !inkHost.shownElsewhere?.()) this.frame ||= this.el.win.requestAnimationFrame(() => this.drawLive());
	}

	private up(e: PointerEvent): void {
		if (this.finger?.id === e.pointerId) this.finger = null;
		const press = this.press;
		if (!press || press.id !== e.pointerId) return;
		e.stopPropagation();
		this.press = null;
		this.el.win.cancelAnimationFrame(this.frame);
		this.frame = 0;
		if (e.pointerType !== "touch") this.penAt = performance.now();
		if (press.erase) {
			if (this.ink.strokes !== press.before) this.done(press.before);
			return;
		}
		const points = this.points;
		this.points = [];
		if (points.length === 1) points.push({ ...points[0]!, x: points[0]!.x + 0.1 });
		const s = this.stroke(points, randomId(8));
		this.ink = { ...this.ink, strokes: [...this.ink.strokes, s] };
		// On a screen with fast ink of its own the stroke is there already: drawn here when that gives way.
		if (slowScreen.hold?.()) this.held = true;
		else {
			const g = this.canvas.getContext("2d");
			if (g) paintStroke(g, s, this.host.dark(), g.getTransform().a);
			this.context(this.live);
		}
		this.done(press.before);
	}

	private cancel(): void {
		if (this.press?.erase && this.ink.strokes !== this.press.before) this.done(this.press.before);
		this.press = null;
		this.points = [];
		this.context(this.live);
	}

	private stroke(points: InkPoint[], id: string): Stroke {
		const pen = this.current();
		const even = !pen.pressure;
		const grain = pen.tool === "pencil" ? { grain: 1 / (this.scale() * this.dpr()) } : {};
		return { id, tool: pen.tool, color: pen.color, size: pen.size, smoothing: pen.smoothing ?? 0.5, ...(even ? { uniform: true } : {}), ...(pen.opacity !== undefined ? { opacity: pen.opacity } : {}), ...(pen.dash && pen.tool !== "pencil" ? { dash: pen.dash } : {}), ...grain, ...pack(points, 2) };
	}

	private drawLive(): void {
		this.frame = 0;
		const at = this.press && this.points.length > 1 ? this.context(this.live) : null;
		if (at) paintStroke(at.g, this.stroke(this.points, "live"), this.host.dark(), at.k);
	}

	private rub(p: InkPoint): void {
		const r = 9 / this.scale();
		const next: Stroke[] = [];
		let hit = false;
		for (const s of this.ink.strokes) {
			const pts = unpack(s.pts, s.tilt);
			if (!hitsStroke(p, r, pts, s.size)) {
				next.push(s);
				continue;
			}
			hit = true;
			for (const run of eraseFrom(pts, p, r + s.size / 2)) if (run.length > 1) next.push({ ...s, id: randomId(8), tilt: undefined, ...pack(run, 2) });
		}
		if (!hit) return;
		this.ink = { ...this.ink, strokes: next };
		this.paint();
	}

	private done(before: Stroke[]): void {
		this.past.push(before);
		if (this.past.length > UNDO) this.past.shift();
		this.host.changed(this.ink);
		this.host.drawn();
		this.longer();
	}

	/** More room once the pen rests (never under a stroke). */
	private longer(): void {
		window.clearTimeout(this.grow);
		if (padHeight(this.ink) === this.ink.h) return;
		this.grow = window.setTimeout(() => {
			if (this.press) return;
			this.ink = { ...this.ink, h: padHeight(this.ink) };
			this.host.changed(this.ink);
			this.fit();
		}, GROW_MS);
	}

	canUndo(): boolean {
		return this.past.length > 0;
	}

	undo(): void {
		const was = this.past.pop();
		if (!was) return;
		this.ink = { ...this.ink, strokes: was };
		this.host.changed(this.ink);
		this.paint();
		this.host.drawn();
	}

	destroy(): void {
		window.clearTimeout(this.grow);
		this.setEditable(false);
		this.seen.disconnect();
		for (const c of [this.canvas, this.live]) c.width = c.height = 0;
		this.el.remove();
	}
}
