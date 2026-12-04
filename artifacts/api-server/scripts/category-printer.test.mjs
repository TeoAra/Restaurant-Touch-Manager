// Real generated validators and real category handlers; in-memory storage only.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { CreateCategoryBody, UpdateCategoryBody } from "../../../lib/api-zod/src/generated/api.ts";

const handlers = new Map();
const state = { categories: [], printers: [{ id: 3 }, { id: 8 }] };
const table = name => new Proxy({ name }, { get: (obj, key) => key === "name" ? name : String(key) });
const categoriesTable = table("categories"), printersTable = table("printers");
const db = {
  select() { return { from(t) {
    const rows = () => t === categoriesTable ? state.categories : state.printers;
    return { orderBy: async () => structuredClone(rows()), where: async predicate => structuredClone(rows().filter(predicate)) };
  } }; },
  insert() { return { values(body) { return { returning: async () => {
    const category = { id: state.categories.length + 1, printerId: null, createdAt: new Date().toISOString(), ...body };
    state.categories.push(category);
    return [structuredClone(category)];
  } }; } }; },
  update() { return { set(body) { return { where(predicate) { return { returning: async () => {
    const rows = state.categories.filter(predicate);
    rows.forEach(row => Object.assign(row, body));
    return structuredClone(rows);
  } }; } }; } }; },
};
globalThis.__categoryTest = { db, categoriesTable, printersTable,
  router: Object.fromEntries(["get", "post", "patch", "delete"].map(method => [method, (path, handler) => handlers.set(`${method} ${path}`, handler)])) };
const code = source => ({ shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` });
registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.endsWith("/routes/categories.ts")) {
    if (specifier === "express") return code("export const Router=()=>globalThis.__categoryTest.router;");
    if (specifier === "@workspace/db") return code("export const {db,categoriesTable,printersTable}=globalThis.__categoryTest;");
    if (specifier === "drizzle-orm") return code("export const eq=(key,value)=>row=>row[key]===value;");
  }
  if (specifier.startsWith(".") && !specifier.match(/\.[cm]?[jt]s$/)) return next(`${specifier}.ts`, context);
  return next(specifier, context);
} });
await import("../src/routes/categories.ts");
async function request(method, body = {}, id) {
  let status = 200, result;
  await handlers.get(`${method} ${id == null ? "/" : "/:id"}`)({ body, params: { id: String(id) } }, {
    status(value) { status = value; return this; }, json(value) { result = value; return this; },
  });
  return { status, body: result };
}
const category = { name: "Categoria test", color: "#333333", sortOrder: 0 };
test("generated create/update validators retain printerId instead of silently stripping it", () => {
  assert.equal(CreateCategoryBody.parse({ ...category, printerId: 3 }).printerId, 3);
  assert.equal(UpdateCategoryBody.parse({ ...category, printerId: 8 }).printerId, 8);
  assert.equal(UpdateCategoryBody.parse({ ...category, printerId: null }).printerId, null);
});
test("create, list/reopen, reassign, remove, and legacy clients preserve the saved association", async () => {
  state.categories = [];
  const created = await request("post", { ...category, printerId: 3 });
  assert.equal(created.status, 201);
  assert.equal((await request("get")).body[0].printerId, 3);
  assert.equal((await request("patch", { ...category, printerId: 8 }, 1)).body.printerId, 8);
  assert.equal((await request("patch", { ...category, name: "Rinominata" }, 1)).body.printerId, 8, "Omitted field must not erase an existing assignment");
  assert.equal((await request("patch", { ...category, printerId: null }, 1)).body.printerId, null);
  assert.equal((await request("get")).body[0].printerId, null);
  assert.equal((await request("post", category)).body.printerId, null, "Old clients can still create an unassigned category");
});
test("nonexistent, malformed, negative and fractional printer IDs fail without changing storage", async () => {
  state.categories = [{ id: 1, ...category, printerId: 3 }];
  for (const printerId of [999, 0, -1, 1.5, "3", "x"]) {
    assert.equal((await request("post", { ...category, printerId })).status, 400);
    assert.equal((await request("patch", { ...category, printerId }, 1)).status, 400);
    assert.equal(state.categories[0].printerId, 3);
    assert.equal(state.categories.length, 1);
  }
});
