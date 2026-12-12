# Overseas listing freshness

Keeps dead and sold puppies off `overseas.spread.name` without anyone checking links by hand.
Plan and background: `D:\Claude Code\PLAN-overseas-listing-freshness.md`.

## What it does

1. A small script lives inside the overseas Google Sheet and runs by itself every night
   between 05:00 and 06:00 Singapore time. The PC does not need to be on.
2. It opens the listing links a script is allowed to open (Dogs For Sale Ireland and Doggo).
   A link that is sold, or gone on two nights in a row, has its rows moved to the `Archive` tab.
3. Every other row has a **shelf life**: 21 days for a link the script checks, **7 days** for a
   link on a site no script may open (Dogz Online, Gumtree, Pets4Homes; since 1.3.0). A row
   nobody has confirmed for longer than that is moved to the `Archive` tab.
4. A row that leaves the sheet leaves the overseas site and every puppy website, because they
   all read this one sheet.
5. Nothing is ever deleted outright. Every removed row sits in `Archive` with the date and the
   reason, and can be put back.
6. **Every selling price ends in 88** (since 1.2.0). `Mark Up Price` keeps its thousands and
   hundreds and ends in 88: 4,450 becomes 4,488, 7,000 becomes 7,088. `50% Price` is the
   deposit: exactly half (2,244) under `DEPOSIT` = `HALF`, half rounded down to a whole
   hundred (2,200, balance 2,288) under `ROUND`. See "The deposit".
   **No selling price is below 4,488** (`MIN_PRICE`, since 1.4.0): a listing that would sell
   for 4,188, 4,288 or 4,388 sells for 4,488. See "The minimum selling price".
   Every price shows a `$` and every birth date a date (since 1.3.0, "The $ sign").
7. **No listing without a price** (since 1.2.0). A row with no selling price moves to
   `Archive` with reason `no-price`.
8. Every hour a short pass (`tidy`) fixes prices and formats, moves out rows with no price and
   rows with a "found a loving home" picture, and acts on `Sold` / `Gone` marks.
9. With `INTAKE` on (since 1.3.0), the nightly run adds new listings from the second workbook,
   `PupSG Market Scans`. See "New listings from the second workbook".

It starts in **dry run**: it reports what it would remove and removes nothing, until you
switch it to live.

## What it will never do

- It never opens Dogz Online, Gumtree, PetsForHomes or RightPaw. Those sites block scripts or
  forbid them in `robots.txt`. Their listings are covered by the shelf life only.
- It never works around a block. If a site it may check turns it away, it stops visiting that
  site for the night, and emails you if that happens three nights running.
- By itself it never removes more than 60 rows, or a quarter of the sheet, in one night.
  Rows you marked `Sold` or `Gone` go on top of that, at most 10 a night. Anything above
  those limits waits for the next night.
- It never removes a row that holds a formula filling a whole column (an `ARRAYFORMULA`, for
  example), because that would blank the column for every listing. Install tells you if there
  is one.
- It never deletes a row by position alone. Just before each delete it reads the row again
  and checks it is still the same puppy and link. If rows were inserted, deleted or sorted
  meanwhile, it stops and tries again the next night.
- It never overrules you. A listing you marked `Live` is safe from the checker for 21 days,
  even if the script reads the page as sold or gone.
- The price rules never open a web page, and never type a number over a formula.
- If not one row has a readable selling price (a renamed or broken `Mark Up Price` column), it
  removes no row for having no price and emails you instead.

## Install (once, about 5 minutes)

The sheet's Apps Script editor already holds two other scripts, `PupSG Webhook.gs` and
`MonitorFeeder.gs` (seen 2026-12-07). They belong to the enquiry system and are live.
**Never delete, rename or edit them.** This script goes in as a third file beside them and
is built not to disturb them (see "Sharing the editor with the other scripts" below).

Do steps 3 to 5 in one sitting. From the moment you save the new file until you click Allow,
Google wants fresh permission for the whole editor, and the lead feed may pause. It remembers
its place and catches up by itself once you have clicked Allow.

1. Open the overseas Google Sheet: the one with the tab whose first row reads `Puppy ID`,
   `Breed` … `Listing URL`. In the menu choose **Extensions → Apps Script**. A code editor
   opens in a new browser tab.
2. In the editor click **+** next to "Files", choose **Script**, and name it `freshness`. A
   new file opens holding a sample `function myFunction() { }`. Select everything in that new
   file and delete it. Touch nothing in the other files.
   (If the editor ever holds nothing but the sample `myFunction`, delete that and paste there.)
3. Open `scripts/overseas-freshness/paste/overseas-freshness.gs`, copy all of it, paste it into
   the `freshness` file and press **Ctrl+S** to save.
