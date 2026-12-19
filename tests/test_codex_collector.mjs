import assert from "node:assert/strict";
import test from "node:test";
import { formatCodexQuota } from "../collector/push_cockpit_codex.mjs";

const now = Math.floor(Date.now() / 1000);
const quota = {
  hourly_window_present: true, hourly_percentage: 80, hourly_reset_time: now + 3600,
  weekly_window_present: true, weekly_percentage: 35, weekly_reset_time: now + 86400,
};

test("Codex metrics and summary preserve the two remaining percentages", () => {
  assert.deepEqual(formatCodexQuota(quota), {
    five_hour: { remaining: 80, reset_at: now + 3600 },
    seven_day: { remaining: 35, reset_at: now + 86400 },
    summary: "5h left 80% · week left 35%",
  });
  const exhausted = formatCodexQuota({ ...quota, weekly_percentage: 0 });
  assert.equal(exhausted.summary, "5h left 80% · week left 0%");
  assert.equal(exhausted.seven_day.remaining, 0);
});

test("omit unavailable windows and their placeholder percentages", () => {
  const absent = { ...quota, weekly_window_present: false, weekly_percentage: 100 };
  assert.deepEqual(formatCodexQuota(absent), {
    five_hour: { remaining: 80, reset_at: now + 3600 }, summary: "5h left 80%",
  });
  assert.deepEqual(formatCodexQuota({ ...absent, hourly_window_present: false }), {
    summary: "额度暂未刷新",
  });
  assert.equal(formatCodexQuota({ ...quota, hourly_reset_time: now - 60 }).summary, "week left 35%");
});

test("a legacy weekly window in the hourly slot appears only as 7D", () => {
  assert.deepEqual(formatCodexQuota({
    hourly_percentage: 45, hourly_reset_time: now + 86400, weekly_window_present: false,
  }), {
    seven_day: { remaining: 45, reset_at: now + 86400 }, summary: "week left 45%",
  });
});

test("only local --json output retains the watch reader aliases", () => {
  const local = formatCodexQuota(quota, true);
  assert.equal(local.five_hour.used, 80);
  assert.equal(local.seven_day.used, 35);
  const remote = formatCodexQuota(quota);
  assert.equal("used" in remote.five_hour, false);
  assert.equal("used" in remote.seven_day, false);
});
