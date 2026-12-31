export const id = "smd-font-lines";
export const bug = "Enhanced Markdown (30 Dec): a chosen font reaches the text although the theme gives paragraphs and lists their own (only the headings changed); the whole note selected at once; lines above headings in every way the pages stand, with a thickness; a page size of one's own; reading without pages from the bar";
const note = ["# Title", "", "First words here with **bold** and `code`", "", "- Ultrasound", "\t- Radiograph", "", "## Second", "", "| a | b |", "|---|---|", "| c | d |", "", ...Array.from({ length: 30 }, (_, i) => `Paragraph number ${i} with some words to fill the page.\n`), "## Third", "", "Last words"].join("\n");
export async function run(page, h) {
	// What many themes (and Obsidian's reading view) do.
	await page.addStyleTag({ content: ".markdown-rendered p, .markdown-rendered li, .markdown-rendered td, .markdown-rendered strong, body .opc-smd-body { font-family: 'Liberation Sans' !important; } .markdown-rendered code { font-family: 'Liberation Mono'; }" });
	await page.evaluate((t) => window.openMd(t), note);
	// (The whole check at once is slow: wait for the words, not for a time.)
	await page.waitForFunction(() => document.querySelector(".opc-smd-sheet:not(.opc-smd-measure) .opc-smd-block code"), null, { timeout: 10000 });
	await h.wait(300);
	const shot = async (n) => process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/smdfont-${n}.png` }));
	const click = (sel) => page.evaluate((s) => { const b = document.querySelector(s); b?.click(); return !!b; }, sel);
	const fonts = () => page.evaluate(() => Object.fromEntries([["p", "p"], ["bold", "strong"], ["item", ".is-item .opc-smd-body"], ["cell", "td"], ["head", "h1"], ["code", "code"]].map(([k, s]) => {
		const el = document.querySelector(`.opc-smd-sheet:not(.opc-smd-measure) .opc-smd-block ${s}, .opc-smd-sheet:not(.opc-smd-measure) .opc-smd-block${s}`);
		return [k, el ? getComputedStyle(el.querySelector("p") ?? el).fontFamily : "none"];
	})));

	// 1. The font, from the button on the bar with nothing selected.
	if (!(await click(".opc-smd-font-button"))) return "no font button";
	const chosen = await page.evaluate(() => { const b = [...document.querySelectorAll(".opc-smd-font-one")].find((x) => /Serif|Times|Georgia|Cambria/.test(x.textContent)); b?.click(); return b?.textContent ?? ""; });
	if (!chosen) return "the font menu has no serif font to try";
	const f = await fonts();
	for (const k of ["p", "bold", "item", "cell", "head"]) if (!f[k].includes(chosen)) return `the chosen font does not reach ${k}: ${JSON.stringify(f)}`;
	if (f.code.includes(chosen)) return "code lost its own font";
	await page.evaluate(() => document.querySelector(".opc-smd-pop")?.remove());
	await shot("font");

	// 2. All the lines at once, and a font for them.
	await page.evaluate(() => window.smd.setLineFont([2], { font: "Liberation Mono" }));
	if (!(await click(".opc-smd-select-all"))) return "no button that selects the whole note";
	const sel = await page.evaluate(() => [window.smd.selected.size, window.smd.views.filter(Boolean).length]);
	if (sel[0] !== sel[1]) return `not every line is selected: ${sel}`;
	await shot("all");
	if (!(await click(".opc-smd-line-font"))) return "no font among the tools of the selected lines";
	const again = await page.evaluate(() => { const b = [...document.querySelectorAll(".opc-smd-font-one")].find((x) => /Mono/.test(x.textContent)) ?? document.querySelector(".opc-smd-font-one:not(.is-active)"); b?.click(); return b?.textContent ?? ""; });
	const f2 = await fonts();
	for (const k of ["p", "item", "head"]) if (!f2[k].includes(again)) return `with every line selected the font does not reach ${k}: ${again} ${JSON.stringify(f2)}`;
	if (await page.evaluate(() => (window.smd.inkFile.fonts ?? []).some((x) => x.font))) return "a line kept its own font though the whole note was given one";
	await page.evaluate(() => { document.querySelector(".opc-smd-pop")?.remove(); document.querySelector(".opc-smd-select-all").click(); });
	if (await page.evaluate(() => window.smd.selected.size)) return "a second tap does not let the lines go";

	// 3. Lines above headings, whatever the pages.
	const rules = () => page.evaluate(() => [...document.querySelectorAll(".opc-smd-rule.is-section")].map((e) => ({ t: getComputedStyle(e).borderTopWidth, c: getComputedStyle(e).borderTopColor })));
	if ((await rules()).length) return "lines above headings before they were asked for";
	await click(".opc-smd-rules-button");
	if (!(await click(".opc-smd-rules-on")) || !(await click(".opc-smd-rules-size-8"))) return "the lines' menu has no On or thickness";
	await page.addStyleTag({ content: "h2 { color: rgb(200, 30, 30); }" });
	const ways = { down: { across: false, three: false, columns: 1 }, across: { across: true, three: false }, columns: { across: false, columns: 2 }, three: { three: true, columns: 1 } };
	for (const [name, lay] of Object.entries(ways)) for (const continuous of [false, true]) {
		await page.evaluate(([l, c]) => { window.smd.setLook({ continuous: c }); window.smd.setLayout(l); }, [lay, continuous]);
		const r = await rules();
		if (!r.length || r.some((x) => x.t !== "8px" || x.c !== "rgb(200, 30, 30)")) return `lines above headings, ${name}${continuous ? ", continuous" : ""}: ${JSON.stringify(r)}`;
	}
	await page.evaluate(() => { window.smd.setLayout({ three: false, across: false, columns: 1 }); window.smd.setLook({ continuous: false }); });
	await page.evaluate(() => { document.querySelector(".opc-smd-pop")?.remove(); window.smd.fitWidth(); });
	await shot("rules");

	// 4. Continuous, from the bar.
	const sheets = () => page.evaluate(() => window.smd.flow.sheets.map((s) => ({ w: s.width, h: s.height })));
	if ((await sheets()).length < 2) return "the note should take more than one page";
	await click(".opc-smd-continuous-button");
	if ((await sheets()).length !== 1) return "the button on the bar does not take the pages away";
	await click(".opc-smd-continuous-button");

	// 5. A page of one's own.
	await click(".opc-smd-page-button");
	if (!(await click(".opc-smd-format-custom"))) return "no page size of one's own";
	const type = (sel, v) => page.evaluate(([s, v]) => { const f = document.querySelector(s); if (!f) return false; f.value = v; f.dispatchEvent(new Event("change", { bubbles: true })); return true; }, [sel, v]);
	if (!(await type(".opc-smd-formatW", "300")) || !(await type(".opc-smd-formatH", "160"))) return "no width and height to write";
	await shot("format");
	const own = (await sheets())[0];
	const mm = 96 / 25.4;
	if (Math.abs(own.w - 300 * mm) > 2 || Math.abs(own.h - 160 * mm) > 2) return `the page is not 300 x 160 mm: ${JSON.stringify(own)}`;
	await page.evaluate(() => window.smd.setLayout({ landscape: true }));
	const turned = (await sheets())[0];
	if (Math.abs(turned.w - 160 * mm) > 2) return `turned, the page is not 160 mm wide: ${JSON.stringify(turned)}`;
	return "";
}
