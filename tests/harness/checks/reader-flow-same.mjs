import { makePdfOf } from "../lib/pdf.mjs";

export const id = "reader-flow-same";
export const bug = "Reflow and printed pages are one book (31 Dec): highlights, underlines, areas, arrows, squares, colors, the grey of a joined underline and the line of a linked place are the same in both, and what is made, recolored or taken away in one is so in the other and in the file";

const line = (s, x, y, size = 11, font = "F1") => `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET `;
const FULL = "words that go from the left margin of this page to the right one and so fill the whole";
const pageOf = (n) => [
	line(`Chapter ${n}`, 60, 730, 20, "F2"),
	...[0, 1, 2, 3].flatMap((k) => [line(`P${k} ${n} ${FULL}`, 60, 690 - k * 50), line(`more ${k} ${FULL}`, 60, 676 - k * 50), line("and it ends.", 60, 662 - k * 50)]),
	"0.4 0.6 0.9 rg 100 300 140 110 re f 0 g ",
	line(`After it ${n} ${FULL}`, 60, 260),
].join("");
const own = (id, a, more = {}) => ({ id, anchor: `page=1&${a}`, color: "#ffd43b", text: id, at: 1, ...more });

export async function run(page, h) {
	const saved = { version: 1, highlights: [
		own("mark", "selection=1,3,2,12"),
		own("mother", "selection=4,0,4,20", { style: "underline", width: 6, color: "#e03131" }),
		own("child", "selection=7,0,8,10", { style: "underline", width: 3, color: "#1c7ed6", parent: "mother" }),
		own("alone", "selection=10,5,10,30", { style: "underline", width: 4, color: "#2f9e44" }),
		own("noted", "selection=13,0,13,14", { color: "#8ce99a" }),
		own("area", "rect=95,295,245,415", { color: "#74c0fc" }),
		own("dot", "relay=560,600", { parent: "mark", kind: "relay" }),
	] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdfOf([1, 2].map(pageOf)), saved]);
	const drawn = (flow) => page.waitForFunction((f) => { const s = window.reader.surface; return s.flowing === f && s.pages[0].drawn && s.pages[1].drawn; }, flow, { timeout: 8000 }).then(() => h.wait(300));
	const turn = async (flow) => (await page.click(".opc-reader-flow-button"), await drawn(flow));
	await drawn(false);
	// "noted" is linked from a note.
	await page.evaluate(async () => {
		const r = window.reader;
		r.host.refs.of = async () => new Map([["page=1&selection=13,0,13,14", [{ file: { path: "Note.md", basename: "Note" }, line: 0 }]]]);
		await r.refreshRefs();
		r.setMode("arrow");
	});
	await h.wait(300);
	/** Every mark as it is seen: its words, colors and signs (not where it lies). */
	const seen = () => page.evaluate(() => {
		const s = window.reader.surface;
		const marks = {};
		for (const e of s.pages[0].hlEl.querySelectorAll(".opc-reader-hl")) {
			const c = getComputedStyle(e);
			const a = window.reader.shownList(window.reader.bookOf(s)).find((x) => x.key === e.dataset.key);
			marks[e.dataset.key] = [e.className, c.backgroundColor, c.borderBottomWidth, parseFloat(c.borderBottomWidth) ? c.borderBottomColor : "", c.boxShadow, a && s.textOf(a.anchor)].join(" / ");
		}
		const arrows = Array.from(document.querySelectorAll(".opc-reader-arrow")).map((e) => `${e.dataset.key ?? ""} ${getComputedStyle(e.querySelector("path") ?? e).stroke}`).sort();
		return { marks, arrows, squares: s.squareBoxes.length };
	});
	const differ = (a, b) => {
		for (const k of new Set([...Object.keys(a.marks), ...Object.keys(b.marks)])) if (a.marks[k] !== b.marks[k]) return `${k}: ${a.marks[k]} | ${b.marks[k]}`;
		return JSON.stringify([a.arrows, a.squares]) === JSON.stringify([b.arrows, b.squares]) ? null : `arrows ${JSON.stringify([a.arrows, a.squares])} | ${JSON.stringify([b.arrows, b.squares])}`;
	};
	const first = await seen();
	if (Object.keys(first.marks).length !== 6) return `on the page: ${Object.keys(first.marks)}`;
	if (!first.marks.child.includes("rgb(140, 140, 140)") || first.marks.alone.includes("rgb(140, 140, 140)")) return `the grey of a joined underline: ${first.marks.child} | ${first.marks.alone}`;
	if (!first.marks.noted.includes("is-linked") || !first.arrows.length) return "the page does not show the linked place or the arrows";
	await turn(true);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reader-flow-same.png` });
	let d = differ(first, await seen());
	if (d) return `flowing text shows another ${d}`;

	// Made on the flowing text: an underline, an arrow to it; one recolored, one taken away.
	const rect = (sel) => page.evaluate((q) => { const s = window.reader.surface; const l = s.selRects(s.pages[0], q); const [a, b] = [l[0], l.at(-1)]; return [a.left + 1, a.top + a.height / 2, b.right - 1, b.top + b.height / 2]; }, sel);
	const pen = async ([x, y, u, v]) => {
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move((x + u) / 2, (y + v) / 2, { steps: 4 });
		await page.mouse.move(u, v, { steps: 4 });
		await page.mouse.up();
		await h.wait(200);
	};
	await page.evaluate(() => window.reader.setMode("under"));
	await pen(await rect([5, 0, 5, 9]));
	const made = await page.evaluate(() => window.reader.store.all().at(-1));
	if (made.style !== "underline" || !/^page=1&selection=5,0,5,(9|10)$/.test(made.anchor)) return `the underliner made ${JSON.stringify(made)}`;
	await page.evaluate(() => window.reader.setMode("arrow"));
	await h.wait(200);
	const mid = (key) => page.evaluate((k) => { const r = window.reader.surface.rectsOf(k)[0]; return [r.left + r.width / 2, r.top + r.height / 2]; }, key);
	await pen([...(await mid("alone")), ...(await mid(made.id))]);
	if ((await page.evaluate((k) => window.reader.store.get(k)?.parent, made.id)) !== "alone") return "an arrow drawn on the flowing text joins nothing";
	await page.evaluate(() => { const r = window.reader; r.store.update("mark", { color: "#da77f2" }); r.store.remove("area"); r.redrawHighlights(); });
	await h.wait(300);
	const flowing = await seen();
	if (!flowing.marks.alone.includes("rgb(140, 140, 140)") || !flowing.marks[made.id]?.includes("rgb(140, 140, 140)")) return "an arrow does not turn its underlines grey on the flowing text";
	await turn(false);
	d = differ(flowing, await seen());
	if (d) return `the printed page shows another ${d}`;
	// And in the file, opened again as flowing text.
	await h.wait(1500);
	const file = await page.evaluate(() => JSON.parse(window.readerFiles.get("Book.pdf.highlights.json")));
	const kept = file.highlights.map((x) => x.id).sort().join();
	const want = ["mark", "mother", "child", "alone", "noted", "dot", made.id].sort().join();
	if (kept !== want) return `the file has ${kept}`;
	const k = file.highlights.find((x) => x.id === made.id);
	return k.parent === "alone" && k.anchor === made.anchor && file.highlights.find((x) => x.id === "mark").color === "#da77f2" ? null : `the file says ${JSON.stringify(k)}`;
}
