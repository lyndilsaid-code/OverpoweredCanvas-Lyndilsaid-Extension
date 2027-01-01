/**
 * Neat handwriting, without any screen: where the lines of writing stand, and how each word is to be
 * turned, sized and moved so that lines are straight, level and evenly spaced. No word needs to be
 * read for it. Typed words go to the same places.
 */
export interface Mark {
	id: string;
	/** Flat x, y. */
	xy: number[];
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

export interface Word {
	marks: Mark[];
	/** What it says, when it is known. */
	text?: string;
}

/** A point p of the word goes to: turned by `turn` and sized by `k` about (px, py), then moved there by (dx, dy). */
export interface Move {
	turn: number;
	k: number;
	px: number;
	py: number;
	dx: number;
	dy: number;
}

interface Laid {
	words: { word: Word; x0: number; x1: number; base: number | null; core: number | null }[];
	/** How much the line climbs (radians). */
	turn: number;
	px: number;
	py: number;
	/** Where the letters stand, once level. */
	base: number;
	/** The height of a small letter. */
	core: number;
	/** The height of its tall letters. */
	tall: number;
}

const middle = (v: number[], at = 0.5): number => {
	const s = [...v].sort((a, b) => a - b);
	return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * at))]! : 0;
};
const box = (marks: readonly Mark[]) => ({
	x0: Math.min(...marks.map((m) => m.x0)),
	y0: Math.min(...marks.map((m) => m.y0)),
	x1: Math.max(...marks.map((m) => m.x1)),
	y1: Math.max(...marks.map((m) => m.y1)),
});

/** The height of a line's letters (dots and accents left out). */
function tallOf(marks: readonly Mark[]): number {
	const all = marks.map((m) => m.y1 - m.y0);
	const top = Math.max(...all);
	return Math.max(1e-300, middle(all.filter((h) => h > top * 0.35)));
}

/** Where the pen turned: the feet (lowest points) and the heads (highest) of the letters. */
function turns(marks: readonly Mark[], tall: number): { feet: [number, number][]; heads: [number, number][] } {
	const feet: [number, number][] = [];
	const heads: [number, number][] = [];
	const step = tall * 0.15;
	for (const m of marks) {
		if (m.y1 - m.y0 < tall * 0.25) continue;
		let [lowX, low, highX, high] = [m.xy[0]!, m.xy[1]!, m.xy[0]!, m.xy[1]!];
		let way = 0;
		for (let i = 2; i + 1 < m.xy.length; i += 2) {
			const x = m.xy[i]!;
			const y = m.xy[i + 1]!;
			if (y > low) [lowX, low] = [x, y];
			if (y < high) [highX, high] = [x, y];
			if (way >= 0 && y < low - step) {
				feet.push([lowX, low]);
				way = -1;
				[highX, high] = [x, y];
			} else if (way <= 0 && y > high + step) {
				heads.push([highX, high]);
				way = 1;
				[lowX, low] = [x, y];
			}
		}
		if (way >= 0) feet.push([lowX, low]);
		else heads.push([highX, high]);
	}
	return { feet, heads };
}

/** Words of a line: where the space between letters is wide, or as many as `count`. */
export function wordsOf(marks: readonly Mark[], count?: number): Mark[][] {
	const sorted = [...marks].sort((a, b) => a.x0 - b.x0);
	const letters: { marks: Mark[]; x0: number; x1: number }[] = [];
	for (const m of sorted) {
		const last = letters[letters.length - 1];
		if (last && m.x0 <= last.x1) {
			last.marks.push(m);
			last.x1 = Math.max(last.x1, m.x1);
		} else letters.push({ marks: [m], x0: m.x0, x1: m.x1 });
	}
	const gaps = letters.slice(1).map((l, i) => ({ i: i + 1, gap: l.x0 - letters[i]!.x1 }));
	const tall = marks.length ? tallOf(marks) : 1;
	const cut = new Set(
		count === undefined
			? gaps.filter((g) => g.gap > tall * 0.42).map((g) => g.i)
			: [...gaps]
					.sort((a, b) => b.gap - a.gap)
					.slice(0, Math.max(0, count - 1))
					.map((g) => g.i),
	);
	const out: Mark[][] = [];
	letters.forEach((l, i) => {
		if (!i || cut.has(i)) out.push([]);
		out[out.length - 1]!.push(...l.marks);
	});
	return out;
}

