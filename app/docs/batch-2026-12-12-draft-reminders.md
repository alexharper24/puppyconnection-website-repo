---
batch: 2026-12-12-draft-reminders
asked_by: Amber via Alex, 2026-12-12
branch: claude/draft-reminders
switch: on             # turned on 2026-12-12 at Alex's yes, migration 0117
tasks:
  - id: D1
    item: Migration 0115, the draft_reminders and draft_reminder_stops tables and the three settings, shipped off
    status: done
    evidence: built, file app/migrations/0115_draft_reminders.sql
  - id: D2
    item: The daily draftReminders job, one email per kennel person, 2 days then every 7, recorded before each send
    status: done
    evidence: built, app/lib/drafts.js
  - id: D3
    item: The draft_reminder email, its stop link and one-click unsubscribe header
    status: done
    evidence: built, draft_reminder in app/lib/mail.js
  - id: D4
    item: The portal Account toggle and the admin Settings and Jobs entries
    status: done
    evidence: built
  - id: D5
    item: app/dev/draft-reminder-test.mjs on Node and over HTTP
    status: done
    evidence: 34 passed, 0 failed (21 on Node, 13 over HTTP on 8817 and 8818)
  - id: D6
    item: Backup, two rehearsals, apply and read back on production
    status: done
    evidence: backup production-2026-12-12-pre0115.sql Downloaded (12.7 MB), rehearsed twice (PASS, run 2 no change, 0 key violations), applied with d1-apply, read back 20 settings with draft_reminder_on 0, first 2, repeat 7, both tables present and empty
  - id: D7
    item: PR merged, portal and admin deployed from main with the switch off
    status: done
    evidence: PR 254 merged as b9ffd65 after merging main (the monthly report release) in and bumping admin.js to v=83, tests rerun 34 of 34; portal and admin deployed from a clean checkout of b9ffd65 with wrangler.production.jsonc; live portal serves portal.js?v=73, /draft-reminders/stop answers 400 to an unknown token and the Account switch 401 without a session
  - id: D8
    item: Dry run on a copy of production, the count and a rendered sample sent to Alex
    status: done
    evidence: production-2026-12-12-pre0115.sql plus 0115 in SQLite, job run with dryRun on; 1 kennel, 1 puppy (ready), 1 email, 0 skipped; it is the only draft on production. Sample HTML and text sent through SendUserFile
  - id: D9
    item: Turn draft_reminder_on to 1
    status: done
    evidence: Alex said yes on 2026-12-12. Migration 0117, backup production-2026-12-12-pre0117.sql Downloaded, rehearsed twice (PASS, run 2 no change), applied, read back draft_reminder_on 1 and one settings.update audit row
  - id: D10
    item: Check the first run on 2026-12-13 at 13:00 UTC sends one email to one kennel
    status: open
    blocked_on: claude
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
