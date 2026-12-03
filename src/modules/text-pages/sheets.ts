/**
 * A4 sheets for text pages (Lyndilsaid Extension): a page's text is poured into sheets of A4
 * paper, one after the other, and shown one sheet at a time. Headings, list items and paragraphs
 * stay whole where they can; a long list goes on over the next sheet (its items keep their
 * nesting), and a heading never sits alone at the foot of a sheet.
 */

/** A sheet of A4 at 96 px per inch (210 × 297 mm). */
export const SHEET_WIDTH = 794;
export const SHEET_HEIGHT = 1123;
/** The margin around the text (about 19 mm). */
export const SHEET_MARGIN = 72;
/** A heading placed lower than this share of the sheet goes to the next one, with its text. */
const HEADING_KEEP = 0.85;

const SPLITTABLE = new Set(["UL", "OL", "LI"]);

function isHeadingBlock(el: Element): boolean {
	if (/^H[1-6]$/.test(el.tagName)) return true;
	return el.classList.contains("opc-text-block") && !!el.querySelector(":scope > .opc-text-body > :is(h1, h2, h3, h4, h5, h6)");
}

/**
 * Pours the children of `source` into sheets made by `make` (each returns the element the text
 * goes in, already in the document at the sheet's text width), none taller than `limit` px where
 * that can be helped. Returns the sheets' text elements.
 */
export function pourIntoSheets(source: HTMLElement, make: () => HTMLElement, limit: number): HTMLElement[] {
	const sheets: HTMLElement[] = [];
	/** The open containers on the current sheet: its root, then a copy of each list being split. */
	let chain: HTMLElement[] = [];
	/** Whole blocks placed on the current sheet. */
	let placed = 0;
	const here = () => chain[chain.length - 1]!;
	const height = () => sheets[sheets.length - 1]!.offsetHeight;
	const fits = () => height() <= limit;
	/** A new sheet, with copies of the lists being split (marked as going on). */
	const newSheet = (ancestors: Element[]) => {
		// Copies left empty at the foot of the last sheet go.
		for (let i = chain.length - 1; i > 0; i--) if (!chain[i]!.childElementCount) chain[i]!.remove();
		const root = make();
		sheets.push(root);
		chain = [root];
		placed = 0;
		for (const a of ancestors) {
			const copy = a.cloneNode(false) as HTMLElement;
			copy.addClass("is-continued");
			here().appendChild(copy);
			chain.push(copy);
		}
	};
	const place = (node: HTMLElement, ancestors: Element[]) => {
		here().appendChild(node);
		if (fits()) {
			// A heading at the foot of a sheet goes on with its text.
			if (isHeadingBlock(node) && placed > 0 && height() > limit * HEADING_KEEP) {
				node.remove();
				newSheet(ancestors);
				here().appendChild(node);
			}
			placed++;
			return;
		}
		node.remove();
		if (SPLITTABLE.has(node.tagName) && node.childElementCount > (node.tagName === "LI" ? 1 : 0)) {
			const copy = node.cloneNode(false) as HTMLElement;
			here().appendChild(copy);
			chain.push(copy);
			const inner = [...ancestors, node];
			for (const child of Array.from(node.children) as HTMLElement[]) place(child, inner);
			chain.pop();
			return;
		}
		if (placed > 0) newSheet(ancestors);
		// Taller than a whole sheet: it has one of its own.
		here().appendChild(node);
		placed++;
	};
	newSheet([]);
	for (const child of Array.from(source.children) as HTMLElement[]) place(child, []);
	return sheets;
}

/** The scale that fits a sheet into a box (never larger than the sheet itself, on a big screen a bit larger is fine). */
export function sheetScale(width: number, height: number): number {
	if (width <= 0 || height <= 0) return 1;
	return Math.min(1.5, width / SHEET_WIDTH, height / SHEET_HEIGHT);
}
