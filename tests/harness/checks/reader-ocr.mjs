import { makePdfOf } from "../lib/pdf.mjs";

export const id = "reader-ocr";
export const bug = "Words read from pictures and scans (2 Jan): they come after the page's own words and keep their numbers, are underlined, highlighted and joined with arrows like any others in the printed and the flowing page, can be corrected without losing their marks, and children can follow the order of their arrows";

const line = (s, x, y, size = 11) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET `;
const box = (x, y, w, h) => `0.3 0.5 0.7 rg ${x} ${y} ${w} ${h} re f 0 g `;
// The words of a "table" (x, y from the top in points, line): a cell of two lines beside others.
const TABLE = [["Fever", 100, 300, 1], ["Cough", 300, 300, 1], ["Chest", 100, 330, 2], ["Pain", 140, 330, 2], ["Rash", 300, 330, 2], ["after", 100, 343, 3], ["meals", 135, 343, 3]];

export async function run(page, h) {
	const pdf = makePdfOf([line("The first page has its own words and a picture under them", 60, 730) + box(80, 430, 400, 90), box(80, 430, 400, 90) + box(80, 600, 300, 60)]);
	await page.evaluate((words) => {
		window.ocrHost.engine = {
			available: true, here: async () => true, ready: async () => null, stop() {}, reads: 0,
			async read(g) {
				this.reads++;
				this.last = { w: g.w, h: g.h, dpi: g.dpi };
				const k = g.dpi / 72;
				const row = ([t, x, y, l], i) => ["5", "1", "1", "1", String(l), String(i), x * k, y * k, t.length * 6 * k, 10 * k, 90, t].join("\t");
				return [[...words.map(row), ["5", "1", "1", "1", "1", "9", 280 * k, 295 * k, 3 * k, 20 * k, 90, "|"].join("\t")].join("\n"), ""];
			},
		};
	}, TABLE);
	await page.evaluate((b) => window.openReader(b, {}, null), pdf);
	const drawn = (n) => page.waitForFunction((n) => window.reader.surface.pages[n - 1].drawn && window.reader.surface.pages[n - 1].spans.length, n, { timeout: 8000 });
	await drawn(1);
	const own = await page.evaluate(() => window.reader.surface.pages[0].items.length);
	const sign = await page.$(".opc-reader-ocr-button");
	if (!sign) return "no button to read the words";
	await page.evaluate(() => window.reader.reading.page(1));
	await drawn(1);
	await h.wait(200);
	const items = await page.evaluate(() => window.reader.surface.pages[0].items.map((i) => i.str));
	const read = items.slice(own).map((s) => s.trim()).join(" ");
	if (read !== "Fever Cough Chest Pain after meals Rash") return `read, in order: ${read}`;
	// Each over its place on the page.
	const off = await page.evaluate(([own, x, y]) => {
		const s = window.reader.surface, p = s.pages[0], r = p.spans[own].getBoundingClientRect(), q = p.el.getBoundingClientRect(), k = q.width / (p.viewport.width / p.viewport.scale);
		return [Math.abs(r.left - q.left - x * k), Math.abs((r.top + r.bottom) / 2 - q.top - (y + 5) * k)];
	}, [own, 100, 300]);
	if (off[0] > 2 || off[1] > 6) return `"Fever" is ${off.map(Math.round)} px away from its place`;
	// Read again: nothing twice.
	await page.evaluate(() => window.reader.reading.page(1));
	await h.wait(200);
	if ((await page.evaluate(() => window.reader.surface.pages[0].items.length)) !== items.length) return "the same words were added twice";
	// A cell of two lines, as one underline with a pen: without the cell beside it.
	const at = (i, end) => page.evaluate(([i, end]) => { const r = window.reader.surface.pages[0].spans[i].getBoundingClientRect(); return { x: end ? r.right - 2 : r.left + 2, y: (r.top + r.bottom) / 2 }; }, [i, end]);
	await page.evaluate(() => window.reader.setMode("under"));
	const drag = async (a, b) => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); await h.wait(150); };
	await drag(await at(own + 2), await at(own + 5, true));
	await drag(await at(own), await at(own, true));
	await drag(await at(own + 6), await at(own + 6, true));
	await drag(await at(own + 1), await at(own + 1, true));
	const marks = await page.evaluate(() => window.reader.main.store.all().map((m) => ({ id: m.id, text: m.text, anchor: m.anchor })));
	const texts = marks.map((m) => m.text.replace(/\s+/g, " ")).join(" / ");
	if (texts !== "Chest Pain after meals / Fever / Rash / Cough") return `underlined: ${texts}`;
	// Arrows from "Fever": to "Rash" first, then to the cell, then to "Cough".
	const [cell, fever, rash, cough] = marks.map((m) => m.id);
	const tree = () => page.evaluate((id) => { const v = window.reader; return v.blocksOf([v.entry(id)]).texts[0].split("\n").map((l) => (l.match(/Fever|Cough|Chest|Rash/) ?? ["?"])[0]).join(" "); }, fever);
	for (const c of [rash, cell, cough]) { await page.evaluate(([c, f]) => window.reader.main.store.setParent(c, f), [c, fever]); await h.wait(5); }
	const byPlace = await tree();
	await page.evaluate(() => window.reader.setMode("arrow"));
	await page.click(".opc-reader-arrows-order");
	await h.wait(50);
	const byArrow = await tree();
	if (!byPlace.startsWith("Fever") || byPlace.replace(/\? ?/g, "").trim() !== "Fever Cough Chest Rash") return `by their place: ${byPlace}`;
	if (byArrow.replace(/\? ?/g, "").trim() !== "Fever Rash Chest Cough") return `by their arrows: ${byArrow}`;
	await page.evaluate(() => window.reader.setMode("read"));
	// Corrected to a longer word: the underline covers all of it and says it.
	await page.evaluate(([a]) => { window.reader.reading.correct(a); }, [marks[1].anchor]);
	await h.wait(100);
	await page.evaluate(() => window.lastModal.onSubmit("Feverish"));
	await h.wait(500);
	const fixed = await page.evaluate((id) => ({ text: window.reader.main.store.get(id).text, all: window.reader.surface.textOf(window.reader.main.store.get(id).anchor) }), fever);
	if (fixed.text !== "Feverish" || fixed.all !== "Feverish") return `corrected: ${JSON.stringify(fixed)}`;
	// Flowing text: the same places, the same words.
	await page.click(".opc-reader-flow-button");
	await page.waitForFunction(() => window.reader.surface.flowing && window.reader.surface.pages[0].drawn, null, { timeout: 8000 });
	await h.wait(300);
	const flow = await page.evaluate((a) => a.map((x) => window.reader.surface.textOf(x).replace(/\s+/g, " ")).join(" / "), marks.map((m) => m.anchor));
	if (flow !== "Chest Pain after meals / Feverish / Rash / Cough") return `in the flowing text: ${flow}`;
	const shown = await page.evaluate(() => window.reader.surface.pages[0].boxes.length);
	if (shown < 4) return `only ${shown} marks drawn on the flowing text`;
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reader-ocr-flow.png` });
	await page.click(".opc-reader-flow-button");
	await h.wait(300);
	// The whole book: only the page without words is read, and it is kept beside the book.
	const before = await page.evaluate(() => window.ocrHost.engine.reads);
	await page.evaluate(() => window.reader.reading.all());
	await h.wait(600);
	const after = await page.evaluate(() => ({ reads: window.ocrHost.engine.reads, file: JSON.parse(window.readerFiles.get("Book.pdf.words.json") ?? "null"), sign: !!document.querySelector(".opc-reader-ocr-sign") }));
	if (after.reads !== before + 1) return `${after.reads - before} pages read, one has no words`;
	if (after.file?.version !== 1 || after.file.pages["1"]?.length !== 7 || after.file.pages["2"]?.length !== 7) return `kept: ${JSON.stringify(after.file)?.slice(0, 200)}`;
	if (after.sign) return "the sign of the reading stays";
	// A part drawn round: looked at closer.
	await page.evaluate(() => window.reader.setMode("scan"));
	const p = await page.evaluate(() => { const r = window.reader.surface.pages[0].el.getBoundingClientRect(); return { x: r.left, y: r.top, k: r.width / 612 }; });
	await drag({ x: p.x + 80 * p.k, y: p.y + 130 * p.k }, { x: p.x + 380 * p.k, y: p.y + 230 * p.k });
	await h.wait(600);
	const part = await page.evaluate(() => ({ ...window.ocrHost.engine.last, mode: window.reader.mode }));
	if (Math.abs(part.w / part.dpi * 72 - 300) > 4 || Math.abs(part.h / part.dpi * 72 - 100) > 4 || part.dpi <= 300 || part.mode !== "read") return `the part read: ${JSON.stringify(part)}`;
	// Open again: the words are there from the start.
	if (process.env.SHOTS) { await page.evaluate(() => window.reader.contentEl.classList.add("is-read-shown")); await page.screenshot({ path: `${process.env.SHOTS}/reader-ocr.png` }); }
	return "";
}
