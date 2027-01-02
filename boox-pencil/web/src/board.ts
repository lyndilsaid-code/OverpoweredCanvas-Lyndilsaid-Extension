/**
 * The board under the paper: the part of Obsidian's canvas the plugin's modules use, on the same
 * data. The Infinite paper lies over it and does the showing; what is here keeps the file, the
 * selection and the undo steps exactly as Obsidian does (docs/INTERNALS.md), so a note comes back
 * from the app with everything the app does not know still in it.
 *
 * Item types Obsidian itself does not know, and connectors without an end, are kept apart and
 * written back too (the app must never lose a part of a note).
 */
import type { CanvasEdgeData, CanvasFileData, CanvasNodeData, EdgeSide } from "../../../src/data/json-canvas";
import type { AppFile } from "./files";
import { files } from "./files";
import { type App, debounce, type Debouncer, FileView, MarkdownRenderer, Scope, setIcon, type WorkspaceLeaf } from "./obsidian";

interface Pt {
	x: number;
	y: number;
}
interface Size {
	width: number;
	height: number;
}
interface Box {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}
type Item = BoardNode | BoardEdge;
type Raw = Record<string, unknown>;

const SVG = "http://www.w3.org/2000/svg";
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
const hits = (a: Box, b: Box) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

// ---- cards

class BoardNode {
	id = "";
	x = 0;
	y = 0;
	width = 0;
	height = 0;
	color = "";
	zIndex = 0;
	aspectRatio = 0;
	unknownData: Raw = {};
	initialized = true;
	isAttached = true;
	isEditing = false;
	isContentMounted = true;
	child: unknown = null;
	labelEl: HTMLElement | null = null;
	readonly nodeEl = createDiv({ cls: "canvas-node" });
	readonly containerEl = this.nodeEl.createDiv({ cls: "canvas-node-container" });
	readonly contentEl = this.containerEl.createDiv({ cls: "canvas-node-content" });
	readonly placeholderEl = createDiv();
	constructor(readonly canvas: Board) {
		this.nodeEl.addEventListener("click", () => canvas.selectOnly(this));
	}
	get app(): App {
		return this.canvas.app;
	}
	getData(): CanvasNodeData {
		const out: Raw = { ...this.unknownData, id: this.id, x: this.x, y: this.y, width: this.width, height: this.height };
		if (this.color) out.color = this.color;
		else delete out.color;
		return out as unknown as CanvasNodeData;
	}
	setData(data: CanvasNodeData): void {
		const { x, y, width, height, color, ...rest } = data;
		this.unknownData = rest as Raw;
		this.id = data.id;
		this.color = color ?? "";
		// Not through moveAndResize: loading a card is not moving it (marks on it would come loose).
		this.put({ x, y, width, height });
	}
	private put(r: Pt & Size): void {
		this.x = Math.round(r.x);
		this.y = Math.round(r.y);
		this.width = Math.round(r.width);
		this.height = Math.round(r.height);
		this.canvas.markMoved(this);
	}
	moveAndResize(r: Pt & Size): void {
		this.put(r);
	}
	moveTo(p: Pt): void {
		this.moveAndResize({ x: p.x, y: p.y, width: this.width, height: this.height });
	}
	resize(s: Size): void {
		this.moveAndResize({ x: this.x, y: this.y, width: s.width, height: s.height });
	}
	setColor(color: string): void {
		this.color = color;
		this.canvas.markDirty(this);
	}
	getBBox(): Box {
		return { minX: this.x, minY: this.y, maxX: this.x + this.width, maxY: this.y + this.height };
	}
	render(): void {
		this.nodeEl.setCssStyles({ transform: `translate(${this.x}px, ${this.y}px)`, width: `${this.width}px`, height: `${this.height}px`, zIndex: String(this.zIndex) });
	}
	updateZIndex(): void {
		this.zIndex = ++this.canvas.zIndexCounter;
	}
	renderZIndex(): void {
		this.nodeEl.style.zIndex = String(this.zIndex);
	}
	updateBreakpoint(): void {}
	attach(): void {}
	detach(): void {}
	setIsEditing(on: boolean): void {
		this.isEditing = on;
	}
	startEditing(): void {}
	onPointerdown(): void {}
	onContextMenu(): void {}
	focus(): void {}
	blur(): void {
		this.setIsEditing(false);
	}
	showMenu(): void {}
}

