/**
 * Enhanced Markdown, phase 5: a converted part drawn on its sheet. Each block of the part is a box
 * drawn by Obsidian's own Markdown renderer (links work, text stays sharp at every zoom), measured,
 * then laid out by convert.ts; the lines between boxes are one SVG under them. Tables and grids are
 * HTML tables and nested boxes. Every box knows its block (data-index), so a tap on it selects that
 * block and its line tools edit the note's line.
 */
import type { Component } from "obsidian";
import type { MdBlock } from "./blocks";
import { BOX_KINDS, allNodes, boxMarkdown, convTree, layoutConv, tableRows, type Conv, type ConvDrawing, type ConvNode, type ConvStyle } from "./convert";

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
	tree: ConvNode | null = null;
	drawing: ConvDrawing | null = null;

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

	/** Draws the part (again): blocks [from, to) of the note, in its kind and style. `em`: the note's text size (px). */
	async build(host: ConvRenderHost, blocks: readonly MdBlock[], from: number, to: number, style: ConvStyle, em: number, colors: readonly string[], key: string, avail: number): Promise<void> {
		for (const o of this.owners) o.unload();
		this.owners = [];
		this.nodes.clear();
		this.inner.empty();
		this.key = key;
		const kind = this.conv.kind;
		const size = (em * style.size) / 100;
		this.el.className = `opc-smd-conv is-${kind} is-shape-${style.shape}${style.colors ? " is-colored" : ""}`;
		this.el.dataset.conv = this.conv.id;
		this.inner.style.fontSize = `${size}px`;
		this.inner.style.width = "";
		this.inner.style.height = "";
		const tree = convTree(blocks, from, to);
		this.tree = tree;
		this.drawing = null;
		const base = tree.i < 0 ? 1 : 0;
		const colorOf = (depth: number) => colors[Math.max(0, depth - base) % Math.max(1, colors.length)] ?? "";
		const waits: Promise<void>[] = [];
		const box = (parent: HTMLElement, n: ConvNode, cls = "") => {
			const b = blocks[n.i]!;
			const el = parent.createDiv({ cls: `opc-smd-conv-node is-${b.kind}${cls}` });
			el.dataset.index = String(n.i);
			el.dataset.depth = String(n.depth - base);
			if (style.colors) el.style.setProperty("--opc-smd-color", colorOf(n.depth));
			const owner = host.component();
			owner.load();
			this.owners.push(owner);
			const md = boxMarkdown(b);
			waits.push(host.render(md.trim() ? md : "​", el, owner).catch(() => el.setText(md)));
			this.nodes.set(n.i, el);
			return el;
		};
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
			for (const l of d.links) {
				const p = this.el.ownerDocument.createElementNS(SVG, "path");
				p.setAttribute("d", l.d);
				p.classList.add("opc-smd-conv-line");
				if (style.colors && l.to >= 0) p.style.stroke = colorOf(depthOf.get(l.to) ?? 0);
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
					box(td, cell.node, " is-cell");
				}
			}
			table.style.minWidth = `${Math.min(avail, tableRows(tree).reduce((m, r) => Math.max(m, ...r.map((c) => c.col + 1)), 1) * style.boxWidth * size)}px`;
		} else if (kind === "columns") {
			// The tops as column titles (first row), what is under each listed below it with its level.
			const table = this.inner.createEl("table", { cls: "opc-smd-conv-table is-columns" });
			const head = table.createEl("thead").createEl("tr");
			const body = table.createEl("tbody").createEl("tr");
			const groups = tops.length === 1 && tops[0]!.children.length ? tops[0]!.children : tops;
			if (groups !== tops) {
				const cap = table.createEl("caption");
				box(cap, tops[0]!, " is-caption");
			}
			for (const g of groups) {
				box(head.createEl("th"), g, " is-cell");
				const td = body.createEl("td");
				const walk = (n: ConvNode, rel: number) => {
					const el = box(td, n, " is-line");
					el.style.marginLeft = `${rel * 1.2}em`;
					n.children.forEach((c) => walk(c, rel + 1));
				};
				g.children.forEach((c) => walk(c, 0));
			}
		} else {
			// Pseudo-grid: the tops as boxes side by side, what is under each as boxes inside it.
			const groups = tops.length === 1 && tops[0]!.children.length ? tops[0]!.children : tops;
			if (groups !== tops) box(this.inner, tops[0]!, " is-caption");
			const grid = this.inner.createDiv({ cls: "opc-smd-conv-grid" });
			grid.style.gridTemplateColumns = `repeat(auto-fill, minmax(${style.boxWidth * size}px, 1fr))`;
			grid.style.gap = `${style.gapY * size}px ${style.gapX * size}px`;
			const cell = (parent: HTMLElement, n: ConvNode) => {
				const wrap = parent.createDiv({ cls: "opc-smd-conv-cell" });
				if (style.colors) wrap.style.setProperty("--opc-smd-color", colorOf(n.depth));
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
