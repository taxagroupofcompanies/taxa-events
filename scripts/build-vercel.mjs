import "./build.mjs";
import {copyFile, mkdir} from "node:fs/promises";

await mkdir("dist/site", {recursive:true});
await Promise.all([
  ...["index.html","style.css","logo.png"].map(file => copyFile("web/" + file,"dist/site/" + file)),
  copyFile("dist/client/app.txt","dist/site/app.js")
]);
