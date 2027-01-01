/**
 * Which signs some strokes are: a small network that reads them one after the other, each with what
 * stands around it, taught with formulas written by many people (the
 * MathWriting dataset, see THIRD_PARTY_NOTICES.md). Everything runs here, without internet, in the
 * plugin and in the Boox app alike.
 */

/** Strokes as flat x, y lists. */
export type Flat = readonly number[];

interface Gru {
	/** Input → the three gates, one after the other. */
	w: Matrix;
	/** What it remembers → the three gates. */
	u: Matrix;
	b: Float32Array;
}
/** `v` by rows: one row per input. */
export interface Matrix {
	v: Float32Array;
	rows: number;
	cols: number;
}
export interface SignModel {
	/** What a stroke may be a part of; the first one is unused. */
	signs: string[];
	look: { w: Matrix; b: Float32Array };
	/** Two layers, each read forwards and backwards. */
	read: [Gru, Gru, Gru, Gru];
	/** The last column: whether a sign begins here. */
	say: { w: Matrix; b: Float32Array };
	/** How likely a sign follows another (log), signs × signs. */
	next: Float32Array;
}

const G = 12;
const WAYS = 4;
const GEO = 16;
/** What the network sees of each stroke. */
export const SEEN = (WAYS + 1) * G * G + WAYS * G * G + GEO;

export interface Bounds {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}
export function boundsOf(strokes: readonly Flat[]): Bounds {
	const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
	for (const s of strokes)
		for (let i = 0; i + 1 < s.length; i += 2) {
			b.x0 = Math.min(b.x0, s[i]!);
			b.x1 = Math.max(b.x1, s[i]!);
			b.y0 = Math.min(b.y0, s[i + 1]!);
			b.y1 = Math.max(b.y1, s[i + 1]!);
		}
	return b;
}

