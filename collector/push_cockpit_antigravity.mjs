#!/usr/bin/env node
import { execFileSync } from "node:child_process";

const cli = "/Applications/Cockpit Tools.app/Contents/MacOS/cockpit-cli-bundled";
function read(...args) {
  return JSON.parse(execFileSync(cli, ["account", ...args, "--json"], {
    encoding: "utf8", timeout: 5000, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "ignore"],
  }));
}

const accounts = read("list", "antigravity");
if (accounts.length !== 1 || typeof accounts[0]?.id !== "string") throw new Error("One saved Antigravity account is required");
const { quota } = read("quota", "antigravity", accounts[0].id);
if (quota?.status !== "available" || !Array.isArray(quota.data?.models)) throw new Error("Antigravity quota unavailable");

function metric(name) {
  const model = quota.data.models.find(model => model?.name === name);
  const remaining = model?.percentage;
  if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100) throw new Error("Incomplete Antigravity quota windows");
  const reset = Date.parse(model.reset_time);
  return { used: Math.round(100 - remaining), ...(Number.isFinite(reset) ? { reset_at: Math.floor(reset / 1000) } : {}) };
}
const payload = { source: "antigravity", accounts: [
  { name: "AG Gemini", summary: "Antigravity Gemini", five_hour: metric("gemini-5h"), seven_day: metric("gemini-weekly") },
  { name: "AG 3P", summary: "Antigravity third-party", five_hour: metric("3p-5h"), seven_day: metric("3p-weekly") },
] };
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(payload));
} else {
  const url = process.env.EINK_DASHBOARD_URL;
  const token = process.env.EINK_DASHBOARD_INGEST_TOKEN;
  if (!url || !token) throw new Error("Dashboard ingest configuration missing");
  const response = await fetch(new URL("/v1/ingest/quota", url), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Dashboard returned HTTP ${response.status}`);
  console.log("Antigravity quota pushed");
}
