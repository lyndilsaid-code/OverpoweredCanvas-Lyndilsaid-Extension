import { setIcon } from "obsidian";
import type { Translate } from "../../i18n";
import { boxesOf, sameEnd, type End } from "./ends";

/** Farther than this it is a stroke, nearer a tap (px). */
const TAP_PX = 10;
const TAP_MS = 500;
/** A finger this soon after the pen is the hand holding it. */
const PALM_MS = 600;
const SVG = "http://www.w3.org/2000/svg";

interface Host {
	t: Translate;
	at: (x: number, y: number) => End | null;
	done: (from: End, to: End, x: number, y: number) => void;
	/** Closed from its own hint or with Esc. */
	ended: () => void;
}

/**
 * Follows the pen over the whole window while the arrows are on. Pen and mouse draw from what they
 * press; a finger goes on scrolling and zooming what is under it, and its taps choose the two ends.
 */
export class ArrowLayer {
	private mode: "all" | "cards" | null = null;
	private svg: SVGSVGElement | null = null;
	private hint: HTMLElement | null = null;
	private stroke: { id: number; from: End; x: number; y: number; moved: boolean } | null = null;
	private finger: { id: number; end: End; x: number; y: number; t: number; target: EventTarget | null } | null = null;
	private picked: End | null = null;
	private penAt = -Infinity;
	/** The click that follows a press taken here is not for what is under it. */
	private eatClick = 0;
	private readonly undo: (() => void)[] = [];

	constructor(
		private readonly win: Window,
		private readonly host: Host,
	) {}

	arm(mode: "all" | "cards" | null): void {
		if (this.mode === mode) return;
		this.stop();
		this.picked = null;
		if (mode && !this.mode) this.listen();
		if (!mode) for (const off of this.undo.splice(0)) off();
		this.mode = mode;
		this.showHint();
	}

	destroy(): void {
		this.arm(null);
	}

	private listen(): void {
		const add = (type: string, f: (e: never) => void) => {
			this.win.addEventListener(type, f as (e: Event) => void, { capture: true, passive: false });
			this.undo.push(() => this.win.removeEventListener(type, f as (e: Event) => void, { capture: true }));
		};
		add("pointerdown", (e: PointerEvent) => this.down(e));
		add("pointermove", (e: PointerEvent) => this.move(e));
		add("pointerup", (e: PointerEvent) => this.up(e));
		add("pointercancel", (e: PointerEvent) => {
			if (e.pointerId === this.stroke?.id) this.stop();
			if (e.pointerId === this.finger?.id) this.finger = null;
		});
		// What a press taken here would still do as a mouse press, or as the system's scroll with the pen.
		for (const type of ["mousedown", "mousemove", "mouseup", "dragstart", "contextmenu", "touchstart", "touchmove", "touchend"])
			add(type, (e: Event) => {
				if (this.stroke) this.take(e);
			});
		for (const type of ["click", "dblclick", "auxclick"])
			add(type, (e: Event) => {
				if (performance.now() > this.eatClick) return;
				this.take(e);
				if (type === "click") this.eatClick = 0;
			});
		add("keydown", (e: KeyboardEvent) => {
			if (e.key !== "Escape" || this.mode !== "all") return;
			this.take(e);
			if (this.stroke || this.picked) {
				this.stop();
				this.pick(null);
			} else this.host.ended();
		});
	}

	private take(e: Event): void {
		if (e.cancelable) e.preventDefault();
		e.stopImmediatePropagation();
	}

	private down(e: PointerEvent): void {
		const target = e.target as Element | null;
		// A new press ends one whose release never came.
		if (this.stroke && e.pointerType !== "touch") this.stop();
		if (this.stroke) return this.take(e);
		this.finger = null;
		this.eatClick = 0;
		if (!target?.closest || (e.pointerType === "mouse" && e.button !== 0)) return;
		if (target.closest("button, input, textarea, .clickable-icon, .menu, .modal-container, .opc-link-arrows-hint")) return;
		// (The panels over any other view are not the reader's own.)
		if (this.mode === "cards" && (!target.closest(".opc-reader-window") || target.closest(".opc-reader-outside"))) return;
		const end = this.host.at(e.clientX, e.clientY);
		if (e.pointerType === "touch") {
			if (this.mode === "all" && end && e.isPrimary && performance.now() - this.penAt > PALM_MS) this.finger = { id: e.pointerId, end, x: e.clientX, y: e.clientY, t: performance.now(), target: e.target };
			return;
		}
		if (e.pointerType === "pen") this.penAt = performance.now();
		if (!end || (this.mode === "cards" && end.kind !== "card")) {
			// The pen writes nothing while the arrows are on; the mouse still moves the view.
			if (this.mode === "all" && e.pointerType === "pen" && target.closest(".canvas-wrapper, .opc-reader-window")) {
				this.eatClick = performance.now() + TAP_MS;
				this.take(e);
			}
			return;
		}
		this.take(e);
		this.stroke = { id: e.pointerId, from: end, x: e.clientX, y: e.clientY, moved: false };
		this.draw(e.clientX, e.clientY);
	}

