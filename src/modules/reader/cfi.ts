/**
 * EPUB CFI (Canonical Fragment Identifier), the e-book standard for a point or range in a book's
 * text: element steps are even (2 = first child element), runs of text between elements are odd
 * (1 = before the first element, 3 = after it…), and ":n" counts characters in that run. A CFI
 * names the same words whatever font, size or width the book is shown in.
 *
 * Here "root" is the element that stands for the chapter's <body> (the reader shows a copy of the
 * body's children, untouched). A full CFI is "/6/14!/4/2/10,/3:5,/3:20": spine item, "!", then
 * the body's step and the path in it; a range has its common part, then ",start,end".
 */

export interface CfiPoint {
	node: Node;
	offset: number;
}

const isText = (n: Node) => n.nodeType === 3 || n.nodeType === 4;
const isElement = (n: Node): n is Element => n.nodeType === 1;

/** The steps from `root` down to element `el` ("/4/2"…), or null when it is not inside root. */
function elementSteps(el: Node, root: Node): number[] | null {
	const steps: number[] = [];
	let n: Node | null = el;
	while (n && n !== root) {
		const parent: Node | null = n.parentNode;
		if (!parent) return null;
		let i = 0;
		for (const c of Array.from(parent.childNodes)) {
			if (c === n) break;
			if (isElement(c)) i++;
		}
		steps.unshift(2 * i + 2);
		n = parent;
	}
	return n === root ? steps : null;
}

/** The point as steps: element steps, then an odd step with a character offset (or none: the element itself). */
function pointSteps(point: CfiPoint, root: Node): { steps: number[]; offset: number | null } | null {
	let { node, offset } = point;
	if (!isText(node)) {
		const kids = node.childNodes;
		if (offset < kids.length) {
			const c = kids[offset]!;
			if (isText(c)) {
				node = c;
				offset = 0;
			} else if (isElement(c)) {
				const s = elementSteps(c, root);
				return s ? { steps: s, offset: null } : null;
			}
		} else {
			// After the last child: the end of the last run of text.
			let elements = 0;
			let tail = 0;
			for (const c of Array.from(kids)) {
				if (isElement(c)) {
					elements++;
					tail = 0;
				} else if (isText(c)) tail += c.textContent?.length ?? 0;
			}
			const s = elementSteps(node, root);
			return s ? { steps: [...s, 2 * elements + 1], offset: tail } : null;
		}
	}
	const parent = node.parentNode;
	if (!parent) return null;
	let elements = 0;
	let before = 0;
	for (const c of Array.from(parent.childNodes)) {
		if (c === node) break;
		if (isElement(c)) {
			elements++;
			before = 0;
		} else if (isText(c)) before += c.textContent?.length ?? 0;
	}
	const s = elementSteps(parent, root);
	return s ? { steps: [...s, 2 * elements + 1], offset: before + offset } : null;
}

const write = (steps: number[], offset: number | null) => steps.map((s) => `/${s}`).join("") + (offset === null ? "" : `:${offset}`);

/**
 * The CFI of a range in a chapter: `spine` is the chapter's place in the book ("/6/14"), `bodyStep`
 * the body's step in its document (4 after a head).
 */
export function rangeToCfi(spine: string, bodyStep: number, root: Node, start: CfiPoint, end: CfiPoint): string | null {
	const a = pointSteps(start, root);
	const b = pointSteps(end, root);
	if (!a || !b) return null;
	// The common element steps (never the last step of either point, which may carry an offset).
	let common = 0;
	const max = Math.min(a.steps.length - 1, b.steps.length - 1);
	while (common < max && a.steps[common] === b.steps[common]) common++;
	const head = `${spine}!/${bodyStep}${write(a.steps.slice(0, common), null)}`;
	return `${head},${write(a.steps.slice(common), a.offset)},${write(b.steps.slice(common), b.offset)}`;
}

