export const id = "zoom-grid-clear";
export const bug = "Zoom grid (27 Dec): opened boxes looked alike and were taken for one another; each has a color and a name plate, what is around the box worked on is faded, and no card changes size";
const spec = [];
const edges = [];
const add = (id, parent) => {
	spec.push({ id, text: `card ${id}`, x: 0, y: spec.length * 100, width: 220, height: 80 });
	if (parent) edges.push({ id: `e${id}`, fromNode: parent, toNode: id });
};
for (const a of ["A", "B", "C"]) {
	add(a);
	for (let i = 0; i < 3; i++) add(`${a}${i}`, a);
}
export async function run(page) {
	const look = async (clear) => {
		await page.evaluate(
			([spec, edges, clear]) => {
				window.grid?.destroy();
				window.openGrid("zoom", spec, edges, {}, { zoomGrid: { actualSize: true, groupLook: "frames", paint: "fill", reveal: "zoom", when: "all", threshold: 0.4, clear } });
				window.grid.zoomBy(1.05);
			},
			[spec, edges, clear],
		);
		// Boxes open one after another.
		await page.waitForFunction(() => document.querySelectorAll(".opc-zg-sub").length === 3, null, { timeout: 5000 });
		await page.waitForTimeout(200);
		return page.evaluate(() => {
			const z = window.grid.view.zoom;
			return {
				edges: ["A", "B", "C"].map((id) => getComputedStyle(document.querySelector(`.opc-zg-sub[data-id="${id}"] .opc-toc-sheet`), "::after").borderLeftColor),
				names: ["A", "B", "C"].map((id) => document.querySelector(`.opc-zg-sub[data-id="${id}"] .opc-toc-title`).textContent.trim()),
				sizes: [...document.querySelectorAll(".opc-toc-card[data-id]")].map((c) => `${c.dataset.id} ${Math.round(c.getBoundingClientRect().width / z)} ${Math.round(c.getBoundingClientRect().height / z)}`).sort(),
			};
		});
	};
	const plain = await look(false);
	if (new Set(plain.edges).size !== 1) return "turned off, the boxes should all look alike";
	const clear = await look(true);
	if (new Set(clear.edges).size !== 3) return `opened boxes have the same look: ${clear.edges.join(" | ")}`;
	if (clear.names.join() !== "card A,card B,card C") return `the boxes' names are wrong: ${clear.names.join()}`;
	if (clear.sizes.join() !== plain.sizes.join()) return "telling the boxes apart changed the size of cards";
	await page.evaluate(() => {
		window.grid.go({ page: "", parent: "B" }, false);
	});
	await page.waitForTimeout(300);
	const faded = await page.evaluate(() => getComputedStyle(document.querySelector(".opc-zg-context")).opacity);
	if (!(Number(faded) < 0.6)) return "what is around the box worked on is not faded";
	return "";
}
