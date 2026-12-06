# Pawder swiper: fix the lead step (design)

Date: 2026-12-06
Status: awaiting owner approval
Plan: `docs/superpowers/plans/2026-12-06-swiper-lead-step.md`

## Why

The home page swiper ("Pawder") is used, but almost nobody contacts the shop from inside it.
The owner chose to improve it rather than remove it, then judge it after four weeks.
This document says what is wrong, what will change, and how the four-week verdict will be read.

## What the data says

All figures are GA4 property 530833097, host `curioustails.sg` only.

**Funnel, 14 Oct to 4 Dec 2026 (the window of the earlier verdict)**

| Step | People |
|---|---|
| Home page visitors | 1,705 |
| Saw the swiper | 891 |
| Swiped at least once | 356 |
| Reached the end screen | 268 |
| Tapped WhatsApp inside the swiper | 4 |

**The earlier verdict undercounted leads.** The swiper also has a "Book a visit" button on
the end screen. Its taps have been tracked since 1 Nov and were not in the earlier count.

| 1 Nov to 5 Dec 2026 | People |
|---|---|
| Saw the swiper | 642 |
| Swiped at least once | 264 (41% of viewers) |
| Reached the end screen | 190 (72% of swipers) |
| Tapped WhatsApp inside the swiper | 3 |
| Tapped "Book a visit" inside the swiper | 5 |
| **Any lead tap inside the swiper** | **8 (3.0% of swipers)** |

A tap on "Book a visit" opens the cal.com booking page. It is a tap, not a confirmed booking.

**Where home page WhatsApp taps come from, 14 Oct to 4 Dec (82 taps)**

| Place on the home page | Taps | Share |
|---|---|---|
| Puppy listing below the swiper (cards and links in that block) | 36 | 44% |
| Links outside the main content (floating button, header, footer) | 26 | 32% |
| Hero and other main-content links | 16 | 20% |
| Swiper | 4 | 5% |

The middle two rows are grouped by where the link sits in the page, not checked link by link.

## What is broken (all verified, not guessed)

Checked on the 30 Nov build at phone size 375 x 812, and in the component source.

1. **The "Chat" pill is invisible while swiping.** It appears after a like, but it is drawn
   underneath the next puppy card (pill layer 8, card layer 10). A hit test at five points on
   the pill returned the card every time. Nobody can see or tap it until the end screen.
2. **The pill went live around 13 Nov and changed nothing.** The pill version carries a marker
   in GA4 (`wa_variant` a or b). It first appears on 13 Nov and covers all traffic by 21 Nov.
   WhatsApp taps from the swiper since 21 Nov: 1. Before that: 4.
3. **Raising the pill's layer is not a fix.** Forced above the card, it covers the card's
   HDB badge row and reads "Chat about Waffles" on top of the next puppy's photo.
4. **On the end screen the pill covers the heading** for five seconds (the earlier guess, confirmed).
5. **The end screen asks three different things.** With three likes it shows five WhatsApp
   links: a big button about the first liked puppy only, one small icon per puppy, and
   "Ask about all" at the bottom. The content is 649 px tall in a 565 px box, so the box scrolls
   inside the page and the bottom row is cut off.
6. **With no likes, the end screen offers "Chat about" the last puppy the visitor rejected.**
7. **The WhatsApp message contains a leftover.** It reads "I used your puppy matcher (home: home)".
   The home filter was removed on 3 Oct; its text stayed.
8. **The first two cards are the weakest listings.** Waffles and Aspen open the deck. Each has
   one photo with "FOR RESERVATION ONLY" printed on it, and no age. The card still says
   "Available now". The deck simply follows the alphabetical breed order of the feed.
9. **GA4 cannot tell the swiper's buttons apart.** Only `wa_source` and `wa_variant` are
   registered as custom dimensions. The swiper's own details (`pms_button`, `pms_likes`,
   `swipe_direction`) are sent but cannot be reported.
10. **The swiper's wording test reuses `wa_variant`**, the same field the site-wide button
    wording test uses (`src/data/wa-experiment.ts`). It had 1 tap across both wordings, so it
    can never reach a result, and it muddies the other test.

## Goals

- A visitor who likes a puppy can always see one clear way to ask about it, during the deck
  and at the end.
