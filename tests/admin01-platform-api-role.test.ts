import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { NextResponse } from "next/server";

const routes = [
  ["src/app/api/admin/overview/route.ts", "@/domains/admin/platform.service", false],
  ["src/app/api/admin/home/route.ts", "@/domains/admin/admin-home.service", true],
  ["src/app/api/admin/service-health/route.ts", "@/domains/admin/service-health.service", false],
  ["src/app/api/admin/companies/route.ts", "@/domains/admin/companies.service", true],
  ["src/app/api/admin/companies/[id]/route.ts", "@/domains/admin/company-file.service", false],
  ["src/app/api/admin/users/route.ts", "@/domains/admin/users.service", true],
  ["src/app/api/admin/support-tickets/route.ts", "@/domains/admin/support-tickets.service", true],
  ["src/app/api/admin/operation-jobs/route.ts", "@/domains/admin/operation-jobs.service", true],
  ["src/app/api/admin/search/route.ts", "@/domains/admin/search.service", true],
  // DEMO-1 : suivi des démos.
  ["src/app/api/admin/demos/route.ts", "@/domains/demo/demo-pool.service", false],
  // VITRINE-ADMIN : inscriptions et abonnements.
  ["src/app/api/admin/subscriptions/route.ts", "@/domains/admin/subscriptions.service", false],
] as const;

function load(file: string, service: string, role: string, calls: string[]) {
  const module = { exports: {} as { GET?: (request?: Request, context?: { params: Promise<{ id: string }> }) => Promise<Response> } };
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const sink = new Proxy({}, {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop.startsWith("parse")) return () => { calls.push("parse"); return { query: {} }; };
      return async () => { calls.push("service"); return { ok: true }; };
    },
  });
  runInNewContext(source, {
    Error, URL, exports: module.exports, module,
    require: (id: string) => {
      if (id === "next/server") return { NextResponse };
      if (id === "@/lib/api/auth-guard") return {
        requireStaffRole: async (permission: string) => {
          calls.push(`staff:${permission}`);
          return { context: { user: { role: { systemRole: role } } } };
        },
        requireRole: (context: { user: { role: { systemRole: string } } }, roles: string[]) => {
          calls.push("role");
          assert.equal([...roles].join(","), "SUPER_ADMIN");
          return context.user.role.systemRole === "SUPER_ADMIN"
            ? null
            : NextResponse.json({ error: "Accès refusé" }, { status: 403 });
        },
      };
      if (id === service) return sink;
      throw new Error(`Unexpected dependency ${id}`);
    },
  });
  return module.exports;
}

function watched(calls: string[]) {
  const request = new Request("http://local/api/admin/list");
  return new Proxy(request, {
    // Lecture sur la vraie requête : sous Node 24, `Request` garde son état dans un champ privé (#state)
    // qu'un Proxy passé comme `this` ne peut pas lire.
    get(target, prop) {
      if (prop === "url") calls.push("url");
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

test("ADMIN-1 API plateforme : un autre rôle reste refusé malgré dashboard:admin", async () => {
  for (const role of ["ADMIN", "MINI_ADMIN", "DISPATCHER"]) {
    for (const [file, service, usesRequest] of routes) {
      const calls: string[] = [];
      const route = load(file, service, role, calls);
      const response = await route.GET!(usesRequest ? watched(calls) : undefined);
      assert.equal(response.status, 403, file);
      assert.deepEqual(calls, ["staff:dashboard:admin", "role"]);
    }
  }
});

test("ADMIN-1 API plateforme : SUPER_ADMIN conserve la lecture", async () => {
  for (const [file, service, usesRequest] of routes) {
    const calls: string[] = [];
    const response = await load(file, service, "SUPER_ADMIN", calls).GET!(usesRequest ? watched(calls) : undefined, { params: Promise.resolve({ id: "company-1" }) });
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(calls.includes("service"), true);
  }
  const api = readFileSync("src/features/admin/api.ts", "utf8");
  for (const path of ["/api/admin/overview", "/api/admin/home", "/api/admin/service-health", "/api/admin/companies", "/api/admin/users", "/api/admin/support-tickets", "/api/admin/operation-jobs", "/api/admin/search", "/api/admin/demos", "/api/admin/subscriptions"]) {
    const line = api.split("\n").find((entry) => entry.includes(path));
    assert.equal(line?.includes('cache: "no-store"'), true, path);
  }
});

test("ADMIN-1 API plateforme : une erreur locale n'est pas mise en cache", async () => {
  const calls: string[] = [];
  const module = { exports: {} as { GET?: (request: Request) => Promise<Response> } };
  const source = ts.transpileModule(readFileSync("src/app/api/admin/companies/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  runInNewContext(source, {
    Error, URL, exports: module.exports, module,
    require: (id: string) => {
      if (id === "next/server") return { NextResponse };
      if (id === "@/lib/api/auth-guard") return {
        requireStaffRole: async () => ({ context: { user: { role: { systemRole: "SUPER_ADMIN" } } } }),
        requireRole: () => null,
      };
      if (id === "@/domains/admin/companies.service") return {
        parseCompanyListParams: () => ({ error: "Page invalide" }),
        listPlatformCompanies: async () => { calls.push("service"); return { rows: [] }; },
      };
      throw new Error(id);
    },
  });
  const response = await module.exports.GET!(new Request("http://local/api/admin/companies?page=0"));
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal((await response.json()).error, "Page invalide");
  assert.deepEqual(calls, []);
});
