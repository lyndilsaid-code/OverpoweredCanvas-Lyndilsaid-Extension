import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Files the builds keep as base64. */
const base64 = {
	name: "base64",
	enforce: "pre" as const,
	load: (id: string) => (/\.(bin|woff2)$/.test(id) ? `export default ${JSON.stringify(readFileSync(id).toString("base64"))}` : null),
};

export default defineConfig({
	plugins: [base64],
	resolve: {
		// Neither exists at run time: "obsidian" ships only types, the worker comes from the build.
		alias: {
			obsidian: fileURLToPath(new URL("./src/testing/obsidian-stub.ts", import.meta.url)),
			"elk-worker-source": fileURLToPath(new URL("./src/testing/elk-worker-stub.ts", import.meta.url)),
			"ocr-worker-source": fileURLToPath(new URL("./src/testing/elk-worker-stub.ts", import.meta.url)),
			"emoji-data": fileURLToPath(new URL("./src/testing/emoji-data-stub.ts", import.meta.url)),
		},
	},
	test: {
		include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"],
		environment: "node",
		// Tests read stylesheets as text (`?raw`); without this they come empty.
		css: true,
	},
});
