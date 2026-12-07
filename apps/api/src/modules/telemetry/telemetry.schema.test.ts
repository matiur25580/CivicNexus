import { describe, expect, it } from "vitest";
import {
  deviceCreateSchema,
  isObservationTimestampAllowed,
  observationCreateSchema,
} from "./telemetry.schema.js";

describe("telemetry schemas", () => {
  it("accepts a bounded device registration with unique measurement allowlist", () => {
    expect(deviceCreateSchema.safeParse({
      jurisdictionId: "ward-1",
      externalId: "pump-sensor-01",
      name: "Pump vibration sensor",
      protocol: "ogc-sensorthings",
      measurementAllowlist: ["vibration_mm_s", "temperature_c"],
    }).success).toBe(true);
  });

  it("rejects duplicate or malformed measurement allowlists", () => {
    expect(deviceCreateSchema.safeParse({
      jurisdictionId: "ward-1",
      externalId: "pump-sensor-01",
      name: "Pump sensor",
      protocol: "mqtt",
      measurementAllowlist: ["temperature_c", "temperature_c"],
    }).success).toBe(false);
  });

  it("rejects client-supplied tenant identity and unknown observation properties", () => {
    expect(observationCreateSchema.safeParse({
      tenantId: "attacker-tenant",
      observedAt: "2026-12-07T08:00:00Z",
      measurement: "temperature_c",
      value: 22,
      unit: "C",
    }).success).toBe(false);
  });

  it("requires finite bounded values and valid WGS84 locations", () => {
    expect(observationCreateSchema.safeParse({
      observedAt: "2026-12-07T08:00:00Z",
      measurement: "temperature_c",
      value: Number.POSITIVE_INFINITY,
      unit: "C",
    }).success).toBe(false);
    expect(observationCreateSchema.safeParse({
      observedAt: "2026-12-07T08:00:00Z",
      measurement: "temperature_c",
      value: 22,
      unit: "C",
      location: { type: "Point", coordinates: [220, 91] },
    }).success).toBe(false);
  });

  it("accepts only observations within the 30-day retention window and five-minute clock tolerance", () => {
    const now = Date.parse("2026-12-07T08:00:00Z");
    expect(isObservationTimestampAllowed(new Date(now - 29 * 24 * 60 * 60_000), now)).toBe(true);
    expect(isObservationTimestampAllowed(new Date(now - 31 * 24 * 60 * 60_000), now)).toBe(false);
    expect(isObservationTimestampAllowed(new Date(now + 4 * 60_000), now)).toBe(true);
    expect(isObservationTimestampAllowed(new Date(now + 6 * 60_000), now)).toBe(false);
  });
});
