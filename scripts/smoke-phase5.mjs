import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const origin = process.env.SMOKE_WEB_ORIGIN || "http://web:3218";
const base = "/api/v1";
const slug = "phase5-smoke-" + randomUUID();
const work = await mkdtemp(join(tmpdir(), "streamsphere-"));
let title, viewer, admin, device, stream, adminCookie, viewerCookie;
const headers = (token) => token ? { Authorization: "Bearer " + token } : {};
async function call(path, method = "GET", token, body, expected = [200], cookie) {
  const res = await fetch(origin + base + path, {
    method,
    headers: { ...headers(token), ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { "Content-Type": Buffer.isBuffer(body) ? "video/mp4" : "application/json" }) },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  assert(expected.includes(res.status), method + " operation returned " + res.status + " (expected " + expected.join("/") + ")");
  return { data: res.status === 204 ? null : (await res.json()).data, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const data = async (...args) => (await call(...args)).data;
async function child(url) {
  const res = await fetch(origin + url, { signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 200);
  const line = (await res.text()).split(/\r?\n/).find(s => s.startsWith(base + "/playback/"));
  assert(line, "missing signed child URL");
  return line;
}
try {
  for (const endpoint of ["http://api:5218/ready", "http://media:8218/ready"]) {
    assert((await fetch(endpoint, { signal: AbortSignal.timeout(10000) })).ok, "service not ready");
  }
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  await call("/me", "GET", undefined, undefined, [401]);
  const plans = await data("/plans");
  assert(plans.find(p => p.code === "FREE"));
  // Existing admin password is read only inside the isolated tool container.
  const login = await call("/auth/login", "POST", undefined, { email: "admin@streamsphere.example", password: process.env.DEMO_PASSWORD });
  admin = login.data.accessToken; adminCookie = login.cookie;
  const registered = await call("/auth/register", "POST", undefined, { email: slug + "@streamsphere.example", displayName: "Container smoke test", password: randomBytes(32).toString("hex") }, [201]);
  viewer = registered.data.accessToken; viewerCookie = registered.cookie;
  await call("/admin/analytics", "GET", viewer, undefined, [403]);
  await call("/admin/analytics", "GET", admin);
  const category = (await data("/studio/categories", "GET", admin))[0];
  title = await data("/studio/contents", "POST", admin, { slug, categoryId: category.id, title: "Container smoke test " + slug, description: "Synthetic FFmpeg test pattern", type: "MOVIE", accessTier: "FREE" }, [201]);
  const fixture = join(work, "fixture.mp4");
  execFileSync("ffmpeg", ["-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc2=size=1280x720:rate=25","-t","2","-c:v","libx264","-threads","2","-pix_fmt","yuv420p","-y",fixture], {timeout: 30000});
  const bytes = await readFile(fixture);
  const asset = await data("/studio/contents/" + title.id + "/assets", "POST", admin, bytes, [201]);
  const replay = await data("/studio/contents/" + title.id + "/assets", "POST", admin, bytes);
  assert.equal(replay.id, asset.id);
  const finish = Date.now() + 150000;
  let ready = false;
  while (Date.now() < finish) {
    const items = (await data("/studio/contents?q=" + slug, "GET", admin)).items;
    const a = items.find(x => x.id === title.id)?.assets.find(x => x.id === asset.id);
    assert.notEqual(a?.status, "FAILED", "worker failed; inspect docker compose logs worker");
    if (a?.status === "READY") { assert.equal(a.renditions.length, 2); assert.equal(a.thumbnails.length, 1); ready = true; break; }
    await new Promise(r => setTimeout(r, 2000));
  }
  assert(ready, "worker did not complete");
  await data("/studio/contents/" + title.id + "/publication", "PATCH", admin, {status:"PUBLISHED"});
  device = await data("/devices", "POST", viewer, {externalId:randomUUID(),label:"Container smoke"}, [201]);
  stream = await data("/playback", "POST", viewer, {contentId:title.id,deviceId:device.id});
  const segment = await child(await child(stream.url));
  const video = await fetch(origin + segment, {signal:AbortSignal.timeout(15000)});
  assert.equal(video.status, 200);
  assert((await video.arrayBuffer()).byteLength > 100);
  await call("/playback/" + stream.id, "DELETE", viewer, undefined, [204]);
  stream = undefined;
  assert.equal((await fetch(origin + segment)).status, 403);
  await data("/recommendations", "GET", viewer);
  const billing = await data("/billing/orders", "GET", viewer);
  if (billing.enabled) {
    const order = await data("/billing/orders","POST",viewer,{planCode:"BASIC",requestKey:randomUUID()},[201]);
    await data("/billing/orders/" + order.id + "/simulate","POST",viewer,{outcome:"FAILED"});
    assert((await data("/notifications","GET",viewer)).items.length >= 1);
  }
  console.log("PASS web proxy, security headers, role checks, private storage, FFmpeg worker, signed HLS, session revocation, recommendations and billing mode.");
} finally {
  // Preserve verification records, but unpublish the test title and revoke the test session/device.
  const cleanup = [];
  if (stream) cleanup.push(() => call("/playback/" + stream.id,"DELETE",viewer,undefined,[204]));
  if (device) cleanup.push(() => call("/devices/" + device.id,"DELETE",viewer,undefined,[204]));
  if (title) cleanup.push(() => call("/studio/contents/" + title.id + "/publication","PATCH",admin,{status:"DRAFT"}));
  if (viewerCookie) cleanup.push(() => call("/auth/logout","POST",undefined,{},[204],viewerCookie));
  if (adminCookie) cleanup.push(() => call("/auth/logout","POST",undefined,{},[204],adminCookie));
  for (const action of cleanup) {
    try { await action(); } catch { console.warn("Synthetic cleanup failed; review the verification records in Studio."); process.exitCode=1; }
  }
  await rm(work,{recursive:true,force:true});
}
