import { layersHost } from "../layers/api";
import { PX_PER_MM } from "../paper/layout";
import { Ruler } from "./ruler";
import type { Along } from "./ruler-geometry";
import { inkWordsHost } from "../ink-words/api";
import { Menu, Notice } from "obsidian";
import { isPrivatePage, pagesHost } from "../pages/api";
import { TextPromptModal } from "../../ui/text-prompt";
import { syncCanvasRect } from "../../core/canvas-rect";
import { defineModule, type ModuleContext } from "../../core/module";
import type { I18nKey, Translate } from "../../i18n";
import type { Point, Stroke } from "../../data/schema";
import { bounds, eraseFrom, hitsStroke, lassoed, recognize, strokePath, transform, type InkPoint, type RecognizedShape } from "../../geometry/ink";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { attachTarget } from "../free-lines/attach";
import { cornersOf, lineNodeData, shapeNodeData, snapEnds, type P } from "../free-lines/model";
import { capturePointer, claimTool, mutate, nodeType, randomId, releaseTool, selectedNodes } from "../shared";
import { anchorOf, enableAnchors, stickyTargets } from "./anchors";
import { cardUnder } from "./stick";
import { absolutePoints, CARRIER_TEXT, carrierFrame, makeStroke, refit, scaleStrokes, shiftStroke, type Fit, type Frame } from "./carriers";
import { renderInk } from "./render";
import { clipOf, inkClip, pasteScale, type InkClip } from "./ink-clip";
import { inkToPage } from "./to-page";
import { LassoMenu, type LassoItem } from "./lasso-menu";
import { DRAWING_DEFAULTS, INK_DEFAULT, InkToolbar, MAX_SIZE, MIN_SIZE, PALETTE, PEN_KINDS, PEN_TOOLS, sanitizePens, upgradeBar, type DrawingSettings, type InkTool, type PenTool } from "./toolbar";
import { logError, logTrace } from "../../core/log";
import { grainAreas } from "../../geometry/grain";
import { GrainSvg } from "./grain";
import { inkHost, type InkSurface } from "./api";
import { enableInkTools } from "./ink-tools";
import { enableInkText } from "./ink-text";
import { enableEmbed } from "./embed";
import { blurTextFields, PalmGuard } from "../../ui/palm-guard";
import { showPicker } from "../../ui/picker";
import { isNode } from "../../core/canvas-ui";
import { penSamples, samplesIn } from "../../core/pen-samples";
import { checkLine, checkStroke, SampleCount } from "../../geometry/ink-check";

type Ctx = ModuleContext<DrawingSettings>;

function isCarrier(ctx: Ctx, node: CanvasNodeLike): boolean {
	return nodeType(node) === "text" && ctx.data.node(node).get().kind === "ink";
}

/** Names the palette colors for people; other colors stay as they are. */
const COLOR_KEYS: Record<string, I18nKey> = {
	[INK_DEFAULT]: "drawing.color.black",
	"#e03131": "drawing.color.red",
	"#f08c00": "drawing.color.orange",
	"#ffd43b": "drawing.color.yellow",
	"#2f9e44": "drawing.color.green",
	"#1971c2": "drawing.color.blue",
	"#7048e8": "drawing.color.purple",
	"#ffffff": "drawing.color.white",
};
function colorName(t: Translate, color: string): string {
	const key = COLOR_KEYS[color.toLowerCase()];
	return key ? t(key) : color;
}

/** Lines and shapes in the default ink color keep the theme's text color instead. */
const cardColor = (color: string) => (color === INK_DEFAULT ? undefined : color);

/** Converts PointerEvent tilt data (tiltX/Y or altitude/azimuth) to degrees. */
function tiltOf(evt: PointerEvent): { tiltX?: number; tiltY?: number } {
	if (evt.tiltX || evt.tiltY) return { tiltX: evt.tiltX, tiltY: evt.tiltY };
	const e = evt as PointerEvent & { altitudeAngle?: number; azimuthAngle?: number };
	if (typeof e.altitudeAngle === "number" && typeof e.azimuthAngle === "number" && e.altitudeAngle < Math.PI / 2) {
		const tilt = 90 - (e.altitudeAngle * 180) / Math.PI;
		return { tiltX: Math.round(tilt * Math.cos(e.azimuthAngle)), tiltY: Math.round(tilt * Math.sin(e.azimuthAngle)) };
	}
	return {};
}

/** Pen eraser end, or the barrel button held while drawing. */
function eraserInput(evt: PointerEvent): boolean {
	return evt.pointerType === "pen" && ((evt.buttons & 32) !== 0 || evt.button === 5 || (evt.buttons & 2) !== 0);
}

/** The pen has rested this long (ms) before a stroke is measured for the debug log. */
const LOG_REST_MS = 1500;

/** Pen samples closer than this (screen px) to the previous one replace it instead of adding a point. */
const MERGE_PX = 0.5;

/**
 * Adds a pen sample to a stroke. Pens report 120–240 samples a second, many of them less than a
 * pixel apart. The last point is provisional: while the pen stays within `merge` of the point
 * before it, each new sample replaces it (the stroke still ends exactly under the pen); once it
 * gets farther, the sample is added. Kept points are thus at least `merge` apart, slow strokes
 * keep their shape, and the live preview and the stored stroke use the same points, so what is
 * drawn on pen-up is exactly what was shown. The first point always stays.
 */
export function addPoint(points: InkPoint[], next: InkPoint, merge: number): void {
	const kept = points[points.length - 2];
	if (kept && merge > 0 && Math.hypot(next.x - kept.x, next.y - kept.y) < merge) points[points.length - 1] = next;
	else points.push(next);
}

/** Two frames: what was rendered now is on screen. */
function nextPaint(win: Window): Promise<void> {
	return new Promise((resolve) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())));
}

/** The board as a surface to draw on. */
function boardSurface(canvas: CanvasLike): InkSurface {
	return {
		host: canvas.wrapperEl,
		toCanvas: (x, y) => canvas.posFromEvt({ clientX: x, clientY: y } as MouseEvent),
		scale: () => canvas.scale,
		placePreview: (svg) => {
			// Last in the board, above every card (see styles.css), and as big as the part of the
			// board on screen (and around it): a tiny layer with overflowing content is not seen as
			// covering cards that have a compositing layer of their own (iPad: cards whose text
			// scrolls), and the stroke would be painted under them.
			if (svg.parentElement !== canvas.canvasEl || svg.nextElementSibling) canvas.canvasEl.appendChild(svg);
			coverView(canvas, svg);
		},
		pan: (dx, dy) => canvas.setViewport(canvas.x - dx / canvas.scale, canvas.y - dy / canvas.scale, canvas.zoom),
		view: {
			get: () => ({ x: canvas.x, y: canvas.y, zoom: canvas.zoom }),
			set: (state) => {
				const v = state as { x: number; y: number; zoom: number };
				canvas.setViewport(v.x, v.y, v.zoom);
			},
		},
		settled: () => nextPaint(canvas.wrapperEl.win),
	};
}

/**
 * Sizes the preview layer to the board area on screen, twice as wide and high around it (the
 * view may move while drawing), in board units; its viewBox keeps board coordinates.
 */
function coverView(canvas: CanvasLike, svg: SVGSVGElement): void {
	// The core's own measure of the view: reading the wrapper's size here would force a layout
	// on every pen move and press.
	const w = canvas.canvasRect?.width || 1000;
	const h = canvas.canvasRect?.height || 1000;
	const scale = canvas.scale || 1;
	const bw = (w / scale) * 2;
	const bh = (h / scale) * 2;
	const x = Math.floor(canvas.x - bw / 2);
	const y = Math.floor(canvas.y - bh / 2);
	const key = `${x},${y},${Math.ceil(bw)},${Math.ceil(bh)}`;
	if (svg.dataset.cover === key) return;
	svg.dataset.cover = key;
	svg.setAttribute("viewBox", `${x} ${y} ${Math.ceil(bw)} ${Math.ceil(bh)}`);
	svg.setCssProps({ "--opc-preview-x": `${x}px`, "--opc-preview-y": `${y}px`, "--opc-preview-w": `${Math.ceil(bw)}px`, "--opc-preview-h": `${Math.ceil(bh)}px` });
}

class InkSession {
	private readonly overlay: HTMLElement;
	private readonly preview: SVGSVGElement;
	/** What the preview draws in: board coordinates. */
	private readonly layer: SVGGElement;
	private readonly hover: SVGCircleElement;
	private readonly toolbar: InkToolbar;
	private current: {
		mode: "draw" | "erase" | "lasso" | "move" | "scale" | "line" | "pan";
		pointerId: number;
		pointerType?: string;
		points: InkPoint[];
		erasing: boolean;
		changed: boolean;
		holdTimer: number;
		lastHold: { x: number; y: number };
		recognized: ReturnType<typeof recognize>;
		origin?: P;
		originals?: Map<CanvasNodeLike, Stroke[]>;
		box?: { minX: number; minY: number; maxX: number; maxY: number };
		/** Line tool: Shift held, draw a straight line. */
		straight?: boolean;
		/** Pen strokes: board distance under which a new sample replaces the last one. */
		merge?: number;
		/** What the tablet handed over for this stroke (for the debug log). */
		count?: SampleCount;
	} | null = null;
	/** Palm rejection (pen contacts claimed from the system, palms refused or cancelled). */
	private readonly guard: PalmGuard;
	/** Fingers on the overlay, and the pinch two of them make (surfaces that can zoom). */
	private readonly fingers = new Map<number, { x: number; y: number }>();
	private pinch: { d: number; mx: number; my: number } | null = null;
	/** The drag button: until it is pressed again or a tool is picked, input moves the view. */
	private panning = false;
	/** The ruler on the paper, and the edge of it the stroke being drawn follows. */
	private ruler: Ruler | null = null;
	private along: Along | null = null;
	private lastCarrier: CanvasNodeLike | null = null;
	/** Where the pen last pressed on the board (a card made from handwriting goes there). */
	lastPress: { x: number; y: number } | null = null;
	/** Lasso selection: carrier → stroke ids. */
	readonly selection = new Map<CanvasNodeLike, Set<string>>();
	private pickedOn = "";
	private readonly menu: LassoMenu;
	/** The lasso tapped the empty paper here (on screen): what was copied can be pasted. */
	private tapped: { x: number; y: number } | null = null;

