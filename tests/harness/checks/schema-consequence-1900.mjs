export const id = "schema-consequence-1900";
export const bug = "Schema pen: bar with ticks + arrow = consequence of all; plain arrow = children of one card (15 Dec 19:00)";
const C = (id, x, y) => ({ id, text: id, x, y, width: 60, height: 40 });
export async function run(page, h) {
	await h.board([C("A", -450, -200), C("B", -330, -200), C("C", -210, -200), C("D", -330, -20), C("E", -450, 160), C("F", -330, 160), C("G", -210, 160)]);
	await h.button("Schema mode");
	await h.button("Sign pen");
	const dots = async (x, y) => {
		await h.stroke([[x, y], [x + 1, y + 1]]);
		await h.stroke([[x, y + 16], [x + 1, y + 17]]);
		await h.wait(900);
	};
	await dots(240, 212);
	await dots(360, 212);
	await h.stroke([[150, 255], [150, 270], [450, 270], [450, 255]]);
	await h.wait(900);
	await h.stroke([[180, 290], [420, 290]]);
	await h.stroke([[180, 282], [180, 298]]);
	await h.stroke([[420, 282], [420, 298]]);
	await h.stroke([[300, 292], [300, 370], [290, 355], [300, 370], [310, 355]]);
	await h.wait(900);
	await h.stroke([[300, 425], [300, 545], [290, 530], [300, 545], [310, 530]]);
	await h.wait(900);
	await dots(240, 572);
	await dots(360, 572);
	h.expect(await h.outline(), ["A", "B", "C", "It follows that", "  D", "    E", "    F", "    G"].join("\n"), "outline");
}
