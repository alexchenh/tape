-- Two past events that were bad data (added in error, never collected). Delete them and their empty collection state. Each is only deleted while it has no snapshots, so
-- a re-run, or an event that somehow gained history, is left alone instead of losing it. The audit log records both deletes under this migration.
UPDATE audit_context SET actor = 'migration:0025_delete_bad_past_events', request_id = NULL WHERE id = 1;
DELETE FROM event_collection_state WHERE event_id IN ('max-styler-marquee-skydeck-experts-only-pre-party', 'experts-only-festival-afters-new-york-pacha') AND NOT EXISTS (SELECT 1 FROM snapshots WHERE snapshots.event_id = event_collection_state.event_id);
DELETE FROM events WHERE id IN ('max-styler-marquee-skydeck-experts-only-pre-party', 'experts-only-festival-afters-new-york-pacha') AND NOT EXISTS (SELECT 1 FROM snapshots WHERE snapshots.event_id = events.id);
UPDATE audit_context SET actor = 'unattributed', request_id = NULL WHERE id = 1;