/** A line split as its text is, each part with its word; the whole line when they do not match. */
export function readWords(marks: readonly Mark[], text: string): Word[] {
	const said = text.split(/\s+/).filter(Boolean);
	if (!said.length) return [];
	const parts = wordsOf(marks, said.length);
	return parts.length === said.length ? parts.map((m, i) => ({ marks: m, text: said[i]! })) : [{ marks: [...marks], text: said.join(" ") }];
}

const turned = (m: Mark, turn: number, px: number, py: number): Mark => {
	if (!turn) return m;
	const c = Math.cos(turn);
	const n = Math.sin(turn);
	const xy: number[] = [];
	const out = { id: m.id, xy, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
	for (let i = 0; i + 1 < m.xy.length; i += 2) {
		const dx = m.xy[i]! - px;
		const dy = m.xy[i + 1]! - py;
		const x = px + dx * c - dy * n;
		const y = py + dx * n + dy * c;
		xy.push(x, y);
		out.x0 = Math.min(out.x0, x);
		out.x1 = Math.max(out.x1, x);
		out.y0 = Math.min(out.y0, y);
		out.y1 = Math.max(out.y1, y);
	}
	return out;
};

/** How much a line climbs, from the feet of its letters (the ones that go below it weigh little in a middle value). */
function climb(feet: [number, number][], tall: number): number {
	const slopes: number[] = [];
	for (let i = 0; i < feet.length; i++)
		for (let j = i + 1; j < feet.length; j++) {
			const dx = feet[j]![0] - feet[i]![0];
			if (Math.abs(dx) > tall * 1.5) slopes.push((feet[j]![1] - feet[i]![1]) / dx);
		}
	if (slopes.length < 3) return 0;
	const a = Math.atan(middle(slopes));
	return Math.abs(a) < 0.6 ? a : 0;
}

function lay(words: readonly Word[]): Laid {
	const marks = words.flatMap((w) => w.marks);
	const tall = tallOf(marks);
	const b = box(marks);
	const [px, py] = [b.x0, (b.y0 + b.y1) / 2];
	const turn = climb(turns(marks, tall).feet, tall);
	const level = words.map((w) => w.marks.map((m) => turned(m, -turn, px, py)));
	const all = turns(level.flat(), tall);
	const base = all.feet.length ? middle(all.feet.map((f) => f[1])) : box(level.flat()).y1;
	const coreOf = (heads: [number, number][], stand: number) => stand - middle(heads.map((h) => h[1]), 0.6);
	const core = all.heads.length ? Math.max(tall * 0.25, coreOf(all.heads, base)) : tall * 0.6;
	return {
		turn,
		px,
		py,
		base,
		core,
		tall,
		words: words.map((word, i) => {
			const r = box(level[i]!);
			const own = turns(level[i]!, tall);
			// One letter below the line says nothing of where the word stands.
			const near = own.feet.map((f) => f[1]).filter((y) => Math.abs(y - base) < core * 0.7);
			const stand = near.length ? middle(near) : null;
			return { word, x0: r.x0, x1: r.x1, base: stand, core: stand !== null && near.length >= 3 && own.heads.length >= 3 ? coreOf(own.heads, stand) : null };
		}),
	};
}

export interface NeatOptions {
	/** Lines start at the right. */
	rtl?: boolean;
	/** Lines one under the other get the same start and the same distance. */
	lines?: boolean;
}

/** Where a line stands once neat. */
export interface NeatLine {
	words: { word: Word; move: Move; x0: number; x1: number }[];
	base: number;
	core: number;
	tall: number;
}

/** Makes lines neat: level, words on the line, of one size, evenly spaced; lines one under the other in step. */
export function neatLines(lines: readonly (readonly Word[])[], o: NeatOptions = {}): NeatLine[] {
	const laid = lines.filter((l) => l.some((w) => w.marks.length)).map((l) => lay(l.filter((w) => w.marks.length)));
	const out = laid.map((l): NeatLine => {
		const sorted = [...l.words].sort((a, b) => a.x0 - b.x0);
		const gaps = sorted.slice(1).map((w, i) => w.x0 - sorted[i]!.x1);
		const usual = Math.max(l.core * 0.45, Math.min(l.tall * 1.1, middle(gaps)));
		// A climbing line starts where it was written.
		let x = l.px;
		const words = sorted.map((w, i) => {
			const k = w.core && w.core > 0 ? Math.min(1.2, Math.max(0.84, l.core / w.core)) : 1;
			if (i) {
				const gap = gaps[i - 1]!;
				// A wide space was left on purpose.
				x += gap > Math.max(usual * 2, l.tall * 1.3) ? gap : usual;
			}
			const stand = w.base ?? l.base;
			const move: Move = { turn: -l.turn, k, px: l.px, py: l.py, dx: 0, dy: 0 };
			// Level and sized about the pivot, the word's left and foot are here; they go to x and the line.
			move.dx = x - (l.px + (w.x0 - l.px) * k);
			move.dy = l.base - (l.py + (stand - l.py) * k);
			const from = x;
			x += (w.x1 - w.x0) * k;
			return { word: w.word, move, x0: from, x1: x };
		});
		const line = { words, base: l.base, core: l.core, tall: l.tall };
		if (o.rtl) shift(line, sorted[sorted.length - 1]!.x1 - x, 0);
		return line;
	});
	if (o.lines !== false) inStep(out, !!o.rtl);
	return out;
}

const shift = (l: NeatLine, dx: number, dy: number): void => {
	l.base += dy;
	for (const w of l.words) {
		w.move.dx += dx;
		w.move.dy += dy;
		w.x0 += dx;
		w.x1 += dx;
	}
};
const startOf = (l: NeatLine, rtl: boolean) => (rtl ? -Math.max(...l.words.map((w) => w.x1)) : Math.min(...l.words.map((w) => w.x0)));

/** Lines one under the other: the same distance, and the same start where they nearly had it. */
function inStep(lines: NeatLine[], rtl: boolean): void {
	const left = [...lines].sort((a, b) => a.base - b.base);
	while (left.length) {
		const group = [left.shift()!];
		for (let i = 0; i < left.length; i++) {
			const a = group[group.length - 1]!;
			const b = left[i]!;
			const d = b.base - a.base;
			const over = Math.min(...[a, b].map((l) => Math.max(...l.words.map((w) => w.x1)))) - Math.max(...[a, b].map((l) => Math.min(...l.words.map((w) => w.x0))));
			if (over <= 0 || Math.max(a.tall, b.tall) > Math.min(a.tall, b.tall) * 1.8 || d < a.tall * 0.7 || d > a.tall * 4) continue;
			group.push(b);
			left.splice(i--, 1);
		}
		if (group.length < 2) continue;
		const steps = group.slice(1).map((l, i) => l.base - group[i]!.base);
		const step = middle(steps);
		let at = group[0]!.base;
		const bases = group.map((l, i) => {
			// A wider space between two paragraphs stays.
			if (i) at += Math.abs(steps[i - 1]! - step) < step * 0.4 ? step : steps[i - 1]!;
			return at - l.base;
		});
		const start = middle(group.map((l) => startOf(l, rtl)));
		group.forEach((l, i) => {
			const off = start - startOf(l, rtl);
			shift(l, Math.abs(off) < l.tall * 1.2 ? (rtl ? -off : off) : 0, bases[i]!);
		});
	}
}

/** Where a point goes. */
export function place(m: Move, x: number, y: number): [number, number] {
	const c = Math.cos(m.turn) * m.k;
	const n = Math.sin(m.turn) * m.k;
	const dx = x - m.px;
	const dy = y - m.py;
	return [m.px + dx * c - dy * n + m.dx, m.py + dx * n + dy * c + m.dy];
}

/** The size of the font that stands for a line of handwriting, from the letters it has. */
export function fontSize(line: NeatLine, text: string): number {
	// Small letters are the surest measure; tall ones count when there are only those.
	const small = /[acemnorsuvwxz]/.test(text.normalize("NFD"));
	return small ? line.core / 0.47 : line.tall / 0.72;
}

export type Align = "start" | "center" | "end" | "even";

/** How far each line moves for its edge, its middle or its distance to agree with the others. */
export function alignLines(boxes: readonly { x0: number; y0: number; x1: number; y1: number }[], how: Align): { dx: number; dy: number }[] {
	if (how === "even") {
		const order = boxes.map((b, i) => ({ i, y: (b.y0 + b.y1) / 2 })).sort((a, b) => a.y - b.y);
		const [a, z] = [order[0]?.y ?? 0, order[order.length - 1]?.y ?? 0];
		const out = boxes.map(() => ({ dx: 0, dy: 0 }));
		order.forEach((o, n) => (out[o.i]!.dy = order.length > 1 ? a + ((z - a) * n) / (order.length - 1) - o.y : 0));
		return out;
	}
	const x0 = Math.min(...boxes.map((b) => b.x0));
	const x1 = Math.max(...boxes.map((b) => b.x1));
	return boxes.map((b) => ({ dx: how === "start" ? x0 - b.x0 : how === "end" ? x1 - b.x1 : (x0 + x1 - b.x0 - b.x1) / 2, dy: 0 }));
}
