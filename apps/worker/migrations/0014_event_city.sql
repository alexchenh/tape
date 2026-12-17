-- The market an event is in ("New York, NY"), so events can be filtered by city later. Every event tracked so far is in New York.
ALTER TABLE events ADD COLUMN city TEXT;
UPDATE events SET city = 'New York, NY';
