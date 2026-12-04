import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
rmSync("dist-electron", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

const node = { bundle: true, platform: "node", target: "node20", format: "cjs", external: ["electron"], logLevel: "warning" };
await build({ ...node, entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.js" });
await build({ ...node, entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.js" });
await build({ entryPoints: ["src/renderer/app.ts"], bundle: true, minify: true, target: "chrome130", format: "iife", outfile: "dist/app.js", logLevel: "warning" });
cpSync("src/renderer/index.html", "dist/index.html");
cpSync("src/renderer/styles.css", "dist/styles.css");
cpSync("public/logo.png", "dist/logo.png");
console.log("built");
