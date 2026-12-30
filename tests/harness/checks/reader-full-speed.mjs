import { makePdf } from "../lib/pdf.mjs";

export const id = "reader-full-speed";
export const bug = "Full screen in the reader was slow (29 Dec): one redraw for the change of size, the page never white meanwhile, nothing written while scrolling on the same page, no page-wide :has() rule, a quick scroll does not draw the pages passed over";

export async function run(page, h) {
	await page.evaluate((b) => window.openReader(b, {}, null), makePdf(120, 30));
	await h.wait(1200);
	// Obsidian changes the size in steps (side bars, header): here three, 30 ms apart.
	const got = await page.evaluate(async () => {
		const s = window.reader.surface;
		let layouts = 0;
		const real = s.relayout.bind(s);
		s.relayout = (...a) => (layouts++, real(...a));
		const stage = window.reader.contentEl;
		stage.style.width = "700px";
		await new Promise((r) => setTimeout(r, 700));
		layouts = 0;
		let white = 0;
		let on = true;
		const watch = () => {
			const el = s.pages[0].el;
			if (!el.querySelector("canvas")) white++;
			if (on) requestAnimationFrame(watch);
		};
		watch();
		window.reader.setFull(true);
		for (const w of [850, 1000, 1200]) {
			stage.style.width = `${w}px`;
			await new Promise((r) => setTimeout(r, 30));
		}
		await new Promise((r) => setTimeout(r, 900));
		on = false;
		return { layouts, white, sharp: s.pages[0].drawn, canvases: s.pages[0].el.querySelectorAll(".opc-pdf-canvas").length, width: s.pages[0].el.offsetWidth };
	});
	if (got.layouts !== 1) return `entering full screen laid the book out ${got.layouts} times`;
	if (got.white) return `the page was white for ${got.white} frames`;
	if (!got.sharp || got.canvases !== 1 || got.width < 1100) return `not drawn again at the new size: ${JSON.stringify(got)}`;
	const rules = await page.evaluate(() => {
		const out = [];
		for (const sheet of document.styleSheets) for (const r of sheet.cssRules) if (r.selectorText?.includes(":has(") && r.selectorText.includes("opc-reader")) out.push(r.selectorText);
		return out;
	});
	if (rules.length) return `:has() in the reader's rules: ${rules[0]}`;
	// Reading on inside one page writes nothing in the bar; the holders are lifted and put back.
	const writes = await page.evaluate(async () => {
		let n = 0;
		const obs = new MutationObserver((l) => (n += l.length));
		obs.observe(document.querySelector(".opc-reader-bar"), { childList: true, subtree: true, characterData: true });
		const el = window.reader.surface.el;
		for (let i = 0; i < 20; i++) {
			el.scrollTop += 10;
			await new Promise((r) => requestAnimationFrame(r));
		}
		obs.disconnect();
		return n;
	});
	if (writes) return `${writes} writes in the bar while scrolling inside a page`;
	const passed = await page.evaluate(async () => {
		const s = window.reader.surface;
		let drawn = 0;
		const real = s.draw.bind(s);
		s.draw = (p) => (drawn++, real(p));
		for (let i = 0; i < 60; i++) {
			s.el.scrollTop += 1500;
			await new Promise((r) => requestAnimationFrame(r));
		}
		await new Promise((r) => setTimeout(r, 900));
		return { drawn, here: s.pages[s.currentPageNumber() - 1].drawn };
	});
	if (!passed.here) return "after a quick scroll the page read is not drawn";
	console.log(`      quick scroll over 60 screens: ${passed.drawn} pages drawn`);
	await page.evaluate(() => window.reader.setFull(false));
	if (await page.$(".opc-reader-full-holder")) return "the elements round the reader stay lifted after full screen";
}
