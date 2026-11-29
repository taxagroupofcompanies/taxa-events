import {build} from "esbuild";
import {copyFile, mkdir} from "node:fs/promises";

await build({
  entryPoints:["web/app.js"],bundle:true,platform:"browser",outfile:"dist/client/app.txt"
});
await build({
  entryPoints:["worker/index.js"],bundle:true,format:"esm",target:"es2022",
  loader:{".html":"text",".css":"text",".png":"binary",".txt":"text"},
  outfile:"dist/server/index.js"
});
await mkdir("dist/.openai",{recursive:true});
await copyFile(".openai/hosting.json","dist/.openai/hosting.json");