4. In the toolbar, open the function list (next to "Debug"), choose **install**, press **Run**.
5. Google asks for permission. Click **Review permissions**, choose your Google account, and
   read what it asks for:
   - see, edit, create and delete your Google Sheets spreadsheets. Google words it this
     broadly because the lead feed in the same editor writes to a second spreadsheet, and
     permission is given to the editor as a whole; the editor already has it. This script
     itself only ever touches the sheet it lives in,
   - connect to an external service (to read the listing pages),
   - send email as you (the weekly summary goes to your own address),
   - run when you are not there (the nightly timer),
   - and it may also list seeing your email address and showing a menu in the sheet.

   If Google shows tick boxes, tick them all: the scripts need each one. Because this is your
   own script and not a published app, Google first shows "Google hasn't verified this app".
   Click **Advanced**, then **Go to … (unsafe)**, then **Allow**. Only you can click these;
   Claude must not.
6. The result appears in the "Execution log" at the bottom of the editor and in the
   `Freshness log` tab. Read the line that starts `Listings tab:`. It names the tab the
   script works on and how many rows it has. **That must be your overseas listings tab.** If it
   names another tab, see "If the script is on the wrong tab" below. Then send the session the
   whole log.
7. Reload the sheet once. The **Listing freshness** menu appears after a reload.

If you would rather not continue at step 5, delete the `freshness` file and save. The other
scripts then need only the permission they already had.

**Two messages install can stop with. In both cases nothing was changed.**

- "No tab has a "Listing URL" heading in row 1": this is not the overseas listings
  spreadsheet, or the headings are not in row 1. Delete the `freshness` file here, open the
  right spreadsheet and start again.
- "already has a tab named …": the spreadsheet has a tab of its own with a name this script
  needs (`Archive`, for example). Rename your tab and run `install` again.

A third message is possible: "You do not have permission to call UrlFetchApp.fetch" (or
"MailApp.sendEmail"). It means the editor has a fixed permission list that does not include
reading web pages or sending email. Install has by then added its columns and tabs, which is
harmless. Send the message to a Claude session; do not change the list yourself.

Running `install` again is safe. It adds whatever is missing and never resets a setting, a
date or the archive. Only one person should ever run `install`: a second Google account
running it would add a second set of timers.

**Updating later.** Open the `freshness` file, select all, paste the new version over it,
save, and run `install` once. Never paste into another file.

### If the script is on the wrong tab

The workbook has more than one tab with a `Listing URL` heading (`Petshop Listings` is one,
seen 2026-12-09). The script picks the tab with the most rows that link to an overseas site
it knows. The install report lists every such tab with its count, for example
`"Petshop Listings" 0, "Overseas" 713`, and names the tab it is set to work on. A count can be
lower than the tab's row count: a row whose link is on a site the script does not know is
still handled, it is only not counted here.

- **The script is on a tab with no overseas listing at all, and nothing has been archived
  yet** (what version 1.1.2 did on 2026-12-09): run `install` again. It moves by itself to the
  tab that holds overseas listings and says so in the report.
- **Any other case**: the script never leaves its tab by itself, because the fuller tab could
  be a backup copy. The report says `"…" has more such rows`. Open the tab that holds the
  overseas listings in the sheet, then in the menu bar choose **Listing freshness → Use this
  tab for the listings**. A question names the tab you are on, the tab the script leaves and
  the current mode. Answer Yes. (The menu appears after the sheet is reloaded.)

Either way the move does the same things:

- It takes `First Seen`, `Last Checked` and `Check` off the old tab, but only when they are
  plainly its own: the last three columns, in that order, holding nothing but dates and an
  empty `Check`. Otherwise all three stay, and the report says which cell or what stopped it.
  The old tab can end up three empty columns narrower at its right edge; no data is involved.
- It adds the three columns to the new tab and dates the rows there as at a fresh install.
- It forgets what it remembered about the old tab's links and clears the preview.
- Your settings and every row already in `Archive` are kept. An `Archive` that holds no row
  yet is made again so its headings match the new tab.

Clearing `LIVE_TAB_ID` by hand also makes `install` choose again, but then the script no
longer knows which tab it was on, so it cannot clean that tab; use `install` or the menu
instead.

