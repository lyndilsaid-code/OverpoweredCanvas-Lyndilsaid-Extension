import { makePdfOf } from "../lib/pdf.mjs";

export const id = "reader-flow-there";
export const bug = "Reflow there and back (31 Dec): the word touched last stays where it is on screen and flashes in the other view, both ways, else the first word in sight; a page that may have lost words, letters or pictures says so, with a button to the printed page; the others say nothing";

const line = (s, x, y, size = 11, font = "F1") => `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET `;
const pageOf = (n) => Array.from({ length: 12 }, (_, k) => line(`Part ${k} of page ${n} says that the brown house stands near the river and its garden`, 60, 730 - k * 50) + line(`and goes on ${k} until it ends.`, 60, 716 - k * 50)).join("");

export async function run(page, h) {
	await page.evaluate((b) => window.openReader(b, {}, null), makePdfOf([1, 2, 3, 4, 5].map(pageOf)));
	const drawn = (flow, n) => page.waitForFunction(([f, n]) => { const s = window.reader.surface; return s.flowing === f && s.pages[n - 1].drawn; }, [flow, n], { timeout: 8000 });
	const turn = async (flow, n) => (await page.click(".opc-reader-flow-button"), await drawn(flow, n), await h.wait(350));
	await drawn(false, 1);
	// The word "house" of an item: where it is, and what flashes.
	const word = (n, i, w = "house") => page.evaluate(([n, i, w]) => {
		const s = window.reader.surface;
		const t = s.pages[n - 1].spans[i].textContent;
		const r = s.selRects(s.pages[n - 1], [i, t.indexOf(w), i, t.indexOf(w) + w.length])[0];
		const f = document.querySelector(".opc-reader-flash.is-here")?.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top, h: r.height, off: f ? Math.max(Math.abs(f.left - r.left), Math.abs(f.top - r.top), Math.abs(f.width - r.width)) : null };
	}, [n, i, w]);
	const itemOf = (n, k) => page.evaluate(([n, k]) => window.reader.surface.pages[n - 1].spans.findIndex((s) => s.textContent.startsWith(`Part ${k} `)), [n, k]);
	await page.evaluate(() => { const s = window.reader.surface; s.el.scrollTop = s.pages[2].el.offsetTop + 60; });
	await drawn(false, 3);
	await h.wait(300);
	const i = await itemOf(3, 5);
	let a = await word(3, i);
	await page.mouse.click(a.x, a.y + a.h / 2);
	for (const flow of [true, false, true, false]) {
		await turn(flow, 3);
		const b = await word(3, i);
		if (Math.abs(b.y - a.y) > 4) return `the word touched moved from ${a.y} to ${b.y} (${flow ? "to" : "from"} the flowing text)`;
		if (b.off === null || b.off > 2) return `it does not flash (${b.off}, ${flow ? "to" : "from"} the flowing text)`;
		if (flow && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reader-flow-there.png` });
	}
	// Touched on the flowing text, then back.
	await turn(true, 3);
	const j = await itemOf(3, 4);
	a = await word(3, j, "river");
	await page.mouse.click(a.x, a.y + a.h / 2);
	await turn(false, 3);
	const c = await word(3, j, "river");
	if (Math.abs(c.y - a.y) > 4 || c.off === null || c.off > 2) return `a word touched on the flowing text: ${a.y} then ${c.y}, flash ${c.off}`;
	// Read on without touching: the first word in sight.
	await turn(true, 3);
	await page.mouse.move(600, 400);
	await page.mouse.wheel(0, 30);
	await h.wait(200);
	if (await page.evaluate(() => window.reader.surface.wordAtHand())) return "a word touched before scrolling is still held";
	await page.evaluate(() => { const s = window.reader.surface; s.el.scrollTop = 120; });
	await drawn(true, 1);
	await h.wait(300);
	if (await page.evaluate(() => window.reader.surface.wordAtHand())) return "a word out of sight is still held";
	const top = await page.evaluate(() => window.reader.surface.topWord());
	const yOf = () => page.evaluate((t) => { const s = window.reader.surface; return s.wordBox(t).top - s.el.getBoundingClientRect().top; }, top);
	const y0 = await yOf();
	await turn(false, top.n);
	const y1 = await yOf();
	if (Math.abs(y1 - y0) > 4) return `the first word in sight moved from ${y0} to ${y1}`;
	// A page whose letters have no meaning, and one with a picture and words left out.
	if (await page.$(".opc-flow-loss")) return "a warning on the printed page";
	await page.evaluate(async () => {
		const s = window.reader.surface;
		const one = await s.doc.getPage(5);
		const real = one.getTextContent.bind(one);
		one.getTextContent = async (o) => { const c = await real(o); return { ...c, items: c.items.map((it, k) => (k < 6 && it.str ? { ...it, str: it.str.replace(/[a-z]/g, "\ue101") } : it)) }; };
	});
	await turn(true, top.n);
	await page.evaluate(() => { const s = window.reader.surface; s.goToPage(5); });
	await drawn(true, 5);
	await h.wait(300);
	const signs = await page.$$eval(".opc-flow-loss", (l) => l.map((e) => `${e.closest(".opc-pdf-page").querySelector(".opc-flow-number").textContent}: ${e.textContent}`));
	if (signs.length !== 1 || !/^5: .*Letters the PDF does not explain: \d+/.test(signs[0])) return `warnings: ${JSON.stringify(signs)}`;
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reader-flow-loss.png` });
	await page.click(".opc-flow-loss button");
	await drawn(false, 5);
	await h.wait(300);
	const at = await page.evaluate(() => { const f = document.querySelector(".opc-reader-flash.is-here"); const r = f?.getBoundingClientRect(); return f ? [window.reader.surface.pages.findIndex((p) => p.el.contains(f)) + 1, r.top > 40 && r.bottom < 768] : null; });
	return at?.[0] === 5 && at[1] ? null : `the warning's button leads to ${JSON.stringify(at)}`;
}
