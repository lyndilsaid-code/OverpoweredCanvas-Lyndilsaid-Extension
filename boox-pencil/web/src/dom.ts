/** The DOM helpers Obsidian adds to every element, which the plugin's code uses everywhere. */
interface Options {
	cls?: string | string[];
	text?: string | DocumentFragment;
	attr?: Record<string, string | number | boolean | null>;
	title?: string;
	value?: string;
	type?: string;
	href?: string;
	placeholder?: string;
	parent?: Node;
	prepend?: boolean;
}

const SVG = "http://www.w3.org/2000/svg";

function dress(el: Element, o: Options | string | undefined, parent: Node | null): Element {
	const opts: Options = typeof o === "string" ? { cls: o } : (o ?? {});
	if (opts.cls) el.classList.add(...(Array.isArray(opts.cls) ? opts.cls : opts.cls.split(/\s+/)).filter(Boolean));
	if (opts.text !== undefined) (el as HTMLElement).setText(opts.text);
	for (const [k, v] of Object.entries(opts.attr ?? {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
	for (const k of ["title", "value", "type", "href", "placeholder"] as const) if (opts[k] !== undefined) (el as unknown as Record<string, unknown>)[k] = opts[k];
	const to = opts.parent ?? parent;
	if (to) opts.prepend ? to.insertBefore(el, to.firstChild) : to.appendChild(el);
	return el;
}

const create = (tag: string, o?: Options | string, parent: Node | null = null, done?: (el: Element) => void) => {
	const el = dress(document.createElement(tag), o, parent);
	done?.(el);
	return el;
};
const createSvg = (tag: string, o?: Options | string, parent: Node | null = null, done?: (el: Element) => void) => {
	const el = dress(document.createElementNS(SVG, tag), o, parent);
	done?.(el);
	return el;
};

function add(proto: object, members: Record<string, unknown>): void {
	for (const [name, value] of Object.entries(members)) if (!(name in proto)) Object.defineProperty(proto, name, { value, configurable: true, writable: true });
}

type Make = (el: Element) => void;

add(Node.prototype, {
	createEl(this: Node, tag: string, o?: Options, done?: Make) {
		return create(tag, o, this, done);
	},
	createDiv(this: Node, o?: Options, done?: Make) {
		return create("div", o, this, done);
	},
	createSpan(this: Node, o?: Options, done?: Make) {
		return create("span", o, this, done);
	},
	createSvg(this: Node, tag: string, o?: Options, done?: Make) {
		return createSvg(tag, o, this, done);
	},
	empty(this: Node) {
		while (this.lastChild) this.removeChild(this.lastChild);
	},
	detach(this: Node) {
		this.parentNode?.removeChild(this);
	},
	appendText(this: Node, text: string) {
		this.appendChild(document.createTextNode(text));
	},
	insertAfter(this: Node, node: Node, child: Node | null) {
		this.insertBefore(node, child ? child.nextSibling : this.firstChild);
		return node;
	},
	instanceOf(this: Node, type: new () => unknown) {
		return this instanceof type;
	},
	indexOf(this: Node, other: Node) {
		return Array.prototype.indexOf.call(this.childNodes, other);
	},
	setChildrenInPlace(this: Element, children: Node[]) {
		this.replaceChildren(...children);
	},
});
for (const [name, get] of [
	["doc", () => document],
	["win", () => window],
	["constructorWin", () => window],
] as const)
	Object.defineProperty(Node.prototype, name, { get, configurable: true });
Object.defineProperty(UIEvent.prototype, "win", { get: () => window, configurable: true });
Object.defineProperty(UIEvent.prototype, "doc", { get: () => document, configurable: true });
add(Event.prototype, {
	instanceOf(this: Event, type: new () => unknown) {
		return this instanceof type;
	},
});

const style = (el: HTMLElement) => el.style;
add(Element.prototype, {
	setText(this: Element, text: string | DocumentFragment) {
		if (typeof text === "string") this.textContent = text;
		else this.replaceChildren(text);
	},
	getText(this: Element) {
		return this.textContent ?? "";
	},
	addClass(this: Element, ...c: string[]) {
		this.classList.add(...c.filter(Boolean));
	},
	addClasses(this: Element, c: string[]) {
		this.classList.add(...c.filter(Boolean));
	},
	removeClass(this: Element, ...c: string[]) {
		this.classList.remove(...c.filter(Boolean));
	},
	removeClasses(this: Element, c: string[]) {
		this.classList.remove(...c.filter(Boolean));
	},
	toggleClass(this: Element, c: string | string[], on: boolean) {
		for (const x of Array.isArray(c) ? c : [c]) this.classList.toggle(x, on);
	},
	hasClass(this: Element, c: string) {
		return this.classList.contains(c);
	},
	setAttr(this: Element, name: string, value: string | number | boolean | null) {
		if (value === null) this.removeAttribute(name);
		else this.setAttribute(name, String(value));
	},
	setAttrs(this: Element, all: Record<string, string>) {
		for (const [k, v] of Object.entries(all)) this.setAttribute(k, String(v));
	},
	getAttr(this: Element, name: string) {
		return this.getAttribute(name);
	},
	matchParent(this: Element, selector: string, last?: Element) {
		for (let el: Element | null = this; el; el = el.parentElement) {
			if (el.matches(selector)) return el;
			if (el === last) break;
		}
		return null;
	},
	setCssProps(this: HTMLElement, all: Record<string, string>) {
		for (const [k, v] of Object.entries(all)) style(this).setProperty(k, v);
	},
	setCssStyles(this: HTMLElement, all: Partial<CSSStyleDeclaration>) {
		Object.assign(style(this), all);
	},
	getCssPropertyValue(this: HTMLElement, name: string) {
		return getComputedStyle(this).getPropertyValue(name);
	},
	show(this: HTMLElement) {
		style(this).display = "";
	},
	hide(this: HTMLElement) {
		style(this).display = "none";
	},
	toggle(this: HTMLElement, on: boolean) {
		style(this).display = on ? "" : "none";
	},
	toggleVisibility(this: HTMLElement, on: boolean) {
		style(this).visibility = on ? "" : "hidden";
	},
	isShown(this: HTMLElement) {
		return !!this.offsetParent;
	},
	find(this: Element, selector: string) {
		return this.querySelector(selector);
	},
	findAll(this: Element, selector: string) {
		return Array.from(this.querySelectorAll(selector));
	},
	findAllSelf(this: Element, selector: string) {
		return [...(this.matches(selector) ? [this] : []), ...Array.from(this.querySelectorAll(selector))];
	},
	onClickEvent(this: HTMLElement, cb: (e: MouseEvent) => void) {
		this.addEventListener("click", cb);
	},
	onNodeInserted() {
		return () => {};
	},
	onWindowMigrated() {
		return () => {};
	},
	trigger(this: Element, name: string) {
		this.dispatchEvent(new Event(name, { bubbles: true }));
	},
});
Object.defineProperty(HTMLElement.prototype, "innerWidth", {
	get(this: HTMLElement) {
		const s = getComputedStyle(this);
		return this.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
	},
	configurable: true,
});

type Delegated = (this: HTMLElement, evt: Event, target: HTMLElement) => unknown;
const on = function (this: EventTarget, type: string, selector: string, cb: Delegated, options?: boolean | AddEventListenerOptions) {
	this.addEventListener(
		type,
		(evt) => {
			const hit = (evt.target as Element | null)?.closest?.(selector) as HTMLElement | null;
			if (hit) cb.call(hit, evt, hit);
		},
		options,
	);
};
add(HTMLElement.prototype, { on, off() {} });
add(Document.prototype, { on, off() {} });

add(Array.prototype, {
	first(this: unknown[]) {
		return this[0];
	},
	last(this: unknown[]) {
		return this[this.length - 1];
	},
	contains(this: unknown[], x: unknown) {
		return this.includes(x);
	},
	remove(this: unknown[], x: unknown) {
		const i = this.indexOf(x);
		if (i >= 0) this.splice(i, 1);
	},
	// Newer than the browser on older tablets.
	at(this: unknown[], i: number) {
		return this[i < 0 ? this.length + i : i];
	},
	findLast(this: unknown[], f: (x: unknown, i: number, all: unknown[]) => boolean) {
		for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return this[i];
		return undefined;
	},
	findLastIndex(this: unknown[], f: (x: unknown, i: number, all: unknown[]) => boolean) {
		for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return i;
		return -1;
	},
	toSorted(this: unknown[], f?: (a: unknown, b: unknown) => number) {
		return [...this].sort(f);
	},
	toReversed(this: unknown[]) {
		return [...this].reverse();
	},
});
add(String.prototype, {
	contains(this: string, x: string) {
		return this.includes(x);
	},
	at(this: string, i: number) {
		return this[i < 0 ? this.length + i : i];
	},
	replaceAll(this: string, from: string | RegExp, to: string) {
		return typeof from === "string" ? this.split(from).join(to) : this.replace(from, to);
	},
});
add(Element.prototype, {
	replaceChildren(this: Element, ...nodes: (Node | string)[]) {
		while (this.lastChild) this.removeChild(this.lastChild);
		this.append(...nodes);
	},
});
if (!("hasOwn" in Object)) Object.defineProperty(Object, "hasOwn", { value: (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k) });

add(CanvasRenderingContext2D.prototype, {
	roundRect(this: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radius: number | number[] = 0) {
		const r = Math.min(Array.isArray(radius) ? (radius[0] ?? 0) : radius, Math.abs(w) / 2, Math.abs(h) / 2);
		this.moveTo(x + r, y);
		this.arcTo(x + w, y, x + w, y + h, r);
		this.arcTo(x + w, y + h, x, y + h, r);
		this.arcTo(x, y + h, x, y, r);
		this.arcTo(x, y, x + w, y, r);
		this.closePath();
	},
});

const g = window as unknown as Record<string, unknown>;
g.structuredClone ??= (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown;
g.activeWindow = window;
g.activeDocument = document;
g.createEl = (tag: string, o?: Options, done?: Make) => create(tag, o, null, done);
g.createDiv = (o?: Options, done?: Make) => create("div", o, null, done);
g.createSpan = (o?: Options, done?: Make) => create("span", o, null, done);
g.createSvg = (tag: string, o?: Options, done?: Make) => createSvg(tag, o, null, done);
g.createFragment = (done?: (f: DocumentFragment) => void) => {
	const f = document.createDocumentFragment();
	done?.(f);
	return f;
};
g.sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
g.nextFrame = () => new Promise((r) => window.requestAnimationFrame(r));
