export const id = "smd-book-three";
export const bug = "Enhanced Markdown book mode, redone (23 Dec): every heading opens a section with a line in its color, the text under it in columns up to the chosen height then on in a new row, dashed lines between blocks of text, a block that does not fit goes on in the next column; three pages side by side like one landscape page";
const para = (n) => `Point ${n}: ` + Array.from({ length: 30 }, (_, i) => `text${i}`).join(" ");
const note = ["# Heart", "", para(1), "", "- Item A", "  - child a1", "- Item B", "", para(2), "", para(3), "", para(4), "", "## Valves", "", ...Array.from({ length: 10 }, (_, i) => para(i + 5) + "\n")].join("\n");
export async function run(page) {
	await page.evaluate((text) => window.openMd(text, { book: true, columns: 3, bookLevel: 6, bookRow: 0.25 }), note);
	await page.addStyleTag({ content: ".opc-smd-sheet h1{color:rgb(224, 49, 49)}.opc-smd-sheet h2{color:rgb(240, 140, 0)}" });
	await page.evaluate(() => window.smd.layout());
	const r = await page.evaluate(() => {
		const s = window.smd;
		const rules = [...document.querySelectorAll(".opc-smd-rule")].map((el) => ({ kind: [...el.classList].find((c) => c.startsWith("is-")), color: el.style.getPropertyValue("--opc-smd-rule") }));
		const valves = s.blocks.findIndex((b) => b.kind === "heading" && b.level === 2);
		const vp = s.flow.placed[valves];
		const under = s.flow.placed.map((p, i) => ({ p, i })).filter((x) => x.p && x.i > valves);
		const xs = new Set(under.map((x) => x.p.x));
		const rows = new Set(under.filter((x) => x.p.x === Math.min(...xs)).map((x) => x.p.y));
		return { rules, xs: xs.size, rows: rows.size, vpW: vp.w, pieces: s.flow.pieces.length };
	});
	const has = (kind, color) => r.rules.some((x) => x.kind === kind && (!color || x.color === color));
	if (!has("is-section", "rgb(240, 140, 0)")) return `no section line in the second heading's color: ${JSON.stringify(r.rules.slice(0, 6))}`;
	if (!has("is-column", "rgb(224, 49, 49)")) return `no column line in the first heading color: ${JSON.stringify(r.rules)}`;
	if (!has("is-block")) return "no dashed line between blocks of text";
	if (!has("is-row", "rgb(240, 140, 0)")) return "the text under a heading did not go on in a new row (column height)";
	if (r.xs !== 3) return `the text under the heading is in ${r.xs} columns, not 3`;
	if (r.rows < 2) return `only ${r.rows} row of columns under the heading with a quarter-page column height`;
	if (!r.pieces) return "no block went on in the next column";
	// Three pages side by side.
	await page.evaluate(() => {
		window.smd.setLook({ book: false, columns: 1, pageFlow: "three" });
		window.smd.fitWidth();
	});
	const t = await page.evaluate(() => ({ pos: window.smd.pos.slice(0, 4), n: window.smd.flow.sheets.length, w: window.smd.flow.sheets[0].width, z: window.smd.cam.z, vw: document.querySelector(".opc-smd").clientWidth }));
	if (t.n < 2) return `expected more than one page, got ${t.n}`;
	if (t.pos[1].y !== t.pos[0].y || t.pos[1].x !== t.pos[0].x + t.w) return `pages are not side by side: ${JSON.stringify(t.pos)}`;
	if (t.n > 3 && t.pos[3].y <= t.pos[0].y) return "the fourth page did not start a new row";
	if (Math.abs(t.w * Math.min(3, t.n) * t.z - (t.vw - 48)) > 4) return `the row of pages does not fill the width (${t.w * Math.min(3, t.n) * t.z} of ${t.vw})`;
	return null;
}
