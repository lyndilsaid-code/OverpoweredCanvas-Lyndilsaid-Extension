/**
 * Draws the 3D map (26 Dec) with the device's graphics card (WebGL): blocks and branches are sent
 * once and only the camera changes from frame to frame, so a map of thousands of cards turns as
 * smoothly as a small one. Text is a picture on the blocks' faces, made for the cards near the eye.
 */
import { BOX_STRIDE, BOX_VERTS, TUBE_STRIDE, type Rgb } from "./boxes";
import { axes, eye, type Camera } from "./camera";

const VERT = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec2 aUv; attribute vec2 aSize; attribute vec3 aFill; attribute vec3 aEdge; attribute vec2 aTex; attribute float aDim; attribute float aLine;
uniform mat4 uView; uniform vec2 uFog;
varying vec2 vUv; varying vec2 vSize; varying vec3 vFill; varying vec3 vEdge; varying vec2 vTex; varying float vLight; varying float vFade; varying float vDim; varying float vWorld; varying float vLine;
void main() {
	gl_Position = uView * vec4(aPos, 1.0);
	vUv = aUv; vSize = aSize; vFill = aFill; vEdge = aEdge; vTex = aTex; vDim = aDim;
	vLight = 0.84 + 0.16 * dot(aNor, normalize(vec3(0.35, -0.8, 0.55)));
	vFade = clamp((gl_Position.w - uFog.x) / (uFog.y - uFog.x), 0.0, 0.72);
	vWorld = gl_Position.w; vLine = aLine;
}`;
const FRAG = `
precision mediump float;
uniform sampler2D uTex; uniform float uText; uniform vec3 uBg; uniform float uPixel; uniform float uRound; uniform float uCut; uniform vec4 uHole; uniform float uAlpha;
varying vec2 vUv; varying vec2 vSize; varying vec3 vFill; varying vec3 vEdge; varying vec2 vTex; varying float vLight; varying float vFade; varying float vDim; varying float vWorld; varying float vLine;
void main() {
	if (vDim > 1.5 || (vDim > 0.005 && vWorld < uCut && all(greaterThan(gl_FragCoord.xy, uHole.xy)) && all(lessThan(gl_FragCoord.xy, uHole.zw)))) discard;
	float hide = max(vFade, vDim * 0.78);
	if (uText > 0.5) { gl_FragColor = texture2D(uTex, vTex) * (1.0 - hide); return; }
	if (uRound > 0.5) { gl_FragColor = vec4(mix(vFill * (vLight * 1.15 - 0.15), uBg, hide), 1.0) * uAlpha; return; }
	vec2 d = min(vUv, 1.0 - vUv) * vSize;
	float soft = max(0.4, vWorld * uPixel);
	float edge = 1.0 - smoothstep(vLine - soft, vLine + soft, min(d.x, d.y));
	gl_FragColor = vec4(mix(mix(vFill, vEdge, edge) * vLight, uBg, hide), 1.0);
}`;
const ATTRS = ["aPos", "aNor", "aUv", "aSize", "aFill", "aEdge", "aTex", "aDim", "aLine"] as const;

/** Where each number of a vertex is, for blocks and for branches (count, offset). */
const BOX_AT: Partial<Record<(typeof ATTRS)[number], [number, number]>> = { aPos: [3, 0], aNor: [3, 3], aUv: [2, 6], aSize: [2, 8], aFill: [3, 10], aEdge: [3, 13], aTex: [2, 16], aLine: [1, 18] };
const TUBE_AT: typeof BOX_AT = { aPos: [3, 0], aNor: [3, 3], aFill: [3, 6] };

/** The least fading that lets a branch be cut before the card looked at. */
export const CUT = 0.01;

interface Mesh {
	data: WebGLBuffer;
	dim: WebGLBuffer;
	count: number;
}

export class SpaceGL {
	readonly el: HTMLCanvasElement;
	private gl: WebGLRenderingContext | null = null;
	private program: WebGLProgram | null = null;
	private at = new Map<string, number>();
	private uni = new Map<string, WebGLUniformLocation | null>();
	private boxes: Mesh | null = null;
	private tubes: Mesh | null = null;
	private walls: Mesh | null = null;

	/** `restored`: the graphics card dropped everything (the app was away): to be sent again. */
	constructor(parent: HTMLElement, restored: () => void) {
		this.el = parent.createEl("canvas", { cls: "opc-3d-canvas" });
		this.el.addEventListener("webglcontextlost", (e) => {
			e.preventDefault();
			this.program = null;
			this.boxes = this.tubes = this.walls = null;
		});
		this.el.addEventListener("webglcontextrestored", () => {
			this.start();
			restored();
		});
		this.gl = this.el.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true });
		this.start();
	}

	/** False when this device cannot draw in 3D (graphics turned off). */
	get ok(): boolean {
		return !!this.program;
	}

	private start(): void {
		const gl = this.gl;
		if (!gl) return;
		const shader = (type: number, src: string) => {
			const s = gl.createShader(type)!;
			gl.shaderSource(s, src);
			gl.compileShader(s);
			return s;
		};
		const p = gl.createProgram()!;
		gl.attachShader(p, shader(gl.VERTEX_SHADER, VERT));
		gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FRAG));
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return;
		this.program = p;
		for (const a of ATTRS) this.at.set(a, gl.getAttribLocation(p, a));
		for (const u of ["uView", "uFog", "uTex", "uText", "uBg", "uPixel", "uRound", "uCut", "uHole", "uAlpha"]) this.uni.set(u, gl.getUniformLocation(p, u));
	}

	private mesh(old: Mesh | null, data: Float32Array, count: number): Mesh | null {
		const gl = this.gl;
		if (!gl || !this.program) return null;
		const m = old ?? { data: gl.createBuffer()!, dim: gl.createBuffer()!, count: 0 };
		gl.bindBuffer(gl.ARRAY_BUFFER, m.data);
		gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
		m.count = count;
		return m;
	}

	setBoxes(data: Float32Array): void {
		this.boxes = this.mesh(this.boxes, data, data.length / BOX_STRIDE);
	}

	/** `whole`: none of it is ever faded (doors that swing: sent for every frame). */
	setTubes(data: Float32Array, whole = false): void {
		this.tubes = this.mesh(this.tubes, data, data.length / TUBE_STRIDE);
		if (whole && this.tubes) this.setDims([], new Array<number>(this.tubes.count).fill(0), 1, false);
	}

	/** The walls of the rooms branches go through (none: an empty list). */
	/** `loose`: corners of the things that stand in the rooms, left out where `cut` says. */
	setWalls(data: Float32Array, loose: readonly { first: number; count: number }[] = []): void {
		this.walls = this.mesh(this.walls, data, data.length / TUBE_STRIDE);
		const gl = this.gl;
		if (!gl || !this.walls) return;
		gl.bindBuffer(gl.ARRAY_BUFFER, this.walls.dim);
		const dims = new Float32Array(this.walls.count);
		for (const l of loose) dims.fill(CUT, l.first, l.first + l.count);
		gl.bufferData(gl.ARRAY_BUFFER, dims, gl.STATIC_DRAW);
	}

	/** How faded each block and each branch is (0 as it is, 1 faded, 2 not drawn), one number each. Branches from CUT on end where `cut` says. */
	setDims(boxes: readonly number[], tubes: readonly number[] | null, tubeSize = 0, blocks = true): void {
		const gl = this.gl;
		if (!gl || !this.program) return;
		const send = (m: Mesh | null, dims: readonly number[], each: number) => {
			if (!m) return;
			const out = new Float32Array(dims.length * each);
			dims.forEach((d, i) => d && out.fill(d, i * each, (i + 1) * each));
			gl.bindBuffer(gl.ARRAY_BUFFER, m.dim);
			gl.bufferData(gl.ARRAY_BUFFER, out, gl.STATIC_DRAW);
		};
		if (blocks) send(this.boxes, boxes, BOX_VERTS);
		if (tubes) send(this.tubes, tubes, tubeSize);
	}

	/** A picture (sides powers of two) for the faces of a card. */
	texture(pic: HTMLCanvasElement): WebGLTexture | null {
		const gl = this.gl;
		if (!gl || !this.program) return null;
		const t = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, t);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic);
		gl.generateMipmap(gl.TEXTURE_2D);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		// Sharp on faces seen from the side.
		const ani = gl.getExtension("EXT_texture_filter_anisotropic");
		if (ani) gl.texParameterf(gl.TEXTURE_2D, ani.TEXTURE_MAX_ANISOTROPY_EXT, 4);
		return t;
	}

	drop(t: WebGLTexture | null): void {
		if (t) this.gl?.deleteTexture(t);
	}

	private bind(m: Mesh, at: typeof BOX_AT, stride: number): void {
		const gl = this.gl!;
		gl.bindBuffer(gl.ARRAY_BUFFER, m.data);
		for (const a of ATTRS) {
			const loc = this.at.get(a)!;
			if (loc < 0) continue;
			const where = at[a];
			if (where) {
				gl.enableVertexAttribArray(loc);
				gl.vertexAttribPointer(loc, where[0], gl.FLOAT, false, stride * 4, where[1] * 4);
			} else if (a !== "aDim") {
				gl.disableVertexAttribArray(loc);
				gl.vertexAttrib4f(loc, 0, 0, 0, 1);
			}
		}
		const dim = this.at.get("aDim")!;
		gl.bindBuffer(gl.ARRAY_BUFFER, m.dim);
		gl.enableVertexAttribArray(dim);
		gl.vertexAttribPointer(dim, 1, gl.FLOAT, false, 0, 0);
	}

	/**
	 * One picture. `w` × `h`: the view in CSS pixels; `focal` as in camera.ts, so what is drawn
	 * lies where project() says. `texts`: the blocks (by number) with their pictures.
	 * `walls`: which parts of the walls show, and how solid they are.
	 */
	draw(cam: Camera, view: { w: number; h: number; focal: number; ratio: number; reach: number; fog: [number, number]; bg: Rgb; cut: number; hole?: readonly [number, number, number, number] | null }, texts: Iterable<{ index: number; tex: WebGLTexture }>, walls?: { alpha: number; parts: readonly { first: number; count: number }[] }): void {
		const gl = this.gl;
		if (!gl || !this.program) return;
		const { w, h, focal } = view;
		const [pw, ph] = [Math.max(1, Math.round(w * view.ratio)), Math.max(1, Math.round(h * view.ratio))];
		if (this.el.width !== pw || this.el.height !== ph) {
			this.el.width = pw;
			this.el.height = ph;
		}
		gl.viewport(0, 0, pw, ph);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.useProgram(this.program);
		const { f, r, d } = axes(cam);
		const e = eye(cam);
		const near = Math.max(4, cam.dist * 0.01);
		const far = Math.max(near * 10, cam.dist + view.reach * 2);
		const [sx, sy] = [(2 * focal) / w, (-2 * focal) / h];
		const row = (a: { x: number; y: number; z: number }, k: number) => [a.x * k, a.y * k, a.z * k, -(a.x * e.x + a.y * e.y + a.z * e.z) * k];
		const X = row(r, sx);
		const Y = row(d, sy);
		const W = row(f, 1);
		const [za, zb] = [(far + near) / (far - near), (-2 * far * near) / (far - near)];
		const Z = W.map((v, i) => v * za + (i === 3 ? zb : 0));
		gl.uniformMatrix4fv(this.uni.get("uView")!, false, [0, 1, 2, 3].flatMap((c) => [X[c]!, Y[c]!, Z[c]!, W[c]!]));
		gl.uniform2f(this.uni.get("uFog")!, view.fog[0], view.fog[1]);
		gl.uniform3f(this.uni.get("uBg")!, ...(view.bg as [number, number, number]));
		gl.uniform1f(this.uni.get("uPixel")!, 1 / (focal * view.ratio));
		gl.uniform1f(this.uni.get("uCut")!, view.cut);
		// Left out only where it would cover the card (its corners on screen, y down); null: everywhere.
		const hole = (r: readonly [number, number, number, number] | null | undefined) => {
			const k = view.ratio;
			gl.uniform4f(this.uni.get("uHole")!, ...(r ? ([r[0] * k, (h - r[3]) * k, r[2] * k, (h - r[1]) * k] as const) : ([-1e6, -1e6, 1e6, 1e6] as const)));
		};
		hole(view.hole);
		const flag = (name: string, on: boolean) => gl.uniform1f(this.uni.get(name)!, on ? 1 : 0);
		gl.disable(gl.BLEND);
		flag("uText", false);
		gl.uniform1f(this.uni.get("uAlpha")!, 1);
		flag("uRound", true);
		if (this.tubes?.count) {
			this.bind(this.tubes, TUBE_AT, TUBE_STRIDE);
			gl.drawArrays(gl.TRIANGLES, 0, this.tubes.count);
		}
		// What stands in a room goes wherever it is nearer, not only over the card.
		hole(null);
		if (walls?.alpha === 1) this.drawWalls(walls);
		flag("uRound", false);
		gl.uniform1f(this.uni.get("uCut")!, 0);
		if (!this.boxes?.count) return;
		this.bind(this.boxes, BOX_AT, BOX_STRIDE);
		gl.drawArrays(gl.TRIANGLES, 0, this.boxes.count);
		// The texts, on the faces just drawn.
		flag("uText", true);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		gl.uniform1i(this.uni.get("uTex")!, 0);
		gl.activeTexture(gl.TEXTURE0);
		for (const x of texts) {
			gl.bindTexture(gl.TEXTURE_2D, x.tex);
			gl.drawArrays(gl.TRIANGLES, x.index * BOX_VERTS, BOX_VERTS);
		}
		if (walls && walls.alpha < 1) {
			// Walls like glass, over what is behind them.
			flag("uText", false);
			flag("uRound", true);
			gl.uniform1f(this.uni.get("uAlpha")!, walls.alpha);
			gl.depthMask(false);
			this.drawWalls(walls);
			gl.depthMask(true);
		}
	}

	/** Each wall only from inside its room, so a room is looked into from any side. */
	private drawWalls(walls: { parts: readonly { first: number; count: number }[] }): void {
		const gl = this.gl!;
		if (!this.walls?.count) return;
		this.bind(this.walls, TUBE_AT, TUBE_STRIDE);
		gl.enable(gl.CULL_FACE);
		gl.cullFace(gl.FRONT);
		for (const p of walls.parts) gl.drawArrays(gl.TRIANGLES, p.first, p.count);
		gl.disable(gl.CULL_FACE);
	}

	destroy(): void {
		// Few 3D pictures may be open at once: this one is given back now, not when memory is cleaned.
		this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
		this.gl = null;
		this.program = null;
	}
}
