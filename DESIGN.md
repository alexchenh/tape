# Design conventions

Read this before changing anything in `apps/dashboard`. AGENTS.md says how to build UI (shadcn first); this file says how it should look and read. Keep it short and update it when a convention changes.

## Table rows

A row that opens a page is clickable as a whole (`onRowClick` on `DataTable`; a check in `pnpm test` fails a `DataTable` with neither that nor a `// row-click-ok: <reason>` comment). Its first cell contains a real button or link so keyboard users can reach and open the row with Enter. Action buttons and other controls inside the row stop click and keyboard activation from opening the row destination.

## Copy

- Sentence case everywhere: headings, buttons, labels, badges, table headers, errors. Only brand and product names keep their capitals (Tape, CrowdVolt).
- Say what happened and what to do next: "Your CrowdVolt session expired. Reconnect to resume collecting." Not "Session appears signed in".
- Error messages are complete sentences without codes unless a code helps: "Request failed (500)".
- Buttons name the action: "Check session", "Connect account", "Sign out". No "Click here" or "Submit".
- Say an action once. A dialog’s title and button name it, so its rows do not repeat it, and a control does not repeat the word of the control beside it.
- A snapshot's status reads Full or Partial, never Complete. The stored `complete` means the whole order book was read, and Complete in a table reads as finished.

## Headings and titles

