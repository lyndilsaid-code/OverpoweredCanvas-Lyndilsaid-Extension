/**
 * The indented table with infinite zoom (infinite-map/indent-table.ts) in a note (30 Dec): the same
 * layout for a part's lines, with every place worked out on the part. The deeper a line, the
 * smaller it is drawn; zooming into the page reads it.
 */
import { layoutTable, TABLE_DEFAULTS, titleRoom, type Rect, type TableOptions } from "../infinite-map/indent-table";
import type { MapItem } from "../infinite-map/layout";
import { allNodes, type ConvNode, type ConvStyle } from "./convert";

/** A line is as tall (going down: as wide) as lets its children be at least about this big against it. */
const SMALLER = 0.62;

export interface PartTable {
	width: number;
	height: number;
	/** Where each line's box goes, and how big (1: as measured). `again`: shown a second time, in the list beside its grid. */
	boxes: { i: number; x: number; y: number; k: number; again?: true }[];
	/** Cells under the boxes; `line`: their border's thickness. */
	cells: (Rect & { i: number; line: number })[];
	/** The outline round a mother's children (`kid`: the first of them), with her name in its title. */
	frames: (Rect & { mother: number; kid: number; title: number; line: number })[];
	/** Between a grid and its list. */
	bars: (Rect & { kid: number })[];
}

export function layoutPart(tree: ConvNode, size: (i: number) => { w: number; h: number }, st: ConvStyle, em: number, avail: number): PartTable {
	const down = st.flow === "down";
	const per = Math.max(1, st.perRow);
	const pad = st.gapX * em + st.border * 2.5;
	/** Room for a title and the limits round a family. */
	const head = titleRoom({ ...TABLE_DEFAULTS, family: st.border * 2.5 }) + st.gapY * em * 1.5;
	// A map's cards are tall enough for their children; a line of words is not, and all below it would be tiny.
	const room = new Map<number, number>();
	const long = (n: ConvNode) => (down ? size(n.i).w : size(n.i).h);
	const sum = (list: ConvNode[], f: (n: ConvNode) => number) => list.reduce((a, n) => a + f(n), 0);
	/** What a mother's children need along the table, at their own size. */
	const need = (n: ConvNode): number => {
		if (!n.children.length) return 0;
		if (st.kids === "rows") return head + sum(n.children, (c) => {
			const own = Math.max(long(c), SMALLER * need(c));
			room.set(c.i, own);
			return own + 2 * pad;
		});
		let rows = 0;
		for (let r = 0; r < n.children.length; r += per) {
			const row = n.children.slice(r, r + per).map((c) => long(c) + 2 * pad);
			rows = down ? Math.max(rows, row.reduce((a, b) => a + b, 0)) : rows + Math.max(...row);
		}
		return head + Math.max(rows, SMALLER * sum(n.children, need));
	};
	for (const n of tree.i < 0 ? tree.children : [tree]) room.set(n.i, Math.max(long(n), Math.min(down ? avail - 2 * pad : Infinity, SMALLER * need(n))));
	const card = (i: number) => {
		const s = size(i);
		return { w: down ? Math.max(s.w, room.get(i) ?? 0) : s.w, h: down ? s.h : Math.max(s.h, room.get(i) ?? 0) };
	};
	/** The words in the middle of a taller place. */
	const drop = (i: number) => (card(i).h - size(i).h) / 2;
	const items = new Map<string, MapItem>();
	for (const n of allNodes(tree)) if (n.i >= 0) items.set(String(n.i), { id: String(n.i), ...card(n.i), f: 1, dir: "right", kids: n.children.map((c) => String(c.i)) });
	const roots = (tree.i < 0 ? tree.children : [tree]).map((n) => String(n.i));
	const o: TableOptions = { ...TABLE_DEFAULTS, flow: st.flow, kids: st.kids, line: st.border, family: st.border * 2.5, pad: st.gapX * em, gap: st.gapY * em * 1.5 };
	const l = layoutTable(items, roots, o, (_, kids) => ({ dir: "col", items: Array.from({ length: Math.ceil(kids.length / per) }, (_, r) => ({ dir: "row" as const, items: kids.slice(r * per, r * per + per) })) }));
	const out: PartTable = { width: 0, height: 0, boxes: [], cells: [], frames: [], bars: [] };
	const at = new Map<string, { x: number; y: number; k: number }>();
	const on = (t: { x: number; y: number; k: number }, r: Rect): Rect => ({ x: t.x + t.k * r.x, y: t.y + t.k * r.y, w: t.k * r.w, h: t.k * r.h });
	const todo = [...roots].reverse();
	while (todo.length) {
		const id = todo.pop()!;
		const p = l.placed.get(id);
		const cell = l.cells.get(id);
		if (!p || !cell) continue;
		const m = at.get(p.parent) ?? { x: 0, y: 0, k: 1 };
		const t = { x: m.x + m.k * p.x, y: m.y + m.k * p.y, k: m.k * p.f };
		at.set(id, t);
		const i = Number(id);
		out.boxes.push({ i, x: t.x, y: t.y + drop(i) * t.k, k: t.k });
		out.cells.push({ i, line: o.line * t.k, ...on(t, cell) });
		const f = l.frames.get(id);
		if (f) {
			const kid = Number(p.kids[0]);
			out.frames.push({ mother: i, kid, title: f.title * t.k, line: o.family * t.k * f.f, ...on(t, f) });
			if (f.strip) {
				out.bars.push({ kid, ...on(t, f.strip.bar) });
				for (const s of f.strip.slots) {
					out.cells.push({ i: Number(s.id), line: o.line * t.k * f.f, ...on(t, s) });
					out.boxes.push({ i: Number(s.id), x: t.x + t.k * s.at.x, y: t.y + t.k * (s.at.y + drop(Number(s.id)) * s.at.f), k: t.k * s.at.f, again: true });
				}
			}
		}
		todo.push(...[...p.kids].reverse());
	}
	const all: Rect[] = [...out.cells, ...out.frames];
	const minX = Math.min(...all.map((r) => r.x));
	const minY = Math.min(...all.map((r) => r.y));
	for (const r of [...all, ...out.bars, ...out.boxes]) {
		r.x -= minX;
		r.y -= minY;
	}
	out.width = Math.max(...all.map((r) => r.x + r.w));
	out.height = Math.max(...all.map((r) => r.y + r.h));
	return out;
}
