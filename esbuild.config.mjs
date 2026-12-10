import esbuild from "esbuild";
import { builtinModules } from "module";
const prod = process.argv[2] === "production";
const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"], bundle: true, format: "cjs", target: "es2018",
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtinModules],
  // Obsidian loads plugins as CommonJS: turn import("child_process") etc. into require(), which Electron understands.
  supported: { "dynamic-import": false },
  logLevel: "info", sourcemap: prod ? false : "inline", treeShaking: true, outfile: "main.js",
});
if (prod) { await ctx.rebuild(); process.exit(0); } else { await ctx.watch(); }
