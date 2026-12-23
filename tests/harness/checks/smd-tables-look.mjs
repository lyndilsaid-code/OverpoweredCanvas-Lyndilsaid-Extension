export const id = "smd-tables-look";
export const bug = "Enhanced Markdown tables (23 Dec, session 5): text in the note's font and color, colors as cell backgrounds by family (sisters share a color, another mother's children another), the note's own Tables and diagrams menu (over settings, under a part), a part past the edge slides alone while the page stays still, a tap on a box of a shrunk table zooms on it, deeper levels smaller, start at the line's indent, border thickness, portals off by default";
const long = (w) => Array.from({ length: 14 }, (_, i) => `${w}${i}`).join(" ");
const note = [
	"# Heart",
	"",
	"- Top line",
	"\t- Chambers",
	"\t\t- Atria",
	"\t\t\t- Right atrium " + long("r"),
	"\t\t\t- Left atrium " + long("l"),
	"\t\t- Ventricles",
	"\t\t\t- Right ventricle " + long("v"),
	"\t\t\t- Left ventricle " + long("w"),
	"",
	"Closing words.",
].join("\n");
export async function run(page) {
	await page.evaluate((t) => window.openMd(t, { portals: false, convTarget: "self" }), note);
	await page.addStyleTag({ content: "body .opc-smd .opc-smd-sheet { font-family: Georgia; color: rgb(10, 20, 30); } table, td, th { font-size: 9px; font-family: monospace; color: rgb(200, 0, 0); }" });
	await page.evaluate(() => window.smd.fitWidth());
	const wait = (ms = 250) => page.waitForTimeout(ms);
	const idx = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b), body);
	const chambers = await idx("Chambers");
	await page.evaluate((i) => {
		window.smd.select([i]);
		window.smd.convertSelection("table");
	}, chambers);
	await wait(500);
	const look = () =>
		page.evaluate(() => {
			const conv = document.querySelector(".opc-smd-sheet .opc-smd-conv");
			if (!conv) return null;
			const cells = [...conv.querySelectorAll("td")].map((td) => ({ text: td.textContent.trim().split(" ").slice(0, 2).join(" "), color: td.style.getPropertyValue("--opc-smd-color"), bg: getComputedStyle(td).backgroundColor }));
			const node = conv.querySelector(".opc-smd-conv-node");
			const cs = getComputedStyle(node);
			const td = getComputedStyle(conv.querySelector("td"));
			return { cls: conv.className, cells, font: cs.fontFamily, color: td.color, tdSize: td.fontSize, border: td.borderTopWidth, scale: window.smd.convViews.values().next().value.scale };
		});
	let l = await look();
	if (!l) return "no table after converting";
	// 1. The note's text look, not the theme's table look.
	if (!/Georgia/.test(l.font)) return `table text is in ${l.font}, not the note's font`;
	if (l.color !== "rgb(10, 20, 30)") return `table text color is ${l.color}, not the note's`;
	if (l.tdSize === "9px") return "table cells took the theme's table font size";
	// 2. Colors as backgrounds by family: Atria's children share one color, Ventricles' children another.
	if (!/is-paint-fill/.test(l.cls) || !/is-by-family/.test(l.cls)) return `colors are not backgrounds by family by default: ${l.cls}`;
	const col = (t) => l.cells.find((c) => c.text.startsWith(t))?.color;
	if (!col("Right atrium") || col("Right atrium") !== col("Left atrium")) return `sisters of one mother have different colors: ${JSON.stringify(l.cells)}`;
	if (col("Right atrium") === col("Right ventricle")) return "children of different mothers share a color";
	if (l.cells.every((c) => c.bg === "rgba(0, 0, 0, 0)")) return "no cell has a background color";
	// 3. Start at the line's indent: the part sits right of the margin like its first line.
	const lay = await page.evaluate((i) => {
		const s = window.smd;
		const p = s.flow.placed[i];
		const f = s.formatList[0];
		return { x: p.x, margin: f.margin };
	}, chambers);
	if (lay.x <= lay.margin + 2) return `the table starts at the margin (${lay.x}), not at its line's indent`;
	// 4. The note's menu: border 3 px and colors on the text, over the settings.
	let err = await page.evaluate(() => {
		const b = document.querySelector(".opc-smd-conv-note-button");
		if (!b) return "no Tables and diagrams button on the bar";
		b.click();
		return document.querySelector(".opc-smd-note-conv .opc-smd-opt-border") ? "" : "the note's menu has no border option";
	});
	if (err) return err;
	await page.evaluate(() => {
		window.smd.setNoteConv({ border: 3, paint: "text", start: "margin" });
		document.querySelector(".opc-smd-pop")?.remove();
	});
	await wait(500);
	l = await look();
	if (l.border !== "3px") return `the note's border thickness did not apply (${l.border})`;
	if (!/is-paint-text/.test(l.cls)) return "the note's colors on the text did not apply";
	const lay2 = await page.evaluate((i) => window.smd.flow.placed[i].x, chambers);
	if (lay2 > lay.margin + 1) return "start at the left margin did not move the table";
	if (!(await page.evaluate(() => window.smd.inkFile.layout?.conv?.border === 3))) return "the note's choice is not kept with the note";
	// A part's own option wins over the note's.
	await page.evaluate(() => window.smd.setPartStyle(window.smd.ranges[0].conv.id, { paint: "fill", boxWidth: 40 }));
	await wait(500);
	l = await look();
	if (!/is-paint-fill/.test(l.cls)) return "the part's own option did not win over the note's";
	// 5. Fit: a tap on a box of the shrunk table zooms on it.
	if (!(l.scale < 0.98)) return `the table was not shrunk to the page (scale ${l.scale}); the check needs a wide table`;
	const z0 = await page.evaluate(() => window.smd.cam.z);
	const cellIdx = await idx("Right atrium " + long("r"));
	await page.evaluate(() => window.smd.setNoteConv({ zoomCell: true }));
	await wait(500);
	// A real tap on the box.
	const box = await page.evaluate((i) => {
		const n = [...document.querySelectorAll(".opc-smd-sheet .opc-smd-conv-node")].find((x) => Number(x.dataset.index) === i);
		const r = n.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + Math.min(10, r.height / 2) };
	}, cellIdx);
	await page.mouse.click(box.x, box.y);
	await wait(500);
	const z1 = await page.evaluate(() => window.smd.cam.z);
	if (z1 < z0 * 1.2) return `a tap on a box did not zoom on it (${z0} → ${z1})`;
	const centered = await page.evaluate((i) => {
		const n = [...document.querySelectorAll(".opc-smd-sheet .opc-smd-conv-node")].find((x) => Number(x.dataset.index) === i);
		const r = n.getBoundingClientRect();
		const v = document.querySelector(".opc-smd").getBoundingClientRect();
		return r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom;
	}, cellIdx);
	if (!centered) return "after the zoom the tapped box is out of sight";
	await page.evaluate(() => window.smd.fitWidth());
	await wait(300);
	// 6. Past the edge: only the part slides sideways, the page stays.
	await page.evaluate(() => window.smd.setNoteConv({ fit: "overflow", zoomCell: false }));
	await page.evaluate(() => window.smd.setPartStyle(window.smd.ranges[0].conv.id, { boxWidth: 40 }));
	await wait(500);
	const before = await page.evaluate(() => ({ x: window.smd.cam.x, rect: document.querySelector(".opc-smd-sheet .opc-smd-conv").getBoundingClientRect().toJSON() }));
	const at = { x: before.rect.left + 80, y: before.rect.top + 30 };
	await page.mouse.move(at.x, at.y);
	await page.mouse.down();
	for (let k = 1; k <= 8; k++) await page.mouse.move(at.x - k * 25, at.y + 1, { steps: 1 });
	await wait(80);
	await page.mouse.up();
	await wait(200);
	const after = await page.evaluate(() => ({ x: window.smd.cam.x, side: window.smd.convViews.values().next().value.side, rect: document.querySelector(".opc-smd-sheet .opc-smd-conv").getBoundingClientRect().toJSON() }));
	if (Math.abs(after.x - before.x) > 1) return `the page moved sideways (${before.x} → ${after.x})`;
	if (!(after.side > 20)) return `the part did not slide sideways (side ${after.side})`;
	// 7. Deeper levels smaller (not in the column table): a map of the same lines.
	await page.evaluate(() => {
		const id = window.smd.ranges[0].conv.id;
		window.smd.unconvert(id);
		window.smd.select([window.smd.blocks.findIndex((b) => b.body === "Chambers")]);
		window.smd.convertSelection("map");
	});
	await wait(500);
	const sizes = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-sheet .opc-smd-conv-node")].map((n) => ({ d: Number(n.dataset.depth), f: parseFloat(getComputedStyle(n).fontSize) })));
	const top = sizes.find((s) => s.d === 0);
	const deep = sizes.find((s) => s.d === 2);
	if (!top || !deep || !(deep.f < top.f)) return `deeper levels are not smaller: ${JSON.stringify(sizes)}`;
	// 8. Portals off by default (settings sanitizing): checked in unit tests; here, on hides book links.
	await page.evaluate(() => window.openMd("A line [[Book.pdf#page=3|📖]] here.\n\nAnother [[Other note]].", { portals: true }));
	await wait(200);
	const shown = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-sheet a.internal-link")].map((a) => getComputedStyle(a).display));
	if (shown[0] !== "none") return "with portals on, the link to a book is still shown in the line";
	if (shown[1] === "none") return "with portals on, a link to a note was hidden";
	return null;
}
