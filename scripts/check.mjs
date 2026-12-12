import { readFile, access, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
assert.equal(manifest.manifest_version, 3);
assert.deepEqual(manifest.permissions, ["storage"]);
assert.equal(manifest.host_permissions, undefined);
assert.equal(manifest.declarative_net_request, undefined);
assert.deepEqual(manifest.content_scripts[0].matches, ["https://*.paramountplus.com/*"]);
const assets = [manifest.background.service_worker, manifest.action.default_popup,
  ...Object.values(manifest.icons), ...manifest.content_scripts.flatMap(script => script.js),
  ...manifest.web_accessible_resources.flatMap(entry => entry.resources)];
for (const asset of assets) await access(new URL(asset, root));
let count = 0;
for (const dir of ["", "src/", "popup/"]) {
  for (const file of await readdir(new URL(dir, root))) {
    if (!file.endsWith(".js")) continue;
    const path = new URL(dir + file, root);
    execFileSync(process.execPath, ["--check", fileURLToPath(path)]);
    const source = await readFile(path, "utf8");
    assert(!/\b(?:fetch|XMLHttpRequest|eval)\s*\(/.test(source), `${file}: chamada de rede ou código dinâmico inesperado`);
    assert(!/\.(?:playbackRate|volume)\s*=/.test(source), `${file}: alteração inesperada de velocidade ou volume`);
    if (file !== "playback.js") assert(!/\.currentTime\s*=/.test(source), `${file}: busca fora do controlador de retomada`);
    count++;
  }
}
console.log(`Manifesto, permissões, recursos e sintaxe de ${count} arquivos verificados.`);
