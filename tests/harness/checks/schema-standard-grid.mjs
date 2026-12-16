export const id = "schema-standard-grid";
export const bug = "Standard mode must drop like the grid: a card let go just under another goes right under it, no hole, no child/sibling choices (16 Dec 15:49)";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
async function drag(page, h, from, to) {
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	await page.mouse.move(to.x + 600, to.y + 400, { steps: 14 });
	await h.wait(120);
	const seen = await page.evaluate(() => ({ side: document.querySelector(".opc-schema-guide")?.dataset.side ?? null, target: document.querySelector(".opc-schema-guide")?.dataset.target ?? null, pills: document.querySelectorAll(".opc-schema-zone:not(.is-portal):not(.is-child)").length }));
	await page.mouse.up();
	await h.wait(300);
	return seen;
}

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -200, width: 120, height: 60 },
		{ id: "B", text: "B", x: -300, y: -40, width: 120, height: 60 },
		{ id: "M", text: "M", x: 200, y: 150, width: 120, height: 60 },
		{ id: "N", text: "N", x: 200, y: 260, width: 120, height: 60 },
		{ id: "C", text: "C", x: -50, y: 150, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	await page.click(".opc-schema-style");
	await h.wait(150);
	const name = await page.evaluate(() => document.querySelector(".opc-schema-style-name")?.textContent);
	if (name !== "Standard") return `not in standard mode: ${name}`;
	let n = await nodes(page);
	// 1. M let go just under A (below its edge, not on it): right under A.
	let seen = await drag(page, h, { x: 260, y: 180 }, { x: n.A.x + 40, y: n.A.y + n.A.h + 15 });
	if (seen.target !== "A" || seen.side !== "bottom") return `under A: guide ${JSON.stringify(seen)}`;
	if (seen.pills) return `under A: ${seen.pills} choices shown`;
	n = await nodes(page);
	const g = n.M.y - (n.A.y + n.A.h);
	if (Math.abs(n.M.x - n.A.x) > 1 || g <= 0 || g > 40) return `M is not right under A: ${JSON.stringify({ A: n.A, M: n.M })}`;
	if (n.B.y < n.M.y + n.M.h) return `B overlaps M: ${JSON.stringify({ M: n.M, B: n.B })}`;
	// 2. N on the right part of M: right of M, on its row.
	seen = await drag(page, h, { x: 260, y: 290 }, { x: n.M.x + n.M.w - 10, y: n.M.y + n.M.h / 2 });
	if (seen.target !== "M" || seen.side !== "right") return `right of M: guide ${JSON.stringify(seen)}`;
	n = await nodes(page);
	if (Math.abs(n.N.y - n.M.y) > 1 || n.N.x < n.M.x + n.M.w || n.N.x > n.M.x + n.M.w + 40) return `N is not right of M: ${JSON.stringify({ M: n.M, N: n.N })}`;
	// 3. C as a child right of A (16 Dec 16:00): past the guide line, on "Child"; as close as a sibling, a thin arrow.
	await page.evaluate(() => window.paper.select([]));
	await h.wait(100);
	await page.mouse.move(10 + 600, 180 + 400);
	await page.mouse.down();
	await page.mouse.move(n.A.x + n.A.w - 8 + 600, n.A.y + n.A.h / 2 + 400, { steps: 12 });
	await h.wait(120);
	const pill = await page.$(".opc-schema-zone.is-child.is-right");
	if (!pill) {
		const dbg = await page.evaluate(() => ({ guide: document.querySelector(".opc-schema-guide")?.outerHTML ?? null, zones: [...document.querySelectorAll(".opc-schema-zone")].map((e) => e.className) }));
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/std-child-fail.png` });
		await page.mouse.up();
		return `no Child choice beside the guide line ${JSON.stringify(dbg)}`;
	}
	const pb = await pill.boundingBox();
	await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2, { steps: 6 });
	await h.wait(80);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/std-child.png` });
	await page.mouse.up();
	await h.wait(300);
	n = await nodes(page);
	const cg = n.C.x - (n.A.x + n.A.w);
	if (Math.abs(n.C.y - n.A.y) > 1 || cg <= 0 || cg > 30) return `C is not right beside A: ${JSON.stringify({ A: n.A, C: n.C })}`;
	const arrows = (await h.shapes()).filter((s) => s.kind === "conseq");
	if (arrows.length !== 1 || !arrows[0].thin) return `no single thin arrow: ${JSON.stringify(arrows)}`;
	const ol = (await h.outline()).split("\n").map((l) => l.replace(/#\d+ /, ""));
	const ai = ol.findIndex((l) => l.trim() === "A");
	if (ai < 0 || ol[ai + 1] !== "  C") return `C is not read as A's child: ${JSON.stringify(ol)}`;
	// 4. Far from everything: stays where let go, nothing else moves.
	await page.evaluate(() => window.paper.select([]));
	await h.wait(100);
	const before = await nodes(page);
	await drag(page, h, { x: n.N.x + 60 - 0, y: n.N.y + 30 }, { x: 350, y: 250 });
	n = await nodes(page);
	for (const id of ["A", "B", "M"]) if (n[id].x !== before[id].x || n[id].y !== before[id].y) return `${id} moved on a free drop`;
	if (Math.abs(n.N.x - (before.N.x + 350 - (before.N.x + 60))) > 2) return `N was not left where let go: ${JSON.stringify(n.N)}`;
	if ((await h.shapes()).some((s) => s.kind === "box")) return "a box was made in standard mode";
	return null;
}
