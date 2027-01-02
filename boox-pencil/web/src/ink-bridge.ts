/**
 * Tells the Android side what the Boox's own fast ink must do: with which pen, how wide on screen,
 * in which part of the screen, and when to stop. The page always draws and saves the stroke itself;
 * the fast ink only covers the wait until it shows.
 *
 * It is off whenever it could draw what is not a stroke: another tool, a menu or window open, a bar
 * under the pen (bars are left out of its area).
 */
import { inkHost } from "../../../src/modules/drawing/api";
import type { DrawingSettings, PenTool } from "../../../src/modules/drawing/toolbar";
import type { CanvasLike } from "../../../src/internals/types";
import { slowScreen } from "../../../src/modules/infinite-paper/api";
import { over } from "./obsidian";
import { startOnyxPencil } from "./onyx-pencil";
import { startTaps } from "./taps";

export interface NativeInk {
	/** True on a Boox whose fast ink answers. */
	fastInk(): boolean;
	/** What to do from now on, as JSON (InkState). */
	ink(state: string): void;
	/** The page changed without the pen (undo, a button): the fast ink on screen gives way to it. */
	refresh(): void;
	/** The fast ink is drawing now: the page need not draw the stroke under the pen. */
	drawing(): boolean;
	/** What was measured since the app started, a line for each thing. */
	report(): string;
	/** The last events, a line for each. */
	events(): string;
	/** Adds a line to them. */
	note(text: string): void;
	/** How the fast ink is done: 0 = off, 1 and 2 = two ways to compare. */
	method(): number;
	setMethod(way: number): void;
	/** The pencil: 0 = the Boox's own; 1 and 2 = ours, on screen in two ways to compare. */
	pencilWay(): number;
	setPencilWay(way: number): void;
	/** Opens the pencil test. */
	openTest(): void;
	/** Draws a stroke with the Boox's own pen (onyx-pencil.ts). */
	pencil(stroke: string): string;
	/** The view moves: the screen must show it, and fast. */
	moved(): void;
	/** It came to rest, and the sheet is about to be drawn sharp. */
	rested?(): void;
	/** One full refresh of the screen. */
	clean(): void;
	/** Touches on the sheet: 0 = fingers always, 1 = not while the pen is in use, 2 = only the pen. */
	hand(): number;
	setHand(way: number): void;
	/** The panel cleans itself: 0 = never, 1 = when nobody touches it, 2 = after each move. */
	panel?(): number;
	setPanel?(way: number): void;
	cleaning(): number;
	setCleaning(way: number): void;
}
export interface InkState {
	on: boolean;
	/** No sheet is open: the page is the list of sheets. */
	home?: boolean;
	/** Why not, for the report. */
	why?: string;
	/** A pen draws, but too wide for the fast ink. */
	wide?: boolean;
	/** Parts of the page in screen pixels: [left, top, right, bottom]. */
	area?: number[];
	/** Bars and buttons over the page. */
	out?: number[][];
	pen?: string;
	/** Width on screen, pixels. */
	width?: number;
	/** Pressure is off. */
	even?: boolean;
	/** 0–1 of black, for pens that are lighter. */
	color?: string;
}
const PENS: readonly string[] = ["pen", "fountain", "ballpoint", "pencil", "marker"];
/** Wider than this on screen the fast ink is slow or wrong: the page alone draws. */
const WIDEST = 90;
const BARS = ".app-bar, .opc-ink-toolbar, .opc-ink-pop, .opc-ink-more, .opc-lasso-menu, .canvas-card-menu, .canvas-control-group, .opc-paper-bar, .opc-paper-side, .opc-pages-bar, .opc-note-head, .opc-note-cloud, .opc-note-grip, .opc-sound, .opc-book-note-head, .notice";
/** What the pen writes on: the infinite paper, or a note between the lines of a book. */
const SHEETS = ".opc-ink-overlay, .opc-note-pad.is-writing";
/** What may cover much of a sheet, or hold one itself. */
const PANELS = ".opc-reader-window, .opc-reader-window-tab, .opc-reader-box";

