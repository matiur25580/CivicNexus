import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Activity, Copy, RefreshCw, RadioTower } from "lucide-react";
import { apiFetch } from "./auth/api";

type Device = {
  id: string;
  externalId: string;
  name: string;
  protocol: "ogc-sensorthings" | "mqtt";
  status: "active" | "suspended";
  measurementAllowlist: string[];
  lastSeenAt?: string;
};

type Observation = {
  _id: string;
  deviceId: string;
  measurement: string;
  value: number;
  unit: string;
  quality: "good" | "suspect" | "bad";
  observedAt: string;
};

type ApiList<T> = { data: T[]; meta?: { count: number } };
type CreateDeviceResponse = {
  data: Device;
  credential: { secret: string; shownOnce: boolean; header: string };
};

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
  if (!response.ok) throw new Error(body.error?.message ?? `Request failed (${response.status})`);
  return body as T;
}

export function TelemetryWorkspace({ canManage }: { canManage: boolean }) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [secret, setSecret] = useState<string>();
  const [jurisdictionId, setJurisdictionId] = useState("");
  const [externalId, setExternalId] = useState("");
  const [name, setName] = useState("");
  const [assetId, setAssetId] = useState("");
  const [measurements, setMeasurements] = useState("temperature_c,vibration_mm_s,power_kw");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const [deviceResponse, observationResponse] = await Promise.all([
        apiFetch("/telemetry/devices?limit=20"),
        apiFetch("/telemetry/observations?limit=20"),
      ]);
      const deviceBody = await readResponse<ApiList<Device>>(deviceResponse);
      const observationBody = await readResponse<ApiList<Observation>>(observationResponse);
      setDevices(deviceBody.data);
      setObservations(observationBody.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Telemetry data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function registerDevice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    setSecret(undefined);
    try {
      const response = await apiFetch("/telemetry/devices", {
        method: "POST",
        body: JSON.stringify({
          jurisdictionId,
          externalId,
          name,
          ...(assetId.trim() ? { assetId: assetId.trim() } : {}),
          protocol: "ogc-sensorthings",
          measurementAllowlist: measurements.split(",").map((item) => item.trim()).filter(Boolean),
        }),
      });
      const body = await readResponse<CreateDeviceResponse>(response);
      setSecret(body.credential.secret);
      setExternalId("");
      setName("");
      setAssetId("");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Device registration failed.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="telemetry-workspace" aria-labelledby="telemetry-title">
    <div className="telemetry-heading">
      <div><p className="eyebrow">CONNECTED INFRASTRUCTURE</p><h2 id="telemetry-title">Telemetry operations</h2>
        <p>Register scoped devices and inspect recently received observations. Device credentials are displayed once.</p></div>
      <button className="telemetry-refresh" type="button" onClick={() => void refresh()} disabled={loading}><RefreshCw size={15} /> Refresh</button>
    </div>
    {error && <p className="telemetry-error" role="alert">{error}</p>}
    {secret && <div className="telemetry-secret" role="status"><strong>Copy this device key now — it will not be shown again.</strong>
      <code>{secret}</code><button type="button" onClick={() => void navigator.clipboard.writeText(secret)}><Copy size={14} /> Copy key</button></div>}
    <div className="telemetry-grid">
      {canManage && <form className="telemetry-form" onSubmit={(event) => void registerDevice(event)}>
        <div className="telemetry-card-title"><RadioTower size={17} /><h3>Register a device</h3></div>
        <label>Jurisdiction ID<input required value={jurisdictionId} onChange={(event) => setJurisdictionId(event.target.value)} maxLength={128} placeholder="ward-01" /></label>
        <label>External device / Datastream ID<input required value={externalId} onChange={(event) => setExternalId(event.target.value)} maxLength={128} placeholder="pump-01-temperature" /></label>
        <label>Display name<input required value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={120} placeholder="Pump temperature sensor" /></label>
        <label>Linked asset ID (optional)<input value={assetId} onChange={(event) => setAssetId(event.target.value)} maxLength={128} placeholder="Asset record ID" /></label>
        <label>Allowed measurements<input required value={measurements} onChange={(event) => setMeasurements(event.target.value)} placeholder="temperature_c,vibration_mm_s" /></label>
        <button className="telemetry-submit" type="submit" disabled={saving}>{saving ? "Registering…" : "Register device"}</button>
        <p className="telemetry-note">Credentials are high-entropy, hashed at rest and scoped to this tenant and jurisdiction.</p>
      </form>}
      <div className="telemetry-card">
        <div className="telemetry-card-title"><RadioTower size={17} /><h3>Registered devices</h3><span>{devices.length}</span></div>
        {loading ? <p className="telemetry-empty">Loading devices…</p> : devices.length === 0 ? <p className="telemetry-empty">No devices are registered in your visible scope.</p> :
          <ul className="telemetry-device-list">{devices.map((device) => <li key={device.id}>
            <div><strong>{device.name}</strong><span>{device.externalId} · {device.protocol}</span><small>{device.measurementAllowlist.join(", ")}</small></div>
            <span className={`telemetry-status ${device.status}`}>{device.status}</span>
          </li>)}</ul>}
      </div>
      <div className="telemetry-card telemetry-observations">
        <div className="telemetry-card-title"><Activity size={17} /><h3>Recent observations</h3><span>{observations.length}</span></div>
        {loading ? <p className="telemetry-empty">Loading observations…</p> : observations.length === 0 ? <p className="telemetry-empty">No observations have been received yet.</p> :
          <div className="telemetry-table-wrap"><table><thead><tr><th>Measurement</th><th>Result</th><th>Quality</th><th>Observed</th></tr></thead>
            <tbody>{observations.map((item) => <tr key={item._id}><td>{item.measurement}</td><td>{item.value} {item.unit}</td><td>{item.quality}</td><td>{new Date(item.observedAt).toLocaleString()}</td></tr>)}</tbody></table></div>}
      </div>
    </div>
  </section>;
}
