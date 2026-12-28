// Run after npm run build. Uses installed Chrome/Edge and a localhost fixture server.
// No production API, account, database, or browser profile is used.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { deflateSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browserPath = process.env.CHROME_BIN || [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/chromium", "/usr/bin/google-chrome",
].find(existsSync);
assert.ok(browserPath, "Set CHROME_BIN to an installed Chrome/Edge/Chromium executable");
const profile = await mkdtemp(path.join(os.tmpdir(), "baha-browser-test-"));
function syntheticPng(value = 0) {
  const chunk = (type, data) => {
    const payload = Buffer.concat([Buffer.from(type), data]);
    let crc = 0xffffffff;
    for (const byte of payload) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([size, payload, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(4); header.writeUInt32BE(4, 4); header[8] = 8; header[9] = 6;
  const pixels = Buffer.alloc(4 * 17);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) pixels.set([value % 256, 120, 200, 160], y * 17 + 1 + x * 4);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
const requests = [];
const prediction = (req) => ({
  data_version: 1, inference_time_ms: 10, speedup_vs_physics: 100,
  engine_mode_used: "fast_lgbm", effective_culvert_alpha: .06,
  infra_state: req.infra_state, compare_baseline: req.compare_baseline,
  max_flood_depth_m: 1, inundated_area_km2: req.discharge_rate / 1000,
  baseline_inundated_area_km2: 1, backwater_delta_H_mean_m: .01,
  backwater_delta_H_p95_m: .02, backwater_delta_H_max_m: .03,
  hoa_thinh_p95_delta_H_m: .02, stagnation_p95_hours: 1, extra_stagnation_p95_hours: .1,
  lateral_thrust_p95_kn_m: 1, road_safe_pct: 100, road_caution_pct: 0,
  road_impassable_pct: 0, alert_level: "LEVEL_1_NORMAL", alert_label_vi: "TEST SCENARIO",
  recommended_actions: ["Synthetic browser test"], estimated_exposed_households: 0,
  cut_off_segments: [], flooded_road_geojson: { type: "FeatureCollection", features: [] },
  depth_overlay_data_url: `data:image/png;base64,${syntheticPng(req.discharge_rate / 100)}`,
  delta_h_overlay_data_url: `data:image/png;base64,${syntheticPng(10)}`,
  duration_overlay_data_url: `data:image/png;base64,${syntheticPng(20)}`,
  mesh_corners_lonlat: [[108.95,13.18],[109.42,13.18],[109.42,12.88],[108.95,12.88]],
  cross_section: { latitude_deg: req.cross_section_lat, infra_state: req.infra_state,
    compare_baseline: req.compare_baseline, max_delta_h_m: .03, points: [] },
});
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const json = (body, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  try {
    if (url.pathname === "/api/predict-flood") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      requests.push(data.discharge_rate);
      if (data.discharge_rate === 6000) await new Promise((resolve) => setTimeout(resolve, 1000));
      if (data.discharge_rate === 8000) return json({ detail: "synthetic prediction failure" }, 503);
      return json(prediction(data));
    }
    if (url.pathname === "/api/sync-status") return json({ data_version: 1, is_rebuilding: false, last_synced_at: "2026-12-08T00:00:00Z", last_changed_files: [], last_sync_mode: "fixture" });
    if (url.pathname === "/api/public/live-status") {
      return json({
        mode: "BACKGROUND_WATCH",
        cadence_summary_vi: "fixture",
        disclaimer_vi: "fixture",
        live_conditions: {
          source_mode: "offline_fallback",
          fetched_at: "2026-12-08T00:00:00Z",
          valid_at: null,
          is_stale: true,
          source_note: "fixture",
          provider: "fixture",
          glofas_cung_son_m3s: 1000,
          glofas_tuy_hoa_m3s: 1100,
          tide_msl_m: null,
          tide_source: "offline_fallback_1.4m",
          stations: [],
          suggested_inputs: null,
        },
        active_telemetry: null,
        latest_telemetry: null,
        active_bulletin: null,
        open_incidents_count: 0,
        uncertainty_summary: null,
        baseline_prediction: null,
        worst_case_prediction: null,
      });
    }
    if (url.pathname === "/api/monitoring/stations") {
      return json({
        fetched_at: "2026-12-08T00:00:00Z",
        source_mode: "offline_fallback",
        hours: 72,
        reservoirs: [],
        river_gauges: [],
        rain_subzones: [],
        active_station_alerts: [],
      });
    }
    if (url.pathname === "/api/ops/summary") return json({ total_field_checkpoints: 0, verified_field_checkpoints: 0, open_incidents_count: 0, total_incidents_count: 0, active_bulletin: null });
    if (url.pathname.startsWith("/api/ops/")) return json({ items: [] });
    if (url.pathname.startsWith("/api/")) return json({ detail: "unneeded fixture endpoint" }, 503);
    if (url.pathname === "/popupContent.js") {
      const code = await readFile(path.join(root, "src/components/popupContent.ts"), "utf8");
      res.writeHead(200, { "Content-Type": "application/javascript" });
      return res.end(ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
    }
    const dist = path.join(root, "dist");
    const target = path.resolve(dist, url.pathname === "/" || url.pathname === "/dss" ? "index.html" : "." + url.pathname);
    assert.ok(target.startsWith(dist + path.sep));
    const type = target.endsWith(".js") ? "application/javascript" : target.endsWith(".css") ? "text/css" : "text/html";
    res.writeHead(200, { "Content-Type": type }); res.end(await readFile(target));
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
let chrome, socket;
let browserLog = "";
try {
  chrome = spawn(browserPath, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-gpu", "--window-size=1440,1000", "about:blank"],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let errors = "";
  chrome.stderr.on("data", (chunk) => { errors += chunk; browserLog += chunk; });
  const until = async (fn, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const result = await fn(); if (result) return result; await new Promise((r) => setTimeout(r, 80)); }
    throw new Error("Timed out waiting for browser assertion");
  };
  const match = await until(() => errors.match(/DevTools listening on (ws:\/\/[^\s]+)/));
  const debugOrigin = match[1].replace(/^ws:/, "http:").split("/devtools/")[0];
  const targets = await (await fetch(`${debugOrigin}/json/list`)).json();
  socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const runtimeErrors = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Fetch.requestPaused") {
      send("Fetch.fulfillRequest", { requestId: message.params.requestId, responseCode: 200,
        responseHeaders: [{name: "Content-Type", value: "image/png"}, {name: "Access-Control-Allow-Origin", value: "*"}], body: syntheticPng() }).catch(() => {});
    }
    if (message.method === "Runtime.exceptionThrown") runtimeErrors.push(message.params.exceptionDetails);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, timer } = pending.get(message.id); pending.delete(message.id); clearTimeout(timer);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value;
  };
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Fetch.enable", { patterns: [{urlPattern: "https://*"}] });
  await send("Page.navigate", { url: `${origin}/` });
  await until(() => evaluate(`document.body.textContent.toUpperCase().includes('THEO DÕI NỀN')`));
  assert.equal(await evaluate(`document.body.textContent.includes('16.100')`), false, "Public background mode must not show 16.100 superflood");
  assert.equal(await evaluate(`!!document.querySelector('button[aria-label="Định vị vị trí hiện tại của tôi (GPS)"], button[aria-label="Định vị GPS của tôi"]')`), true, "Public view must expose personal GPS button");
  assert.equal(await evaluate(`!!document.querySelector('button[aria-label^="Dời mặt cắt ngang"]')`), false, "Citizen view must not expose transect button");
  await evaluate(`(() => { const el = document.querySelector('[aria-label="Map"]') || document.querySelector('.maplibregl-canvas'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); })()`);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await evaluate(`document.body.textContent.includes('SAFE')`), false, "Citizen view must not show fabricated SAFE badge without model result");
  await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Địa hình')?.click()`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(runtimeErrors.length, 0, JSON.stringify(runtimeErrors));
  console.log("PASS: public route (/) opens safely in BACKGROUND_WATCH mode without SAFE/transect bugs");

  await send("Page.navigate", { url: `${origin}/dss?q=16100` });
  await until(() => evaluate(`!!document.querySelector('input[type="range"][min="0"][max="20000"]')`));
  const runModel = () => evaluate(`Array.from(document.querySelectorAll('button')).find((b) => /^Chạy /.test(b.textContent?.trim() || ''))?.click()`);
  await runModel();
  await until(() => requests.includes(16100));
  const openReport = async () => {
    await evaluate(`document.querySelector('button[aria-label="Tiện ích hệ thống (Báo cáo, Chia sẻ, Đồng bộ)"]').click()`);
    await until(() => evaluate(`Array.from(document.querySelectorAll('button')).some((b) => b.textContent?.includes('Xuất Báo cáo & GeoJSON') && !b.disabled)`));
    await evaluate(`Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Xuất Báo cáo & GeoJSON')).click()`);
    await until(() => evaluate(`!!document.getElementById('report-modal-title')`));
  };
  await openReport();
  assert.match(await evaluate(`document.querySelector('[aria-labelledby="report-modal-title"]').textContent`), /16\.100/);
  const changeQ = async (q) => {
    await evaluate(`(() => { const e = document.querySelector('input[type="range"][min="0"][max="20000"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${q}'); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await runModel();
  };
  await changeQ(6000);
  await until(() => requests.includes(6000));
  assert.equal(await evaluate(`!!document.getElementById('report-modal-title')`), false, "Stale report must disappear while new result is pending");
  await changeQ(7000);
  await until(() => requests.includes(7000));
  await new Promise((r) => setTimeout(r, 1200));
  await openReport();
  const report = await evaluate(`document.querySelector('[aria-labelledby="report-modal-title"]').textContent`);
  assert.match(report, /7\.000/); assert.doesNotMatch(report, /6\.000/);
  const href = await evaluate(`document.querySelector('a[download="baha_flood_scenario.geojson"]').href`);
  assert.equal(new URL(href).searchParams.get("discharge_rate"), "7000");
  assert.equal(new URL(href).searchParams.get("data_version"), "1");
  console.log("PASS: delayed older prediction cannot replace current report; export matches scenario/version");
  await changeQ(8000);
  await until(() => evaluate(`document.body.textContent.includes('synthetic prediction failure')`));
  assert.equal(await evaluate(`!!document.getElementById('report-modal-title')`), false);
  console.log("PASS: failed prediction cannot export the previous result");

  await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
  await new Promise((r) => setTimeout(r, 250));
  const overflowCheck = await evaluate(`(() => {
    const header = document.querySelector('header.workspace-header');
    const btns = Array.from(header.querySelectorAll('button')).filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const clipped = btns.filter((b) => {
      const r = b.getBoundingClientRect();
      return r.right > 320.5 || r.left < -0.5;
    }).map((b) => ({ label: b.getAttribute('aria-label') || b.textContent?.trim(), left: b.getBoundingClientRect().left, right: b.getBoundingClientRect().right }));
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, clipped };
  })()`);
  assert.ok(overflowCheck.scrollWidth <= 320, `Horizontal overflow at 320px: ${JSON.stringify(overflowCheck)}`);
  assert.equal(overflowCheck.clipped.length, 0, `Clipped header buttons at 320px: ${JSON.stringify(overflowCheck)}`);
  console.log("PASS: zero horizontal overflow and zero clipped header buttons at 320x640");
  await send("Emulation.clearDeviceMetricsOverride");
  const inert = await evaluate(`(async () => { const { popupContent } = await import('/popupContent.js');
    const payload = '<img src=x onerror="window.__xssExecuted=true">';
    const root = popupContent([{text: payload}, {text: '<script>window.__xssExecuted=true</script>'}]);
    document.body.appendChild(root);
    await new Promise(r => setTimeout(r, 100));
    return {text: root.children[0].textContent, injectedNodes: root.querySelectorAll('img,script').length, executed: !!window.__xssExecuted}; })()`);
  assert.equal(inert.injectedNodes, 0); assert.equal(inert.executed, false); assert.match(inert.text, /<img/);
  console.log("PASS: popup HTML/script payloads remain inert text in a real browser");
  assert.equal(runtimeErrors.length, 0, JSON.stringify(runtimeErrors));
  await send("Browser.close");
} catch (error) {
  console.error(browserLog.slice(-2500));
  throw error;
} finally {
  socket?.close();
  if (chrome && chrome.exitCode === null) { chrome.kill(); await Promise.race([once(chrome, "exit"), new Promise((r) => setTimeout(r, 3000))]); }
  server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  // Only remove the unique temporary browser profile owned by this test.
  const resolved = path.resolve(profile);
  assert.ok(path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("baha-browser-test-"));
  await rm(resolved, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
