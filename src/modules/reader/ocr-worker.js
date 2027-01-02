/* global TesseractCore */
/** Runs beside the page (a Web Worker): reads the words on a gray picture. Goes after the engine's own script. */
let api, mod;

/** The dark or colored boxes of a picture: 1 for each pixel inside one. */
function boxes(g, W, H, cell) {
	// (How light the paper is, place by place: a shadow on a scan is not a box.)
	const far = cell * 12, fw = Math.ceil(W / far), fh = Math.ceil(H / far), paper = new Float32Array(fw * fh), seen = new Uint32Array(256);
	for (let fy = 0; fy < fh; fy++) for (let fx = 0; fx < fw; fx++) {
		seen.fill(0);
		let n = 0;
		for (let y = fy * far; y < Math.min(H, (fy + 1) * far); y += 4) for (let x = fx * far; x < Math.min(W, (fx + 1) * far); x += 4) seen[g[y * W + x]]++, n++;
		let i = 255;
		for (let left = n * 0.1; i > 0 && (left -= seen[i]) > 0; ) i--;
		paper[fy * fw + fx] = i;
	}
	const most = Math.max(...paper);
	const dark = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) {
		const row = ((y / far) | 0) * fw;
		for (let x = 0; x < W; x++) dark[y * W + x] = g[y * W + x] < Math.max(paper[row + ((x / far) | 0)], most * 0.6) * 0.78 ? 1 : 0;
	}
	const q = Math.max(3, Math.round(cell / 6)), w = Math.ceil(W / q), h = Math.ceil(H / q), full = new Uint8Array(w * h), part = new Float32Array(w * h);
	for (let ty = 0; ty < h; ty++) for (let tx = 0; tx < w; tx++) {
		let n = 0, all = 0;
		for (let y = ty * q; y < Math.min(H, (ty + 1) * q); y++) for (let x = tx * q; x < Math.min(W, (tx + 1) * q); x++) (n += dark[y * W + x]), all++;
		part[ty * w + tx] = n / all;
		full[ty * w + tx] = n > all * 0.85 ? 1 : 0;
	}
	const box = new Uint8Array(w * h), done = new Uint8Array(w * h);
	let any = false;
	for (let s = 0; s < full.length; s++) {
		if (!full[s] || done[s]) continue;
		const own = [s];
		done[s] = 1;
		let [x0, x1, y0, y1] = [w, 0, h, 0];
		for (let i = 0; i < own.length; i++) {
			const x = own[i] % w, y = (own[i] / w) | 0;
			(x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
			for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
				const t = b * w + a;
				if (a < 0 || b < 0 || a >= w || b >= h || !full[t] || done[t]) continue;
				done[t] = 1;
				own.push(t);
			}
		}
		// (Larger than a letter of a title, and mostly filled.)
		if ((x1 - x0 + 1) * q < cell * 2 || (y1 - y0 + 1) * q < cell * 0.6 || own.length < (x1 - x0 + 1) * (y1 - y0 + 1) * 0.3) continue;
		any = true;
		// With the words in it: what lies between its tiles both ways.
		const [l, r, u, d] = [new Int32Array(h).fill(w), new Int32Array(h).fill(-1), new Int32Array(w).fill(h), new Int32Array(w).fill(-1)];
		for (const t of own) {
			const x = t % w, y = (t / w) | 0;
			(l[y] = Math.min(l[y], x)), (r[y] = Math.max(r[y], x)), (u[x] = Math.min(u[x], y)), (d[x] = Math.max(d[x], y));
		}
		for (let y = y0; y <= y1; y++) for (let x = Math.max(l[y], 0); x <= r[y]; x++) if (y >= u[x] && y <= d[x]) box[y * w + x] = 1;
	}
	if (!any) return null;
	// Light letters at the very edge of a box belong to it: there is more box than letter round them.
	const around = (x, y) => {
		let n = 0, sum = 0;
		for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) (sum += part[b * w + a]), n++;
		return sum / n;
	};
	for (let turn = 0; turn < 8; turn++) {
		const more = [];
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
			const t = y * w + x;
			if (!box[t] && ((x && box[t - 1]) || (x < w - 1 && box[t + 1]) || (y && box[t - w]) || (y < h - 1 && box[t + w])) && around(x, y) > 0.5) more.push(t);
		}
		if (!more.length) break;
		for (const t of more) box[t] = 1;
	}
	const out = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		const tx = (x / q) | 0, ty = (y / q) | 0;
		let on = box[ty * w + tx];
		if (!on && dark[y * W + x]) for (let b = Math.max(0, ty - 1); !on && b <= Math.min(h - 1, ty + 1); b++) for (let a = Math.max(0, tx - 1); !on && a <= Math.min(w - 1, tx + 1); a++) on = box[b * w + a];
		out[y * W + x] = on;
	}
	return out;
}

