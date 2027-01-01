/**
 * Cards moved from one map to another are one change in two histories (1 Jan): undone in either map,
 * they go back in both; done again in one, in both. Where the other map was changed since, its own
 * later changes stay: only the cards moved are taken out of it, or put back.
 */
import type { CanvasFileData } from "../../data/json-canvas";
import type { CanvasLike } from "../../internals/types";

interface Side {
	canvas: CanvasLike;
	before: CanvasFileData;
	/** With what followed by itself (the map making room, cards taking their size). */
	after: CanvasFileData;
}

interface Pair {
	sides: [Side, Side];
	done: boolean;
}

export interface PairHost {
	/** Still open, in a tab or a panel. */
	open(canvas: CanvasLike): boolean;
	/** One undo step of a map. */
	change(canvas: CanvasLike, run: () => void): void;
	/** The other map is closed, so the cards are only undone in this one. */
	half(): void;
	later(run: () => void, ms: number): void;
}

/** A map goes on arranging itself for about this long. */
const SETTLES = 2500;
const KEEP = 30;

const top = (c: CanvasLike) => c.history.data[c.history.current]!;
const at = (c: CanvasLike, data: CanvasFileData) => c.history.data.indexOf(data);

export class PairUndo {
	private pairs: Pair[] = [];
	private busy = false;

	constructor(private readonly host: PairHost) {}

	/** Runs a change of both maps; `run` says whether both really changed. */
	record(a: CanvasLike, b: CanvasLike, run: () => boolean): void {
		const side = (canvas: CanvasLike): Side => {
			canvas.requestPushHistory.run();
			return { canvas, before: top(canvas), after: top(canvas) };
		};
		const pair: Pair = { sides: [side(a), side(b)], done: true };
		if (!run()) return;
		const settle = () => {
			if (pair.done) for (const s of pair.sides) s.after = top(s.canvas);
		};
		settle();
		this.pairs = [...this.pairs.slice(1 - KEEP), pair];
		this.host.later(settle, SETTLES);
	}

	/** One of the maps went a step back or on. */
	applied(canvas: CanvasLike, way: "undo" | "redo"): void {
		if (this.busy) return;
		for (const pair of way === "undo" ? [...this.pairs].reverse() : this.pairs) {
			const i = pair.sides.findIndex((s) => s.canvas === canvas);
			if (i < 0 || pair.done !== (way === "undo")) continue;
			const mine = pair.sides[i]!;
			const now = canvas.history.current;
			const [from, to] = [at(canvas, mine.before), at(canvas, mine.after)];
			if (from < 0 || (way === "undo" ? now < from || (to >= 0 && now >= to) : now <= from || to < 0 || now > to)) continue;
			this.busy = true;
			try {
				this.go(mine, way);
				pair.done = way === "redo";
				this.follow(pair.sides[1 - i]!, way);
			} finally {
				this.busy = false;
			}
			return;
		}
	}

	private go({ canvas, before, after }: Side, way: "undo" | "redo"): void {
		const goal = at(canvas, way === "undo" ? before : after);
		for (let n = Math.abs(canvas.history.current - goal); n > 0 && canvas.history.current !== goal; n--) canvas[way]();
	}

	private follow(side: Side, way: "undo" | "redo"): void {
		const { canvas, before, after } = side;
		if (!this.host.open(canvas)) return this.host.half();
		if (top(canvas) === (way === "undo" ? after : before) && at(canvas, before) >= 0 && at(canvas, after) >= 0) return this.go(side, way);
		const [was, is] = way === "undo" ? [after, before] : [before, after];
		const ids = (d: CanvasFileData) => new Set([...(d.nodes ?? []), ...(d.edges ?? [])].map((x) => x.id));
		const [had, has] = [ids(was), ids(is)];
		this.host.change(canvas, () => {
			for (const n of was.nodes ?? []) {
				const node = has.has(n.id) ? undefined : canvas.nodes.get(n.id);
				if (node) canvas.removeNode(node);
			}
			const nodes = (is.nodes ?? []).filter((n) => !had.has(n.id) && !canvas.nodes.has(n.id));
			if (nodes.length) canvas.importData({ nodes, edges: [] }, false);
			const edges = (is.edges ?? []).filter((e) => !had.has(e.id) && !canvas.edges.has(e.id) && canvas.nodes.has(e.fromNode) && canvas.nodes.has(e.toNode));
			if (edges.length) canvas.importData({ nodes: [], edges }, false);
		});
	}
}