class TextNode extends BoardNode {
	text = "";
	private shown = "\u0000";
	override setData(data: CanvasNodeData): void {
		super.setData(data);
		this.text = String((data as unknown as Raw).text ?? "");
		this.canvas.markDirty(this);
	}
	override getData(): CanvasNodeData {
		return { ...super.getData(), text: this.text } as CanvasNodeData;
	}
	setText(text: string): void {
		this.text = text;
		this.canvas.markDirty(this);
	}
	override render(): void {
		super.render();
		if (this.shown === this.text) return;
		this.shown = this.text;
		this.contentEl.empty();
		void MarkdownRenderer.render(null, this.text, this.contentEl);
	}
}
class FileNode extends BoardNode {
	file: AppFile | null = null;
	filePath = "";
	subpath = "";
	override setData(data: CanvasNodeData): void {
		super.setData(data);
		const d = data as unknown as Raw;
		this.filePath = String(d.file ?? "");
		this.subpath = String(d.subpath ?? "");
		this.contentEl.setText(this.filePath);
	}
}
class LinkNode extends BoardNode {
	url = "";
	override setData(data: CanvasNodeData): void {
		super.setData(data);
		this.url = String((data as unknown as Raw).url ?? "");
		this.contentEl.setText(this.url);
	}
}
class GroupNode extends BoardNode {
	label = "";
	constructor(canvas: Board) {
		super(canvas);
		this.nodeEl.addClass("canvas-node-group");
		this.labelEl = this.nodeEl.createDiv({ cls: "canvas-group-label" });
	}
	override setData(data: CanvasNodeData): void {
		super.setData(data);
		this.setLabel(String((data as unknown as Raw).label ?? ""));
	}
	override getData(): CanvasNodeData {
		const out = { ...super.getData() } as unknown as Raw;
		if (this.label || "label" in out) out.label = this.label;
		return out as unknown as CanvasNodeData;
	}
	setLabel(label: string): void {
		this.label = label;
		this.labelEl?.setText(label);
	}
}
const KINDS: Record<string, new (canvas: Board) => BoardNode> = { text: TextNode, file: FileNode, link: LinkNode, group: GroupNode };

// ---- connectors

interface End {
	node: BoardNode;
	side: EdgeSide;
	end: "none" | "arrow";
}
const OUT: Record<string, Pt> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const at = (e: End): Pt => {
	const o = OUT[e.side] ?? OUT.right!;
	return { x: e.node.x + (e.node.width * (1 + o.x)) / 2, y: e.node.y + (e.node.height * (1 + o.y)) / 2 };
};

