import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [directory, imagePath, reportPath] = process.argv.slice(2);
assert(directory && imagePath && reportPath, "provide the web package, PNG fixture, and report path");
const binary = await readFile(path.join(directory, "xberg_wasm_bg.wasm"));
const image = await readFile(imagePath);
const module = await WebAssembly.compile(binary);
const glue = await import(pathToFileURL(path.resolve(directory, "xberg_wasm.js")).href);
const networkRequests = [];
globalThis.fetch = async (target) => {
  networkRequests.push(String(target));
  throw new Error("network access is disabled during the WASM smoke test");
};
await glue.default({ module_or_path: module });

const expectedText = "XBERG WASM SIZE SMOKE";
const input = glue.WasmExtractInput.fromBytes(new TextEncoder().encode(expectedText), "text/plain");
const text = (await glue.extract(input, undefined)).results[0]?.content;
assert(text?.includes(expectedText), text);

const ocr = glue.WasmOcrConfig.default();
ocr.enabled = true;
ocr.backend = "tesseract";
ocr.language = ["eng"];
const config = glue.WasmExtractionConfig.default();
config.ocr = ocr;

const outputs = [];
for (let readNumber = 0; readNumber < 2; readNumber += 1) {
  const page = glue.WasmExtractInput.fromBytes(Uint8Array.from(image), "image/png");
  const content = (await glue.extract(page, config)).results[0]?.content;
  const letters = (content ?? "").toLowerCase().replace(/[^a-z]/g, "");
  assert.match(letters, /^hellowor(?:l|ld)$/, content);
  outputs.push(content.trim());
}
assert.equal(outputs[0], outputs[1]);
assert.deepEqual(networkRequests, []);

const sections = {};
let cursor = 8;
while (cursor < binary.length) {
  const kind = binary[cursor++];
  let size = 0;
  let shift = 0;
  let chunk;
  do {
    assert(cursor < binary.length && shift < 35, "invalid WASM section size");
    chunk = binary[cursor++];
    size += (chunk & 127) * 2 ** shift;
    shift += 7;
  } while (chunk & 128);
  assert(cursor + size <= binary.length, "section extends beyond binary");
  sections[kind] = (sections[kind] ?? 0) + size;
  cursor += size;
}
const abi = {
  imports: WebAssembly.Module.imports(module).map(({ module, name, kind }) => [module, name, kind].join(":")).sort(),
  exports: WebAssembly.Module.exports(module).map(({ name, kind }) => [name, kind].join(":")).sort(),
  glue: Object.keys(glue).sort(),
};
await writeFile(reportPath, JSON.stringify({ bytes: binary.length, sections, abi, outputs }, null, 2) + "\n");
console.log(JSON.stringify({ bytes: binary.length, sections, imports: abi.imports.length, exports: abi.exports.length, outputs }));
