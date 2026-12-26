export const id = "smd-marks-elsewhere";
export const bug = "The marks drawn on a note's words (26 Dec) show on its cards and in reading view too: on the right line and the right one of several words, across bold pieces, without moving any word, growing with the font, and covered on the flash cards.";
export async function run(page) {
	return page.evaluate(() => {
		document.body.innerHTML = "";
		const { dressMarks, placeMarks, cover } = window.wordMarks;
		const text = ["# Exams", "", "- [[Uro.pdf#page=3|p.3]] Kidney stones and kidney pain", "  - Kidney scan", "- Other line"].join("\n");
		const at = (line, n) => ({ b: "gone", n: 0, line });
		const mark = (kind, line, q, n = 0, more = {}) => ({ id: `${kind}${line}${n}`, kind, a: at(line), q, n, color: "#e03131", size: 2, ...more });
		const marks = placeMarks(text, [mark("underline", 2, "kidney pain"), mark("box", 3, "Kidney"), mark("ellipse", 4, "Other")], false);
		if (marks.length !== 3) return `marks found on ${marks.length} lines`;
		const card = (html, size = 16) => {
			const el = document.body.createDiv();
			el.style.cssText = `width:180px;font:${size}px sans-serif;position:relative`;
			el.innerHTML = html;
			return el;
		};
		const a = card("<p><a>p.3</a> Kidney stones and <strong>kidney</strong> pain</p>");
		const h = a.getBoundingClientRect().height;
		const where = () => { const r = document.createRange(); r.selectNodeContents(a); return [...r.getClientRects()].filter((x) => x.width > 1).map((x) => Math.round(x.right)).sort((x, y) => x - y).pop(); };
		const w0 = where();
		if (dressMarks(a, marks, false) !== 1) return "the card's own mark alone was not put";
		const got = [...a.querySelectorAll(".opc-wm.is-underline")].map((e) => e.textContent).join("");
		if (got !== "kidney pain") return `underlined "${got}"`;
		if (a.getBoundingClientRect().height !== h || Math.abs(where() - w0) > 1) return "the mark moved the words";
		if (dressMarks(a, marks, false)) return "the mark was put twice";
		const b = card("<p>Kidney scan</p>", 16);
		const c = card("<p>Kidney scan</p>", 48);
		dressMarks(b, marks, false);
		dressMarks(c, marks, false);
		const wide = (e) => parseFloat(getComputedStyle(e.querySelector(".opc-wm.is-box")).borderTopWidth);
		if (!(wide(c) >= wide(b) * 2.4)) return `the box's line does not grow with the font: ${wide(b)} and ${wide(c)}`;
		if (dressMarks(card("<p>Another text with the word Kidney</p>"), marks, false)) return "a mark was put on another card";
		// Reading view: a list, each item its own line.
		const list = card("<ul><li>p.3 Kidney stones and kidney pain<ul><li>Kidney scan</li></ul></li><li>Other line</li></ul>");
		if (dressMarks(list, marks, false) !== 3) return "reading view: not every mark is there";
		if (list.querySelector(".is-box").closest("li").textContent !== "Kidney scan") return "reading view: the box is on another line";
		if (cover(b, "x", "marks") !== 1 || !b.querySelector(".opc-wm.opc-fc-hide")) return "a flash card does not cover the marked words";
		return null;
	});
}