Never move or rename tabs to steer the script. Other systems read this workbook (the lead
feed, the site's data feed), and how each of them finds its tab has not been checked.

## What install adds to the sheet

| Added | What it is for |
|---|---|
| Column `First Seen` | The day the row entered the sheet. Rows already there at install get a date by puppy age: 16 weeks and older have 7 days left, 12 to 16 weeks have 14, the rest the full 21. |
| Column `Last Checked` | The last day someone or something confirmed the listing is still up. |
| Column `Check` | Your dropdown: `Live`, `Sold`, `Gone`. See below. |
| Tab `Archive` | Every removed row, with `Archived On` and `Reason`. |
| Tab `Freshness settings` | The switch and the numbers. See below. |
| Tab `Freshness log` | One line per night: what was checked, what was removed, `PriceFixed` and `NoPrice`. The hourly pass adds a `TIDY` line only when it changed something. |
| Tab `Freshness preview` | In dry run: every row that would be removed, then the first five prices that would change. When live: rows waiting for the nightly limit. |
| Hidden tab `_freshness_state` | The script's memory of each link. Leave it alone. |
| Menu **Listing freshness** | Run the check now, email the summary, test the sites, install or repair, "Use this tab for the listings" (see "If the script is on the wrong tab") and "Tidy prices now". |
| Timer `tidy` | Every hour: prices, rows with no price, `Sold` / `Gone` marks. |

If the three new columns show up on the cards at `overseas.spread.name`, hide them in
SpreadSimple's column settings.

## The `Check` dropdown

Use it at the moment you already look at a listing, for example when a buyer asks about it.

| You pick | What happens |
|---|---|
| `Live` | Today's date goes into `Last Checked` for every row that shares that listing link, and the cell clears itself. The shelf life starts again (21 days, or 7 on a site no script may open). It also overrules the script: for those 21 days the checker cannot archive that listing, whatever it reads on the page. |
| `Sold` | That one row moves to `Archive` at once. Other puppies on the same listing page stay. |
| `Gone` | Same as `Sold`, with reason `owner-gone`. Use it when the page is dead. It is per row too: on a dead litter page, mark each row. |

In dry run, `Sold` and `Gone` stay in the cell and take effect when you switch to live.

**If the script is wrong about a listing** (for example an ad titled "2 sold, 3 left" is read
as sold), pick `Live` on one of its rows. That is the remedy, and it lasts 21 days.

**More than 10 `Sold` or `Gone` marks in one edit** (a fill-down, a paste) look like a slip.
Nothing is removed and you get a message. If you meant it, mark 10 or fewer at a time. Marks
that are still there at night are archived by the nightly run, 10 a night.

## Prices and listings without a price

Owner decisions of 2026-12-06. Both rules act only when `MODE` is `LIVE`; in dry run they are
counted in the log (`PriceFixed`, `NoPrice`) and listed in `Freshness preview`.

**Prices end in 88.** The selling price is `Mark Up Price`. The script keeps its thousands and
hundreds and sets the last two digits to 88: 4,450 → 4,488, 4,300 → 4,388, 7,000 → 7,088,
4,490 → 4,488. A price moves up by at most 88 and down by at most 11. `50% Price` becomes
exactly half (4,488 → 2,244). `Price` (the source price) is never changed. The markup (source
price + 3,500) stays as it is; the 88 ending is applied after it.

- A typed price is rewritten in its own cell. Text like `$4,450` is read as 4,450.
- A price that is a formula in its row (for example `=F2+3500`) is not replaced: it is wrapped,
  `=IFERROR(FLOOR((F2+3500),100)+88,"")`, so it keeps following the source price. A `50% Price`
  formula is left alone; it follows the price by itself.
- A column filled by **one formula** (an `ARRAYFORMULA`, in the header or in a row) cannot be
  changed cell by cell. The script leaves it, and install and the log say so. Change that one
  formula yourself: wrap its inner part as `FLOOR(<old>,100)+88`, for example
  `=ARRAYFORMULA(IF(F2:F="",,FLOOR(F2:F+3500,100)+88))`.
- A selling price below 1,000 is taken for a typing slip: it is kept as typed and named in the
  weekly email. It is not lifted to `MIN_PRICE` either.
- **To keep a special price** that must not end in 88, set `PRICE_88` to `OFF`. That switches
  the rule off for every row.

**No price, no listing.** A row whose `Mark Up Price` holds no number above zero, and whose
`Price` is empty too, moves to `Archive` with reason `no-price` and leaves every site.

- On 2026-12-06 that was 456 of 720 rows (450 from Dogz Online). With `NO_PRICE` = `ALL` they
  all go on the first live night; they are outside the 60-a-night limit, which still protects
  every other reason. If the night's time runs out, the rest go the next hour.
- A row with a source `Price` but an empty `Mark Up Price` stays (the script never invents a
  selling price). The weekly email lists them by `Puppy ID`; type their selling price.
- If the daily intake adds a price-less listing again, it is archived again within the hour,
  counted in `ReAdded`, and the weekly email says how many came back. A steady number means the
  intake's rules (`docs/overseas-intake-rules.md`) were not pasted or not followed.

### The minimum selling price

Owner decision of 2026-12-12: "min price for overseas import, $4488, even if the real price is
$4188, $4288". `MIN_PRICE` (shipped as 4,488) is the lowest selling price any row may have.

- With `PRICE_88` `ON` the selling price is the 88 price, lifted to `MIN_PRICE` when it is
  lower: 4,150 → 4,188 → 4,488; 4,450 → 4,488; 4,588 stays 4,588.
- With `PRICE_88` `OFF` only the minimum applies: 4,100 → 4,488; 4,600 stays 4,600.
- `50% Price` follows `DEPOSIT` on the lifted price: 2,244 under `HALF`, 2,200 (balance 2,288)
  under `ROUND`. The breed websites apply the same floor on their side (4,488, deposit 2,200,
  balance 2,288), and so does the Curious Tails import (`MIN_PRICE_SGD`).
- New listings from the second workbook come in at the minimum too.
- A per-row price formula is wrapped with the minimum:
  `=IFERROR(MAX(4488,FLOOR((F2+3500),100)+88),"")` (under `PRICE_88` `OFF`:
  `=IFERROR(MAX(4488,(F2+3500)),"")`). A formula wrapped by 1.2.0 or 1.3.0
  (`=IFERROR(FLOOR((F2+3500),100)+88,"")`) is re-wrapped into the new form, never wrapped twice.
  A deposit formula (`=J2/2`) follows the new price by itself.
- A price column filled by **one formula** is still left alone; the log says prices under the
  minimum were left too. In an `ARRAYFORMULA` use `IF`, not `MAX` (which would take the
  largest of the whole column):
  `=ARRAYFORMULA(IF(F2:F="",,IF(FLOOR(F2:F+3500,100)+88<4488,4488,FLOOR(F2:F+3500,100)+88)))`.
- `0` switches the minimum off (1.3.0 behaviour). A value that is not a whole number from 0 to
  20,000 falls back to 4,488 and the log says so.
- `PRICE_MIN` (1,000, the typing-slip threshold) is a different thing and is unchanged.

## Version 1.4.0 (2026-12-12)

Adds `MIN_PRICE` (see "The minimum selling price"). To update: paste
`scripts/overseas-freshness/paste/overseas-freshness.gs` over the `freshness` file as for
1.3.0 (its first line reads `// Overseas listing freshness, version 1.4.0.`), then run
`install`. Install adds `MIN_PRICE` = 4488 and changes no value you have set. In `LIVE` the
next hourly tidy lifts every selling price under 4,488 and sets its deposit; in dry run they
are counted in `PriceFixed` and listed in `Freshness preview`. The install line, the log and
the weekly email name `MIN_PRICE`.

## Version 1.3.0 (2026-12-11)

### Update from 1.2.0 (about 3 minutes)

1. Open the overseas sheet (`PupSG Enquiries`), then **Extensions > Apps Script**.
2. Open the file named `freshness`. Select everything in it and delete it.
3. Paste all of `scripts/overseas-freshness/paste/overseas-freshness.gs`. Its first line reads
   `// Overseas listing freshness, version 1.3.0.`
4. Save. In the function list choose `install` and press **Run**. If Google asks for access
   again, approve it (only you can).
5. Send the Execution log (or the last line of the `Freshness log` tab).

### What 1.3.0 does on the day you install it

- Install adds the new settings (`DEPOSIT` = `HALF`, `SOLD_PICTURE` = `ON`,
  `SHELF_DAYS_UNCHECKED` = 7, `INTAKE` = `OFF`, ...) and changes no value you have set.
- It writes `RULES_START` = tomorrow. Until then the sold-picture rule and the short shelf life
  remove nothing: the rows they will remove are listed in `Freshness preview` with the status
  "leaves from ...", and the install line in `Freshness log` says how many.
- Between pasting 1.3.0 and running install, the old triggers already run the new code, but
  the new rules still remove nothing: the log says they "wait for install". A `RULES_START`
  that is not a date ("tomorrow") holds them too, with a note in the log.
- Within the hour every price gets its `$` and every birth date shown as a number gets a date
  format. No value changes.
- Deposits stay exactly half until you set `DEPOSIT` to `ROUND`.
- From the next night: rows with a sold picture leave (all of them, outside the nightly limit);
  rows on unchecked sites older than 7 days leave, at most 60 or a quarter of the sheet a night.
  The hourly tidy removes sold-picture rows only after that first nightly run, so the first
  removals always come with the nightly log line and email.

### The $ sign

A price is a typed number; the `$` is only the cell's number format (`"$"#,##0`). Rows written
with no format show `7088` on the overseas site instead of `$7,088`. Every hour the script gives
`Price`, `Mark Up Price` and `50% Price` that format wherever a number shows no currency sign,
and gives `Date of Birth` the format `yyyy-mm-dd` where it shows a bare number such as `46279`.

- A value is never changed for a format. A cell that already shows a currency (`€`, `£`) keeps
  its format.
- A price held as text (`'7088`) is rewritten as the number 7088 first, so it can take the `$`.
- `Price` is the source price. Irish source prices are in euros; they get a `$` like the rest.
- The log column `Formatted` counts the cells formatted in that run.

### The deposit

`DEPOSIT` chooses what goes into `50% Price` (the heading stays: 12 sites read it by name).

| `DEPOSIT` | Deposit | Example, selling price 4,488 | Example, 4,588 |
|---|---|---|---|
| `HALF` (shipped) | exactly half | 2,244, balance 2,244 | 2,294, balance 2,294 |
| `ROUND` | half, rounded **down** to a whole hundred (owner, 2026-12-11) | 2,200, balance 2,288 | 2,200, balance 2,388 |

With `ROUND` the deposit is always a round hundred and the balance always ends in 88.
**Set `ROUND` only after the websites stop saying "50% deposit"**: until then every card prints
"50% deposit to reserve" in front of this number.

- A typed deposit is rewritten within the hour.
- A deposit that is a formula in its row (`=J2/2`) is wrapped under `ROUND`:
  `=IFERROR(FLOOR((J2/2),100),"")`. Under `HALF` it is left alone. Switching back from `ROUND`
  to `HALF` leaves a wrapped formula wrapped: unwrap it by hand.
- A wrapped formula that still gives another deposit (it rounds some other way first, such as
  `ROUND(J2/2,-2)`) is reported in the log every night: change it by hand.
- A deposit column filled by one formula (an `ARRAYFORMULA`) cannot be changed cell by cell.
  The log says so. Change that formula yourself:
  `=ARRAYFORMULA(IF(J2:J="",,FLOOR(J2:J/2,100)))`.

### Sold pictures

When a listing sells, its `Image URL` is replaced by a "FOUND A LOVING HOME" picture. Every
such picture's address contains `/au_puppy_sold/` (`SOLD_PICTURE_MARK`). With `SOLD_PICTURE` =
`ON`, a row with that picture moves to `Archive` with reason `sold-picture`, within the hour,
outside the nightly limit. No web page is opened for it.

If more than half the rows match the mark, that looks like a mark typed wrong: no row is
removed for its picture and you get one email, "too many rows look sold". Set `SOLD_PICTURE`
to `OFF`, or clear `SOLD_PICTURE_MARK`, to switch the rule off.

### Two clocks

| Listing link | Shelf life |
|---|---|
| Dogs For Sale Ireland, Doggo (the script opens the link every night) | `SHELF_DAYS`, 21 days |
| Dogz Online, Gumtree, Pets4Homes, RightPaw, any other site, no link | `SHELF_DAYS_UNCHECKED`, 7 days |

The clock runs from `First Seen`, or from `Last Checked` when that is later. Picking `Live` in
a row's `Check` cell stamps today in `Last Checked`, so the row gets its whole shelf life again.
The script never opens the sites in the second row; what keeps their listings honest is the
sold picture, the 7-day clock and your `Gone` mark.

### New listings from the second workbook

Since about 6 December 2026 new listings arrive in `PupSG Market Scans`, tab
`AU Puppy Listings`, and no website reads that workbook. With `INTAKE` on, the nightly run
reads that tab (it never writes to it) and adds to the listings tab every listing that:

- has a `Puppy ID` that is not in the listings tab or in `Archive` (a row with no `Puppy ID`
  is matched by its link);
- has a link, and that link was not archived as sold or gone;
- has a `Mark Up Price` of at least 1,000;
- has no "found a loving home" picture.

Each added row gets the selling price ending in 88, the deposit of the `DEPOSIT` rule, the `$`
and `First Seen` = that night. At most `INTAKE_MAX` (40) a night, the first ones in that tab's
order. The log column `Added` counts them.

| `INTAKE` | What happens |
|---|---|
| `OFF` (shipped) | The second workbook is not opened. |
| `PREVIEW` | The listings that would be added are listed in `Freshness preview` as `would-add`. Nothing is added. |
| `ON` | They are added (in `LIVE` mode; in `DRY-RUN` they are only listed). |

To switch it on: type the second workbook's link into `INTAKE_WORKBOOK` and `PREVIEW` into
`INTAKE`. The next morning read `Freshness preview`; if the list looks right, set `ON`. If the
workbook or its tab cannot be read, the nightly log line says why and the run carries on; after
three such nights you get one email.

## Settings (`Freshness settings` tab)

| Setting | Value | Meaning |
|---|---|---|
| `MODE` | `DRY-RUN` | Report only. Nothing is removed. |
| | `LIVE` | Dead, sold and expired rows move to `Archive`. |
| | `OFF` | The script does nothing and sends nothing. |
| `SHELF_DAYS` | `21` | Days a row may stay with nobody confirming it (7 to 90). |
| `DAILY_BUDGET` | `60` | Links checked per night, longest-unchecked first. With more links than this it becomes a rotation: 60 a night covers 420 links a week. |
| `BACKLOG` | `STAGGER` | How rows already there at install were dated. Read once, at install. |
| `PRICE_88` | `ON` | Every selling price ends in 88 and `50% Price` is set by `DEPOSIT`. |
| | `OFF` | Prices are left as typed (except a price under `MIN_PRICE`). |
| `MIN_PRICE` | `4488` | No selling price is below this; `50% Price` follows `DEPOSIT`. `0` = no minimum (0 to 20,000). |
| `NO_PRICE` | `ALL` | Every row with no selling price moves to `Archive` (owner decision, 2026-12-06). |
| | `NEW` | Only rows added after install; rows already there stay. |
| | `OFF` | Rows with no price stay. |
| `DEPOSIT` | `HALF` | `50% Price` is exactly half the selling price. |
| | `ROUND` | Half, rounded down to a whole hundred; the balance ends in 88. |
| `SOLD_PICTURE` | `ON` | A row with a "found a loving home" picture moves to `Archive`. `OFF` keeps it. |
| `SOLD_PICTURE_MARK` | `/au_puppy_sold/` | What such a picture's address contains. Empty switches the rule off. |
| `SHELF_DAYS_UNCHECKED` | `7` | Shelf life on sites no script may open (3 to 90). |
| `INTAKE` | `OFF` | `OFF`, `PREVIEW` or `ON`: see "New listings from the second workbook". |
| `INTAKE_WORKBOOK` | | The second workbook's link. Typed by you; never in code or a document. |
| `INTAKE_TAB` | `AU Puppy Listings` | Its tab that holds new listings. |
| `INTAKE_MAX` | `40` | Listings added per night (1 to 200). |
| `LIVE_TAB_ID`, `SEEDED_ON`, `RULES_START` | | Filled in by the script. Leave them. To change the tab use the menu, not `LIVE_TAB_ID`. |

A value the script cannot read falls back to the safe choice, and the nightly log line says so.

## Going live

1. The morning after install you get an email, "first night's result". The same list is in
   the `Freshness preview` tab. Open three of the listed links by hand and see that the script
   is right.
2. A dead link needs two nights before it is listed, so look again on the second morning.
3. In `Freshness settings`, change `MODE` to `LIVE`.
4. Within the hour the `tidy` pass sets the prices to end in 88 and moves the rows with no
   price to `Archive`. The sites pick the change up at their next sync.

## Emails you may get

| Subject | When | What to do |
|---|---|---|
| first night's result | Once, after the first run | Read it; it is the dry-run list. |
| weekly summary | Mondays, 08:00 to 09:00 | Nothing, unless a number looks wrong. |
| … has refused the check 3 nights running | A checkable site blocks the script | Nothing. Its rows now rely on the shelf life. |
| too many rows look sold | More than half the rows match `SOLD_PICTURE_MARK` | Check that setting; nothing was removed for it. |
| new listings could not be read, 3 nights running | `INTAKE` is on and the second workbook or its tab cannot be read | Check `INTAKE_WORKBOOK` and `INTAKE_TAB`, or set `INTAKE` to `OFF`. |
| … looks down, 3 nights running | Most live links on one site vanished together | Open one or two by hand. Mark them `Gone` if they are. |
| more removals than the nightly limit | More dead or sold links than the limit at once, or (from a month after install) any row held back by the limit | Glance at `Freshness preview`. If it looks wrong, set `MODE` to `DRY-RUN`. |
| … rows were marked Sold or Gone at once | Over 10 marks in one edit | If it was a slip, clear those cells. Nothing was removed. |
| … rows are marked Sold or Gone | Over 10 marks waiting at night | 10 were archived. If it was a slip, clear the rest and restore those 10 from `Archive`. |
| no row has a readable price | Not one row has a number in `Mark Up Price` | Check that row 1 still says `Mark Up Price` above the selling prices. Nothing was removed for having no price. |
| the nightly check failed | The script hit an error | Send the message to a Claude session. Look for today's date in the `Archive` tab to see whether any row moved before it stopped. |

## Put an archived row back

1. Open the `Archive` tab and find the row (search for its `Puppy ID`).
2. Copy the cells from `Puppy ID` to `Origin` and paste them into the first empty row of the
   listings tab. Leave `First Seen` empty; the script fills it in that night.
3. Pick `Live` in its `Check` cell if you have just seen the listing yourself. For a row the
   script archived as `source-sold` or `source-gone` this matters: without `Live` the checker
   looks at the page again and archives the row again.

Cells that were formulas in the original row come back as plain values. If a column in the
listings tab is filled by one formula, do not paste into that column; let the formula fill it.

## Switch it off, or remove it

- **Off for now:** set `MODE` to `OFF`. Nothing runs, nothing is sent. Set it back to resume.
- **Remove completely:** in the Apps Script editor open **Triggers** (the clock icon) and
  delete only the four whose function is `nightly`, `weeklyEmail`, `onCheckEdit` or `tidy`. Leave
  `feedMonitor` and anything else: those belong to the enquiry system. Then delete only the
  `freshness` file. In the sheet, delete the five tabs and the three columns. The `Archive`
  tab is your only record of removed rows; keep it if you want it.

## Sharing the editor with the other scripts

All files in one Apps Script editor run as one program: they share names, permissions,
timers and locks. This is what the script does about each, and a test pins every line.

| Shared thing | Risk | What this script does |
|---|---|---|
| Permissions | A line that limits a script to "this spreadsheet only" applies to every file. The lead feed opens a second spreadsheet and would stop working. | Carries no such line. |
| Names | Two files defining the same name: the later one silently replaces the earlier. | Defines none of the names the other two files use. |
| Timers | Removing "all" timers would stop the lead feed. | Only ever removes its own four. |
| Lock | The lead feed takes the editor-wide lock every minute. A nightly run holding it for minutes would delay lead alerts. | Uses a separate lock (the document lock). |
| Tabs | A tab of yours named `Archive` would be filled with puppy rows. | Install refuses and changes nothing. |

What it cannot rule out, and what you would see:

- **Google's daily running-time allowance** is shared by every timer in the editor (90 minutes
  a day on a free Google account). The lead feed runs 1,440 times a day; this script adds
  about two to five minutes a night, and a few seconds an hour for the `tidy` pass. If the allowance ran out, Google would email you
  "Service using too much computer time for one day" and both would pause until the next
  day. If that email ever arrives, set `MODE` to `OFF` and tell a Claude session.
