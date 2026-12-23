-- Summary metadata recorded when an account was connected. JSON text, null until the next connect.
-- Adding a column changes no rows, so no audit context is set.
ALTER TABLE account_connection ADD COLUMN account_summary TEXT;
