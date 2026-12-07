# Sensor ingestion and telemetry operations

## Scope

Milestone 3 adds a tenant- and jurisdiction-scoped device registry and an authenticated observation-ingestion boundary. The payload is a normalized observation envelope designed to be mapped from an OGC SensorThings API 2.0 Observation by an upstream adapter. This release is **not** a complete SensorThings service implementation and does not claim OGC conformance. The `mqtt` protocol value records the configured source/bridge type; no MQTT broker client or persistent broker subscription is included.

## Device lifecycle

- Owners, tenant administrators and city operators with `telemetry:manage` can register devices in a jurisdiction they are assigned to.
- An optional asset link is accepted only when the asset belongs to the same tenant and jurisdiction.
- Each device receives a cryptographically random 256-bit secret. Only its SHA-256 hash is stored; the plaintext secret is returned once at registration or rotation.
- Device credentials are scoped by the stored device record. Tenant and jurisdiction identifiers are never accepted from the ingestion payload.
- Devices can be suspended or reactivated; suspended credentials cannot authenticate new ingestion requests.
- Device creation, credential rotation and status changes produce append-only application-level telemetry audit records.

## Ingestion contract

`POST /api/v1/telemetry/ingest`

Headers:
- `X-Device-Key: <one-time-issued-device-secret>`
- `Idempotency-Key: <stable-observation-id>`
- `Content-Type: application/json`

Example body:

```json
{
  "observedAt": "2026-12-07T08:15:00.000Z",
  "measurement": "temperature_c",
  "value": 24.6,
  "unit": "Cel",
  "quality": "good",
  "location": {
    "type": "Point",
    "coordinates": [88.36, 22.57]
  }
}
```

The adapter maps SensorThings `phenomenonTime`, `result`, Datastream identity, and FeatureOfInterest geometry into this normalized envelope. The device's registered measurement allowlist is enforced. Numeric values are finite and bounded; coordinates use WGS84 longitude/latitude order. Observations older than 30 days or more than five minutes in the future are rejected.

The telemetry router applies a 120 requests/minute ceiling, keyed by a hash of the device secret for machine ingestion and by client IP for human management/query endpoints. The included limiter uses an in-process store; multi-instance production deployments must configure a shared rate-limit store before rollout. An idempotency key is unique per tenant and device. Repeating the same key and payload returns the original observation as a duplicate; reusing the key with a different payload returns HTTP 409. A unique compound index is the final concurrency guard.

## Management and query API

- `POST /api/v1/telemetry/devices` — register a device (`telemetry:manage`)
- `GET /api/v1/telemetry/devices` — list devices in the caller's scope (`telemetry:read`)
- `POST /api/v1/telemetry/devices/:deviceId/rotate-credential` — rotate a device secret (`telemetry:manage`)
- `PATCH /api/v1/telemetry/devices/:deviceId/status` — activate/suspend a device (`telemetry:manage`)
- `GET /api/v1/telemetry/observations` — bounded, filtered observation history (`telemetry:read`)

All user-facing management and query endpoints derive tenant and jurisdiction scope from the verified membership. Platform administrators must select a tenant explicitly. Every list is bounded and sorted by the relevant timestamp.

## Data integrity and operational boundaries

- Device identifiers are unique within tenant and jurisdiction.
- Device credential hashes are unique and excluded from ordinary query projections.
- Observation idempotency is unique per tenant/device/external key.
- Tenant/jurisdiction/time and tenant/asset/measurement/time indexes support scoped operational queries.
- The API stores receipt time separately from source observation time.
- This milestone does not include a broker runtime, production IoT gateway, automatic anomaly detection, predictive failure model, time-series downsampling, archival/TTL retention, or external device provisioning.
- Device secrets should be provisioned into a trusted gateway secret store and must never be embedded in a browser application or source control.
