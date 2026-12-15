import { type Menu, Setting } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import type { OpcNode, ShapeName } from "../../data/schema";
import type { I18nKey } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { showPicker } from "../../ui/picker";
import { canvasDirection, common, isTextBox, mutate, nodeType, onlyNodes, selectedNodes, textCardsIn } from "../shared";
import { logError, logTrace } from "../../core/log";
import { shapeMinSize, sizeForTextRoom, textRoom } from "../../geometry/shapes";
import { autoResizeHost } from "./api";

interface AutoResizeSettings {
	/** "Fit text" cards grow up to this width (canvas units), then their lines wrap. */
	maxWidth: number;
	/** The size mode new text cards start in. */
	newCards: Mode;
	/** New "Grow sideways" cards stop at the maximum width and wrap their lines. */
	wrapNew: boolean;
}

interface Watch {
	observer: ResizeObserver;
	/** Typing in the editor iframe: its input events don't reach our document. */
	mutations: MutationObserver;
	onInput: () => void;
	frame: number;
}

type Mode = "off" | "fit" | "height" | "width";
const MODES: readonly Mode[] = ["off", "fit", "height", "width"];
/** The choices in the toolbar's picker: "Fit text" is left out (owner's choice); it stays for new cards (setting) and the "Fit cards to their text" command. */
const PICKER_MODES: readonly Mode[] = MODES.filter((m) => m !== "fit");
const ICONS: Record<Mode, string> = { off: "square", fit: "wrap-text", height: "fold-vertical", width: "fold-horizontal" };
/** Widest a card grows to by itself. */
const MAX_WIDTH = 2400;
/** Only a bound for solving heights: cards never get near it. */
const MAX_HEIGHT = 100000;
/** Narrowest a "Fit text" card shrinks to. */
const FIT_MIN_WIDTH = 80;

function modeOf(extra: Readonly<OpcNode>): Mode {
	return extra.autoFit ? "fit" : extra.autoWidth ? "width" : extra.autoResize ? "height" : "off";
}

const PATCH: Record<Mode, Partial<OpcNode>> = {
	off: { autoResize: undefined, autoWidth: undefined, autoFit: undefined, autoWrap: undefined },
	fit: { autoResize: undefined, autoWidth: undefined, autoFit: true, autoWrap: undefined },
	height: { autoResize: true, autoWidth: undefined, autoFit: undefined, autoWrap: undefined },
	width: { autoResize: undefined, autoWidth: true, autoFit: undefined },
};

/** The shape drawn on the card, if any (set by the shape renderer). */
function shapeOf(node: CanvasNodeLike): ShapeName | null {
	return node.nodeEl.getAttribute("data-opc-shape") as ShapeName | null;
}

/**
 * The card width or height at which its text gets `shortfall` more room than it has now. A
 * shape keeps text inside its outline (a diamond only uses the middle half), so the card grows
 * more than its text does; the size is solved from the outline in one step, since some shapes
 * give text a share that changes with the size (a parallelogram's slant).
 */
function sizeFor(node: CanvasNodeLike, axis: "x" | "y", shortfall: number): number {
	const shape = shapeOf(node);
	// A card whose content is drawn smaller or bigger (Infinite paper's cardScale): its text is
	// measured in its own units, the card's room is in board units.
	const k = contentScale(node);
	const room = textRoom(shape, node.width, node.height)[axis] + shortfall * k;
	return sizeForTextRoom(shape, axis, axis === "x" ? node.height : node.width, room, 1, (axis === "x" ? MAX_WIDTH : MAX_HEIGHT) * k);
}

/** Board units per unit of the card's content: 1, or its scale when its content is drawn scaled. */
function contentScale(node: CanvasNodeLike): number {
	if (!node.nodeEl.hasClass("opc-card-scaled")) return 1;
	const k = parseFloat(node.nodeEl.style.getPropertyValue("--opc-card-scale"));
	return Number.isFinite(k) && k > 0 ? k : 1;
}

/**
 * Whether the card's text can be measured now. Not while the board is zoomed far out (the
 * performance mode stops laying cards out: some browsers then report them empty), and not while
 * the core is still rendering the text: a card with text whose reading view is still empty would
 * measure as nothing and shrink to the smallest size (cards with long text were saved at 80 × 40).
 * The card is measured again once its text is there (the sizer is observed).
 */
function measurable(node: CanvasNodeLike, preview: HTMLElement): boolean {
	if (node.canvas.wrapperEl.hasClass("opc-lod")) return false;
	if (nodeType(node) !== "text" || !node.text?.trim()) return true;
	const sizer = preview.querySelector<HTMLElement>(":scope > .markdown-preview-sizer") ?? preview;
	return !!sizer.textContent?.trim() || !!sizer.querySelector("img, svg, video, canvas, iframe, .internal-embed");
}

