import mongoose, { Schema } from "mongoose";
import type { Model, Types } from "mongoose";
import type { GeoJsonPoint } from "@civicnexus/contracts";

export type TelemetryProtocol = "ogc-sensorthings" | "mqtt";
export type TelemetryDeviceStatus = "active" | "suspended";
export type ObservationQuality = "good" | "suspect" | "bad";

export interface TelemetryDeviceRecord {
  _id: Types.ObjectId;
  tenantId: string;
  jurisdictionId: string;
  externalId: string;
  name: string;
  assetId?: string;
  protocol: TelemetryProtocol;
  measurementAllowlist: string[];
  credentialHash: string;
  credentialPrefix: string;
  status: TelemetryDeviceStatus;
  createdBy: string;
  updatedBy: string;
  lastSeenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const telemetryDeviceSchema = new Schema<TelemetryDeviceRecord>({
  tenantId: { type: String, required: true, immutable: true, trim: true, minlength: 1, maxlength: 128 },
  jurisdictionId: { type: String, required: true, immutable: true, trim: true, minlength: 1, maxlength: 128 },
  externalId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  assetId: { type: String, trim: true, maxlength: 128 },
  protocol: { type: String, required: true, enum: ["ogc-sensorthings", "mqtt"] },
  measurementAllowlist: {
    type: [{ type: String, trim: true, minlength: 2, maxlength: 64 }],
    required: true,
    validate: {
      validator: (values: string[]) => values.length > 0 && values.length <= 32 && new Set(values).size === values.length,
      message: "Measurement allowlist must contain 1–32 unique measurements.",
    },
  },
  credentialHash: { type: String, required: true, select: false },
  credentialPrefix: { type: String, required: true, maxlength: 12 },
  status: { type: String, required: true, enum: ["active", "suspended"], default: "active" },
  createdBy: { type: String, required: true, immutable: true },
  updatedBy: { type: String, required: true },
  lastSeenAt: { type: Date },
}, { timestamps: true, strict: "throw", versionKey: false });

telemetryDeviceSchema.index(
  { tenantId: 1, jurisdictionId: 1, externalId: 1 },
  { unique: true, name: "uniq_telemetry_device_tenant_jurisdiction_external_id" },
);
telemetryDeviceSchema.index({ credentialHash: 1 }, { unique: true, name: "uniq_telemetry_device_credential_hash" });
telemetryDeviceSchema.index({ tenantId: 1, jurisdictionId: 1, status: 1, updatedAt: -1 }, { name: "telemetry_device_directory" });

export const TelemetryDevice: Model<TelemetryDeviceRecord> =
  (mongoose.models.TelemetryDevice as Model<TelemetryDeviceRecord> | undefined) ??
  mongoose.model<TelemetryDeviceRecord>("TelemetryDevice", telemetryDeviceSchema);

export interface TelemetryObservationRecord {
  _id: Types.ObjectId;
  tenantId: string;
  jurisdictionId: string;
  deviceId: string;
  assetId?: string;
  externalId: string;
  measurement: string;
  value: number;
  unit: string;
  quality: ObservationQuality;
  observedAt: Date;
  receivedAt: Date;
  sourceProtocol: TelemetryProtocol;
  payloadHash: string;
  location?: GeoJsonPoint;
}

const pointSchema = new Schema({
  type: { type: String, enum: ["Point"], required: true },
  coordinates: {
    type: [Number],
    required: true,
    validate: {
      validator: (coordinates: number[]) =>
        coordinates.length >= 2 &&
        coordinates[0]! >= -180 && coordinates[0]! <= 180 &&
        coordinates[1]! >= -90 && coordinates[1]! <= 90,
      message: "Location must use WGS84 longitude, latitude coordinates.",
    },
  },
}, { _id: false, strict: "throw" });

const telemetryObservationSchema = new Schema<TelemetryObservationRecord>({
  tenantId: { type: String, required: true, immutable: true, maxlength: 128 },
  jurisdictionId: { type: String, required: true, immutable: true, maxlength: 128 },
  deviceId: { type: String, required: true, immutable: true, maxlength: 128 },
  assetId: { type: String, immutable: true, maxlength: 128 },
  externalId: { type: String, required: true, immutable: true, maxlength: 128 },
  measurement: { type: String, required: true, immutable: true, maxlength: 64 },
  value: { type: Number, required: true, min: -1_000_000_000_000, max: 1_000_000_000_000 },
  unit: { type: String, required: true, trim: true, maxlength: 24 },
  quality: { type: String, required: true, enum: ["good", "suspect", "bad"], default: "good" },
  observedAt: { type: Date, required: true, immutable: true },
  receivedAt: { type: Date, required: true, immutable: true },
  sourceProtocol: { type: String, required: true, enum: ["ogc-sensorthings", "mqtt"], immutable: true },
  payloadHash: { type: String, required: true, immutable: true, select: false },
  location: { type: pointSchema },
}, { timestamps: true, strict: "throw", versionKey: false });

telemetryObservationSchema.index(
  { tenantId: 1, deviceId: 1, externalId: 1 },
  { unique: true, name: "uniq_telemetry_observation_idempotency" },
);
telemetryObservationSchema.index(
  { tenantId: 1, jurisdictionId: 1, observedAt: -1 },
  { name: "telemetry_observation_tenant_time" },
);
telemetryObservationSchema.index(
  { tenantId: 1, assetId: 1, measurement: 1, observedAt: -1 },
  { name: "telemetry_observation_asset_measurement_time" },
);
telemetryObservationSchema.index({ location: "2dsphere" }, { name: "telemetry_observation_location_2dsphere", sparse: true });

export const TelemetryObservation: Model<TelemetryObservationRecord> =
  (mongoose.models.TelemetryObservation as Model<TelemetryObservationRecord> | undefined) ??
  mongoose.model<TelemetryObservationRecord>("TelemetryObservation", telemetryObservationSchema);

export interface TelemetryAuditEventRecord {
  tenantId: string;
  jurisdictionId: string;
  deviceId: string;
  actorId: string;
  action: "device.created" | "credential.rotated" | "device.status_changed";
  requestId?: string;
  occurredAt: Date;
}

const telemetryAuditEventSchema = new Schema<TelemetryAuditEventRecord>({
  tenantId: { type: String, required: true, immutable: true, maxlength: 128 },
  jurisdictionId: { type: String, required: true, immutable: true, maxlength: 128 },
  deviceId: { type: String, required: true, immutable: true, maxlength: 128 },
  actorId: { type: String, required: true, immutable: true, maxlength: 256 },
  action: { type: String, required: true, enum: ["device.created", "credential.rotated", "device.status_changed"], immutable: true },
  requestId: { type: String, maxlength: 128, immutable: true },
  occurredAt: { type: Date, required: true, immutable: true },
}, { strict: "throw", versionKey: false });

telemetryAuditEventSchema.index({ tenantId: 1, jurisdictionId: 1, deviceId: 1, occurredAt: -1 }, { name: "telemetry_device_audit_history" });

export const TelemetryAuditEvent: Model<TelemetryAuditEventRecord> =
  (mongoose.models.TelemetryAuditEvent as Model<TelemetryAuditEventRecord> | undefined) ??
  mongoose.model<TelemetryAuditEventRecord>("TelemetryAuditEvent", telemetryAuditEventSchema);
