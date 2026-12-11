# Rules for the daily automation that adds overseas listings

The daily automation that adds rows to the overseas Google Sheet is not on this PC, so it
cannot be edited from here. The owner pastes the block below into its instructions.

**Since 1.3.0 this block is optional.** New listings have gone to a second workbook
(`PupSG Market Scans`) since about 6 December 2026, and no website reads that workbook. The
sheet script 1.3.0 can collect them itself every night (`INTAKE` in `Freshness settings`, see
`docs/overseas-listing-freshness.md`, section "New listings from the second workbook"). The
owner chose that route on 2026-12-11. Hand the block below to whoever runs the daily job only
if the job should write to the websites' tab again instead.

The sheet script enforces rules 1 and 2 by itself within the hour, whatever the job does.

```text
RULES FOR ADDING OVERSEAS LISTINGS (updated 2026-12-11)

0. Write to the workbook "PupSG Enquiries", tab "MOVED - AU Puppy Listings". The websites
   read that tab and no other. Do not write to "PupSG Market Scans".
1. No price, no listing. If a listing shows no price (blank, "POA", "contact",
   "price on application"), skip it.
2. Write prices as plain numbers, no "$" and no commas. Mark Up Price = Price + 3500,
   then replace the last two digits with 88 (950 + 3500 = 4450, write 4488). Leave
   50% Price empty: the sheet fills in the deposit and the "$".
3. Do not add a listing twice. Skip a listing whose Puppy ID or link is already in the
   listings tab or in the "Archive" tab.
4. Every day, for every listing you see again on a source site's results page that is
   already in the sheet: set its "Check" cell to Live. This is what keeps a listing on
   the websites. A Gumtree, Dogz Online or Pets4Homes listing that is not confirmed for
   7 days is removed by the sheet.
5. When a listing's page says sold, reserved, removed or not found: set its "Check" cell
   to Gone. Mark at most 10 listings Gone in one run.
6. If a site refuses the visit or shows a challenge page, stop for that site today.
   Do not try to get around it.
7. Never edit the columns "First Seen" and "Last Checked", or the tabs "Archive",
   "Freshness log", "Freshness settings" and "Freshness preview".
```

How the automation opens the source sites stays the owner's own arrangement and is not part
of these rules.

## How to tell the rules are followed

In the `Freshness log` tab, read `Rows`, `Added`, `NoPrice` and `ReAdded` for a week. With
`INTAKE` ON, `Added` is above zero on days new listings arrive. If the job writes to the
websites' tab instead, `Rows` grows on those days and some rows on unchecked sites carry a
`Last Checked` date. `NoPrice` and `ReAdded` near zero means the job follows the rules. A steady `NoPrice` count means the block was not
pasted, or is not followed.
