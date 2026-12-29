export const id = "view-reopen";
export const bug = "A map always reopened as a plain canvas (29 Dec): every view (paper, map, table, cards, 3D, flash cards, grid pages, both grids, columns) opens again at the card and place it was left at";

const nodes = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...["a", "b", "c", "a1", "a2", "a3"].map((id, i) => ({ id, type: "text", text: `Card ${id}`, x: 300, y: i * 100, width: 260, height: 80 }))];
const edges = [["R", "a"], ["R", "b"], ["R", "c"], ["a", "a1"], ["a", "a2"], ["a", "a3"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

// One card at a time always centres its card.
const same = (list) => JSON.stringify(round(list.map((m) => (m.state.view === "cards" ? { ...m, state: { ...m.state, cam: 0 } } : m))));
const round = (v) => (typeof v === "number" ? Math.round(v * 50) / 50 : Array.isArray(v) ? v.map(round) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v);

export async function run(page, h) {
	// What each view is opened with: a card and a place that are not the ones it opens on by itself.
	const wanted = [
		["map", { view: "map", card: "", cam: null }],
		["map", { view: "table", card: "", cam: null }],
		["map", { view: "cards", card: "a", cam: null }],
		["grid", { kind: "classic", page: "", parent: "a", view: null }],
		["grid", { kind: "zoom", page: "", parent: "a", view: null }],
		["columns", { card: "a2", zoom: 1.4 }],
		["space", { mode: "map", at: {} }],
		["space", { mode: "rooms", at: {} }],
		["flash", { start: "a" }],
		["grid-pages", { start: "a" }],
		["paper", {}],
	];
	let file = 0;
	const fresh = async (path = `Map ${++file}.canvas`) => {
		await h.board([]);
		await page.evaluate(([n, e, p]) => { window.rootData = {}; document.getElementById("wrap").className = "canvas-wrapper"; window.canvasRef.importData({ nodes: n, edges: e }); window.enableModes(p); }, [nodes, edges, path]);
	};
	for (const [id, state] of wanted) {
		await fresh();
		const errors = [];
		const listen = (m) => m.type() === "error" && !m.text().includes("stale opc-in") /* the last board's modules, still here */ && errors.push(m.text().slice(0, 300));
		page.on("console", listen);
		await page.evaluate(([i, s]) => window.openModes([{ id: i, state: s }]), [id, state]);
		await h.wait(900);
		const first = await page.evaluate(() => window.readModes());
		if (first.length !== 1 || first[0].id !== id) return `${id} ${JSON.stringify(state)} did not open: ${JSON.stringify(first)} ${errors.join(" | ")}`;
		for (const k of ["view", "kind", "parent", "card", "mode", "start"]) if (typeof state[k] === "string" && state[k] && first[0].state[k] !== state[k]) return `${id}: opened with ${k} ${JSON.stringify(first[0].state[k])}, not ${state[k]}`;
		// The user moves in it, then it is left there.
		await page.mouse.move(620, 420);
		await page.mouse.wheel(0, 60);
		await h.wait(700);
		const left = await page.evaluate(() => window.readModes());
		const kept = JSON.parse(JSON.stringify(left));
		await fresh();
		if ((await page.evaluate(() => window.readModes())).length) return "a view was still open on a new board";
		await page.evaluate((k) => window.openModes(k), kept);
		await h.wait(900);
		const back = await page.evaluate(() => window.readModes());
		page.off("console", listen);
		if (same(back) !== same(kept)) return `${id}: left at ${JSON.stringify(kept)}, reopened at ${JSON.stringify(back)}`;
		if (errors.length) return `${id}: ${errors.join(" | ")}`;
	}
	// A card that is gone, or a state that makes no sense, opens the view all the same.
	for (const [id] of wanted) {
		await fresh();
		const ok = await page.evaluate((i) => { window.openModes([{ id: i, state: { view: 3, card: "gone", parent: "gone", start: "gone", mode: "gone", at: 5, cam: "x", zoom: "y" } }]); return window.readModes().length; }, id);
		await h.wait(100);
		if (ok !== 1) return `${id} does not open when its card is gone`;
	}
	// By itself: what is left open is there when the file opens again, and closing it is remembered too.
	const isOpen = () => page.evaluate(() => window.readModes().map((m) => `${m.id}:${m.state.parent ?? ""}`).join());
	await fresh("Own.canvas");
	await page.evaluate(() => window.openModes([{ id: "grid", state: { kind: "classic", parent: "a" } }]));
	await h.wait(1300);
	await fresh("Own.canvas");
	await h.wait(500);
	if ((await isOpen()) !== "grid:a") return `a canvas left in the grid of a card reopened as ${JSON.stringify(await isOpen())}`;
	await fresh("Other.canvas");
	await h.wait(500);
	if (await isOpen()) return "another canvas opened in a view it was not left in";
	return "";
}
