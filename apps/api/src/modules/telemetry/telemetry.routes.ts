import { createHash, randomBytes } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { Types } from "mongoose";
import { Router } from "express";
import type { Request, RequestHandler, Response } from "express";
import { HttpError } from "../../lib/http-error.js";
import { Asset } from "../assets/asset.model.js";
import { requireAuthenticated, requirePermission } from "../identity/authorization.js";
import { assertJurisdictionAssignment, buildJurisdictionScopedFilter } from "../identity/scoped-query.js";
import {
  TelemetryAuditEvent,
  TelemetryDevice,
  TelemetryObservation,
} from "./telemetry.model.js";
import type { TelemetryDeviceRecord } from "./telemetry.model.js";
import {
  deviceCreateSchema,
  deviceListQuerySchema,
  deviceStatusSchema,
  isObservationTimestampAllowed,
  observationCreateSchema,
  observationListQuerySchema,
} from "./telemetry.schema.js";

type DeviceRequest = Request & { telemetryDevice?: TelemetryDeviceRecord };

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    void handler(request, response).catch(next);
  };
}

function selectedTenantId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 128) {
    throw new HttpError(400, "INVALID_TENANT_SCOPE", "tenantId must be a single non-empty identifier.");
  }
  return value;
}

function deviceCredentialHash(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

function safeDevice(device: TelemetryDeviceRecord) {
  return {
    id: device._id.toString(),
    tenantId: device.tenantId,
    jurisdictionId: device.jurisdictionId,
    externalId: device.externalId,
    name: device.name,
    assetId: device.assetId,
    protocol: device.protocol,
    measurementAllowlist: device.measurementAllowlist,
    credentialPrefix: device.credentialPrefix,
    status: device.status,
    createdAt: device.createdAt,
    updatedAt: device.updatedAt,
    lastSeenAt: device.lastSeenAt,
  };
}

const telemetryIngestRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (request) => (request as DeviceRequest).telemetryDevice?._id.toString() ?? request.ip ?? "unknown",
  handler: (_request, _response, next) => next(new HttpError(429, "TELEMETRY_RATE_LIMITED", "This device has exceeded its observation ingestion rate.")),
});

const authenticateDevice: RequestHandler = (request, _response, next) => {
  const secret = request.header("x-device-key");
  if (!secret || secret.length < 32 || secret.length > 256) {
    next(new HttpError(401, "DEVICE_CREDENTIAL_REQUIRED", "A valid device credential is required."));
    return;
  }
  void TelemetryDevice.findOne({
    credentialHash: deviceCredentialHash(secret),
    status: "active",
  }).select("_id tenantId jurisdictionId assetId protocol measurementAllowlist status").lean().exec()
    .then((device) => {
      if (!device) {
        next(new HttpError(401, "INVALID_DEVICE_CREDENTIAL", "The device credential is invalid or inactive."));
        return;
      }
      (request as DeviceRequest).telemetryDevice = device as unknown as TelemetryDeviceRecord;
      next();
    })
    .catch(next);
};

