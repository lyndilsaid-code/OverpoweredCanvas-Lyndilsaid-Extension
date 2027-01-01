/**
 * Formulas: a small subset of LaTeX (what handwriting gives: fractions, roots, powers, indices, sums
 * with limits, accents, matrices) as a tree, and the tree laid out as pieces of text and lines.
 * No screen and no font here: the widths of texts are asked from outside.
 */
export type MathNode =
	| { k: "row"; c: MathNode[] }
	/** One sign, as LaTeX writes it: "a", "2", "\\alpha", "+". */
	| { k: "sym"; t: string; /** Words, or a letter that does not lean. */ up?: boolean }
	| { k: "frac"; n: MathNode; d: MathNode }
	| { k: "sqrt"; b: MathNode }
	| { k: "scr"; b: MathNode; sup?: MathNode; sub?: MathNode }
	| { k: "acc"; a: string; b: MathNode }
	/** `ruled`: a table, with lines between its cells. */
	| { k: "mat"; rows: MathNode[][]; l: string; r: string; ruled?: boolean };

/** How LaTeX's names are shown. */
export const SIGNS: Record<string, string> = Object.fromEntries(
	("alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π varpi ϖ rho ρ sigma σ varsigma ς tau τ upsilon υ phi ϕ varphi φ chi χ psi ψ omega ω " +
		"Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Upsilon Υ Phi Φ Psi Ψ Omega Ω " +
		"times × cdot ⋅ div ÷ pm ± mp ∓ ast ∗ circ ∘ bullet • oplus ⊕ ominus ⊖ otimes ⊗ odot ⊙ wedge ∧ vee ∨ cap ∩ cup ∪ neg ¬ " +
		"le ≤ leq ≤ ge ≥ geq ≥ ne ≠ neq ≠ equiv ≡ approx ≈ sim ∼ simeq ≃ cong ≅ propto ∝ ll ≪ gg ≫ perp ⊥ parallel ∥ mid ∣ " +
		"in ∈ notin ∉ ni ∋ subset ⊂ supset ⊃ subseteq ⊆ supseteq ⊇ subsetneq ⊊ emptyset ∅ forall ∀ exists ∃ " +
		"rightarrow → to → leftarrow ← leftrightarrow ↔ Rightarrow ⇒ Leftarrow ⇐ Leftrightarrow ⇔ iff ⇔ mapsto ↦ hookrightarrow ↪ rightleftharpoons ⇌ longrightarrow ⟶ uparrow ↑ downarrow ↓ " +
		"sum ∑ prod ∏ int ∫ oint ∮ iint ∬ partial ∂ nabla ∇ infty ∞ hbar ℏ ell ℓ aleph ℵ angle ∠ top ⊤ vdash ⊢ models ⊨ triangleq ≜ dagger † prime ′ dots … ldots … cdots ⋯ vdots ⋮ ddots ⋱ " +
		"langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉ backslash \\")
		.split(" ")
		.reduce<[string, string][]>((out, v, i, all) => (i % 2 ? out : [...out, [`\\${v}`, all[i + 1]!]]), []),
);
Object.assign(SIGNS, { "\\{": "{", "\\}": "}", "\\|": "‖", "\\%": "%", "\\#": "#", "\\&": "&", "-": "−", "*": "∗", "'": "′", "\\,": "", "\\ ": " ", "\\quad": " " });
const DOUBLE: Record<string, string> = { C: "ℂ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ" };
const NAMES = ["sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "log", "ln", "exp", "lim", "max", "min", "sup", "inf", "det", "dim", "ker", "mod", "deg", "gcd", "arg"];
const ACCENTS: Record<string, string> = { "\\bar": "-", "\\overline": "-", "\\underline": "_", "\\hat": "^", "\\vec": ">", "\\dot": ".", "\\ddot": ":", "\\tilde": "~" };
const ENVIRONMENTS: Record<string, [string, string]> = { matrix: ["", ""], pmatrix: ["(", ")"], bmatrix: ["[", "]"], vmatrix: ["|", "|"], Bmatrix: ["\\{", "\\}"], cases: ["\\{", ""], array: ["", ""], table: ["", ""] };
const RELATIONS = new Set("= < > ≤ ≥ ≠ ≡ ≈ ∼ ≃ ≅ ∝ ≪ ≫ ∈ ∉ ∋ ⊂ ⊃ ⊆ ⊇ ⊊ → ← ↔ ⇒ ⇐ ⇔ ↦ ↪ ⇌ ⟶ ⊢ ⊨ ≜ ⊥ ∥ :".split(" "));
const BINARY = new Set("+ − × ⋅ ÷ ± ∓ ∗ ∘ ⊕ ⊖ ⊗ ⊙ ∧ ∨ ∩ ∪".split(" "));
const BIG = new Set(["∑", "∏", "∫", "∮", "∬"]);
const LIMITS = new Set(["∑", "∏", "lim", "max", "min", "sup", "inf"]);
const OPENS = new Set(["(", "[", "{", "⟨", "⌊", "⌈", "|", "‖"]);
const CLOSES = new Set([")", "]", "}", "⟩", "⌋", "⌉", "|", "‖"]);

export const shownAs = (t: string): string => {
	if (SIGNS[t] !== undefined) return SIGNS[t]!;
	const double = /^\\mathbb\{(\w)\}$/.exec(t)?.[1];
	if (double) return DOUBLE[double] ?? double;
	const name = t.slice(1);
	return t.startsWith("\\") && t.length > 2 ? name : t;
};

const row = (c: MathNode[]): MathNode => (c.length === 1 ? c[0]! : { k: "row", c });

/** Reads LaTeX. Never fails: what it does not know is shown as it is written. */
export function parseMath(text: string): MathNode {
	const toks = text.match(/\\mathbb\{\w\}|\\(?:begin|end)\{\w+\*?\}|\\(?:text|mathrm|operatorname|mathbf|mathit)\{[^{}]*\}|\\[a-zA-Z]+|\\.|\S/g) ?? [];
	let at = 0;
	const arg = (): MathNode => {
		const t = toks[at];
		if (t === undefined) return { k: "row", c: [] };
		if (t !== "{") return one() ?? { k: "row", c: [] };
		at++;
		const r = list(["}"]);
		at++;
		return r;
	};
	const list = (ends: string[]): MathNode => {
		const out: MathNode[] = [];
		while (at < toks.length && !ends.includes(toks[at]!) && !(toks[at]!.startsWith("\\end"))) {
			const t = toks[at]!;
			if (t === "^" || t === "_") {
				at++;
				const script = arg();
				const last = out.pop() ?? { k: "row", c: [] };
				const key = t === "^" ? "sup" : "sub";
				if (last.k === "scr" && !last[key]) out.push({ ...last, [key]: script });
				else out.push({ k: "scr", b: last, [key]: script });
				continue;
			}
			const n = one();
			if (n) out.push(n);
		}
		return row(out);
	};
	const one = (): MathNode | null => {
		const t = toks[at++]!;
		if (t === "{") {
			at--;
			return arg();
		}
		if (t === "}" || t === "&" || t === "\\\\") return null;
		if (t === "\\frac" || t === "\\dfrac" || t === "\\tfrac") return { k: "frac", n: arg(), d: arg() };
		if (t === "\\sqrt") return { k: "sqrt", b: arg() };
		if (ACCENTS[t]) return { k: "acc", a: ACCENTS[t]!, b: arg() };
		if (t === "\\left" || t === "\\right") {
			const f = toks[at++];
			return f && f !== "." ? { k: "sym", t: f } : null;
		}
		if (t === "\\displaystyle" || t === "\\limits") return null;
		const words = /^\\(?:text|mathrm|operatorname|mathbf|mathit)\{(.*)\}$/.exec(t);
		if (words) return { k: "sym", t: words[1]!, up: true };
		const env = /^\\begin\{(\w+)\*?\}$/.exec(t)?.[1];
		if (env) {
			if (env === "array" && toks[at] === "{") arg();
			const rows: MathNode[][] = [[]];
			while (at < toks.length && !toks[at]!.startsWith("\\end")) {
				rows[rows.length - 1]!.push(list(["&", "\\\\"]));
				if (toks[at] === "&") at++;
				else if (toks[at] === "\\\\") {
					at++;
					if (!toks[at]?.startsWith("\\end")) rows.push([]);
				}
			}
			at++;
			const [l, r] = ENVIRONMENTS[env] ?? ["", ""];
			return { k: "mat", rows, l, r, ...(env === "table" ? { ruled: true } : {}) };
		}
		return { k: "sym", t };
	};
	const all: MathNode[] = [];
	while (at < toks.length) {
		const from = at;
		const n = list([]);
		if (n.k !== "row" || n.c.length) all.push(n);
		if (at === from || toks[at]?.startsWith("\\end")) at++;
	}
	return fences(row(all));
}

/** Brackets right around a matrix belong to it, and grow with it. */
function fences(n: MathNode): MathNode {
	if (n.k !== "row") return n;
	const out: MathNode[] = [];
	for (let i = 0; i < n.c.length; i++) {
		const [a, m, b] = [n.c[i]!, n.c[i + 1], n.c[i + 2]];
		if (a.k === "sym" && m?.k === "mat" && !m.l && !m.r && OPENS.has(shownAs(a.t))) {
			const shut = b?.k === "sym" && CLOSES.has(shownAs(b.t)) ? b.t : "";
			out.push({ ...m, l: a.t, r: shut });
			i += shut ? 2 : 1;
		} else out.push(a);
	}
	return row(out);
}

export function toLatex(n: MathNode): string {
	const join = (parts: string[]) => parts.reduce((a, b) => (/\\[a-zA-Z]+$/.test(a) && /^[a-zA-Z]/.test(b) ? `${a} ${b}` : a + b), "");
	const arg = (m: MathNode) => `{${toLatex(m)}}`;
	switch (n.k) {
		case "row":
			return join(n.c.map(toLatex));
		case "sym":
			return n.up || (n.t.length > 1 && !n.t.startsWith("\\")) ? `\\text{${n.t}}` : n.t;
		case "frac":
			return `\\frac${arg(n.n)}${arg(n.d)}`;
		case "sqrt":
			return `\\sqrt${arg(n.b)}`;
		case "scr":
			return `${n.b.k === "row" && n.b.c.length !== 1 ? arg(n.b) : toLatex(n.b)}${n.sub ? `_${arg(n.sub)}` : ""}${n.sup ? `^${arg(n.sup)}` : ""}`;
		case "acc":
			return `${Object.entries(ACCENTS).find(([, v]) => v === n.a)?.[0] ?? "\\bar"}${arg(n.b)}`;
		case "mat": {
			const env = n.ruled ? "table" : Object.entries(ENVIRONMENTS).find(([, [l, r]]) => l === n.l && r === n.r)?.[0];
			const body = (e: string) => `\\begin{${e}}${n.rows.map((r) => r.map(toLatex).join("&")).join("\\\\")}\\end{${e}}`;
			return env ? body(env) : `${n.l}${body("matrix")}${n.r}`;
		}
	}
}

/** A piece of a formula laid out: y goes down, 0 is the line the signs stand on; the unit is the size of the font. */
export type MathPiece = { text: string; x: number; y: number; size: number; italic: boolean } | { line: number[]; w: number };
export interface MathBox {
	w: number;
	/** How far it reaches above and below its line. */
	up: number;
	down: number;
	pieces: MathPiece[];
}
export type Measure = (text: string, italic: boolean) => number;

const AXIS = 0.27;
const LINE = 0.05;

export function layoutMath(n: MathNode, measure: Measure): MathBox {
	const moved = (b: MathBox, dx: number, dy: number, k = 1): MathPiece[] =>
		b.pieces.map((p) => ("text" in p ? { ...p, x: p.x * k + dx, y: p.y * k + dy, size: p.size * k } : { line: p.line.map((v, i) => v * k + (i % 2 ? dy : dx)), w: p.w * k }));
	const sized = (b: MathBox, k: number): MathBox => (k === 1 ? b : { w: b.w * k, up: b.up * k, down: b.down * k, pieces: moved(b, 0, 0, k) });
	const symbol = (t: string, upright = false): MathBox => {
		const text = upright ? t : shownAs(t);
		const big = BIG.has(text) ? 1.5 : 1;
		const italic = !upright && /^[a-zα-ωϑϕϖ]$/i.test(text) && !/^[Α-Ω]$/.test(text);
		const w = measure(text, italic) * big;
		if (big > 1) return { w, up: 1.05, down: 0.5, pieces: [{ text, x: 0, y: 0.25, size: big, italic }] };
		return { w, up: /^[a-zα-ω]$/.test(text) && !/[bdfhkltiβδθλξζ]/.test(text) ? 0.52 : 0.74, down: /[gjpqyβγημρφχψξζς(){}[\]|]/.test(text) ? 0.22 : 0.02, pieces: [{ text, x: 0, y: 0, size: 1, italic }] };
	};
	/** A bracket drawn with lines, as tall as what it holds. */
	const fence = (t: string, up: number, down: number): MathBox => {
		const s = shownAs(t);
		if (!s) return { w: 0, up: 0, down: 0, pieces: [] };
		const [a, b] = [-up, down];
		const h = b - a;
		const w = Math.min(0.34, 0.16 + h * 0.06);
		const shut = CLOSES.has(s) && !OPENS.has(s);
		const X = (v: number) => (shut ? w - v * w : v * w);
		const curve = (pts: [number, number][]) => pts.flatMap(([x, y]) => [X(x), a + y * h]);
		let lines: number[][];
		if (s === "|") lines = [[w / 2, a, w / 2, b]];
		else if (s === "‖") lines = [[w * 0.3, a, w * 0.3, b], [w * 0.7, a, w * 0.7, b]];
		else if ("[]⌊⌋⌈⌉".includes(s)) lines = [curve([...("⌊⌋".includes(s) ? [] : [[0.8, 0] as [number, number]]), [0.25, 0], [0.25, 1], ...("⌈⌉".includes(s) ? [] : [[0.8, 1] as [number, number]])])];
		else if ("⟨⟩".includes(s)) lines = [curve([[0.8, 0], [0.2, 0.5], [0.8, 1]])];
		else if ("{}".includes(s)) lines = [curve([[0.9, 0], [0.62, 0.03], [0.5, 0.1], [0.5, 0.4], [0.4, 0.47], [0.1, 0.5], [0.4, 0.53], [0.5, 0.6], [0.5, 0.9], [0.62, 0.97], [0.9, 1]])];
		else lines = [curve(Array.from({ length: 13 }, (_, i) => { const u = i / 12; return [0.85 - 0.65 * Math.sin(Math.PI * u) ** 0.8, u] as [number, number]; }))];
		return { w, up, down, pieces: lines.map((line) => ({ line, w: LINE })) };
	};
	const go = (m: MathNode): MathBox => {
		switch (m.k) {
			case "sym":
				return symbol(m.t, m.up);
			case "row": {
				const out: MathBox = { w: 0, up: 0, down: 0, pieces: [] };
				m.c.forEach((c, i) => {
					const inner = c.k === "scr" ? c.b : c;
					const s = inner.k === "sym" ? shownAs(inner.t) : "";
					const before = m.c[i - 1];
					const last = before?.k === "sym" ? shownAs(before.t) : "";
					const signed = !before || BINARY.has(last) || RELATIONS.has(last) || (OPENS.has(last) && !CLOSES.has(last));
					const pad = RELATIONS.has(s) ? 0.28 : BINARY.has(s) && !signed ? 0.2 : 0;
					const name = s.length > 1 || (inner.k === "sym" && NAMES.includes(s)) || BIG.has(s);
					let b = go(c);
					// Brackets around something tall grow with it.
					if (c.k === "sym" && (OPENS.has(s) || CLOSES.has(s))) {
						const held = span(m.c, i);
						if (held) {
							const h = go(row(held));
							if (h.up > 0.95 || h.down > 0.45) b = fence(c.t, h.up + 0.06, h.down + 0.06);
						}
					}
					const x = out.w + pad + (name && i && last !== "(" ? 0.12 : 0);
					out.pieces.push(...moved(b, x, 0));
					out.w = x + b.w + pad + (name ? 0.14 : 0) + (s === "," || s === ";" ? 0.16 : 0.03);
					out.up = Math.max(out.up, b.up);
					out.down = Math.max(out.down, b.down);
				});
				return m.c.length ? out : { w: 0.3, up: 0.5, down: 0, pieces: [] };
			}
			case "frac": {
				const [a, b] = [sized(go(m.n), 0.86), sized(go(m.d), 0.86)];
				const w = Math.max(a.w, b.w) + 0.24;
				const ya = -AXIS - 0.13 - a.down;
				const yb = -AXIS + 0.15 + b.up;
				return { w: w + 0.12, up: -ya + a.up, down: yb + b.down, pieces: [...moved(a, 0.06 + (w - a.w) / 2, ya), ...moved(b, 0.06 + (w - b.w) / 2, yb), { line: [0.06, -AXIS, 0.06 + w, -AXIS], w: LINE }] };
			}
			case "sqrt": {
				const b = go(m.b);
				const top = -b.up - 0.14;
				const foot = b.down + 0.04;
				const h = foot - top;
				const x = 0.42 + Math.min(0.2, h * 0.06);
				return { w: x + b.w + 0.12, up: -top + 0.05, down: foot, pieces: [{ line: [0.04, foot - h * 0.42, 0.14, foot - h * 0.48, x * 0.55, foot, x, top, x + b.w + 0.08, top], w: LINE }, ...moved(b, x + 0.03, 0)] };
			}
			case "scr": {
				const b = go(m.b);
				const s = m.b.k === "sym" ? shownAs(m.b.t) : "";
				const sup = m.sup && sized(go(m.sup), 0.66);
				const sub = m.sub && sized(go(m.sub), 0.66);
				if (LIMITS.has(s)) {
					const w = Math.max(b.w, sup?.w ?? 0, sub?.w ?? 0);
					const ys = sup ? -b.up - 0.06 - sup.down : 0;
					const yb = sub ? b.down + 0.1 + sub.up : 0;
					return { w, up: sup ? -ys + sup.up : b.up, down: sub ? yb + sub.down : b.down, pieces: [...moved(b, (w - b.w) / 2, 0), ...(sup ? moved(sup, (w - sup.w) / 2, ys) : []), ...(sub ? moved(sub, (w - sub.w) / 2, yb) : [])] };
				}
				let ys = sup ? -Math.max(0.38, b.up - 0.3) : 0;
				const yb = sub ? Math.max(0.2, b.down + 0.1) : 0;
				// The two never touch.
				if (sup && sub) ys = Math.min(ys, yb - sub.up - sup.down - 0.08);
				return { w: b.w + 0.04 + Math.max(sup?.w ?? 0, sub?.w ?? 0), up: Math.max(b.up, sup ? -ys + sup.up : 0), down: Math.max(b.down, sub ? yb + sub.down : 0), pieces: [...b.pieces, ...(sup ? moved(sup, b.w + 0.06, ys) : []), ...(sub ? moved(sub, b.w + 0.02, yb) : [])] };
			}
			case "acc": {
				const b = go(m.b);
				const y = m.a === "_" ? b.down + 0.1 : -b.up - 0.12;
				const c = b.w / 2;
				const r = Math.min(0.22, b.w / 2);
				const dot = (x: number): MathPiece => ({ line: [x - 0.01, y, x + 0.01, y], w: 0.1 });
				const mark: MathPiece[] =
					m.a === "^" ? [{ line: [c - r, y + 0.04, c, y - 0.1, c + r, y + 0.04], w: LINE }]
					: m.a === "." ? [dot(c)]
					: m.a === ":" ? [dot(c - 0.1), dot(c + 0.1)]
					: m.a === "~" ? [{ line: [c - r, y + 0.03, c - r / 2, y - 0.05, c, y - 0.01, c + r / 2, y + 0.03, c + r, y - 0.05], w: LINE }]
					: m.a === ">" ? [{ line: [0, y, b.w, y], w: LINE }, { line: [b.w - 0.1, y - 0.07, b.w, y, b.w - 0.1, y + 0.07], w: LINE }]
					: [{ line: [0, y, b.w, y], w: LINE }];
				return { w: b.w, up: m.a === "_" ? b.up : b.up + 0.24, down: m.a === "_" ? b.down + 0.14 : b.down, pieces: [...b.pieces, ...mark] };
			}
			case "mat": {
				const cells = m.rows.map((r) => r.map(go));
				const cols = Math.max(0, ...cells.map((r) => r.length));
				const widths = Array.from({ length: cols }, (_, c) => Math.max(0.3, ...cells.map((r) => r[c]?.w ?? 0)));
				const ups = cells.map((r) => Math.max(0.6, ...r.map((b) => b.up)));
				const downs = cells.map((r) => Math.max(0.1, ...r.map((b) => b.down)));
				const gap = 0.28;
				const tall = ups.reduce((a, b) => a + b, 0) + downs.reduce((a, b) => a + b, 0) + gap * Math.max(0, cells.length - 1);
				const up = tall / 2 + AXIS;
				const down = tall / 2 - AXIS;
				const [l, r] = [fence(m.l, up + 0.05, down + 0.05), fence(m.r, up + 0.05, down + 0.05)];
				if (m.ruled) return ruled(cells, widths, ups, downs);
				const pieces: MathPiece[] = [...l.pieces];
				let y = -up;
				cells.forEach((cs, i) => {
					y += ups[i]!;
					let x = l.w + 0.1;
					cs.forEach((b, c) => {
						pieces.push(...moved(b, x + (m.l && !m.r ? 0 : (widths[c]! - b.w) / 2), y));
						x += widths[c]! + 0.6;
					});
					y += downs[i]! + gap;
				});
				const inside = widths.reduce((a, b) => a + b, 0) + 0.6 * Math.max(0, cols - 1) + 0.2;
				pieces.push(...moved(r, l.w + inside, 0));
				return { w: l.w + inside + r.w, up: up + 0.08, down: down + 0.08, pieces };
			}
		}
	};
	return go(n);

	function ruled(cells: MathBox[][], widths: number[], ups: number[], downs: number[]): MathBox {
		const PAD = 0.3;
		const pieces: MathPiece[] = [];
		const w = widths.reduce((a, b) => a + b + PAD * 2, 0);
		const h = ups.reduce((a, b, i) => a + b + downs[i]! + PAD * 1.4, 0);
		const up = h / 2 + AXIS;
		let y = -up;
		cells.forEach((cs, i) => {
			pieces.push({ line: [0, y, w, y], w: LINE * 0.7 });
			let x = 0;
			cs.forEach((b, c) => {
				pieces.push(...moved(b, x + PAD, y + PAD * 0.7 + ups[i]!));
				x += widths[c]! + PAD * 2;
			});
			y += ups[i]! + downs[i]! + PAD * 1.4;
		});
		let x = 0;
		for (const c of [...widths, 0]) {
			pieces.push({ line: [x, -up, x, y], w: LINE * 0.7 });
			x += c + PAD * 2;
		}
		pieces.push({ line: [0, y, w, y], w: LINE * 0.7 });
		return { w, up: up + 0.03, down: y + 0.03, pieces };
	}
}

/** What the bracket at `i` of a row holds, up to the one that closes (or opened) it. */
function span(c: readonly MathNode[], i: number): MathNode[] | null {
	const sign = (n: MathNode) => shownAs(n.k === "sym" ? n.t : n.k === "scr" && n.b.k === "sym" ? n.b.t : "");
	const s = sign(c[i]!);
	const bar = OPENS.has(s) && CLOSES.has(s);
	if (bar) {
		const all = c.flatMap((n, j) => (sign(n) === s ? [j] : []));
		const k = all.indexOf(i);
		const other = all[k % 2 ? k - 1 : k + 1];
		return other === undefined ? null : c.slice(Math.min(i, other) + 1, Math.max(i, other));
	}
	const dir = OPENS.has(s) ? 1 : -1;
	let depth = 0;
	for (let j = i; j >= 0 && j < c.length; j += dir) {
		const v = sign(c[j]!);
		if (OPENS.has(v) && !CLOSES.has(v)) depth += dir;
		else if (CLOSES.has(v) && !OPENS.has(v)) depth -= dir;
		if (!depth) return dir > 0 ? c.slice(i + 1, j) : c.slice(j + 1, i);
	}
	return null;
}

/** How a formula reads on one line, for the search. */
export function plainMath(n: MathNode): string {
	const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
	const wrap = (m: MathNode) => (m.k === "row" && m.c.length > 1 ? `(${plainMath(m)})` : plainMath(m));
	switch (n.k) {
		case "row":
			return n.c.map(plainMath).join("");
		case "sym":
			return n.up ? n.t : shownAs(n.t);
		case "frac":
			return `${wrap(n.n)}/${wrap(n.d)}`;
		case "sqrt":
			return `√${wrap(n.b)}`;
		case "scr": {
			const up = n.sup && plainMath(n.sup);
			return `${wrap(n.b)}${n.sub ? wrap(n.sub) : ""}${up ? (/^\d+$/.test(up) ? [...up].map((d) => SUP[d]).join("") : `^${wrap(n.sup!)}`) : ""}`;
		}
		case "acc":
			return plainMath(n.b);
		case "mat":
			return `${shownAs(n.l)}${n.rows.map((r) => r.map(plainMath).join(" ")).join("; ")}${shownAs(n.r)}`;
	}
}