- The end screen makes one ask, visible without scrolling, and keeps "Book a visit" as a
  labelled button (it is the swiper's best-performing action today).
- Each swiper button is separately countable in GA4 with the two dimensions that already exist.
- The verdict in four weeks can be read from numbers agreed now.

## Non-goals

- Moving or removing the swiper now.
- Changing the puppy listing, the hero, the floating WhatsApp button or the site-wide click tracking.
- Adding imported or overseas puppies to the deck.
- A split test with and without the swiper. At about 240 home visitors a week it would need
  roughly five months to detect a 40% change in WhatsApp taps.

## What must not happen

- Fewer people starting or finishing the deck because the lead step got in the way.
- Any claim on a card that the feed cannot support (for example "Available now" on a puppy
  whose own photo says reservation only).
- Test taps reaching GA4.

## Approaches considered

**A. Patch the pill.** Raise its layer, keep it on screen, move it off the heading.
About ten lines. Rejected as the whole answer: the pill would cover the card badges and name the
wrong puppy (finding 3), the end screen stays muddled, and the result stays unreadable. The end
screen already shows a large green button to 268 people and got 4 taps, so visibility alone is
not the problem.

**B. Rebuild the lead step around one ask. (Chosen.)** A shortlist bar that stays on screen
above the card, an end screen with a single WhatsApp button plus a labelled "Book visit" per
puppy, a clean message, a better first card, and per-button tracking. One component, no new
dependencies, about a day of work with tests.

**C. "It's a match" screen after the first like.** A full-card prompt with a WhatsApp button.
Most visible option, but it interrupts the swiping that 72% of people currently finish. Held
back as the next experiment if B lands in the middle band below.

**D. Send matches to the puppy's own page instead of WhatsApp.** Fits the pattern that people
message from the listing after seeing more. Adopted in part: each shortlisted puppy's name
links to its page. Not the main ask, because it moves the lead one click further away.

**E. Remove or move below the listing now.** Not chosen because the owner chose to improve
first. It is the agreed outcome if the numbers below say so.

## The design

**1. Shortlist bar (replaces the pill).** Lives in the header row under the Pawder logo, in
the slot the tagline "Swipe to find your match: 30 seconds" uses. The slot keeps a fixed
height so the card does not jump when the bar appears.

```
        [ Pawder logo ]                 2 / 9
  ( WhatsApp icon  Ask if Rowan is available )     <- after the first like, stays
  +-------------------------------------------+
  |               puppy card                  |
```

- One like: "Ask if Rowan is available". Two or more: "Ask about my 3 favourites".
- Stays until the end screen. Updates on every like and undo. Hidden again at zero likes.
- One message carrying every puppy liked so far.

**2. End screen with likes.** One WhatsApp button at the top, then the shortlist.

```
  You've got 3 matches!
  Send your shortlist and we'll confirm who's still available & set up a visit.
  [ WhatsApp   Ask about my 3 favourites ]
  [photo] Rowan >    Maltese - $4,488        [ Book visit ]
  [photo] Pip >      Toy Poodle - $3,888     [ Book visit ]
  [photo] Taylor >   Toy Poodle - $4,288     [ Book visit ]
  [ Share ]  [ Swipe again ]
  AVS-licensed - 9 puppies available - Updated 22 Nov
```

- The puppy's name links to its own page.
- "Book visit" is a labelled button, no longer a bare calendar icon.
- No per-puppy WhatsApp icons and no separate "first like" button.
- More than three likes: three rows shown, then "+ 2 more in your WhatsApp message".

**3. End screen with no likes.** One button, "Help me choose a puppy", and "Swipe again".

**4. Message text.** No "(home: home)". Every message contains the word "Pawder", so the
shop can count real swiper enquiries in the WhatsApp inbox.

**5. Deck order and honest label.** Complete listings first (has an age, more photos, has
video). "Available now" shows only on puppies that have an age in the feed.

**6. Tracking.** Each button gets its own `wa_source` value (`swiper:bar`, `swiper:end-all`,
`swiper:end-empty`), readable today without touching GA4 settings. A new event,
`pms_like_first`, counts people who liked at least one puppy. The swiper's own wording test
is retired.

## Calls made by Claude (correct any of these)

- Bar wording uses "Ask if ... is available" rather than "Chat about ...". Reason: it is the
  first question buyers actually ask, and it gets a yes or no reply.
- "Share" and "Swipe again" stay as they are.
- The heading and lead text on the end screen stay as they are.
- The hidden filter intro left in the component since 3 Oct is not removed here.

## How the verdict will be read

Window: 28 days from the deploy date. If fewer than 150 people swiped, extend to 42 days.

**Lead rate** = people who tapped WhatsApp or "Book visit" inside the swiper, counted once
each, divided by people who swiped. Today: 3.0% (8 of 264, 1 Nov to 5 Dec).

| Lead rate after the window | At about 210 swipers | Decision |
|---|---|---|
| 6% or more | 13 or more people | Keep. The fix worked. |
| 3% to under 6% | 6 to 12 people | Keep as is and stop working on it. Next test is placement (see below). |
| Under 3% | 5 or fewer people | Remove the swiper from the home page. The component file stays. |

With no real change, the chance of reaching 13 people by luck is about 1 in 80.
Today's rate sits exactly on the 3% line, so with no real change there is still about a
40% chance of landing under it by luck. "Under 3%" therefore means "the fix did not help",
not "the swiper got worse". If that feels too harsh, lower the removal line to 2% (4 or
fewer people) before the window starts, not after.

Checks alongside:
- Start rate (41% today) or finish rate (72% today) down by 10 points or more: the new bar or
  end screen is hurting. Revert those changes before judging.
- Home page WhatsApp tap rate (3.9% of visitors in the earlier verdict, not re-pulled here)
  under 2.9%: investigate before deciding anything.
- Inbox count: WhatsApp enquiries containing "Pawder" in the window. This is the only measure
  of real messages rather than taps.

## Flagged, not in this plan

- **Placement.** The puppy listing produces 44% of home page WhatsApp taps and sits below
  both the swiper and a wall of 24 reviews. Moving the listing up is probably a bigger lead
  lever than anything inside the swiper. It is left out so the swiper result stays readable.
- **Waffles (2980) and Aspen (2979).** Owner to confirm whether these two are in the shop or
  reservation only, and correct the source listing. The plan stops claiming "Available now"
  for them either way.
- **Deck size.** Nine puppies. Only more inventory changes that.