/** Dark words on white, whatever they were written on: each place is measured against the color most common round it. */
function flatten(g, W, H, cell) {
	const inBox = boxes(g, W, H, cell);
	const half = Math.round(cell * 1.5), bw = Math.ceil(W / cell), bh = Math.ceil(H / cell);
	const seen = new Uint32Array(256);
	// (A box and the paper round it each have their own.)
	const bg = (inBox ? [0, 1] : [0]).map((side) => {
		const out = new Float32Array(bw * bh);
		for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
			seen.fill(0);
			const cy = by * cell + (cell >> 1), cx = bx * cell + (cell >> 1), y1 = Math.min(H, cy + half), x1 = Math.min(W, cx + half);
			for (let y = Math.max(0, cy - half); y < y1; y += 3) for (let x = Math.max(0, cx - half); x < x1; x += 3) if (!inBox || inBox[y * W + x] === side) seen[g[y * W + x]]++;
			let best = 0, at = 0, sum = 0;
			for (let i = 0; i < 256; i++) {
				sum += seen[i];
				if (i >= 32) sum -= seen[i - 32];
				if (sum > best) (best = sum), (at = i);
			}
			let total = 0, count = 0;
			for (let i = Math.max(0, at - 31); i <= at; i++) (total += seen[i] * i), (count += seen[i]);
			out[by * bw + bx] = count ? total / count : -1;
		}
		return out;
	});
	const out = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		const i = y * W + x;
		const v = bg[inBox ? inBox[i] : 0][((y / cell) | 0) * bw + ((x / cell) | 0)];
		const far = v < 0 ? 0 : Math.abs(g[i] - v) - 12;
		out[i] = far <= 0 ? 255 : 255 - Math.min(255, (far * 319) / Math.max(v, 255 - v));
	}
	return unruled(out, W, H, Math.round(cell * 1.6), Math.max(4, Math.round(cell / 4)));
}

/** Without the lines of tables and the edges of boxes: thin dark runs longer than any letter. */
function unruled(g, W, H, long, thin) {
	const out = g.slice();
	const clear = (n, m, at) => {
		const slim = (a, b) => {
			let k = 1;
			for (let s = -1; s <= 1; s += 2) for (let c = a + s; c >= 0 && c < n && k <= thin && g[at(c, b)] < 170; c += s) k++;
			return k <= thin;
		};
		for (let a = 0; a < n; a++) for (let b = 0, from = -1; b <= m; b++) {
			if (b < m && g[at(a, b)] < 170) {
				if (from < 0) from = b;
			} else if (from >= 0) {
				const k = b - from;
				if (k >= long && [0.2, 0.5, 0.8].filter((f) => slim(a, from + ((k * f) | 0))).length > 1) for (let q = from; q < b; q++) if (slim(a, q)) out[at(a, q)] = 255;
				from = -1;
			}
		}
	};
	clear(H, W, (y, x) => y * W + x);
	clear(W, H, (x, y) => y * W + x);
	return out;
}

self.onmessage = async ({ data: m }) => {
	try {
		if (m.init) {
			mod = await TesseractCore({ wasmBinary: m.init.wasm, TesseractProgress() {}, print() {}, printErr() {} });
			const names = Object.keys(m.init.langs);
			for (const l of names) mod.FS.writeFile(`${l}.traineddata`, m.init.langs[l]);
			api = new mod.TessBaseAPI();
			if (api.Init(null, names.join("+"), 1, null)) throw new Error("The engine could not start");
			return self.postMessage({ id: m.id, ok: true });
		}
		const flat = flatten(m.gray, m.w, m.h, m.cell);
		const head = new TextEncoder().encode(`P5\n${m.w} ${m.h}\n255\n`);
		const file = new Uint8Array(head.length + flat.length);
		file.set(head);
		file.set(flat, head.length);
		mod.FS.writeFile("/input", file);
		const out = [];
		for (const mode of m.modes) {
			api.SetVariable("tessedit_pageseg_mode", String(mode));
			api.SetVariable("user_defined_dpi", String(m.dpi));
			if (api.SetImageFile(1, 0) === 1) throw new Error("The picture could not be read");
			api.Recognize(null);
			out.push(api.GetTSVText(0));
		}
		mod.FS.unlink("/input");
		self.postMessage({ id: m.id, tsv: out });
	} catch (e) {
		self.postMessage({ id: m.id, error: String((e && e.message) || e) });
	}
};