/** The reading-mode width the text has now, and the width its longest line needs. */
function previewWidths(node: CanvasNodeLike, content: HTMLElement): { available: number; needed: number } | null {
	const shown = autoResizeHost.shown?.(node)?.width;
	if (shown) return shown;
	const sizer = content.querySelector<HTMLElement>(".markdown-embed-content > .markdown-preview-view > .markdown-preview-sizer");
	const view = sizer?.parentElement;
	if (!sizer || !view || !sizer.isShown() || !measurable(node, view)) return null;
	// In shapes the sizer (and the view around it) can be wider than the card, so the room is
	// the card's content box less the view's padding.
	const win = view.win;
	const outer = win.getComputedStyle(content);
	const inner = win.getComputedStyle(view);
	const room = content.clientWidth - parseFloat(outer.paddingLeft) - parseFloat(outer.paddingRight) - parseFloat(inner.paddingLeft) - parseFloat(inner.paddingRight);
	const available = Math.min(sizer.offsetWidth, room);
	sizer.setCssStyles({ width: "max-content" });
	const needed = sizer.offsetWidth;
	sizer.setCssStyles({ width: "" });
	return { available, needed };
}

/**
 * Measures how tall the node must be to show all of its text, in reading or editing mode.
 * Returns the new node height, or null when it cannot be measured right now.
 */
function neededHeight(node: CanvasNodeLike): number | null {
	const content = node.contentEl;
	if (!content || !content.isConnected) return null;
	if (node.canvas.wrapperEl.hasClass("opc-lod")) return null;
	if (node.isEditing) {
		// Text cards edit inside an iframe.
		const root = content.querySelector<HTMLIFrameElement>("iframe.embed-iframe")?.contentDocument ?? content;
		const scroller = root.querySelector<HTMLElement>(".cm-scroller");
		const cm = root.querySelector<HTMLElement>(".cm-content");
		if (!scroller || !cm) return null;
		const style = scroller.win.getComputedStyle(scroller);
		const inner = cm.offsetHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
		return sizeFor(node, "y", inner - scroller.clientHeight);
	}
	// Where the card is shown on another surface (the Infinite paper), measured there.
	const shown = autoResizeHost.shown?.(node)?.height;
	const preview = content.querySelector<HTMLElement>(".markdown-embed-content > .markdown-preview-view");
	if (!shown && (!preview || !preview.isShown() || !measurable(node, preview))) return null;
	let available: number;
	let needed: number;
	if (shown) ({ available, needed } = shown);
	else {
		available = preview!.clientHeight;
		preview!.setCssStyles({ height: "1px" });
		needed = preview!.scrollHeight;
		preview!.setCssStyles({ height: "" });
	}
	// A card drawn scaled (Infinite paper): its content's laid-out height did not follow the card's
	// (11 Dec: each fit grew it a little more, up to the unscaled text height, so scaled cards came
	// out tall and overlapped). Its text needs `needed` content units whatever the card is now: the
	// room is solved from that alone, plus the content's own padding and border.
	const k = contentScale(node);
	// Measured on another surface: its text box may not fill the card there, so the room is solved
	// from the text's needed height alone, as for a scaled card.
	if (k !== 1 || shown) {
		const num = (v: string) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0);
		const cs = content.win.getComputedStyle(content);
		// The content's own padding and border are drawn scaled with it.
		const pad = num(cs.paddingTop) + num(cs.paddingBottom) + num(cs.borderTopWidth) + num(cs.borderBottomWidth);
		// The card's own frame around the content (its border, the container's padding) is in board units.
		const box = content.parentElement;
		const bs = box ? box.win.getComputedStyle(box) : null;
		const inner = box && bs ? box.clientHeight - num(bs.paddingTop) - num(bs.paddingBottom) : null;
		const shape = shapeOf(node);
		const room = textRoom(shape, node.width, node.height).y;
		const frame = inner !== null && inner > 0 ? Math.max(0, room - inner) : 0;
		return sizeForTextRoom(shape, "y", node.width, (needed + 1 + pad) * k + frame, 1, MAX_HEIGHT * k);
	}
	return sizeFor(node, "y", needed - available + 1);
}

/** A text card with nothing written in it yet (while editing: nothing in the editor). */
function isEmptyText(node: CanvasNodeLike): boolean {
	if (nodeType(node) !== "text") return false;
	if (node.isEditing) {
		const root = node.contentEl?.querySelector<HTMLIFrameElement>("iframe.embed-iframe")?.contentDocument ?? node.contentEl;
		const cm = root?.querySelector<HTMLElement>(".cm-content");
		if (cm) return !cm.textContent?.trim() && !cm.querySelector("img");
	}
	return !(node.text ?? "").trim();
}

