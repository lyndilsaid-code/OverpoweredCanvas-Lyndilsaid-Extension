/** A small PDF made here (pages of plain text lines), base64, for the reader's checks. */
export function makePdf(pages = 3, lines = 12) {
	const objs = [];
	const add = (s) => objs.push(s) && objs.length;
	const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
	const pageIds = [];
	const parentId = pages * 2 + 2 + 1; // placeholder, fixed below
	const kids = [];
	for (let p = 1; p <= pages; p++) {
		let text = "BT /F1 16 Tf ";
		for (let l = 0; l < lines; l++) text += `1 0 0 1 60 ${740 - l * 50} Tm (Page ${p} line ${l + 1} quick brown fox jumps) Tj `;
		text += "ET";
		const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
		kids.push({ content });
	}
	const pagesIdx = objs.length + pages + 1;
	for (const k of kids) pageIds.push(add(`<< /Type /Page /Parent ${pagesIdx} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${k.content} 0 R >>`));
	const pagesId = add(`<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pages} >>`);
	if (pagesId !== pagesIdx) throw new Error(`pdf ids ${pagesId} ${pagesIdx} ${parentId}`);
	const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
	let out = "%PDF-1.4\n";
	const offs = [];
	objs.forEach((o, i) => {
		offs.push(out.length);
		out += `${i + 1} 0 obj\n${o}\nendobj\n`;
	});
	const x = out.length;
	out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${x}\n%%EOF`;
	return Buffer.from(out, "latin1").toString("base64");
}
