/**
 * Measures what a pen stroke lost between the tablet and the page (pure, unit-tested): how many samples
 * came, how far apart, how fine their positions are, and how far the drawn line passes from them.
 */
import type { StrokeTool } from "../data/schema";
import { strokeCenter, type InkPoint } from "./ink";

export interface StrokeCheck {
	/** Samples the tablet handed over, and how many of them only repeated earlier ones. */
	samples: number;
	repeated: number;
	ms: number;
	/** New samples a second. */
	rate: number;
	/** Screen px between one sample and the next. */
	gap: number;
	gapMax: number;
	/** Positions come in whole pixels only. */
	whole: boolean;
	/** Screen px between the samples and the middle of the line drawn. */
	off: number;
	offMax: number;
}

type P = { x: number; y: number };

function toLine(p: P, line: readonly P[]): number {
	let best = line.length ? Math.hypot(p.x - line[0]!.x, p.y - line[0]!.y) : 0;
	for (let i = 1; i < line.length; i++) {
		const [a, b] = [line[i - 1]!, line[i]!];
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		const l = dx * dx + dy * dy;
		const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
		best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t));
	}
	return best;
}

/** `points` as drawn, in any unit; `scale`: screen px per unit. */
export function checkStroke(points: InkPoint[], raw: { total: number; repeated: number; ms: number; whole: boolean }, tool: StrokeTool, size: number, smoothing: number | undefined, scale = 1): StrokeCheck {
	const gaps: number[] = [];
	for (let i = 1; i < points.length; i++) {
		const d = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y) * scale;
		if (d > 0) gaps.push(d);
	}
	gaps.sort((a, b) => a - b);
	const line = strokeCenter(points, tool, size, smoothing);
	const every = Math.max(1, Math.ceil(points.length / 300));
	const offs = points.filter((_, i) => i % every === 0).map((p) => toLine(p, line) * scale);
	const fine = raw.total - raw.repeated;
	return {
		samples: raw.total,
		repeated: raw.repeated,
		ms: Math.round(raw.ms),
		rate: raw.ms > 0 ? Math.round((fine / raw.ms) * 1000) : 0,
		gap: gaps[Math.floor(gaps.length / 2)] ?? 0,
		gapMax: gaps[gaps.length - 1] ?? 0,
		whole: raw.whole,
		off: offs.length ? offs.reduce((a, b) => a + b, 0) / offs.length : 0,
		offMax: Math.max(0, ...offs),
	};
}

/** One line for the debug log. */
export function checkLine(c: StrokeCheck): string {
	const n = (v: number) => v.toFixed(1);
	return `${c.samples} samples (${c.repeated} repeated) in ${c.ms} ms, ${c.rate}/s, apart ${n(c.gap)} px (most ${n(c.gapMax)}), ${c.whole ? "whole pixels" : "fine positions"}, line off by ${n(c.off)} px (most ${n(c.offMax)})`;
}

/** Counts what one stroke's pointer events bring. */
export class SampleCount {
	total = 1;
	repeated = 0;
	private wholes = true;
	private readonly at: number;
	private last: number;

	constructor(evt: { timeStamp: number; clientX: number; clientY: number }) {
		this.at = this.last = evt.timeStamp;
		this.see(evt);
	}

	private see(e: { clientX: number; clientY: number }): void {
		if (e.clientX % 1 || e.clientY % 1) this.wholes = false;
	}

	/** `came`: samples the event held; `fresh`: those that were new. */
	add(evt: { timeStamp: number }, came: number, fresh: readonly { clientX: number; clientY: number }[]): void {
		this.total += came;
		this.repeated += came - fresh.length;
		this.last = evt.timeStamp;
		fresh.forEach((e) => this.see(e));
	}

	get raw(): { total: number; repeated: number; ms: number; whole: boolean } {
		return { total: this.total, repeated: this.repeated, ms: this.last - this.at, whole: this.wholes };
	}
}