class BoardEdge {
	id = "";
	color = "";
	label = "";
	from!: End;
	to!: End;
	unknownData: Raw = {};
	initialized = true;
	isAttached = true;
	bezier: { from: Pt; to: Pt; cp1: Pt; cp2: Pt; path: string } | undefined;
	labelElement = null;
	fromLineEnd: { el: SVGGElement; type: "arrow" } | null = null;
	toLineEnd: { el: SVGGElement; type: "arrow" } | null = null;
	readonly lineGroupEl = document.createElementNS(SVG, "g");
	readonly lineEndGroupEl = document.createElementNS(SVG, "g");
	readonly path = { interaction: document.createElementNS(SVG, "path"), display: document.createElementNS(SVG, "path") };
	constructor(readonly canvas: Board) {
		this.path.interaction.addClass("canvas-interaction-path");
		this.path.display.addClass("canvas-display-path");
		this.lineGroupEl.append(this.path.interaction, this.path.display);
	}
	getData(): CanvasEdgeData {
		const out: Raw = { ...this.unknownData, id: this.id, fromNode: this.from.node.id, fromSide: this.from.side, toNode: this.to.node.id, toSide: this.to.side };
		// As Obsidian: an end is written only when it is not the ready-made one, unless it was there.
		if (this.from.end !== "none" || "fromEnd" in out) out.fromEnd = this.from.end;
		if (this.to.end !== "arrow" || "toEnd" in out) out.toEnd = this.to.end;
		if (this.color) out.color = this.color;
		if (this.label) out.label = this.label;
		return out as unknown as CanvasEdgeData;
	}
	setData(data: CanvasEdgeData): void {
		const { color, label, ...rest } = data as CanvasEdgeData & { color?: string; label?: string };
		const from = this.canvas.nodes.get(data.fromNode);
		const to = this.canvas.nodes.get(data.toNode);
		if (!from || !to) return;
		this.id = data.id;
		this.unknownData = rest as unknown as Raw;
		this.color = color ?? "";
		this.label = label ?? "";
		const ends = data as unknown as { fromEnd?: "none" | "arrow"; toEnd?: "none" | "arrow" };
		this.update({ node: from, side: data.fromSide ?? "right", end: ends.fromEnd ?? "none" }, { node: to, side: data.toSide ?? "left", end: ends.toEnd ?? "arrow" });
	}
	update(from: End, to: End): void {
		if (this.from && this.canvas.edges.get(this.id) === this) {
			this.canvas.edgeFrom.delete(this.from.node, this);
			this.canvas.edgeTo.delete(this.to.node, this);
			this.canvas.edgeFrom.add(from.node, this);
			this.canvas.edgeTo.add(to.node, this);
		}
		this.from = from;
		this.to = to;
		this.canvas.markDirty(this);
	}
	setColor(color: string): void {
		this.color = color;
		this.canvas.markDirty(this);
	}
	setLabel(label: string): void {
		this.label = label;
		this.canvas.markDirty(this);
	}
	updatePath(): void {
		const a = at(this.from);
		const b = at(this.to);
		const far = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) / 2.5);
		const oa = OUT[this.from.side] ?? OUT.right!;
		const ob = OUT[this.to.side] ?? OUT.left!;
		const cp1 = { x: a.x + oa.x * far, y: a.y + oa.y * far };
		const cp2 = { x: b.x + ob.x * far, y: b.y + ob.y * far };
		const path = `M${a.x},${a.y} C${cp1.x},${cp1.y} ${cp2.x},${cp2.y} ${b.x},${b.y}`;
		this.bezier = { from: a, to: b, cp1, cp2, path };
		this.path.display.setAttribute("d", path);
		this.path.interaction.setAttribute("d", path);
	}
	render(): void {
		this.updatePath();
	}
	getBBox(): Box {
		const a = at(this.from);
		const b = at(this.to);
		return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
	}
	getCenter(): Pt {
		if (!this.bezier) this.updatePath();
		const { from, to, cp1, cp2 } = this.bezier!;
		return { x: (from.x + 3 * cp1.x + 3 * cp2.x + to.x) / 8, y: (from.y + 3 * cp1.y + 3 * cp2.y + to.y) / 8 };
	}
	attach(): void {}
	detach(): void {}
	focus(): void {}
	blur(): void {}
}

class EdgeIndex {
	private readonly map = new Map<BoardNode, Set<BoardEdge>>();
	add(node: BoardNode, edge: BoardEdge): void {
		if (!this.map.has(node)) this.map.set(node, new Set());
		this.map.get(node)!.add(edge);
	}
	delete(node: BoardNode, edge: BoardEdge): void {
		this.map.get(node)?.delete(edge);
	}
	getArray(node: BoardNode): BoardEdge[] {
		return [...(this.map.get(node) ?? [])];
	}
	get(node: BoardNode): Set<BoardEdge> | undefined {
		return this.map.get(node);
	}
}

// ---- undo steps, the selection's bar

