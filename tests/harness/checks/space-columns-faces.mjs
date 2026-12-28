export const id = "space-columns-faces";
export const bug = "3D columns (28 Dec): with one child per face chosen for the map, cards with children were drawn as tall as wide and lay on the ones above and below, with their children's frames on them";

export async function run(page) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (cid, up) => (spec.push({ id: cid, text: `Card ${cid}`, x: 300, y: spec.length, width: 260, height: 80 }), edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid }));
	for (let i = 0; i < 5; i++) add(`k${i}`, "R");
	for (let k = 0; k < 5; k++) for (let i = 0; i < 3; i++) add(`k${k}-${i}`, `k${k}`);
	for (const mode of ["columns", "model"])
		for (const columnsDown of mode === "columns" ? [false, true] : [false]) {
			await page.evaluate(([s, e, o]) => {
				window.space?.destroy();
				window.openSpace(s, e, "k1", o);
			}, [spec, edges, { mode, columnsDown, faces: true, layout: "tree", reading: false }]);
			await page.waitForTimeout(80);
			await page.waitForFunction(() => !window.space.fly && !window.space.frame, null, { timeout: 8000 });
			if (process.env.SHOT) await page.screenshot({ path: `/tmp/faces-${mode}-${columnsDown}.png` });
			const bad = await page.evaluate((columns) => {
				const v = window.space;
				const all = [...v.blocks.values()];
				const framed = all.find((b) => b.cells.length);
				if (framed) return `${framed.id} has its children's frames`;
				if (columns)
					for (const a of all)
						for (const b of all) {
							if (a.id >= b.id) continue;
							const [p, q] = [v.pos.get(a.id), v.pos.get(b.id)];
							if (["x", "y", "z"].every((k) => Math.abs(p[k] - q[k]) < a.half[k] + b.half[k] - 1)) return `${a.id} lies on ${b.id}`;
						}
				return "";
			}, mode === "columns");
			if (bad) return `${mode}${columnsDown ? " in rows" : ""}: ${bad}`;
		}
	return "";
}
