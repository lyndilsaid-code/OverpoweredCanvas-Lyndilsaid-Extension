/**
 * A group's label on the board shown like a card title when it holds Markdown (a link, marks):
 * "([[Nefro uro.pdf#page=88|📖]])Nephron" reads as "📖 Nephron", as in the table of contents. Only
 * what is shown changes: the label itself (the group's name) stays as written, and editing it shows
 * the Markdown again.
 */
import type { ModuleContext } from "../../core/module";
import type { CanvasNodeLike } from "../../internals/types";
import { renderTitle, titleMarkdown } from "../../ui/card-title";
import { nodeType } from "../shared";

/** Labels worth rendering: links, embeds, marks or HTML. */
const MARKDOWN = /\[\[|\]\(|==|\*\*|<[a-z]/i;

export function formatGroupLabels(ctx: ModuleContext<object>): void {
	const watched = new WeakMap<HTMLElement, MutationObserver>();

	const editing = (label: HTMLElement) => label.getAttr("contenteditable") === "true" || label.isContentEditable;

	const clear = (label: HTMLElement) => {
		label.removeClass("opc-label-rendered");
		label.querySelector(":scope > .opc-label-render")?.remove();
	};

	const draw = (node: CanvasNodeLike) => {
		const label = node.labelEl;
		if (!label) return;
		const text = node.getData().label ?? "";
		if (nodeType(node) !== "group" || !MARKDOWN.test(text) || editing(label)) return clear(label);
		const current = label.querySelector<HTMLElement>(":scope > .opc-label-render");
		if (current && current.dataset.source === text) return;
		current?.remove();
		label.removeClass("opc-label-rendered");
		// The label's own size before its raw text is hidden.
		const size = label.win.getComputedStyle(label).fontSize;
		const span = label.createSpan({ cls: "opc-label-render", attr: { contenteditable: "false", "data-source": text } });
		span.style.fontSize = size;
		label.addClass("opc-label-rendered");
		renderTitle(ctx.app, span, titleMarkdown(text), node.canvas.view.file?.path ?? "");
	};

	const watch = (node: CanvasNodeLike) => {
		const label = node.labelEl;
		if (!label || watched.has(label)) return;
		// Editing starts: the Markdown comes back (only it may be read as the new name). The core
		// rewrites the label's text: draw again.
		const observer = new MutationObserver(() => {
			if (editing(label)) clear(label);
			else if (!label.querySelector(":scope > .opc-label-render")) draw(node);
		});
		observer.observe(label, { attributes: true, attributeFilter: ["contenteditable"], childList: true });
		watched.set(label, observer);
	};

	ctx.decorateNodes({
		apply: (node) => {
			if (nodeType(node) !== "group") return;
			watch(node);
			draw(node);
		},
		clear: (node) => {
			const label = node.labelEl;
			if (!label) return;
			watched.get(label)?.disconnect();
			watched.delete(label);
			clear(label);
		},
	});
}