class BoardHistory {
	data: CanvasFileData[] = [];
	current = -1;
	max = 100;
	canUndo(): boolean {
		return this.current > 0;
	}
	canRedo(): boolean {
		return this.current < this.data.length - 1;
	}
	push(d: CanvasFileData): void {
		this.data.splice(this.current + 1);
		this.data.push(d);
		if (this.data.length > this.max) this.data.shift();
		this.current = this.data.length - 1;
	}
	replace(d: CanvasFileData): void {
		this.data[this.current] = d;
	}
	clear(): void {
		this.data = [];
		this.current = -1;
	}
	undo(): CanvasFileData | null {
		return this.canUndo() ? this.data[--this.current]! : null;
	}
	redo(): CanvasFileData | null {
		return this.canRedo() ? this.data[++this.current]! : null;
	}
}

class BoardMenu {
	readonly containerEl = createDiv({ cls: "canvas-menu-container" });
	readonly menuEl = this.containerEl.createDiv({ cls: "canvas-menu" });
	readonly selection = { selectionEl: createDiv({ cls: "canvas-selection" }) };
	constructor(readonly canvas: Board) {}
	render(rebuild: boolean): void {
		if (rebuild) this.menuEl.empty();
	}
}

// ---- the board

export class Board {
	nodes = new Map<string, BoardNode>();
	edges = new Map<string, BoardEdge>();
	selection = new Set<Item>();
	data: CanvasFileData = { nodes: [], edges: [] } as unknown as CanvasFileData;
	readonly history = new BoardHistory();
	readonly requestPushHistory: Debouncer = debounce((d) => this.pushHistory(d as CanvasFileData), 250, true);
	readonly edgeFrom = new EdgeIndex();
	readonly edgeTo = new EdgeIndex();
	readonly nodeIndex = { search: (b: Box) => [...this.nodes.values()].filter((n) => hits(n.getBBox(), b)) };
	readonly = false;
	x = 0;
	y = 0;
	zoom = 0;
	tx = 0;
	ty = 0;
	tZoom = 0;
	zoomCenter: Pt | null = null;
	zoomBreakpoint = -10;
	gridSpacing = 20;
	zIndexCounter = 0;
	isDragging = false;
	readonly options = { snapToGrid: false, snapToObjects: false };
	readonly config = { zoomMultiplier: 1, objectSnapDistance: 10, minContainerDimension: 60, defaultTextNodeDimensions: { width: 250, height: 60 }, defaultFileNodeDimensions: { width: 400, height: 400 } };
	readonly wrapperEl = createDiv({ cls: "canvas-wrapper" });
	readonly canvasEl = this.wrapperEl.createDiv({ cls: "canvas" });
	readonly edgeContainerEl = document.createElementNS(SVG, "svg");
	readonly edgeEndContainerEl = document.createElementNS(SVG, "svg");
	readonly canvasControlsEl = this.wrapperEl.createDiv({ cls: "canvas-controls" });
	readonly cardMenuEl = this.wrapperEl.createDiv({ cls: "canvas-card-menu" });
	readonly menu = new BoardMenu(this);
	canvasRect = { width: 0, height: 0, cx: 0, cy: 0, left: 0, top: 0 };
	/** Items this board cannot show: written back untouched. */
	private kept: { nodes: CanvasNodeData[]; edges: CanvasEdgeData[] } = { nodes: [], edges: [] };
	private readonly dirty = new Set<Item>();
	private frame = 0;

	constructor(
		readonly app: App,
		readonly view: BoardView,
	) {
		this.edgeContainerEl.addClass("canvas-edges");
		this.canvasEl.append(this.edgeContainerEl, this.edgeEndContainerEl);
		this.wrapperEl.append(this.menu.containerEl);
		// Obsidian's own zoom group: the paper reads what its buttons mean from their icons.
		const zoom = this.canvasControlsEl.createDiv({ cls: "canvas-control-group mod-raised" });
		for (const [icon, act] of [
			["plus", () => this.zoomBy(1)],
			["rotate-ccw", () => this.zoomTo(0)],
			["maximize", () => this.zoomToFit()],
			["minus", () => this.zoomBy(-1)],
		] as const) {
			const el = zoom.createDiv({ cls: "canvas-control-item" });
			setIcon(el, icon);
			el.addEventListener("click", act);
		}
		const steps = this.canvasControlsEl.createDiv({ cls: "canvas-control-group mod-raised app-steps" });
		for (const [icon, act] of [
			["undo-2", () => this.undo()],
			["redo-2", () => this.redo()],
		] as const) {
			const el = steps.createDiv({ cls: "canvas-control-item" });
			setIcon(el, icon);
			el.addEventListener("click", act);
		}
		new ResizeObserver(() => this.onResize()).observe(this.wrapperEl);
	}
	get scale(): number {
		return 2 ** this.zoom;
	}

