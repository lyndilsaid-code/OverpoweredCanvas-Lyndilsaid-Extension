export const id = "smd-pages";
export const bug = "Enhanced Markdown (phase 3): columns, landscape for the note or from one page on, pages across, book mode with headings across the page";
const paras = (n, tag) => Array.from({ length: n }, (_, i) => `${tag} ${i + 1}: a paragraph with enough words to take two or three lines in a narrow column of the page.`).join("\n\n");
const note = `# Part one\n\n${paras(6, "A")}\n\n# Part two\n\n${paras(30, "B")}`;
export async function run(page) {
	await page.evaluate((t) => window.openMd(t), note);
	const press = (cls) => page.evaluate(async (cls) => {
		document.querySelector(".opc-smd-page-button").click();
		await new Promise((r) => setTimeout(r, 30));
		const b = document.querySelector(`.opc-smd-pop .${cls}`);
		if (!b) return `no ${cls}`;
		b.click();
		await new Promise((r) => setTimeout(r, 60));
		return "";
	}, cls);
	const xs = () => page.evaluate(() => window.smd.flow.placed.map((p) => (p ? Math.round(p.x) : null)));
	// Two columns for the note.
	let err = await press("opc-smd-doc-cols-2");
	if (err) return err;
	const two = await xs();
	if (new Set(two.filter((x) => x !== null)).size < 2) return `two columns: every block at the same x (${two.join(",")})`;
	// Book mode: level-1 headings across the page, columns of even height under them.
	err = await press("opc-smd-book-on");
	if (err) return err;
	const book = await page.evaluate(() => {
		const b = window.smd.blocks;
		const p = window.smd.flow.placed;
		const h1 = b.map((x, i) => (x.kind === "heading" ? p[i] : null)).filter(Boolean);
		const text = window.smd.page().width - 2 * Math.round(19 * 96 / 25.4);
		const firstRun = p.slice(1, 7);
		const cols = [...new Set(firstRun.map((q) => Math.round(q.x)))];
		const bottoms = cols.map((x) => Math.max(...firstRun.filter((q) => Math.round(q.x) === x).map((q) => q.y + q.h)));
		return { wide: h1.every((q) => Math.abs(q.w - text) < 2), cols: cols.length, diff: Math.abs(bottoms[0] - (bottoms[1] ?? 0)), secondTop: h1[1].y, firstBottom: Math.max(...bottoms), sameSheet: h1[1].sheet === firstRun[0].sheet };
	});
	if (!book.wide) return "book mode: a heading does not run across the page";
	if (book.cols !== 2) return `book mode: the first part is not in two columns (${book.cols})`;
	if (book.diff > 80) return `book mode: columns of uneven height (${Math.round(book.diff)} px apart)`;
	if (book.sameSheet && book.secondTop < book.firstBottom) return "book mode: the next heading does not start below both columns";
	// Landscape from page 2 on.
	await page.evaluate(() => window.smd.showSheet(1));
	await page.waitForTimeout(350);
	err = await press("opc-smd-here-landscape");
	if (err) return err;
	const land = await page.evaluate(() => ({ sheets: window.smd.flow.sheets.map((s) => [s.width > s.height, s.section]), pages: (window.smd.inkFile.layout.pages ?? []).length }));
	if (land.sheets[0][0]) return "the first page turned landscape too";
	if (!land.sheets[1][0] || land.pages !== 1) return `page 2 is not landscape: ${JSON.stringify(land)}`;
	// Pages across.
	err = await press("opc-smd-flow-across");
	if (err) return err;
	const across = await page.evaluate(() => {
		const els = [...document.querySelectorAll(".opc-smd-desk .opc-smd-sheet")];
		return window.smd.pos.map((p) => [Math.round(p.x), Math.round(p.y)]);
	});
	if (!(across[1][0] > across[0][0] && across[1][1] === across[0][1])) return `pages are not side by side: ${JSON.stringify(across.slice(0, 2))}`;
	// The layout is kept with the note (its ink file).
	const saved = await page.evaluate(async () => {
		await new Promise((r) => setTimeout(r, 450));
		return window.md.inkSaves;
	});
	if (!saved) return "the note's layout was not saved";
}
