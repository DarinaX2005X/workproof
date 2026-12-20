import { readFile, stat, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseJSON, validateRequest } from "../core.mjs";
import { createExample } from "./exchange.mjs";

const [, , file, output] = process.argv;
if (!file || !output) throw new Error("Usage: node sample.mjs <request.json> <new-folder>");
if ((await stat(file)).size > 262144) throw new Error("Request exceeds 256 KiB.");
const request = parseJSON(await readFile(file, "utf8"));
validateRequest(request);
if (Date.now() >= request.expiresAt) throw new Error("Request expired. Create a new one in the reader.");
const example = await createExample();
const bundle = await example.respond(request, [0,1]);
const directory = resolve(output);
await mkdir(directory);
for (const [name, data] of Object.entries(bundle)) {
  await writeFile(join(directory, name + ".json"), JSON.stringify(data,null,2), {flag:"wx"});
}
console.log("Created a fictional response in " + JSON.stringify(directory));
console.log("Audience: " + JSON.stringify(request.audience));
console.log("Sample issuer and status keys (compare with pins.json):");
console.log(JSON.stringify(bundle.pins, null, 2));
