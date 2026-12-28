export const id = "space-columns";
export const bug = "3D columns (27 Dec): the way to the current card runs through the middle in front, its children beside it, every card whole and in the map; a tap on a card further back brings its columns to the front; rows; a presentation; idle draws nothing";

export async function run(page) {
	const spec = [{ id: "R", text: "Root", x: 0, y: 0, width: 260, height: 80 }];
	const edges = [];
	const add = (cid, up, high = 80) => (spec.push({ id: cid, text: `Card ${cid}`, x: 300, y: spec.length, width: 260, height: high }), edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid }));
	for (let i = 0; i < 5; i++) add(`k${i}`, "R", i === 2 ? 300 : 80);
	for (const k of ["k0", "k1", "k3"]) for (let i = 0; i < 4; i++) add(`${k}-${i}`, k);
	add("k1-1-0", "k1-1");
	const rest = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => !window.space.fly && !window.space.frame, null, { timeout: 8000 }); };
	for (const down of [false, true]) {
		await page.evaluate(([s, e, o]) => { window.space?.destroy(); window.openSpace(s, e, null, o); }, [spec, edges, { mode: "columns", columnsDown: down, reading: false }]);
		await rest();
		const name = down ? "rows" : "columns";
		const now = () => page.evaluate(() => { const v = window.space; const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); return { focus: v.focus, draws: v.draws, n: v.blocks.size, w: r.width, h: r.height, at: Object.fromEntries([...v.pos].map(([id, p]) => [id, { ...p, box: v.boxOf(id) }])) }; });
		const tap = async (cid) => {
			const p = await page.evaluate((cid) => { const v = window.space; const r = document.querySelector(".opc-3d-stage").getBoundingClientRect(); for (let y = r.top + 60; y < r.bottom - 10; y += 6) for (let x = r.left + 6; x < r.right - 6; x += 6) if (v.at(x, y) === cid && document.elementFromPoint(x, y)?.closest(".opc-3d-stage")) return [x + 2, y + 2]; return null; }, cid);
			if (!p) throw new Error(`${name}: ${cid} cannot be tapped`);
			await page.mouse.click(p[0], p[1]);
			await rest();
		};
		await tap("k1");
		let s = await now();
		if (s.focus !== "k1" || s.n !== spec.length) return `${name}: ${s.focus}, ${s.n} cards`;
		const [along, across] = down ? ["y", "x"] : ["x", "y"];
		if (Math.abs(s.at.R[across] - s.at.k1[across]) > 1 || s.at.R.z !== s.at.k1.z) return `${name}: the way is not straight`;
		for (const k of ["k1-0", "k1-3"]) if (s.at[k].z !== s.at.k1.z || !(s.at[k][along] > s.at.k1[along])) return `${name}: ${k} is not beside its mother`;
		for (const k of ["k0-0", "k3-2"]) if (!(s.at[k].z < s.at.k1.z)) return `${name}: ${k} should stand further back`;
		// The card, its mother and its first children in sight.
		for (const k of ["R", "k1", "k1-0", "k1-1"]) { const b = s.at[k].box; if (!b || b.l < -2 || b.r > s.w + 2 || b.t < -2 || b.b > s.h + 2) return `${name}: ${k} is out of sight ${JSON.stringify(b)}`; }
		const d0 = s.draws;
		await page.waitForTimeout(350);
		if ((await now()).draws !== d0) return `${name}: draws while idle`;
		// Another card's columns come to the front.
		await tap("k0");
		s = await now();
		if (s.focus !== "k0" || s.at["k0-0"].z !== s.at.R.z || !(s.at["k1-0"].z < s.at.R.z)) return `${name}: the columns did not move to k0`;
		await page.click(".opc-3d-present");
		await rest();
		await page.click(".opc-3d-present-next");
		await rest();
		s = await now();
		if (s.focus !== "k0-0") return `${name}: presenting went to ${s.focus}`;
		const b = s.at["k0-0"].box;
		if (b.r - b.l < s.w * 0.25) return `${name}: a presented card is ${Math.round(b.r - b.l)} px wide`;
	}
	await page.click(".opc-3d-variant-columns-across");
	await rest();
	if (!(await page.evaluate(() => window.space.pos.get("k0").x > window.space.pos.get("R").x + 100))) return "the button did not turn the rows into columns";
	return "";
}
