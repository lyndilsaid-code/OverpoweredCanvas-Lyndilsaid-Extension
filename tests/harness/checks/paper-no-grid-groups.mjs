export const id = "paper-no-grid-groups";
export const bug = "Infinite paper (23 Dec, session 10b): the grid's frames and groups, dividers, the bars along a card's sides and Groups fluid/rigid are gone from the paper (groups live in the grid and the zoom grid); a card dropped on another offers only Child and Sibling; the groups stored by the grid are kept";
export async function run(page, h) {
	await h.board([
		{ id: "M", text: "Mother", x: -300, y: -40, width: 160, height: 80 },
		{ id: "A", text: "Alpha", x: 0, y: -120, width: 160, height: 60 },
		{ id: "B", text: "Beta", x: 0, y: 0, width: 160, height: 60 },
		{ id: "C", text: "Gamma", x: 0, y: 120, width: 160, height: 60 },
	]);
	const r = await page.evaluate(async () => {
		const wait = (ms) => new Promise((res) => setTimeout(res, ms));
		const cv = window.paper.canvas;
		for (const k of ["A", "B", "C"]) cv.importData({ nodes: [], edges: [{ id: `e${k}`, fromNode: "M", fromSide: "right", toNode: k, toSide: "left" }] });
		// The grid stored a frame and a group for M's children, and a divider (as an older version made them).
		const layouts = { M: { rows: [[{ id: "g1", color: "#1971c2", colorSet: true, tree: { dir: "row", items: ["A", "B"] } }, { id: "C", tree: "C" }]] } };
		window.rootData = { tocLayouts: layouts, tocFrames: { M: { A: 1, B: 1, C: 1 } }, paperDividers: { g1: [{ x1: 0.5, y1: 0, x2: 0.5, y2: 1 }] } };
		window.paper.modelDirty = true;
		window.paper.draw();
		await wait(150);
		const drawn = window.paper.structured().cards.map((c) => c.id);
		const bar = [...document.querySelectorAll(".opc-paper-bar, .opc-paper-side")].map((b) => b.innerHTML).join("");
		const icons = ["lucide-square-split-horizontal", "lucide-waves", "lucide-square-dashed"].filter((i) => bar.includes(i));
		// A card dragged over another: its choices.
		window.paper.showZone("B");
		await wait(50);
		const picks = [...document.querySelectorAll(".opc-paper-zone[data-pick]")].map((z) => z.dataset.pick);
		const bars = document.querySelectorAll(".opc-paper-place").length;
		window.paper.clearDropZone();
		return { drawn, icons, picks, bars, kept: JSON.stringify(window.rootData.tocLayouts) === JSON.stringify(layouts) };
	});
	if (r.drawn.some((id) => id.startsWith("box:"))) return `the paper still draws the grid's frames or groups: ${r.drawn.join(",")}`;
	if (!["M", "A", "B", "C"].every((id) => r.drawn.includes(id))) return `cards went missing: ${r.drawn.join(",")}`;
	if (r.icons.length) return `the paper's bar still has the group or divider buttons: ${r.icons.join(",")}`;
	if (r.picks.join(",") !== "child,sibling") return `a drop should offer Child and Sibling only: ${r.picks.join(",")}`;
	if (r.bars) return `the bars along a card's sides are still there (${r.bars})`;
	if (!r.kept) return "the groups stored by the grid were changed";
}
