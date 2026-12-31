import { makePdfOf } from "../lib/pdf.mjs";

export const id = "reader-flow-marks";
export const bug = "Reflow in the reader (31 Dec): italics, raised and lowered letters, the PDF's own titles and paragraphs, and two columns written across the page, with highlights on the same letters in both views";

const line = (s, x, y, size = 11, font = "F1") => `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET `;
const FULL = "words that go from the left margin of this page to the right one and so fill the whole";
const COL = "forty letters that fill a narrow column.";
const tagged = (parts) => parts.map(([role, text], m) => `/${role} << /MCID ${m} >> BDC ${text} EMC `).join("");

export async function run(page, h) {
	const one = [
		["H2", line("A heading as small as the text", 60, 700)],
		["P", line(`First ${FULL}`, 60, 680) + line(`second ${FULL}`, 60, 666)],
		["P", line(`Third ${FULL}`, 60, 652) + line("Some ", 60, 638) + line("Escherichia coli", 92, 638, 11, "F3") + line("grows at 10", 180, 638) + line("5", 238, 642, 7) + line("in H", 246, 638) + line("2", 267, 636, 7) + line("O", 272, 638)],
	];
	const two = [line("Across", 60, 740, 20, "F2")];
	for (let k = 0; k < 8; k++) two.push(line(`L${k} ${COL}`, 60, 700 - k * 14), line(`R${k} ${COL}`, 330, 700 - k * 14));
	// Titles without tags: a number in parts, one the PDF's contents name, a large one; a figure and its caption.
	const three = [line("Large one", 60, 740, 15), line(`Zero ${FULL}`, 60, 710), line("ends.", 60, 696), line("4.2.1 The ureter", 60, 682), line(`Alpha ${FULL}`, 60, 668), line("ends.", 60, 654),
		line("Set apart", 60, 640), line(`Beta ${FULL}`, 60, 626), line("ends.", 60, 612), "0.4 0.6 0.9 rg 100 440 140 110 re f 0 g ", line("Fig. 3. The way down.", 100, 422, 9), line(`Gamma ${FULL}`, 60, 390)];
	const pdf = makePdfOf([tagged(one), two.join(""), three.join("")], [one.map(([r]) => r), [], []]);
	const saved = { version: 1, highlights: [
		{ id: "m", anchor: "page=1&selection=5,0,5,11", color: "#ffd43b", text: "x", at: 1 },
		{ id: "k", anchor: "page=2&selection=2,0,2,2", color: "#8ce99a", text: "y", at: 2 },
	] };
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [pdf, saved]);
	const drawn = (flow) => page.waitForFunction((f) => { const s = window.reader.surface; return s.flowing === f && s.pages[0].drawn && s.pages[1].drawn; }, flow, { timeout: 8000 }).then(() => h.wait(250));
	await drawn(false);
	await page.evaluate(() => { window.reader.surface.doc.getOutline = async () => [{ title: "4.1 Set apart", items: [] }, { title: "Other", items: [] }]; });
	const words = () => page.evaluate(() => ["page=1&selection=5,0,5,11", "page=2&selection=2,0,2,2"].map((a) => window.reader.surface.textOf(a)).join("|"));
	const before = await words();
	await page.click(".opc-reader-flow-button");
	await drawn(true);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reader-flow-marks.png` });
	const got = await page.evaluate(() => window.reader.surface.pages.map((p) => {
		const of = (c) => Array.from(p.textEl.querySelectorAll(c)).map((e) => e.textContent.trim()).filter(Boolean).join();
		return {
			blocks: Array.from(p.textEl.children).filter((e) => !e.matches(".opc-flow-number, span")).map((e) => `${e.className.split(" ")[0].slice(9)}${e.dataset.level ?? ""}:${e.textContent.slice(0, 6)}`).join("|"),
			italic: of(".is-italic"), up: of(".is-raised"), low: of(".is-lowered"),
			order: Array.from(p.textEl.querySelectorAll("p span[data-idx]")).map((e) => e.textContent.slice(0, 2)).filter((t) => t.trim()).join(" "),
		};
	}));
	const [a, b] = got;
	if (a.blocks !== "title2:A head|text:First |text:Third ") return `the tags are read as ${a.blocks}`;
	if (a.italic !== "Escherichia coli" || a.up !== "5" || a.low !== "2") return `italic ${a.italic}, raised ${a.up}, lowered ${a.low}`;
	if (b.order !== "L0 L1 L2 L3 L4 L5 L6 L7 R0 R1 R2 R3 R4 R5 R6 R7") return `the columns are read as ${b.order}`;
	await page.evaluate(() => window.reader.surface.goTo("page=3&selection=0,0,0,5"));
	await page.waitForFunction(() => window.reader.surface.pages[2].drawn, null, { timeout: 8000 });
	const c = await page.evaluate(() => Array.from(window.reader.surface.pages[2].textEl.children).filter((e) => !e.matches(".opc-flow-number, span")).map((e) => `${e.matches(".is-caption") ? "caption" : e.className.split(" ")[0].slice(9)}${e.dataset.level ?? ""}:${e.textContent.slice(0, 5)}`).join("|"));
	if (c !== "title2:Large|text:Zero |title3:4.2.1|text:Alpha|title2:Set a|text:Beta |figure:|caption:Fig. |text:Gamma") return `titles, sub-titles and captions are read as ${c}`;
	if ((await words()) !== before) return `highlights have other words: ${before} then ${await words()}`;
	// The raised letter stands higher than its line, and does not make it taller.
	const off = await page.evaluate(() => {
		const p = window.reader.surface.pages[0];
		const [up, low] = [".is-raised", ".is-lowered"].map((c) => p.textEl.querySelector(c));
		const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
		return [mid(up) - mid(up.previousElementSibling), mid(low) - mid(low.previousElementSibling)];
	});
	if (off[0] > -1 || off[1] < 1) return `raised by ${off[0]}, lowered by ${off[1]}`;
	const boxes = await page.evaluate(() => { const s = window.reader.surface; return [s.pages[0], s.pages[1]].map((p) => p.boxes.length); });
	if (!boxes[0] || !boxes[1]) return `highlights drawn: ${boxes}`;
	await page.click(".opc-reader-flow-button");
	await drawn(false);
	return (await words()) === before ? null : "back on the printed page the words differ";
}
