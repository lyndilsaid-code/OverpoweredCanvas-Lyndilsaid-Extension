/**
 * Enhanced Markdown, phase 5: a converted part drawn on its sheet. Each block of the part is a box
 * drawn by Obsidian's own Markdown renderer (links work, text stays sharp at every zoom), measured,
 * then laid out by convert.ts; the lines between boxes are one SVG under them. Tables and grids are
 * HTML tables and nested boxes. Every box knows its block (data-index), so a tap on it selects that
 * block and its line tools edit the note's line.
 */
import { setIcon, type Component } from "obsidian";
import type { MdBlock } from "./blocks";
import { layoutPart } from "./convert-table";
import { capAt, endMark, isReference, startsAnew } from "./paragraph";
import { BOX_KINDS, allNodes, boxMarkdown, cellKey, convTree, familyColors, layoutConv, mermaidOf, motherTree, pruneTree, shrinkAt, tableRows, type Conv, type ConvDrawing, type ConvKind, type ConvNode, type ConvStyle } from "./convert";

export interface ConvRenderHost {
	render(markdown: string, el: HTMLElement, owner: Component): Promise<void>;
	component(): Component;
}

const SVG = "http://www.w3.org/2000/svg";

export class ConvView {
	readonly el: HTMLElement;
	/** The part at its own size (scaled to fit the page by the surface). */
	readonly inner: HTMLElement;
	readonly icon: HTMLElement;
	/** Each block's box. */
	readonly nodes = new Map<number, HTMLElement>();
	private owners: Component[] = [];
	key = "";
	width = 0;
	height = 0;
	scale = 1;
	/** How far it is slid left (a part past the page's edge, while the page fits the screen), px. */
	side = 0;
	tree: ConvNode | null = null;
	drawing: ConvDrawing | null = null;
	/** Boxes whose sub-outline goes on outside the part (session 6), and each block taken out with the box it hangs from. */
	cuts: number[] = [];
	rest = new Map<number, number>();
	/** Zoom grid (session 12b): the sub-grid buttons drawn (their box's block in data-zg). */
	pins: HTMLElement[] = [];

	constructor(
		public conv: Conv,
		parent: HTMLElement,
	) {
		this.el = parent.createDiv({ cls: "opc-smd-conv" });
		this.inner = this.el.createDiv({ cls: "opc-smd-conv-inner" });
		this.icon = this.el.createDiv({ cls: "opc-smd-conv-icon clickable-icon" });
	}

	destroy(): void {
		for (const o of this.owners) o.unload();
		this.owners = [];
		this.el.remove();
	}

