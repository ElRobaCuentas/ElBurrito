CREATE TABLE tracking_trips (
  trip_id TEXT PRIMARY KEY NOT NULL,
  source_key TEXT NOT NULL,
  bus_id TEXT NOT NULL,
  started_at INTEGER NOT NULL CHECK (typeof(started_at) = 'integer' AND started_at > 0),
  ended_at INTEGER,
  start_check_id TEXT,
  end_check_id TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('observed', 'reconstructed')),
  superseded INTEGER NOT NULL DEFAULT 0 CHECK (superseded IN (0, 1)),
  UNIQUE (source_key, bus_id, started_at),
  CHECK (origin <> 'reconstructed' OR (start_check_id IS NOT NULL AND ended_at IS NOT NULL)),
  CHECK ((ended_at IS NULL AND end_check_id IS NULL) OR
    (typeof(ended_at) = 'integer' AND ended_at >= started_at AND end_check_id IS NOT NULL AND superseded = 0))
);

CREATE UNIQUE INDEX tracking_trips_one_open
  ON tracking_trips (source_key, bus_id) WHERE ended_at IS NULL AND superseded = 0;

CREATE INDEX tracking_trips_history
  ON tracking_trips (source_key, ended_at DESC, trip_id DESC) WHERE ended_at IS NOT NULL;

CREATE INDEX tracking_incidents_trip_overlap
  ON tracking_incidents (source_key, bus_id, opened_at);