/**
 * How wide the node must be for its longest line (lines don't wrap in this mode).
 * Layout sizes (offsetWidth, rects inside the editor iframe) are in canvas units: the canvas
 * zoom is a transform on an ancestor.
 */
function neededWidth(node: CanvasNodeLike): number | null {
	const content = node.contentEl;
	if (!content || !content.isConnected) return null;
	if (node.isEditing) {
		const doc = content.querySelector<HTMLIFrameElement>("iframe.embed-iframe")?.contentDocument;
		const cm = doc?.querySelector<HTMLElement>(".cm-content");
		if (!doc || !cm) return null;
		const range = doc.createRange();
		let widest = 0;
		let lineBox = 0;
		for (const line of cm.querySelectorAll<HTMLElement>(".cm-line")) {
			range.selectNodeContents(line);
			widest = Math.max(widest, range.getBoundingClientRect().width);
			const style = doc.defaultView!.getComputedStyle(line);
			lineBox = Math.max(lineBox, line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
		}
		if (!lineBox) return null;
		// A little room for the caret.
		return sizeFor(node, "x", Math.ceil(widest) + 4 - lineBox);
	}
	const w = previewWidths(node, content);
	return w ? sizeFor(node, "x", w.needed - w.available + 1) : null;
}

/**
 * How wide a "Fit text" card must be: as wide as its text with one line per paragraph, at most
 * `max` (then the lines wrap). Measured in reading mode, so custom fonts and CSS count.
 */
function fittedWidth(node: CanvasNodeLike, max: number): number | null {
	const content = node.contentEl;
	if (!content || !content.isConnected || node.isEditing) return null;
	const w = previewWidths(node, content);
	return w ? Math.min(max * contentScale(node), sizeFor(node, "x", w.needed - w.available + 2)) : null;
}

/**
 * Gives the card a new width without bending its arrows: a card linked only on its left keeps
 * its left edge, only on its right its right edge, and one linked from above or below (or on
 * both sides) grows evenly around its center. A card without arrows grows away from the side
 * text starts on.
 */
function setWidth(node: CanvasNodeLike, width: number): void {
	// The core rounds positions: centering from the rounded box each time would drift a
	// half pixel per change, so the exact center is kept while nothing else moved the card.
	const last = centers.get(node);
	const center = last && last.x === node.x && last.width === node.width ? last.center : node.x + node.width / 2;
	const sides = new Set<string>();
	for (const e of node.canvas.getEdgesForNode(node)) {
		if (e.from.node === node) sides.add(e.from.side);
		if (e.to.node === node) sides.add(e.to.side);
	}
	const left = sides.has("left");
	const right = sides.has("right");
	const keepRight = right && !left ? true : left && !right ? false : sides.size ? null : canvasDirection(node.canvas) === "rtl";
	const x = keepRight === null ? (contentScale(node) >= 1 ? Math.round(center - width / 2) : center - width / 2) : keepRight ? node.x + node.width - width : node.x;
	if (x === node.x) node.resize({ width, height: node.height });
	else node.moveAndResize({ x, y: node.y, width, height: node.height });
	if (keepRight === null) centers.set(node, { x: node.x, width: node.width, center });
	else centers.delete(node);
}
/** Exact centers of cards that grow around their center (see setWidth). */
const centers = new WeakMap<CanvasNodeLike, { x: number; width: number; center: number }>();

/** Per-node choice: the card grows and shrinks to fit its text, downwards or sideways. */
export const autoResizeModule = defineModule<AutoResizeSettings>({
	id: "auto-resize",
	name: "autoResize.name",
	description: "autoResize.desc",
	group: "nodes",
	defaultEnabled: true,
	defaultSettings: { maxWidth: 400, newCards: "width", wrapNew: true },
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		// Older versions stored a boolean here, whatever the type says.
		const stored: unknown = s.newCards;
		return {
			maxWidth: typeof s.maxWidth === "number" && s.maxWidth >= 100 && s.maxWidth <= MAX_WIDTH ? Math.round(s.maxWidth) : defaults.maxWidth,
			// Older versions had an on/off switch for "Fit text": off stays off, on takes the new default.
			newCards: MODES.find((m) => m === stored) ?? (stored === false ? "off" : defaults.newCards),
			wrapNew: typeof s.wrapNew === "boolean" ? s.wrapNew : defaults.wrapNew,
		};
	},
	overlapsWith: ["advanced-canvas"],

	enable(ctx) {
		const watches = new Map<CanvasNodeLike, Watch>();
		/**
		 * "Grow sideways" cards never get narrower than this: the width they had when watching
		 * began, at most a new card's width (an empty new card or shape keeps its size).
		 */
		const floors = new Map<CanvasNodeLike, number>();
		/** Cards being resized by hand: fitting them now would undo the drag. */
		const resizing = new Set<CanvasNodeLike>();

		/**
		 * "Fit text" cards: the text each card had when its width was last chosen. The width is
		 * fitted again only when that text changes (or on the "Fit cards to their text" command):
		 * a card that is only shown again keeps the width it has, so opening, zooming or a change
		 * in fonts never re-flows a whole map (0.25.1 narrowed 96 cards of a real map that way).
		 * Only its height follows its text.
		 */
		const fittedText = new WeakMap<CanvasNodeLike, string>();
		/** Cards whose width the command asked to fit again. */
		const refitWidth = new WeakSet<CanvasNodeLike>();
		/** Cards "Fit text" was asked for: what their height became is written to the debug log. */
		const refitHeight = new WeakSet<CanvasNodeLike>();

		// A card that keeps resizing itself (its new size changes what it measures) froze the app:
		// nothing could be pressed, even after a restart (10 Dec). More than LOOP_MAX automatic
		// resizes in LOOP_MS stops fitting that card until it is edited or fitted by hand again.
		const resizes = new WeakMap<CanvasNodeLike, number[]>();
		const stopped = new WeakSet<CanvasNodeLike>();
		const LOOP_MAX = 12;
		const LOOP_MS = 2000;
		const counted = (node: CanvasNodeLike): boolean => {
			const now = performance.now();
			const list = (resizes.get(node) ?? []).filter((t) => now - t < LOOP_MS);
			list.push(now);
			resizes.set(node, list);
			if (list.length <= LOOP_MAX) return true;
			stopped.add(node);
			logTrace("fit text: STOPPED a resize loop", node.id, `size ${Math.round(node.width)}x${Math.round(node.height)}`, `scale ${contentScale(node)}`);
			return false;
		};
		const held = new WeakMap<CanvasNodeLike, number>();
		const hold = (nodes: readonly CanvasNodeLike[], ms: number) => {
			const until = performance.now() + ms;
			for (const n of nodes) {
				held.set(n, until);
				// Its text is unchanged: nothing to fit once the hold ends either.
				fittedText.set(n, n.text ?? "");
			}
		};
		const fit = (node: CanvasNodeLike) => {
			if (resizing.has(node)) return;
			const until = held.get(node);
			if (until !== undefined) {
				if (performance.now() < until) return;
				held.delete(node);
			}
			if (stopped.has(node)) {
				if (!node.isEditing && !refitWidth.has(node)) return;
				stopped.delete(node);
				resizes.delete(node);
			}
			// An empty text card keeps its size: a new card that took a "fit" mode from its
			// neighbours shrank to one short line before anything was written in it.
			if (isEmptyText(node)) {
				fittedText.set(node, "");
				return;
			}
			// A card drawn scaled (Infinite paper): its sizes and margins scale with it, and are not rounded.
			const k = contentScale(node);
			// Whole pixels of the card's own content: a scaled card measured one content pixel more,
			// then one less, and resized itself back and forth until the app froze (10 Dec, scale 0.12).
			const rnd = (v: number) => (k >= 1 ? Math.round(v) : Math.round(v / k) * k);
			// Changes this small are measuring noise, not a new size (two pixels of its content).
			const tol = k >= 1 ? k : 2 * k;
			const min = node.canvas.config.minContainerDimension * k;
			let width = node.width;
			let widthChanged = false;
			const extra = ctx.data.node(node).get();
			const mode = modeOf(extra);
			// A shaped card keeps room for its text inside the outline.
			const shapeBase = extra.kind === undefined && extra.shape ? shapeMinSize(extra.shape, node.canvas.config.defaultTextNodeDimensions) : null;
			const shapeMin = shapeBase ? { width: shapeBase.width * k, height: shapeBase.height * k } : null;
			if (mode === "fit") {
				const text = node.text ?? "";
				const known = fittedText.get(node);
				if (known === undefined) fittedText.set(node, text);
				const textChanged = known !== undefined && known !== text;
				// Cards an earlier version shrank to the smallest width while their text was not shown yet.
				const shrunk = node.width <= (FIT_MIN_WIDTH + 4) * k;
				if (textChanged || refitWidth.has(node) || shrunk) {
					// While editing the width stays; it fits again once the text is shown.
					const target = fittedWidth(node, ctx.settings.maxWidth);
					// Why "Fit text" left a card as it was (10 Dec: some cards in the Infinite paper did not fit).
					if (target === null && refitWidth.has(node)) {
						const content = node.contentEl;
						logTrace("fit text: not measured", node.id, `connected ${!!content?.isConnected}`, `editing ${!!node.isEditing}`, `lod ${node.canvas.wrapperEl.hasClass("opc-lod")}`, `shown ${!!content?.querySelector<HTMLElement>(".markdown-preview-sizer")?.isShown()}`, `scale ${k}`);
					}
					if (target !== null) {
						const fitted = Math.max(Math.min(FIT_MIN_WIDTH, ctx.settings.maxWidth) * k, min, shapeMin?.width ?? 0, rnd(target));
						// A shrunk card only grows back.
						width = textChanged || refitWidth.has(node) ? fitted : Math.max(node.width, fitted);
						fittedText.set(node, text);
						refitWidth.delete(node);
					}
				}
				if (Math.abs(width - node.width) > tol) {
					if (!counted(node)) return;
					setWidth(node, width);
					node.render();
					widthChanged = true;
				}
			} else if (mode === "width") {
				const target = neededWidth(node);
				// "Wrap at the maximum width": grows up to it, then the lines wrap (height follows).
				const cap = extra.autoWrap ? Math.max(ctx.settings.maxWidth * k, min, shapeMin?.width ?? 0) : MAX_WIDTH * k;
				if (target !== null) {
					width = Math.min(cap, Math.max(min, floors.get(node) ?? 0, shapeMin?.width ?? 0, rnd(target)));
					node.nodeEl.toggleAttribute("data-opc-wrap", !!extra.autoWrap && rnd(target) > cap);
				}
				if (Math.abs(width - node.width) > tol) {
					if (!counted(node)) return;
					setWidth(node, width);
					node.render();
					widthChanged = true;
				}
			}
			const target = neededHeight(node);
			const asked = refitHeight.has(node);
			refitHeight.delete(node);
			if (target === null) {
				if (asked) logTrace("fit text: height not measured", node.id, `${Math.round(node.width)}x${Math.round(node.height)}`);
				return;
			}
			const height = Math.max(min, shapeMin?.height ?? 0, rnd(target));
			// What "Fit text" did to the height (12 Dec: cards kept empty room below their text).
			if (asked) logTrace("fit text: height", node.id, `${Math.round(node.width)}x${Math.round(node.height)} -> ${Math.round(height)}`, `scale ${k}`, `mode ${mode}`);
			// A width within a pixel was left alone above: resizing to the same size would still
			// redraw the card's arrows (and drop a label the core has just opened for editing).
			if (Math.abs(height - node.height) <= tol && !widthChanged) return;
			if (!widthChanged && !counted(node)) return;
			if (k !== 1) logTrace("fit text: scaled card", node.id, `scale ${k}`, `${Math.round(node.width)}x${Math.round(node.height)} -> height ${Math.round(height)}`);
			node.resize({ width: node.width, height });
			node.render();
			// An automatic fit is not a user action: fold it into the current undo step.
			node.canvas.overrideHistory();
		};

		const schedule = (node: CanvasNodeLike) => {
			const w = watches.get(node);
			if (!w || w.frame) return;
			w.frame = window.requestAnimationFrame(() => {
				w.frame = 0;
				observeTargets(node, w);
				fit(node);
			});
		};

		const observeTargets = (node: CanvasNodeLike, w: Watch) => {
			// Only what the card shows now: the editor of a card that stopped editing stays alive
			// for the next card, and watching it would refit this one on every change there.
			w.observer.disconnect();
			w.mutations.disconnect();
			for (const el of node.contentEl?.querySelectorAll<HTMLElement>(".markdown-preview-sizer, .cm-content") ?? []) w.observer.observe(el);
			const cm = node.contentEl?.querySelector<HTMLIFrameElement>("iframe.embed-iframe")?.contentDocument?.querySelector<HTMLElement>(".cm-content");
			if (cm) {
				w.observer.observe(cm);
				w.mutations.observe(cm, { childList: true, subtree: true, characterData: true });
			}
		};

		const watch = (node: CanvasNodeLike) => {
			if (watches.has(node)) return schedule(node);
			floors.set(node, Math.min(node.width, node.canvas.config.defaultTextNodeDimensions.width));
			const w: Watch = { observer: new ResizeObserver(() => schedule(node)), mutations: new MutationObserver(() => schedule(node)), onInput: () => schedule(node), frame: 0 };
			watches.set(node, w);
			node.nodeEl.addEventListener("input", w.onInput, true);
			observeTargets(node, w);
			schedule(node);
		};

		const unwatch = (node: CanvasNodeLike) => {
			const w = watches.get(node);
			if (!w) return;
			w.observer.disconnect();
			w.mutations.disconnect();
			if (w.frame) cancelAnimationFrame(w.frame);
			node.nodeEl.removeEventListener("input", w.onInput, true);
			watches.delete(node);
			floors.delete(node);
		};

		ctx.decorateNodes({
			apply: (node, extra) => {
				const mode = nodeType(node) === "text" || nodeType(node) === "file" ? modeOf(extra) : "off";
				node.nodeEl.toggleAttribute("data-opc-auto-resize", mode !== "off");
				node.nodeEl.toggleAttribute("data-opc-auto-width", mode === "width");
				if (mode !== "width" || !extra.autoWrap) node.nodeEl.removeAttribute("data-opc-wrap");
				if (mode !== "off") watch(node);
				else unwatch(node);
			},
			clear: (node) => {
				node.nodeEl.removeAttribute("data-opc-auto-resize");
				node.nodeEl.removeAttribute("data-opc-auto-width");
				node.nodeEl.removeAttribute("data-opc-wrap");
				unwatch(node);
			},
		});
		ctx.on("node-removed", unwatch);
		// The editor iframe appears a moment after editing starts: observe it once it's there.
		ctx.on("node-editing", (node) => {
			if (!watches.has(node)) return;
			schedule(node);
			ctx.registerInterval(window.setTimeout(() => schedule(node), 250));
		});
		ctx.register(() => {
			for (const node of [...watches.keys()]) unwatch(node);
		});

		// Resizing a card by hand drops the automatic size it would snap back to: a new height
		// turns auto-resize off, a new width alone keeps the height growing with the text. Every
		// card resized by hand is marked, so "Fit text (soft)" leaves its size alone.
		ctx.onCanvas((canvas) => {
			const win = canvas.wrapperEl.win;
			let sizes: Map<CanvasNodeLike, { width: number; height: number }> | null = null;
			const onDown = (evt: PointerEvent) => {
				const handle = (evt.target as Element | null)?.closest(".canvas-node-resizer");
				if (!handle || canvas.readonly) return;
				const layer = canvas.nodeInteractionLayer;
				const nodes = (layer && handle.parentElement === layer.interactionEl ? (layer.target ? [layer.target] : []) : selectedNodes(canvas)).filter((n) => nodeType(n) === "text" || nodeType(n) === "file");
				if (!nodes.length) return;
				sizes = new Map(nodes.map((n) => [n, { width: n.width, height: n.height }]));
				for (const n of nodes) if (modeOf(ctx.data.node(n).get()) !== "off") resizing.add(n);
			};
			const onUp = () => {
				if (!sizes) return;
				const before = sizes;
				sizes = null;
				// Let the core finish the resize first.
				win.setTimeout(() => {
					const changes: [CanvasNodeLike, Partial<OpcNode>][] = [];
					for (const [node, size] of before) {
						const auto = resizing.delete(node);
						const extra = ctx.data.node(node).get();
						const mode = modeOf(extra);
						const resized = Math.abs(node.height - size.height) > 1 || Math.abs(node.width - size.width) > 1;
						const mark: Partial<OpcNode> = resized && !extra.sizedByHand ? { sizedByHand: true } : {};
						if (auto && Math.abs(node.height - size.height) > 1) changes.push([node, { ...PATCH.off, ...mark }]);
						else if (auto && Math.abs(node.width - size.width) > 1 && mode !== "height") changes.push([node, { ...PATCH.height, ...mark }]);
						else {
							if (Object.keys(mark).length) changes.push([node, mark]);
							if (auto) schedule(node);
						}
					}
					if (!changes.length) return;
					// Joins the core's pending undo step for the resize.
					try {
						for (const [node, patch] of changes) ctx.data.node(node).set(patch);
					} catch (error) {
						logError("[overpowered-canvas] auto-resize: leaving auto mode after a resize failed", error);
					}
					canvas.menu.render(true);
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

		const eligible = (selection: Parameters<typeof onlyNodes>[0]) => textCardsIn(ctx, selection);
		const current = (nodes: CanvasNodeLike[]) => common(nodes, (n) => modeOf(ctx.data.node(n).get()));

		ctx.addMenuButton({
			id: "auto-resize",
			icon: (selection) => {
				const mode = current(eligible(selection) ?? []) ?? "off";
				return mode === "off" ? ICONS.height : ICONS[mode];
			},
			tooltip: () => ctx.t("autoResize.button"),
			order: 13,
			isVisible: (selection) => !!eligible(selection),
			isActive: (selection) => (current(eligible(selection) ?? []) ?? "off") !== "off",
			onClick: ({ canvas, selection, buttonEl }) => {
				const nodes = eligible(selection) ?? [];
				const now = current(nodes);
				showPicker(
					buttonEl,
					[{ columns: 3, items: PICKER_MODES.map((m) => ({ id: m, label: ctx.t(`autoResize.mode.${m}` as I18nKey), icon: ICONS[m], active: now === m })) }],
					(id) => {
						const mode = id as Mode;
						mutate(ctx, canvas, () => {
							for (const node of nodes) ctx.data.node(node).set(PATCH[mode]);
						});
						canvas.menu.render(true);
					},
				);
			},
		});

		const newCardPatch = (): Partial<OpcNode> | null =>
			ctx.settings.newCards === "off" ? null : { ...PATCH[ctx.settings.newCards], ...(ctx.settings.newCards === "width" && ctx.settings.wrapNew ? { autoWrap: true } : {}) };
		// New text cards start in the chosen size mode.
		const patched = new WeakSet<object>();
		ctx.onCanvas((canvas) => {
			const proto = Object.getPrototypeOf(canvas) as CanvasLike;
			if (patched.has(proto)) return;
			patched.add(proto);
			ctx.patch("canvas.createTextNode", proto, {
				createTextNode: (next) =>
					function (this: CanvasLike, ...args: Parameters<CanvasLike["createTextNode"]>) {
						const node = next.apply(this, args);
						if (ctx.settings.newCards !== "off" && node && !this.readonly)
							try {
								ctx.data.node(node).set(newCardPatch()!, { history: false });
							} catch (error) {
								logError("[overpowered-canvas] auto-resize: fitting a new card failed", error);
							}
						return node;
					},
			});
		});

		/**
		 * Draws the auto-sized cards among `nodes` (off-screen ones too, with the far-out view's
		 * placeholders lifted for the moment) and fits them until their sizes stop changing.
		 */
		const settle = async (canvas: CanvasLike, nodes: readonly CanvasNodeLike[]) => {
			// Cards with pen strokes on them keep their size: refitted, their text would flow anew and
			// the strokes (a circle round a word, an underline) would no longer sit on what they marked.
			const inked = new Set<string>();
			for (const n of canvas.nodes.values()) {
				const x = ctx.data.node(n).get();
				if (x.kind === "ink" && x.anchor) inked.add(x.anchor);
			}
			const list = nodes.filter((n) => (nodeType(n) === "text" || nodeType(n) === "file") && modeOf(ctx.data.node(n).get()) !== "off" && canvas.nodes.get(n.id) === n && !inked.has(n.id));
			if (!list.length) return;
			const wrapper = canvas.wrapperEl;
			const lifted = ["opc-lod", "opc-lod-moving"].filter((c) => wrapper.hasClass(c));
			for (const c of lifted) wrapper.removeClass(c);
			const win = wrapper.win;
			const frame = () => new Promise<void>((r) => win.requestAnimationFrame(() => r()));
			const pause = async () => {
				await frame();
				await frame();
				await new Promise<void>((r) => win.setTimeout(r, 80));
			};
			try {
				for (const n of list) if (!n.isAttached) n.attach();
				for (const n of list) n.render();
				await pause();
				for (let pass = 0; pass < 4; pass++) {
					const before = list.map((n) => `${n.width}x${n.height}`).join();
					for (const n of list) fit(n);
					await pause();
					if (list.map((n) => `${n.width}x${n.height}`).join() === before) break;
				}
			} finally {
				for (const c of lifted) if (!wrapper.hasClass(c)) wrapper.addClass(c);
			}
		};
		autoResizeHost.api = { settle, newCardPatch, hold };
		ctx.register(() => {
			if (autoResizeHost.api?.settle === settle) autoResizeHost.api = null;
		});

		/**
		 * "Fit text" for the selected text cards, or all of them. Hard: every card. Soft: not the
		 * cards with pen strokes on them, nor those resized by hand.
		 */
		const fitAll = (canvas: CanvasLike, soft: boolean) => {
			const chosen = [...canvas.selection].filter((i): i is CanvasNodeLike => "nodeEl" in i);
			const inked = new Set<string>();
			if (soft) for (const n of canvas.nodes.values()) {
				const a = ctx.data.node(n).get().anchor;
				if (a) inked.add(a);
			}
			const nodes = (chosen.length ? chosen : [...canvas.nodes.values()]).filter((n) => {
				if (nodeType(n) !== "text" || !isTextBox(ctx, n)) return false;
				const extra = ctx.data.node(n).get();
				if (extra.sticky) return false;
				return !soft || !(extra.sizedByHand || extra.drawingCard || inked.has(n.id));
			});
			if (!nodes.length) return;
			for (const node of nodes) (refitWidth.add(node), refitHeight.add(node));
			mutate(ctx, canvas, () => {
				for (const node of nodes) ctx.data.node(node).set({ ...PATCH.fit, sizedByHand: undefined });
			});
			// Every chosen card now, also those off screen (auto layout then sees their real size).
			void settle(canvas, nodes);
		};
		/**
		 * One-off: the selected text and note cards get the height their text needs, top-left
		 * corner fixed. Cards off screen are drawn first so they can be measured. One undo step.
		 */
		const expandToText = async (canvas: CanvasLike, nodes: CanvasNodeLike[]) => {
			nodes = nodes.filter((n) => nodeType(n) === "text" || nodeType(n) === "file");
			if (!nodes.length || canvas.readonly) return;
			for (const n of nodes) if (!n.isAttached) n.attach();
			for (const n of nodes) n.render();
			const win = canvas.wrapperEl.win;
			const frame = () => new Promise<void>((r) => win.requestAnimationFrame(() => r()));
			const settle = async () => {
				await frame();
				await frame();
				await new Promise<void>((r) => win.setTimeout(r, 80));
			};
			// Markdown renders over a few frames, and the text can reflow once the card is taller:
			// measure and resize until nothing changes, then save it all as one step.
			const original = new Map(nodes.map((n) => [n, n.height]));
			const min = canvas.config.minContainerDimension;
			await settle();
			for (let pass = 0; pass < 4; pass++) {
				let changed = false;
				for (const n of nodes) {
					const target = neededHeight(n);
					if (target === null) continue;
					const height = Math.max(min, Math.round(target));
					if (Math.abs(height - n.height) <= 1) continue;
					n.resize({ width: n.width, height });
					n.render();
					changed = true;
				}
				if (!changed) break;
				await settle();
			}
			const heights = new Map(nodes.map((n) => [n, n.height]));
			for (const [n, h] of original) n.resize({ width: n.width, height: h });
			mutate(ctx, canvas, () => {
				for (const [n, height] of heights) {
					if (height === original.get(n)) continue;
					n.moveAndResize({ x: n.x, y: n.y, width: n.width, height });
					n.render();
				}
			});
			canvas.requestFrame();
		};
		const expandItem = (menu: Menu, canvas: CanvasLike, nodes: CanvasNodeLike[]) => {
			if (canvas.readonly || !nodes.some((n) => nodeType(n) === "text" || nodeType(n) === "file")) return;
			menu.addItem((item) => item.setSection("action").setTitle(ctx.t("autoResize.expand")).setIcon("unfold-vertical").onClick(() => void expandToText(canvas, nodes)));
		};
		ctx.onSelectionMenu((menu, canvas) => expandItem(menu, canvas, selectedNodes(canvas)));
		ctx.onNodeMenu((menu, node) => expandItem(menu, node.canvas, [node]));
		ctx.addCommand({
			id: "expand-to-text",
			name: ctx.t("autoResize.expand"),
			icon: "unfold-vertical",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				const nodes = canvas ? selectedNodes(canvas) : [];
				if (!canvas || canvas.readonly || !nodes.length) return false;
				if (!checking) void expandToText(canvas, nodes);
				return true;
			},
		});

		for (const soft of [false, true])
			ctx.addCommand({
				id: soft ? "fit-cards-soft" : "fit-cards",
				name: ctx.t(soft ? "autoResize.fitSoft" : "autoResize.fitAll"),
				icon: soft ? "wand-sparkles" : "wrap-text",
				checkCallback: (checking) => {
					const canvas = ctx.activeCanvas();
					if (!canvas || canvas.readonly) return false;
					if (!checking) fitAll(canvas, soft);
					return true;
				},
			});
		// The same from the card menu and the selection menu (no keyboard needed).
		const fitItems = (menu: Menu, canvas: CanvasLike) => {
			if (canvas.readonly) return;
			for (const soft of [false, true])
				menu.addItem((item) =>
					item
						.setSection("action")
						.setTitle(ctx.t(soft ? "autoResize.fitSoft" : "autoResize.fitAll"))
						.setIcon(soft ? "wand-sparkles" : "wrap-text")
						.onClick(() => fitAll(canvas, soft)),
				);
		};
		ctx.onSelectionMenu((menu, canvas) => fitItems(menu, canvas));
		ctx.onNodeMenu((menu, node) => {
			if (nodeType(node) === "text") fitItems(menu, node.canvas);
		});
	},

	renderSettings(el, ctx: ModuleContext<AutoResizeSettings>) {
		new Setting(el)
			.setName(ctx.t("autoResize.maxWidth.name"))
			.setDesc(ctx.t("autoResize.maxWidth.desc"))
			.addText((t) => {
				t.inputEl.type = "number";
				t.setValue(String(ctx.settings.maxWidth)).onChange((v) => {
					const n = Number(v);
					if (Number.isFinite(n) && n >= 100 && n <= MAX_WIDTH) void ctx.updateSettings({ maxWidth: Math.round(n) });
				});
			});
		new Setting(el)
			.setName(ctx.t("autoResize.newCards.name"))
			.setDesc(ctx.t("autoResize.newCards.desc"))
			.addDropdown((d) =>
				d
					.addOptions(Object.fromEntries(MODES.map((m) => [m, ctx.t(`autoResize.mode.${m}` as I18nKey)])))
					.setValue(ctx.settings.newCards)
					.onChange((v) => ctx.updateSettings({ newCards: v as Mode })),
			);
		new Setting(el)
			.setName(ctx.t("autoResize.wrapNew.name"))
			.setDesc(ctx.t("autoResize.wrapNew.desc"))
			.addToggle((t) => t.setValue(ctx.settings.wrapNew).onChange((v) => ctx.updateSettings({ wrapNew: v })));
	},
});
