import test from "node:test";
import assert from "node:assert/strict";
import { createDataApi } from "../netlify/functions/data-api.mjs";

const fixture = {
  meta: { version: "1.0.0", generatedAt: "2026-12-25T00:00:00Z" },
  metrics: { latestCollection: { run_date: "2026-07-25" } },
  positions: [
    {id: 3, title: "Collector", jurisdiction_level: "district", state_code: "IN-KA", person_name: null, is_vacant: false, data_status: "pending"},
    {id: 1, title: "District Collector", jurisdiction_level: "district", state_code: "IN-KA", person_name: "Example", is_vacant: false, source_url: "https://example.gov.in", last_verified_at: "2026-07-15", data_status: "verified", secret: "not exposed"},
    {id: 2, title: "Governor", jurisdiction_level: "state", state_code: "IN-KA", person_name: null, is_vacant: true},
  ],
  jurisdictions: [{id: 1, name: "Karnataka", state_code: "IN-KA", level: "state"}],
  bodies: [],
  appointments: [{id: 1, position_id: 1, person_id: 10, is_current: true, last_verified_at: "2026-07-18", source_url: "https://example.gov.in"}],
  persons: [{id: 10, full_name: "Example", date_of_birth: "private", notes: "do not expose"}],
};
const handler = createDataApi({loadDataset: () => fixture});
const request = (path, init) => new Request("https://example.com/api/v1" + path, init);
const get = async (path, h = handler) => (await h(request(path))).json();

test("discovery includes version and distinct collection timestamp", async () => {
  const result = await get("");
  assert.equal(result.meta.latest_collection_date, "2026-07-25");
  assert.equal(result.meta.api_version, "1");
  assert.equal(result.endpoints.length, 5);
});

test("filters, search and pagination are deterministic", async () => {
  const result = await get("/positions?state=ka&level=district&q=collector&limit=1");
  assert.equal(result.pagination.total, 2);
  assert.equal((await get("/positions?state=IN-KA&level=district")).pagination.total, 2);
  assert.equal(result.pagination.next_offset, 1);
  assert.equal(result.data[0].id, 1);
  assert.equal(result.data[0].current_appointment.last_verified_at, "2026-07-18");
  assert.equal(result.data[0].secret, undefined);
  assert.equal((await get("/positions?state=KA&level=district&offset=1&limit=1")).data[0].id, 3);
});

test("unknown holder is never assumed to be a vacancy", async () => {
  assert.equal((await get("/positions/3")).data.holder_status, "unknown");
  assert.equal((await get("/positions/2")).data.holder_status, "vacant");
});

test("person fields and contact endpoints do not expose private data", async () => {
  const result = await get("/persons/10");
  assert.equal(result.data.date_of_birth, undefined);
  assert.equal(result.data.notes, undefined);
  assert.equal((await handler(request("/contacts"))).status, 404);
});

test("bad parameters, invalid IDs and unknown paths are rejected", async () => {
  for (const path of ["/positions?limit=101", "/positions?offset=-1", "/positions?q=", "/positions?x=1", "/positions?limit=5&limit=6", "/positions/0", "/appointments?current=yes"]) {
    assert.equal((await handler(request(path))).status, 400, path);
  }
  for (const path of ["/positions/99", "/unknown", "/positions/1/extra", "/constructor"]) {
    assert.equal((await handler(request(path))).status, 404, path);
  }
});

test("methods, CORS and optional token", async () => {
  assert.equal((await handler(request("/positions", {method:"POST"}))).status, 405);
  assert.equal((await handler(request("/positions", {method:"OPTIONS"}))).status, 204);
  assert.equal(await (await handler(request("/positions", {method:"HEAD"}))).text(), "");
  const locked = createDataApi({loadDataset: () => fixture, getApiKey: () => "test-key"});
  assert.equal((await locked(request("/positions"))).status, 401);
  const ok = await locked(request("/positions", {headers:{Authorization:"Bearer test-key"}}));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Cache-Control"), "no-store");
});

test("dataset errors return 503 without internal details", async () => {
  const unavailable = createDataApi({loadDataset: () => {throw Error("SECRET")}, logger: {error(){}}});
  const res = await unavailable(request("/positions"));
  assert.equal(res.status, 503);
  assert.equal((await res.text()).includes("SECRET"), false);
});