- **The `onEdit` in `PupSG Webhook.gs` is not limited to one tab.** When a person types into
  column D of any tab, it writes today's date into column A and the time into column B of
  that row. In the listings tab column D is `Date of Birth` (row 1 as the owner pasted it on
  2026-12-07), so a date of birth corrected by hand would overwrite that row's `Puppy ID`
  and `Breed`.
  This was there before this script and is not caused by it. Changes made by a script or an
  automation do not set it off, so nothing this script writes can. The fix is one line in
  that file (leave at once unless the tab is the enquiry tab) and needs the owner's say-so,
  because that file belongs to the enquiry system.

If a third script is ever added to the editor, add its top-level names to
`OTHER_SCRIPT_NAMES` in `tests/sheet.test.mjs` and run the tests before pasting anything.

## Two things to watch with the daily intake

The automation that adds new listings every day was built before these columns existed.

- **New rows.** After its next run, check that the rows it added sit in the right columns.
  The script gives them a `First Seen` date that night.
- **Rows that come back.** If the intake adds a listing again after it was archived, the row
  starts a fresh 21 days. For a row that simply expired this is correct: the intake has just
  seen it. For a row you marked `Sold` it is not, and the weekly email lists those listing
  pages. The fix belongs in the intake's instructions, and needs care on litter pages, where
  one sold puppy shares its link with unsold ones: "do not add a puppy again if the `Archive`
  tab has it with reason `owner-sold` or `owner-gone`". The nightly log counts re-added rows
  in the `ReAdded` column.