	private move(e: PointerEvent): void {
		const f = this.finger;
		if (f?.id === e.pointerId && Math.hypot(e.clientX - f.x, e.clientY - f.y) > TAP_PX) this.finger = null;
		const s = this.stroke;
		if (s?.id !== e.pointerId) return;
		this.take(e);
		if (e.pointerType === "pen") this.penAt = performance.now();
		if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) > TAP_PX) s.moved = true;
		this.draw(e.clientX, e.clientY);
	}

	private up(e: PointerEvent): void {
		const f = this.finger;
		if (f?.id === e.pointerId) {
			this.finger = null;
			if (performance.now() - f.t > TAP_MS) return;
			this.take(e);
			// The view under the finger lets go of the press it saw begin.
			f.target?.dispatchEvent(new PointerEvent("pointercancel", { pointerId: e.pointerId, pointerType: "touch", bubbles: true, clientX: e.clientX, clientY: e.clientY }));
			this.eatClick = performance.now() + TAP_MS;
			return this.tap(f.end, e.clientX, e.clientY);
		}
		const s = this.stroke;
		if (s?.id !== e.pointerId) return;
		this.take(e);
		if (e.pointerType === "pen") this.penAt = performance.now();
		const { clientX: x, clientY: y } = e;
		const to = s.moved ? this.host.at(x, y) : null;
		this.stop();
		this.eatClick = performance.now() + 120;
		if (!s.moved) return this.mode === "all" ? this.tap(s.from, x, y) : undefined;
		if (to && !sameEnd(s.from, to)) {
			this.pick(null);
			this.host.done(s.from, to, x, y);
		}
	}

	private tap(end: End, x: number, y: number): void {
		const from = this.picked;
		if (!from) return this.pick(end);
		this.pick(null);
		if (!sameEnd(from, end)) this.host.done(from, end, x, y);
	}

	private pick(end: End | null): void {
		this.picked = end;
		this.showHint();
	}

	private stop(): void {
		this.stroke = null;
		this.svg?.remove();
		this.svg = null;
	}

	/** The arrow from the middle of what it starts on to the pen, with both ends framed. */
	private draw(x: number, y: number): void {
		const s = this.stroke;
		if (!s) return;
		const doc = this.win.document;
		if (!this.svg) {
			this.svg = doc.createElementNS(SVG, "svg");
			this.svg.setAttribute("class", "opc-link-arrows");
			doc.body.appendChild(this.svg);
		}
		const to = s.moved ? this.host.at(x, y) : null;
		const land = to && !sameEnd(s.from, to) && !(s.from.kind === "place" && to.kind === "place") ? to : null;
		const boxes = [...boxesOf(s.from), ...(land ? boxesOf(land) : [])];
		const first = boxesOf(s.from)[0];
		const mid = first ? { x: first.x + first.w / 2, y: first.y + first.h / 2 } : { x: s.x, y: s.y };
		// The middle of a card larger than the screen, or under a panel, is out of sight: from the pen then.
		const seen = this.host.at(mid.x, mid.y);
		const a = seen && sameEnd(seen, s.from) ? mid : { x: s.x, y: s.y };
		const f = (n: number) => n.toFixed(1);
		const angle = Math.atan2(y - a.y, x - a.x);
		const side = (d: number) => `${f(x - 13 * Math.cos(angle + d))},${f(y - 13 * Math.sin(angle + d))}`;
		this.svg.classList.toggle("is-on", !!land);
		this.svg.replaceChildren(
			...boxes.map((b) => {
				const r = doc.createElementNS(SVG, "rect");
				for (const [k, v] of Object.entries({ x: b.x - 3, y: b.y - 3, width: b.w + 6, height: b.h + 6, rx: 6 })) r.setAttribute(k, f(v));
				return r;
			}),
		);
		if (!s.moved) return;
		const line = doc.createElementNS(SVG, "path");
		line.setAttribute("d", `M${f(a.x)},${f(a.y)} L${f(x)},${f(y)}`);
		const head = doc.createElementNS(SVG, "path");
		head.setAttribute("class", "is-head");
		head.setAttribute("d", `M${f(x)},${f(y)} L${side(0.45)} L${side(-0.45)} Z`);
		this.svg.append(line, head);
	}

	private showHint(): void {
		this.hint?.remove();
		this.hint = null;
		if (this.mode !== "all") return;
		const { t } = this.host;
		const el = (this.hint = this.win.document.body.createDiv({ cls: "opc-link-arrows-hint", attr: { role: "status" } }));
		el.toggleClass("is-picked", !!this.picked);
		el.createSpan({ text: t(this.picked ? "linkArrows.hint.second" : "linkArrows.hint") });
		const close = el.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("linkArrows.end") } });
		setIcon(close, "x");
		close.addEventListener("click", () => this.host.ended());
	}
}
