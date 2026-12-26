/**
 * Enhanced Markdown, phase 7: where text is on screen. A block's shown text (what the reader
 * sees, without our section index or bullets) as one string, and the screen boxes of any part of
 * it, line by line, so marks follow words wherever they wrap.
 */
import type { WordBox } from "./smart-pen";

const SKIP = ".opc-smd-lead, .opc-smd-gutter, .opc-smd-check, .opc-smd-conv-icon, .opc-smd-look-link, .opc-smd-page-back";

export interface TextIndex {
	text: string;
	nodes: { node: Text; start: number }[];
}

export function textIndex(el: HTMLElement): TextIndex {
	const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
		acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
	});
	const nodes: { node: Text; start: number }[] = [];
	let text = "";
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		nodes.push({ node: n as Text, start: text.length });
		text += (n as Text).data;
	}
	return { text, nodes };
}

function point(index: TextIndex, at: number): { node: Text; offset: number } | null {
	for (let i = index.nodes.length - 1; i >= 0; i--) {
		const n = index.nodes[i]!;
		if (at >= n.start) return { node: n.node, offset: Math.min(at - n.start, n.node.data.length) };
	}
	return null;
}

/** Screen boxes of the text [start, end), one per line piece. */
export function rangeRects(index: TextIndex, start: number, end: number): DOMRect[] {
	const a = point(index, start);
	const b = point(index, end);
	if (!a || !b) return [];
	const doc = a.node.ownerDocument;
	const r = doc.createRange();
	try {
		r.setStart(a.node, a.offset);
		r.setEnd(b.node, b.offset);
	} catch {
		return [];
	}
	const rects = [...r.getClientRects()].filter((x) => x.width > 0.01 && x.height > 0.01);
	// One box per line: pieces on the same line are joined.
	const out: DOMRect[] = [];
	for (const x of rects) {
		const same = out.find((o) => Math.abs(o.top + o.height / 2 - (x.top + x.height / 2)) < Math.min(o.height, x.height) / 2);
		if (same) {
			const left = Math.min(same.left, x.left);
			const right = Math.max(same.right, x.right);
			const top = Math.min(same.top, x.top);
			const bottom = Math.max(same.bottom, x.bottom);
			out[out.indexOf(same)] = new DOMRect(left, top, right - left, bottom - top);
		} else out.push(x);
	}
	return out;
}

/** Every word of the text with its box (converted by `map` from screen px). */
export function wordBoxes(index: TextIndex, map: (x: number, y: number) => { x: number; y: number }, scale: number): WordBox[] {
	const out: WordBox[] = [];
	for (const m of index.text.matchAll(/[\p{L}\p{N}_'’-]+/gu)) {
		const start = m.index!;
		const end = start + m[0].length;
		const r = rangeRects(index, start, end)[0];
		if (!r) continue;
		const p = map(r.left, r.top);
		out.push({ start, end, x: p.x, y: p.y, w: r.width / scale, h: r.height / scale });
	}
	return out;
}
