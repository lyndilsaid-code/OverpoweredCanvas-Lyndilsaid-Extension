/**
 * The Boox's own notes (".note") read as handwriting of ours: a ZIP with one folder a note, holding
 * its pages (Protocol Buffers), the strokes of each page (a ZIP of Protocol Buffers each) and their
 * points (16 bytes each: x, y, tilt, pressure, time). The format is not documented by its maker: it
 * was read from real notes, so what is not known is counted and left out, never guessed.
 */
import type { PaperPattern, PaperSpec, Stroke, StrokeTool } from "../../data/schema";
import type { InkPoint } from "../../geometry/ink";
import { CARRIER_TEXT, makeStroke, refit } from "../drawing/carriers";
import { PX_PER_MM, sheetSize, stackSheets } from "../paper/layout";
import { ZipArchive } from "../reader/zip";
import { signNode } from "./place-links";

export interface BooxStroke {
	tool: StrokeTool;
	color: string;
	size: number;
	opacity?: number;
	points: InkPoint[];
}
export interface BooxLink {
	x: number;
	y: number;
	/** The page of this note it leads to, or the name of another note. */
	page?: string;
	title?: string;
}
export interface BooxPage {
	id: string;
	strokes: BooxStroke[];
	links: BooxLink[];
}
export interface BooxNote {
	title: string;
	/** A page's size, the Boox's screen dots. */
	width: number;
	height: number;
	pages: BooxPage[];
	pattern?: PaperPattern;
	/** Between two lines of the pattern, in the same dots. */
	gap?: number;
	/** Things of a kind not known here (typed text, pictures, ready-made shapes), left out. */
	skipped: number;
}

type Field = [number, number | bigint | Uint8Array];

/** The fields of a Protocol Buffers message, as they come. */
export function protoFields(b: Uint8Array): Field[] {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const out: Field[] = [];
	let i = 0;
	const varint = (): bigint => {
		let r = 0n;
		for (let s = 0n; s < 70n; s += 7n) {
			if (i >= b.length) throw new Error("cut short");
			const c = b[i++]!;
			r |= BigInt(c & 127) << s;
			if (c < 128) return r;
		}
		throw new Error("not a number");
	};
	while (i < b.length) {
		const key = Number(varint());
		const kind = key & 7;
		if (kind === 0) out.push([key >>> 3, varint()]);
		else if (kind === 5 && i + 4 <= b.length) {
			out.push([key >>> 3, v.getFloat32(i, true)]);
			i += 4;
		} else if (kind === 1 && i + 8 <= b.length) {
			out.push([key >>> 3, v.getFloat64(i, true)]);
			i += 8;
		} else if (kind === 2) {
			const n = Number(varint());
			if (i + n > b.length) throw new Error("cut short");
			out.push([key >>> 3, b.subarray(i, i + n)]);
			i += n;
		} else throw new Error("unknown field");
	}
	return out;
}

const text = (v: unknown): string => (v instanceof Uint8Array ? new TextDecoder().decode(v) : "");
const json = (v: unknown): Record<string, unknown> => {
	try {
		const made: unknown = JSON.parse(text(v) || "{}");
		return made && typeof made === "object" ? (made as Record<string, unknown>) : {};
	} catch {
		return {};
	}
};
const PENS: Record<number, StrokeTool> = { 2: "ballpoint", 5: "fountain", 15: "highlighter", 21: "pen", 22: "pencil", 60: "fountain", 61: "pen" };
/** A link's card. */
const LINK = 33;
/** The part of a stroke of the page before or after that reaches into this one: it is there already. */
const ECHO = 2000;

/** Where each stroke's points are in a points file: the table at its end. */
function pointTable(b: Uint8Array, into: Map<string, InkPoint[]>): void {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (b.length < 80) return;
	const end = b.length - 4;
	for (let i = v.getUint32(end); i + 44 <= end; i += 44) {
		const id = new TextDecoder().decode(b.subarray(i, i + 36));
		const from = v.getUint32(i + 36);
		const to = Math.min(from + v.getUint32(i + 40), end);
		const points: InkPoint[] = [];
		for (let p = from + 4; p + 16 <= to; p += 16) {
			const [x, y] = [v.getFloat32(p), v.getFloat32(p + 4)];
			if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y, p: Math.min(1, v.getUint16(p + 10) / 4095), tiltX: v.getInt8(p + 8), tiltY: v.getInt8(p + 9) });
		}
		into.set(id, points);
	}
}

