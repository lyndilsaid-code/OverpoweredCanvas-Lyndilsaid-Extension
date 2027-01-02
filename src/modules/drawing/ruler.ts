/**
 * A ruler, a set square or a circle lying on the paper while drawing: a finger moves it, two turn
 * and stretch it, and a pen pressed by its edge draws along it. It keeps its place on screen, and
 * its marks follow the zoom.
 */
import { setIcon } from "obsidian";
import type { Translate } from "../../i18n";
import { PX_PER_MM } from "../paper/layout";
import { corners, fitSize, formatLength, grabEdge, RULER_DEPTH, RULER_KINDS, snapAngle, tickSteps, type Along, type Pt, type RulerAt } from "./ruler-geometry";

export interface RulerHost {
	el: HTMLElement;
	t: Translate;
	/** Pixels for each unit of the board, where the view is. */
	perUnit(): number;
	/** Half the width of the pen in use on screen (px), or null when it doesn't draw along edges. */
	halfWidth(): number | null;
	/** A press by an edge, on the ruler itself: the pen's. */
	press(evt: PointerEvent): void;
	close(): void;
}

const ICONS = { ruler: "ruler", square: "triangle-right", circle: "circle" } as const;
/** Where it was left, for the next time. */
let last: RulerAt | null = null;

export class Ruler {
	private readonly el: HTMLElement;
	private readonly svg: SVGSVGElement;
	private readonly tools: HTMLElement;
	private readonly readout: HTMLElement;
	private at: RulerAt;
	/** What holds it: the fingers (or the pen) on it, and how it was when they came. */
	private readonly held = new Map<number, Pt>();
	private from: { at: RulerAt; points: Pt[] } | null = null;
	private drawn = "";
	private timer: number;

	constructor(private readonly host: RulerHost) {
		const box = host.el.getBoundingClientRect();
		const middle = { x: box.width / 2, y: box.height / 2 };
		this.at = last ? { ...last, x: Math.min(box.width - 40, Math.max(40, last.x)), y: Math.min(box.height - 40, Math.max(40, last.y)) } : { kind: "ruler", ...middle, angle: 0, size: fitSize("ruler", Math.min(560, box.width * 0.7)) };
		this.el = host.el.createDiv({ cls: "opc-ruler" });
		this.svg = this.el.createSvg("svg", { cls: "opc-ruler-body" });
		this.tools = this.el.createDiv({ cls: "opc-ruler-tools" });
		this.readout = this.el.createDiv({ cls: "opc-ruler-readout" });
		this.button("shapes", "drawing.ruler.kind", () => {
			const kind = RULER_KINDS[(RULER_KINDS.indexOf(this.at.kind) + 1) % RULER_KINDS.length]!;
			this.set({ kind, size: fitSize(kind, this.at.size) });
		});
		this.button("rotate-cw", "drawing.ruler.turn", () => this.set({ angle: (Math.floor(this.at.angle / 15 + 1e-6) * 15 + 15) % 360 }));
		this.button("minus", "drawing.ruler.smaller", () => this.set({ size: fitSize(this.at.kind, this.at.size / 1.25) }));
		this.button("plus", "drawing.ruler.larger", () => this.set({ size: fitSize(this.at.kind, this.at.size * 1.25) }));
		this.button("x", "drawing.ruler.close", () => host.close());
		this.el.addEventListener("pointerdown", this.down);
		this.el.addEventListener("pointermove", this.move);
		this.el.addEventListener("pointerup", this.up);
		this.el.addEventListener("pointercancel", this.up);
		// The marks follow a zoom; nothing is touched while it stays.
		this.timer = host.el.win.setInterval(() => this.draw(), 250);
		this.draw();
	}

	destroy(): void {
		this.host.el.win.clearInterval(this.timer);
		last = this.at;
		this.el.remove();
	}

	/** The edge a press draws along, as a way from one screen point to another; null away from the edges. */
	along(clientX: number, clientY: number): Along | null {
		const half = this.host.halfWidth();
		if (half === null) return null;
		const box = this.host.el.getBoundingClientRect();
		const lead = grabEdge(this.at, { x: clientX - box.left, y: clientY - box.top }, half);
		return lead && ((p) => {
			const q = lead({ x: p.x - box.left, y: p.y - box.top });
			return { x: q.x + box.left, y: q.y + box.top };
		});
	}

	/** The length of the line being drawn along it (px); null: none. */
	measure(px: number | null): void {
		this.say(px === null ? null : formatLength(px / this.perMm()));
	}

	private perMm(): number {
		return Math.max(1e-300, this.host.perUnit() * PX_PER_MM);
	}

	private button(icon: string, label: "drawing.ruler.kind" | "drawing.ruler.turn" | "drawing.ruler.smaller" | "drawing.ruler.larger" | "drawing.ruler.close", run: () => void): void {
		const b = this.tools.createEl("button", { cls: "clickable-icon", attr: { "aria-label": this.host.t(label) } });
		setIcon(b, icon);
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", run);
	}

