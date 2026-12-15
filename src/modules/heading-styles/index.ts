import { Setting } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { HEADING_LEVELS, HEADING_PRESETS, readLevels, type HeadingLevels } from "./logic";

export interface HeadingStylesSettings {
	/** Each heading level's color ("" = the theme's) and size in em (0 = the theme's); levels 7 to 9 are the deep headings. */
	levels: HeadingLevels;
}

type Ctx = ModuleContext<HeadingStylesSettings>;

/**
 * Heading styles (Lyndilsaid Extension, 15 Dec): a color and a size for each Markdown heading,
 * H1 to H6, and for the deep headings H7 to H9 that schema mode writes past H6 (collapsible
 * callouts). Set through the variables Obsidian styles headings with, so reading view, Live
 * Preview and the theme's own heading look all follow.
 */
export const headingStylesModule = defineModule<HeadingStylesSettings>({
	id: "heading-styles",
	name: "headingStyles.name",
	description: "headingStyles.desc",
	group: "notes",
	defaultEnabled: true,
	defaultSettings: { levels: {} },
	sanitizeSettings: (raw) => ({ levels: readLevels((raw as { levels?: unknown } | undefined)?.levels) }),

	enable(ctx: Ctx) {
		const set = new Set<string>();
		const apply = () => {
			const body = activeDocument.body;
			for (const name of set) body.style.removeProperty(name);
			set.clear();
			for (const level of HEADING_LEVELS) {
				const l = ctx.settings.levels[level];
				const prefix = level <= 6 ? `--h${level}` : `--opc-h${level}`;
				if (l?.color) {
					body.style.setProperty(`${prefix}-color`, l.color);
					set.add(`${prefix}-color`);
				}
				if (l?.size) {
					body.style.setProperty(`${prefix}-size`, `${l.size}em`);
					set.add(`${prefix}-size`);
				}
			}
		};
		apply();
		ctx.onSettingsChange(apply);
		ctx.registerEvent(ctx.app.workspace.on("css-change", apply));
		ctx.register(() => {
			for (const name of set) activeDocument.body.style.removeProperty(name);
		});
	},

	renderSettings(el: HTMLElement, ctx: Ctx) {
		const t = ctx.t;
		new Setting(el)
			.setName(t("headingStyles.preset.name"))
			.setDesc(t("headingStyles.preset.desc"))
			.addDropdown((d) => {
				d.addOption("", t("headingStyles.preset.pick"));
				for (const id of Object.keys(HEADING_PRESETS)) d.addOption(id, t(`headingStyles.preset.${id}` as never));
				d.onChange((id) => {
					const preset = HEADING_PRESETS[id];
					if (!preset) return;
					void ctx.updateSettings({ levels: { ...preset } }).then(() => {
						el.empty();
						headingStylesModule.renderSettings?.(el, ctx);
					});
				});
			});
		for (const level of HEADING_LEVELS) {
			const now = ctx.settings.levels[level] ?? { color: "", size: 0 };
			const save = (next: { color: string; size: number }) => void ctx.updateSettings({ levels: { ...ctx.settings.levels, [level]: next } });
			const row = new Setting(el).setName(t(level <= 6 ? "headingStyles.level" : "headingStyles.deep", { n: String(level) }));
			row.addColorPicker((p) => p.setValue(now.color || "#888888").onChange((v) => save({ ...(ctx.settings.levels[level] ?? { size: 0 }), color: v })));
			row.addExtraButton((b) =>
				b
					.setIcon("rotate-ccw")
					.setTooltip(t("headingStyles.themeColor"))
					.onClick(() => save({ ...(ctx.settings.levels[level] ?? { size: 0 }), color: "" })),
			);
			row.addSlider((s) =>
				s
					.setLimits(0, 3, 0.05)
					.setValue(now.size)
					.setDynamicTooltip()
					.onChange((v) => save({ ...(ctx.settings.levels[level] ?? { color: "" }), size: v })),
			);
		}
	},
});