export function createTelemetryRouter() {
  const router = Router();

  // Device-to-server ingestion is authenticated with a per-device secret, not a human OIDC session.
  router.post("/ingest", authenticateDevice, telemetryIngestRateLimit, asyncRoute(async (request, response) => {
    const device = (request as DeviceRequest).telemetryDevice;
    if (!device) throw new HttpError(401, "DEVICE_CREDENTIAL_REQUIRED", "A valid device credential is required.");
    const idempotencyKey = request.header("idempotency-key");
    if (!idempotencyKey || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "Provide an Idempotency-Key containing 8–128 safe characters.");
    }
    const parsed = observationCreateSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "INVALID_OBSERVATION", "The observation payload is invalid.");
    if (!device.measurementAllowlist.includes(parsed.data.measurement)) {
      throw new HttpError(422, "MEASUREMENT_NOT_ALLOWED", "This device is not permitted to submit the requested measurement.");
    }
    const observedAt = new Date(parsed.data.observedAt);
    if (!isObservationTimestampAllowed(observedAt)) {
      throw new HttpError(422, "OBSERVATION_TIME_OUT_OF_RANGE", "Observation time must be within the last 30 days and no more than five minutes in the future.");
    }
    const receivedAt = new Date();
    const payloadHash = createHash("sha256").update(JSON.stringify({
      observedAt: observedAt.toISOString(),
      measurement: parsed.data.measurement,
      value: parsed.data.value,
      unit: parsed.data.unit,
      quality: parsed.data.quality,
      location: parsed.data.location ?? null,
    })).digest("hex");
    const deviceId = device._id.toString();
    const record = {
      tenantId: device.tenantId,
      jurisdictionId: device.jurisdictionId,
      deviceId,
      ...(device.assetId ? { assetId: device.assetId } : {}),
      externalId: idempotencyKey,
      measurement: parsed.data.measurement,
      value: parsed.data.value,
      unit: parsed.data.unit,
      quality: parsed.data.quality,
      observedAt,
      receivedAt,
      sourceProtocol: device.protocol,
      payloadHash,
      ...(parsed.data.location ? { location: parsed.data.location } : {}),
    };
    try {
      const observation = await TelemetryObservation.create(record);
      await TelemetryDevice.updateOne({ _id: device._id, status: "active" }, { $set: { lastSeenAt: receivedAt } }).exec();
      response.status(201).json({
        data: { id: observation._id.toString(), deviceId, measurement: observation.measurement, value: observation.value, unit: observation.unit, quality: observation.quality, observedAt: observation.observedAt, receivedAt },
        meta: { duplicate: false, sourceProtocol: device.protocol },
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
        const existing = await TelemetryObservation.findOne({ tenantId: device.tenantId, deviceId, externalId: idempotencyKey }).select("+payloadHash").lean().exec();
        if (existing?.payloadHash === payloadHash) {
          await TelemetryDevice.updateOne({ _id: device._id, status: "active" }, { $set: { lastSeenAt: receivedAt } }).exec();
          response.status(200).json({
            data: { id: existing._id.toString(), deviceId, measurement: existing.measurement, value: existing.value, unit: existing.unit, quality: existing.quality, observedAt: existing.observedAt, receivedAt: existing.receivedAt },
            meta: { duplicate: true, sourceProtocol: device.protocol },
          });
          return;
        }
        throw new HttpError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different observation.");
      }
      throw error;
    }
  }));

  router.use(requireAuthenticated);

  router.post("/devices", requirePermission("telemetry:manage"), asyncRoute(async (request, response) => {
    const parsed = deviceCreateSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "INVALID_DEVICE", "The device registration details are invalid.");
    const tenantId = assertJurisdictionAssignment(request.auth!, parsed.data.jurisdictionId, selectedTenantId(request.query.tenantId));
    if (parsed.data.assetId) {
      if (!/^[a-fA-F0-9]{24}$/.test(parsed.data.assetId)) {
        throw new HttpError(400, "INVALID_ASSET_ID", "The linked asset identifier must be a valid MongoDB object identifier.");
      }
      const assetObjectId = Types.ObjectId.createFromHexString(parsed.data.assetId);
      const asset = await Asset.findOne({ _id: assetObjectId, tenantId })
        .select("jurisdictionId").lean().exec();
      if (!asset || asset.jurisdictionId !== parsed.data.jurisdictionId) {
        throw new HttpError(404, "ASSET_NOT_IN_SCOPE", "The linked asset was not found in the selected tenant and jurisdiction.");
      }
    }
    const secret = randomBytes(32).toString("base64url");
    const created = await TelemetryDevice.create({
      tenantId,
      jurisdictionId: parsed.data.jurisdictionId,
      externalId: parsed.data.externalId,
      name: parsed.data.name,
      ...(parsed.data.assetId ? { assetId: parsed.data.assetId } : {}),
      protocol: parsed.data.protocol,
      measurementAllowlist: parsed.data.measurementAllowlist,
      credentialHash: deviceCredentialHash(secret),
      credentialPrefix: secret.slice(0, 8),
      status: "active",
      createdBy: request.auth!.userId,
      updatedBy: request.auth!.userId,
    });
    await TelemetryAuditEvent.create({
      tenantId, jurisdictionId: parsed.data.jurisdictionId, deviceId: created._id.toString(),
      actorId: request.auth!.userId, action: "device.created",
      requestId: String(response.locals.requestId ?? ""), occurredAt: new Date(),
    });
    response.status(201).json({
      data: safeDevice(created.toObject() as TelemetryDeviceRecord),
      credential: { secret, shownOnce: true, header: "X-Device-Key" },
    });
  }));

  router.get("/devices", requirePermission("telemetry:read"), asyncRoute(async (request, response) => {
    const parsed = deviceListQuerySchema.safeParse(request.query);
    if (!parsed.success) throw new HttpError(400, "INVALID_DEVICE_FILTER", "The device filters are invalid.");
    const { tenantId, jurisdictionId, status, limit } = parsed.data;
    const filter = buildJurisdictionScopedFilter(request.auth!, {
      ...(jurisdictionId ? { jurisdictionId } : {}),
      ...(status ? { status } : {}),
    }, tenantId);
    const devices = await TelemetryDevice.find(filter).select("-credentialHash").sort({ updatedAt: -1 }).limit(limit).lean().exec();
    response.status(200).json({ data: devices.map((device) => safeDevice(device as unknown as TelemetryDeviceRecord)), meta: { count: devices.length, limit } });
  }));

  router.post("/devices/:deviceId/rotate-credential", requirePermission("telemetry:manage"), asyncRoute(async (request, response) => {
    const deviceId = request.params.deviceId;
    if (typeof deviceId !== "string" || deviceId.length > 128) throw new HttpError(400, "INVALID_DEVICE_ID", "A valid device identifier is required.");
    const filter = buildJurisdictionScopedFilter(request.auth!, { _id: deviceId });
    const secret = randomBytes(32).toString("base64url");
    const device = await TelemetryDevice.findOneAndUpdate(filter, {
      $set: { credentialHash: deviceCredentialHash(secret), credentialPrefix: secret.slice(0, 8), updatedBy: request.auth!.userId },
    }, { new: true, runValidators: true }).select("-credentialHash").lean().exec();
    if (!device) throw new HttpError(404, "DEVICE_NOT_FOUND", "The device was not found in your authorized scope.");
    await TelemetryAuditEvent.create({
      tenantId: device.tenantId, jurisdictionId: device.jurisdictionId, deviceId: device._id.toString(),
      actorId: request.auth!.userId, action: "credential.rotated",
      requestId: String(response.locals.requestId ?? ""), occurredAt: new Date(),
    });
    response.status(200).json({ data: safeDevice(device as unknown as TelemetryDeviceRecord), credential: { secret, shownOnce: true, header: "X-Device-Key" } });
  }));

  router.patch("/devices/:deviceId/status", requirePermission("telemetry:manage"), asyncRoute(async (request, response) => {
    const deviceId = request.params.deviceId;
    if (typeof deviceId !== "string" || deviceId.length > 128) throw new HttpError(400, "INVALID_DEVICE_ID", "A valid device identifier is required.");
    const parsed = deviceStatusSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "INVALID_DEVICE_STATUS", "The device status is invalid.");
    const filter = buildJurisdictionScopedFilter(request.auth!, { _id: deviceId });
    const device = await TelemetryDevice.findOneAndUpdate(filter, {
      $set: { status: parsed.data.status, updatedBy: request.auth!.userId },
    }, { new: true, runValidators: true }).select("-credentialHash").lean().exec();
    if (!device) throw new HttpError(404, "DEVICE_NOT_FOUND", "The device was not found in your authorized scope.");
    await TelemetryAuditEvent.create({
      tenantId: device.tenantId, jurisdictionId: device.jurisdictionId, deviceId: device._id.toString(),
      actorId: request.auth!.userId, action: "device.status_changed",
      requestId: String(response.locals.requestId ?? ""), occurredAt: new Date(),
    });
    response.status(200).json({ data: safeDevice(device as unknown as TelemetryDeviceRecord) });
  }));

  router.get("/observations", requirePermission("telemetry:read"), asyncRoute(async (request, response) => {
    const parsed = observationListQuerySchema.safeParse(request.query);
    if (!parsed.success) throw new HttpError(400, "INVALID_OBSERVATION_FILTER", "The observation filters are invalid.");
    const { tenantId, jurisdictionId, deviceId, assetId, measurement, from, to, limit } = parsed.data;
    const fromDate = from ? new Date(from) : undefined;
    const toDate = to ? new Date(to) : undefined;
    if (fromDate && toDate && fromDate > toDate) throw new HttpError(400, "INVALID_TIME_RANGE", "The from date must be earlier than or equal to the to date.");
    const filter = buildJurisdictionScopedFilter(request.auth!, {
      ...(jurisdictionId ? { jurisdictionId } : {}),
      ...(deviceId ? { deviceId } : {}),
      ...(assetId ? { assetId } : {}),
      ...(measurement ? { measurement } : {}),
      ...(fromDate || toDate ? { observedAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } } : {}),
    }, tenantId);
    const observations = await TelemetryObservation.find(filter).sort({ observedAt: -1 }).limit(limit).lean().exec();
    response.status(200).json({ data: observations, meta: { count: observations.length, limit, ordering: "observed_at_desc" } });
  }));

  return router;
}
