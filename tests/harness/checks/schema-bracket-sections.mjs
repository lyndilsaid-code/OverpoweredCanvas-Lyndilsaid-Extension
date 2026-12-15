export const id = "schema-bracket-sections";
export const bug = "Schema pen: + beside a bracket bar makes a Section heading of its cards (15 Dec 19:33)";
const C = (id, x, y) => ({ id, text: id, x, y, width: 60, height: 40 });
export async function run(page, h) {
	await h.board([C("A", -450, -200), C("B", -330, -200), C("C", -210, -200), C("D", -330, -20)]);
	await h.button("Schema mode");
	await h.button("Sign pen");
	await h.stroke([[150, 255], [150, 270], [450, 270], [450, 255]]);
	await h.wait(900);
	await h.stroke([[290, 285], [310, 285]]);
	await h.stroke([[300, 276], [300, 295]]);
	await h.wait(900);
	const levels = (await h.shapes()).map((s) => s.level ?? null);
	h.expect(JSON.stringify(levels), "[1]", "bracket level");
	h.expect(await h.outline(), ["#1 Section", "  A", "  B", "  C", "#1 Section", "  D"].join("\n"), "outline");
}