The strongest improvement available is also one line in the intake's instructions: "when a
listing already in the sheet is still on its source site, set its `Check` cell to `Live`".
Rows it keeps seeing then never expire, and rows it stops seeing leave after their shelf life (21 or 7 days).

The paste-ready rules for the intake (no price no listing, the 88 ending, no re-adding,
confirm what it sees) are in `docs/overseas-intake-rules.md` (2026-12-06).

## Limits you should know

- The script cannot tell that one puppy of a litter is sold while the litter page is still up.
  Mark that row `Sold` yourself.
- A listing on a blocked site can be dead for up to 7 days (21 before 1.3.0) before it leaves, unless someone
  marks it. That is the price of not checking those sites.
- An Irish ad counts as sold when the word "sold" stands alone in its title or web address,
  the same rule the imports pipeline uses. An ad titled "2 sold, 3 left" is read as sold.
  Pick `Live` to overrule it.
- What a removed Doggo listing looks like was not observed (both samples were live). The
  script treats HTTP 404 or 410, a "not found" title and a redirect to the home page as gone.
- A link that now redirects to a different page of the same site is neither confirmed nor
  struck: the script cannot tell. That row relies on its shelf life.
- If something that is not a date is typed into `Last Checked`, the row is kept and the
  nightly log and weekly email say so, until the cell is corrected or cleared.
