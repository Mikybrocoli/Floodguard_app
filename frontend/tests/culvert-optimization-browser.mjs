// Uses saved research metadata and an isolated localhost fixture; no production writes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const metrics = JSON.parse(await readFile(path.join(root, "../backend/data/spatial/research_metrics.json"), "utf8"));
const metadata = {
  lsg_available: true, c4_available: true, presets: [], sar_overlays: [], key_locations: [],
  gap_e_pareto_front: metrics.five_gaps_physics_surrogate.gap_E_pareto_retrofitting_Q16100,
  culvert_12h_warmstart: metrics.culvert_12h_warmstart, paper2_defense_cba: metrics.paper2_defense_cba,
};
const requests = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const json = (value, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
  try {
    if (url.pathname === "/api/metadata") return json(metadata);
    if (url.pathname === "/api/predict-flood") {
      let body = "";
      for await (const chunk of req) body += chunk;
      requests.push(JSON.parse(body));
      return json({ detail: "Fixture records requests without running hydraulics" }, 503);
    }
    if (url.pathname.startsWith("/api/spatial/")) return json({ type: "FeatureCollection", features: [] });
    if (url.pathname.startsWith("/api/")) return json({ detail: "Offline fixture" }, 404);
    const dist = path.join(root, "dist");
    const target = path.resolve(dist, ["/", "/dss"].includes(url.pathname) ? "index.html" : "." + url.pathname);
    assert.ok(target.startsWith(dist + path.sep));
    const bytes = await readFile(target);
    res.writeHead(200, { "Content-Type": target.endsWith(".js") ? "application/javascript" : target.endsWith(".css") ? "text/css" : "text/html" });
    res.end(bytes);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
const browserPath = process.env.CHROME_BIN || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
assert.ok(browserPath, "Set CHROME_BIN to Chrome/Edge");
const profile = await mkdtemp(path.join(os.tmpdir(), "baha-culvert-test-"));
let chrome, socket;
const runtimeErrors = [];
try {
  chrome = spawn(browserPath, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-gpu", "--window-size=1440,1080", "about:blank"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  chrome.stderr.on("data", (chunk) => { stderr += chunk; });
  const until = async (fn) => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      assert.equal(runtimeErrors.length, 0, JSON.stringify(runtimeErrors));
      const value = await fn(); if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error("Timed out waiting for optimization UI");
  };
  const match = await until(() => stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/));
  const debugOrigin = match[1].replace(/^ws:/, "http:").split("/devtools/")[0];
  const targets = await (await fetch(`${debugOrigin}/json/list`)).json();
  socket = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") runtimeErrors.push(message.params.exceptionDetails);
    if (pending.has(message.id)) {
      const item = pending.get(message.id); pending.delete(message.id); clearTimeout(item.timer);
      message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value;
  };
  const click = (text) => evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(text)})?.click()`);
  const screenshot = async (name) => {
    if (!process.env.BAHA_SCREENSHOT_DIR) return;
    const result = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(path.join(process.env.BAHA_SCREENSHOT_DIR, name), Buffer.from(result.data, "base64"));
  };
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["https://*", "http://*.openstreetmap.org/*"] });
  await send("Page.navigate", { url: origin });
  await until(() => evaluate(`document.querySelector('#culvert-optimization table')?.textContent.includes('uniform_P-02')`));
  await evaluate(`document.getElementById('culvert-optimization').scrollIntoView()`);
  await screenshot("culvert-desktop.png");
  await click("Chi phí – lợi ích tổng hợp");
  await until(() => evaluate(`document.querySelector('#culvert-optimization table')?.textContent.includes('L1m+L2-1.5k')`));
  await evaluate(`(() => { const input = document.querySelector('#culvert-optimization input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '51.5'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until(() => evaluate(`document.querySelector('#culvert-optimization [role="status"]')?.textContent.includes('L1m+L2-1.5k')`));
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('#culvert-optimization tbody tr')).filter(r => r.textContent.includes('Ngoài phạm vi')).every(r => r.querySelector('button').disabled)`), true);
  await screenshot("culvert-economics.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate(`document.getElementById('culvert-optimization').scrollIntoView()`);
  await screenshot("culvert-mobile.png");
  const overflow = await evaluate(`(() => { const section = document.getElementById('culvert-optimization'); const rect = section.getBoundingClientRect(); const scroller = section.querySelector('table').parentElement; const before = document.documentElement.scrollWidth; section.style.display = 'none'; const without = document.documentElement.scrollWidth; section.style.display = ''; return {right: rect.right, width: scroller.clientWidth, tableWidth: scroller.scrollWidth, before, without}; })()`);
  assert.ok(overflow.right <= 390 && overflow.width < overflow.tableWidth, `Table scrolling stays inside the mobile section: ${JSON.stringify(overflow)}`);
  assert.equal(overflow.before, overflow.without, "Optimization section must not increase page overflow");
  await evaluate(`document.getElementById('culvert-optimization').scrollIntoView()`);
  await evaluate(`Array.from(document.querySelectorAll('#culvert-optimization tbody tr')).find(r => r.textContent.includes('L1m+L2-1.5k')).querySelector('button').click()`);
  await until(() => requests.some((request) => request.retrofit_design_id === "D08_L1med_L2_1500"));
  const portfolioRequest = requests.find((request) => request.retrofit_design_id === "D08_L1med_L2_1500");
  assert.equal(portfolioRequest.engine_mode, "lsg_hybrid");
  assert.equal(portfolioRequest.seg_alphas, null);
  assert.equal(portfolioRequest.compare_baseline, "S2");
  assert.equal(portfolioRequest.channel_profile, "c4_d35_n025");
  await evaluate(`document.querySelector('[data-tour-id="dss-dock-infra"]').click()`);
  await click("Phương án mở cống & tối ưu chi phí →");
  await until(() => evaluate(`!!document.querySelector('.analytics table')`));
  await evaluate(`Array.from(document.querySelectorAll('.analytics tbody tr')).find(r => r.querySelector('strong').textContent === 'P-02').querySelector('button').click()`);
  await until(() => requests.some((request) => request.retrofit_design_id === "P-02"));
  const culvertRequest = requests.find((request) => request.retrofit_design_id === "P-02");
  assert.deepEqual(culvertRequest.seg_alphas, [0.09, 0.19, 0.12, 0.069]);
  assert.equal(culvertRequest.compare_baseline, "S2");
  assert.equal(runtimeErrors.length, 0);
  console.log("Browser PASS: homepage budget selection, unavailable-tier exclusion, 390px layout, portfolio deep link, DSS culvert selection and exact prediction request.");
  await send("Browser.close");
} finally {
  socket?.close();
  if (chrome && chrome.exitCode === null) { chrome.kill(); await Promise.race([once(chrome, "exit"), new Promise((resolve) => setTimeout(resolve, 3000))]); }
  server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  const resolved = path.resolve(profile);
  assert.ok(path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith("baha-culvert-test-"));
  await rm(resolved, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