/** The firmware's ink shows strokes the sheet has not drawn: drawing it now would be seen as a refresh. */
let holding = false;
/** The sheet draws what it held back: something else than a stroke is about to be seen. */
export function showSheet(why: string): void {
	if (!holding) return;
	holding = false;
	native?.note?.(`foglio ridisegnato: ${why}`);
	slowScreen.held?.();
	inkHost.pad?.show();
}

const native = (window as unknown as { Native?: Partial<NativeInk> }).Native;

/** The pen is over the paper again: the note between the lines waits (the pad takes the ink back itself). */
function leavePad(e: PointerEvent): void {
	if (!inkHost.pad || !(e.target as HTMLElement).closest?.(".opc-ink-overlay")) return;
	showSheet("un altro foglio");
	inkHost.pad.show();
	inkHost.pad = null;
}

export function startInkBridge(canvas: () => CanvasLike | null, settings: () => DrawingSettings | null): void {
	startTaps((text) => native?.note?.(text));
	if (!native?.ink) return;
	// The Boox's screen takes long to show a change: less to draw while the sheet moves.
	if (native.fastInk?.()) {
		slowScreen.movingDpr = 1.25;
		slowScreen.frameMs = 70;
		slowScreen.sharpPan = true;
		inkHost.shownElsewhere = () => native.drawing?.() ?? false;
		inkHost.noRing = true;
		document.body.addClass("is-boox");
		let told = 0;
		slowScreen.hold = () => holding;
		window.addEventListener("pointerdown", (e) => {
			if (e.pointerType !== "pen" || !(e.target as HTMLElement).closest?.(SHEETS)) return;
			leavePad(e);
			// The pen's other end, or its button, rubs out: that must be seen.
			if (e.button === 0 && !(e.buttons & 34) && native.drawing?.()) holding = true;
			else showSheet("gomma");
		}, true);
		window.addEventListener("pointerover", (e) => e.pointerType === "pen" && leavePad(e), true);
		window.addEventListener("keydown", () => showSheet("tastiera"), true);
		// Did the sheet change on screen when the pen lifted, although it should not?
		let press = 0;
		window.addEventListener("pointerdown", () => press++, true);
		window.addEventListener("pointerup", (e) => {
			if (e.pointerType !== "pen" || !holding) return;
			const [was, at] = [slowScreen.painted, press];
			window.setTimeout(() => {
				const n = slowScreen.painted - was;
				if (at === press) native.note?.(n ? `dopo il tratto il foglio si è ridisegnato ${n} volte` : "dopo il tratto il foglio è rimasto fermo");
			}, 900);
		}, true);
		slowScreen.onMove = () => {
			if (holding) native.note?.("foglio ridisegnato: si muove");
			if (holding) inkHost.pad?.show();
			holding = false;
			const now = performance.now();
			if (now - told < 150) return;
			told = now;
			native.moved?.();
		};
		slowScreen.onRest = () => {
			told = 0;
			native.rested?.();
		};
		startOnyxPencil(native);
		inkHost.onShape = () => {
			showSheet("forma riconosciuta");
			window.setTimeout(() => native.refresh?.(), 30);
		};
	}
	let last = "";
	const px = window.devicePixelRatio || 1;
	const box = (el: Element) => {
		const r = el.getBoundingClientRect();
		return [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v * px));
	};
	/** The pen is on a note between the lines of a book. */
	const padState = (pad: { left: number; top: number; right: number; bottom: number }, no: (why: string) => InkState): InkState => {
		if (over.size > 0 || document.querySelector(".opc-ink-pop, .opc-ink-more")) return no("menu o finestra aperta");
		const pen = inkHost.pad?.pen();
		if (!pen) return no("gomma su una nota");
		if (!PENS.includes(pen.tool)) return no(`altro strumento (${pen.tool})`);
		if (pen.opacity !== undefined || (pen.dash && pen.tool !== "pencil")) return no("penna trasparente o tratteggiata");
		const width = pen.size * px;
		if (!(width > 0) || width > WIDEST) return { on: false, why: "tratto troppo largo", wide: true };
		const out = Array.from(document.querySelectorAll(`${BARS}, ${PANELS}, .opc-reader-bar, .opc-reader-selbar`), box).filter(([l, t, r, b]) => r! > l! && b! > t!);
		return { on: true, area: [pad.left, pad.top, pad.right, pad.bottom].map((v) => Math.round(v * px)), out, pen: pen.tool, width: Math.round(width * 10) / 10, color: pen.color, even: !pen.pressure };
	};
	const state = (): InkState => {
		const c = canvas();
		const s = settings();
		const no = (why: string): InkState => ({ on: false, why });
		const pad = inkHost.pad?.box();
		if (pad) return padState(pad, no);
		if (!c || !s) return { ...no("nessun foglio aperto"), home: true };
		if (over.size > 0 || document.querySelector(".opc-ink-pop, .opc-ink-more, .opc-paper-ask, .opc-paper-edit, .opc-note-text")) return no("menu o finestra aperta");
		if (c.readonly || !inkHost.api?.active(c)) return no("penna non attiva");
		if (!PENS.includes(s.tool)) return no(`altro strumento (${s.tool})`);
		if (document.querySelector(".opc-ruler")) return no("righello");
		if (s.opacity !== null || (s.dash && s.tool !== "pencil")) return no("penna trasparente o tratteggiata");
		const surface = inkSurfaceOf(c);
		if (!surface) return no("penna non attiva");
		const width = s.sizes[s.tool as PenTool] * surface.scale() * (surface.penScale?.() ?? 1) * px;
		if (!(width > 0) || width > WIDEST) return { on: false, why: "tratto troppo largo", wide: true };
		// The sheet, or the window a note is open in.
		const area = box(surface.host ?? c.wrapperEl);
		const size = ([l, t, r, b]: number[]) => (r! - l!) * (b! - t!);
		const bars = Array.from(document.querySelectorAll(BARS), box).filter(([l, t, r, b]) => r! > l! && b! > t!);
		// A layer as large as the sheet is no bar: left out, the fast ink would draw nowhere (as in 0.3 and 0.4).
		const out = bars.filter((b) => size(b) < size(area) / 2);
		const host = surface.host ?? c.wrapperEl;
		for (const p of Array.from(document.querySelectorAll(PANELS))) {
			const b = box(p);
			if (!p.contains(host) && b[2]! > b[0]! && b[3]! > b[1]!) out.push(b);
		}
		return { on: true, area, out, pen: s.tool, width: Math.round(width * 10) / 10, color: s.color, even: !s.pressure };
	};
	const tell = () => {
		const now = JSON.stringify(state());
		if (now === last) return;
		// Another pen or color leaves the ink where it is; the rest shows the page.
		const look = (v: string) => {
			const { on, area, out } = JSON.parse(v || "{}") as InkState;
			return JSON.stringify({ on, area, out });
		};
		if (look(now) !== look(last)) showSheet("altro strumento, barra o menu");
		last = now;
		native.ink!(now);
	};
	// Asked often rather than from every place that could change it: a press, a menu, a zoom.
	window.setInterval(tell, 120);
	for (const type of ["pointerup", "click"])
		window.addEventListener(type, (e) => {
			const button = type === "click" && !(e.target as HTMLElement).closest?.(SHEETS);
			if (button) showSheet("pulsante");
			window.setTimeout(tell, 0);
			// Once what the button does is on the page.
			if (button) requestAnimationFrame(() => native.refresh?.());
		}, true);
}

/** The surface the pen is on now (the paper's), noted as the drawing module gets it. */
const surfaces = new WeakMap<object, { host?: HTMLElement; scale(): number; penScale?(): number }>();
export function watchSurfaces(): void {
	const api = inkHost.api;
	if (!api) return;
	const start = api.start.bind(api);
	api.start = (canvas, surface, onEnd) => {
		surfaces.set(canvas, surface);
		start(canvas, surface, onEnd);
	};
}
const inkSurfaceOf = (canvas: CanvasLike) => surfaces.get(canvas);
