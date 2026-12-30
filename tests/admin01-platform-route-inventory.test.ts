import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const expected = [
  "companies/[id]/access/route.ts",
  "companies/[id]/config/route.ts",
  "companies/[id]/plan/route.ts",
  "companies/[id]/route.ts",
  "companies/[id]/shops/route.ts",
  "companies/[id]/stock/route.ts",
  "companies/create/route.ts",
  "companies/route.ts",
  "demos/reset/route.ts",
  "demos/route.ts",
  "home/route.ts",
  "operation-jobs/route.ts",
  "overview/route.ts",
  "search/route.ts",
  "service-health/route.ts",
  "subscriptions/route.ts",
  "support-tickets/route.ts",
  "users/[id]/access/route.ts",
  "users/route.ts",
];

function discover(directory: string): string[] {
  return readdirSync(directory, { recursive: true })
    .map((entry) => entry.toString().split("\\").join("/"))
    .filter((entry) => entry.endsWith("route.ts"))
    .sort();
}

test("ADMIN-1 inventaire : les GET plateforme gardent les trois protections", () => {
  const found = discover("src/app/api/admin");
  assert.deepEqual(found, expected);
  for (const file of expected) {
    const source = readFileSync(join("src/app/api/admin", file), "utf8");
    assert.match(source, /requireStaffRole\("dashboard:admin"\)/);
    assert.match(source, /requireRole\(auth\.context, \["SUPER_ADMIN"\]\)/);
    assert.match(source, /"Cache-Control": "no-store"/);
  }
});