	constructor(
		private readonly ctx: Ctx,
		private readonly canvas: CanvasLike,
		private readonly surface: InkSurface,
		private readonly onClose: () => void,
		private readonly rerender: (node: CanvasNodeLike) => void,
		private readonly onHandwrite: () => void = () => {},
		private readonly onEmbed: ((at: { x: number; y: number }) => void) | null = null,
		private readonly drawnOn: (id: string) => void = () => {},
	) {
		const host = surface.host;
		// A hovering pen shows its brush before any press.
		syncCanvasRect(canvas);
		this.overlay = host.createDiv({ cls: "opc-ink-overlay" });
		this.guard = new PalmGuard(this.overlay, surface.view, !surface.fingersNavigate);
		this.guard.fingersMove = () => !!(this.ctx.settings.penOnly || this.surface.fingersNavigate);
		// Nothing to write text into under the pen (the system's handwriting input would take it).
		blurTextFields(host.doc);
		this.preview = host.createSvg("svg", { cls: "opc-ink-preview" });
		this.layer = this.preview.createSvg("g");
		surface.placePreview(this.preview, this.layer, Number.NaN, Number.NaN);
		this.hover = this.layer.createSvg("circle", { cls: "opc-ink-hover" });
		this.toolbar = new InkToolbar(host, {
			t: ctx.t,
			app: ctx.app,
			settings: () => ctx.settings,
			update: (patch, render = true) => {
				if (patch.tool) this.panning = false;
				void ctx.updateSettings(patch).then(() => {
					if (render) this.toolbar.render();
					this.updateCursor();
				});
			},
			lockSelection: () => this.lockSelection(),
			panning: () => this.panning,
			togglePan: () => {
				this.panning = !this.panning;
				this.noHover();
				this.toolbar.render();
				this.updateCursor();
			},
			ruling: () => !!this.ruler,
			toggleRuler: () => this.toggleRuler(),
			measure: () => this.measure(),
			resize: (factor) => this.resize(factor),
			close: () => this.onClose(),
			colorName: (color) => colorName(ctx.t, color),
			...(surface.widthOnPaper ? { widthOnPaper: surface.widthOnPaper } : {}),
			hiddenTools: surface.inkOnly ? ["line", "arrow"] : [],
			// Handwriting → text makes a card on the board: not offered in other views (nor strokes
			// put into a new card, which the other views would not show).
			...(surface.inkOnly ? {} : { handwrite: () => this.onHandwrite() }),
			...(surface.inkOnly || !onEmbed ? {} : { embed: (at: { x: number; y: number }) => onEmbed(at) }),
			...(surface.copyPlace ? { copyPlace: () => this.copyPlace() } : {}),
			...(pagesHost.api && !surface.page ? { toPage: (at: { x: number; y: number }) => this.toPage(at) } : {}),
			...(inkWordsHost.api ? { writeDown: () => this.writeDown(), tag: () => inkWordsHost.api?.tag(this.canvas, this.selectedIds()), neat: (at: { x: number; y: number }) => this.neat(at) } : {}),
			...(surface.contents ? { contents: () => surface.contents?.(this.selectedIds()) } : {}),
			...(surface.heard ? { heard: () => surface.heard?.(this.selectedIds()) ?? null } : {}),
			...(surface.annotate ? { annotate: (link?: boolean) => this.annotate(link) } : {}),
		});
		this.menu = new LassoMenu(host, { title: ctx.t("drawing.sel.title"), more: ctx.t("drawing.sel.more") }, () => this.menuBox());
		host.addClass("opc-drawing");
		this.overlay.addEventListener("pointerdown", this.onDown);
		this.overlay.addEventListener("pointermove", this.onMove);
		this.overlay.addEventListener("pointerup", this.onUp);
		this.overlay.addEventListener("pointercancel", this.onUp);
		this.overlay.addEventListener("pointerleave", () => this.noHover());
		host.win.addEventListener("keydown", this.onKey, true);
		this.updateCursor();
	}

	destroy(): void {
		this.clearSelection();
		this.guard.destroy();
		window.clearTimeout(this.logTimer);
		this.surface.host.win.removeEventListener("keydown", this.onKey, true);
		this.ruler?.destroy();
		this.menu.hide();
		this.overlay.remove();
		this.preview.remove();
		this.toolbar.destroy();
		this.surface.host.removeClass("opc-drawing");
	}

	private get tool(): InkTool {
		const tool = this.ctx.settings.tool;
		// Lines and arrows are cards of their own, which a surface for ink only doesn't show.
		return this.surface.inkOnly && (tool === "line" || tool === "arrow") ? "pen" : tool;
	}

	/** The board point under the pointer (inside a gesture, always one). */
	private pos(evt: { clientX: number; clientY: number }): P {
		return this.surface.toCanvas(evt.clientX, evt.clientY, false) ?? { x: 0, y: 0 };
	}

	private updateCursor(): void {
		this.overlay.dataset.tool = this.panning ? "pan" : this.tool;
	}

	private size(tool: InkTool): number {
		const k = this.surface.penScale?.() ?? 1;
		return ((PEN_TOOLS as readonly string[]).includes(tool) ? this.ctx.settings.sizes[tool as PenTool] : this.ctx.settings.sizes.pen) * (Number.isFinite(k) && k > 0 ? k : 1);
	}

	// ---------- pointer handling ----------

	private onDown = (evt: PointerEvent) => {
		// Palm rejection: a touch while the pen is in use, or a palm-sized one, is refused.
		if (this.guard.down(evt)) return;
		const cur = this.current;
		if (evt.pointerType === "pen" && cur && cur.mode === "draw" && cur.pointerType === "touch") {
			// The pen landed while a touch was drawing: that touch was a palm. Its stroke goes.
			this.current = null;
			window.clearTimeout(cur.holdTimer);
			this.layer.querySelectorAll(".opc-ink-live").forEach((el) => el.remove());
		}
		if (evt.pointerType === "touch") {
			// Palm navigation or the drag button: fingers pan and zoom (the event reaches the view).
			if (this.ctx.settings.penOnly || this.panning || this.surface.fingersNavigate) {
				this.guard.pass(evt);
				return;
			}
			if (this.startPinch(evt)) return;
		}
		if (evt.pointerType === "mouse" && evt.button !== 0) return; // middle/right: core panning
		// A pen or mouse can't press twice: the last stroke lost its release (it happens on
		// tablets). Finish it instead of ignoring the pen from now on.
		const stale = this.current;
		if (stale && evt.pointerType !== "touch" && evt.pointerId !== stale.pointerId) this.onUp(new PointerEvent("pointerup", { pointerId: stale.pointerId }));
		if (this.canvas.readonly || this.current) return;
		// Pressing where nothing can be drawn (between the cards of another view): left to it.
		const p = this.panning ? { x: 0, y: 0 } : this.surface.toCanvas(evt.clientX, evt.clientY, true);
		if (!p) return;
		if (!this.panning && !this.surface.inkOnly) this.lastPress = { x: p.x, y: p.y };
		evt.preventDefault();
		evt.stopPropagation();
		capturePointer(this.overlay, evt.pointerId);
		this.surface.placePreview(this.preview, this.layer, evt.clientX, evt.clientY);
		const base = { pointerId: evt.pointerId, pointerType: evt.pointerType, points: [] as InkPoint[], erasing: false, changed: false, holdTimer: 0, lastHold: { x: evt.clientX, y: evt.clientY }, recognized: null };
		if (this.panning) {
			this.current = { ...base, mode: "pan" };
			return;
		}
		if (this.tool === "eraser" || eraserInput(evt)) {
			this.current = { ...base, mode: "erase", erasing: true };
			this.eraseAt(p);
			return;
		}
		if (this.tool === "select") {
			// Strokes picked elsewhere (a card, the sheet round it) are in other units.
			if (this.selection.size && this.pickedOn !== this.sheetHere()) this.clearSelection();
			const box = this.selectionBox();
			const handle = 12 / this.surface.scale();
			if (box && Math.abs(p.x - box.maxX) < handle && Math.abs(p.y - box.maxY) < handle) return this.startTransform("scale", evt, p, box);
			if (box && p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY) return this.startTransform("move", evt, p, box);
			this.clearSelection();
			this.menu.hide();
			this.tapped = null;
			this.current = { ...base, mode: "lasso", points: [{ ...p, p: 0.5 }] };
			return;
		}
		if (this.tool === "line" || this.tool === "arrow") {
			this.current = { ...base, mode: "line", points: [{ ...p, p: 0.5 }] };
			this.drawPreview();
			return;
		}
		this.along = this.ruler?.along(evt.clientX, evt.clientY) ?? null;
		// Samples closer than about half a screen pixel to the last one replace it (see addPoint).
		this.current = { ...base, mode: "draw", points: [this.point(evt)], count: new SampleCount(evt), merge: this.ctx.settings.smoothing === 0 ? 0 : MERGE_PX / Math.max(1e-6, this.surface.scale()) };
		this.armHold(evt);
		this.drawPreview();
	};