- A site that answers with server errors three times in a row is left alone for the night.
- The check must finish inside Google's six-minute limit. It stops looking at pages after
  about three and a half minutes and stops archiving at about five and a third; whatever is
  left goes first the next night.
- Values copied to `Archive` are re-read by Sheets as it would read typed text. A code with
  a leading zero could lose the zero there.
- A column with an empty header is not copied to `Archive`. Give every column a header.

## For developers

**Headings: the sheet and the feed spell them differently.** Row 1 of the listings tab reads
`Puppy ID`, `Breed`, `Age`, `Date of Birth`, `Gender`, `Price`, `Image URL`, `Listing URL`,
`Website`, `Mark Up Price`, `50% Price`, `Notes`, `Button`, `Origin`. The site's public feed
gives the same columns as `PuppyID-`, `DateofBirth-`, `ListingURL-`, `MarkUpPrice-`,
`50%Price-` and so on (spaces removed, a dash added). Code that reads the feed
(`scripts/sync-overseas.mjs`, `report.mjs`) sees the second spelling; code inside the sheet
sees the first. Version 1.1.0 was written against the feed spelling and would not have found
the listings tab. Since 1.1.2 every heading is matched loosely, ignoring capitals, spaces and
punctuation (`headKey_` in `Main.gs`): look a column up with `colMap_(headers)[COL.X]` or
`colMap_(headers)[headKey_('Mark Up Price')]`, never by exact text. The tests run on the
sheet's real row 1 (`HEADERS` in `tests/fake-apps-script.mjs`). How the feed will name the
three new columns is an inference (`FirstSeen-`, `LastChecked-`, `Check-`); `report.mjs`
matches loosely too, so a different spelling still works.

