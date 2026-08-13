# Memory Index

- [New tool checklist](feedback_new_tool_checklist.md) — always add .env.template, setup.sh tip, and README docs when adding a new tool
- [data/ output convention](project_data_convention.md) — all generated files (JSON, HTML) go in data/<tool>/, gitignored; never write data next to scripts
- [Prod logs via ClickHouse](reference_prod_logs_clickhouse.md) — otel_logs & hrm_audit_log live in ClickHouse (feedme-prod), query via Grafana /api/ds/query; fetchLogs.js Loki dashboard is dead
