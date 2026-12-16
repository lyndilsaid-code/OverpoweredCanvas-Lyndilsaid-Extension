export const id = "schema-subsection-sel";
export const bug = "Schema mode (16 Dec 14:16): with cards selected (lasso) there was no visible option to make a sub-section, nor to make a card the title of its section without dragging";

const nodes = (page) => page.evaluate(() => Object.fromEntries([...window.nodes.values()].map((n) => [n.id, { x: n.x, y: n.y, w: n.width, h: n.height }])));
const named = (page) => page.evaluate(() => [...document.querySelectorAll(".opc-paper-named-text")].map((e) => e.textContent));
const click = async (page, h, text) => {
	const ok = await page.evaluate((text) => {
		const el = [...document.querySelectorAll(".opc-paper-named")].find((b) => b.querySelector(".opc-paper-named-text")?.textContent === text);
		if (!el) return false;
		const r = el.getBoundingClientRect();
		window.__at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		return true;
	}, text);
	if (!ok) return false;
	const at = await page.evaluate(() => window.__at);
	await page.mouse.click(at.x, at.y);
	await h.wait(250);
	return true;
};

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -300, y: -100, width: 120, height: 60 },
		{ id: "B", text: "B", x: -160, y: -100, width: 120, height: 60 },
		{ id: "C", text: "C", x: -20, y: -100, width: 120, height: 60 },
		{ id: "D", text: "D", x: 120, y: -100, width: 120, height: 60 },
	]);
	await h.button("Schema mode");
	await page.evaluate(() => window.paper.schemaGroup(["A", "B", "C", "D"]));
	await h.wait(200);
	// Two cards of the box selected: a named "Make a sub-section" button.
	await page.evaluate(() => window.paper.select(["C", "D"]));
	await h.wait(150);
	let names = await named(page);
	if (!names.includes("Make a sub-section")) return `no "Make a sub-section" button: ${JSON.stringify(names)}`;
	const before = await nodes(page);
	await click(page, h, "Make a sub-section");
	// 16 Dec 15:49: no card moves; the line goes round them where they are, inside the box.
	const after = await nodes(page);
	for (const id of ["A", "B", "C", "D"]) if (after[id].x !== before[id].x || after[id].y !== before[id].y) return `${id} moved when the sub-section was made`;
	const box = (await h.shapes()).find((s) => s.kind === "box");
	const bx = box.pts.map((p) => p.x);
	const by = box.pts.map((p) => p.y);
	for (const b of (await h.shapes()).filter((s) => s.kind === "bar"))
		for (const p of b.pts) if (p.x < Math.min(...bx) - 0.5 || p.x > Math.max(...bx) + 0.5 || p.y < Math.min(...by) - 0.5 || p.y > Math.max(...by) + 0.5) return `a line runs past the box: ${JSON.stringify(b.pts)}`;
	const bars = (await h.shapes()).filter((s) => s.kind === "bar");
	if (!bars.length || bars[0].tags?.[0]?.level !== 2) return `no level-2 bar for the sub-section: ${JSON.stringify(bars)}`;
	h.expect(await h.outline(), "A\nB\n#2 C\n  D", "outline after sub-section");
	// One card of it selected: "Title of this section" frames it in the corner.
	await page.evaluate(() => window.paper.select(["C"]));
	await h.wait(150);
	names = await named(page);
	if (!names.includes("Title of this section")) return `no "Title of this section" button: ${JSON.stringify(names)}`;
	await click(page, h, "Title of this section");
	if (!(await h.shapes()).some((s) => s.kind === "head" && s.frame === "corner" && s.card === "C")) return "C was not framed as the section's title";
	h.expect(await h.outline(), "A\nB\n#2 C\n  D", "outline after section title");
	// Cards outside any box: the button says "Group in a box".
	await page.evaluate(() => window.paper.select(["A"]));
	await h.wait(100);
	await page.evaluate(() => window.paper.select([]));
	await page.mouse.click(1000, 700);
	await h.wait(150);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/subsection.png` });
	return null;
}
