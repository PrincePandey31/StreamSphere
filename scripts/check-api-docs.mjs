import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const spec = JSON.parse(read("docs/openapi.json"));
const expected = new Set();
const prefixes = { "app.ts": { v:"/api/v1" }, "media-routes.ts": { v:"/api/v1/studio" }, "playback.ts": {v:"/api/v1",p:"/api/v1/playback",lists:"/api/v1/playlists",path:"/api/v1/playlists/:id/items/:contentId"}, "billing.ts":{v:"/api/v1/billing"}, "insights.ts":{} };
for (const [file, vars] of Object.entries(prefixes)) {
  const source=read("apps/backend/src/"+file);
  const pattern=/app\.(get|post|patch|put|delete)\(\s*(?:"([^"]+)"|(\w+)(?:\s*\+\s*"([^"]+)")?)\s*,/g;
  for (const [,method,literal,variable,suffix] of source.matchAll(pattern)) {
    assert(literal || vars[variable],"Unknown route expression in "+file);
    const path=(literal || vars[variable]+(suffix||"")).replace(/:(\w+)/g,"{$1}");
    expected.add(method+" "+path);
  }
}
const actual=new Set();
for (const [path,operations] of Object.entries(spec.paths)) for(const [method,op] of Object.entries(operations)){
  actual.add(method+" "+path);
  assert(op.operationId && op.responses && Array.isArray(op.security));
  for(const [,name] of path.matchAll(/\{(\w+)\}/g)) assert(op.parameters?.some(p=>p.name===name && p.in==="path" && p.required));
}
assert.deepEqual([...actual].sort(),[...expected].sort());
console.log("PASS OpenAPI route coverage: "+actual.size+" operations.");
