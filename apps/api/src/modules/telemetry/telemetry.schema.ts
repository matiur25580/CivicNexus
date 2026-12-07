import { z } from "zod";
import { geoJsonPointSchema } from "../geospatial/geojson.schema.js";

const identifier = z.string().trim().min(1).max(128);
const measurement = z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,63}$/);

export const deviceCreateSchema = z.object({
  jurisdictionId: identifier,
  externalId: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/),
  name: z.string().trim().min(2).max(120),
  assetId: identifier.optional(),
  protocol: z.enum(["ogc-sensorthings", "mqtt"]),
  measurementAllowlist: z.array(measurement).min(1).max(32)
    .refine((values) => new Set(values).size === values.length, "Measurements must be unique."),
}).strict();

export const deviceStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
}).strict();

export const observationCreateSchema = z.object({
  observedAt: z.string().datetime({ offset: true }),
  measurement,
  value: z.number().finite().min(-1_000_000_000_000).max(1_000_000_000_000),
  unit: z.string().trim().min(1).max(24),
  quality: z.enum(["good", "suspect", "bad"]).default("good"),
  location: geoJsonPointSchema.optional(),
}).strict();

export const deviceListQuerySchema = z.object({
  tenantId: identifier.optional(),
  jurisdictionId: identifier.optional(),
  status: z.enum(["active", "suspended"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export const observationListQuerySchema = z.object({
  tenantId: identifier.optional(),
  jurisdictionId: identifier.optional(),
  deviceId: identifier.optional(),
  assetId: identifier.optional(),
  measurement: measurement.optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

export function isObservationTimestampAllowed(observedAt: Date, now = Date.now()): boolean {
  const timestamp = observedAt.getTime();
  return Number.isFinite(timestamp) &&
    timestamp <= now + 5 * 60_000 &&
    timestamp >= now - 30 * 24 * 60 * 60_000;
}

export type DeviceCreateInput = z.infer<typeof deviceCreateSchema>;
export type ObservationCreateInput = z.infer<typeof observationCreateSchema>;
