-- A profile picture is an object in the AVATARS R2 bucket. `avatar_key` is its key (`<user id>/<random>`), a new one for every upload so
-- browsers never show a stale picture. NULL means no picture. Like names, it is not written to the audit log.
ALTER TABLE users ADD COLUMN avatar_key TEXT;
