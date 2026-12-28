import { describe, expect, it } from "vitest";
import drawing from "../modules/drawing/styles.css?raw";
import toolbarSize from "../modules/toolbar-size/styles.css?raw";
import pages from "../modules/pages/styles.css?raw";
import paper from "../modules/infinite-paper/styles.css?raw";
import layers from "../modules/layers/index.ts?raw";
import frames from "../modules/frames/index.ts?raw";

/** 28 Dec: drawing on a page, the canvas's bottom bar went away (the drawing bar is at the top). */
describe("the bottom bar while drawing", () => {
	for (const [module, text] of Object.entries({ drawing, toolbarSize, pages, paper }))
		it(`${module} does not hide it`, () => {
			const css = text.replace(/\/\*[^]*?\*\//g, "");
			expect(css.length).toBeGreaterThan(500);
			for (const [, selectors, rules] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
				if (/display:\s*none/.test(rules!)) for (const s of selectors!.split(",")) expect(/\.opc-drawing\b.*\.canvas-card-menu(?!-)/.test(s), s).toBe(false);
		});
});

/** 28 Dec: "refresh is not a function" at every stroke and undo: a side panel not opened yet has no view of ours. */
describe("side panels not opened yet", () => {
	for (const [module, src] of Object.entries({ layers, frames }))
		it(`${module} asks only its own open panels`, () => {
			expect(src).toMatch(/const views = .*instanceof (Layers|Frames)View\);/);
		});
});
