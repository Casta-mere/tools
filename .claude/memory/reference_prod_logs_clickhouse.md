---
name: reference-prod-logs-clickhouse
description: How to query FeedMe prod service logs and HRM audit log — they live in ClickHouse (feedme-prod datasource), queried via Grafana /api/ds/query; Loki no longer exists
metadata:
  type: reference
---

FeedMe production logs are in **ClickHouse**, not Loki (grafana/fetchLogs.js's dashboard `de5p5kiexc2dca` is gone, so that script 404s). Query through Grafana's datasource proxy instead:

- POST `https://grafana.feedme.farm/api/ds/query` with `{queries: [{refId: "A", datasource: {uid: "PFBB86B2188878B82", type: "grafana-clickhouse-datasource"}, rawSql: "..."}]}` and the `GRAFANA_TOKEN` from `grafana/.env` (dev datasource uid: `P20F94787A0749C1D`).
- Key tables: `otel_logs` (all service logs; `ServiceName`, `Timestamp`, `Body`, `LogAttributes['pod']`), `hrm_audit_log` (actionguard audit: `timestamp`, `userId`, `action`, `businessId`, `outcome`, `metadata` JSON with `requestPath`/`requestBody`/`operationLabel`).
- Cast Enum/Date columns with `toString(...)` — the Grafana CH plugin chokes on some native types ("unexpected value for boolean").
- Always bound `Timestamp` tightly and use `ServiceName = '...'` equality; `ILIKE` over ServiceName forces a full scan and times out (>120 s).
- `hrm_audit_log.metadata.requestBody` records the full POST body of portal/HRM mutations — invaluable for tracing who sent what (e.g. the July 2026 userId-null PermissionUsers incident).
- **POS client logs live in `default.pos_logs`**, not otel_logs (Aug 2026): columns `timestamp`/`timestamp_time`, `env` ('prod'/'dev'), `country`, `restaurant_id`, `machine_id`, `device_id`, `version`, `logger` (`FEEDME-POS`, `FEEDME-PRINTER`, `MDM-SERVICE`, `PACKAGE:FEATURE_FLAG`), `severity`, `body`, `log_attributes` Map (Flutter crash details in `log_attributes['exception.message']` / `['exception.stacktrace']`; bodies like `sentry-caught-unhandled-exception` and `promptLoading error` are generic — the real error is in the attributes). Filter `env='prod' AND restaurant_id='...'` + tight `timestamp_time` bound. Grafana dashboard: `pos-logs-clickhouse`.
- `otel_logs` is ordered by ServiceName first: any query without a `ServiceName = '...'` equality (even `SELECT ... LIMIT 20` over 5 min) full-scans and times out at 64 s. Discover service names via Grafana dashboard JSON (`/api/dashboards/uid/<uid>`), never via `SELECT DISTINCT ServiceName`.
- `hrm_audit_log` only records **portal** requests (`requestPath` all `/portal/...`) — POS→hrm-backend permission checks do not appear there.

Related: [[project-data-convention]]
