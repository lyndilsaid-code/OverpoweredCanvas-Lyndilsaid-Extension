/**
 * Neat handwriting on a canvas: the lassoed strokes straightened and aligned in the person's own
 * hand, or shown as typed words in a font, each word where it was written; and back again. By the
 * lasso, or by itself a moment after writing.
 */
import { Menu, Modal, Notice, Setting, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { OpcNode, Stroke, TypedWords } from "../../data/schema";
import type { Translate } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { addSubmenu } from "../../ui/submenu";
import { inkHost } from "../drawing/api";
import { absolutePoints, carrierFrameIn, makeStroke, refitCarrier, shiftStroke, type Frame } from "../drawing/carriers";
import { BASE, boxPts, loadTypedFonts, neaten, TYPED_FONTS, typedBox, typedMath, typedSvg, typedWidth, unneat, writtenBehind } from "../drawing/typed";
import { canvasDirection, mutate, randomId } from "../shared";
import { parseMath, plainMath, toLatex, type MathNode } from "../../geometry/math";
import { keyOf, rows } from "./lines";
import { cellsOf, cellText, isMath, nearTo, readMath, tableNode } from "./math-ink";
import { alignLines, fontSize, neatLines, place, readWords, wordsOf, type Align, type Mark, type NeatLine } from "./neat";

export interface NeatSettings {
	/** What happens to new handwriting by itself. */
	auto: "off" | "neat" | "text";
	font: string;
	bold: boolean;
	/** Two taps of a finger on handwriting turn it into typed words. */
	tap: boolean;
}

/** One stroke and where it is. */
interface Item extends Mark {
	node: CanvasNodeLike;
	/** The carrier's place, in the units of its frame. */
	frame: Frame;
	stroke: Stroke;
	/** Strokes of different places (pages, depths of zoom) never make a line together. */
	where: string;
}

/** Strokes to take the place of others: carrier → stroke id → what is there instead. */
type Change = Map<CanvasNodeLike, Map<string, Stroke[]>>;

const RTL = /[\u0590-\u08ff]/;
/** Writing rests this long (ms) before it is made neat by itself. */
const REST = 1800;

export interface NeatHost {
	ctx: ModuleContext<object>;
	settings(): NeatSettings;
	update(patch: Partial<NeatSettings>): void;
	/** Whether something here reads handwriting. */
	reads(): boolean;
	/** What lines of handwriting say, by the ids of their strokes; a line nobody can read is left out. */
	read(canvas: CanvasLike, ids: ReadonlySet<string>): Promise<ReadonlyMap<string, string>>;
}

export function makeNeat(host: NeatHost) {
	const { ctx } = host;
	const t = ctx.t;

	const inkOf = (canvas: CanvasLike) => [...canvas.nodes.values()].filter((n) => ctx.data.node(n).get().kind === "ink" && !ctx.data.node(n).get().locked);
	const itemOf = (node: CanvasNodeLike, extra: OpcNode, frame: Frame, stroke: Stroke): Item => {
		const k = frame.s ?? 1;
		const item: Item = { id: stroke.id, node, frame, stroke, where: `${extra.page ?? ""}|${extra.inkFrame ?? ""}|${extra.innerOf ?? ""}`, xy: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
		for (let i = 0; i + 1 < stroke.pts.length; i += 3) {
			const x = frame.x + stroke.pts[i]! * k;
			const y = frame.y + stroke.pts[i + 1]! * k;
			item.xy.push(x, y);
			item.x0 = Math.min(item.x0, x);
			item.x1 = Math.max(item.x1, x);
			item.y0 = Math.min(item.y0, y);
			item.y1 = Math.max(item.y1, y);
		}
		return item;
	};
	const itemsOf = (canvas: CanvasLike, ids?: ReadonlySet<string>): Item[] =>
		inkOf(canvas).flatMap((node) => {
			const extra = ctx.data.node(node).get();
			const mine = (extra.strokes ?? []).filter((s) => !s.locked && s.tool !== "highlighter" && s.pts.length >= 3 && (!ids || ids.has(s.id)));
			if (!mine.length) return [];
			const frame = carrierFrameIn(node, extra, extra.inkFrame ?? "");
			return mine.map((s) => itemOf(node, extra, frame, s));
		});
	/** Lines of writing, top to bottom, each place by itself. */
	const linesOf = (items: readonly Item[]): Item[][] => {
		const places = new Map<string, Item[]>();
		for (const i of items) (places.get(i.where) ?? places.set(i.where, []).get(i.where)!).push(i);
		return [...places.values()].flatMap((list) => (rows(list) as Item[][]).sort((a, b) => Math.min(...a.map((m) => m.y0)) - Math.min(...b.map((m) => m.y0))));
	};
	const groups = <T,>(list: readonly T[], key: (v: T) => string): T[][] => {
		const out = new Map<string, T[]>();
		for (const v of list) (out.get(key(v)) ?? out.set(key(v), []).get(key(v))!).push(v);
		return [...out.values()];
	};

	/** One undo step. */
	const apply = (canvas: CanvasLike, change: Change): boolean => {
		if (!change.size) return false;
		const ok = mutate(ctx, canvas, () => {
			for (const [node, by] of change) {
				const extra = ctx.data.node(node).get();
				const next = (extra.strokes ?? []).flatMap((s) => by.get(s.id) ?? [s]);
				const fit = refitCarrier(node, extra, next);
				if (!fit) {
					canvas.removeNode(node);
					continue;
				}
				const b = fit.box;
				if (b.x !== node.x || b.y !== node.y || b.width !== node.width || b.height !== node.height) node.moveAndResize(b);
				ctx.data.node(node).set({ strokes: fit.strokes, ...fit.extra });
			}
		});
		// What a Boox's own ink shows is no longer what is on the page.
		if (ok) inkHost.onShape?.();
		return ok;
	};
	const put = (change: Change, item: Item, strokes: Stroke[]) => (change.get(item.node) ?? change.set(item.node, new Map()).get(item.node)!).set(item.id, strokes);

	// ---- own hand, neat

	const neat = (canvas: CanvasLike, items: readonly Item[], lines = true): number => {
		const change: Change = new Map();
		const rtl = canvasDirection(canvas) === "rtl";
		let count = 0;
		for (const same of groups(linesOf(items.filter((i) => !i.stroke.typed)), (l) => l[0]!.where))
			for (const line of neatLines(same.map((l) => wordsOf(l).map((marks) => ({ marks }))), { rtl, lines })) {
				count++;
				for (const { word, move } of line.words)
					for (const mark of word.marks as Item[]) {
						const k = mark.frame.s ?? 1;
						const [x, y] = place(move, mark.xy[0]!, mark.xy[1]!);
						put(change, mark, [neaten(mark.stroke, move.turn, move.k, [(x - mark.xy[0]!) / k, (y - mark.xy[1]!) / k])]);
					}
			}
		return apply(canvas, change) ? count : 0;
	};

	// ---- typed words

	/** Strokes as another carrier keeps them. */
	const into = (item: Item, home: Frame): Stroke => {
		const k = (item.frame.s ?? 1) / (home.s ?? 1);
		if (item.frame === home) return item.stroke;
		const s = item.stroke;
		return { ...makeStroke(s.id, absolutePoints(s, item.frame), home, s), size: s.size * k, ...(s.opacity !== undefined ? { opacity: s.opacity } : {}), ...(s.grain ? { grain: s.grain * k } : {}) };
	};
	const typedStroke = (text: string, look: { font: string; bold: boolean }, box: { x: number; base: number; em: number; w: number }, of: Item[], math = false): { home: Item; stroke: Stroke } => {
		// The carrier that keeps the finest detail.
		const home = of.reduce((a, b) => ((b.frame.s ?? 1) < (a.frame.s ?? 1) ? b : a));
		const f = home.frame;
		const k = f.s ?? 1;
		const top = box.base - box.em * BASE;
		const pts = boxPts({ x0: (box.x - f.x) / k, y0: (top - f.y) / k, x1: (box.x + box.w - f.x) / k, y1: (top + box.em - f.y) / k });
		const first = of[0]!.stroke;
		const was = of.map((i) => into(i, f));
		const stroke: Stroke = { id: randomId(8), tool: "pen", color: first.color, size: home.stroke.size, pts, typed: { text, font: look.font, ...(look.bold ? { bold: true } : {}), ...(math ? { math } : {}), at: [pts[0]!, pts[1]!, pts[3]!, pts[7]!], was } };
		return { home, stroke };
	};

	/** Typed words beside a new line, whose size and height it takes. */
	const beside = (typed: readonly Item[], line: NeatLine, where: string): { em: number; base: number } | null => {
		const x0 = Math.min(...line.words.map((w) => w.x0));
		const x1 = Math.max(...line.words.map((w) => w.x1));
		let best: { em: number; base: number; d: number } | null = null;
		for (const i of typed) {
			if (i.where !== where || i.stroke.typed?.math) continue;
			const em = i.y1 - i.y0;
			const base = i.y0 + em * BASE;
			const d = Math.max(0, x0 - i.x1, i.x0 - x1);
			if (Math.abs(base - line.base) < em * 0.45 && d < em * 4 && (!best || d < best.d)) best = { em, base, d };
		}
		return best;
	};

	/** Shows lines as typed words. `said`: what each line says; the ones without words stay as they are. */
	const type = (canvas: CanvasLike, lines: readonly Item[][], said: ReadonlyMap<string, string>, look: { font: string; bold: boolean }, sure = true): number => {
		const change: Change = new Map();
		const typed = itemsOf(canvas).filter((i) => i.stroke.typed);
		let count = 0;
		for (const same of groups(lines, (l) => l[0]!.where)) {
			const known = same.flatMap((l) => {
				const text = said.get(keyOf(l.map((m) => m.id)))?.trim();
				if (!text) return [];
				const words = readWords(l, text);
				// Written from the right: the first word is the last one from the left.
				if (RTL.test(text)) words.map((w) => w.text).reverse().forEach((v, i) => (words[i]!.text = v));
				return [{ text, words, line: neatLines([words], { lines: false })[0]! }];
			});
			if (!known.length) continue;
			const sizes = known.map((k) => fontSize(k.line, k.text)).sort((a, b) => a - b);
			const usual = sizes[sizes.length >> 1]!;
			const inStep = neatLines(known.map((k) => k.words), { rtl: known.every((k) => RTL.test(k.text)) });
			known.forEach((k, n) => {
				const line = inStep[n]!;
				const own = fontSize(line, k.text);
				const near = beside(typed, line, same[0]![0]!.where);
				const em = near?.em ?? (own < usual * 1.4 && own > usual / 1.4 ? usual : own);
				const base = near?.base ?? line.base;
				const rtl = RTL.test(k.text);
				const widths = line.words.map((w) => typedWidth(w.word.text ?? "", look.font, look.bold) * em);
				const wrote = line.words[line.words.length - 1]!.x1 - line.words[0]!.x0;
				// By itself, a drawing that was "read" stays a drawing.
				const ratio = widths.reduce((a, b) => a + b, 0) / Math.max(1e-300, wrote);
				if (!sure && (ratio < 0.2 || ratio > 2.2)) return;
				let edge = rtl ? Infinity : -Infinity;
				const order = line.words.map((_, i) => i);
				if (rtl) order.reverse();
				for (const i of order) {
					const w = line.words[i]!;
					const width = widths[i]!;
					const x = rtl ? Math.min(w.x1, edge - em * 0.24) - width : Math.max(w.x0, edge + em * 0.24);
					edge = rtl ? x : x + width;
					const marks = w.word.marks as Item[];
					const { home, stroke } = typedStroke(w.word.text ?? "", look, { x, base, em, w: width }, marks);
					for (const m of marks) put(change, m, m === home ? [stroke] : []);
				}
				count++;
			});
		}
		return apply(canvas, change) ? count : 0;
	};

	/** Typed words with another look, or other words: each line keeps its size and place, its words make room. */
	const retype = (canvas: CanvasLike, items: readonly Item[], look: Partial<{ font: string; bold: boolean }>, texts?: ReadonlyMap<string, string>): void => {
		const change: Change = new Map();
		for (const line of linesOf(items.filter((i) => i.stroke.typed))) {
			const rtl = line.some((i) => RTL.test(i.stroke.typed!.text));
			const order = [...line].sort((a, b) => (rtl ? b.x1 - a.x1 : a.x0 - b.x0));
			let edge = rtl ? Infinity : -Infinity;
			for (const i of order) {
				const was = i.stroke.typed!;
				const { bold: _bold, ...rest } = was;
				const bold = look.bold ?? was.bold ?? false;
				const next = { ...rest, text: texts?.get(i.id) || was.text, font: look.font ?? was.font, ...(bold ? { bold: true } : {}) };
				const k = i.frame.s ?? 1;
				if (was.math) {
					put(change, i, [remade(i, next)]);
					continue;
				}
				const em = i.y1 - i.y0;
				const w = typedWidth(next.text, next.font, bold) * em;
				const x = rtl ? Math.min(i.x1, edge - em * 0.24) - w : Math.max(i.x0, edge + em * 0.24);
				edge = rtl ? x : x + w;
				const b = typedBox(i.stroke);
				const box = { ...b, x0: (x - i.frame.x) / k, x1: (x + w - i.frame.x) / k };
				// The handwriting behind keeps its own shape: its box changes as the words' does.
				const [ax, ay, bx, by] = was.at as [number, number, number, number];
				const grow = (box.x1 - box.x0) / Math.max(1e-6, b.x1 - b.x0);
				put(change, i, [{ ...i.stroke, pts: boxPts(box), typed: { ...next, at: [ax, ay, ax + (bx - ax) * grow, by] } }]);
			}
		}
		apply(canvas, change);
	};

	/** A formula with another look or other signs: of the size it had, about its middle line. */
	const remade = (i: Item, next: TypedWords): Stroke => {
		const was = i.stroke.typed!;
		const b = typedBox(i.stroke);
		const [a, m] = [typedMath(was.text, was.font, was.bold), typedMath(next.text, next.font, next.bold)];
		const em = (b.y1 - b.y0) / (a.up + a.down);
		const wide = (b.x1 - b.x0) / Math.max(1e-6, a.w);
		const mid = (b.y0 + b.y1) / 2;
		const box = { x0: b.x0, y0: mid - ((m.up + m.down) * em) / 2, x1: b.x0 + m.w * wide, y1: mid + ((m.up + m.down) * em) / 2 };
		// The handwriting behind stays as large as it is and where it is.
		const [ax, ay, bx, by] = was.at as [number, number, number, number];
		const [kx, ky] = [(bx - ax) / Math.max(1e-6, b.x1 - b.x0), (by - ay) / Math.max(1e-6, b.y1 - b.y0)];
		return { ...i.stroke, pts: boxPts(box), typed: { ...next, at: [ax, ay + (box.y0 - b.y0) * ky, ax + (box.x1 - box.x0) * kx, ay + (box.y1 - b.y0) * ky] } };
	};

	/** Strokes in the order they were written, as the formula's reader wants them. */
	const flat = (items: readonly Item[]) => items.map((i) => i.xy);
	/** Shows strokes as a formula or a table, as large as they were written. */
	const typeMath = (canvas: CanvasLike, items: readonly Item[], text: string, look: { font: string; bold: boolean }): boolean => {
		const ink = items.filter((i) => !i.stroke.typed);
		if (!ink.length || !text.trim()) return false;
		const [x0, y0, x1, y1] = [Math.min(...ink.map((i) => i.x0)), Math.min(...ink.map((i) => i.y0)), Math.max(...ink.map((i) => i.x1)), Math.max(...ink.map((i) => i.y1))];
		const m = typedMath(text, look.font, look.bold);
		const em = Math.min((y1 - y0) / (m.up + m.down), ((x1 - x0) / Math.max(1e-6, m.w)) * 1.15) || (x1 - x0) / Math.max(1e-6, m.w);
		const h = em * (m.up + m.down);
		const { home, stroke } = typedStroke(text, look, { x: x0, base: (y0 + y1) / 2 - h / 2 + h * BASE, em: h, w: em * m.w }, [...ink], true);
		const change: Change = new Map();
		for (const i of ink) put(change, i, i === home ? [stroke] : []);
		return apply(canvas, change);
	};
	/** Strokes of one place: the one with the most of them. */
	const onePlace = (items: readonly Item[]): Item[] => groups(items.filter((i) => !i.stroke.typed), (i) => i.where).sort((a, b) => b.length - a.length)[0] ?? [];

	const toFormula = async (canvas: CanvasLike, ids: ReadonlySet<string>): Promise<void> => {
		const { font, bold } = host.settings();
		await loadTypedFonts(canvas.wrapperEl.ownerDocument);
		const items = onePlace(itemsOf(canvas, ids));
		const m = readMath(flat(items));
		if (!m || !typeMath(canvas, items, toLatex(m.node), { font, bold })) new Notice(t("inkWords.neat.nothing"));
	};

	/** What a cell says: as words where something reads them, else as signs. */
	const cellOf = async (canvas: CanvasLike, items: readonly Item[]): Promise<string | MathNode> => {
		if (!items.length) return "";
		const said = [...(await host.read(canvas, new Set(items.map((i) => i.id))).catch(() => new Map<string, string>())).values()].join(" ").trim();
		const m = readMath(flat(items));
		if (m && isMath(m, said)) return m.node;
		return said || (m ? plainMath(m.node) : "");
	};
	const toTable = async (canvas: CanvasLike, ids: ReadonlySet<string>): Promise<boolean> => {
		const { font, bold } = host.settings();
		const items = onePlace(itemsOf(canvas, ids));
		const cells = cellsOf(flat(items));
		if (!cells) return false;
		const node: (string | MathNode)[][] = [];
		for (const r of cells) {
			const row: (string | MathNode)[] = [];
			for (const c of r) row.push(await cellOf(canvas, c.map((n) => items[n]!)));
			node.push(row);
		}
		await loadTypedFonts(canvas.wrapperEl.ownerDocument);
		// The canvas may have changed while it was read.
		const now = itemsOf(canvas, new Set(items.map((i) => i.id)));
		return now.length === items.length && typeMath(canvas, now, toLatex(tableNode(node)), { font, bold });
	};

	const back = (canvas: CanvasLike, items: readonly Item[]): void => {
		const change: Change = new Map();
		const typed = items.filter((i) => i.stroke.typed);
		// Typed words first; the strokes behind them may be neat ones: once more for those.
		if (typed.length) for (const i of typed) put(change, i, writtenBehind(i.stroke));
		else for (const i of items) if (i.stroke.neat) put(change, i, [unneat(i.stroke)]);
		apply(canvas, change);
	};

	const align = (canvas: CanvasLike, items: readonly Item[], how: Align): void => {
		const change: Change = new Map();
		const rtl = canvasDirection(canvas) === "rtl";
		const real: Align = rtl && how !== "center" && how !== "even" ? (how === "start" ? "end" : "start") : how;
		for (const same of groups(linesOf(items), (l) => l[0]!.where)) {
			const boxes = same.map((l) => ({ x0: Math.min(...l.map((m) => m.x0)), y0: Math.min(...l.map((m) => m.y0)), x1: Math.max(...l.map((m) => m.x1)), y1: Math.max(...l.map((m) => m.y1)) }));
			alignLines(boxes, real).forEach((d, n) => {
				if (!d.dx && !d.dy) return;
				for (const i of same[n]!) put(change, i, [shiftStroke(i.stroke, d.dx / (i.frame.s ?? 1), d.dy / (i.frame.s ?? 1))]);
			});
		}
		apply(canvas, change);
	};

	// ---- by the lasso

	/** `ask`: for the lines nobody could read, the person says what they are; else they stay as they are. */
	const toText = async (canvas: CanvasLike, ids: ReadonlySet<string>, ask = true): Promise<void> => {
		const { font, bold } = host.settings();
		await loadTypedFonts(canvas.wrapperEl.ownerDocument);
		const items = itemsOf(canvas, ids);
		const lines = linesOf(items.filter((i) => !i.stroke.typed));
		if (!lines.length) return retype(canvas, items, { font, bold });
		const raw = new Set(lines.flatMap((l) => l.map((i) => i.id)));
		const said = new Map(await host.read(canvas, raw).catch(() => new Map<string, string>()));
		const missing = lines.filter((l) => !said.get(keyOf(l.map((i) => i.id)))?.trim());
		const go = () => {
			// The canvas may have changed while it was read: what is there now.
			const now = linesOf(itemsOf(canvas, raw).filter((i) => !i.stroke.typed));
			if (!type(canvas, now, said, { font, bold })) new Notice(t("inkWords.neat.nothing"));
		};
		if (!missing.length || !ask) return go();
		new LinesModal(ctx.app, t, t("inkWords.neat.ask"), lines.map((l) => said.get(keyOf(l.map((i) => i.id))) ?? ""), (texts) => {
			lines.forEach((l, i) => said.set(keyOf(l.map((m) => m.id)), texts[i] ?? ""));
			go();
		}).open();
	};

	/** The lines written together with a stroke: its own, and the ones close above and below. */
	const blockOf = (canvas: CanvasLike, id: string): Item[] => {
		const all = itemsOf(canvas);
		const one = all.find((i) => i.id === id);
		if (!one) return [];
		const typed = !!one.stroke.typed;
		const lines = linesOf(all.filter((i) => i.where === one.where && !!i.stroke.typed === typed)).map((l) => ({ l, x0: Math.min(...l.map((m) => m.x0)), y0: Math.min(...l.map((m) => m.y0)), x1: Math.max(...l.map((m) => m.x1)), y1: Math.max(...l.map((m) => m.y1)) }));
		const block = lines.filter((l) => l.l.includes(one));
		for (let n = 0; n < block.length; n++) {
			const a = block[n]!;
			for (const b of lines) {
				if (block.includes(b)) continue;
				const gap = Math.max(a.y0 - b.y1, b.y0 - a.y1);
				const [low, high] = [a.y1 - a.y0, b.y1 - b.y0].sort((p, q) => p - q) as [number, number];
				if (gap < low * 1.1 && high < low * 2.5 && a.x0 < b.x1 && b.x0 < a.x1) block.push(b);
			}
		}
		return block.flatMap((b) => b.l);
	};
	const tapped = (canvas: CanvasLike, id: string, at: { x: number; y: number }): boolean => {
		if (!host.settings().tap || canvas.readonly) return false;
		const block = blockOf(canvas, id);
		if (!block.length) return false;
		const ids = new Set(block.map((i) => i.id));
		if (block[0]!.stroke.typed || !host.reads()) menu(canvas, ids, at);
		else void read(canvas, id, ids);
		return true;
	};

	/** What was tapped twice: a formula becomes a formula, anything else words. */
	const read = async (canvas: CanvasLike, id: string, ids: ReadonlySet<string>): Promise<void> => {
		// A formula is not made of lines: what stands close to the tapped stroke, on every side.
		const all = itemsOf(canvas).filter((i) => !i.stroke.typed);
		const one = all.find((i) => i.id === id);
		const near = one ? all.filter((i) => i.where === one.where) : [];
		const items = nearTo(near, near.indexOf(one!)).map((n) => near[n]!);
		const m = items.length && items.length <= 120 ? readMath(flat(items)) : null;
		// Only what may be one is read as words first: reading takes a moment.
		if (m && isMath(m)) {
			const said = [...(await host.read(canvas, new Set(items.map((i) => i.id))).catch(() => new Map<string, string>())).values()].join(" ");
			if (isMath(m, said)) return toFormula(canvas, new Set(items.map((i) => i.id)));
		}
		return toText(canvas, ids, false);
	};

	const correct = (canvas: CanvasLike, ids: ReadonlySet<string>): void => {
		const [math, words] = [itemsOf(canvas, ids).filter((i) => i.stroke.typed?.math), itemsOf(canvas, ids).filter((i) => i.stroke.typed && !i.stroke.typed.math)];
		if (math.length && !words.length) {
			const one = math[0]!;
			const node = parseMath(one.stroke.typed!.text);
			const save = (text: string) => {
				const now = itemsOf(canvas, new Set([one.id]));
				if (text.trim()) retype(canvas, now, {}, new Map([[one.id, text.trim()]]));
			};
			if (node.k === "mat" && node.ruled) {
				// A cell with a formula in it is shown as it is typed, between dollar signs.
				const show = (c: MathNode) => cellText(c) || (c.k === "sym" ? "" : `$${toLatex(c)}$`);
				new LinesModal(ctx.app, t, t("inkWords.table.correct"), node.rows.map((r) => r.map(show).join(" | ")), (texts) => {
					const cells = texts.map((l) => l.split("|").map((c) => (/^\s*\$.*\$\s*$/.test(c) ? parseMath(c.trim().slice(1, -1)) : c.trim())));
					const cols = Math.max(...cells.map((r) => r.length));
					save(toLatex(tableNode(cells.map((r) => Array.from({ length: cols }, (_, n) => r[n] ?? "")))));
				}).open();
			} else new FormulaModal(ctx.app, t, one.stroke, save).open();
			return;
		}
		const lines = linesOf(words).map((l) => {
			const rtl = l.some((i) => RTL.test(i.stroke.typed!.text));
			return [...l].sort((a, b) => (rtl ? b.x1 - a.x1 : a.x0 - b.x0));
		});
		new LinesModal(ctx.app, t, t("inkWords.neat.correct"), lines.map((l) => l.map((i) => i.stroke.typed!.text).join(" ")), (texts) => {
			const by = new Map<string, string>();
			lines.forEach((l, n) => {
				const words = (texts[n] ?? "").split(/\s+/).filter(Boolean);
				if (!words.length) return;
				// Each word keeps its place; what is too much goes with the last one.
				l.forEach((i, w) => by.set(i.id, w < l.length - 1 ? (words[w] ?? "\u200b") : words.slice(w).join(" ") || "\u200b"));
			});
			retype(canvas, itemsOf(canvas, ids), {}, by);
		}).open();
	};

	const menu = (canvas: CanvasLike, ids: ReadonlySet<string>, at: { x: number; y: number }, done?: () => void): void => {
		if (canvas.readonly) return;
		const items = itemsOf(canvas, ids);
		if (!items.length) return void new Notice(t("inkWords.neat.nothing"));
		const typed = items.some((i) => i.stroke.typed);
		const { font, bold, auto, tap } = host.settings();
		const m = new Menu();
		const run = (f: () => void | Promise<void>) => () => {
			void Promise.resolve(f()).then(() => done?.());
		};
		if (items.some((i) => !i.stroke.typed)) {
			m.addItem((i) => i.setTitle(t("inkWords.neat.neat")).setIcon("sparkles").onClick(run(() => void (neat(canvas, itemsOf(canvas, ids)) || new Notice(t("inkWords.neat.nothing"))))));
			m.addItem((i) => i.setTitle(t("inkWords.neat.text")).setIcon("type").onClick(run(() => toText(canvas, ids))));
			m.addItem((i) => i.setTitle(t("inkWords.math.make")).setIcon("sigma").onClick(run(() => toFormula(canvas, ids))));
			m.addItem((i) =>
				i
					.setTitle(t("inkWords.table.make"))
					.setIcon("table")
					.onClick(run(async () => void ((await toTable(canvas, ids)) || new Notice(t("inkWords.table.none"))))),
			);
		}
		if (typed) m.addItem((i) => i.setTitle(t("inkWords.neat.correct")).setIcon("pencil").onClick(run(() => correct(canvas, ids))));
		if (typed || items.some((i) => i.stroke.neat)) m.addItem((i) => i.setTitle(t("inkWords.neat.back")).setIcon("undo-2").onClick(run(() => back(canvas, itemsOf(canvas, ids)))));
		const look = (patch: Partial<NeatSettings>) => {
			host.update(patch);
			if (typed) void loadTypedFonts(canvas.wrapperEl.ownerDocument).then(() => retype(canvas, itemsOf(canvas, ids), patch)).then(() => done?.());
		};
		addSubmenu(m, t("inkWords.neat.font"), "case-sensitive", (s) => {
			for (const f of TYPED_FONTS) s.addItem((i) => i.setTitle(t(`inkWords.font.${f.id}` as "inkWords.font.hand")).setChecked(font === f.id).onClick(() => look({ font: f.id })));
			s.addItem((i) =>
				i
					.setTitle(TYPED_FONTS.some((f) => f.id === font) ? t("inkWords.font.own") : font)
					.setChecked(!TYPED_FONTS.some((f) => f.id === font))
					.onClick(() => new LinesModal(ctx.app, t, t("inkWords.font.own.ask"), [TYPED_FONTS.some((f) => f.id === font) ? "" : font], ([name]) => name?.trim() && look({ font: name.trim().slice(0, 80) })).open()),
			);
			s.addSeparator();
			s.addItem((i) => i.setTitle(t("inkWords.font.bold")).setChecked(bold).onClick(() => look({ bold: !bold })));
		}, canvas.wrapperEl.ownerDocument);
		m.addSeparator();
		const ways: [Align, string, string][] = [
			["start", "align-left", "inkWords.align.start"],
			["center", "align-center", "inkWords.align.center"],
			["end", "align-right", "inkWords.align.end"],
			["even", "align-vertical-space-around", "inkWords.align.even"],
		];
		addSubmenu(m, t("inkWords.align"), "align-left", (s) => {
			for (const [how, icon, key] of ways) s.addItem((i) => i.setTitle(t(key as "inkWords.align.start")).setIcon(icon).onClick(run(() => align(canvas, itemsOf(canvas, ids), how))));
		}, canvas.wrapperEl.ownerDocument);
		m.addSeparator();
		addSubmenu(m, t("inkWords.neat.auto"), "timer", (s) => {
			for (const way of ["off", "neat", "text"] as const) s.addItem((i) => i.setTitle(t(`inkWords.neat.auto.${way}` as "inkWords.neat.auto.off")).setChecked(auto === way).onClick(() => host.update({ auto: way })));
			s.addSeparator();
			s.addItem((i) => i.setTitle(t("inkWords.neat.tap")).setChecked(tap).onClick(() => host.update({ tap: !tap })));
		}, canvas.wrapperEl.ownerDocument);
		m.showAtPosition(at);
	};

	// ---- by itself, a moment after writing

	const waiting = new Map<CanvasLike, { ids: Set<string>; timer: number }>();
	let touched = 0;
	for (const type of ["pointerdown", "pointermove"] as const) ctx.registerDomEvent(window, type, (e) => void ((e as PointerEvent).buttons && (touched = performance.now())), { capture: true, passive: true });
	const later = (canvas: CanvasLike, ids: Set<string>) => {
		window.clearTimeout(waiting.get(canvas)?.timer);
		waiting.set(canvas, { ids, timer: window.setTimeout(() => void now(canvas), REST) });
	};
	const now = async (canvas: CanvasLike): Promise<void> => {
		const entry = waiting.get(canvas);
		const { auto, font, bold } = host.settings();
		if (!entry) return;
		if (performance.now() - touched < REST - 100) return later(canvas, entry.ids);
		waiting.delete(canvas);
		if (auto === "off" || canvas.readonly) return;
		const fresh = itemsOf(canvas, entry.ids).filter((i) => !i.stroke.typed);
		if (!fresh.length) return;
		if (auto === "neat") {
			// With what was written before on the same lines.
			const tall = Math.max(...fresh.map((i) => i.y1 - i.y0));
			const [y0, y1] = [Math.min(...fresh.map((i) => i.y0)) - tall, Math.max(...fresh.map((i) => i.y1)) + tall];
			const around = linesOf(itemsOf(canvas).filter((i) => !i.stroke.typed && i.where === fresh[0]!.where && i.y1 > y0 && i.y0 < y1));
			const touchedLines = around.filter((l) => l.length > 1 && l.some((i) => entry.ids.has(i.id)));
			if (touchedLines.length) neat(canvas, touchedLines.flat());
			return;
		}
		await loadTypedFonts(canvas.wrapperEl.ownerDocument);
		const said = await host.read(canvas, new Set(fresh.map((i) => i.id))).catch(() => null);
		if (!said?.size) return;
		// Written on meanwhile: its turn comes with the rest.
		if (waiting.has(canvas) || performance.now() - touched < 300) {
			const more = waiting.get(canvas)?.ids ?? new Set<string>();
			entry.ids.forEach((id) => more.add(id));
			return later(canvas, more);
		}
		type(canvas, linesOf(itemsOf(canvas, entry.ids).filter((i) => !i.stroke.typed)), said, { font, bold }, false);
	};
	const added = (canvas: CanvasLike, _carrier: CanvasNodeLike, id: string) => {
		if (host.settings().auto === "off") return;
		const ids = waiting.get(canvas)?.ids ?? new Set<string>();
		ids.add(id);
		later(canvas, ids);
	};
	ctx.registerEvent(ctx.app.workspace.on("overpowered-canvas:stroke-added" as "quit", added as never));
	ctx.register(() => {
		for (const w of waiting.values()) window.clearTimeout(w.timer);
		waiting.clear();
	});

	return {
		menu,
		tapped,
		neat: (canvas: CanvasLike, ids: ReadonlySet<string>) => neat(canvas, itemsOf(canvas, ids)),
		toText,
		toFormula,
		toTable,
		back: (canvas: CanvasLike, ids: ReadonlySet<string>) => back(canvas, itemsOf(canvas, ids)),
		/** Every stroke of handwriting of a canvas (on the page shown, when one is given). */
		all: (canvas: CanvasLike, page = "") => new Set(itemsOf(canvas).filter((i) => i.where.startsWith(`${page}|`)).map((i) => i.id)),
		type: (canvas: CanvasLike, ids: ReadonlySet<string>, texts: readonly string[], look: { font: string; bold: boolean } = host.settings()) => {
			const lines = linesOf(itemsOf(canvas, ids).filter((i) => !i.stroke.typed));
			return type(canvas, lines, new Map(lines.map((l, i) => [keyOf(l.map((m) => m.id)), texts[i] ?? ""])), look);
		},
	};
}

/** A formula as it is typed, and under it as it looks. */
class FormulaModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly stroke: Stroke,
		private readonly done: (text: string) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setTitle(this.t("inkWords.math.correct"));
		const field = this.contentEl.createEl("textarea", { cls: "opc-math-field", attr: { rows: "2", dir: "ltr", spellcheck: "false", autocapitalize: "off", autocomplete: "off", "aria-label": this.t("inkWords.math.correct") } });
		field.value = this.stroke.typed!.text;
		const look = this.contentEl.createDiv({ cls: "opc-math-look" });
		const draw = () => {
			const typed = { ...this.stroke.typed!, text: field.value.trim() || " " };
			const m = typedMath(typed.text, typed.font, typed.bold);
			const [w, h] = [m.w * 40 + 8, (m.up + m.down) * 40 + 8];
			look.empty();
			const svg = look.createSvg("svg", { attr: { viewBox: `0 0 ${w} ${h}`, width: String(w), height: String(h) } });
			svg.appendChild(typedSvg(svg.ownerDocument, { ...this.stroke, color: "currentColor", pts: boxPts({ x0: 4, y0: 4, x1: w - 4, y1: h - 4 }), typed }));
		};
		field.addEventListener("input", draw);
		draw();
		this.contentEl.createDiv({ cls: "setting-item-description", text: this.t("inkWords.math.help") });
		new Setting(this.contentEl).addButton((b) =>
			b
				.setButtonText(this.t("infinitePaper.marks.ok"))
				.setCta()
				.onClick(() => {
					this.close();
					this.done(field.value);
				}),
		);
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}

/** What each line says, one line of text for each. */
class LinesModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly title: string,
		private readonly start: string[],
		private readonly done: (texts: string[]) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setTitle(this.title);
		const box = this.contentEl.createDiv({ cls: "opc-words-lines" });
		const fields = this.start.map((text, i) => {
			const f = box.createEl("input", { type: "text", attr: { dir: "auto", "aria-label": `${this.title} ${i + 1}` } });
			f.value = text;
			f.addEventListener("keydown", (e) => {
				if (e.key !== "Enter" || e.isComposing) return;
				e.preventDefault();
				if (fields[i + 1]) fields[i + 1]!.focus();
				else save();
			});
			return f;
		});
		const save = () => {
			this.close();
			this.done(fields.map((f) => f.value));
		};
		new Setting(this.contentEl).addButton((b) => b.setButtonText(this.t("infinitePaper.marks.ok")).setCta().onClick(save));
		window.setTimeout(() => (fields.find((f) => !f.value) ?? fields[0])?.focus(), 0);
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}
