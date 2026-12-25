# Accountable India Data API v1

Read-only JSON access to the same open dataset used by the Accountable India site. Base path: /api/v1. Use the deployed preview hostname to test before production.

| GET route | Description | Filters (in addition to q, limit, offset) |
|---|---|---|
| /api/v1 | API discovery, attribution and freshness metadata | None |
| /api/v1/positions | Offices and holder/appointment provenance | level, state (state code), type, jurisdiction_id, body_id, status |
| /api/v1/jurisdictions | Union, state/UT, district, local jurisdictions | level, state, parent_id, status |
| /api/v1/bodies | Government bodies | type, jurisdiction_id, status |
| /api/v1/appointments | Current and historical appointments | level, current (true/false), position_id, person_id, status |
| /api/v1/persons | Public names and office-related metadata | status |

Append /{id} to a resource for a single record. Lists support case-insensitive text search and exact filters; limit defaults to 25 (max 100) and offset to 0. Sorting is ascending record ID. Example:

    curl 'https://YOUR-DEPLOY-HOST/api/v1/positions?state=KA&level=district&q=collector&limit=10'

Responses contain meta (data license, attribution, build time and latest collection date), data, and list pagination. Check record-level last_verified_at and source_url and, for positions, current_appointment provenance. Build time is not fresh verification. An absent name is not a confirmed vacancy. Contact details, private person fields and internal notes are excluded from the API.

GET, HEAD and OPTIONS are supported. Errors are JSON: 400 invalid parameters, 401 missing/invalid token when enabled, 404 missing resource, 405 unsupported method, 503 unavailable dataset.

No billing, signup, metering or service-level guarantee is enabled. By default the API is open. For a limited access preview, set a strong random ACCOUNTABLE_INDIA_API_KEY in Netlify functions environment and send Authorization: Bearer <key>. Do not commit secrets. The shared token is not production customer authentication; add per-customer hashed keys, durable request metering, rate limits and billing before a paid launch. The existing ODC-By dataset remains publicly available.

## Development

    npm run build:data
    node --test test/data-api.test.js
    npm run netlify:dev

Use the local /api/v1 route to test the Netlify integration.
