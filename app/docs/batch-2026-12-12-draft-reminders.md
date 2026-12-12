---
batch: 2026-12-12-draft-reminders
asked_by: Amber via Alex, 2026-12-12
branch: claude/draft-reminders
switch: off            # draft_reminder_on stays 0 until Alex says yes to the dry-run count and sample
tasks:
  - id: D1
    item: Migration 0115, the draft_reminders and draft_reminder_stops tables and the three settings, shipped off
    status: pending
  - id: D2
    item: The daily draftReminders job, one email per kennel person, 2 days then every 7, recorded before each send
    status: pending
  - id: D3
    item: The draft_reminder email, its stop link and one-click unsubscribe header
    status: pending
  - id: D4
    item: The portal Account toggle and the admin Settings and Jobs entries
    status: pending
  - id: D5
    item: app/dev/draft-reminder-test.mjs on Node and over HTTP
    status: pending
  - id: D6
    item: Backup, two rehearsals, apply and read back on production
    status: pending
  - id: D7
    item: PR merged, portal and admin deployed from main with the switch off
    status: pending
  - id: D8
    item: Dry run on a copy of production, the count and a rendered sample sent to Alex
    status: pending
excluded:
  - The monthly breeder reports in the admin, which another session is building
---

# Draft reminder emails

Breeders save puppies as drafts and do not see that a draft is not on the site until it is paid for.
This adds a daily reminder that brings them back to the portal Overview, where the Pay to list button is.

## Rules the job follows

- A kennel is reminded when it is approved, not closed, not an imported Wix kennel that never signed in,
  and has at least one puppy that is a draft, unpaid, not archived, not placed, not on an operator hold
  and not in an open checkout, created at least `draft_reminder_first_days` ago.
- Every draft that meets those rules goes in the list, even one younger than the first-send age, so the
  breeder sees everything still waiting.
- A kennel gets one reminder in any `draft_reminder_repeat_days` window. The send is claimed in
  `draft_reminders` before any email goes, so a rerun of the job the same day sends nothing.
- Unpaid only, because a refunded or disputed puppy back in draft is a choice the breeder or a family made.
- Each person who signs in for the kennel gets their own copy with their own stop link. A person who
  turned reminders off is skipped, and a kennel whose people have all turned them off is not claimed.