- A page's heading, its sidebar label, its breadcrumb and its browser tab title (`<name> · Tape`) are the same word: Overview, Events, Alerts, Settings, Audit log, Users. An event page uses the event's title for all of them.
- A page is built with `Page` from `components/page`, which owns the heading, the lines and buttons beside it, and the space under it (`gap-6`, also between the page's sections). Lint refuses an `<h1>` anywhere else; chat and the sign-in cards are not pages and say so where they opt out.
- A card never repeats its page's heading. Cards say what is in them: Price history, My events, My past events, Upcoming events, Past events.
- Sentence case everywhere. The shared event page (`/e/:id`) sets its tab title the same way.
- No subheading by default. A page, card, sheet or dialog gets one only for what its title and content don't say: a consequence, a limit, privacy or security, or the next step. Never restate the title or describe the order rows are in.

## Type

- Space Grotesk (variable, Latin, self-hosted) is the only downloaded font. It is `--font-sans` and is used for everything, including prices, quantities, times and chart labels. The one-glyph Noto Sans Symbols subset covers the arrow (U+2192), which Space Grotesk lacks.
- Numbers that stack or change use `tabular-nums` so columns line up. Space Grotesk has a `tnum` feature. Do not switch a number to a mono font for alignment.
- No downloaded mono font. `--font-mono` is the system stack and is only for real code: a URL, a token, a field name or a raw value in the audit diff. A price, count, name or label is never `font-mono`.

## Adding events

The main job is tracking events, so the Events page's card carries an "Add event" button in its header, next to the list it adds to. The Overview's My events card has an "All events" button with a trailing chevron instead, which only navigates to Events. The page header has no Add event button. It opens `/events?track=1`, where the Add event card sits above the table: one box that searches CrowdVolt by artist, event or venue, and also takes a pasted link. A link to CrowdVolt itself appears only when search finds nothing. Do not add a second entry point that opens a different form. The button says Add, not Track, because Track is the verb on each row for an event someone else already added.

The Price collection switch under Settings is personal for everyone, admins included: it pauses only the events you alone track. Pausing for everyone is a separate admin action (the banner's Resume, or `POST /api/collector-state`), never the default switch.

## Buttons and icons

Buttons are text-only by default. Add an icon only to:

1. Direction: Previous and Next chevrons, trailing for forward, leading for back.
2. A link that leaves the app: trailing external-link icon (Open CrowdVolt, Open private browser).
3. An action that shows progress in place: a leading icon that becomes a spinner while it runs (Refresh snapshot).

A dropdown trigger names its action and places a trailing chevron after it. A menu of destinations puts each target mark before its name, its destination kind at the right, and a copy action after a separator.

Progress and success feedback for an action stay out of the page body. The button shows the progress (spinner, label like "Refreshing…"), and a `toast` from `sonner` (the shadcn Sonner `Toaster`, mounted once in `App`) reports success: `toast.success` for a saved result, `toast.warning` for a partial one. Failures that need a decision or a retry stay inline as an `ErrorNotice` or `Alert`, because a toast disappears. Call `toast` from the code that finishes the work (the refresh store does), not from a render.

Do not add decorative icons to actions such as Pause, Save, Cancel or Connect. Icon-only buttons need an `aria-label` and a tooltip. Place icons with `data-icon="inline-start"` or `"inline-end"`, not a literal space.

Charts that open full screen use a ghost icon button labeled "Full screen" with a matching tooltip. Open them in a large, centered shadcn Dialog with a visible backdrop and room around the panel. Keep the chart controls shared with the page, return focus to the opener, and account for safe areas on phones.

The Overview's controls row always shows Search (a flexible box that takes the spare width and the full width on its own line on a phone), the ticket type select, Ask / Bid / Both and the time range, plus one icon button (`SlidersHorizontal`, tooltip "Filters") that opens a `DropdownMenu` of optional filters as checkable items: Cities, Venues and Events shown. Search is never a filter you add. Checking one adds its control to the row; unchecking it removes the control and resets that filter, so a hidden filter never keeps a value. Clear filters at the bottom hides and resets those three and leaves the search text alone. The button carries a count badge while any optional filter is shown or changed; a typed search never counts. Which filters are shown is shared by the page and the full screen dialog and is not persisted: no extras are shown on each visit (Search is always there).

A choice that only changes what a chart shows, such as Upcoming events or All events, is a `Select` like the other Overview filters, added from the filter menu. Its default stays applied while its control is hidden, so the chart subtitle says which events it counts ("10 of 10 upcoming events with data in this range"). It is not persisted: it returns to its default on each visit. The chart waits for the events list before it draws, so events that have ended never flash. The lists below the chart are not affected.

## Color

Use theme tokens from `apps/dashboard/src/styles.css`, never raw colors.

| Meaning | Token | Used for |
| --- | --- | --- |
| Ask | `chart-1` (blue) | Ask chips, ask series in charts |
| Bid | `chart-2` (orange) | Bid chips, bid series in charts |
| Good, healthy | `chart-3` (green) | Active, Connected |
| Needs attention | `amber-500` | Paused, Partial, stale or unverified |
| Error, expired | `destructive` | Expired session, failures |
| Neutral | `secondary` or `outline` Badge | Full, Available, No data |

A destructive button is for deleting, cancelling or disconnecting. Confirming any other action uses the default button.

A price change is a signed dollar amount, `+$12.00` in `chart-3` or `−$8.00` in `destructive`, and flat reads "Flat" in muted text with no icon. The sign carries the direction, so color is never the only cue. Up is not good for every reader (it is bad for a buyer), so use this only for change over time, not for a status.

Status chips are outline Badges, tinted with the token at 10% background and 40% border.

Theme: System, Light or Dark, chosen under Settings, Appearance. System is the default and follows the device, including when it changes. Only Light and Dark are saved (`localStorage` key `theme`).

Corners: one base radius, `--radius: 0.5rem` in `styles.css`; every `rounded-*` step scales from it (cards `xl`, buttons, fields and menus `lg`). Change the token, not individual components, and keep an inner element's radius at or below its container's.

## Form fields

- Every field (input, textarea, input group, select trigger) is 32px tall (28px for `size="sm"`) with the same corner radius and border, so a row of mixed fields lines up. Use the shadcn parts and pass props; do not restyle a field's box.
- Text you type is 16px on a phone and 14px from the `md` breakpoint up (`text-base md:text-sm`), and so is an input group's addon beside it. A text input under 16px makes iOS Safari zoom the page when it takes focus. A select trigger is a button, so it stays 14px (`text-sm`) everywhere, matching the buttons and toggles around it. Do not raise it to match a text input.
- Every field has an accessible name: a `FieldLabel` tied with `htmlFor`, or an `aria-label` where a label would repeat the heading (filters, search).
- A select trigger is as wide as its value, and its open list is as wide as the trigger or its longest option, whichever is more. Never set a `min-w-*` on a trigger: it widens the list too (`scripts/select-width.test.ts` fails on it). Use `w-full` to fill a row and `max-w-full` to keep a long value inside it.
- Menus and selects open below their trigger with a 4px gap, flip above only when space is short, and never cover the trigger; these defaults live in `apps/dashboard/src/components/ui/select.tsx`, `dropdown-menu.tsx` and `popover.tsx`.
- Every text input says what it is with `autocomplete`: a real token (`email`, `given-name`, `family-name`) where one fits, and `off` for a search box, a filter, a link or an id, so the browser does not offer addresses or logins there. Set `inputMode` where a keypad helps (`decimal` for a price).
- An invalid field has `aria-invalid` and `aria-describedby` pointing at the message (`FieldError` does this), shown beside the field, not in a toast.
- `pnpm audit:forms` checks all of this against the running app. Fields are 32px, under the 44px touch target many platforms recommend and above WCAG 2.2's 24px minimum; raising them means raising buttons too, so it is a deliberate change, not a field tweak.

## Layout

- Clickable rows (tables and lists) show hover with a muted background only. Never underline the text on hover.
- A chart draws at most five selected event series, so no two series share a color. The Overview starts with the five earliest events with data, and the selection may be empty. Use the event chips under the chart to choose which events appear; unselected events are disabled at the five-event limit. Deselect all clears the selection, and Reset restores the default five.
- Price history marks partial snapshots with hollow points. Only their tooltips say "Partial snapshot"; full snapshot tooltips have no status line.
- Page: `h1` at `text-2xl font-semibold tracking-tight`, one line of muted description under it.
- Group related settings in a Card with a CardTitle and CardDescription. Put the status in CardAction as a Badge.
- A setting row (label, helper text, control) is an `Item variant="outline"` with the control in `ItemActions`. On or off settings use a `Switch`, not a button.
- Favicon: one SVG (`public/favicon.svg`) that switches only the tile and outline with the system color scheme (the dots keep the brand colors), because browsers pick the tab icon by the system, not by the app's Appearance setting. A dark tile shows on light browsers and a light tile on dark ones. `favicon.ico` (16, 32 and 48 px) and `apple-touch-icon.png` (180 px, square) are fixed dark tiles for fetchers that do not read the SVG.
- Logo: 32px in the sidebar, 56px on the sign-in and access pages. The logo has two fixed brand colors: blue `#1d5fe2` (the light-theme ask color, `--chart-1`) and orange `#ff9044` (the dark-theme bid color, `--chart-2`). They are the same in every copy (`TapeLogo`, the favicon on both tiles, `favicon.ico`, `apple-touch-icon.png`, `tape-logo.png`, `og.png`, the MCP icon, the sign-in logo, the email logo) and do not follow the theme, so the mark looks identical everywhere it appears. Only the tile and the outline change with the theme or system scheme. Both colors read on a dark and a light tile.
- The order book is two lists side by side, asks on the left and bids on the right (stacked on a phone, asks first), for the event page's ticket type. Each list shows 10 rows and "Show N more". A row has its place, price and quantity. A status shows only when a row is not simply available.
- Every dialog, sheet and bottom drawer has a lightly tinted, blurred backdrop, including one opened from inside another.
- A phone's safe areas: the page covers the whole screen (`viewport-fit=cover`), so anything pinned to the bottom pads itself with `env(safe-area-inset-bottom)`, and the body, drawers, sheets and the sidebar keep clear of the sides. The phone header stays at the top with a solid background: iOS 26 blurs the top of an installed app that has no such bar. `pnpm audit:phone` checks both ends.
- No layout shift. A skeleton or empty state takes the final content's height (a chart skeleton is `h-80` like the chart, a text skeleton is the line height, `h-5` for `text-sm`), and a control that appears after load (the event page's Ticket type select) gets a skeleton of its own height while loading. `html` keeps `scrollbar-gutter: stable`, so a page that grows past the viewport does not move sideways. A loading state is drawn with the page's own containers, not a block of its own, so the heading, each card and each column are already where they will be. `pnpm audit:loading` checks that before merging a page change; it does not compare heights, so look at those.

## Chat

- Thinking is marked by `TapeCassette`, a cassette drawn like the other icons (same size, stroke and text color, no brand color). Its reels turn while the model thinks, and it holds still on a finished thought. It is the one branded animation; everything else that loads keeps the plain spinner.
- An empty chat offers three prompts written for the person. Each asks to see something, never to change it. They don't change while on screen.
- The chat is one centred column, `max-w-3xl`, with its title and buttons, the conversation and the message box all on the same edges.
- While an answer is being written the box stays usable: Stop sits where Send is, and Send returns beside it once something is typed, to queue it. Queued messages sit directly above the box. ⌘ or Ctrl with Enter does not queue: it ends the answer and sends, waiting only for a tool that is running. With something already queued, it sends that first.
- Actions on an answer (copy, try again, rate) are always visible. Copy on your own message appears on hover or focus with a mouse, and is always visible on touch. A sent message has no edit button; only queued ones can be edited.

## Account menu and settings

- The sidebar nav is grouped by what a page holds: Market (Overview, Events) and Automations (Alerts). Chat, for people who have it, sits by Search above the groups. It has no admin entries. Those live in Settings.
- A phone has no sidebar. A bar along the bottom holds Overview, Events and Alerts. The header holds the logo (a back button on an event), Search, Chat for people who have it, the bell and the avatar, which opens the account menu. The chat shows no bar, so its message box is at the bottom: it shrinks to stay above the on-screen keyboard, and its toasts appear under the header.
- The sidebar footer (on a phone, the avatar in the header) is shadcn's `nav-user` menu: avatar, name (the word Account when there is no name), email and an up/down chevron. The email is hidden in the sidebar button, which cannot hold another button, and opens in the menu. It opens to the side (below on a phone). The menu has a header with the same identity, Settings, Send feedback and Log out. Nothing else goes in it. Notifications stay in the top bar.
- There is no Account page. `/account` redirects to the Profile tab. Log out is an action, not a page.
- Settings (`/settings`) has tabs for its pages: Profile (the default: name, picture and signed-in email), Price collection, Agent access and Appearance (`/settings/<page>`). A build may add tabs after Profile through `useExtraSettings`. Admins also get an Admin tab, which holds Users and Audit log behind a `Segmented` switch (`/settings/users`, `/settings/audit-log`). The old `/admin/users` and `/audit` addresses redirect there. The URL is the selected tab, and each tab navigates to its own address. On narrow screens, the tab list scrolls horizontally. An unknown page shows the not-found view. The breadcrumb reads Settings / <page>. `/agent-access` redirects to `/settings/agent-access`.
- An amber dot on the menu button (and on the Settings item and the Price collection tab) means collection is paused.

## Email addresses

- Never print an email address plainly. A screen share must not show it. Use `Email` from `components/email.tsx` for one address and `EmailsIn` for text that may hold some (an error message, an audit value, chat text). Both start hidden on every load: blurred dots, no real letters on the page.
- Click, Enter or Space shows the address, and again hides it. Nothing is remembered. Hover and selecting do not show it. The click stays on the address, so a table row's own action does not run. A row that opens a page keeps its first-cell button, and the address is a second button inside the row.
- A hidden address has the accessible name "Email address, hidden. Press to show." A shown one reads as the address, then "Press to hide."
- Inside a button or link, which cannot hold another button, pass `locked`: it stays hidden and shows nowhere. Put the clickable one in the menu or page it opens.
- No avatar, title attribute, tooltip, toast, dialog title or fallback name uses an address, or part of one (no first letter, no text before the @). With no name, the avatar shows a person icon and the menu says Account. `aria-label` may name an address, as it is not drawn.
- Chat answers go through `remarkEmails`, and code and tool traces through `maskEmails`, so an address a model writes is hidden or dotted.
- `apps/dashboard/test/email-guard.test.ts` fails on a name like `email` or `user.email` printed in an element, a template string or an attribute outside `Email`. It cannot see an address that arrives under another name or inside data shown whole, so check new screens by eye.

## People and shared events

- Overview is the viewer's own events, for admins too, with a collapsed My past events card. Events is every event anyone added, in two sections: upcoming, and a collapsed Past events card. Each row shows Added by, who is Tracking, and a Track button, or a Tracking badge with a More actions menu whose Stop tracking item asks first, the same confirmation as the event page. A row never says Delete: leaving an event is Stop tracking. Clicks on the badge, menu and dialog do not open the row.
- A person is shown as first name and last initial ("Alex C.") with an avatar, never an email. People who hid their profile count toward the number but are not named. Use `AddedBy`, `Trackers` and `TrackButton` from `components/people.tsx`.
- Only admins change a collection schedule. Members see the schedule read-only.
- The event page is split by purpose. Under the header, ticket type and five stat cards (they stay as cards), the left column is the market: chart, order book, then collapsed snapshot history. The right column is yours: one card with Alert. The page itself has no tabs. Below 1280px it is one column, with yours right under the chart. On a phone, Alert opens a drawer from a bar along the bottom. One ticket type drives the page and starts the alert form. The collection schedule is a side sheet, opened from More actions and from the latest snapshot card, which also shows Paused when this event is paused.
- The event page header is the More actions menu (an ellipsis icon button) plus at most two buttons. Someone who can join sees Track and the menu, and Refresh snapshot (admins) and Copy share link are menu items. Someone who tracks the event sees Refresh snapshot, Share and the menu. Open CrowdVolt and Stop tracking are always in the menu, and Stop tracking asks for confirmation. Do not add more buttons beside them; add a menu item. Header buttons keep the regular height on touch screens too.
- Menu items run their `onClick` once per press. Use `DropdownMenuItem`, which absorbs Base UI's extra click, and never a raw `MenuPrimitive.Item`.
- Anything clickable shows the pointer cursor, and a disabled control shows not-allowed. `styles.css` sets this by role (buttons, menu items, options, tabs, switches, checkboxes, radios), so a new component gets it for free. Never put `cursor-default` on a clickable element, which beats that rule (`scripts/cursor-classes.test.ts` fails on it). A surface that is clickable as a whole, like a chart, sets `cursor: pointer` in its `style` prop, because Recharts sets an inline `cursor: default` that a class cannot beat. Run `pnpm audit:cursors` against local dev after adding clickable UI: it reads the cursor at every clickable element on every page and open menu, select, dialog and popover.
- A trigger that renders a `Button` (`render={<Button />}`) needs `Button` to forward its ref, which it does because the app is on React 18. Without the ref a menu has no anchor and mounts invisible at the page corner. Check a new menu by its position and opacity, not only that it is in the DOM.
- Anyone can open `/e/:id` without an account: a small preview with the event, a tracker count, the best ask and best bid and when they were seen, and a Sign up button. The rule for what it shows: the present is free and the past is the reason to sign up. Current prices are what CrowdVolt already shows anyone, so they are shown. The blurred chart behind the card draws the real outline of the last 30 days of the ask and bid, from relative heights only (the preview carries no price, date or count, and the page draws no axes, labels or tooltip); with too little or flat history it falls back to fixed decorative lines. Anything only Tape has stays behind sign-in and blurred (the price values and dates, the order book, seller and buyer counts, who tracks it). The sign-up card is centered over the blurred area. Use `ShareButton` to copy that link. The sign-up and sign-in buttons return to `/events/:id?join=1`: once the person is in, the event page tracks that event for them, drops the flag from the URL and shows a "Now tracking …" toast with Undo. An event that has ended, or that they already track, is left alone.
- The Tracking cell shows up to three faces and a `+N` bubble for the rest. Never a bare number beside faces.
- Dates in schedules and on events include the weekday ("Tue, Dec 15, 9:00 AM").

## Alerts

- Alerts are a regular card under the price chart, not a collapsible one, shown to people who track a live event. It starts with a one-line description of what an alert does.
- The form reads as a sentence in order: Best ask or Best bid, At or below or At or above, an amount in dollars, a ticket type. Each alert is an `Item variant="outline"` with what it watches, a Waiting or Reached badge, and a remove icon button with an aria-label. Clicking anywhere on the row edits it: it loads into the form above with Save and Cancel, and the row is outlined while it is open. No separate edit icon. There is no empty-state line; the form is the empty state. Do not repeat the current price in a row, the metrics above already show it.
- Say plainly that an alert emails once per crossing, so a quiet inbox is not mistaken for a broken alert.
- Stopping tracking deletes the person's alerts on that event, so the confirmation says how many.
- The Alerts page (sidebar, `BellRing` so it differs from the header `Bell`) lists every alert across events in a `DataTable`: event (linked, with an Ended badge), ticket type, side and direction, price, status, last fired. Last fired is relative ("3 hours ago") with the exact time in a `title`. Alerts on ended events are dimmed, and only tracked, live events can be picked for a new one. Add and Edit are dialogs that reuse `AlertForm`; the event picker is a searchable `Combobox`. Delete asks first. With no alerts the page is an `Empty` state that explains alerts and offers Add alert.

## Notifications

- Send feedback lives in the account menu and in the command palette, which opens with the Search row or the keyboard shortcut. The page header holds only the notifications bell, a ghost icon button with an `aria-label` that says how many are unread. An unread notification shows as a small dot on the bell, never a number. The popover lists the latest 50 as `Item`s (a dot, the title, the body, the time), unread first by recency, with Mark all read in its header. A read one loses its dot and its title turns muted.
- Clicking a notification opens its event and marks it read. The link in an alert email does the same through `/api/notifications/:id/open`. Emails carry no tracking image, so opening an email alone does not mark anything read.
- The header description shows the unread count only when notifications are unread. The empty state has no header description and says what fills the feed: "No notifications yet. You’ll see one here when a price alert you set is reached."

## Emails

- Every email Tape sends is rendered by `renderEmail` in `apps/worker/src/email-layout.ts`: the logo, one neutral card with a title, an optional lead line, a details panel or a quote of what a person wrote, at most one dark button, and a centered footer line. Do not write email HTML anywhere else.
- Each email also has a plain-text body, and the subject names what happened. Escape every value a person can control; the layout does it.
- Emails to the owner (feedback, new sign-ups, session expiry) carry the footer "You get this because you run Tape." and a button to the place to act.

If collection is paused, every page except Settings, Price collection shows the "Collection is paused" Alert with a Resume button, and the account menu button and its Settings item show an amber dot. New account-wide states should be surfaced the same way, not only on the page that controls them.

## Roles

The dashboard has admins and members (see the README). Controls only an admin can use, such as pausing an event, are hidden for members rather than shown disabled; members get a read-only status where it helps. The API enforces this independently, so hiding is for clarity, not security.

## Secrets shown once

A secret that Tape cannot show again (an API token) appears right after creation in an `Alert` titled "Copy your token now", with a read-only Input and a Copy button. It is kept in page state only, so it is gone after navigating away. Agent-submitted data is marked with an outline `Agent` Badge and stays out of charts and latest prices.

## Consent pages

A page that asks the user to approve access for another app (`/authorize`) sits outside the dashboard shell: the sign-in layout (muted background, 56px logo, one Card). It names the app in the title ("Connect {app} to Tape?"), shows the account it acts as and the host its tokens go to in an `Item variant="outline"`, warns in an `Alert` when that host is the user's own computer, and lists what the app can and cannot do in plain bullets. Deny is the outline Button and Allow access the primary one, side by side. Anything that came from the app (its name) is rendered as text, never as HTML.

## Social preview

Link previews use `apps/dashboard/public/og.png` (1200x630), with the Open Graph and Twitter tags in `index.html` and `signin.html`. Logged-out visitors are redirected to the sign-in page, so the tags must be on that page too. The exception is `/e/:id`, where the Worker swaps the title, description and URL tags for the event's, and keeps the image. The image is a screenshot of `docs/og-image.html`: edit that file, serve `docs/`, open it at a 1200x630 viewport with scale 1, and save the screenshot over `og.png`. Keep the title and tagline short and in sentence case. Chat apps cache previews, so a changed image can take a while to show.
