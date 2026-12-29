export const id = "smd-paragraph";
export const bug = "Enhanced Markdown (29 Dec): the lines under a line as one paragraph: full stops and capitals only drawn, links and the note's text untouched, its line above it or opening it in bold; words can be selected, a tap picks the line, it goes on on the next page, back to text; preset Flowing text does it for a whole note, short lines stay a list";
const long = " of the upper urinary tract that often comes back and needs years of tests";
const note = [
	"# Stones", "", "- Causes", "\t- [[Book.pdf#page=4|Book, p.4]] calcium in the urine" + long, "\t\t- [[Oxalate]] is another one" + long, "\t- two groups:", "\t\t- pH low" + long, "\t\t- infections" + long + "!",
	"- Signs", "\t- pain", "\t- fever", "\t- blood", "- After", ...Array.from({ length: 24 }, (_, i) => `\t- line ${i} is said here and goes on${long}${long}${long}`),
].join("\n");
export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const wait = (ms = 500) => page.waitForTimeout(ms);
	const shot = (n) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);
	await page.evaluate((t) => window.openMd(t, { portals: false, showIndex: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	await wait();
	const at = (s) => page.evaluate((s) => window.smd.blocks.findIndex((b) => b.body.startsWith(s)), s);
	const parts = () =>
		page.evaluate(() =>
			[...document.querySelectorAll(".opc-smd-sheet > .opc-smd-conv.is-para:not(.opc-smd-piece)")].map((p) => {
				const col = p.getBoundingClientRect();
				return {
					w: p.offsetWidth,
					h: p.offsetHeight,
					inner: p.firstElementChild.offsetHeight,
					left: Math.round(col.left),
					icon: getComputedStyle(p.querySelector(".opc-smd-conv-icon")).display !== "none",
					says: [...p.querySelectorAll(".is-sentence")].map((s) => ({ i: Number(s.dataset.index), text: s.textContent, end: getComputedStyle(s, "::after").content.replace(/"/g, ""), cap: s.querySelector(".opc-smd-cap")?.textContent ?? "", lines: s.getClientRects().length, weight: getComputedStyle(s).fontWeight, display: getComputedStyle(s).display, link: !!s.querySelector("a") })),
				};
			}),
		);
	const causes = await at("Causes");
	await page.evaluate((i) => { window.smd.select([i]); window.smd.convertSelection("para", "children", 0); }, causes);
	await wait();
	let p = (await parts())[0];
	await shot("para-line");
	if (!p || p.says.length !== 5) return `no paragraph of the five lines: ${JSON.stringify(p)}`;
	const [a, b, c, d, e] = p.says;
	if (p.says.some((s) => Number(s.weight) > 500)) return "only a line that opens the paragraph is bold";
	if (p.says.some((s) => s.display !== "inline")) return "the sentences do not run on";
	if (!(b.i && p.says.some((s) => s.lines > 1))) return "the sentences do not wrap as one text";
	if (a.cap !== "calcium" || a.end !== "." || !a.text.includes("Book, p.4 calcium")) return `after a page link the first word takes a capital, only drawn: ${JSON.stringify(a)}`;
	if (b.cap || b.end !== ".") return `a link that is a word stays as written: ${JSON.stringify(b)}`;
	if (c.end === "." || d.cap || e.end === ".") return `colon, pH and ! are kept: ${JSON.stringify([c, d, e])}`;
	if ((await page.evaluate(() => window.md.file)) !== note) return "the note's text changed";
	// Words are selected by a hold, across sentences; a tap picks the line.
	const word = (cls) => page.evaluate((s) => { const r = document.querySelector(s).getClientRects()[0]; return [r.left + r.width / 2, r.top + r.height / 2]; }, cls);
	const from = await word(`.is-para [data-index="${a.i}"] .opc-smd-cap`);
	const to = await page.evaluate((i) => { const r = [...document.querySelector(`.is-para [data-index="${i}"]`).getClientRects()].pop(); return [r.right - 20, r.top + r.height / 2]; }, b.i);
	await page.mouse.move(...from);
	await page.mouse.down();
	await wait(700);
	await page.mouse.move(to[0], to[1], { steps: 6 });
	await wait(100);
	const sel = await page.evaluate(() => window.smd.textSel);
	await page.mouse.up();
	await shot("para-select");
	if (!sel || sel.a.i !== a.i || sel.z.i !== b.i || !sel.a.at) return `text not selected across the sentences: ${JSON.stringify(sel)}`;
	await page.evaluate(() => window.smd.setTextSel(null));
	await wait(200);
	const tap = await word(`.is-para [data-index="${d.i}"] p`);
	await page.mouse.click(...tap);
	await wait(300);
	const picked = await page.evaluate(() => [...window.smd.selected]);
	if (picked.join() !== String(d.i)) return `a tap should pick the sentence's line: ${picked}`;
	await page.evaluate(() => window.smd.select([]));
	// Its line opens it in bold, from its menu; then back to text.
	const conv = await page.evaluate(() => document.querySelector(".opc-smd-conv.is-para").dataset.conv);
	await page.evaluate((id) => window.smd.setPartStyle(id, { lead: "bold" }), conv);
	await wait();
	p = (await parts())[0];
	await shot("para-bold");
	if (p.says[0].i !== causes || Number(p.says[0].weight) < 600 || Number(p.says[1].weight) > 500 || p.says[0].end !== ".") return `the line should open the paragraph in bold: ${JSON.stringify(p.says.slice(0, 2))}`;
	await page.evaluate((id) => window.smd.unconvert(id), conv);
	await wait();
	if ((await parts()).length) return "not back to text";
	// A long one goes on on the next page, no line lost.
	await page.evaluate((i) => { window.smd.select([i]); window.smd.convertSelection("para", "children", 0); }, await at("After"));
	await wait();
	const pieces = await page.evaluate(() => ({ n: document.querySelectorAll(".opc-smd-conv.is-para.opc-smd-piece").length, sheets: [...new Set(window.smd.flow.sheets.map((s) => Math.round(s.height)))].length }));
	if (pieces.n < 1 || pieces.sheets !== 1) return `a long paragraph should go on on the next page: ${JSON.stringify(pieces)}`;
	await page.evaluate(() => window.smd.unconvert(document.querySelector(".opc-smd-conv.is-para").dataset.conv));
	await wait();
	// The whole note by itself.
	await page.evaluate(() => window.smd.setLook({ preset: "flow" }));
	await wait(900);
	const all = await parts();
	await shot("para-flow");
	if (!all.length || all[0].says[0].i !== causes || Number(all[0].says[0].weight) < 600) return `Flowing text: the first branch is not a paragraph: ${JSON.stringify(all[0])}`;
	const pain = await at("pain");
	if (all.some((x) => x.says.slice(1).some((s) => Number(s.weight) > 500))) return "Flowing text: only the titles are bold";
	if (all.some((x) => x.says.some((s) => s.i === pain))) return "Flowing text: short lines should stay a list";
	if (all.length < 3 || all.some((x) => x.icon)) return `Flowing text: long branches parted, no menus: ${all.length}`;
	if (await page.evaluate(() => (window.smd.inkFile.convs ?? []).length)) return "Flowing text was kept with the note";
	await page.evaluate(() => window.smd.setLook({ preset: "none" }));
	await wait(700);
	if ((await parts()).length) return "the preset does not go off";
	if ((await page.evaluate(() => window.md.file)) !== note) return "the note's text changed";
	return errors.length ? `errors: ${errors.join("; ")}` : "";
}
