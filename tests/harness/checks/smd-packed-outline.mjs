export const id = "smd-packed-outline";
export const bug = "A note whose first level is written as plain lines (made from a map) shows every one of them as a line of its own, first level, with its bullets under it (26 Dec: the scan sat inside the exam above it), and a level changed there writes the same kind of note.";
const note = ["## Exams", "", "Ultrasound", "- sees the kidney", "  - not the ureter", "Radiograph", "- some stones", "Scan without contrast", "- the reference", ""].join("\n");
export async function run(page) {
	return page.evaluate(async (note) => {
		await window.openMd("# x");
		window.smd.packed = true;
		window.md.file = note;
		await window.smd.setText(note);
		const got = window.smd.blocks.filter((b) => b.kind === "item").map((b) => `${b.depth}:${b.body}`);
		const want = ["0:Ultrasound", "1:sees the kidney", "2:not the ureter", "0:Radiograph", "1:some stones", "0:Scan without contrast", "1:the reference"];
		if (JSON.stringify(got) !== JSON.stringify(want)) return `lines read as ${JSON.stringify(got)}`;
		const left = (words) => [...document.querySelectorAll(".opc-smd-sheet:not(.opc-smd-measure) .opc-smd-body p")].find((p) => p.textContent.endsWith(words))?.getBoundingClientRect().left;
		if (left("Ultrasound") === undefined || Math.abs(left("Ultrasound") - left("Scan without contrast")) > 1) return "sisters are not at the same edge";
		if (!(left("the reference") > left("Scan without contrast") + 5)) return "a child is not to the right of its mother";
		return null;
	}, note);
}
