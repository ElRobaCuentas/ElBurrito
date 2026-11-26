-- Estado agregado del servicio de seguimiento. Una fila por fuente RTDB.
-- No referencia tracking_state: el servicio existe aunque no haya placas.
CREATE TABLE IF NOT EXISTS service_checks (
  source_key TEXT PRIMARY KEY,
  evaluated_at INTEGER NOT NULL,
  source_status TEXT NOT NULL CHECK (source_status IN ('ok', 'unavailable', 'invalid')),
  active_buses_json TEXT NOT NULL CHECK (json_valid(active_buses_json)),
  invalid_buses_json TEXT NOT NULL CHECK (json_valid(invalid_buses_json))
);
