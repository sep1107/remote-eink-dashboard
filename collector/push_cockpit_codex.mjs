#!/usr/bin/env node
/**
 * Read Cockpit Tools' encrypted Codex quota cache and push display-only data.
 *
 * This intentionally never serializes, logs, or sends account tokens.  The
 * Cockpit detail file must be decrypted because its quota cache and OAuth
 * tokens are stored in the same encrypted envelope; only account.quota is
 * retained after decryption.  Plan type and anonymous quota-window metadata
 * are also retained solely for the dashboard's Plus/Team and 7D display.
 *
 * Required for a push:
 *   EINK_DASHBOARD_URL=https://dashboard.example.com
 *   EINK_DASHBOARD_INGEST_TOKEN=...
 * Optional:
 *   COCKPIT_TOOLS_DATA_DIR=/Users/.../.antigravity_cockpit
 *   --check   validates cache access without making a network request
 *   --json    prints local JSON including the legacy watch reader aliases
 */
import { readFileSync } from "node:fs";
import { createDecipheriv } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dataDir = process.env.COCKPIT_TOOLS_DATA_DIR || join(homedir(), ".antigravity_cockpit");

function decryptEnvelope(envelope, key) {
  if (!envelope || envelope.algorithm !== "AES-256-GCM") {
    throw new Error("Cockpit account cache is not an AES-256-GCM envelope");
  }
  const ciphertextWithTag = Buffer.from(envelope.ciphertext, "base64");
  if (ciphertextWithTag.length < 17) {
    throw new Error("Cockpit account cache has an invalid ciphertext");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.nonce, "base64"));
  decipher.setAuthTag(ciphertextWithTag.subarray(-16));
  return Buffer.concat([
    decipher.update(ciphertextWithTag.subarray(0, -16)),
    decipher.final(),
  ]);
}

function displayPercent(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null;
}

function planBadge(account) {
  const plan = String(account.plan_type || account.auth_file_plan_type || "").toLowerCase();
  if (/team|business|enterprise/.test(plan)) return "Team";
  if (/plus|pro/.test(plan)) return "Plus";
  return plan ? plan.slice(0, 20) : "—";
}

function quotaMetric(value, resetAt) {
  const remaining = displayPercent(value);
  if (remaining === null) return null;
  const metric = { remaining };
  if (Number.isFinite(Number(resetAt)) && Number(resetAt) > 0) metric.reset_at = Math.round(Number(resetAt));
  return metric;
}

function resetWithin(resetAt, maxAheadSeconds) {
  const reset = Number(resetAt);
  const now = Math.floor(Date.now() / 1000);
  return Number.isFinite(reset) && reset > now && reset <= now + maxAheadSeconds;
}

export function formatCodexQuota(quota, localJson = false) {
  const hourlyReset = Number(quota.hourly_reset_time);
  const weeklyReset = Number(quota.weekly_reset_time);
  const hourlyIsFiveHour = resetWithin(hourlyReset, 5 * 60 * 60 + 5 * 60);
  const hourlyIsLegacySevenDay = quota.hourly_window_present !== false && !hourlyIsFiveHour
    && !resetWithin(weeklyReset, 7 * 24 * 60 * 60 + 5 * 60)
    && resetWithin(hourlyReset, 7 * 24 * 60 * 60 + 5 * 60);
  const fiveHour = quota.hourly_window_present === true && hourlyIsFiveHour
    ? quotaMetric(quota.hourly_percentage, hourlyReset)
    : null;
  let sevenDay = null;
  if (hourlyIsLegacySevenDay) {
    sevenDay = quotaMetric(quota.hourly_percentage, hourlyReset);
  } else if (quota.weekly_window_present !== false) {
    sevenDay = quotaMetric(quota.weekly_percentage, weeklyReset);
  }

  const result = {};
  const parts = [];
  if (fiveHour) {
    result.five_hour = fiveHour;
    parts.push(`5h left ${fiveHour.remaining}%`);
  }
  if (sevenDay) {
    result.seven_day = sevenDay;
    parts.push(`week left ${sevenDay.remaining}%`);
  }
  result.summary = parts.join(" · ") || "额度暂未刷新";

  // The local watch reader expects the old "used" key to contain remaining quota.
  if (localJson) {
    if (fiveHour) fiveHour.used = fiveHour.remaining;
    if (sevenDay) sevenDay.used = sevenDay.remaining;
  }
  return result;
}

function readQuotaAccounts(localJson) {
  const key = Buffer.from(readFileSync(join(dataDir, "secure-account-storage.key"), "utf8").trim(), "base64");
  if (key.length !== 32) throw new Error("Cockpit account cache key is invalid");
  const index = JSON.parse(readFileSync(join(dataDir, "codex_accounts.json"), "utf8"));
  const summaries = Array.isArray(index.accounts) ? index.accounts : [];

  return summaries.slice(0, 5).map((summary, position) => {
    const envelope = JSON.parse(readFileSync(join(dataDir, "codex_accounts", `${summary.id}.json`), "utf8"));
    const account = JSON.parse(decryptEnvelope(envelope, key).toString("utf8"));
    return {
      name: `Codex ${position + 1}`,
      plan: planBadge(account),
      ...formatCodexQuota(account.quota ?? {}, localJson),
    };
  });
}

async function push(accounts) {
  const baseUrl = (process.env.EINK_DASHBOARD_URL || "").replace(/\/$/, "");
  const ingestToken = process.env.EINK_DASHBOARD_INGEST_TOKEN;
  if (!baseUrl || !ingestToken) {
    throw new Error("EINK_DASHBOARD_URL and EINK_DASHBOARD_INGEST_TOKEN are required");
  }
  const response = await fetch(`${baseUrl}/v1/ingest/quota`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ingestToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ source: "codex", accounts }),
  });
  if (!response.ok) throw new Error(`Dashboard returned HTTP ${response.status}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const localJson = process.argv.includes("--json");
  const accounts = readQuotaAccounts(localJson);
  if (!accounts.length) throw new Error("No Cockpit Codex accounts found");
  if (process.argv.includes("--check")) {
    process.stdout.write(`Cockpit quota cache: ${accounts.length} account(s) read.\n`);
  } else if (localJson) {
    process.stdout.write(JSON.stringify({ source: "codex", accounts }));
  } else {
    await push(accounts);
    process.stdout.write(`Cockpit quota cache: ${accounts.length} account(s) pushed.\n`);
  }
}
