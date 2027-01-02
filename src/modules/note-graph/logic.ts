/**
 * The graph of notes, without any screen: what a note says and links to, which notes name each other,
 * and where each one stands.
 */

/** What one note gives to the graph. */
export interface NoteText {
	/** Link paths as written ("Folder/Note", no heading or block). */
	links: string[];
	/** Everything it says, one piece per card, note or paragraph. */
	words: string[];
}

export interface GraphNote extends NoteText {
	path: string;
	/** Its title: the file's name. */
	title: string;
}

/** `link`: one links to the other; `mention`: it only says the other's title. */
export interface GraphEdge {
	a: number;
	b: number;
	kind: "link" | "mention";
}

export interface NoteGraph {
	notes: { path: string; title: string }[];
	edges: GraphEdge[];
}

const LINK = /!?\[\[([^\]|#^]*)([#^][^\]|]*)?(?:\|([^\]]*))?\]\]/g;
const MD_LINK = /\]\(([^)\s]+\.(?:md|canvas))(?:#[^)]*)?\)/g;

/** Links of a text, and the text with each link as the reader sees it. `own`: ids of the same file's cards. */
function read(text: string, out: NoteText, own?: ReadonlySet<string>): void {
	const shown = text.replace(LINK, (_, path: string, sub: string | undefined, label: string | undefined) => {
		const to = path.trim();
		// A page link of the same canvas carries the canvas's name, which may be an old one: no link between notes.
		const inside = !to || (!!sub && !!own?.has(sub.slice(1)));
		if (!inside) out.links.push(to);
		return label ?? (inside ? "" : (to.split("/").pop() ?? to));
	});
	for (const m of shown.matchAll(MD_LINK)) {
		try {
			out.links.push(decodeURIComponent(m[1]!));
		} catch {
			out.links.push(m[1]!);
		}
	}
	if (shown.trim()) out.words.push(shown);
}

/** Reads a Markdown note. */
export function readMarkdown(text: string): NoteText {
	const out: NoteText = { links: [], words: [] };
	read(text, out);
	return out;
}

/** Reads a canvas: cards, notes on the paper, labels and what was written down of the handwriting. Broken files say nothing. */
export function readCanvas(text: string): NoteText {
	const out: NoteText = { links: [], words: [] };
	let data: { nodes?: unknown; edges?: unknown; "x-opc"?: unknown };
	try {
		data = JSON.parse(text || "{}") as typeof data;
	} catch {
		return out;
	}
	if (!data || typeof data !== "object") return out;
	const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
	const nodes = list(data.nodes);
	const own = new Set(nodes.map((n) => String(n.id)));
	for (const n of nodes) {
		const extra = (n["x-opc"] ?? {}) as { inkNote?: { text?: unknown } };
		if (n.type === "file" && typeof n.file === "string") out.links.push(n.file);
		for (const v of [n.text, n.label, extra.inkNote?.text]) if (typeof v === "string") read(v, out, own);
	}
	const root = (data["x-opc"] ?? {}) as { inkWords?: unknown; inkData?: unknown };
	for (const w of list(root.inkWords)) for (const v of [w.text, w.alt]) if (typeof v === "string" && v.trim()) out.words.push(v);
	if (typeof root.inkData === "string" && root.inkData.trim()) out.words.push(...root.inkData.split("\n").filter((l) => l.trim()));
	for (const e of list(data.edges)) if (typeof e.label === "string") read(e.label, out, own);
	return out;
}

/** Words as they are compared: no case, accents or punctuation. */
export function plain(text: string): string {
	return text
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

/** Whether a title is worth looking for in the other notes: not one or two letters, nor only a number. */
const telling = (title: string): boolean => title.length >= 3 && /\p{L}/u.test(title);

/** Which notes are connected. `resolve`: the path of the note a link leads to. */
export function buildGraph(notes: readonly GraphNote[], resolve: (link: string, from: string) => string | null, mentions = true): NoteGraph {
	const at = new Map(notes.map((n, i) => [n.path, i]));
	const edges = new Map<string, GraphEdge>();
	const join = (a: number, b: number, kind: GraphEdge["kind"]) => {
		if (a === b) return;
		const key = a < b ? `${a} ${b}` : `${b} ${a}`;
		const was = edges.get(key);
		if (!was) edges.set(key, { a, b, kind });
		else if (kind === "link" && was.kind === "mention") edges.set(key, { a, b, kind });
	};
	notes.forEach((n, i) => {
		for (const l of n.links) {
			const to = resolve(l, n.path);
			const j = to === null ? undefined : at.get(to);
			if (j !== undefined) join(i, j, "link");
		}
	});
	if (mentions) {
		// Titles by their first word, so each word of a note is looked up once.
		const first = new Map<string, { words: string[]; note: number }[]>();
		notes.forEach((n, note) => {
			const title = plain(n.title);
			if (!telling(title)) return;
			const words = title.split(" ");
			const same = first.get(words[0]!);
			if (same) same.push({ words, note });
			else first.set(words[0]!, [{ words, note }]);
		});
		notes.forEach((n, i) => {
			for (const piece of n.words) {
				const words = plain(piece).split(" ");
				words.forEach((w, k) => {
					for (const t of first.get(w) ?? []) if (t.note !== i && t.words.every((x, m) => words[k + m] === x)) join(i, t.note, "mention");
				});
			}
		});
	}
	return { notes: notes.map(({ path, title }) => ({ path, title })), edges: [...edges.values()] };
}

/** The part of a graph around a note: what it is connected to, `steps` connections away at most. */
export function around(graph: NoteGraph, path: string, steps = 2): NoteGraph {
	const start = graph.notes.findIndex((n) => n.path === path);
	if (start < 0) return graph;
	const keep = new Set([start]);
	for (let s = 0; s < steps; s++) {
		const now = new Set(keep);
		for (const e of graph.edges) {
			if (now.has(e.a)) keep.add(e.b);
			if (now.has(e.b)) keep.add(e.a);
		}
	}
	return only(graph, keep);
}

/** A graph with only these notes. */
export function only(graph: NoteGraph, keep: ReadonlySet<number>): NoteGraph {
	const ids = [...keep].sort((a, b) => a - b);
	const to = new Map(ids.map((id, i) => [id, i]));
	return {
		notes: ids.map((i) => graph.notes[i]!),
		edges: graph.edges.filter((e) => keep.has(e.a) && keep.has(e.b)).map((e) => ({ ...e, a: to.get(e.a)!, b: to.get(e.b)! })),
	};
}

export interface Spot {
	x: number;
	y: number;
	z: number;
}

/**
 * Where each note stands: connected ones near each other, all of them apart. The same graph always
 * gives the same picture. `deep`: in three dimensions. Stops after `budget` ms (the picture is then a
 * little less tidy, never missing).
 */
export function arrange(count: number, edges: readonly GraphEdge[], deep: boolean, budget = 500): Spot[] {
	const spots: Spot[] = [];
	const gold = Math.PI * (3 - Math.sqrt(5));
	const R = Math.cbrt(Math.max(1, count)) * 60;
	for (let i = 0; i < count; i++) {
		if (deep) {
			const y = count > 1 ? 1 - (2 * (i + 0.5)) / count : 0;
			const r = Math.sqrt(Math.max(0, 1 - y * y));
			spots.push({ x: Math.cos(gold * i) * r * R, y: y * R, z: Math.sin(gold * i) * r * R });
		} else {
			const r = Math.sqrt(i + 0.5) * 50;
			spots.push({ x: Math.cos(gold * i) * r, y: Math.sin(gold * i) * r, z: 0 });
		}
	}
	const LEN = 110;
	const until = performance.now() + budget;
	const rounds = 260;
	const fx = new Float64Array(count);
	const fy = new Float64Array(count);
	const fz = new Float64Array(count);
	for (let n = 0; n < rounds && performance.now() < until; n++) {
		const heat = 30 * (1 - n / rounds) + 0.5;
		fx.fill(0);
		fy.fill(0);
		fz.fill(0);
		for (let i = 0; i < count; i++) {
			const a = spots[i]!;
			for (let j = i + 1; j < count; j++) {
				const b = spots[j]!;
				const dx = a.x - b.x;
				const dy = a.y - b.y;
				const dz = a.z - b.z;
				const d2 = Math.max(1, dx * dx + dy * dy + dz * dz);
				if (d2 > 640000) continue;
				const f = (LEN * LEN) / d2;
				fx[i]! += dx * f;
				fy[i]! += dy * f;
				fz[i]! += dz * f;
				fx[j]! -= dx * f;
				fy[j]! -= dy * f;
				fz[j]! -= dz * f;
			}
			// All towards the middle: loose notes stay in sight.
			fx[i]! -= a.x * 0.12;
			fy[i]! -= a.y * 0.12;
			fz[i]! -= a.z * 0.12;
		}
		for (const e of edges) {
			const a = spots[e.a]!;
			const b = spots[e.b]!;
			const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
			const f = (d / LEN) * (e.kind === "link" ? 1 : 0.5);
			for (const [v, s, o] of [[fx, a.x, b.x], [fy, a.y, b.y], [fz, a.z, b.z]] as const) {
				v[e.a]! -= (s - o) * f;
				v[e.b]! += (s - o) * f;
			}
		}
		for (let i = 0; i < count; i++) {
			const len = Math.hypot(fx[i]!, fy[i]!, fz[i]!) || 1;
			const step = Math.min(len, heat) / len;
			const s = spots[i]!;
			s.x += fx[i]! * step;
			s.y += fy[i]! * step;
			s.z += fz[i]! * step;
		}
	}
	return spots;
}

/** A link's old name changed to the new one in a text (`[[Old`, `[[Old|…`, `[[Old#…`); other links stay as they are. */
export function renameLinks(text: string, from: string, to: string): string {
	return text.replace(LINK, (all, path: string) => (path.trim() === from ? all.replace(path, () => to) : all));
}