	// data

	getData(): CanvasFileData {
		const order = [...this.nodes.values()].sort((a, b) => a.zIndex - b.zIndex);
		return { ...this.data, nodes: [...this.kept.nodes, ...order.map((n) => n.getData())], edges: [...[...this.edges.values()].map((e) => e.getData()), ...this.kept.edges] } as CanvasFileData;
	}
	setData(d: CanvasFileData): void {
		this.importData(d, true);
		this.data = d;
		this.pushHistory(d);
		// The whole note in view, for the paper to start from (it remembers its own place after that).
		this.zoomToFit();
	}
	importData(d: CanvasFileData, clear = false): Set<BoardNode> {
		const nodes = (d.nodes ?? []) as CanvasNodeData[];
		const edges = (d.edges ?? []) as CanvasEdgeData[];
		const made = new Set<BoardNode>();
		if (clear) {
			const nodeIds = new Set(nodes.map((n) => n.id));
			const edgeIds = new Set(edges.map((e) => e.id));
			for (const e of [...this.edges.values()]) if (!edgeIds.has(e.id)) this.removeEdge(e);
			for (const n of [...this.nodes.values()]) if (!nodeIds.has(n.id)) this.removeNode(n);
			this.kept = { nodes: [], edges: [] };
		}
		for (const raw of nodes) {
			const Kind = KINDS[raw.type];
			if (!Kind) {
				this.kept.nodes.push(raw);
				continue;
			}
			const old = this.nodes.get(raw.id);
			const node = old ?? new Kind(this);
			node.setData(raw);
			node.zIndex = ++this.zIndexCounter;
			if (!old) this.addNode(node);
			made.add(node);
		}
		for (const raw of edges) {
			if (!this.nodes.has(raw.fromNode) || !this.nodes.has(raw.toNode)) {
				this.kept.edges.push(raw);
				continue;
			}
			const old = this.edges.get(raw.id);
			const edge = old ?? new BoardEdge(this);
			edge.setData(raw);
			if (!old) this.addEdge(edge);
		}
		this.requestFrame();
		return made;
	}
	getSelectionData(selection: Set<Item> = this.selection): { nodes: CanvasNodeData[]; edges: CanvasEdgeData[]; center: Pt } {
		const nodes = [...selection].filter((i): i is BoardNode => i instanceof BoardNode);
		const inside = new Set(nodes);
		const edges = [...this.edges.values()].filter((e) => inside.has(e.from.node) && inside.has(e.to.node));
		const box = around(nodes) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
		return { nodes: nodes.map((n) => n.getData()), edges: edges.map((e) => e.getData()), center: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 } };
	}
	cloneData(d: { nodes: CanvasNodeData[]; edges: CanvasEdgeData[] }, offset: Pt | null): CanvasFileData {
		const ids = new Map(d.nodes.map((n) => [n.id, uid()]));
		return {
			nodes: d.nodes.map((n) => ({ ...n, id: ids.get(n.id)!, x: n.x + (offset?.x ?? 0), y: n.y + (offset?.y ?? 0) })),
			edges: d.edges.map((e) => ({ ...e, id: uid(), fromNode: ids.get(e.fromNode) ?? e.fromNode, toNode: ids.get(e.toNode) ?? e.toNode })),
		} as CanvasFileData;
	}
	requestSave(history = true): void {
		this.data = this.getData();
		if (history) this.requestPushHistory(this.data);
		this.view.requestSave();
	}
	pushHistory(d: CanvasFileData): void {
		this.history.push(d);
	}
	overrideHistory(): void {
		this.history.replace(this.getData());
	}
	applyHistory(d: CanvasFileData): void {
		this.importData(d, true);
		this.data = d;
		this.view.requestSave();
	}
	undo(): void {
		const d = this.history.undo();
		if (d) this.applyHistory(d);
	}
	redo(): void {
		const d = this.history.redo();
		if (d) this.applyHistory(d);
	}

	// items

	addNode(node: BoardNode): void {
		this.nodes.set(node.id, node);
		this.canvasEl.appendChild(node.nodeEl);
		this.markDirty(node);
	}
	removeNode(node: BoardNode): void {
		for (const e of this.getEdgesForNode(node)) this.removeEdge(e);
		this.deselect(node);
		this.nodes.delete(node.id);
		this.dirty.delete(node);
		node.nodeEl.remove();
	}
	addEdge(edge: BoardEdge): void {
		this.edges.set(edge.id, edge);
		this.edgeFrom.add(edge.from.node, edge);
		this.edgeTo.add(edge.to.node, edge);
		this.edgeContainerEl.appendChild(edge.lineGroupEl);
		this.markDirty(edge);
	}
	removeEdge(edge: BoardEdge): void {
		this.deselect(edge);
		this.edges.delete(edge.id);
		this.edgeFrom.delete(edge.from.node, edge);
		this.edgeTo.delete(edge.to.node, edge);
		this.dirty.delete(edge);
		edge.lineGroupEl.remove();
	}
	getEdgesForNode(node: BoardNode): BoardEdge[] {
		return [...new Set([...this.edgeFrom.getArray(node), ...this.edgeTo.getArray(node)])];
	}
	private place(type: string, o: { pos: Pt; size?: Size; position?: string; save?: boolean; focus?: boolean }, size: Size, extra: Raw): BoardNode {
		const s = o.size ?? size;
		const pos = o.position === "center" ? { x: o.pos.x - s.width / 2, y: o.pos.y - s.height / 2 } : o.pos;
		const node = new KINDS[type]!(this);
		node.setData({ id: uid(), type, ...extra, ...pos, ...s } as unknown as CanvasNodeData);
		node.zIndex = ++this.zIndexCounter;
		this.addNode(node);
		if (o.save !== false) this.requestSave();
		if (o.focus !== false) this.selectOnly(node);
		return node;
	}
	createTextNode(o: { pos: Pt; size?: Size; position?: string; text?: string; save?: boolean; focus?: boolean }): BoardNode {
		return this.place("text", o, this.config.defaultTextNodeDimensions, { text: o.text ?? "" });
	}
	createFileNode(o: { pos: Pt; size?: Size; position?: string; file: AppFile; subpath?: string; save?: boolean; focus?: boolean }): BoardNode {
		return this.place("file", o, this.config.defaultFileNodeDimensions, { file: o.file.path, ...(o.subpath ? { subpath: o.subpath } : {}) });
	}
	createGroupNode(o: { pos: Pt; size?: Size; position?: string; label?: string; save?: boolean; focus?: boolean }): BoardNode {
		const node = this.place("group", o, { width: 400, height: 300 }, { label: o.label ?? "" });
		node.zIndex = Math.min(0, ...[...this.nodes.values()].map((n) => n.zIndex)) - 1;
		return node;
	}
	dragTempNode(evt: PointerEvent, size: Size, onDrop: (pos: Pt) => void): void {
		const start = { x: evt.clientX, y: evt.clientY };
		const up = (e: PointerEvent) => {
			window.removeEventListener("pointerup", up);
			if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10) return;
			const p = this.posFromEvt(e);
			onDrop({ x: p.x - size.width / 2, y: p.y - size.height / 2 });
		};
		window.addEventListener("pointerup", up);
	}
	deleteSelection(): void {
		for (const i of [...this.selection]) {
			if (i instanceof BoardNode) this.removeNode(i);
			else this.removeEdge(i);
		}
		this.requestSave();
	}

	// selection

	updateSelection(fn: () => void): void {
		fn();
		this.menu.render(true);
	}
	select(i: Item): void {
		this.updateSelection(() => this.selection.add(i));
	}
	deselect(i: Item): void {
		if (this.selection.has(i)) this.updateSelection(() => this.selection.delete(i));
	}
	selectOnly(i: Item): void {
		this.updateSelection(() => {
			this.selection.clear();
			this.selection.add(i);
		});
	}
	selectAll(items?: Set<Item>): void {
		this.updateSelection(() => {
			this.selection = new Set(items ?? this.nodes.values());
		});
	}
	deselectAll(): void {
		if (this.selection.size) this.updateSelection(() => this.selection.clear());
	}

	// where things are

	getIntersectingNodes(b: Box): BoardNode[] {
		return this.nodeIndex.search(b);
	}
	getContainingNodes(b: Box): BoardNode[] {
		return [...this.nodes.values()].filter((n) => n.x >= b.minX && n.y >= b.minY && n.x + n.width <= b.maxX && n.y + n.height <= b.maxY);
	}
	hitTestNode(p: Pt, margin = 0): BoardNode | null {
		const found = this.nodeIndex.search({ minX: p.x - margin, minY: p.y - margin, maxX: p.x + margin, maxY: p.y + margin });
		return found.sort((a, b) => b.zIndex - a.zIndex)[0] ?? null;
	}
	onResize(): void {
		const r = this.wrapperEl.getBoundingClientRect();
		this.canvasRect = { width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, left: r.left, top: r.top };
		this.requestFrame();
	}
	posFromClient(p: Pt): Pt {
		return { x: this.x + (p.x - this.canvasRect.cx) / this.scale, y: this.y + (p.y - this.canvasRect.cy) / this.scale };
	}
	posFromEvt(e: { clientX: number; clientY: number }): Pt {
		return this.posFromClient({ x: e.clientX, y: e.clientY });
	}
	domFromPos(p: Pt): Pt {
		return { x: (p.x - this.x) * this.scale + this.canvasRect.width / 2, y: (p.y - this.y) * this.scale + this.canvasRect.height / 2 };
	}
	posCenter(): Pt {
		return { x: this.x, y: this.y };
	}
	getViewportBBox(): Box {
		const w = this.canvasRect.width / 2 / this.scale;
		const h = this.canvasRect.height / 2 / this.scale;
		return { minX: this.x - w, minY: this.y - h, maxX: this.x + w, maxY: this.y + h };
	}
	setViewport(x: number, y: number, zoom: number): void {
		this.x = this.tx = x;
		this.y = this.ty = y;
		this.zoom = this.tZoom = Math.max(-6, Math.min(4, zoom));
		this.markViewportChanged();
	}
	panTo(x: number, y: number): void {
		this.setViewport(x, y, this.zoom);
	}
	panBy(dx: number, dy: number): void {
		this.setViewport(this.x + dx, this.y + dy, this.zoom);
	}
	zoomBy(d: number): void {
		this.setViewport(this.x, this.y, this.zoom + d);
	}
	zoomTo(zoom: number): void {
		this.setViewport(this.x, this.y, zoom);
	}
	zoomToBbox(b: Box): void {
		const { width = 1, height = 1 } = this.canvasRect;
		const s = Math.min((width || 1) / Math.max(1, b.maxX - b.minX), (height || 1) / Math.max(1, b.maxY - b.minY)) * 0.9;
		this.setViewport((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, Math.min(0, Math.log2(s)));
	}
	panIntoView(b: Box): void {
		this.panTo((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
	}
	zoomToFit(): void {
		const b = around([...this.nodes.values()]);
		if (b) this.zoomToBbox(b);
	}
	zoomToSelection(): void {
		const b = around([...this.selection]);
		if (b) this.zoomToBbox(b);
	}

	// frames

	markViewportChanged(): void {
		this.requestFrame();
	}
	markDirty(i: Item): void {
		this.dirty.add(i);
		this.requestFrame();
	}
	markMoved(i: Item): void {
		this.dirty.add(i);
		if (i instanceof BoardNode) for (const e of this.getEdgesForNode(i)) this.dirty.add(e);
		this.requestFrame();
	}
	requestFrame(): void {
		this.frame ||= window.requestAnimationFrame(() => {
			this.frame = 0;
			this.canvasEl.style.transform = `translate(${this.canvasRect.width / 2}px, ${this.canvasRect.height / 2}px) scale(${this.scale}) translate(${-this.x}px, ${-this.y}px)`;
			const items = [...this.dirty];
			this.dirty.clear();
			for (const i of items) {
				try {
					i.render();
				} catch (e) {
					console.error(e);
				}
			}
			this.virtualize();
		});
	}
	virtualize(): void {}
	rerenderViewport(): void {
		this.requestFrame();
	}
	setReadonly(on: boolean): void {
		this.readonly = on;
	}
	getZIndex(): number {
		return this.zIndexCounter;
	}
	showQuickSettingsMenu(): void {}
	onSelectionContextMenu(): void {}
}

function around(items: { getBBox(): Box }[]): Box | null {
	if (!items.length) return null;
	const all = items.map((i) => i.getBBox());
	return { minX: Math.min(...all.map((b) => b.minX)), minY: Math.min(...all.map((b) => b.minY)), maxX: Math.max(...all.map((b) => b.maxX)), maxY: Math.max(...all.map((b) => b.maxY)) };
}

// ---- its tab

export class BoardView extends FileView {
	readonly canvas: Board;
	/** The file did not take the note (told to the user by the app). */
	onSaveFailed: () => void = () => {};
	/** A sheet was opened in it, in a panel. */
	onLoaded: () => void = () => {};
	private readonly later = debounce(() => this.save(), 1500, true);
	private broken = false;
	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
		this.scope = new Scope();
		this.canvas = new Board(this.app, this);
		this.contentEl.appendChild(this.canvas.wrapperEl);
	}
	override getViewType(): string {
		return "canvas";
	}
	override getDisplayText(): string {
		return this.file?.basename ?? "";
	}
	getViewData(): string {
		return JSON.stringify(this.canvas.data, null, "\t");
	}
	setViewData(text: string, clear: boolean): void {
		const data = (text.trim() ? JSON.parse(text) : {}) as CanvasFileData;
		if (clear) this.canvas.history.clear();
		this.canvas.setData(data);
	}
	/** Opens a note; throws when it is not one, and then nothing of it is ever written. */
	openFile(file: AppFile): void {
		this.save();
		// Open in another panel, with strokes not written yet.
		for (const b of BoardView.open) if (b !== this && b.file === file) void b.save();
		const text = files.read(file);
		this.broken = true;
		this.file = file;
		this.setViewData(text, true);
		this.broken = false;
		this.saved = this.getViewData();
	}
	override onLoadFile(file: AppFile): Promise<void> {
		this.openFile(file);
		this.onLoaded();
		return Promise.resolve();
	}
	override onUnloadFile(): Promise<void> {
		this.leave();
		return Promise.resolve();
	}
	override onResize(): void {
		this.canvas.onResize();
	}
	override onload(): void {
		BoardView.open.add(this);
		// Another one is written in now: nothing of this one waits.
		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => leaf !== this.leaf && void this.save()));
		// The same sheet can be open beside itself: what is drawn in one shows in the other.
		this.registerEvent(
			this.app.vault.on("modify", (file, from) => {
				if (file !== this.file || from === this || this.broken) return;
				const text = files.read(this.file!);
				if (text === this.saved) return;
				this.later.cancel();
				this.setViewData(text, false);
				this.saved = this.getViewData();
			}),
		);
	}
	override onunload(): void {
		BoardView.open.delete(this);
	}
	/** Every one on screen. */
	static readonly open = new Set<BoardView>();
	private saved = "";
	requestSave(): void {
		this.later();
	}
	save(): Promise<void> {
		this.later.cancel();
		if (!this.file || this.broken) return Promise.resolve();
		const text = this.getViewData();
		if (text === this.saved) return Promise.resolve();
		try {
			files.write(this.file, text);
			this.saved = text;
			this.app.vault.trigger("modify", this.file, this);
		} catch {
			this.onSaveFailed();
		}
		return Promise.resolve();
	}
	/** Leaves the note (it is saved first). */
	leave(): void {
		void this.save();
		this.file = null;
	}
}
