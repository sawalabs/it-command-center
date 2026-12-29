# MVP 13 — Agent Performance & Usage Analytics Report

## Implemented Features
- **[analytics-service.js](file:///C:/Users/man/it-command-center/mods/itcc/analytics-service.js)**: Real agent performance aggregation separating active working duration from PO approval waiting duration (`computeAgentPerformance`), task & QA/PO rejection analytics (`computeTaskAnalytics`), knowledge/skill effectiveness tracking (`computeKnowledgeEffectiveness`), advisory recommendations (`generateAdvisoryRecommendations`), deduplicated provider usage recording (`recordProviderUsageEvent`), and redacted JSON/CSV export.
- **[analytics-modal.js](file:///C:/Users/man/it-command-center/mods/itcc/analytics-modal.js)**, **[controller.js](file:///C:/Users/man/it-command-center/mods/itcc/controller.js)**, **[main.js](file:///C:/Users/man/it-command-center/mods/itcc/main.js)**: `[ ANALYTICS ]` button in Overview, `analytics.v1.json` persistence, and 3-tab analytics modal.

## Validation Results
- `node --test tests/mvp13-analytics.test.mjs`: **Passed** (ANA-01..ANA-11: real metrics, duration separation, unavailable provider telemetry handling, workspace filtering, export, deduplication).
- **Limitations**: Connected CLI providers do not expose token/billing telemetry to Herdr; token counts and cost are explicitly marked `Unavailable`.
