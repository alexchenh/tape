-- What the connected CrowdVolt account looked like when it was connected: the end of its id, its balance, how many sales and orders it has, and when the session
-- lasts until. The connect step shows it so a sign-in to the wrong (or a brand new, empty) account is seen at once. JSON text, null until the next connect.
-- Adding a column changes no rows, so no audit context is set.
ALTER TABLE account_connection ADD COLUMN account_summary TEXT;
