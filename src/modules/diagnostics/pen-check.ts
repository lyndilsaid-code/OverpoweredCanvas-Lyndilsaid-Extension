import { Modal, Notice, type App } from "obsidian";
import { penSamples, samplesIn } from "../../core/pen-samples";
import { bounds, strokePath, type InkPoint } from "../../geometry/ink";
import { checkLine, checkStroke, SampleCount } from "../../geometry/ink-check";
import { capturePointer } from "../shared";

type T = (key: string, params?: Record<string, string | number>) => string;
const SIZE = 3;
const SMOOTHINGS = [0, 0.5];

/**
 * A pad to write on that shows what the tablet handed over: the last stroke, enlarged, with a dot at
 * every sample over the line drawn without smoothing and (faint) with it, and the figures in words.
 */
export class PenCheck extends Modal {
	private report: string[] = [];
	/** Positions as the browser's touch events give them, to see whether they are finer than the pen's. */
	private touch = { count: 0, fine: 0 };

	constructor(
		app: App,
		private readonly t: T,
		private readonly log: (line: string) => void,
		private readonly about: () => string,
	) {
		super(app);
	}

	override onOpen(): void {
		const { contentEl: el, t } = this;
		this.modalEl.addClass("opc-pen-check");
		this.titleEl.setText(t("diagnostics.pen.title"));
		el.createDiv({ cls: "opc-pen-check-hint", text: t("diagnostics.pen.hint") });
		const pad = el.createSvg("svg", { cls: "opc-pen-check-pad" });
		const big = el.createSvg("svg", { cls: "opc-pen-check-big" });
		const words = el.createDiv({ cls: "opc-pen-check-words" });
		const bar = el.createDiv({ cls: "modal-button-container" });
		bar.createEl("button", { text: t("diagnostics.pen.clear") }).addEventListener("click", () => {
			pad.empty();
			big.empty();
			words.empty();
			this.report = [];
		});
		bar.createEl("button", { text: t("diagnostics.pen.copy"), cls: "mod-cta" }).addEventListener("click", () => {
			const text = [this.about(), ...this.report].join("\n");
			navigator.clipboard.writeText(text).then(
				() => new Notice(t("diagnostics.pen.copied")),
				() => new Notice(t("diagnostics.log.copyFailed")),
			);
		});

		let cur: { id: number; pts: InkPoint[]; count: SampleCount; path: SVGPathElement } | null = null;
		const at = (e: PointerEvent): InkPoint => {
			const r = pad.getBoundingClientRect();
			return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pointerType === "mouse" ? 0.5 : e.pressure || 0.5 };
		};
		const draw = () => cur && cur.path.setAttribute("d", strokePath(cur.pts, "ballpoint", SIZE, 0));
		pad.addEventListener("pointerdown", (e) => {
			if (cur) return;
			e.preventDefault();
			capturePointer(pad, e.pointerId);
			this.touch = { count: 0, fine: 0 };
			cur = { id: e.pointerId, pts: [at(e)], count: new SampleCount(e), path: pad.createSvg("path", { cls: "opc-pen-check-ink" }) };
			draw();
		});
		pad.addEventListener("pointermove", (e) => {
			if (!cur || cur.id !== e.pointerId) return;
			const fresh = penSamples(e);
			cur.count.add(e, samplesIn(e), fresh);
			cur.pts.push(...fresh.map(at));
			draw();
		});
		pad.addEventListener("touchmove", (e) => {
			e.preventDefault();
			for (const p of Array.from(e.touches)) {
				this.touch.count++;
				if (p.clientX % 1 || p.clientY % 1) this.touch.fine++;
			}
		}, { passive: false });
		const end = (e: PointerEvent) => {
			if (!cur || cur.id !== e.pointerId) return;
			const { pts, count } = cur;
			cur = null;
			words.empty();
			SMOOTHINGS.forEach((s) => {
				const line = checkLine(checkStroke(pts, count.raw, "ballpoint", SIZE, s));
				this.add(`smoothing ${s * 100}: ${line}`);
				const c = checkStroke(pts, count.raw, "ballpoint", SIZE, s);
				if (!s) words.createDiv({ text: t("diagnostics.pen.samples", { n: c.samples - c.repeated, rate: c.rate, gap: c.gap.toFixed(1), most: c.gapMax.toFixed(1) }) });
				words.createDiv({ text: t("diagnostics.pen.off", { s: s * 100, off: c.off.toFixed(1), most: c.offMax.toFixed(1) }) });
			});
			words.createDiv({ text: t(count.raw.whole ? "diagnostics.pen.whole" : "diagnostics.pen.fine") });
			this.add(`touch events: ${this.touch.count}, with finer positions ${this.touch.fine}`);
			this.add(`points: ${pts.slice(0, 400).map((p) => `${Math.round(p.x * 100) / 100},${Math.round(p.y * 100) / 100}`).join(" ")}`);
			this.enlarge(big, pts);
		};
		pad.addEventListener("pointerup", end);
		pad.addEventListener("pointercancel", end);
	}

	private add(line: string): void {
		this.report.push(line);
		this.report = this.report.slice(-60);
		if (!line.startsWith("points")) this.log(`pen check: ${line}`);
	}

	private enlarge(big: SVGSVGElement, pts: InkPoint[]): void {
		big.empty();
		const b = bounds(pts, SIZE * 2);
		big.setAttribute("viewBox", `${b.minX} ${b.minY} ${Math.max(1, b.maxX - b.minX)} ${Math.max(1, b.maxY - b.minY)}`);
		SMOOTHINGS.forEach((s) => big.createSvg("path", { cls: s ? "opc-pen-check-smooth" : "opc-pen-check-ink" }).setAttribute("d", strokePath(pts, "ballpoint", s ? SIZE : SIZE / 2, s)));
		for (const p of pts) {
			const dot = big.createSvg("circle", { cls: "opc-pen-check-dot" });
			dot.setAttribute("cx", String(p.x));
			dot.setAttribute("cy", String(p.y));
			dot.setAttribute("r", "0.6");
		}
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}
