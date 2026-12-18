import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-arrows-perf";
export const bug = "Reader arrows on a 400-page PDF with 4,800 highlights and 4,400 arrows: nothing drawn while off, drawing them stays fast (18 Dec: must cost almost nothing)";

export async function run(page, h) {
	const highlights = [];
	for (let p = 1; p <= 400; p++)
		for (let l = 1; l <= 12; l++) {
			const id = `h${p}_${l}`;
			// Each line is a child of the first line of its page; every first line of a page is a child of the one 3 pages before.
			const parent = l > 1 ? `h${p}_1` : p > 3 ? `h${p - 3}_1` : undefined;
			highlights.push({ id, anchor: `page=${p}&selection=${l - 1},0,${l - 1},20`, color: "#74c0fc", text: `line ${l}`, at: p * 100 + l, ...(parent ? { parent } : {}) });
		}
	await page.evaluate(([b, s]) => window.openReader(b, {}, s), [makePdf(400, 12), { version: 1, highlights }]);
	await h.wait(1500);
	if (await page.$(".opc-reader-arrows")) return "arrows drawn while off";
	const t0 = await page.evaluate(async () => {
		const t = performance.now();
		[...document.querySelectorAll(".opc-reader-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith("Arrows between")).click();
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		return performance.now() - t;
	});
	const shown = await page.$$eval(".opc-reader-arrow", (l) => l.length);
	if (shown < 11 || shown > 200) return `${shown} arrows drawn: only those of the pages drawn should be`;
	if (t0 > 250) return `turning arrows on took ${Math.round(t0)} ms`;
	// Moving through the book with arrows on: each frame stays short.
	const worst = await page.evaluate(async () => {
		const el = window.reader.surface.el;
		let worst = 0;
		for (let i = 0; i < 40; i++) {
			const t = performance.now();
			el.scrollTop += 600;
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			worst = Math.max(worst, performance.now() - t);
		}
		return worst;
	});
	if (worst > 400) return `a frame while scrolling with arrows on took ${Math.round(worst)} ms`;
	console.log(`      on in ${Math.round(t0)} ms, ${shown} arrows drawn, worst scroll step ${Math.round(worst)} ms`);
}
