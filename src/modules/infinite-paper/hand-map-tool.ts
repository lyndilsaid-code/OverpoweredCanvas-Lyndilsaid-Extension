/**
 * Mind map mode: with it on, a rectangle drawn with the pen becomes a real card holding the
 * handwriting inside it, and a line or an arrow between cards a real connector (hand-map.ts reads
 * the strokes). The cards are the paper's own: they move, branch and lay out as any other. Each
 * change is one undo step of its own, so undoing gives the drawn strokes back.
 */
import type { Stroke } from "../../data/schema";
import type { ModuleContext } from "../../core/module";
import { boundsOf, type Rect } from "../schema/geometry";
import type { Pt } from "../schema/model";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { inkHost } from "../drawing/api";
import { absolutePoints, type Frame } from "../drawing/carriers";
import { copyCardStyle } from "../mindmap/new-card";
import { mutate, randomId } from "../shared";
import { readMap, sideLeft, type MapCard, type MapLink, type MapRead } from "./hand-map";

export interface HandMapHost {
	ctx: ModuleContext<object>;
	canvas: CanvasLike;
	/** Whether strokes may become cards now. */
	ready(): boolean;
	/** The cards shown, in the view's units (no frames, no page links). */
	cards(): MapCard[];
	/** The drawings shown, in the same units. */
	drawings(): { id: string; strokes: Stroke[]; frame: Frame }[];
	/** View units per screen pixel. */
	unit(): number;
	/** Board units per unit a card's text is made for, for a card made at this zoom. */
	cardScale(): number;
	/** A new card's usual size on the board, before its scale. */
	newSize(): { w: number; h: number };
	/** Board units per view unit. */
	board(): number;
	/** Puts a card at a box of the view's units. */
	place(node: CanvasNodeLike, box: Rect): void;
	/** Strokes of a drawing in a drawing of their own; its id. */
	split(carrier: string, ids: Set<string>): string;
	changed(): void;
}

interface Drawn {
	carrier: string;
	id: string;
	at: number;
}

/** Strokes this close in time (ms) may make one shape. */
const TOGETHER = 2500;
const OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;

export class HandMap {
	private recent: Drawn[] = [];
	private link: (MapLink & { edge: string; at: number }) | null = null;

	constructor(private readonly host: HandMapHost) {}

	/** A stroke was drawn: looked at once it is on the paper. */
	stroke(carrier: string, id: string): void {
		const at = performance.now();
		const last = this.recent[this.recent.length - 1];
		if (last && at - last.at > TOGETHER) this.recent = [];
		this.recent.push({ carrier, id, at });
		if (this.recent.length > 4) this.recent.shift();
	}

	/** Forgets the last strokes (the mode went off, another page). */
	reset(): void {
		this.recent = [];
		this.link = null;
	}

	/** Reads the last strokes and makes the card or connector they are; whether it did. */
	read(): boolean {
		const h = this.host;
		if (!h.ready() || !this.recent.length) return false;
		const drawings = h.drawings();
		const points = (d: Drawn): Pt[] | null => {
			const c = drawings.find((v) => v.id === d.carrier);
			const s = c?.strokes.find((v) => v.id === d.id);
			return c && s ? absolutePoints(s, c.frame) : null;
		};
		const strokes: Pt[][] = [];
		// From the newest back, as long as they are still there (one may have been undone or erased).
		const kept: Drawn[] = [];
		for (const d of [...this.recent].reverse()) {
			const pts = points(d);
			if (!pts) break;
			strokes.unshift(pts);
			kept.unshift(d);
		}
		if (!kept.length) return false;
		const px = h.unit();
		const link = this.link && performance.now() - this.link.at < TOGETHER && h.canvas.edges.has(this.link.edge) ? this.link : null;
		const inBox = (r: Rect, parts: number) => this.inside(drawings, r, new Set(kept.slice(-parts).map((d) => d.id)));
		const cards = h.cards();
		const read = readMap(strokes, cards, px, (r, parts) => inBox(r, parts).size > 0, link);
		if (!read) {
			this.stick(kept[kept.length - 1]!, strokes[strokes.length - 1]!, cards);
			return false;
		}
		const done = this.make(read, kept.slice(-read.parts), cards, read.kind === "card" ? inBox(read.box, read.parts) : new Map<string, Set<string>>(), link);
		if (!done) return false;
		this.recent = [];
		h.changed();
		// The Boox still shows the strokes as drawn: the paper comes back to its screen.
		inkHost.onShape?.();
		return true;
	}

	/** Writing on a card stays with it, also deep in the zoom (where the pen alone sticks to nothing). */
	private stick(d: Drawn, pts: readonly Pt[], cards: readonly MapCard[]): void {
		const { ctx, canvas } = this.host;
		const n = canvas.nodes.get(d.carrier);
		if (!n || ctx.data.node(n).get().anchor) return;
		const on = cards.filter((c) => pts.filter((p) => p.x >= c.x && p.y >= c.y && p.x <= c.x + c.w && p.y <= c.y + c.h).length > pts.length / 2).sort((a, b) => a.w * a.h - b.w * b.h)[0];
		if (on) ctx.data.node(n).set({ anchor: on.id }, { history: false });
	}

