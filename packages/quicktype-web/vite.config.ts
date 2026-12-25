import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

import { getBuildInfo } from "./build-info.ts";

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	base: "",
	build: {
		outDir: "./build",
		rollupOptions: {
			input: {
				main: resolve(rootDir, "index.html"),
				privacy: resolve(rootDir, "public/privacy/index.html"),
				terms: resolve(rootDir, "public/terms/index.html"),
			},
		},
	},
	plugins: [tailwindcss(), react()],
	server: {
		// this ensures that the browser opens upon server start
		open: true,
		// this sets a default port to 3000
		port: 3000,
	},
	define: {
		"process.env.CI": false,
		__BUILD_INFO__: JSON.stringify(getBuildInfo()),
	},
});