**Which tab is the listings tab.** The first real install (1.1.2, 2026-12-09) landed on the
wrong tab: the workbook has a second tab with a `Listing URL` heading, `Petshop Listings`
(109 rows), to the left of the overseas listings, and the script took the leftmost. It added
its three columns there and dated 109 rows; it was in dry run, so nothing was removed. Since
1.1.3 the tab is chosen by content: the count of rows whose link is on a known overseas site
(`CHECK_HOSTS` plus `NEVER_FETCH_HOSTS`; `overseasRows_`, `findLiveTab_`). `chooseLiveTab_`
holds the rules for changing tab: by itself only off a tab with zero such rows and an empty
`Archive`, otherwise only on the owner's menu pick (`useThisTab`). `changeTab_` does the move
and `removeOwnColumns_` decides whether the three columns on the old tab are the script's to
delete. A heading or a position is never enough to identify a tab in a workbook the script
shares; ask the owner for the list of tabs, not only for row 1 of one. Known gaps, from the
review of 1.1.3: what `deleteColumns` does on a protected, filtered or table-backed tab is
not documented by Google (a failure is caught and reported, and the move completes); a move
made after the first nightly run sends no "first night" email for the new tab; an owner who
deliberately picks a tab with no known overseas link is moved off it by the next `install`
while the `Archive` is empty.