/** Ink on a 12 × 12 grid, by its direction. */
function paint(out: Float32Array, from: number, s: Flat, X: (v: number) => number, Y: (v: number) => number, inside: boolean): void {
	const n = s.length >> 1;
	for (let i = 0; i + 1 < n; i++) {
		const x = X(s[i * 2]!);
		const y = Y(s[i * 2 + 1]!);
		const dx = X(s[i * 2 + 2]!) - x;
		const dy = Y(s[i * 2 + 3]!) - y;
		const len = Math.hypot(dx, dy);
		const parts = Math.min(200, Math.max(1, Math.ceil(len * 24)));
		const a = ((((Math.atan2(dy, dx) % Math.PI) + Math.PI) % Math.PI) / Math.PI) * WAYS;
		const way = Math.floor(a) % WAYS;
		const r = a - Math.floor(a);
		const v = (len / parts) * G;
		for (let k = 0; k < parts; k++) {
			const f = (k + 0.5) / parts;
			const px = x + dx * f;
			const py = y + dy * f;
			if (inside && (px < 0 || px > 1 || py < 0 || py > 1)) continue;
			splat(out, from + way * G * G, px, py, v * (1 - r));
			splat(out, from + ((way + 1) % WAYS) * G * G, px, py, v * r);
		}
	}
}
function splat(out: Float32Array, from: number, x: number, y: number, v: number): void {
	const gx = Math.min(G - 1.001, Math.max(0, x * (G - 1)));
	const gy = Math.min(G - 1.001, Math.max(0, y * (G - 1)));
	const i = Math.floor(gx);
	const j = Math.floor(gy);
	const u = gx - i;
	const t = gy - j;
	const at = from + j * G + i;
	out[at]! += v * (1 - u) * (1 - t);
	out[at + 1]! += v * u * (1 - t);
	out[at + G]! += v * (1 - u) * t;
	out[at + G + 1]! += v * u * t;
}
const median = (v: readonly number[]): number => {
	const s = [...v].sort((a, b) => a - b);
	return s.length % 2 ? s[s.length >> 1]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
/** Where strokes end, and where they stand, in the units of the usual stroke. */
export const usualSize = (boxes: readonly Bounds[]): number => median(boxes.map((b) => Math.max(b.x1 - b.x0, b.y1 - b.y0))) || 1;

/** Each stroke by itself, what stands around it, and how it lies to the one before and the one after. */
export function strokeFeatures(strokes: readonly Flat[]): Float32Array[] {
	const B = strokes.map((s) => boundsOf([s]));
	const ref = usualSize(B);
	const size = B.map((b) => Math.max(b.x1 - b.x0, b.y1 - b.y0));
	const cx = B.map((b) => (b.x0 + b.x1) / 2);
	const cy = B.map((b) => (b.y0 + b.y1) / 2);
	const my = median(cy);
	const cl = (v: number) => Math.max(-3, Math.min(3, v));
	return strokes.map((s, i) => {
		const out = new Float32Array(SEEN);
		const b = B[i]!;
		const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
		const m = Math.max(size[i]!, 1e-6);
		const X = (v: number) => (v - b.x0) / m + (1 - w / m) / 2;
		const Y = (v: number) => (v - b.y0) / m + (1 - h / m) / 2;
		paint(out, 0, s, X, Y, false);
		const ends = WAYS * G * G;
		splat(out, ends, X(s[0]!), Y(s[1]!), 1);
		splat(out, ends, X(s[s.length - 2]!), Y(s[s.length - 1]!), 1);
		const around = ends + G * G;
		const half = Math.max(0.6 * m, 0.9 * ref);
		const [ox, oy] = [cx[i]! - half, cy[i]! - half];
		strokes.forEach((o, j) => {
			const c = B[j]!;
			if (j !== i && c.x0 < ox + 2 * half && c.x1 > ox && c.y0 < oy + 2 * half && c.y1 > oy) paint(out, around, o, (v) => (v - ox) / (2 * half), (v) => (v - oy) / (2 * half), true);
		});
		let at = around + WAYS * G * G;
		for (let k = 0; k < at; k++) out[k] = Math.sqrt(Math.min(2, out[k]!));
		out[at++] = Math.log((w + 0.03 * m) / (h + 0.03 * m)) / 3;
		out[at++] = cl(Math.log((m + 0.02 * ref) / ref));
		out[at++] = cl((cy[i]! - my) / ref);
		out[at++] = 1;
		for (const j of [i - 1, i + 1]) {
			const c = B[j];
			if (c) {
				out[at] = 1;
				out[at + 1] = cl((cx[j]! - cx[i]!) / ref);
				out[at + 2] = cl((cy[j]! - cy[i]!) / ref);
				out[at + 3] = cl((Math.max(b.x0, c.x0) - Math.min(b.x1, c.x1)) / ref);
				out[at + 4] = cl((Math.max(b.y0, c.y0) - Math.min(b.y1, c.y1)) / ref);
				out[at + 5] = cl(Math.log((size[j]! + 0.02 * ref) / (m + 0.02 * ref)));
			}
			at += 6;
		}
		return out;
	});
}

/** x × m, added to `b`. */
function through(x: Float32Array, m: Matrix, b: Float32Array): Float32Array {
	const out = Float32Array.from(b);
	for (let i = 0; i < m.rows; i++) {
		const a = x[i]!;
		if (!a) continue;
		const row = i * m.cols;
		for (let j = 0; j < m.cols; j++) out[j]! += a * m.v[row + j]!;
	}
	return out;
}
const unit = (v: number) => 1 / (1 + Math.exp(-v));
const both = (a: Float32Array, b: Float32Array): Float32Array => {
	const out = new Float32Array(a.length + b.length);
	out.set(a);
	out.set(b, a.length);
	return out;
};

function pass(g: Gru, x: readonly Float32Array[], back: boolean): Float32Array[] {
	const n = g.u.rows;
	const none = new Float32Array(3 * n);
	const out: Float32Array[] = [];
	let h = new Float32Array(n);
	for (let t = 0; t < x.length; t++) {
		const at = back ? x.length - 1 - t : t;
		const a = through(x[at]!, g.w, g.b);
		const u = through(h, g.u, none);
		const q = new Float32Array(n);
		for (let j = 0; j < n; j++) {
			const z = unit(a[j]! + u[j]!);
			const r = unit(a[n + j]! + u[n + j]!);
			q[j] = z * h[j]! + (1 - z) * Math.tanh(a[2 * n + j]! + r * u[2 * n + j]!);
		}
		out[at] = q;
		h = q;
	}
	return out;
}

/** For each stroke: how likely it is a part of each sign (log), and, last, that a sign begins with it. */
export function readStrokes(model: SignModel, strokes: readonly Flat[]): Float32Array[] {
	const seen = strokeFeatures(strokes).map((x) => through(x, model.look.w, model.look.b).map((v) => Math.max(0, v)));
	const [f1, r1, f2, r2] = model.read;
	const [a, b] = [pass(f1, seen, false), pass(r1, seen, true)];
	const one = a.map((v, i) => both(v, b[i]!));
	const [c, d] = [pass(f2, one, false), pass(r2, one, true)];
	const n = model.signs.length;
	return c.map((v, i) => {
		const out = through(both(both(v, d[i]!), seen[i]!), model.say.w, model.say.b);
		let top = -Infinity;
		for (let j = 0; j < n; j++) top = Math.max(top, out[j]!);
		let sum = 0;
		for (let j = 0; j < n; j++) sum += Math.exp(out[j]! - top);
		const k = top + Math.log(sum);
		for (let j = 0; j < n; j++) out[j]! -= k;
		return out;
	});
}

/** One sign found: which strokes, where, and what it may be (best first). */
export interface Sign extends Bounds {
	strokes: number[];
	may: { t: string; p: number }[];
	t: string;
}

/** The most strokes a sign has. */
const MOST = 5;
export const TUNE = { lm: 0.35, keep: 6, begin: 1 };

/** Parts strokes (in the order they were written) into signs. */
export function findSigns(model: SignModel, strokes: readonly Flat[]): Sign[] {
	const n = strokes.length;
	if (!n) return [];
	const V = model.signs.length;
	const say = readStrokes(model, strokes);
	const best = new Float64Array(n + 1).fill(Infinity);
	best[0] = 0;
	const from: ({ i: number; may: Sign["may"] } | null)[] = Array.from({ length: n + 1 }, () => null);
	for (let i = 0; i < n; i++) {
		const sum = new Float32Array(V);
		let parted = 0;
		for (let k = 1; k <= MOST && i + k <= n; k++) {
			const p = say[i + k - 1]!;
			for (let j = 1; j < V; j++) sum[j]! += p[j]!;
			parted -= Math.log(Math.max(1e-6, k === 1 ? unit(p[V]!) : 1 - unit(p[V]!)));
			const order = Array.from({ length: V - 1 }, (_, j) => j + 1).sort((a, c) => sum[c]! - sum[a]!).slice(0, TUNE.keep);
			const cost = best[i]! - sum[order[0]!]! + parted * TUNE.begin;
			if (cost < best[i + k]!) {
				best[i + k] = cost;
				from[i + k] = { i, may: order.map((o) => ({ t: model.signs[o]!, p: sum[o]! })) };
			}
		}
	}
	const out: Sign[] = [];
	for (let j = n; j > 0; ) {
		const f = from[j]!;
		const ids = Array.from({ length: j - f.i }, (_, k) => f.i + k);
		out.push({ ...boundsOf(ids.map((v) => strokes[v]!)), strokes: ids, may: f.may, t: f.may[0]!.t });
		j = f.i;
	}
	return out.reverse();
}

/** Chooses among what each sign may be by what usually follows what, for signs in reading order. */
export function bySense(model: SignModel, signs: readonly Sign[]): void {
	if (signs.length < 2) return;
	const at = new Map(model.signs.map((s, i) => [s, i]));
	const V = model.signs.length;
	let cost = signs[0]!.may.map((m) => -m.p);
	const back: number[][] = [];
	for (let i = 1; i < signs.length; i++) {
		const ways: number[] = [];
		cost = signs[i]!.may.map((m) => {
			let [low, way] = [Infinity, 0];
			signs[i - 1]!.may.forEach((q, j) => {
				const c = cost[j]! - TUNE.lm * model.next[at.get(q.t)! * V + at.get(m.t)!]!;
				if (c < low) [low, way] = [c, j];
			});
			ways.push(way);
			return low - m.p;
		});
		back.push(ways);
	}
	let j = cost.indexOf(Math.min(...cost));
	for (let i = signs.length - 1; i >= 0; i--) {
		signs[i]!.t = signs[i]!.may[j]!.t;
		if (i) j = back[i - 1]![j]!;
	}
}

/** The network as it is kept: a list of what is in it, then its numbers, a byte each. */
export function openModel(bytes: Uint8Array): SignModel {
	const n = bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16);
	const h = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))) as { signs: string[]; parts: Record<string, [at: number, rows: number, cols: number, scale: number[]]>; plain: Record<string, number[]> };
	const m = (name: string): Matrix => {
		const [at, rows, cols, scale] = h.parts[name]!;
		const from = new Int8Array(bytes.buffer, bytes.byteOffset + 4 + n + at, rows * cols);
		return { rows, cols, v: Float32Array.from(from, (v, i) => v * scale[i % cols]!) };
	};
	const b = (name: string) => Float32Array.from(h.plain[name]!);
	const gru = (name: string): Gru => ({ w: m(`${name}.w`), u: m(`${name}.u`), b: b(`${name}.b`) });
	return { signs: h.signs, look: { w: m("look"), b: b("look") }, read: [gru("f1"), gru("r1"), gru("f2"), gru("r2")], say: { w: m("say"), b: b("say") }, next: m("next").v };
}
