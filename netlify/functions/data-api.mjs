/**
 * Accountable India data API v1.
 * GET-only, stable record IDs, explicit provenance, bounded pagination.
 * The underlying open dataset remains available under ODC-By 1.0.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";

const BASE = "/api/v1";
const LICENSE = "https://opendatacommons.org/licenses/by/1.0/";
const REPOSITORY = "https://github.com/curiousoddesy/indian-govt-org-chart";
const fields = {
  positions: ["id", "title", "position_type", "branch", "rank_level", "body_id", "body_name",
    "jurisdiction_id", "jurisdiction_name", "jurisdiction_level", "state_name", "state_code",
    "person_name", "person_party", "is_vacant", "reports_to_position_id", "reports_to_title",
    "source_url", "last_verified_at", "data_status", "confidence"],
  jurisdictions: ["id", "name", "level", "parent_id", "state_code", "region", "official_website",
    "source_url", "last_verified_at", "data_status", "confidence"],
  bodies: ["id", "name", "short_name", "body_type", "jurisdiction_id", "parent_body_id",
    "official_website", "source_url", "last_verified_at", "data_status", "confidence"],
  appointments: ["id", "position_id", "position_title", "person_id", "person_name", "jurisdiction_name",
    "jurisdiction_level", "start_date", "end_date", "is_current", "appointment_type",
    "source_url", "last_verified_at", "data_status", "confidence"],
  persons: ["id", "full_name", "honorific", "party", "source_url", "last_verified_at",
    "data_status", "confidence"],
};
const searchFields = {
  positions: ["title", "person_name", "jurisdiction_name", "state_name", "body_name"],
  jurisdictions: ["name", "state_code", "region"],
  bodies: ["name", "short_name", "body_type"],
  appointments: ["person_name", "position_title", "jurisdiction_name"],
  persons: ["full_name", "party"],
};
const filters = {
  positions: { level: "jurisdiction_level", state: "state_code", type: "position_type",
    jurisdiction_id: "jurisdiction_id", body_id: "body_id", status: "data_status" },
  jurisdictions: { level: "level", state: "state_code", parent_id: "parent_id", status: "data_status" },
  bodies: { type: "body_type", jurisdiction_id: "jurisdiction_id", status: "data_status" },
  appointments: { level: "jurisdiction_level", current: "is_current", position_id: "position_id",
    person_id: "person_id", status: "data_status" },
  persons: { status: "data_status" },
};
const sharedHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "X-Content-Type-Options": "nosniff",
};
const apiError = (status, code, message) => ({ status, code, message });
const stateCode = (value) => String(value ?? "").toLowerCase().replace(/^in-/, "");
const digest = (value) => createHash("sha256").update(value).digest();

function parseInteger(value, label, min, max) {
  if (!/^\d+$/.test(value)) throw apiError(400, "invalid_parameter", label + " must be an integer");
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw apiError(400, "invalid_parameter", label + " is out of range");
  return n;
}

function metadata(dataset) {
  return {
    api_version: "1",
    dataset: "Accountable India",
    dataset_version: dataset.meta?.version ?? null,
    generated_at: dataset.meta?.generatedAt ?? null,
    latest_collection_date: dataset.metrics?.latestCollection?.run_date ?? null,
    attribution: "Accountable India — Dhananjay Pawar",
    data_license: "ODC-By-1.0",
    license_url: LICENSE,
    repository: REPOSITORY,
    freshness_note: "Build time is not a verification date. Check record-level last_verified_at and source_url. Data may be stale; unknown is not vacant.",
  };
}

function project(resource, record, currentByPosition) {
  const result = Object.fromEntries(fields[resource].map((field) => [field, record[field] ?? null]));
  if (resource === "positions") {
    const appt = currentByPosition.get(record.id);
    result.holder_status = record.is_vacant === true ? "vacant" : record.person_name ? "named" : "unknown";
    result.current_appointment = appt ? {
      id: appt.id,
      person_id: appt.person_id,
      start_date: appt.start_date ?? null,
      last_verified_at: appt.last_verified_at ?? null,
      source_url: appt.source_url ?? null,
      data_status: appt.data_status ?? null,
      confidence: appt.confidence ?? null,
    } : null;
  }
  return result;
}

function selectRows(resource, rows, params) {
  const allowed = new Set(["q", "limit", "offset", ...Object.keys(filters[resource])]);
  for (const [key, value] of params) {
    if (!allowed.has(key) || params.getAll(key).length !== 1 || !value.trim() || value.length > 160)
      throw apiError(400, "invalid_parameter", "Unknown, repeated, empty or too-long parameter: " + key);
  }
  const limit = params.has("limit") ? parseInteger(params.get("limit"), "limit", 1, 100) : 25;
  const offset = params.has("offset") ? parseInteger(params.get("offset"), "offset", 0, 100000) : 0;
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const conditions = Object.entries(filters[resource]).filter(([key]) => params.has(key))
    .map(([key, field]) => {
      let value = params.get(key).trim();
      if (key.endsWith("_id")) value = parseInteger(value, key, 1, Number.MAX_SAFE_INTEGER);
      else if (key === "current") {
        if (!["true", "false"].includes(value)) throw apiError(400, "invalid_parameter", "current must be true or false");
        value = value === "true";
      } else value = key === "state" ? stateCode(value) : value.toLowerCase();
      return [field, value];
    });
  const matching = rows.filter((row) =>
    conditions.every(([field, value]) => field === "state_code" ? stateCode(row[field]) === value
      : typeof value === "string" ? String(row[field] ?? "").toLowerCase() === value : row[field] === value)
    && (!q || q.split(/\s+/).every((term) =>
      searchFields[resource].some((field) => String(row[field] ?? "").toLowerCase().includes(term)))));
  matching.sort((a, b) => a.id - b.id);
  return { rows: matching.slice(offset, offset + limit), pagination: {
    limit, offset, total: matching.length,
    next_offset: offset + limit < matching.length ? offset + limit : null,
  }};
}

export function createDataApi({ loadDataset, getApiKey = () => undefined, logger = console }) {
  return async function handle(req) {
    const method = req.method;
    const key = getApiKey();
    const reply = (status, body, extra = {}) => {
      const headers = { ...sharedHeaders, "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": status === 200 && !key ? "public, max-age=300" : "no-store", ...extra };
      return new Response(method === "HEAD" || status === 204 ? null : JSON.stringify(body), {status, headers});
    };
    if (method === "OPTIONS") return reply(204, null);
    if (!["GET", "HEAD"].includes(method))
      return reply(405, { error: { code: "method_not_allowed", message: "Only GET and HEAD are supported" } }, {Allow: "GET, HEAD, OPTIONS"});
    if (key) {
      const authorization = req.headers.get("authorization") ?? "";
      if (!authorization.startsWith("Bearer ") ||
          !timingSafeEqual(digest(authorization.slice(7)), digest(key)))
        return reply(401, { error: { code: "unauthorized", message: "Valid bearer token required" } },
          {"WWW-Authenticate": "Bearer"});
    }
    try {
      const url = new URL(req.url);
      if (url.pathname !== BASE && !url.pathname.startsWith(BASE + "/"))
        throw apiError(404, "not_found", "Endpoint not found");
      const segments = url.pathname.slice(BASE.length).split("/").filter(Boolean);
      if (segments.length > 2) throw apiError(404, "not_found", "Endpoint not found");
      const [resource, recordId] = segments;
      if (resource && !Object.hasOwn(fields, resource)) throw apiError(404, "not_found", "Endpoint not found");
      const dataset = await loadDataset();
      const meta = metadata(dataset);
      if (!resource) return reply(200, { meta, endpoints: Object.keys(fields).map((name) => ({
        list: BASE + "/" + name, detail: BASE + "/" + name + "/{id}", filters: ["q", "limit", "offset", ...Object.keys(filters[name])]
      })) });
      const records = dataset[resource];
      if (!Array.isArray(records)) throw Error("Dataset resource is missing");
      const currentByPosition = new Map((dataset.appointments ?? [])
        .filter((a) => a.is_current === true).map((a) => [a.position_id, a]));
      if (recordId) {
        const id = parseInteger(recordId, "id", 1, Number.MAX_SAFE_INTEGER);
        if ([...url.searchParams].length) throw apiError(400, "invalid_parameter", "Detail endpoints do not accept query parameters");
        const row = records.find((r) => r.id === id);
        if (!row) throw apiError(404, "not_found", "Record not found");
        return reply(200, { meta, data: project(resource, row, currentByPosition) });
      }
      const result = selectRows(resource, records, url.searchParams);
      return reply(200, { meta, pagination: result.pagination,
        data: result.rows.map((row) => project(resource, row, currentByPosition)) });
    } catch (error) {
      if (error?.status) return reply(error.status, { error: { code: error.code, message: error.message } });
      logger.error("Accountable India data API: dataset/request failure");
      return reply(503, { error: { code: "dataset_unavailable", message: "Dataset currently unavailable" } });
    }
  };
}

let cached;
function loadDataset() {
  if (cached) return cached;
  for (const candidate of ["public/data/accountable-india.json", "dist/data/accountable-india.json", "data/accountable-india.json"]) {
    try { cached = JSON.parse(readFileSync(resolve(process.cwd(), candidate), "utf8")); return cached; }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  throw Error("Dataset file not bundled");
}

export default createDataApi({ loadDataset, getApiKey: () => process.env.ACCOUNTABLE_INDIA_API_KEY });
export const config = { path: ["/api/v1", "/api/v1/*"] };
