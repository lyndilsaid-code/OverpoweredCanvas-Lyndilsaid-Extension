export const id = "paper-opens-clean";
export const bug = "The paper opens a board with styled, scaled cards without errors and keeps their look data";
export async function run(page, h) {
	const look = { background: "5", border: "dashed", borderWidth: 6, borderColor: "7", fontSize: 22, fontWeight: 300, align: "center" };
	await h.board([
		{ id: "a", text: "Styled", x: -200, y: -100, width: 200, height: 80, "x-opc": { ...look } },
		{ id: "b", text: "Scaled", x: 100, y: -100, width: 20, height: 8, "x-opc": { ...look, cardScale: 0.1 } },
	]);
	await h.wait(300);
	const after = await page.evaluate(() => [...window.nodes.values()].map((n) => n.getData()["x-opc"]));
	for (const x of after) for (const [k, v] of Object.entries(look)) if (x?.[k] !== v) return `card look changed on open: ${k} = ${JSON.stringify(x?.[k])}`;
}
