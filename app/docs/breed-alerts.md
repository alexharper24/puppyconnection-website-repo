# Breed alerts

A family picks breeds on the site and gets an email when a breeder lists a puppy of one of them. The rules are in
`app/lib/breed-alerts.js`, the tables in `app/migrations/0131_breed_alerts.sql`, and the forms in
`app/build/alert-form.mjs`. `node app/dev/breed-alerts-test.mjs` checks them.

Both switches are off. They are rows in `settings`, and the admin's Settings screen leaves them out.

| Setting | What 1 does |
|---|---|
| `breed_alert_form_on` | Shows the form on the New arrivals page at the next publish, and lets the portal take sign-ups |
| `breed_alert_send_on` | Lets the daily job at 13:00 UTC send |

## Before the form goes on

- [ ] Alex confirms the owner has approved the feature.
- [ ] Publish the privacy wording below in `app/portal/legal.js`, with a new date on the page.
- [ ] Read Resend's current sending limits for the plan in use.
- [ ] Set `breed_alert_form_on` to 1 through the `d1-migration` steps, with the publish marker in the same file.
- [ ] Sign up with a test address, then use the change link and the unsubscribe link.
- [ ] Set `breed_alert_send_on` to 1. To hold sending to test addresses first, set `EMAIL_ALLOWLIST`. CAUTION: The
      allowlist holds back every other email the portal sends as well, so use it only on a test copy.

## Places held until after January 18, 2027

`ALERT_PLACES` in `app/build/alert-form.mjs` has the breed page, puppy page and footer versions switched off. To
release one, set it to `true`, run `app/dev/publish-test.mjs --node-only`, and publish the site.

## What to measure

- Sign-ups for each breed are on the admin's Breeds screen, over the last 60 days.
- Return visits carry `utm_source=breed_alerts` in Google Analytics.
- Review the feature if there are under 10 sign-ups in its first 60 days.

## Draft privacy wording, not published

Add this section after "Our email list":

> **Breed alerts**
>
> If you ask us to email you when a breed is listed, we keep your email address, the breeds you picked and the date
> you picked each one. We use them only to send you those alerts. Picking a breed does not add you to our email list
> unless you tick the box that asks for our news.
>
> We send one alert email a day at most. We keep a record of which puppies we emailed you about for 90 days, so that we
> do not send you the same puppy twice. Every alert has a link to change your breeds and a link to unsubscribe. When
> you unsubscribe, we delete the breeds you picked and that record, and keep your email address marked as unsubscribed
> only so it is never emailed again. If you clear your breeds without unsubscribing, we delete your address from the
> alerts.
>
> We count how many families ask for each breed. The counts do not say who asked.

Make these three changes as well:

- In "Who helps us run Puppy Connection", end the Resend line with "and our emails to the list and breed alerts".
- In "Who can see your information", add "Staff can see how many families are waiting for each breed, and not who they are."
- In "How long we keep things", add "The breeds you picked for alerts are kept until you change them or unsubscribe."