	/** The handwriting in a box, by drawing: strokes that are on no card yet. */
	private inside(drawings: ReturnType<HandMapHost["drawings"]>, r: Rect, not: ReadonlySet<string>): Map<string, Set<string>> {
		const out = new Map<string, Set<string>>();
		for (const c of drawings) {
			const node = this.host.canvas.nodes.get(c.id);
			const on = node && this.host.ctx.data.node(node).get().anchor;
			if (!node || (on && this.host.canvas.nodes.has(on))) continue;
			for (const s of c.strokes) {
				if (not.has(s.id)) continue;
				const b = boundsOf(absolutePoints(s, c.frame));
				const mid = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
				if (mid.x < r.x || mid.y < r.y || mid.x > r.x + r.w || mid.y > r.y + r.h || b.w > r.w * 1.15 || b.h > r.h * 1.15) continue;
				const ids = out.get(c.id) ?? new Set<string>();
				ids.add(s.id);
				out.set(c.id, ids);
			}
		}
		return out;
	}

	private make(read: NonNullable<MapRead>, used: Drawn[], cards: MapCard[], ink: Map<string, Set<string>>, link: (MapLink & { edge: string }) | null): boolean {
		const { ctx, canvas } = this.host;
		if (read.kind === "link" && read.to && [...canvas.edges.values()].some((e) => (e.from.node.id === read.from && e.to.node.id === read.to) || (e.from.node.id === read.to && e.to.node.id === read.from))) return false;
		let made = false;
		mutate(ctx, canvas, () => {
			if (read.kind === "card") {
				const card = this.newCard(read.box, null);
				if (!card) return;
				for (const [carrier, ids] of ink) {
					const n = canvas.nodes.get(this.host.split(carrier, ids));
					if (n) ctx.data.node(n).set({ anchor: card.id });
				}
			} else if (read.kind === "head") {
				const e = link && canvas.edges.get(link.edge);
				if (!e) return;
				if (read.flip) {
					const d = e.getData() as unknown as Record<string, unknown>;
					canvas.removeEdge(e);
					canvas.importData({ nodes: [], edges: [{ ...d, fromNode: d.toNode, fromSide: d.toSide, toNode: d.fromNode, toSide: d.fromSide } as never] }, false);
				}
				this.link = null;
			} else {
				const from = cards.find((c) => c.id === read.from);
				const source = canvas.nodes.get(read.from);
				if (!from || !source) return;
				const end = read.path[read.path.length - 1]!;
				const fromSide = sideLeft(from, read.path);
				const target = cards.find((c) => c.id === read.to);
				const toSide = target ? sideLeft(target, [...read.path].reverse()) : OPPOSITE[fromSide];
				let to = read.to;
				if (!to) {
					const k = (ctx.data.node(source).get().cardScale ?? 1) / this.host.board();
					const size = this.host.newSize();
					const w = size.w * k;
					const h = size.h * k;
					const box = { x: toSide === "left" ? end.x : toSide === "right" ? end.x - w : end.x - w / 2, y: toSide === "top" ? end.y : toSide === "bottom" ? end.y - h : end.y - h / 2, w, h };
					to = this.newCard(box, source)?.id ?? null;
				}
				if (!to) return;
				const edge = randomId();
				canvas.importData({ nodes: [], edges: [{ id: edge, fromNode: read.from, fromSide, toNode: to, toSide } as never] }, false);
				this.link = { edge, start: read.path[0]!, end, at: performance.now() };
			}
			made = true;
			this.drop(used);
		});
		return made;
	}

	/** An empty card at a box, for handwriting: it keeps the size it was drawn at. `like`: the card it continues. */
	private newCard(box: Rect, like: CanvasNodeLike | null): CanvasNodeLike | null {
		const { ctx, canvas } = this.host;
		const id = randomId();
		const k = like ? (ctx.data.node(like).get().cardScale ?? 1) : this.host.cardScale();
		canvas.importData({ nodes: [{ id, type: "text", text: "", x: 0, y: 0, width: 10, height: 10, "x-opc": { v: 1, drawingCard: true, ...(k !== 1 ? { cardScale: k } : {}) } } as never], edges: [] }, false);
		const made = canvas.nodes.get(id);
		if (!made) return null;
		if (like) copyCardStyle(ctx, like, made, true, true);
		this.host.place(made, box);
		return made;
	}

	/** Takes the strokes that became something off the paper. */
	private drop(used: Drawn[]): void {
		const { canvas } = this.host;
		const by = new Map<string, Set<string>>();
		for (const d of used) by.set(d.carrier, (by.get(d.carrier) ?? new Set()).add(d.id));
		for (const [carrier, ids] of by) {
			const n = canvas.nodes.get(this.host.split(carrier, ids));
			if (n) canvas.removeNode(n);
		}
	}
}
