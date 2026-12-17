/**
 * The ticket type an event is headlined by: the one with the lowest ask, or the first by name when nothing is asking.
 * The events list and the signed-out preview both quote the best ask and best bid of this one type, so a bid is never compared with another type's ask.
 * `observation` is the SQL for the snapshot's id.
 */
export const headlineTicketType = (observation: string) =>
  `(SELECT ticket_type FROM quote_rows WHERE observation_id = ${observation} AND status = 'available' AND price_cents IS NOT NULL GROUP BY ticket_type ORDER BY CASE WHEN MIN(CASE WHEN side = 'ask' THEN price_cents END) IS NULL THEN 1 ELSE 0 END, MIN(CASE WHEN side = 'ask' THEN price_cents END), ticket_type LIMIT 1)`;