/** The CFI of one point (where reading is). */
export function pointToCfi(spine: string, bodyStep: number, root: Node, point: CfiPoint): string | null {
	const a = pointSteps(point, root);
	return a ? `${spine}!/${bodyStep}${write(a.steps, a.offset)}` : null;
}

export interface ParsedCfi {
	/** The spine item's index (0 = first). */
	spineIndex: number;
	/** The step of <body>, as written. */
	bodyStep: number;
	/** The path in the body to the start (and, for a range, to the end). */
	start: string;
	end: string | null;
}

/** "/6/14!/4/2,/3:5,/3:20" → its parts; a CFI wrapped in "epubcfi(…)" and id assertions "[x]" are accepted. */
export function parseCfi(cfi: string): ParsedCfi | null {
	const clean = cfi.replace(/^epubcfi\(/, "").replace(/\)$/, "").replace(/\[[^\]]*\]/g, "");
	const bang = clean.indexOf("!");
	if (bang < 0) return null;
	const spineSteps = clean.slice(0, bang).split("/").filter(Boolean).map(Number);
	const item = spineSteps[1];
	if (item === undefined || !Number.isFinite(item) || item % 2) return null;
	const rest = clean.slice(bang + 1);
	const parts = rest.split(",");
	const m = /^\/(\d+)(.*)$/.exec(parts[0]!);
	if (!m) return null;
	const bodyStep = Number(m[1]);
	const common = m[2]!;
	if (parts.length === 3) return { spineIndex: item / 2 - 1, bodyStep, start: common + parts[1], end: common + parts[2] };
	if (parts.length === 1) return { spineIndex: item / 2 - 1, bodyStep, start: common, end: null };
	return null;
}

/** The DOM point a path ("/2/10/3:5") names under `root`, or null when the text has changed. */
export function resolvePath(root: Node, path: string): CfiPoint | null {
	const m = /^((?:\/\d+)*)(?::(\d+))?$/.exec(path);
	if (!m) return null;
	const steps = m[1]!.split("/").filter(Boolean).map(Number);
	const offset = m[2] !== undefined ? Number(m[2]) : null;
	let node: Node = root;
	for (let i = 0; i < steps.length; i++) {
		const step = steps[i]!;
		if (step % 2 === 0) {
			const el = Array.from(node.childNodes).filter(isElement)[step / 2 - 1];
			if (!el) return null;
			node = el;
			continue;
		}
		// An odd step: the run of text after element (step - 1) / 2.
		if (i !== steps.length - 1) return null;
		const k = (step - 1) / 2;
		let elements = 0;
		let left = offset ?? 0;
		let last: Node | null = null;
		const kids = Array.from(node.childNodes);
		for (let j = 0; j < kids.length; j++) {
			const c = kids[j]!;
			if (isElement(c)) {
				if (elements === k) return last ? { node: last, offset: last.textContent?.length ?? 0 } : { node, offset: j };
				elements++;
				continue;
			}
			if (elements !== k || !isText(c)) continue;
			const len = c.textContent?.length ?? 0;
			if (left <= len) return { node: c, offset: left };
			left -= len;
			last = c;
		}
		return last ? { node: last, offset: last.textContent?.length ?? 0 } : { node, offset: kids.length };
	}
	return { node, offset: 0 };
}

/** The range a CFI names in the chapter shown under `root` (a point: an empty range there). */
export function cfiToRange(doc: Document, root: Node, cfi: ParsedCfi): Range | null {
	const start = resolvePath(root, cfi.start);
	const end = cfi.end ? resolvePath(root, cfi.end) : start;
	if (!start || !end) return null;
	const range = doc.createRange();
	try {
		if (isElement(start.node) && cfi.start.indexOf(":") < 0) range.setStartBefore(start.node);
		else range.setStart(start.node, start.offset);
		if (isElement(end.node) && (cfi.end ?? cfi.start).indexOf(":") < 0) range.setEndAfter(end.node);
		else range.setEnd(end.node, end.offset);
	} catch {
		return null;
	}
	return range;
}
