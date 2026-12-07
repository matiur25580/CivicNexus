# CivicNexus product roadmap

## Delivered foundations

- **Milestone 1 — Enterprise platform foundation:** modular TypeScript workspaces, OIDC/JWKS authentication, server-managed tenant/jurisdiction membership, scoped geospatial assets, and incident domain foundation.
- **Milestone 2 — Geospatial incident response:** incident lifecycle, assigned response teams, explainable priority scoring, and aggregate geospatial hotspot analysis.
- **Milestone 3 — Sensor ingestion foundation:** device registry, one-time device credentials, normalized SensorThings-oriented observation ingestion, idempotency, observation history, and operator workspace.

## Next capability increments

1. **OGC SensorThings service surface:** implement the broader Things, Sensors, ObservedProperties, Datastreams, Observations, and Features of Interest resource model with conformance tests.
2. **MQTT gateway integration:** authenticated broker connections, topic allowlists, bounded message parsing, backpressure, replay protection, and dead-letter handling.
3. **Telemetry quality and freshness:** clock-drift monitoring, missing-data detection, calibration metadata, unit normalization, and configurable retention/aggregation.
4. **Geospatial digital-twin foundations:** versioned asset geometry, telemetry overlays, spatial lineage, and scenario snapshots.
5. **Explainable resilience intelligence:** data-freshness-aware service-risk indicators, confidence bounds, and human review before operational action.

Roadmap items are not represented as shipped functionality. CivicNexus is not an autonomous emergency dispatch system and does not claim certified urban-safety or utility calculations.
