# Overseas listing freshness

Keeps dead and sold puppies off `overseas.spread.name` without anyone checking links by hand.
Plan and background: `D:\Claude Code\PLAN-overseas-listing-freshness.md`.

## What it does

1. A small script lives inside the overseas Google Sheet and runs by itself every night
   between 05:00 and 06:00 Singapore time. The PC does not need to be on.
2. It opens the listing links a script is allowed to open (Dogs For Sale Ireland and Doggo).
   A link that is sold, or gone on two nights in a row, has its rows moved to the `Archive` tab.
3. Every other row has a **shelf life of 21 days**. A row nobody has confirmed for longer than
   that is moved to the `Archive` tab.
4. A row that leaves the sheet leaves the overseas site and every puppy website, because they
   all read this one sheet.
5. Nothing is ever deleted outright. Every removed row sits in `Archive` with the date and the
   reason, and can be put back.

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

## Install (once, about 5 minutes)

1. Open the overseas Google Sheet. In the menu choose **Extensions → Apps Script**. A code
   editor opens in a new browser tab.
2. Look at the editor before you paste:
   - If it only holds the sample `function myFunction() { }`, select it all and delete it.
   - If it already holds other code, **do not delete it**. Click **+** next to "Files",
     choose **Script**, name it `freshness`, and paste into that new file. Then tell the Claude
     session, because two scripts in one sheet can clash.
3. Open `scripts/overseas-freshness/paste/overseas-freshness.gs`, copy all of it, paste it into
   the editor and press **Ctrl+S** to save.
4. In the toolbar, open the function list (next to "Debug"), choose **install**, press **Run**.
5. Google asks for permission. Click **Review permissions**, choose your Google account, and
   read what it asks for:
   - see and edit **this spreadsheet only**,
   - connect to an external service (to read the listing pages),
   - send email as you (the weekly summary goes to your own address),
   - run when you are not there (the nightly timer),
   - and it may also list seeing your email address and showing a menu in the sheet.

   If Google shows tick boxes, tick them all: the script needs each one. Because this is your
   own script and not a published app, Google first shows "Google hasn't verified this app".
   Click **Advanced**, then **Go to … (unsafe)**, then **Allow**. Only you can click these;
   Claude must not.
6. The result appears in the "Execution log" at the bottom of the editor and in the
   `Freshness log` tab. Send the session the lines under "Self-test".
7. Reload the sheet once. The **Listing freshness** menu appears after a reload.

Running `install` again is safe. It adds whatever is missing and never resets a setting, a
date or the archive. Only one person should ever run `install`: a second Google account
running it would add a second set of timers.

## What install adds to the sheet

| Added | What it is for |
|---|---|
| Column `FirstSeen-` | The day the row entered the sheet. Rows already there at install get a date by puppy age: 16 weeks and older have 7 days left, 12 to 16 weeks have 14, the rest the full 21. |
| Column `LastChecked-` | The last day someone or something confirmed the listing is still up. |
| Column `Check-` | Your dropdown: `Live`, `Sold`, `Gone`. See below. |
| Tab `Archive` | Every removed row, with `ArchivedOn-` and `Reason-`. |
| Tab `Freshness settings` | The switch and the numbers. See below. |
| Tab `Freshness log` | One line per night: what was checked, what was removed. |
| Tab `Freshness preview` | In dry run: every row that would be removed. When live: rows waiting for the nightly limit. |
| Hidden tab `_freshness_state` | The script's memory of each link. Leave it alone. |
| Menu **Listing freshness** | Run the check now, email the summary, test the sites. |

If the three new columns show up on the cards at `overseas.spread.name`, hide them in
SpreadSimple's column settings.

## The `Check-` dropdown

Use it at the moment you already look at a listing, for example when a buyer asks about it.

| You pick | What happens |
|---|---|
| `Live` | Today's date goes into `LastChecked-` for every row that shares that listing link, and the cell clears itself. The 21 days start again. It also overrules the script: for those 21 days the checker cannot archive that listing, whatever it reads on the page. |
| `Sold` | That one row moves to `Archive` at once. Other puppies on the same listing page stay. |
| `Gone` | Same as `Sold`, with reason `owner-gone`. Use it when the page is dead. It is per row too: on a dead litter page, mark each row. |

In dry run, `Sold` and `Gone` stay in the cell and take effect when you switch to live.

**If the script is wrong about a listing** (for example an ad titled "2 sold, 3 left" is read
as sold), pick `Live` on one of its rows. That is the remedy, and it lasts 21 days.

**More than 10 `Sold` or `Gone` marks in one edit** (a fill-down, a paste) look like a slip.
Nothing is removed and you get a message. If you meant it, mark 10 or fewer at a time. Marks
that are still there at night are archived by the nightly run, 10 a night.

## Settings (`Freshness settings` tab)

| Setting | Value | Meaning |
|---|---|---|
| `MODE` | `DRY-RUN` | Report only. Nothing is removed. |
| | `LIVE` | Dead, sold and expired rows move to `Archive`. |
| | `OFF` | The script does nothing and sends nothing. |
| `SHELF_DAYS` | `21` | Days a row may stay with nobody confirming it (7 to 90). |
| `DAILY_BUDGET` | `60` | Links checked per night, longest-unchecked first. With more links than this it becomes a rotation: 60 a night covers 420 links a week. |
| `BACKLOG` | `STAGGER` | How rows already there at install were dated. Read once, at install. |
| `LIVE_TAB_ID`, `SEEDED_ON` | | Filled in by the script. Leave them. |

