export const id = "schema-sections-1416";
export const bug = "Schema mode (16 Dec 14:16-14:21): a card let go in a box landed in its middle with no frame; no way to put a card above or below a line, to title a section, or to switch to standard indicators";

const center = async (page, sel) => {
	const el = await page.$(sel);
	if (!el) return null;
	const b = await el.boundingBox();
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function dragTo(page, h, from, over, sel, shot, via = { x: 40, y: 60 }) {
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	await page.mouse.move(over.x + 600 + via.x, over.y + 400 + via.y, { steps: 10 });
	await page.mouse.move(over.x + 600, over.y + 400, { steps: 8 });
	let at = null;
	for (let i = 0; i < 10 && !at; i++) {
		await h.wait(60);
		at = await center(page, sel);
	}
	if (!at) {
		const shown = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-zone")].map((e) => e.getAttribute("aria-label")));
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}-fail.png` });
		await page.mouse.up();
		return `no indicator ${sel}; shown: ${JSON.stringify(shown)}`;
	}
	await page.mouse.move(at.x, at.y, { steps: 5 });
	await h.wait(60);
	if (shot && process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${shot}.png` });
	await page.mouse.up();
	await h.wait(250);
	return null;
}
// The outline of the box only (the cards still waiting outside it are left out).
const boxOutline = async (h, keep) => (await h.outline()).split("\n").filter((l) => keep.includes(l.trim().replace(/^#\d+ /, ""))).join("\n");
const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -280, y: -180, width: 120, height: 60 },
		{ id: "B", text: "B", x: -280, y: -60, width: 120, height: 60 },
		{ id: "M", text: "M", x: 250, y: 150, width: 120, height: 60 },
		{ id: "N", text: "N", x: 250, y: 250, width: 120, height: 60 },
		{ id: "T", text: "T", x: 100, y: 250, width: 120, height: 60 },
		{ id: "P", text: "P", x: 100, y: 150, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	// A box cut by a line in two sections: A above, B below.
	await page.evaluate(() => {
		window.rootData.schema = [
			{ id: "X", kind: "box", form: "rect", look: "auto", fit: true, pts: [{ x: -300, y: -200 }, { x: 0, y: -200 }, { x: 0, y: 20 }, { x: -300, y: 20 }] },
			{ id: "L", kind: "bar", look: "auto", pts: [{ x: -300, y: -90 }, { x: 0, y: -90 }] },
		];
		window.paper.draw();
	});
	await h.wait(150);
	// 1. M near the line, "Below the line": it goes after B, in B's row.
	let err = await dragTo(page, h, { x: 310, y: 180 }, { x: -60, y: -88 }, '.opc-schema-zone[aria-label="Below the line"]', "s1");
	if (err) return `below the line: ${err}`;
	let n = await nodes(page);
	if (Math.abs(n.M.y - n.B.y) > 1 || n.M.x <= n.B.x + n.B.w) return `M is not after B below the line: ${JSON.stringify({ M: n.M, B: n.B })}`;
	h.expect(await boxOutline(h, ["A", "B", "M"]), "A\nB\nM", "outline after below");
	// 2. N near the line, "Title of this section" on the lower side: framed in the corner, B and M under it.
	err = await dragTo(page, h, { x: 310, y: 280 }, { x: -60, y: -84 }, '.opc-schema-zone[aria-label="Title of this section"]', "s2", { x: 0, y: -50 });
	if (err) return `section title: ${err}`;
	n = await nodes(page);
	const shapes = await h.shapes();
	if (!shapes.some((s) => s.kind === "head" && s.frame === "corner" && s.card === "N")) return "no corner frame for the section title";
	if (!(n.N.y > -90 && n.B.y >= n.N.y + n.N.h)) return `N is not at the top of the lower section: ${JSON.stringify(n)}`;
	h.expect(await boxOutline(h, ["A", "B", "M", "N"]), "A\n#1 N\n  B\n  M", "outline after section title");
	// 3. T into the top section: "Title of this box" puts it in a tab on the top border.
	const X = (await h.shapes()).find((s) => s.kind === "box");
	const top = Math.min(...X.pts.map((p) => p.y));
	const left = Math.min(...X.pts.map((p) => p.x));
	err = await dragTo(page, h, { x: 160, y: 280 }, { x: -150, y: -112 }, '.opc-schema-zone[aria-label="Title of this box"]', "s3", { x: 0, y: -50 });
	if (err) return `box title: ${err}`;
	n = await nodes(page);
	if (!(n.T.y + n.T.h <= top + 1 && n.T.y + n.T.h > top - 30 && n.T.x < left + 30)) return `T is not in the tab at the box's top left: ${JSON.stringify({ T: n.T, top, left })}`;
	h.expect(await boxOutline(h, ["A", "B", "M", "N", "T"]), "#1 T\n  A\n  #2 N\n    B\n    M", "outline after box title");
	// 4. The switch to standard indicators: P on A shows Left/Right/Above/Below, and no box is made.
	await page.click(".opc-schema-style");
	await h.wait(150);
	const name = await page.evaluate(() => document.querySelector(".opc-schema-style-name")?.textContent);
	if (name !== "Standard") return `the switch does not show Standard: ${name}`;
	const boxes = (await h.shapes()).filter((s) => s.kind === "box").length;
	const mo = { x: 500, y: 300 };
	await page.evaluate(() => window.paper.draw());
	// As in the grid: a line on the side of A nearest the finger, no choices to aim at.
	await page.mouse.move(160 + 600, 180 + 400);
	await page.mouse.down();
	await page.mouse.move(n.A.x + n.A.w - 8 + 600, n.A.y + n.A.h / 2 + 400, { steps: 14 });
	await h.wait(120);
	const guide = await page.evaluate(() => document.querySelector(".opc-schema-guide")?.dataset.side ?? null);
	const pills = await page.evaluate(() => document.querySelectorAll(".opc-schema-zone:not(.is-portal):not(.is-child)").length);
	await page.mouse.up();
	await h.wait(250);
	if (guide !== "right") return `standard: no guide line on A's right side (${guide})`;
	if (pills) return `standard: ${pills} choices shown instead of the guide line`;
	n = await nodes(page);
	if (Math.abs(n.P.y - n.A.y) > 1 || n.P.x < n.A.x + n.A.w) return `P is not right of A: ${JSON.stringify({ P: n.P, A: n.A })}`;
	if ((await h.shapes()).filter((s) => s.kind === "box").length !== boxes) return "a box was made by the standard indicator";
	void mo;
	await page.evaluate(() => window.paper.select([]));
	await page.mouse.click(1000, 700);
	await h.wait(150);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s5.png` });
	return null;
}
