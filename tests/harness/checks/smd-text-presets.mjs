export const id = "smd-text-presets";
export const bug = "Enhanced Markdown (24 and 26 Dec): the text presets have a button of their own with pictures and words; each keeps a deep outline from drifting right (text at least 80% of the column at every level), also with levels past the page's edge; Book = headings, plain text, symbols at the edge, bullets; checkboxes stay; the note's text never changes";
const long = " of the upper urinary tract, a condition that often comes back and that needs to be followed for years with tests and imaging";
const lines = ["# Kidney stones", "", "## Causes", ""];
const add = (d, t) => lines.push("\t".repeat(d) + "- " + t);
add(0, "Metabolic"); add(1, "Calcium"); add(2, "Oxalate"); add(3, "Fourth" + long); add(4, "Fifth" + long); add(5, "Sixth" + long); add(6, "Seventh" + long); add(7, "Eighth" + long);
add(1, "Uric acid"); add(2, "Plain A" + long); add(2, "[ ] Plain task" + long);
add(0, "Infective"); add(1, "Plain B" + long);
const note = lines.join("\n");
export async function run(page) {
	const wait = (ms = 350) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false, showIndex: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	await wait();
	const look = () => page.evaluate(() => {
		const f = window.smd.flow;
		const w = Math.max(...f.placed.filter((p) => p && !p.hidden).map((p) => p.w ?? 0), 1);
		return window.smd.blocks.flatMap((b, i) => {
			const el = document.querySelector(`.opc-smd-sheet .opc-smd-block[data-index="${i}"]`);
			if (!el || b.kind !== "item") return [];
			const body = el.querySelector(".opc-smd-body");
			const cs = getComputedStyle(el);
			return [{ t: b.body.split(" ").slice(0, 2).join(" ").trim(), d: b.depth, look: el.dataset.look ?? "", x: Math.round(f.placed[i].x), text: body.offsetWidth, size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight), sign: el.querySelector(".opc-smd-gutter")?.textContent, check: [...el.querySelectorAll(".opc-smd-check")].filter((c) => c.getClientRects().length).length === 1, rules: el.querySelectorAll(".opc-smd-gutter.is-lines > span").length, w }];
		});
	});
	const plain = await look();
	if (plain.some((x) => x.look)) return "a preset is on by default";
	const full = plain[0].text;
	// The button is there, not a T, and its menu shows each preset with a picture and words.
	const open = () => page.evaluate(() => { const b = document.querySelector(".opc-smd-bar .opc-smd-preset-button"); b?.click(); return !!b; });
	if (!(await open())) return "no button for the text presets on the bar";
	await wait(200);
	const menu = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-pop.opc-smd-preset .opc-smd-choice")].map((r) => ({ id: r.className.match(/opc-smd-preset-(\w+)/)[1], pic: r.querySelectorAll(".opc-smd-preset-line").length, name: r.querySelector(".opc-smd-preset-name")?.textContent, about: r.querySelector(".opc-smd-preset-about")?.textContent, h: r.offsetHeight })));
	if (menu.length < 9 || menu.some((m) => m.pic !== 6 || !m.name || !m.about || m.h < 40)) return `the presets' menu: ${JSON.stringify(menu)}`;
	await page.screenshot({ path: "/tmp/preset-menu.png" });
	// Flowing text joins lines: a check of its own (smd-paragraph).
	for (const { id: p } of menu.slice(1).filter((m) => m.id !== "flow")) {
		if (!(await page.evaluate(() => !!document.querySelector(".opc-smd-pop.opc-smd-preset")))) { await open(); await wait(150); }
		await page.evaluate((c) => document.querySelector(`.opc-smd-pop .opc-smd-preset-${c}`).click(), p);
		await wait();
		const l = await look();
		await page.screenshot({ path: `/tmp/preset-${p}.png` });
		const of = (t) => l.find((x) => x.t.startsWith(t) || x.t.includes(t));
		const thin = l.filter((x) => x.text < full * (p === "textbook" || p === "notes" ? 0.7 : 0.8));
		if (thin.length) return `${p}: the text still loses its width: ${JSON.stringify(thin)} of ${full}`;
		if (!of("task").check) return `${p}: a line's checkbox is gone`;
		if (p === "headings") {
			const got = ["Metabolic", "Calcium", "Oxalate", "Fourth", "Fifth", "Sixth", "Seventh", "Plain A", "Plain B"].map((t) => of(t).look);
			if (got.join() !== "h3,h4,h5,plain,mark1,mark2,list,plain,plain") return `Book: wrong looks ${got}`;
			if (!(of("Metabolic").size > of("Calcium").size && of("Calcium").size > of("Fourth").size)) return "Book: the titles do not get smaller level by level";
		}
		if (p === "numbered" && (of("Eighth").sign !== "1.1.1.1.1.1.1.1" || of("Plain B").sign !== "2.1.1".slice(0, 3))) return `Numbered: wrong numbers ${JSON.stringify(l.map((x) => x.sign))}`;
		if (p === "lines" && (of("Metabolic").rules !== 1 || of("Fourth").rules !== 4)) return "Colored lines: not one line per level";
		if (p === "paper" && !(of("Metabolic").look === "p1" && of("Calcium").look === "p2" && of("Plain A").look === "plain")) return `Paper: wrong looks ${JSON.stringify(l.map((x) => x.look))}`;
	}
	// Levels past the page's edge do not switch a preset off.
	await page.evaluate(() => window.smd.setLook({ preset: "headings", indentMode: "off" }));
	await wait();
	const off = await look();
	if (off.find((x) => x.t.startsWith("Fourth")).look !== "plain" || Math.max(...off.map((x) => x.x)) - Math.min(...off.map((x) => x.x)) > 60) return "a preset does nothing when levels go past the page's edge";
	if ((await page.evaluate(() => window.md.file)) !== note) return "the note's text changed";
	await page.evaluate(() => window.smd.setLook({ preset: "none", indentMode: "normal" }));
	await wait();
	if (JSON.stringify(await look()) !== JSON.stringify(plain)) return "without a preset the note is not as before";
	return "";
}