A value the script cannot read falls back to the safe choice, and the nightly log line says so.

## Going live

1. The morning after install you get an email, "first night's result". The same list is in
   the `Freshness preview` tab. Open three of the listed links by hand and see that the script
   is right.
2. A dead link needs two nights before it is listed, so look again on the second morning.
3. In `Freshness settings`, change `MODE` to `LIVE`.

## Emails you may get

| Subject | When | What to do |
|---|---|---|
| first night's result | Once, after the first run | Read it; it is the dry-run list. |
| weekly summary | Mondays, 08:00 to 09:00 | Nothing, unless a number looks wrong. |
| … has refused the check 3 nights running | A checkable site blocks the script | Nothing. Its rows now rely on the shelf life. |
| … looks down, 3 nights running | Most live links on one site vanished together | Open one or two by hand. Mark them `Gone` if they are. |
| more removals than the nightly limit | More dead or sold links than the limit at once, or (from a month after install) any row held back by the limit | Glance at `Freshness preview`. If it looks wrong, set `MODE` to `DRY-RUN`. |
| … rows were marked Sold or Gone at once | Over 10 marks in one edit | If it was a slip, clear those cells. Nothing was removed. |
| … rows are marked Sold or Gone | Over 10 marks waiting at night | 10 were archived. If it was a slip, clear the rest and restore those 10 from `Archive`. |
| the nightly check failed | The script hit an error | Send the message to a Claude session. Look for today's date in the `Archive` tab to see whether any row moved before it stopped. |

## Put an archived row back

1. Open the `Archive` tab and find the row (search for its `PuppyID-`).
2. Copy the cells from `PuppyID-` to `Origin-` and paste them into the first empty row of the
   listings tab. Leave `FirstSeen-` empty; the script fills it in that night.
3. Pick `Live` in its `Check-` cell if you have just seen the listing yourself. For a row the
   script archived as `source-sold` or `source-gone` this matters: without `Live` the checker
   looks at the page again and archives the row again.

Cells that were formulas in the original row come back as plain values. If a column in the
listings tab is filled by one formula, do not paste into that column; let the formula fill it.

## Switch it off, or remove it

- **Off for now:** set `MODE` to `OFF`. Nothing runs, nothing is sent. Set it back to resume.
- **Remove completely:** in the Apps Script editor open **Triggers** (the clock icon) and
  delete the three triggers, then delete the code. In the sheet, delete the five tabs and the
  three columns. The `Archive` tab is your only record of removed rows; keep it if you want it.

## Two things to watch with the daily intake

The automation that adds new listings every day was built before these columns existed.

- **New rows.** After its next run, check that the rows it added sit in the right columns.
  The script gives them a `FirstSeen-` date that night.
- **Rows that come back.** If the intake adds a listing again after it was archived, the row
  starts a fresh 21 days. For a row that simply expired this is correct: the intake has just
  seen it. For a row you marked `Sold` it is not, and the weekly email lists those listing
  pages. The fix belongs in the intake's instructions, and needs care on litter pages, where
  one sold puppy shares its link with unsold ones: "do not add a puppy again if the `Archive`
  tab has it with reason `owner-sold` or `owner-gone`". The nightly log counts re-added rows
  in the `ReAdded` column.

The strongest improvement available is also one line in the intake's instructions: "when a
listing already in the sheet is still on its source site, set its `Check-` cell to `Live`".
Rows it keeps seeing then never expire, and rows it stops seeing leave after 21 days.

## Limits you should know

- The script cannot tell that one puppy of a litter is sold while the litter page is still up.
  Mark that row `Sold` yourself.
- A listing on a blocked site can be dead for up to 21 days before it leaves, unless someone
  marks it. That is the price of not checking those sites.
- An Irish ad counts as sold when the word "sold" stands alone in its title or web address,
  the same rule the imports pipeline uses. An ad titled "2 sold, 3 left" is read as sold.
  Pick `Live` to overrule it.
- What a removed Doggo listing looks like was not observed (both samples were live). The
  script treats HTTP 404 or 410, a "not found" title and a redirect to the home page as gone.
- A link that now redirects to a different page of the same site is neither confirmed nor
  struck: the script cannot tell. That row relies on its shelf life.
- If something that is not a date is typed into `LastChecked-`, the row is kept and the
  nightly log and weekly email say so, until the cell is corrected or cleared.
- A site that answers with server errors three times in a row is left alone for the night.
- The check must finish inside Google's six-minute limit. It stops looking at pages after
  about three and a half minutes and stops archiving at about five and a third; whatever is
  left goes first the next night.
- Values copied to `Archive` are re-read by Sheets as it would read typed text. A code with
  a leading zero could lose the zero there.
- A column with an empty header is not copied to `Archive`. Give every column a header.

## For developers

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

The report prints counts only and exits 0 when every row in the feed is within the rules. It
exits 1 before the script is installed, because no row has a `FirstSeen-` date yet.

After any change to `gas/*.gs`: run the tests, run the build, commit the built file, and have
the owner paste it over the old code. Their settings, dates and archive live in the sheet and
are not touched by a re-paste.

**Adding a site the script may check** needs that site's permission or an open `robots.txt`,
checked by hand first. Then add the host to `CHECK_HOSTS` in `Core.gs`, remove it from
`NEVER_FETCH_HOSTS`, add samples of its live, sold and removed pages to the tests, rebuild.
A host on both lists is never fetched.
