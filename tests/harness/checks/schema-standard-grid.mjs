export const id = "schema-standard-grid";
export const bug = "Standard mode must drop like the grid: a card let go just under another goes right under it, no hole, no child/sibling choices (16 Dec 15:49)";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
async function drag(page, h, from, to) {
	await page.mouse.move(from.x + 600, from.y + 400);
	await page.mouse.down();
	await page.mouse.move(to.x + 600, to.y + 400, { steps: 14 });
	await h.wait(120);
	const seen = await page.evaluate(() => ({ side: document.querySelector(".opc-schema-guide")?.dataset.side ?? null, target: document.querySelector(".opc-schema-guide")?.dataset.target ?? null, pills: document.querySelectorAll(".opc-schema-zone:not(.is-portal)").length }));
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
	// 3. Far from everything: stays where let go, nothing else moves.
	const before = await nodes(page);
	await drag(page, h, { x: n.N.x + 60 - 0, y: n.N.y + 30 }, { x: 350, y: 250 });
	n = await nodes(page);
	for (const id of ["A", "B", "M"]) if (n[id].x !== before[id].x || n[id].y !== before[id].y) return `${id} moved on a free drop`;
	if (Math.abs(n.N.x - (before.N.x + 350 - (before.N.x + 60))) > 2) return `N was not left where let go: ${JSON.stringify(n.N)}`;
	if ((await h.shapes()).some((s) => s.kind === "box" || s.kind === "conseq")) return "a box or an arrow was made in standard mode";
	return null;
}