/** The ruling of a page's own PDF: lines across and down at an even distance, in parts of the page's width. */
export function rulingOf(content: string, width: number): { pattern: PaperPattern; gap: number } | null {
	const across: number[] = [];
	const down: number[] = [];
	for (const m of content.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)\s+m\s+(-?[\d.]+)\s+(-?[\d.]+)\s+l\b/g)) {
		const [x, y, x2, y2] = m.slice(1).map(Number) as [number, number, number, number];
		if (Math.abs(y - y2) < 0.01 && Math.abs(x - x2) > width / 2) across.push(y);
		else if (Math.abs(x - x2) < 0.01 && Math.abs(y - y2) > width / 2) down.push(x);
	}
	const even = (at: number[]): number => {
		const s = [...new Set(at)].sort((a, b) => a - b);
		const gaps = s.slice(1).map((v, i) => v - s[i]!).sort((a, b) => a - b);
		const mid = gaps[gaps.length >> 1] ?? 0;
		return gaps.length > 4 && gaps.filter((g) => Math.abs(g - mid) < mid * 0.05).length > gaps.length * 0.8 ? mid : 0;
	};
	const gap = even(across);
	return gap ? { pattern: even(down) ? "grid" : "lines", gap: gap / width } : null;
}

async function inflate(b: Uint8Array): Promise<string> {
	return new Response(new Blob([b as unknown as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
}

/** The ruling drawn by a template's PDF, if it is a plain one. */
async function templateRuling(pdf: Uint8Array, width: number): Promise<{ pattern: PaperPattern; gap: number } | null> {
	const raw = new TextDecoder("latin1").decode(pdf);
	for (const m of raw.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
		const from = m.index + m[0].length;
		try {
			const found = rulingOf(await inflate(pdf.subarray(from, from + Number(m[1]))), width);
			if (found) return found;
		} catch {
			// Not a page's drawing.
		}
	}
	return null;
}

/** Every note of a ".note" file. Throws when it is not one. */
export async function readBooxNotes(data: Uint8Array): Promise<BooxNote[]> {
	const zip = new ZipArchive(data);
	const names = [...zip.entries.keys()].filter((n) => !n.endsWith("/"));
	const notes: BooxNote[] = [];
	for (const info of names.filter((n) => /(^|\/)note\/pb\/note_info$/.test(n))) {
		const root = info.slice(0, -"note/pb/note_info".length);
		const own = names.filter((n) => n.startsWith(root)).map((n) => n.slice(root.length));
		const read = async (n: string) => (await zip.read(root + n)) ?? new Uint8Array();
		const first = protoFields(await read("note/pb/note_info")).find(([f]) => f === 1)?.[1];
		const title = text(first instanceof Uint8Array ? protoFields(first).find(([f]) => f === 6)?.[1] : null) || "Note";
		const note: BooxNote = { title, width: 1404, height: 1872, pages: [], skipped: 0 };

		// The pages in the order they are turned, empty ones too.
		const order = new Map<string, number>();
		let template = "";
		let sheet = { left: 0, right: 0 };
		let printed = 0;
		for (const n of own.filter((n) => n.startsWith("virtual/page/pb/")))
			for (const [, page] of protoFields(await read(n))) {
				if (!(page instanceof Uint8Array)) continue;
				const f = new Map(protoFields(page));
				order.set(text(f.get(1)), Number(f.get(4) ?? 0));
				template ||= text(f.get(10));
				const at = json(f.get(6)) as { left?: number; right?: number };
				if (!sheet.right && at.right) sheet = { left: at.left ?? 0, right: at.right };
				printed ||= Number((json(f.get(8)) as { right?: number }).right ?? 0);
			}
		for (const n of own.filter((n) => n.startsWith("pageModel/pb/")))
			for (const [, page] of protoFields(await read(n))) {
				if (!(page instanceof Uint8Array)) continue;
				const size = json(new Map(protoFields(page)).get(7)) as { right?: number; bottom?: number };
				if (size.right && size.bottom) [note.width, note.height] = [size.right, size.bottom];
			}
		const ids = new Set([...order.keys(), ...own.filter((n) => n.startsWith("shape/")).map((n) => n.slice(6).split("#")[0]!)]);
		ids.delete("");

		for (const id of [...ids].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9))) {
			const page: BooxPage = { id, strokes: [], links: [] };
			const points = new Map<string, InkPoint[]>();
			for (const n of own.filter((n) => n.startsWith(`point/${id}/`))) pointTable(await read(n), points);
			const shapes: Map<number, Field[1]>[] = [];
			for (const n of own.filter((n) => n.startsWith(`shape/${id}#`) && n.endsWith(".zip"))) {
				const inner = new ZipArchive(await read(n));
				for (const e of inner.entries.keys())
					for (const [, s] of protoFields((await inner.read(e)) ?? new Uint8Array())) if (s instanceof Uint8Array) shapes.push(new Map(protoFields(s)));
			}
			for (const s of shapes) {
				const kind = Number(s.get(12) ?? -1);
				if (kind === ECHO) continue;
				const m = (json(s.get(8)) as { values?: number[] }).values;
				const placed = (points.get(text(s.get(1))) ?? []).map((p) => (m?.length === 9 ? { ...p, x: m[0]! * p.x + m[1]! * p.y + m[2]!, y: m[3]! * p.x + m[4]! * p.y + m[5]! } : p));
				if (kind === LINK) {
					const to = json(s.get(10)) as { docBean?: { documentId?: string; pageId?: string; title?: string } };
					const at = placed[0];
					const same = to.docBean?.documentId && root.endsWith(`${to.docBean.documentId}/`);
					if (at && to.docBean) page.links.push({ x: at.x, y: at.y, ...(same && to.docBean.pageId ? { page: to.docBean.pageId } : { title: to.docBean.title ?? "" }) });
					else note.skipped++;
					continue;
				}
				const tool = PENS[kind];
				if (!tool || !placed.length) {
					note.skipped++;
					continue;
				}
				const argb = Number(BigInt.asUintN(32, BigInt(s.get(4) as bigint)));
				const grow = m?.length === 9 ? Math.sqrt(Math.abs(m[0]! * m[4]! - m[1]! * m[3]!)) : 1;
				page.strokes.push({ tool, color: `#${(argb & 0xffffff).toString(16).padStart(6, "0")}`, size: Number(s.get(5) ?? 2) * grow, points: tool === "pencil" ? placed : thin(placed) });
			}
			note.pages.push(page);
		}
		if (template && own.includes(template)) {
			const ruled = /\.pdf$/i.test(template) ? await templateRuling(await read(template), printed || 1).catch(() => null) : null;
			if (ruled) Object.assign(note, { pattern: ruled.pattern, gap: ruled.gap * (sheet.right - sheet.left || note.width) });
		}
		notes.push(note);
	}
	if (!notes.length) throw new Error("not a note of the Boox");
	return notes;
}

/**
 * The points a line needs: the Boox keeps some 400 a second, and a page has hundreds of strokes. What
 * goes is within a quarter of a dot, and a fiftieth of the pressure, of the line between its neighbours.
 */
export function thin(points: InkPoint[]): InkPoint[] {
	const out = points.slice(0, 1);
	let from = 0;
	for (let i = 2; i < points.length; i++) {
		const [a, b] = [points[from]!, points[i]!];
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		const len = dx * dx + dy * dy;
		let fits = i - from <= 24;
		for (let j = from + 1; fits && j < i; j++) {
			const c = points[j]!;
			const u = len ? Math.min(1, Math.max(0, ((c.x - a.x) * dx + (c.y - a.y) * dy) / len)) : 0;
			fits = Math.hypot(a.x + dx * u - c.x, a.y + dy * u - c.y) < 0.25 && Math.abs(a.p + (b.p - a.p) * u - c.p) < 0.02;
		}
		if (fits) continue;
		from = i - 1;
		out.push(points[from]!);
	}
	if (points.length > 1) out.push(points[points.length - 1]!);
	return out;
}

/** Strokes written one after the other, close together, go in one drawing: a page has hundreds of them. */
function clusters(strokes: BooxStroke[], near: number): BooxStroke[][] {
	const out: BooxStroke[][] = [];
	let box = { l: 0, t: 0, r: 0, b: 0 };
	for (const s of strokes) {
		const [xs, ys] = [s.points.map((p) => p.x), s.points.map((p) => p.y)];
		const of = (v: number[], f: (a: number, b: number) => number) => v.reduce((a, b) => f(a, b));
		const b = { l: of(xs, Math.min), t: of(ys, Math.min), r: of(xs, Math.max), b: of(ys, Math.max) };
		const last = out[out.length - 1];
		const all = { l: Math.min(box.l, b.l), t: Math.min(box.t, b.t), r: Math.max(box.r, b.r), b: Math.max(box.b, b.b) };
		if (last && last.length < 40 && all.r - all.l < near * 6 && all.b - all.t < near * 2) {
			last.push(s);
			box = all;
		} else {
			out.push([s]);
			box = b;
		}
	}
	return out;
}

/** The note as a canvas file for the Infinite paper: each page a sheet of the same size, one under the other. */
export function booxCanvas(note: BooxNote, newId: (n?: number) => string, pageName: (n: number) => string): string {
	// As large as on the Boox (226.8 dots an inch on a 10.3" screen), to a tenth of a millimetre.
	const mm = (dots: number) => Math.round(Math.min(2000, Math.max(50, (dots / 226.785) * 25.4)) * 10) / 10;
	const k = (mm(note.width) * PX_PER_MM) / note.width;
	const spec: PaperSpec = { format: "custom", width: mm(note.width), height: mm(note.height), ...(note.width > note.height ? { landscape: true } : {}), free: true, ...(note.pattern ? { pattern: note.pattern, ruleGap: Math.round(Math.min(30, Math.max(2, ((note.gap ?? 45) * k) / PX_PER_MM)) * 100) / 100 } : {}) };
	const count = Math.max(1, note.pages.length);
	const sheets = stackSheets({ x: 0, y: 0 }, spec, count);
	const size = sheetSize(spec);
	const nodes: Record<string, unknown>[] = [];
	note.pages.forEach((page, i) => {
		const at = sheets[i]!;
		for (const group of clusters(page.strokes, note.width / 12)) {
			const origin = { x: at.x, y: at.y };
			const strokes: Stroke[] = group.map((s) =>
				makeStroke(newId(8), s.points.map((p) => ({ ...p, x: at.x + p.x * k, y: at.y + p.y * k })), origin, {
					tool: s.tool,
					color: s.color,
					size: Math.round(s.size * k * 100) / 100,
					// Every point as it was written.
					smoothing: 0,
					...(s.tool === "pencil" ? { grain: Number(k.toPrecision(4)) } : {}),
				}),
			);
			const fit = refit(strokes, origin);
			if (fit) nodes.push({ id: newId(), type: "text", text: CARRIER_TEXT, ...fit.box, "x-opc": { kind: "ink", strokes: fit.strokes } });
		}
		for (const link of page.links) {
			const to = link.page ? note.pages.findIndex((p) => p.id === link.page) : -1;
			if (to < 0 && !link.title) continue;
			const spot = { x: at.x + link.x * k, y: at.y + link.y * k, width: 200, height: 44, extra: {} };
			const name = (link.title ?? "").replace(/[[\]|\n#^]+/g, " ").trim();
			const there = sheets[to];
			nodes.push(there ? signNode(newId(), spot, pageName(to + 1), { link: true, place: { cx: there.x + size.width / 2, cy: there.y + size.height / 2, z: 1 } }) : signNode(newId(), spot, `[[${name}]]`, { link: true }));
		}
	});
	return JSON.stringify({ nodes, edges: [], "x-opc": { v: 1, paperView: true, paper: { ...spec, stacks: { "": { x: 0, y: 0, count } } } } });
}