| Path | What |
|---|---|
| `scripts/overseas-freshness/gas/Core.gs` | Every decision. Pure functions, no Apps Script APIs. |
| `scripts/overseas-freshness/gas/Main.gs` | Sheet, network, triggers, email. Calls Core. |
| `scripts/overseas-freshness/paste/overseas-freshness.gs` | Built file the owner pastes. Generated; do not edit. |
| `scripts/overseas-freshness/tests/` | `node --test`. `fake-apps-script.mjs` is a strict in-memory sheet. |
| `scripts/overseas-freshness/report.mjs` | Read-only check of the live feed. |

```powershell
npm run test:overseas-freshness
```

```powershell
npm run build:overseas-freshness
```

```powershell
npm run overseas:freshness -- --shelf-days 21
```

The report prints counts only and exits 0 when every row in the feed is within the rules:
dated, inside the shelf life, every selling price ending in 88 and no row without a selling
price. It exits 1 before the script is installed, because no row has a `First Seen` date yet.
With `NO_PRICE` set to `NEW` or `OFF`, add `--allow-no-price` so rows without a price are
still counted but no longer fail the check.

**Prices (1.2.0).** The rules are in `Core.gs` (`readPrice`, `priceTo88`, `priceAction`,
`noPriceApplies`, `pricesUnreadable`, `wrapFormula88`); `Main.gs` only finds out how
`Mark Up Price` and `50% Price` are filled (`priceColumn_`) and records the writes
(`pricePass_`, `setPrice_`). Price cells are written one cell at a time, never as a column, so
no formula elsewhere in the column is flattened. `tidy()` must stay free of web requests and
of shelf-life decisions; the tests pin both.

**1.4.0.** `Core.gs`: `MIN_PRICE` in `FRESHNESS_DEFAULTS` and `readSettings`, `wantedPrice`
(used by `priceAction` and `intakeCandidates`), `wrapFormula88(formula, minPrice)` (recognises
the 1.2.0 wrap and re-wraps it), `wrapFormulaMin` (`PRICE_88` `OFF`). `Main.gs`: the
`MIN_PRICE` setting row, `heldWords_` / `minPriceWords_` for the notes, install line and weekly
email. Tests: `tests/minprice-140.test.mjs`. `report.mjs` does not check the minimum yet.

**1.3.0.** `Core.gs`: `depositFor`, `wrapDepositFormula`, `needsMoneyFormat`,
`needsDateFormat`, `isSoldPicture`, `soldPicturesUnsafe`, `shelfDaysFor`, `rulesActive`,
`intakeCandidates`. `Main.gs`: `formatPass_` (one `setNumberFormats` call per column, values
never written), the deposit switch in `pricePass_`, `newRules_` (sold pictures and
`RULES_START`), `pendingNewRules_` (install report), `intakePass_` (opens the second workbook
by `INTAKE_WORKBOOK`, reads only). Tests: `tests/core-130.test.mjs`, `tests/sheet-130.test.mjs`.
`report.mjs` adds four counts: prices shown without `$` (from the feed's `formattedValue`),
deposits that break the rule (`--deposit round|half`, default `round`; use `half` while the
sheet's `DEPOSIT` is `HALF`), rows with a sold picture, and rows on unchecked sites older than
`--unchecked-days` (default 7).

After any change to `gas/*.gs`: run the tests, run the build, commit the built file, and have
the owner paste it over the contents of the `freshness` file only (never another file in the
editor). Their settings, dates and archive live in the sheet and are not touched by a re-paste.

**Adding a site the script may check** needs that site's permission or an open `robots.txt`,
checked by hand first. Then add the host to `CHECK_HOSTS` in `Core.gs`, remove it from
`NEVER_FETCH_HOSTS`, add samples of its live, sold and removed pages to the tests, rebuild.
A host on both lists is never fetched.
