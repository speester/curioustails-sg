# Rules for the daily automation that adds overseas listings

The daily automation that adds rows to the overseas Google Sheet is not on this PC, so it
cannot be edited from here. The owner pastes the block below into its instructions.

**Owner action (2 minutes):** add this to the instructions of the daily automation that adds
overseas listings, replacing any older price rule.

The sheet script (`docs/overseas-listing-freshness.md`, version 1.2.0) enforces rules 1 and 2
by itself within the hour, whatever the automation does. These rules stop bad rows at the
source, so the sheet does not have to take them out again every day.

```text
RULES FOR ADDING OVERSEAS LISTINGS (updated 2026-12-06)

1. No price, no listing. If a listing shows no price (blank, "POA", "contact",
   "price on application"), skip it. Never add a row with an empty Price.
2. Selling price ends in 88. Mark Up Price = Price + 3500, then replace the last two
   digits with 88. Example: 950 + 3500 = 4450, write 4488. 50% Price = half of the
   Mark Up Price (4488 gives 2244).
3. Do not add a listing twice. Skip a listing whose link is already in the listings tab,
   or is in the "Archive" tab with reason owner-sold, owner-gone or no-price.
4. Confirm what you see again. When a listing that is already in the sheet is still
   shown as available on its source page, set its "Check" cell to Live. When its page
   says sold, reserved, removed or not found, set its "Check" cell to Gone.
   Look again at about one seventh of the listings each day, longest-unconfirmed first
   (oldest "Last Checked" date, blanks first). Mark at most 10 listings Gone in one run;
   leave the rest for the next day.
5. If a site refuses the visit or shows a challenge page, stop for that site today.
   Do not try to get around it.
6. Never edit the columns "First Seen" and "Last Checked", or the tabs "Archive",
   "Freshness log", "Freshness settings" and "Freshness preview".
```

How the automation opens the source sites stays the owner's own arrangement and is not part
of these rules.

## How to tell the rules are followed

In the `Freshness log` tab, read the `NoPrice` and `ReAdded` columns for a week. Both near
zero means the automation follows the rules. A steady `NoPrice` count means the block was not
pasted, or is not followed.