	private set(patch: Partial<RulerAt>): void {
		this.at = { ...this.at, ...patch };
		this.draw();
	}

	private readonly down = (evt: PointerEvent): void => {
		if (evt.pointerType !== "touch") {
			if (evt.button !== 0) return;
			if (this.along(evt.clientX, evt.clientY)) return this.host.press(evt);
			// A pen can't be there twice: what it held lost its release.
			this.held.clear();
		}
		evt.preventDefault();
		evt.stopPropagation();
		if (this.held.size >= 2) this.held.clear();
		this.held.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		try {
			this.el.setPointerCapture(evt.pointerId);
		} catch {
			// The press is over already.
		}
		this.hold();
	};

	private hold(): void {
		this.from = this.held.size ? { at: this.at, points: [...this.held.values()] } : null;
	}

	private readonly move = (evt: PointerEvent): void => {
		if (!this.held.has(evt.pointerId) || !this.from) return;
		evt.preventDefault();
		evt.stopPropagation();
		this.held.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		const { at, points } = this.from;
		const now = [...this.held.values()];
		const [a, b] = points;
		const [c, d] = now;
		if (!a || !c) return;
		if (!b || !d) return this.set({ x: at.x + c.x - a.x, y: at.y + c.y - a.y });
		const was = { x: b.x - a.x, y: b.y - a.y };
		const is = { x: d.x - c.x, y: d.y - c.y };
		const turned = ((Math.atan2(is.y, is.x) - Math.atan2(was.y, was.x)) * 180) / Math.PI;
		const k = Math.hypot(is.x, is.y) / Math.max(20, Math.hypot(was.x, was.y));
		this.set({ x: at.x + (c.x + d.x - a.x - b.x) / 2, y: at.y + (c.y + d.y - a.y - b.y) / 2, angle: snapAngle(at.angle + turned), size: fitSize(at.kind, at.size * k) });
	};

	private readonly up = (evt: PointerEvent): void => {
		if (!this.held.delete(evt.pointerId)) return;
		evt.stopPropagation();
		this.hold();
	};

	private said: string | null = null;
	private say(length: string | null): void {
		this.said = length;
		const { kind, angle, size } = this.at;
		const text = length ?? (kind === "circle" ? `⌀ ${formatLength(size / this.perMm())}` : `${Math.round(angle)}°`);
		if (this.readout.textContent !== text) this.readout.setText(text);
		this.readout.toggleClass("is-measure", length !== null);
	}

	private draw(): void {
		const { kind, x, y, angle, size } = this.at;
		const mm = this.perMm();
		const key = `${kind},${x},${y},${angle},${size},${mm}`;
		if (key === this.drawn) return;
		this.drawn = key;
		this.el.style.transform = `translate(${x}px, ${y}px) rotate(${angle}deg)`;
		this.el.dataset.kind = kind;
		this.svg.empty();
		if (kind === "circle") {
			this.svg.createSvg("circle", { cls: "opc-ruler-shape", attr: { cx: 0, cy: 0, r: size / 2 } });
		} else {
			const at = corners(this.at);
			this.svg.createSvg("path", { cls: "opc-ruler-shape", attr: { d: `M${at.map((p) => `${p.x} ${p.y}`).join("L")}Z` } });
			if (kind === "ruler") {
				this.marks({ x: -size / 2, y: -RULER_DEPTH / 2 }, size, 1, mm);
				this.marks({ x: -size / 2, y: RULER_DEPTH / 2 }, size, -1, mm);
			} else this.marks(at[2]!, size, -1, mm);
		}
		const first = this.tools.querySelector("button");
		if (first) setIcon(first, ICONS[kind]);
		this.say(this.said);
	}

	/** The marks along an edge, from its left end; `side`: 1 when the ruler lies below it. */
	private marks(from: Pt, length: number, side: 1 | -1, mm: number): void {
		const step = tickSteps(mm);
		const each = Math.round(step.label / step.small);
		let d = "";
		for (let i = 0; i * step.small * mm <= length + 0.01; i++) {
			const x = from.x + i * step.small * mm;
			const numbered = i % each === 0;
			d += `M${x.toFixed(2)} ${from.y}v${side * (numbered ? 12 : each % 2 === 0 && i % (each / 2) === 0 ? 9 : 6)}`;
			if (!numbered || i === 0 || x > from.x + length - (this.at.kind === "square" ? 64 : 24)) continue;
			this.svg.createSvg("text", { cls: "opc-ruler-number", attr: { x, y: from.y + side * (side > 0 ? 22 : 15) } }).textContent = formatLength(i * step.small);
		}
		this.svg.createSvg("path", { cls: "opc-ruler-marks", attr: { d } });
	}
}
