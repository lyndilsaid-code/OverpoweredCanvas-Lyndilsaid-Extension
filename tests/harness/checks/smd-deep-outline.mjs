export const id = "smd-deep-outline";
export const bug = "Enhanced Markdown (24 Dec): the Deep outlines look keeps a deep section's first levels at the edge (no sign, then level symbols) and indents only the levels after them; a shallow section stays as written";
export async function run(page) {
	const lines = ["# T", "", "## Deep"];
	const add = (d, t) => lines.push("\t".repeat(d) + "- " + t);
	["a0", "a1", "a2", "a3", "a4", "a5"].forEach((t, d) => add(d, t));
	lines.push("", "## Shallow");
	["b0", "b1"].forEach((t, d) => add(d, t));
	await page.evaluate((t) => window.openMd(t, { portals: false, preset: "deep", showIndex: false }), lines.join("\n"));
	await page.waitForTimeout(400);
	const info = await page.evaluate(() => {
		const out = {};
		window.smd.blocks.forEach((b, i) => {
			const el = document.querySelector(`.opc-smd-sheet .opc-smd-block[data-index="${i}"]`);
			const p = window.smd.debugLayout().placed[i];
			const g = el?.querySelector(".opc-smd-gutter");
			out[b.body] = { look: el?.dataset.look ?? null, x: p ? Math.round(p.x) : null, symbol: !!g?.querySelector(".opc-smd-symbol") && getComputedStyle(g).display !== "none" };
		});
		return out;
	});
	const want = { a0: "flat", a1: "mark1", a2: "mark2", a3: "list", a4: "list", a5: "list" };
	for (const [k, v] of Object.entries(want)) if (info[k]?.look !== v) return `${k} looks ${info[k]?.look}, not ${v}: ${JSON.stringify(info)}`;
	if (!(info.a0.x === info.a1.x && info.a1.x === info.a2.x && info.a2.x === info.a3.x)) return `the first levels do not stay at the edge: ${JSON.stringify(info)}`;
	if (!(info.a4.x > info.a3.x && info.a5.x > info.a4.x)) return `the deeper levels are not an indented outline: ${JSON.stringify(info)}`;
	if (!info.a1.symbol || !info.a2.symbol) return "the levels at the edge show no level symbol";
	if (info.b0.look !== null || info.b1.look !== null || !(info.b1.x > info.b0.x)) return `a shallow section changed: ${JSON.stringify({ b0: info.b0, b1: info.b1 })}`;
	return "";
}
