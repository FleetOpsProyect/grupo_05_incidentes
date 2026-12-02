# Security Penetration Test Report

**Generated:** 2026-12-02 20:29:08 UTC

# Executive Summary

An authorized assessment of the FleetOps incidents microservice (source review plus dynamic testing against the local instance) found one confirmed medium-severity issue: incident creation is not bound to the assignment's driver. The service decodes caller identity from the bearer token but never compares it with the assignment owner, so a caller can create incidents on another driver's in-progress assignment. Incidents are also readable across drivers, though no owner field exists, so that part is a product decision rather than a confirmed defect.

**Overall risk posture:** Moderate. The core business logic (severity enum, description length, timestamp validation, 404/409/503 dependency handling, parameterized SQL, generic error bodies) held under testing.

**Key findings**
- Incident creation not bound to the assignment's driver (medium, CWE-639).

**Hardening and robustness observations (not filed as vulnerabilities)**
- Swagger and `/metrics` reachable without authentication, exposing schema and runtime metrics only; Swagger is enabled by default.
- `X-Powered-By: Express` exposed; no helmet-style security headers.
- Oversized `X-Correlation-Id` (65+ characters) and very large `page` values cause request-scoped 500 responses without data exposure.
- Backdated `reported_at` accepted; owner must decide whether a lower bound is required.

**Business impact**
- Drivers can file false incidents against other drivers' assignments and vehicles, and those events propagate to downstream subscribers.

**Open questions**
- Whether the API gateway is the only path to the service in production (direct port 3000 publication was observed in the production compose file, but the network controls are outside this repository).
- Whether unscoped incident reads are intended until role-based scoping lands.

# Methodology

Conducted as a gray-box assessment combining white-box source review and dynamic testing, following the OWASP WSTG categories for business logic, authorization, input validation, information disclosure, and header handling.

**Scope:** Source at the repository checkout, and the running service at the local instance. Endpoints in scope: `POST /incidents`, `GET /incidents/{id}`, `GET /incidents`, `GET /health`, `GET /metrics`, `GET /docs-json`. Authentication and rate limiting at the API gateway were treated as out of service scope and documented as perimeter controls. Simulated assignment and vehicle services were exercised only through the application. No testing was performed against cloud resources or other systems.

**Activities:** repository mapping with static analysis (opengrep, structural AST review, manual review of routes, validators, persistence and error handling); reconnaissance of headers, methods and exposed documentation; business-logic validation of creation rules, dependency outcomes and pagination/filter behavior; authorization testing with unsigned identity claims; injection and header-handling probes; and coverage reconciliation. Load was kept low and sequential throughout. Test records created during validation were registered.

**Limitations:** Trivy and trufflehog were not run across the full repository due to tool constraints. Dependency failure modes beyond the health endpoint could not be triggered. Log content and production network exposure could not be observed from the sandbox.

# Technical Analysis

**Confirmed finding**

1. **Incident creation not bound to the assignment's driver (medium, CWE-639, vuln-0001).** `POST /incidents` accepts requests with no valid identity, or with a foreign driver claim, and creates incidents on any in-progress assignment. The identity middleware decodes the driver claim but nothing compares it to the assignment's driver. Root causes: the identity claim is decoded without verification by design, and no ownership check exists in the controller, service, or assignment-in-progress validator.

**Reviewed and not reported**

- Read endpoints (`GET /incidents`, `GET /incidents/{id}`) return the same data for every identity, including none. The incident model has no owner field, so cross-driver read is a product decision (open).
- Input validation: severity enum, description boundaries (1 to 2000), `reported_at` format and future tolerance, whitelist stripping of client-supplied `vehicle_id` and `driver_id`, pagination `size` bounds, and date range ordering all enforced.
- Injection: SQL metacharacters stored literally; raw SQL is parameterized; CRLF and obs-fold in headers rejected by the HTTP parser; stored HTML returned as JSON without a renderer.
- Error handling: generic `internal_error` bodies with no stack traces.
- Request-scoped robustness defects: 500s for `X-Correlation-Id` above 64 characters (outbox column length), `page` values at or above 1e17, and NUL or lone-surrogate description content. None exposes data to another user or to logs.
- Method allowlist: PUT, PATCH and DELETE on incidents return 404, consistent with the immutable-record design.

**Systemic themes**

- Object-level authorization is absent across incident endpoints; identity is parsed but never used for decisions.
- Hardening gaps: Swagger on by default, `/metrics` unauthenticated, no security headers, `X-Powered-By` present.
- Input bounds: several numeric and length inputs lack upper or lower bounds, producing 500s rather than 400s.

Individual reports carry the reproduction evidence and remediation for each item.

# Recommendations

**Immediate**

1. Enforce ownership on `POST /incidents`: verify the caller's driver identity from a verified token and compare it with the assignment's driver before creating an incident. Reject mismatches with 403. Fix signature verification at the service or confirm the gateway enforces it and that direct access to port 3000 is blocked in production (`docker-compose.prod.yml` publishes the port).

**Short-term**

2. Decide and document read authorization for `GET /incidents` and `GET /incidents/{id}`. Scope results by driver or role, or record the intended MVP visibility explicitly.
3. Validate `X-Correlation-Id` length (for example, 64 characters or fewer) and return 400 rather than 500. Cap `page` (or `page * size`) and reject calendar-invalid or NUL-containing input with 400.
4. Disable Swagger by default in production and restrict `/metrics` to internal scrapers.

**Medium-term**

5. Add a lower bound for `reported_at` if the business rules require it.
6. Remove `X-Powered-By`, add security headers (via a standard middleware), and document the gateway as the only ingress.
7. Add a `Retry`-free dependency failure test suite and verify that 503 bodies never include hostnames.

**Retest and validation:** Re-run the creation ownership test with two distinct driver identities and confirm the cross-driver write returns 403 and creates no row. Re-run the header-length and page-bound probes to confirm 400 responses. Confirm that port 3000 is unreachable from outside the cluster in production.