	/**
	 * A second finger on a surface that can zoom: the two pinch and pan the view, and what the first
	 * one began (a stroke, an erase) is dropped. Returns true when the press is part of a pinch.
	 */
	private startPinch(evt: PointerEvent): boolean {
		if (!this.surface.zoom) return false;
		const cur = this.current;
		// Only a finger that is drawing here can be joined by a second one. Anything else known is
		// stale (a release that never arrived, or a pinch that lost its fingers): forgotten.
		if (this.pinch || !cur || cur.pointerType !== "touch" || !this.fingers.has(cur.pointerId)) {
			this.pinch = null;
			this.fingers.clear();
			this.fingers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
			return false;
		}
		this.fingers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		this.current = null;
		window.clearTimeout(cur.holdTimer);
		this.layer.querySelectorAll(".opc-ink-live").forEach((el) => el.remove());
		if (cur.changed) this.canvas.requestSave();
		evt.preventDefault();
		evt.stopPropagation();
		capturePointer(this.overlay, evt.pointerId);
		const [a, b] = [...this.fingers.values()];
		this.pinch = { d: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), mx: (a!.x + b!.x) / 2, my: (a!.y + b!.y) / 2 };
		return true;
	}

	/** A finger moved: the pinch follows. Returns true when the move belongs to the pinch. */
	private movePinch(evt: PointerEvent): boolean {
		if (!this.fingers.has(evt.pointerId)) return false;
		this.fingers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		if (!this.pinch || this.fingers.size < 2) return false;
		evt.preventDefault();
		const [a, b] = [...this.fingers.values()];
		const d = Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y));
		const mx = (a!.x + b!.x) / 2;
		const my = (a!.y + b!.y) / 2;
		this.surface.pan(mx - this.pinch.mx, my - this.pinch.my);
		this.surface.zoom?.(d / this.pinch.d, mx, my);
		this.pinch = { d, mx, my };
		return true;
	}

	/** A finger lifted: a pinch ends when fewer than two are left (the last one does nothing). */
	private endFinger(evt: PointerEvent): boolean {
		if (!this.fingers.delete(evt.pointerId)) return false;
		if (!this.pinch) return false;
		if (this.fingers.size < 2) this.pinch = null;
		return true;
	}

	private onMove = (evt: PointerEvent) => {
		if (this.movePinch(evt)) return;
		this.guard.move(evt);
		const cur = this.current;
		if (!cur) this.surface.placePreview(this.preview, this.layer, evt.clientX, evt.clientY);
		const over = this.surface.toCanvas(evt.clientX, evt.clientY, false);
		if (over) this.showHover(over, evt);
		else this.noHover();
		if (!cur || evt.pointerId !== cur.pointerId) return;
		const p = over ?? this.pos(evt);
		evt.preventDefault();
		if (cur.mode === "pan") {
			this.surface.pan(evt.clientX - cur.lastHold.x, evt.clientY - cur.lastHold.y);
			cur.lastHold = { x: evt.clientX, y: evt.clientY };
			return;
		}
		const events = penSamples(evt);
		cur.count?.add(evt, samplesIn(evt), events);
		if (cur.mode === "erase") {
			for (const e of events) this.eraseAt(this.pos(e));
			return;
		}
		if (cur.mode === "move" || cur.mode === "scale") return this.applyTransform(p);
		if (cur.mode === "line") {
			// The whole trail: its corners become the line's bend points (Shift: straight).
			for (const e of events) cur.points.push({ ...this.pos(e), p: 0.5 });
			cur.straight = evt.shiftKey;
			this.drawPreview();
			return;
		}
		if (cur.mode === "lasso") for (const e of events) cur.points.push({ ...this.pos(e), p: 0.5 });
		else for (const e of events) addPoint(cur.points, this.point(e), cur.merge ?? 0);
		if (cur.mode === "draw" && Math.hypot(evt.clientX - cur.lastHold.x, evt.clientY - cur.lastHold.y) > 4) {
			cur.recognized = null;
			this.armHold(evt);
		}
		if (this.along && cur.mode === "draw") {
			const pts = cur.points;
			let px = 0;
			for (let i = 1; i < pts.length; i++) px += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
			this.ruler?.measure(px * this.surface.scale());
		}
		this.drawPreview();
	};

	private onUp = (evt: PointerEvent) => {
		this.guard.up(evt);
		if (this.endFinger(evt) || (evt.pointerType === "touch" && this.pinch)) return;
		const cur = this.current;
		if (!cur || evt.pointerId !== cur.pointerId) return;
		this.current = null;
		this.ruler?.measure(null);
		window.clearTimeout(cur.holdTimer);
		// A drawn stroke's preview stays until the surface shows the committed stroke (no blink).
		if (cur.mode === "draw" && !cur.recognized) this.holdUntilSettled();
		this.layer.querySelectorAll(".opc-ink-live").forEach((el) => el.remove());
		try {
			if (cur.mode === "draw") {
				this.commitStroke(cur.points, cur.recognized);
				if (cur.count && cur.pointerType === "pen") this.logStroke(cur.points, cur.count);
			}
			else if (cur.mode === "line") this.commitLine(cur.points, !!cur.straight);
			else if (cur.mode === "lasso") {
				this.finishLasso(cur.points);
				const size = bounds(cur.points);
				// A tap, not a loop: the place to paste at.
				if (!this.selection.size && inkClip.now && Math.max(size.maxX - size.minX, size.maxY - size.minY) * this.surface.scale() < 12) this.tapped = { x: evt.clientX, y: evt.clientY };
			}
			else if ((cur.mode === "erase" || cur.mode === "move" || cur.mode === "scale") && cur.changed) {
				// One undo step for the whole gesture, at once: waiting for the core's delay, passes made
				// quickly one after the other became a single step.
				this.canvas.requestSave();
				this.canvas.requestPushHistory.run();
				if (cur.mode === "erase") this.ctx.events.emit("strokes-erased", this.canvas, 1);
			}
		} catch (error) {
			logError("[overpowered-canvas] drawing failed", error);
		}
		this.renderSelection();
	};

	/** Strokes whose figures wait for the pen to rest. */
	private toLog: (() => void)[] = [];
	private logTimer = 0;

	/**
	 * 28 Dec: "strokes are still changed": each one's figures go to the debug log. Measuring takes as
	 * long as several frames: done at every pen-up it held back the next stroke, so it waits until the
	 * pen has rested for a while (and only the last few strokes are measured).
	 */
	private logStroke(points: InkPoint[], count: SampleCount): void {
		const s = this.ctx.settings;
		const tool = this.tool as PenTool;
		const [size, set, smoothing, scale] = [this.size(tool), s.sizes[tool], s.smoothing, this.surface.scale()];
		this.toLog.push(() => logTrace(`stroke: ${tool} size ${set} smoothing ${Math.round(smoothing * 100)}, zoom ${Math.round(scale * 100)}%, ${checkLine(checkStroke(points, count.raw, tool, size, smoothing, scale))}`));
		if (this.toLog.length > 8) this.toLog.shift();
		this.logSoon();
	}

	private logSoon(): void {
		window.clearTimeout(this.logTimer);
		this.logTimer = window.setTimeout(() => {
			// Writing again: later.
			if (this.current) return this.logSoon();
			this.toLog.shift()?.();
			if (this.toLog.length) this.logSoon();
		}, LOG_REST_MS);
	}

	/**
	 * Moves the live stroke into a copy of the preview layer that stays where it is until the
	 * surface has drawn the committed stroke (the next stroke may start meanwhile, even on
	 * another card of another view: the copy doesn't follow the preview).
	 */
	private holdUntilSettled(): void {
		// The pencil's drawing goes with it: the next stroke starts one of its own.
		this.grain?.el.addClass("opc-ink-live");
		this.grain = null;
		const live = Array.from(this.layer.querySelectorAll(".opc-ink-live"));
		const parent = this.preview.parentElement;
		if (!live.length || !parent) {
			// Shown elsewhere (a Boox's own ink): the surface still does what follows a stroke.
			void this.surface.settled?.();
			return;
		}
		const ghost = this.preview.cloneNode(false) as SVGSVGElement;
		ghost.addClass("opc-ink-settling");
		const layer = this.layer.cloneNode(false) as SVGGElement;
		ghost.appendChild(layer);
		for (const el of live) {
			el.removeClass("opc-ink-live");
			layer.appendChild(el);
		}
		parent.insertBefore(ghost, this.preview);
		const done = () => ghost.remove();
		const win = this.surface.host.win;
		const fallback = win.setTimeout(done, 1500);
		const settled = this.surface.settled?.() ?? nextPaint(win);
		void settled.then(() => {
			win.clearTimeout(fallback);
			done();
		}, done);
	}

	private onKey = (evt: KeyboardEvent) => {
		if ((evt.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true]")) return;
		if (this.ctx.isShortcut("drawing.done", evt)) {
			evt.preventDefault();
			evt.stopPropagation();
			// Esc ends drawing only (not the walk or the view it draws on).
			evt.stopImmediatePropagation();
			if (this.selection.size) this.clearSelection();
			else this.onClose();
		} else if (this.selection.size && this.ctx.isShortcut("drawing.delete", evt)) {
			evt.preventDefault();
			evt.stopPropagation();
			this.deleteSelection();
		}
	};

	private point(evt: PointerEvent): InkPoint {
		const p = this.pos(this.along ? this.ledBy(this.along, evt) : evt);
		const pressure = evt.pointerType === "mouse" ? 0.5 : evt.pressure || 0.5;
		return { x: p.x, y: p.y, p: pressure, ...tiltOf(evt) };
	}

	/** The point of the ruler's edge the pen is at; the ruler says how long the line is. */
	private ledBy(along: Along, evt: PointerEvent): { clientX: number; clientY: number } {
		const q = along({ x: evt.clientX, y: evt.clientY });
		return { clientX: q.x, clientY: q.y };
	}

	private toggleRuler(): void {
		if (this.ruler) {
			this.ruler.destroy();
			this.ruler = null;
		} else
			this.ruler = new Ruler({
				el: this.surface.host,
				t: this.ctx.t,
				perUnit: () => this.surface.scale() / (this.surface.unit?.() ?? 1),
				halfWidth: () => (!this.panning && (PEN_TOOLS as readonly string[]).includes(this.tool) ? (this.size(this.tool) * this.surface.scale()) / 2 : null),
				press: (evt) => this.onDown(evt),
				close: () => this.toggleRuler(),
			});
		this.toolbar.render();
	}

	/** Millimeters in one of the surface's units. */
	private mm(): number {
		return (this.surface.unit?.() ?? 1) / PX_PER_MM;
	}

	/** The lassoed strokes' size and the length of their lines (mm). */
	private measure(): { width: number; height: number; length: number; strokes: number } | null {
		const all: P[] = [];
		let length = 0;
		let strokes = 0;
		for (const [carrier, ids] of this.selection) {
			if (!this.canvas.nodes.has(carrier.id)) continue;
			for (const s of this.ctx.data.node(carrier).get().strokes ?? []) {
				if (!ids.has(s.id)) continue;
				const pts = absolutePoints(s, this.frame(carrier));
				strokes++;
				for (let i = 0; i < pts.length; i++) {
					all.push(pts[i]!);
					if (i) length += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
				}
			}
		}
		if (!all.length) return null;
		const b = bounds(all, 0);
		const mm = this.mm();
		return { width: (b.maxX - b.minX) * mm, height: (b.maxY - b.minY) * mm, length: length * mm, strokes };
	}

	/** Scales the lassoed strokes, from their top left corner: one undo step. */
	private resize(factor: number): void {
		const box = this.selectionBox();
		if (!box || this.canvas.readonly || !(factor > 0) || Math.abs(factor - 1) < 1e-6) return;
		this.startTransform("scale", new PointerEvent("pointerdown"), { x: 0, y: 0 }, box);
		try {
			this.applyTransform({ x: 0, y: 0 }, factor);
			if (this.current?.changed) {
				this.canvas.requestSave();
				this.canvas.requestPushHistory.run();
			}
		} finally {
			this.current = null;
		}
	}

	private armHold(evt: PointerEvent): void {
		const cur = this.current;
		if (!cur || this.along || !this.ctx.settings.recognize || this.surface.inkOnly) return;
		window.clearTimeout(cur.holdTimer);
		cur.lastHold = { x: evt.clientX, y: evt.clientY };
		cur.holdTimer = window.setTimeout(() => {
			if (this.current !== cur) return;
			cur.recognized = recognize(cur.points);
			this.drawPreview();
		}, this.ctx.settings.holdMs);
	}

	private noHover(): void {
		if (this.hover.getAttribute("r") !== "0") this.hover.setAttribute("r", "0");
	}

	private showHover(p: P, evt: PointerEvent): void {
		if (evt.pointerType === "touch" || this.panning) return;
		if (inkHost.noRing && this.current?.mode !== "erase") {
			this.noHover();
			return;
		}
		const r = this.tool === "eraser" || eraserInput(evt) ? this.ctx.settings.eraserSize / 2 / this.surface.scale() : this.tool === "select" ? 0 : this.size(this.tool) / 2;
		const lp = this.toLayer(p);
		this.hover.setAttribute("cx", String(lp.x));
		this.hover.setAttribute("cy", String(lp.y));
		this.hover.setAttribute("r", String(Math.max(0, r / this.layerScale())));
		this.hover.style.setProperty("--opc-hover-color", this.tool === "eraser" ? "var(--text-muted)" : this.ctx.settings.color);
	}

	// ---------- preview ----------

	/** A board point in the preview layer's units (board units, unless the surface says otherwise). */
	private toLayer(p: { x: number; y: number }): { x: number; y: number } {
		const f = this.surface.layerFrame?.();
		return f ? { x: (p.x - f.x) / f.s, y: (p.y - f.y) / f.s } : { x: p.x, y: p.y };
	}

	/** Board units per preview layer unit. */
	private layerScale(): number {
		return this.surface.layerFrame?.().s ?? 1;
	}

	private recognizedInLayer(r: RecognizedShape): RecognizedShape {
		if (!this.surface.layerFrame) return r;
		if (r.kind === "line" || r.kind === "arrow") return { ...r, from: this.toLayer(r.from), to: this.toLayer(r.to) };
		const a = this.toLayer({ x: r.box.minX, y: r.box.minY });
		const b = this.toLayer({ x: r.box.maxX, y: r.box.maxY });
		return { ...r, box: { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y } };
	}

	/** The pencil under the pen, kept while it moves. */
	private grain: GrainSvg | null = null;

	private drawPreview(): void {
		const cur = this.current;
		this.layer.querySelectorAll(".opc-ink-live").forEach((el) => el.remove());
		const pencil = cur?.mode === "draw" && this.tool === "pencil" && !cur.recognized && !inkHost.shownElsewhere?.();
		if (!pencil) {
			this.grain?.el.remove();
			this.grain = null;
		}
		if (!cur) return;
		const s = this.ctx.settings;
		if (cur.mode === "lasso") {
			const pl = this.layer.createSvg("polyline", { cls: ["opc-ink-live", "opc-ink-lasso"] });
			pl.setAttribute("points", cur.points.map((p) => this.toLayer(p)).map((p) => `${p.x},${p.y}`).join(" "));
			return;
		}
		if (cur.mode === "line") {
			const l = this.layer.createSvg("polyline", { cls: ["opc-ink-live", "opc-ink-line-preview"] });
			const pts = this.lineCorners(cur.points, !!cur.straight);
			l.setAttrs({ points: pts.map((q) => this.toLayer(q)).map((q) => `${q.x},${q.y}`).join(" "), stroke: s.color, "stroke-width": s.sizes.pen / this.layerScale(), fill: "none" });
			return;
		}
		if (cur.mode !== "draw") return;
		if (cur.recognized) {
			const r = this.recognizedInLayer(cur.recognized);
			const el =
				r.kind === "line" || r.kind === "arrow"
					? this.layer.createSvg("line", { cls: ["opc-ink-live", "opc-ink-recognized"], attr: { x1: r.from.x, y1: r.from.y, x2: r.to.x, y2: r.to.y } })
					: r.kind === "ellipse"
						? this.layer.createSvg("ellipse", { cls: ["opc-ink-live", "opc-ink-recognized"], attr: { cx: (r.box.minX + r.box.maxX) / 2, cy: (r.box.minY + r.box.maxY) / 2, rx: (r.box.maxX - r.box.minX) / 2, ry: (r.box.maxY - r.box.minY) / 2 } })
						: this.layer.createSvg("rect", { cls: ["opc-ink-live", "opc-ink-recognized"], attr: { x: r.box.minX, y: r.box.minY, width: r.box.maxX - r.box.minX, height: r.box.maxY - r.box.minY } });
			el.setAttribute("stroke", s.color);
			return;
		}
		if (inkHost.shownElsewhere?.()) return;
		const tool = this.tool as PenTool;
		if (pencil) {
			const k = this.layerScale();
			const pts = cur.points.map((p) => ({ ...p, ...this.toLayer(p) }));
			this.grain ??= new GrainSvg(this.layer);
			this.grain.set(grainAreas(pts, this.size(tool) / k, s.smoothing, !s.pressure), s.color, this.grainSize() / k, pts[0]!.x, pts[0]!.y);
			this.grain.el.style.opacity = String(s.opacity ?? 1);
			return;
		}
		const path = this.layer.createSvg("path", { cls: tool === "highlighter" ? ["opc-ink-live", "is-highlighter"] : "opc-ink-live" });
		const ls = this.layerScale();
		path.setAttribute("d", strokePath(cur.points.map((p) => ({ ...p, ...this.toLayer(p) })), tool, this.size(tool) / ls, s.smoothing, !s.pressure, s.dash || undefined));
		path.setAttribute("fill", s.color);
		path.style.opacity = String(s.opacity ?? (tool === "highlighter" ? 0.35 : 1));
	}

	/** One point of the paper is one pixel of the screen at the zoom the stroke is drawn at (board units). */
	private grainSize(): number {
		return 1 / (this.surface.scale() * (this.surface.host.win.devicePixelRatio || 1));
	}

	// ---------- committing ----------

	/** Where a carrier's strokes sit (scaled ink keeps its own frame). */
	private frame(carrier: CanvasNodeLike): Frame {
		const extra = this.ctx.data.node(carrier).get();
		return this.surface.space?.frameOf(carrier, extra) ?? carrierFrame(carrier, extra);
	}

	/** Where a fit made in the surface's units goes on the board, with the data that places its ink. */
	private place(fit: Fit): { box: Fit["box"]; extra: { inkScale: number | undefined; inkOffset: Point | undefined; inkFrame: string | undefined; inkAt: Point | undefined } } {
		return this.surface.space?.place(fit) ?? { box: fit.box, extra: { inkScale: fit.extra.inkScale, inkOffset: fit.extra.inkOffset, inkFrame: undefined, inkAt: undefined } };
	}

	/** A carrier takes its refitted box and strokes. */
	private applyFit(carrier: CanvasNodeLike, fit: Fit, history = true): void {
		const placed = this.place(fit);
		const b = placed.box;
		if (b.x !== carrier.x || b.y !== carrier.y || b.width !== carrier.width || b.height !== carrier.height) carrier.moveAndResize(b);
		this.ctx.data.node(carrier).set({ strokes: fit.strokes, ...placed.extra }, history ? undefined : { history: false });
	}

	/** Board units per stored unit for new ink here (1 on the board; the Infinite paper draws at its zoom). */
	private inkScale(): number {
		return this.surface.inkScale?.() ?? 1;
	}

	/** The private page (sheets of another view) a drawing is on, and the one the pen is on. */
	private sheetOf(n: CanvasNodeLike): string {
		const page = this.ctx.data.node(n).get().page;
		return page && isPrivatePage(page) ? page : "";
	}

	private sheetHere(): string {
		return this.surface.page?.() ?? "";
	}

	private carriersNear(box: { minX: number; minY: number; maxX: number; maxY: number }, margin = 0): CanvasNodeLike[] {
		const space = this.surface.space;
		return (space ? space.near(box, margin) : this.canvas.getIntersectingNodes({ minX: box.minX - margin, minY: box.minY - margin, maxX: box.maxX + margin, maxY: box.maxY + margin }))
			.filter((n) => isCarrier(this.ctx, n) && !this.ctx.data.node(n).get().locked && !n.id.includes("~") && !layersHost.api?.blocked(n) && this.sheetOf(n) === this.sheetHere());
	}

	private commitStroke(points: InkPoint[], recognized: ReturnType<typeof recognize>): void {
		if (points.length === 0) return;
		const s = this.ctx.settings;
		const tool = this.tool as PenTool;
		if (recognized) return this.commitShape(recognized);
		if (points.length === 1) points.push({ ...points[0]!, x: points[0]!.x + 0.1 });
		const style = { tool, color: s.color, size: this.size(tool), smoothing: s.smoothing, uniform: !s.pressure, ...(s.opacity !== null ? { opacity: s.opacity } : {}), ...(s.dash && tool !== "pencil" ? { dash: s.dash } : {}), ...(tool === "pencil" ? { grain: this.grainSize() } : {}) };
		const box = bounds(points, style.size);
		// Drawn on a card: the stroke sticks to it, in that card's own ink.
		const own = this.surface.card?.() ?? null;
		const space = this.surface.space;
		// Deep in the Infinite paper's zoom ink keeps its own place (no card to stick to).
		const anchor = space?.deep() ? null : own && this.canvas.nodes.has(own) ? own : s.stickToCards ? cardUnder(space ? points.map((p) => ({ ...p, ...space.toBoard(p) })) : points, stickyTargets(this.ctx, this.canvas)) : null;
		mutate(this.ctx, this.canvas, () => {
			// Each stroke is its own drawing, unless strokes are set to join the drawing nearby.
			// Ink drawn at another zoom joins only ink of the same scale.
			const k = this.inkScale();
			const stored = { ...style, size: style.size / k, ...(style.grain ? { grain: Number((style.grain / k).toPrecision(4)) } : {}) };
			const near = s.groupStrokes || k !== 1 ? this.carriersNear(box, 60 * Math.min(1, k)).filter((c) => (anchorOf(this.ctx, c) ?? null) === anchor && this.frame(c).s === k && (!layersHost.api || layersHost.api.layerOf(c) === layersHost.api.active(this.canvas))) : [];
			const carrier = this.lastCarrier && near.includes(this.lastCarrier) ? this.lastCarrier : near.sort((a, b) => b.zIndex - a.zIndex)[0];
			const id = randomId(8);
			if (this.ruler) inkHost.drawnHere?.(id);
			if (!carrier) {
				const origin = { x: box.minX, y: box.minY, s: k };
				const fit = refit([makeStroke(id, points, origin, stored)], origin)!;
				const placed = this.place(fit);
				const ex = placed.extra;
				const created = this.canvas.importData({ nodes: [{ id: randomId(), type: "text", text: CARRIER_TEXT, ...placed.box, "x-opc": { kind: "ink", strokes: fit.strokes, ...(ex.inkScale ? { inkScale: ex.inkScale, inkOffset: ex.inkOffset } : {}), ...(ex.inkFrame ? { inkFrame: ex.inkFrame, inkAt: ex.inkAt } : {}), ...(anchor ? { anchor } : {}), ...(this.sheetHere() ? { page: this.sheetHere() } : {}) } }], edges: [] }, false);
				this.lastCarrier = created ? [...created][0] ?? null : null;
			} else {
				const origin = this.frame(carrier);
				const strokes = [...(this.ctx.data.node(carrier).get().strokes ?? []), makeStroke(id, points, origin, stored)];
				this.applyFit(carrier, refit(strokes, origin)!);
				this.lastCarrier = carrier;
			}
			// Its words stay where they are under the ink from now on.
			if (anchor) this.drawnOn(anchor);
			if (this.lastCarrier) this.ctx.events.emit("stroke-added", this.canvas, this.lastCarrier, id);
		});
	}

	private commitShape(r: NonNullable<ReturnType<typeof recognize>>): void {
		const s = this.ctx.settings;
		mutate(this.ctx, this.canvas, () => {
			const id = randomId();
			if (r.kind === "line" || r.kind === "arrow") {
				this.canvas.importData({ nodes: [lineNodeData(id, [r.from, r.to], {}, { color: cardColor(s.color), strokeWidth: Math.max(2, Math.round(s.sizes.pen / 2)), ...(r.kind === "arrow" ? { endArrow: "triangle" } : {}) })], edges: [] }, false);
			} else {
				const shape = r.kind === "ellipse" ? "ellipse" : r.kind === "triangle" ? "triangle" : "rectangle";
				this.canvas.importData({ nodes: [shapeNodeData(id, shape, { x: r.box.minX, y: r.box.minY, width: r.box.maxX - r.box.minX, height: r.box.maxY - r.box.minY }, { color: cardColor(s.color), strokeWidth: Math.max(2, Math.round(s.sizes.pen / 2)) })], edges: [] }, false);
			}
			const node = this.canvas.nodes.get(id);
			if (node) this.ctx.events.emit("shape-created", this.canvas, node);
		});
		inkHost.onShape?.();
	}

	/** The drawn trail as a line: its ends and the corners where it turns. */
	private lineCorners(trail: P[], straight: boolean): P[] {
		const a = trail[0]!;
		const b = trail[trail.length - 1]!;
		if (straight || trail.length < 3) return [a, b];
		const box = (n: CanvasNodeLike | null) => n && { x: n.x, y: n.y, width: n.width, height: n.height };
		return cornersOf(trail, 14 / this.surface.scale(), box(attachTarget(this.ctx, this.canvas, a)), box(attachTarget(this.ctx, this.canvas, b)));
	}

	private commitLine(trail: P[], straight: boolean): void {
		const a = trail[0]!;
		const b = trail[trail.length - 1]!;
		if (trail.length < 2 || Math.hypot(a.x - b.x, a.y - b.y) < 4) return;
		const s = this.ctx.settings;
		const from = attachTarget(this.ctx, this.canvas, a);
		const to = attachTarget(this.ctx, this.canvas, b);
		const points = this.lineCorners(trail, straight);
		mutate(this.ctx, this.canvas, () => {
			this.canvas.importData({ nodes: [lineNodeData(randomId(), snapEnds(points, from, to), { from: from?.id, to: to?.id }, { color: cardColor(s.color), strokeWidth: Math.max(2, Math.round(s.sizes.pen / 2)), ...(this.tool === "arrow" ? { endArrow: "triangle" } : {}) })], edges: [] }, false);
		});
	}

	// ---------- eraser ----------

	private eraseAt(p: P): void {
		const cur = this.current;
		if (!cur) return;
		const r = this.ctx.settings.eraserSize / 2 / this.surface.scale();
		const partial = this.ctx.settings.eraserMode === "partial";
		for (const carrier of this.carriersNear({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, r)) {
			const origin = this.frame(carrier);
			const k = origin.s ?? 1;
			const strokes = this.ctx.data.node(carrier).get().strokes ?? [];
			let changed = false;
			const next: Stroke[] = [];
			for (const s of strokes) {
				const pts = absolutePoints(s, origin);
				if (s.locked || !hitsStroke(p, r, pts, s.size * k)) {
					next.push(s);
					continue;
				}
				changed = true;
				// Typed words go as a whole. What is left of a neatened stroke has no way back to how it was.
				if (partial && !s.typed) for (const run of eraseFrom(pts, p, r + (s.size * k) / 2)) next.push(makeStroke(randomId(8), run, origin, { ...s, neat: undefined }));
			}
			if (!changed) continue;
			cur.changed = true;
			try {
				if (next.length === 0) {
					this.canvas.removeNode(carrier);
					if (this.lastCarrier === carrier) this.lastCarrier = null;
					continue;
				}
				this.applyFit(carrier, refit(next, origin)!, false);
			} catch (error) {
				logError("[overpowered-canvas] erase failed", error);
			}
		}
	}

	// ---------- lasso selection ----------

	/** Changes the drawing settings from another view (its own tool buttons): the toolbar follows. */
	configure(patch: Partial<DrawingSettings>): void {
		if (patch.tool) this.panning = false;
		void this.ctx.updateSettings(patch).then(() => {
			this.toolbar.render();
			this.updateCursor();
		});
	}

	private finishLasso(lasso: InkPoint[]): void {
		if (lasso.length < 3) return;
		this.pickedOn = this.sheetHere();
		const box = bounds(lasso);
		for (const carrier of this.carriersNear(box)) {
			const origin = this.frame(carrier);
			const ids = new Set<string>();
			for (const s of this.ctx.data.node(carrier).get().strokes ?? []) if (lassoed(absolutePoints(s, origin), lasso)) ids.add(s.id);
			if (ids.size) this.selection.set(carrier, ids);
		}
		for (const c of this.selection.keys()) this.rerender(c);
		this.toolbar.render();
	}

	selectedOf(carrier: CanvasNodeLike): ReadonlySet<string> {
		return this.selection.get(carrier) ?? new Set();
	}

	private selectionBox(): { minX: number; minY: number; maxX: number; maxY: number } | null {
		const pts: P[] = [];
		for (const [carrier, ids] of this.selection) {
			if (!this.canvas.nodes.has(carrier.id)) continue;
			for (const s of this.ctx.data.node(carrier).get().strokes ?? []) if (ids.has(s.id)) pts.push(...absolutePoints(s, this.frame(carrier)));
		}
		return pts.length ? bounds(pts, 6) : null;
	}

	/** Where the lassoed strokes are on screen, for their menu. Not while they are dragged. */
	private menuBox(): { left: number; top: number; right: number; bottom: number } | null {
		if (this.current) return null;
		const at = this.tapped;
		if (at && !this.selection.size) return { left: at.x, right: at.x, top: at.y, bottom: at.y };
		const r = this.layer.querySelector(".opc-ink-selection:not(.opc-ink-handle)")?.getBoundingClientRect();
		return r ?? null;
	}

	private showMenu(): void {
		const t = this.ctx.t;
		const paste: LassoItem = { id: "paste", icon: "clipboard-paste", name: t("drawing.sel.paste"), label: t("drawing.sel.paste.full"), run: () => this.pasteHere() };
		if (!this.selection.size) return this.menu.show(this.tapped && inkClip.now && !this.canvas.readonly && this.tool === "select" ? [paste] : []);
		const own = (id: string, icon: string, name: I18nKey, run: () => void, label = name): LassoItem => ({ id, icon, name: t(name), label: t(label), run });
		this.menu.show([
			own("cut", "scissors", "drawing.sel.cut", () => this.cut(), "drawing.sel.cut.full"),
			own("copy", "copy", "drawing.sel.copy", () => this.copy() && void new Notice(t("drawing.sel.copied")), "drawing.sel.copy.full"),
			...(inkClip.now ? [paste] : []),
			own("double", "copy-plus", "drawing.sel.double", () => this.double(), "drawing.sel.double.full"),
			own("delete", "trash-2", "drawing.sel.delete", () => this.deleteSelection(), "drawing.sel.delete.full"),
			...this.toolbar.selectionItems(),
		]);
	}

	/** Keeps the lassoed strokes, to paste them here or in another note. */
	private copy(): boolean {
		const strokes: { points: InkPoint[]; style: Stroke; size: number; grain?: number }[] = [];
		for (const [carrier, ids] of this.selection) {
			if (!this.canvas.nodes.has(carrier.id)) continue;
			const origin = this.frame(carrier);
			const k = origin.s ?? 1;
			for (const s of this.ctx.data.node(carrier).get().strokes ?? []) if (ids.has(s.id)) strokes.push({ points: absolutePoints(s, origin), style: s, size: s.size * k, ...(s.grain ? { grain: s.grain * k } : {}) });
		}
		const clip = clipOf(strokes, this.surface.unit?.() ?? 1, this.surface.scale());
		if (clip) inkClip.now = clip;
		this.renderSelection();
		return !!clip;
	}

	private cut(): void {
		if (this.canvas.readonly || !this.copy()) return;
		this.deleteSelection();
		new Notice(this.ctx.t("drawing.sel.copied"));
	}

	/** A copy of the lassoed strokes beside them; what was copied before stays copied. */
	private double(): void {
		const before = inkClip.now;
		const box = this.selectionBox();
		if (!box || !this.copy()) return;
		const clip = inkClip.now;
		inkClip.now = before;
		const off = 24 / this.surface.scale();
		if (clip) this.paste(clip, { x: (box.minX + box.maxX) / 2 + off, y: (box.minY + box.maxY) / 2 + off });
	}

	private pasteHere(): void {
		if (!inkClip.now) return;
		const at = this.tapped;
		if (at) return this.pasteAt(at.x, at.y);
		const r = this.surface.host.getBoundingClientRect();
		this.pasteAt(r.left + r.width / 2, r.top + r.height / 2);
	}

	/** Pastes the strokes copied, with their middle at this point of the screen; the lasso holds them. */
	pasteAt(x: number, y: number): void {
		const at = this.surface.toCanvas(x, y, true);
		if (at && inkClip.now) this.paste(inkClip.now, at);
	}

	private paste(clip: InkClip, at: { x: number; y: number }): void {
		if (this.canvas.readonly) return;
		const f = pasteScale(clip, this.surface.unit?.() ?? 1, this.surface.scale(), this.surface.host.getBoundingClientRect());
		const k = this.inkScale();
		const page = this.sheetHere();
		const card = this.surface.space?.deep() ? null : (this.surface.card?.() ?? null);
		const made = new Map<string, Set<string>>();
		const nodes: Record<string, unknown>[] = [];
		// Each stroke its own drawing, as written; or all in one where strokes join the drawing nearby.
		const groups = this.ctx.settings.groupStrokes ? [clip.strokes] : clip.strokes.map((s) => [s]);
		for (const group of groups) {
			const pts = group.map((s) => s.points.map((p) => ({ ...p, x: at.x + p.x * f, y: at.y + p.y * f })));
			const box = bounds(pts.flat());
			const origin = { x: box.minX, y: box.minY, s: k };
			const strokes = group.map((s, i) => makeStroke(randomId(8), pts[i]!, origin, { ...s.style, size: (s.size * f) / k, ...(s.grain ? { grain: Number(((s.grain * f) / k).toPrecision(4)) } : {}) }));
			const fit = refit(strokes, origin);
			if (!fit) continue;
			const { box: b, extra: ex } = this.place(fit);
			const id = randomId();
			made.set(id, new Set(strokes.map((s) => s.id)));
			nodes.push({ id, type: "text", text: CARRIER_TEXT, ...b, "x-opc": { kind: "ink", strokes: fit.strokes, ...(ex.inkScale ? { inkScale: ex.inkScale, inkOffset: ex.inkOffset } : {}), ...(ex.inkFrame ? { inkFrame: ex.inkFrame, inkAt: ex.inkAt } : {}), ...(card && this.canvas.nodes.has(card) ? { anchor: card, innerOf: card } : {}), ...(page ? { page } : {}) } });
		}
		if (!nodes.length) return;
		mutate(this.ctx, this.canvas, () => this.canvas.importData({ nodes: nodes as never[], edges: [] }, false));
		this.clearSelection();
		this.tapped = null;
		if (this.tool !== "select") this.configure({ tool: "select" });
		this.pickedOn = page;
		for (const [id, ids] of made) {
			const carrier = this.canvas.nodes.get(id);
			if (carrier) this.selection.set(carrier, ids);
		}
		for (const c of this.selection.keys()) this.rerender(c);
		this.toolbar.render();
		this.renderSelection();
		void this.surface.settled?.();
	}

	/** A link to where these strokes are, seen as now. */
	private copyPlace(): void {
		const r = this.menuBox();
		if (r) this.surface.copyPlace?.((r.left + r.right) / 2, (r.top + r.bottom) / 2);
	}

	private renderSelection(): void {
		this.drawSelection();
		this.showMenu();
	}

	private drawSelection(): void {
		this.layer.querySelectorAll(".opc-ink-selection").forEach((el) => el.remove());
		const box = this.selectionBox();
		if (!box) return;
		const ls = this.layerScale();
		const a = this.toLayer({ x: box.minX, y: box.minY });
		const b = this.toLayer({ x: box.maxX, y: box.maxY });
		const rect = this.layer.createSvg("rect", { cls: "opc-ink-selection", attr: { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y } });
		rect.style.strokeWidth = `${1.5 / this.surface.scale() / ls}px`;
		const h = 10 / this.surface.scale() / ls;
		this.layer.createSvg("rect", { cls: ["opc-ink-selection", "opc-ink-handle"], attr: { x: b.x - h / 2, y: b.y - h / 2, width: h, height: h } });
	}

	/** The lasso lets go of its strokes (they were moved into or out of a card). */
	dropSelection(): void {
		this.clearSelection();
	}

	private clearSelection(): void {
		const carriers = [...this.selection.keys()];
		this.selection.clear();
		for (const c of carriers) this.rerender(c);
		this.renderSelection();
		this.toolbar?.render();
	}

	private startTransform(mode: "move" | "scale", evt: PointerEvent, p: P, box: { minX: number; minY: number; maxX: number; maxY: number }): void {
		const originals = new Map<CanvasNodeLike, Stroke[]>();
		for (const carrier of this.selection.keys()) originals.set(carrier, this.ctx.data.node(carrier).get().strokes ?? []);
		this.current = { mode, pointerId: evt.pointerId, points: [], erasing: false, changed: false, holdTimer: 0, lastHold: { x: 0, y: 0 }, recognized: null, origin: p, originals, box };
	}

	private applyTransform(p: P, factor?: number): void {
		const cur = this.current;
		if (!cur?.origin || !cur.originals || !cur.box) return;
		const box = cur.box;
		let dx = p.x - cur.origin.x;
		let dy = p.y - cur.origin.y;
		let scale = 1;
		if (cur.mode === "scale") {
			const w = Math.max(1, box.maxX - box.minX);
			const h = Math.max(1, box.maxY - box.minY);
			scale = Math.max(0.05, Math.max((box.maxX + dx - box.minX) / w, (box.maxY + dy - box.minY) / h));
			if (factor) scale = factor;
			dx = 0;
			dy = 0;
		}
		for (const [carrier, strokes] of cur.originals) {
			const ids = this.selection.get(carrier);
			if (!ids) continue;
			const origin = this.frame(carrier);
			const next = strokes.map((s) => {
				if (!ids.has(s.id) || s.locked) return s;
				const pts = transform(absolutePoints(s, origin), dx, dy, scale, { x: box.minX, y: box.minY });
				return { ...makeStroke(s.id, pts, origin, s), ...(s.locked ? { locked: true } : {}), size: Math.max(0.5, Math.round(s.size * scale * 10) / 10) };
			});
			const fit = refit(next, origin);
			if (!fit) continue;
			this.applyFit(carrier, fit, false);
			// The next frame's originals are relative to the moved carrier.
			const k = origin.s ?? 1;
			cur.originals.set(carrier, strokes.map((s) => shiftStroke(s, (origin.x - fit.frame.x) / k, (origin.y - fit.frame.y) / k)));
			cur.changed = true;
		}
		this.renderSelection();
	}

	private deleteSelection(): void {
		mutate(this.ctx, this.canvas, () => {
			for (const [carrier, ids] of this.selection) {
				const strokes = (this.ctx.data.node(carrier).get().strokes ?? []).filter((s) => !ids.has(s.id) || s.locked);
				if (strokes.length === 0) this.canvas.removeNode(carrier);
				else {
					this.applyFit(carrier, refit(strokes, this.frame(carrier))!);
				}
			}
		});
		this.selection.clear();
		this.renderSelection();
		this.toolbar.render();
	}

	/** What the lassoed strokes say, for the search. */
	private writeDown(): void {
		inkWordsHost.api?.writeDown(this.canvas, this.selectedIds());
	}

	private selectedIds(): Set<string> {
		return new Set([...this.selection.values()].flatMap((of) => [...of]));
	}

	/** Neat handwriting for the lassoed strokes, which are then let go: typed words are other strokes. */
	private neat(at: { x: number; y: number }): void {
		const box = this.selectionBox();
		const ids = new Set<string>();
		for (const of of this.selection.values()) of.forEach((id) => ids.add(id));
		if (box) inkWordsHost.api?.neat(this.canvas, ids, at, () => this.clearSelection());
	}

	/** A note on the lassoed strokes, where the view has notes. */
	private annotate(link?: boolean): void {
		const box = this.selectionBox();
		if (!box || this.canvas.readonly) return;
		const middle = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
		const ids = new Set<string>();
		for (const of of this.selection.values()) of.forEach((id) => ids.add(id));
		this.clearSelection();
		this.surface.annotate?.(ids, this.surface.space?.toBoard(middle) ?? middle, link);
	}

	/**
	 * The lasso's strokes to another page (Pages module): a menu of a new page and the pages there
	 * are; where the strokes were, a link to them stays.
	 */
	private toPage(at: { x: number; y: number }): void {
		const pages = pagesHost.api;
		const t = this.ctx.t;
		if (!pages || this.canvas.readonly) return void new Notice(t("drawing.toPage.noPages"));
		const box = this.selectionBox();
		if (!box) return;
		// The link sign goes where the strokes were (their middle).
		const middle = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
		const mid = this.surface.space?.toBoard(middle) ?? middle;
		const selection = new Map<string, Set<string>>();
		for (const [carrier, ids] of this.selection) selection.set(carrier.id, new Set(ids));
		inkToPage(this.ctx, this.canvas, selection, mid, at, () => this.clearSelection());
	}

	private lockSelection(): void {
		const lockedAll = [...this.selection].every(([c, ids]) => (this.ctx.data.node(c).get().strokes ?? []).filter((s) => ids.has(s.id)).every((s) => s.locked));
		mutate(this.ctx, this.canvas, () => {
			for (const [carrier, ids] of this.selection) {
				const strokes = (this.ctx.data.node(carrier).get().strokes ?? []).map((s) => {
					if (!ids.has(s.id)) return s;
					const { locked: _l, ...rest } = s;
					return lockedAll ? rest : { ...rest, locked: true };
				});
				this.ctx.data.node(carrier).set({ strokes });
			}
		});
		for (const c of this.selection.keys()) this.rerender(c);
	}
}

/**
 * Freehand drawing layer: pen, pencil, marker, highlighter, eraser (whole strokes or partial),
 * lasso to select / move / scale / delete / lock strokes, lines and arrows, and shape
 * recognition (hold still at the end of a stroke). Stylus pressure and tilt, palm rejection,
 * palm navigation (fingers pan), a drag button (any input pans) and the pen's eraser end are
 * supported. P toggles, Esc exits.
 */
export const drawingModule = defineModule<DrawingSettings>({
	id: "drawing",
	name: "drawing.name",
	description: "drawing.desc",
	group: "drawing",
	defaultEnabled: true,
	defaultSettings: DRAWING_DEFAULTS,
	overlapsWith: ["canvas-kit"],
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		const own = (raw as { opacity?: unknown } | undefined)?.opacity;
		const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);
		const out: DrawingSettings = {
			...s,
			pressure: typeof s.pressure === "boolean" ? s.pressure : defaults.pressure,
			opacity: typeof own === "number" && own > 0 && own <= 1 ? own : null,
			dash: s.dash === "dash" || s.dash === "dot" ? s.dash : "",
			pens: sanitizePens((raw as { pens?: unknown } | undefined)?.pens, defaults.pens),
			penKind: (PEN_KINDS as readonly string[]).includes(s.penKind) ? s.penKind : defaults.penKind,
			barOrder: strs(s.barOrder) ?? [],
			barHidden: s.barHidden === null ? null : strs(s.barHidden),
			penAt: Number.isInteger(s.penAt) ? s.penAt : -1,
		};
		// Nothing stored yet: the defaults are already the new bar.
		const stored = raw as { barVersion?: unknown } | undefined;
		return stored && Object.keys(stored).length ? upgradeBar(out, stored.barVersion) : out;
	},

	enable(ctx) {
		const sessions = new Map<CanvasLike, InkSession>();
		/** Drawings being resized by hand → the size their strokes are laid out for. */
		const resizing = new Map<CanvasNodeLike, { width: number; height: number }>();
		/** A card's own inner paper (drawn from inside it in the Infinite paper): on the board too, seen only within the card. */
		const clipInner = (node: CanvasNodeLike, extra: { innerOf?: string }) => {
			const card = extra.innerOf ? node.canvas?.nodes.get(extra.innerOf) : undefined;
			if (!card) {
				if (node.nodeEl.style.clipPath) node.nodeEl.style.clipPath = "";
				return;
			}
			const top = Math.max(0, card.y - node.y);
			const left = Math.max(0, card.x - node.x);
			const right = Math.max(0, node.x + node.width - (card.x + card.width));
			const bottom = Math.max(0, node.y + node.height - (card.y + card.height));
			node.nodeEl.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px)`;
		};
		const rerender = (node: CanvasNodeLike) => {
			const extra = ctx.data.node(node).get();
			if (extra.kind === "ink") {
				renderInk(node, extra.strokes ?? [], sessions.get(node.canvas)?.selectedOf(node) ?? new Set(), forward(node), resizing.get(node), extra);
				clipInner(node, extra);
			}
		};
		/** Clicking ink selects / drags its carrier like a card (the card box itself is click-through). */
		const forward = (node: CanvasNodeLike) => (evt: PointerEvent) => (node as unknown as { onPointerdown(e: PointerEvent): void }).onPointerdown(evt);

		/**
		 * Performance with a lot of handwriting: each stroke is a card of its own, and while the
		 * view zooms or pans the core detaches every card that leaves the view. Before detaching,
		 * `preDetach()` saves the scroll and focus state of the card's content, which reads layout
		 * (`offsetParent`, `scrollTop`) in between the DOM changes of the same frame: one forced
		 * layout per card. Drawings have no content to save (their text is empty), so they skip it.
		 */
		const patchedProtos = new WeakSet<object>();
		const patchedBreakpoints = new WeakSet<object>();
		const isInkEl = (n: CanvasNodeLike) => n.nodeEl.getAttribute("data-opc-kind") === "ink";
		const patchDetach = (node: CanvasNodeLike) => {
			for (let proto = Object.getPrototypeOf(node) as object | null; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto) as object | null) {
				if (Object.prototype.hasOwnProperty.call(proto, "preDetach") && !patchedProtos.has(proto)) {
					patchedProtos.add(proto);
					ctx.patch("node.preDetach (drawing)", proto as CanvasNodeLike & { preDetach(): void }, {
						preDetach: (next) =>
							function (this: CanvasNodeLike) {
								if (isInkEl(this)) return;
								return next.call(this);
							},
					});
				}
				// A drawing's card never shows its (empty) text: its content stays unmounted at every
				// zoom, so zooming past the content breakpoint mounts and lays out nothing for it.
				if (Object.prototype.hasOwnProperty.call(proto, "updateBreakpoint") && !patchedBreakpoints.has(proto)) {
					patchedBreakpoints.add(proto);
					ctx.patch("node.updateBreakpoint (drawing)", proto as CanvasNodeLike & { updateBreakpoint(show: boolean): void }, {
						updateBreakpoint: (next) =>
							function (this: CanvasNodeLike, show: boolean) {
								return next.call(this, isInkEl(this) ? false : show);
							},
					});
				}
			}
		};

		ctx.decorateNodes({
			apply: (node, extra) => {
				patchDetach(node);
				if (extra.kind === "ink" && nodeType(node) === "text") {
					renderInk(node, extra.strokes ?? [], sessions.get(node.canvas)?.selectedOf(node) ?? new Set(), forward(node), resizing.get(node), extra);
					clipInner(node, extra);
				} else if (node.nodeEl.getAttribute("data-opc-kind") === "ink") renderInk(node, undefined, new Set(), forward(node));
			},
			clear: (node) => {
				if (node.nodeEl.getAttribute("data-opc-kind") === "ink") renderInk(node, undefined, new Set(), forward(node));
			},
		});
		enableAnchors(ctx);
		const inkText = enableInkText(ctx);
		// Strokes into a card and back out (the lasso's strokes, else the drawings selected).
		const embedding = enableEmbed(
			ctx,
			(canvas) => [...(sessions.get(canvas)?.selection ?? new Map<CanvasNodeLike, Set<string>>())].map(([carrier, ids]) => ({ carrier, ids })),
			(canvas) => sessions.get(canvas)?.dropSelection(),
		);
		// Handwriting → text and drawing embeds (the drawings meant: the lasso's, else the selection).
		const tools = enableInkTools(ctx, (canvas) => sessions.get(canvas)?.lastPress ?? null, (canvas) => [...(sessions.get(canvas)?.selection.keys() ?? [])]);

		// Resizing a drawing's card stretches the strokes with it: live while dragging (the
		// drawing is scaled to the box), written into the strokes when the handle is let go.
		ctx.on("node-moved", (node) => {
			if (resizing.has(node)) rerender(node);
		});
		ctx.onCanvas((canvas) => {
			const win = canvas.wrapperEl.win;
			const onDown = (evt: PointerEvent) => {
				const handle = (evt.target as Element | null)?.closest(".canvas-node-resizer");
				if (!handle || canvas.readonly) return;
				const layer = canvas.nodeInteractionLayer;
				const nodes = layer && handle.parentElement === layer.interactionEl ? (layer.target ? [layer.target] : []) : selectedNodes(canvas);
				// Ink kept in a nested frame of the Infinite paper is not stretched with its (approximate) card.
				for (const n of nodes) if (isCarrier(ctx, n) && !ctx.data.node(n).get().locked && !ctx.data.node(n).get().inkFrame) resizing.set(n, { width: n.width, height: n.height });
			};
			const onUp = () => {
				const mine = [...resizing].filter(([n]) => n.canvas === canvas);
				if (!mine.length) return;
				// Let the core finish the resize first.
				win.setTimeout(() => {
					const changed: [CanvasNodeLike, { width: number; height: number }][] = [];
					for (const [node, from] of mine) {
						resizing.delete(node);
						if (Math.abs(node.width - from.width) > 0.5 || Math.abs(node.height - from.height) > 0.5) changed.push([node, from]);
						else rerender(node);
					}
					if (!changed.length) return;
					try {
						// Joins the core's pending undo step for the resize.
						for (const [node, from] of changed) {
							const strokes = ctx.data.node(node).get().strokes ?? [];
							const fit = refit(scaleStrokes(strokes, from, node), node);
							if (!fit) continue;
							node.moveAndResize(fit.box);
							ctx.data.node(node).set({ strokes: fit.strokes });
							rerender(node);
						}
						canvas.requestSave();
					} catch (error) {
						logError("[overpowered-canvas] drawing: resizing a drawing failed", error);
					}
				});
			};
			canvas.wrapperEl.addEventListener("pointerdown", onDown, true);
			win.addEventListener("pointerup", onUp, true);
			win.addEventListener("pointercancel", onUp, true);
			return () => {
				canvas.wrapperEl.removeEventListener("pointerdown", onDown, true);
				win.removeEventListener("pointerup", onUp, true);
				win.removeEventListener("pointercancel", onUp, true);
			};
		});

		// Drawings saved with many strokes in one card: split them into one drawing per stroke.
		const split = (canvas: CanvasLike) => {
			const chosen = selectedNodes(canvas).filter((n) => isCarrier(ctx, n));
			const carriers = (chosen.length ? chosen : [...canvas.nodes.values()].filter((n) => isCarrier(ctx, n))).filter((c) => !ctx.data.node(c).get().locked && (ctx.data.node(c).get().strokes ?? []).length > 1);
			let count = 0;
			mutate(ctx, canvas, () => {
				for (const carrier of carriers) {
					const extra = ctx.data.node(carrier).get();
					const [first, ...rest] = extra.strokes ?? [];
					if (!first) continue;
					for (const stroke of rest) {
						const fit = refit([stroke], carrier);
						if (!fit) continue;
						canvas.importData({ nodes: [{ id: randomId(), type: "text", text: CARRIER_TEXT, ...fit.box, "x-opc": { kind: "ink", strokes: fit.strokes, ...(extra.anchor ? { anchor: extra.anchor } : {}) } }], edges: [] }, false);
						count++;
					}
					const keep = refit([first], carrier)!;
					carrier.moveAndResize(keep.box);
					ctx.data.node(carrier).set({ strokes: keep.strokes });
				}
			});
			new Notice(ctx.t("drawing.split.done", { count: String(count) }));
		};
		ctx.addCommand({
			id: "split-ink",
			name: ctx.t("drawing.split"),
			icon: "ungroup",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				if (!checking) split(canvas);
				return true;
			},
		});
		// Drawings selected (with the board's lasso, or with cards): their strokes' color and
		// thickness from the selection's bar, next to the cards' own buttons. One undo step.
		const restyle = (canvas: CanvasLike, nodes: CanvasNodeLike[], patch: { color?: string; factor?: number }) => {
			const carriers = nodes.filter((n) => isCarrier(ctx, n) && !ctx.data.node(n).get().locked);
			if (!carriers.length) return;
			mutate(ctx, canvas, () => {
				for (const n of carriers) {
					const extra = ctx.data.node(n).get();
					const strokes = (extra.strokes ?? []).map((st) => (st.locked ? st : { ...st, ...(patch.color ? { color: patch.color } : {}), ...(patch.factor ? { size: Math.max(0.05, Math.round(st.size * patch.factor * 100) / 100) } : {}) }));
					// Thicker strokes need a little more room around them (ink kept in a nested frame keeps its place).
					const fit = patch.factor && !extra.inkFrame ? refit(strokes, carrierFrame(n, extra)) : null;
					if (fit) {
						n.moveAndResize(fit.box);
						ctx.data.node(n).set({ strokes: fit.strokes, ...fit.extra });
					} else ctx.data.node(n).set({ strokes });
				}
			});
			for (const n of carriers) rerender(n);
		};
		const swatch = (color: string) => `<svg viewBox="0 0 20 20" width="20" height="20"><circle cx="10" cy="10" r="8" fill="${color}" stroke="currentColor" stroke-opacity="0.35"/></svg>`;
		const thickness = (w: number) => `<svg viewBox="0 0 24 20" width="24" height="20"><line x1="3" y1="10" x2="21" y2="10" stroke="currentColor" stroke-width="${w}" stroke-linecap="round"/></svg>`;
		const FACTORS = [0.5, 0.75, 1.5, 2];
		ctx.addMenuButton({
			id: "ink-style",
			icon: "palette",
			tooltip: () => ctx.t("drawing.restyle"),
			order: 14,
			isVisible: (selection) => selection.filter(isNode).some((n) => isCarrier(ctx, n)),
			onClick: ({ canvas, selection, buttonEl }) => {
				const nodes = selection.filter(isNode);
				const colors = [...new Set([...PALETTE, ...ctx.settings.recent])].filter((c) => /^#[0-9a-f]{3,8}$/i.test(c));
				showPicker(
					buttonEl,
					[
						{ title: ctx.t("drawing.restyle.color"), items: colors.map((c) => ({ id: `c${c}`, label: c, svg: swatch(c) })), columns: 7 },
						{ title: ctx.t("drawing.restyle.size"), items: FACTORS.map((f) => ({ id: `s${f}`, label: `×${f}`, svg: thickness(f * 3) })), columns: 4 },
					],
					(id) => (id.startsWith("c") ? restyle(canvas, nodes, { color: id.slice(1) }) : restyle(canvas, nodes, { factor: Number(id.slice(1)) })),
				);
			},
		});
		// Ink cards are not text to edit.
		ctx.intercept("node-start-editing", (node) => (isCarrier(ctx, node) ? true : undefined));

		const ended = new Map<CanvasLike, () => void>();
		const stop = (canvas: CanvasLike) => {
			releaseTool(canvas, "drawing");
			const session = sessions.get(canvas);
			if (!session) return;
			sessions.delete(canvas);
			session.destroy();
			ctx.events.emit("drawing-mode-changed", canvas, null);
			const onEnd = ended.get(canvas);
			ended.delete(canvas);
			onEnd?.();
		};
		const start = (canvas: CanvasLike, surface: InkSurface = boardSurface(canvas), onEnd?: () => void) => {
			if (sessions.has(canvas)) stop(canvas);
			if (canvas.readonly) return;
			// The lasso or the highlighter ends first.
			claimTool(canvas, "drawing", () => stop(canvas));
			canvas.deselectAll();
			sessions.set(canvas, new InkSession(ctx, canvas, surface, () => stop(canvas), rerender, () => tools.handwrite(canvas), (at) => embedding.menu(canvas, at), (id) => inkText.drawnOn(canvas, id, surface.host === canvas.wrapperEl ? null : surface.host)));
			if (onEnd) ended.set(canvas, onEnd);
			ctx.events.emit("drawing-mode-changed", canvas, ctx.settings.tool);
		};
		const toggle = (canvas: CanvasLike) => (sessions.has(canvas) ? stop(canvas) : start(canvas));
		inkHost.api = {
			start,
			stop,
			boardSurface,
			active: (canvas) => sessions.has(canvas),
			penSize: (tool) => ((PEN_TOOLS as readonly string[]).includes(tool) ? ctx.settings.sizes[tool as PenTool] : ctx.settings.sizes.pen),
			setPenSize: (canvas, tool, size) => {
				const pen = ((PEN_TOOLS as readonly string[]).includes(tool) ? tool : "pen") as PenTool;
				const v = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(size * 10) / 10));
				const patch = { tool: pen, sizes: { ...ctx.settings.sizes, [pen]: v } };
				const session = sessions.get(canvas);
				if (session) session.configure(patch);
				else void ctx.updateSettings(patch);
				return v;
			},
			setTool: (canvas, tool) => sessions.get(canvas)?.configure({ tool: tool as DrawingSettings["tool"] }),
			tool: () => ctx.settings.tool,
			pens: () => ({ list: ctx.settings.pens, at: Math.max(0, Math.min(ctx.settings.pens.length - 1, ctx.settings.penAt)) }),
			usePen: (at, size) => {
				const s = ctx.settings;
				const pen = s.pens[at];
				if (!pen) return;
				const next = size ? { ...pen, size: Math.min(MAX_SIZE, Math.max(MIN_SIZE, size)) } : pen;
				const patch: Partial<DrawingSettings> = { pens: s.pens.map((p, i) => (i === at ? next : p)), penAt: at, tool: next.tool, color: next.color, pressure: next.pressure, opacity: next.opacity ?? null, dash: next.dash ?? "", sizes: { ...s.sizes, [next.tool]: next.size }, ...(next.smoothing !== undefined ? { smoothing: next.smoothing } : {}), ...(next.tool !== "highlighter" ? { penKind: next.tool } : {}) };
				const session = [...sessions.values()][0];
				if (session) session.configure(patch);
				else void ctx.updateSettings(patch);
			},
			penOnly: () => ctx.settings.penOnly,
			copied: () => !!inkClip.now,
			paste: (canvas, x, y) => sessions.get(canvas)?.pasteAt(x, y),
		};

		ctx.addCanvasKey({ shortcut: "drawing.toggle", handle: (canvas) => (canvas.readonly ? false : (toggle(canvas), true)) });
		ctx.onCanvas((canvas) => () => stop(canvas));
		ctx.on("readonly-change", (canvas) => canvas.readonly && stop(canvas));

		ctx.addCommand({
			id: "toggle-drawing",
			name: ctx.t("drawing.command"),
			icon: "pen-tool",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				if (!checking) toggle(canvas);
				return true;
			},
		});
		ctx.addCardMenuButton({
			id: "drawing",
			icon: "pen-tool",
			tooltip: () => ctx.t("drawing.command"),
			order: 120,
			onClick: (canvas) => toggle(canvas),
		});
		ctx.register(() => {
			inkHost.api = null;
			for (const canvas of [...sessions.keys()]) stop(canvas);
		});
	},
});

