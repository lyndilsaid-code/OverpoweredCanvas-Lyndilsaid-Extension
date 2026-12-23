/**
 * The screen boxes of the text a range covers, from its text only. `Range.getClientRects()` also
 * gives the whole box of every element the range holds completely (a list's wrapper, a block
 * between the words), so a highlight across list items painted a big block over the page.
 */
export function textRects(range: Range): DOMRect[] {
	const root = range.commonAncestorContainer;
	if (root.nodeType === Node.TEXT_NODE) return Array.from(range.getClientRects());
	const doc = root.ownerDocument ?? document;
	const out: DOMRect[] = [];
	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (!n.textContent || !range.intersectsNode(n)) continue;
		const part = doc.createRange();
		part.selectNodeContents(n);
		if (n === range.startContainer) part.setStart(n, range.startOffset);
		if (n === range.endContainer) part.setEnd(n, range.endOffset);
		if (part.collapsed) continue;
		for (const r of Array.from(part.getClientRects())) out.push(r);
	}
	return out;
}

const WORD = /[\p{L}\p{N}]/u;

/**
 * A selection end inside a word moves to the word's end, a start inside one to its start: a
 * finger lifting just before the last letters of a line kept "trattamen" of "trattamento".
 */
export function snapToWords(startText: string, start: number, endText: string, end: number): [number, number] {
	let s = start;
	let e = end;
	if (e > 0 && e < endText.length && WORD.test(endText[e - 1]!) && WORD.test(endText[e]!)) while (e < endText.length && WORD.test(endText[e]!)) e++;
	if (s > 0 && s < startText.length && WORD.test(startText[s]!) && WORD.test(startText[s - 1]!)) while (s > 0 && WORD.test(startText[s - 1]!)) s--;
	return [s, e];
}

/**
 * The word box nearest to a point: the nearest line first (boxes whose distance in height is within
 * a third of a line of the nearest one count as that line), then the nearest box along it.
 */
export function pickNearSpan<T extends { r: { top: number; bottom: number }; dy: number; dx: number }>(boxes: readonly T[]): T | null {
	let near = boxes[0];
	if (!near) return null;
	for (const b of boxes) if (b.dy < near.dy || (b.dy === near.dy && b.dx < near.dx)) near = b;
	const tol = Math.max(2, (near.r.bottom - near.r.top) / 3);
	const mid = (near.r.top + near.r.bottom) / 2;
	let best: T | null = null;
	for (const b of boxes) {
		if (b.dy > near.dy + tol) continue;
		// Same line: their middles are close (a box above or below at a similar distance is not).
		if (Math.abs((b.r.top + b.r.bottom) / 2 - mid) > (near.r.bottom - near.r.top) * 0.6) continue;
		if (!best || b.dx < best.dx || (b.dx === best.dx && b.dy < best.dy)) best = b;
	}
	return best ?? near;
}
