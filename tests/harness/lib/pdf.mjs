/** A small PDF made here (pages of plain text lines), base64, for the reader's checks. */
export function makePdf(pages = 3, lines = 12) {
	return makePdfOf(Array.from({ length: pages }, (_, p) => {
		let text = "BT /F1 16 Tf ";
		for (let l = 0; l < lines; l++) text += `1 0 0 1 60 ${740 - l * 50} Tm (Page ${p + 1} line ${l + 1} quick brown fox jumps) Tj `;
		return `${text}ET`;
	}));
}

/**
 * The same from the drawing commands of each page (F1 plain, F2 bold, F3 italic; 612 x 792 points).
 * `tags`: for each page the roles of its marked parts (MCID 0, 1, 2…), as a tagged PDF has them.
 */
export function makePdfOf(contents, tags) {
	const pages = contents.length;
	const objs = [];
	const add = (s) => objs.push(s) && objs.length;
	const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
	const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
	const italic = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>");
	const kids = contents.map((text) => ({ content: add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`) }));
	const pageIds = [];
	const pagesIdx = objs.length + pages + 1;
	for (const [n, k] of kids.entries()) pageIds.push(add(`<< /Type /Page${tags ? ` /StructParents ${n}` : ""} /Parent ${pagesIdx} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R /F2 ${bold} 0 R /F3 ${italic} 0 R >> >> /Contents ${k.content} 0 R >>`));
	const pagesId = add(`<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pages} >>`);
	if (pagesId !== pagesIdx) throw new Error(`pdf ids ${pagesId} ${pagesIdx}`);
	let extra = "";
	if (tags) {
		const root = objs.length + tags.flat().length + 2;
		const of = tags.map((roles, n) => roles.map((r, m) => add(`<< /Type /StructElem /S /${r} /P ${root - 1} 0 R /Pg ${pageIds[n]} 0 R /K ${m} >>`)));
		add(`<< /Type /StructElem /S /Document /P ${root} 0 R /K [${of.flat().map((i) => `${i} 0 R`).join(" ")}] >>`);
		if (add(`<< /Type /StructTreeRoot /K ${root - 1} 0 R /ParentTree << /Nums [${of.map((p, n) => `${n} [${p.map((i) => `${i} 0 R`).join(" ")}]`).join(" ")}] >> >>`) !== root) throw new Error("tag ids");
		extra = ` /MarkInfo << /Marked true >> /StructTreeRoot ${root} 0 R`;
	}
	const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R${extra} >>`);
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
