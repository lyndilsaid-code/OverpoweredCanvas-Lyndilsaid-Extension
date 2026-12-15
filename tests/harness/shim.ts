// Obsidian's DOM helpers and the bits of its API the surfaces use.
const P = HTMLElement.prototype as any;
function make(this: any, tag: string, o: any = {}) {
	const el = document.createElement(tag);
	if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
	if (o.text !== undefined) el.textContent = o.text;
	if (o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, String(v));
	if (this) this.appendChild(el);
	return el;
}
P.createEl = function (tag: string, o?: any) { return make.call(this, tag, o); };
P.createDiv = function (o?: any) { return make.call(this, "div", o); };
P.createSpan = function (o?: any) { return make.call(this, "span", o); };
P.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); };
P.addClass = function (...c: string[]) { this.classList.add(...c); };
(SVGElement.prototype as any).addClass = P.addClass;
P.removeClass = function (...c: string[]) { this.classList.remove(...c); };
P.toggleClass = function (c: string, on: boolean) { this.classList.toggle(c, on); };
P.hasClass = function (c: string) { return this.classList.contains(c); };
P.hide = function () { this.style.display = "none"; };
P.show = function () { this.style.display = ""; };
P.toggle = function (on: boolean) { this.style.display = on ? "" : "none"; };
P.setText = function (t: string) { this.textContent = t; };
P.setCssProps = function (p: Record<string, string>) { for (const [k, v] of Object.entries(p)) this.style.setProperty(k, v); };
(window as any).createEl = (tag: string, o?: any) => make.call(null, tag, o);
(window as any).createDiv = (o?: any) => make.call(null, "div", o);