	/** A line as a sentence: the full stop it misses, its first word's capital (drawn only: the text stays the note's). */
	private sentence(el: HTMLElement, before: string | null): string {
		const doc = el.ownerDocument;
		const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const own: Text[] = [];
		let word: HTMLElement | null = null;
		for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
			if (n.parentElement?.closest(".opc-smd-conv-link")) continue;
			const a = n.parentElement?.closest<HTMLElement>("a");
			// A link to a page before the sentence is passed over; one that is a word of it stays as written.
			if (a && isReference(a.dataset.href ?? a.getAttribute("href") ?? "", a.textContent ?? "")) continue;
			if (a && !own.some((x) => /[\p{L}\p{N}]/u.test(x.data))) word ??= a;
			own.push(n);
		}
		const text = own.map((n) => n.data).join("");
		if (!text.trim()) return before ?? "";
		const first = own.find((n) => /[\p{L}\p{N}]/u.test(n.data));
		const cap = first && !word && startsAnew(before) ? capAt(first.data) : null;
		if (first && cap) {
			const rest = first.splitText(cap[0]);
			rest.splitText(cap[1] - cap[0]);
			const span = doc.createElement("span");
			span.className = "opc-smd-cap";
			rest.replaceWith(span);
			span.appendChild(rest);
		}
		const end = endMark(text);
		if (end) el.dataset.end = end;
		return text + end;
	}

	/** Draws the part (again): blocks [from, to) of the note, in its kind and style. `em`: the note's text size (px). */
	async build(host: ConvRenderHost, blocks: readonly MdBlock[], from: number, to: number, style: ConvStyle, em: number, colors: readonly string[], key: string, avail: number, mother?: number, open: ReadonlySet<number> = new Set()): Promise<void> {
		for (const o of this.owners) o.unload();
		this.owners = [];
		this.nodes.clear();
		this.pins = [];
		this.inner.empty();
		this.key = key;
		const kind = this.conv.kind as ConvKind;
		const size = (em * style.size) / 100;
		this.el.className = `opc-smd-conv is-${kind} is-shape-${style.shape}${style.colors ? ` is-colored is-paint-${style.paint} is-by-${style.by}` : ""}`;
		this.el.dataset.conv = this.conv.id;
		this.el.style.setProperty("--opc-smd-border", `${style.border}px`);
		this.inner.style.fontSize = `${size}px`;
		this.inner.style.width = "";
		this.inner.style.height = "";
		// Levels past the depth, and branches cut on their own, go on after the part (only the view changes).
		const cellOf = (i: number) => this.conv.cells?.[cellKey(blocks, i)];
		// A line's children: they hang from a box of the mother's text (not for the column table: only the children, as columns).
		const whole = mother !== undefined && blocks[mother] && kind !== "columns" && kind !== "para" ? motherTree(convTree(blocks, from, to), mother) : convTree(blocks, from, to);
		// A Mermaid chart shows every line under it, so nothing goes on after it (23 Dec: the lines showed
		// again under the chart, as boxes).
		const pruned = kind === "mermaid" ? { tree: whole, cuts: [] as number[], rest: new Map<number, number>() } : pruneTree(whole, kind === "columns" ? 0 : style.depth, (i) => !!cellOf(i)?.cut);
		const tree = pruned.tree;
		this.tree = tree;
		this.cuts = pruned.cuts;
		this.rest = pruned.rest;
		const cutSet = new Set(pruned.cuts);
		this.drawing = null;
		const base = tree.i < 0 ? 1 : 0;
		const pick = (k: number) => colors[Math.max(0, k) % Math.max(1, colors.length)] ?? "";
		const family = style.by === "family" ? familyColors(tree) : null;
		/** A box's color: its column (level, or the column it is listed in), or its family. */
		const colorOfNode = (n: ConvNode, column?: number) => (family ? pick(family.get(n.i) ?? 0) : pick(column ?? n.depth - base));
		const colorOf = (depth: number) => pick(depth - base);
		/** Deeper levels a little smaller (not in the column table, whose lines are a list). */
		const shrinks = style.shrink && kind !== "columns" && kind !== "zgrid" && kind !== "itable" && kind !== "para";
		const waits: Promise<void>[] = [];
		const box = (parent: HTMLElement, n: ConvNode, cls = "", column?: number) => {
			const b = blocks[n.i]!;
			const el = parent.createDiv({ cls: `opc-smd-conv-node is-${b.kind}${cls}` });
			el.dataset.index = String(n.i);
			el.dataset.depth = String(n.depth - base);
			const own = cellOf(n.i)?.color;
			if (style.colors || own) el.style.setProperty("--opc-smd-color", own ?? colorOfNode(n, column));
			if (own) el.addClass("has-own-color");
			if (shrinks && n.depth - base > 0) el.style.fontSize = `${shrinkAt(n.depth - base)}em`;
			const owner = host.component();
			owner.load();
			this.owners.push(owner);
			const md = boxMarkdown(b);
			const done = host.render(md.trim() ? md : "​", el, owner).catch(() => el.setText(md));
			// Its sub-outline goes on outside the part: a sign after the text goes there.
			if (cutSet.has(n.i))
				waits.push(
					done.then(() => {
						const at = el.lastElementChild && !/^(UL|OL|TABLE|PRE)$/.test(el.lastElementChild.tagName) ? el.lastElementChild : el;
						const mark = at.createSpan({ cls: "opc-smd-conv-link", text: ` ${style.linkMark}` });
						mark.dataset.index = String(n.i);
					}),
				);
			else waits.push(done);
			this.nodes.set(n.i, el);
			return el;
		};
		if (kind === "mermaid") {
			// A Mermaid flowchart of the lines, drawn by the note's own renderer (only shown: the lines stay).
			const code = mermaidOf(tree, (i) => boxMarkdown(blocks[i]!), "map");
			const owner = host.component();
			owner.load();
			this.owners.push(owner);
			const holder = this.inner.createDiv({ cls: "opc-smd-conv-mermaid" });
			waits.push(host.render("```mermaid\n" + code + "\n```", holder, owner).catch(() => holder.setText(code)));
			await Promise.all(waits);
			// Mermaid draws after the render: wait a moment for its picture to take its size.
			await new Promise((r) => window.setTimeout(r, 60));
			this.inner.style.width = `${Math.max(avail * 0.5, Math.min(avail * 2, holder.scrollWidth || avail))}px`;
			// The chart is the whole part: no form of boxes after it.
			this.width = Math.ceil(Math.max(this.inner.scrollWidth, this.inner.offsetWidth));
			this.height = Math.ceil(this.inner.offsetHeight);
			return;
		}
		if (BOX_KINDS.includes(kind)) {
			const maxW = style.boxWidth * size;
			const els = new Map<number, HTMLElement>();
			for (const n of allNodes(tree)) {
				if (n.i < 0) {
					// Several tops: the maps and the fishbone hang them from a small round root.
					if (kind === "tree" || kind === "diagram") continue;
					const dot = this.inner.createDiv({ cls: "opc-smd-conv-node is-root-dot" });
					els.set(-1, dot);
					continue;
				}
				const el = box(this.inner, n);
				el.style.maxWidth = `${maxW}px`;
				els.set(n.i, el);
			}
			await Promise.all(waits);
			const sizes = new Map<number, { w: number; h: number }>();
			for (const [i, el] of els) sizes.set(i, { w: Math.ceil(el.offsetWidth) + 1, h: Math.ceil(el.offsetHeight) });
			const d = layoutConv(kind, tree, (i) => sizes.get(i) ?? { w: size, h: size }, { gapX: style.gapX * size, gapY: style.gapY * size, line: style.line });
			this.drawing = d;
			for (const b of d.boxes) {
				const el = els.get(b.i);
				if (!el) continue;
				el.style.left = `${b.x}px`;
				el.style.top = `${b.y}px`;
				el.style.width = `${b.w}px`;
			}
			const svg = this.el.ownerDocument.createElementNS(SVG, "svg");
			svg.classList.add("opc-smd-conv-lines");
			svg.setAttribute("width", String(Math.ceil(d.width)));
			svg.setAttribute("height", String(Math.ceil(d.height)));
			const defs = this.el.ownerDocument.createElementNS(SVG, "defs");
			const marker = this.el.ownerDocument.createElementNS(SVG, "marker");
			const mid = `opc-smd-arrow-${this.conv.id}`;
			marker.setAttribute("id", mid);
			marker.setAttribute("viewBox", "0 0 10 10");
			marker.setAttribute("refX", "9");
			marker.setAttribute("refY", "5");
			marker.setAttribute("markerWidth", "7");
			marker.setAttribute("markerHeight", "7");
			marker.setAttribute("orient", "auto-start-reverse");
			const tip = this.el.ownerDocument.createElementNS(SVG, "path");
			tip.setAttribute("d", "M0 0L10 5L0 10z");
			tip.setAttribute("fill", "context-stroke");
			marker.appendChild(tip);
			defs.appendChild(marker);
			svg.appendChild(defs);
			const depthOf = new Map(allNodes(tree).map((n) => [n.i, n.depth]));
			const nodeAt = new Map(allNodes(tree).map((n) => [n.i, n]));
			for (const l of d.links) {
				const p = this.el.ownerDocument.createElementNS(SVG, "path");
				p.setAttribute("d", l.d);
				p.classList.add("opc-smd-conv-line");
				const toNode = nodeAt.get(l.to);
				if (style.colors && l.to >= 0) p.style.stroke = toNode ? colorOfNode(toNode) : colorOf(depthOf.get(l.to) ?? 0);
				if (l.arrow) p.setAttribute("marker-end", `url(#${mid})`);
				svg.appendChild(p);
			}
			this.inner.prepend(svg);
			this.inner.style.width = `${Math.ceil(d.width)}px`;
			this.inner.style.height = `${Math.ceil(d.height)}px`;
			this.width = Math.ceil(d.width);
			this.height = Math.ceil(d.height);
			return;
		}
		if (kind === "itable") {
			// 30 Dec: the indented table with infinite zoom. The boxes keep their lines as measured and are only seen smaller.
			const els = new Map<number, HTMLElement>();
			for (const n of allNodes(tree)) {
				if (n.i < 0) continue;
				const el = box(this.inner, n, " is-cell");
				el.style.maxWidth = `${style.boxWidth * size}px`;
				els.set(n.i, el);
			}
			await Promise.all(waits);
			const sizes = new Map([...els].map(([i, el]) => [i, { w: Math.ceil(el.offsetWidth) + 1, h: Math.ceil(el.offsetHeight) }]));
			const d = layoutPart(tree, (i) => sizes.get(i)!, style, size, avail);
			const colorAt = (i: number) => (style.colors ? els.get(i)?.style.getPropertyValue("--opc-smd-color") || null : null);
			for (const b of d.boxes) {
				const first = els.get(b.i)!;
				const el = b.again ? (first.cloneNode(true) as HTMLElement) : first;
				if (b.again) {
					el.addClass("is-again");
					this.inner.appendChild(el);
				}
				Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${sizes.get(b.i)!.w}px`, transform: `scale(${b.k})` });
			}
			const doc = this.el.ownerDocument;
			const svg = doc.createElementNS(SVG, "svg");
			svg.classList.add("opc-smd-conv-lines", "opc-smd-it");
			svg.setAttribute("width", String(d.width));
			svg.setAttribute("height", String(d.height));
			const rect = (r: { x: number; y: number; w: number; h: number }, cls: string, color: string | null, line = 0) => {
				const e = doc.createElementNS(SVG, "rect");
				e.classList.add(cls);
				for (const [k, v] of [["x", r.x + line / 2], ["y", r.y + line / 2], ["width", Math.max(0, r.w - line)], ["height", Math.max(0, r.h - line)]] as const) e.setAttribute(k, String(v));
				if (line) e.style.strokeWidth = `${line}px`;
				if (color) e.style.setProperty("--opc-smd-color", color);
				svg.appendChild(e);
			};
			for (const c of d.cells) rect(c, "opc-smd-it-cell", colorAt(c.i), c.line);
			for (const b of d.bars) rect(b, "opc-smd-it-title", colorAt(b.kid));
			for (const [n, f] of d.frames.entries()) {
				if (f.title > 0) {
					rect({ ...f, h: f.title }, "opc-smd-it-title", colorAt(f.kid));
					const clip = doc.createElementNS(SVG, "clipPath");
					clip.id = `opc-smd-it-${this.conv.id}-${n}`;
					const r = doc.createElementNS(SVG, "rect");
					for (const [k, v] of [["x", f.x], ["y", f.y], ["width", Math.max(0, f.w - f.title * 0.3)], ["height", f.title]] as const) r.setAttribute(k, String(v));
					clip.appendChild(r);
					const text = doc.createElementNS(SVG, "text");
					text.setAttribute("x", String(f.x + f.title * 0.35));
					text.setAttribute("y", String(f.y + f.line / 2 + f.title * 0.68));
					text.setAttribute("clip-path", `url(#${clip.id})`);
					const name = (els.get(f.mother)?.textContent ?? "").replace(/\s+/g, " ").trim();
					// A long name a little smaller, then cut with … (about 0.58 of the text's height a letter).
					const letters = (px: number) => Math.max(1, Math.floor((f.w - f.title * 0.7) / (px * 0.58)));
					const px = Math.max(f.title * 0.3, Math.min(f.title * 0.5, (f.w - f.title * 0.7) / (name.length * 0.58 || 1)));
					text.style.fontSize = `${px}px`;
					text.textContent = name.length > letters(px) ? `${name.slice(0, Math.max(1, letters(px) - 1)).trimEnd()}…` : name;
					svg.append(clip, text);
				}
				rect(f, "opc-smd-it-frame", colorAt(f.kid), f.line);
			}
			this.inner.prepend(svg);
			this.width = Math.ceil(d.width);
			this.height = Math.ceil(d.height);
			this.inner.style.width = `${this.width}px`;
			this.inner.style.height = `${this.height}px`;
			return;
		}
		if (kind === "para") {
			// 29 Dec (session 8): every line of the part a sentence of one paragraph.
			const list = allNodes(tree).filter((n) => n.i >= 0);
			const els = list.map((n, k) => {
				if (k) this.inner.appendText(" ");
				return box(this.inner, n, ` is-sentence${n.i === from && tree.i === from && style.lead === "bold" && list.length > 1 ? " is-lead" : ""}`);
			});
			this.inner.style.width = `${avail}px`;
			await Promise.all(waits);
			let before: string | null = null;
			for (const el of els) {
				// A table, code, a formula or a picture alone stands between the sentences.
				if (el.querySelector("table, pre, .math-block, mjx-container[display], blockquote") || (!el.textContent?.trim() && el.querySelector("img, .internal-embed"))) {
					el.addClass("is-apart");
					before = null;
					continue;
				}
				before = this.sentence(el, before);
			}
			this.width = Math.ceil(avail);
			this.height = Math.ceil(this.inner.offsetHeight);
			return;
		}
		const tops = tree.i < 0 ? tree.children : [tree];
		if (kind !== "grid") this.inner.style.width = "max-content";
		if (kind === "table") {
			// One column per level, each cell as tall as the rows of what is under it.
			const table = this.inner.createEl("table", { cls: "opc-smd-conv-table" });
			const body = table.createEl("tbody");
			for (const row of tableRows(tree)) {
				const tr = body.createEl("tr");
				for (const cell of row) {
					const td = tr.createEl("td");
					if (cell.span > 1) td.rowSpan = cell.span;
					td.dataset.col = String(cell.col);
					const el = box(td, cell.node, " is-cell");
					if (style.colors) td.style.setProperty("--opc-smd-color", el.style.getPropertyValue("--opc-smd-color"));
				}
			}
			// 23 Dec: the cells keep their width (the text at the note's size); a wide table is shrunk to the page or goes past its edge.
			const cols = tableRows(tree).reduce((m, r) => Math.max(m, ...r.map((c) => c.col + 1)), 1);
			table.style.width = `${cols * style.boxWidth * size}px`;
		} else if (kind === "columns") {
			// The tops as column titles, what is under each listed below it with its level. 23 Dec: a
			// column holds `perColumn` entries and then goes on in the next one; a row holds `perRow`
			// columns and then a new row starts.
			const table = this.inner.createEl("table", { cls: "opc-smd-conv-table is-columns" });
			const groups = tops.length === 1 && tops[0]!.children.length ? tops[0]!.children : tops;
			if (groups !== tops) {
				const cap = table.createEl("caption");
				box(cap, tops[0]!, " is-caption");
			}
			type Col = { g: ConvNode; col: number; cont: boolean; lines: { n: ConvNode; rel: number }[] };
			const cols: Col[] = [];
			groups.forEach((g, col) => {
				const lines: { n: ConvNode; rel: number }[] = [];
				const walk = (n: ConvNode, rel: number) => {
					lines.push({ n, rel });
					n.children.forEach((c) => walk(c, rel + 1));
				};
				g.children.forEach((c) => walk(c, 0));
				const per = Math.max(1, style.perColumn);
				for (let k = 0; k === 0 || k < lines.length; k += per) cols.push({ g, col, cont: k > 0, lines: lines.slice(k, k + per) });
			});
			const perRow = Math.max(1, style.perRow);
			const conts: { th: HTMLElement; g: ConvNode }[] = [];
			for (let r = 0; r < cols.length; r += perRow) {
				const part = table.createEl("tbody", { cls: "opc-smd-conv-row" });
				const head = part.createEl("tr");
				const body = part.createEl("tr");
				for (const c of cols.slice(r, r + perRow)) {
					const th = head.createEl("th");
					const color = cellOf(c.g.i)?.color ?? (family ? pick(family.get(c.g.i) ?? 0) : pick(c.col));
					if (style.colors) th.style.setProperty("--opc-smd-color", color);
					if (c.cont) {
						th.addClass("is-cont");
						conts.push({ th, g: c.g });
					} else box(th, c.g, " is-cell", c.col);
					const td = body.createEl("td");
					if (style.colors && !family) td.style.setProperty("--opc-smd-color", pick(c.col));
					for (const { n, rel } of c.lines) {
						const el = box(td, n, " is-line", c.col);
						el.style.marginLeft = `${rel * 1.2}em`;
					}
				}
			}
			table.style.width = `${Math.max(avail * 0.5, Math.min(cols.length, perRow) * style.boxWidth * size)}px`;
			// A column that goes on: its title again, faded (once the titles are drawn).
			if (conts.length)
				waits.push(
					Promise.all([...waits]).then(() => {
						for (const { th, g } of conts) {
							const first = this.nodes.get(g.i);
							if (!first) continue;
							const copy = first.cloneNode(true) as HTMLElement;
							copy.addClass("is-cont");
							th.appendChild(copy);
						}
					}),
				);
		} else if (kind === "zgrid") {
			// 23 Dec (session 12b): the zoom grid in the note. A table of boxes (as many per row as set);
			// a box with children shows its sub-grid in its place (zoomed in on it, or by its button),
			// or small under its text past a thin line. Deeper sub-grids open the same way inside.
			const groups = tops.length === 1 && tops[0]!.children.length ? tops[0]!.children : tops;
			if (groups !== tops) box(this.inner, tops[0]!, " is-caption");
			const per = Math.max(1, style.perRow);
			const level = (parent: HTMLElement, list: ConvNode[]) => {
				const g = parent.createDiv({ cls: "opc-smd-zg" });
				const cols = Math.min(per, list.length);
				g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
				for (const n of list) {
					const cell = g.createDiv({ cls: "opc-smd-zg-cell" });
					cell.dataset.zg = String(n.i);
					if (style.colors) cell.style.setProperty("--opc-smd-color", cellOf(n.i)?.color ?? colorOfNode(n));
					const title = box(cell, n, " is-zg-title");
					if (!n.children.length) continue;
					cell.addClass("has-sub");
					const shown = open.has(n.i);
					if (style.reveal === "icon") {
						const pin = cell.createDiv({ cls: "opc-smd-zg-pin clickable-icon" });
						pin.dataset.zg = String(n.i);
						pin.toggleClass("is-open", shown);
						setIcon(pin, shown ? "minimize-2" : "layout-grid");
						this.pins.push(pin);
					}
					if (!shown) continue;
					cell.addClass("is-open");
					if (style.reveal === "inline") {
						cell.addClass("is-inline");
						cell.createDiv({ cls: "opc-smd-zg-line" });
					} else title.addClass("is-zg-hidden");
					const sub = cell.createDiv({ cls: "opc-smd-zg-sub" });
					// Its text at most 0.6 of the box's (as the zoom grid's sub-grids): zoom in to read it.
					sub.style.fontSize = `${Math.max(0.3, Math.min(0.6, 1 / Math.min(per, n.children.length)))}em`;
					level(sub, n.children);
				}
			};
			level(this.inner, groups);
			this.inner.style.width = `${Math.max(avail * 0.5, Math.min(groups.length, per) * style.boxWidth * size)}px`;
		} else {
			// Pseudo-grid: the tops as boxes side by side, what is under each as boxes inside it.
			const groups = tops.length === 1 && tops[0]!.children.length ? tops[0]!.children : tops;
			if (groups !== tops) box(this.inner, tops[0]!, " is-caption");
			const grid = this.inner.createDiv({ cls: "opc-smd-conv-grid" });
			grid.style.gridTemplateColumns = `repeat(auto-fill, minmax(${style.boxWidth * size}px, 1fr))`;
			grid.style.gap = `${style.gapY * size}px ${style.gapX * size}px`;
			const cell = (parent: HTMLElement, n: ConvNode) => {
				const wrap = parent.createDiv({ cls: "opc-smd-conv-cell" });
				if (style.colors) wrap.style.setProperty("--opc-smd-color", colorOfNode(n));
				box(wrap, n, " is-title");
				if (n.children.length) {
					const inside = wrap.createDiv({ cls: "opc-smd-conv-inside" });
					for (const c of n.children) cell(inside, c);
				}
			};
			for (const g of groups) cell(grid, g);
			this.inner.style.width = `${Math.max(avail, style.boxWidth * size)}px`;
		}
		await Promise.all(waits);
		this.width = Math.ceil(Math.max(this.inner.scrollWidth, this.inner.offsetWidth));
		this.height = Math.ceil(this.inner.offsetHeight);
		this.inner.style.width = `${this.width}px`;
	}
}
