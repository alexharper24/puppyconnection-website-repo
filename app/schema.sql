-- Puppy Connection database. The design is in the implementation spec, section 4.
-- Every table uses IF NOT EXISTS, so running this again does nothing to a database that
-- already has them. Anything that changes an existing table goes in migrations/.
-- Timestamps are UTC ISO 8601 to the second, YYYY-MM-DDTHH:MM:SSZ, written by now() in
-- lib/util.js, because the views compare them as text against strftime().

CREATE TABLE IF NOT EXISTS breeders (
  id                   TEXT PRIMARY KEY,
  -- Not unique since migrations/0085: one address may be the main contact of several kennels.
  email                TEXT NOT NULL COLLATE NOCASE,
  status               TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending','approved','declined','suspended')),
  email_verified_at    TEXT,
  profile_submitted_at TEXT,
  terms_version        TEXT,
  terms_accepted_at    TEXT,
  -- Workplan A6. When the breeder ticked the box confirming they are the seller, once, with the terms.
  seller_confirmed_at  TEXT,
  decided_at           TEXT,
  decided_by           TEXT,
  status_reason        TEXT,
  stripe_customer_id   TEXT UNIQUE,
  legacy               INTEGER NOT NULL DEFAULT 0,
  -- The first sign-in, which starts the inactivity clock for an imported breeder (migrations/0020).
  first_signin_at      TEXT,
  -- Launch workplan A24 (migrations/0055). Whether Puppy Connection may open the portal as this
  -- kennel, and who last set it, when and how ('breeder', 'existing_arrangement' or 'operator').
  manage_access        INTEGER NOT NULL DEFAULT 0,
  manage_access_by     TEXT,
  manage_access_at     TEXT,
  manage_access_how    TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  version              INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS breeders_email ON breeders (email);

CREATE TABLE IF NOT EXISTS breeder_profiles (
  breeder_id    TEXT PRIMARY KEY REFERENCES breeders(id),
  business_name TEXT NOT NULL,
  slug          TEXT UNIQUE,
  contact_name  TEXT,
  public_phone  TEXT,
  public_email  TEXT,
  website_url   TEXT,
  city          TEXT,
  state         TEXT,
  description   TEXT,
  logo_key      TEXT,
  updated_at    TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  -- Plan P2.3, the optional profile extras (migrations/0002_portal_features.sql). logo_key and
  -- kennel_key are R2 keys under brand/<breeder id>/, each with a ".card" copy beside it.
  kennel_key    TEXT,
  facebook_url  TEXT
);

-- Workplan A13 (migrations/0031). The one reference a new breeder names before submitting for
-- approval, shown to operators beside Approve. Never public, so it is not on breeder_profiles.
CREATE TABLE IF NOT EXISTS breeder_references (
  breeder_id  TEXT PRIMARY KEY REFERENCES breeders(id),
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('akc','welfare','breeder','vet')),
  contact     TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Plan P2.3. The breeds a breeder raises, picked from the breeds table. Optional.
CREATE TABLE IF NOT EXISTS breeder_breeds (
  breeder_id TEXT NOT NULL REFERENCES breeders(id),
  breed_id   TEXT NOT NULL REFERENCES breeds(id),
  PRIMARY KEY (breeder_id, breed_id)
);

-- Plan P2.5. Views of a puppy page and clicks through to its breeder, counted per puppy per
-- UTC day by the public site's beacon. Nothing about the visitor is stored.
CREATE TABLE IF NOT EXISTS puppy_stats (
  puppy_id TEXT NOT NULL REFERENCES puppies(id),
  day      TEXT NOT NULL,
  views    INTEGER NOT NULL DEFAULT 0,
  clicks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (puppy_id, day)
);
-- The admin's top pages for a date range read by day (migrations/0088).
CREATE INDEX IF NOT EXISTS puppy_stats_day ON puppy_stats(day);

-- Every public page that is not a puppy page, by its file name without .html ('index' for the
-- home page), counted the same cookieless way as puppy_stats (migrations/0088).
CREATE TABLE IF NOT EXISTS page_stats (
  page     TEXT NOT NULL,
  day      TEXT NOT NULL,
  views    INTEGER NOT NULL DEFAULT 0,
  clicks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (page, day)
);
CREATE INDEX IF NOT EXISTS page_stats_day ON page_stats(day);

-- The day's totals by kind of page (puppy, home, list, breed, breeder, guide, other), written with
-- each count so the admin's traffic chart reads a handful of rows a day rather than every page.
CREATE TABLE IF NOT EXISTS traffic_daily (
  day      TEXT NOT NULL,
  kind     TEXT NOT NULL,
  views    INTEGER NOT NULL DEFAULT 0,
  clicks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);

-- Where visitors came from (migrations/0101, lib/stats.js SOURCES). The day's totals by kind and
-- source for the chart, and each page's counts by source for the top pages. A puppy page is keyed
-- 'puppy:<puppy id>'.
CREATE TABLE IF NOT EXISTS traffic_source_daily (
  day      TEXT NOT NULL,
  kind     TEXT NOT NULL,
  source   TEXT NOT NULL,
  views    INTEGER NOT NULL DEFAULT 0,
  clicks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, source)
);
CREATE TABLE IF NOT EXISTS page_source_stats (
  page     TEXT NOT NULL,
  day      TEXT NOT NULL,
  source   TEXT NOT NULL,
  views    INTEGER NOT NULL DEFAULT 0,
  clicks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (page, day, source)
);
CREATE INDEX IF NOT EXISTS page_source_stats_day ON page_source_stats(day, source);
-- migrations/0116 (Alex, 2026-12-12). Which link each click was, per page per day: website, phone,
-- email, facebook, breeder_page, reserve, deposit or unknown. page is 'puppy:<id>' for a puppy page,
-- as in page_source_stats, and the file name for any other page. Shown nowhere yet.
CREATE TABLE IF NOT EXISTS click_kinds (
  page     TEXT NOT NULL,
  day      TEXT NOT NULL,
  kind     TEXT NOT NULL,
  clicks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (page, day, kind)
);

-- Plan P2.7. A breeder asking Puppy Connection to close their account. An operator sees the
-- request and marks it closed (resolved_at). Thirty days later the daily retention job removes the
-- account's information (lib/retention.js, migrations/0060) and records the day in removed_at.
CREATE TABLE IF NOT EXISTS account_requests (
  id          TEXT PRIMARY KEY,
  breeder_id  TEXT NOT NULL REFERENCES breeders(id),
  kind        TEXT NOT NULL CHECK (kind IN ('close')),
  reason      TEXT,
  created_at  TEXT NOT NULL,
  withdrawn_at TEXT,
  resolved_at TEXT,
  resolved_by TEXT,
  removed_at  TEXT
);
CREATE INDEX IF NOT EXISTS account_requests_breeder ON account_requests(breeder_id, created_at);

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash  TEXT PRIMARY KEY,
  email       TEXT NOT NULL COLLATE NOCASE,
  breeder_id  TEXT REFERENCES breeders(id),
  purpose     TEXT NOT NULL CHECK (purpose IN ('signup','signin')),
  signup_name TEXT,
  ip          TEXT,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  -- Plan P6.2, the six-digit code sent beside the link (migrations/0001_signin_code.sql).
  -- code_hash is SHA-256 of the browser's sign-in cookie and the code, so the code is only
  -- good in the browser that asked. browser_hash finds that browser's rows, and code_tries
  -- counts wrong codes until the row is spent.
  code_hash    TEXT,
  browser_hash TEXT,
  code_tries   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS login_tokens_email_created ON login_tokens(email, created_at);

-- breeder_id is the kennel the session is on. It is empty while a person on more than one kennel
-- picks one on the Choose a kennel page (migrations/0066, launch workplan A27).
CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  breeder_id   TEXT REFERENCES breeders(id),
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at   TEXT,
  -- The address this session signed in with (migrations/0010_kennel_members.sql). NULL on
  -- older sessions, which count as the breeder's own address.
  email        TEXT COLLATE NOCASE,
  -- Launch workplan A24 (migrations/0055). The operator who opened this session through the admin's
  -- Manage as this breeder. NULL on every breeder's own session.
  operator_email TEXT COLLATE NOCASE
);
CREATE INDEX IF NOT EXISTS sessions_breeder ON sessions(breeder_id);
CREATE INDEX IF NOT EXISTS sessions_email ON sessions(email);

-- More than one person per kennel (migrations/0010_kennel_members.sql). Each extra person signs
-- in with their own address and has the same access as the breeder's own address. An address is
-- unique on each kennel, so one person can be on several kennels with one sign-in (migrations/0066).
CREATE TABLE IF NOT EXISTS breeder_members (
  id          TEXT PRIMARY KEY,
  breeder_id  TEXT NOT NULL REFERENCES breeders(id),
  email       TEXT NOT NULL COLLATE NOCASE,
  name        TEXT,
  added_by    TEXT NOT NULL,
  added_at    TEXT NOT NULL,
  joined_at   TEXT,
  -- 1 while a person who already signs in to another kennel has not yet confirmed this one through
  -- their invitation, with their current password or authenticator code (A27). The kennel does not
  -- open for them until then.
  awaiting_accept INTEGER NOT NULL DEFAULT 0,
  UNIQUE (breeder_id, email)
);
CREATE INDEX IF NOT EXISTS breeder_members_breeder ON breeder_members(breeder_id);
CREATE INDEX IF NOT EXISTS breeder_members_email ON breeder_members(email);

-- Launch workplan A24 to A26 (migrations/0055).
-- A26. Each sign-in address's password and authenticator, keyed by the address so they follow the
-- person when Make main contact moves them, and so one person on several kennels has one password
-- and one authenticator (A27). breeder_id records only the kennel the password was first set on. password_hash is "pbkdf2-sha256$<iterations>$<salt>$<hash>".
-- totp_secret is "v1:<iv>:<ciphertext>" under the TOTP_KEY Worker secret, or "plain:<base32>"
-- until that secret is set. totp_pending holds a secret during set-up, before one code confirms it.
CREATE TABLE IF NOT EXISTS credentials (
  email            TEXT PRIMARY KEY COLLATE NOCASE,
  breeder_id       TEXT NOT NULL REFERENCES breeders(id),
  password_hash    TEXT,
  password_set_at  TEXT,
  totp_secret      TEXT,
  totp_pending     TEXT,
  totp_enabled_at  TEXT,
  totp_last_step   INTEGER,
  totp_nudge_dismissed_at TEXT,
  updated_at       TEXT NOT NULL
);

-- Alex, 2026-11-01. The breeder walkthrough opens by itself the first time a person signs in to an
-- approved kennel, the main contact or anyone managing it, so a person on two kennels sees it once
-- on each. A row here means it has been closed, skipped or watched to the end for that kennel.
CREATE TABLE IF NOT EXISTS walkthrough_seen (
  email       TEXT NOT NULL COLLATE NOCASE,
  breeder_id  TEXT NOT NULL REFERENCES breeders(id),
  seen_at     TEXT NOT NULL,
  PRIMARY KEY (email, breeder_id)
);

-- A26. Ten one-time recovery codes per address with an authenticator, stored as SHA-256 only.
CREATE TABLE IF NOT EXISTS recovery_codes (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL COLLATE NOCASE,
  code_hash  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at    TEXT
);
CREATE INDEX IF NOT EXISTS recovery_codes_email ON recovery_codes(email);

-- A24 to A26. One-time links and hand-overs, stored as SHA-256 only. invite (7 days, from the admin
-- or a breeder adding a person), reset (1 hour, Forgot password), verify (24 hours, a new breeder
-- proving their address before setting a password), mfa (5 minutes, between a right password and
-- the authenticator code) and handoff (2 minutes, the admin opening the portal as a kennel).
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash     TEXT PRIMARY KEY,
  purpose        TEXT NOT NULL CHECK (purpose IN ('invite','reset','verify','mfa','handoff')),
  email          TEXT COLLATE NOCASE,
  breeder_id     TEXT REFERENCES breeders(id),
  operator_email TEXT COLLATE NOCASE,
  signup_name    TEXT,
  created_by     TEXT,
  ip             TEXT,
  created_at     TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  used_at        TEXT,
  tries          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS auth_tokens_email ON auth_tokens(email, purpose, created_at);

-- A26. Wrong passwords and wrong authenticator codes, counted per address and per network address.
CREATE TABLE IF NOT EXISTS signin_failures (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL COLLATE NOCASE,
  ip    TEXT NOT NULL,
  kind  TEXT NOT NULL,
  at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS signin_failures_email ON signin_failures(email, at);
CREATE INDEX IF NOT EXISTS signin_failures_ip ON signin_failures(ip, at);

CREATE TABLE IF NOT EXISTS people (
  email    TEXT PRIMARY KEY COLLATE NOCASE,
  name     TEXT NOT NULL,
  role     TEXT NOT NULL CHECK (role IN ('owner','staff')),
  added_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS breeds (
  id   TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  -- Plan P3.3 (migrations/0003_admin_features.sql). The breed guide text an operator writes in
  -- the admin, plain paragraphs, for the site's breed pages (P4.3).
  guide            TEXT,
  guide_updated_at TEXT,
  -- Suggested colors and coat types for the puppy form, comma-separated (migrations/0009).
  colors           TEXT,
  coats            TEXT,
  -- The photo the breed page and breed cards show, chosen by Alex from the professional-looking
  -- listing photos (migrations/0043). NULL, or a photo no longer public, lets the site choose.
  photo_id         TEXT
);

-- Plan P3.2. Private notes operators keep on a breeder. Never shown to the breeder, and never
-- in the site export or a report. The nightly backup carries them, for recovery only.
CREATE TABLE IF NOT EXISTS operator_notes (
  id         TEXT PRIMARY KEY,
  breeder_id TEXT NOT NULL REFERENCES breeders(id),
  author     TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS operator_notes_breeder ON operator_notes(breeder_id, created_at);
-- The retention job deletes notes older than 2 years by this (migrations/0060).
CREATE INDEX IF NOT EXISTS operator_notes_created ON operator_notes(created_at);

-- Plan P3.4. The listing terms text, one row per published version plus the working draft
-- (version 'draft', never published). settings.terms_version names the current version, and a
-- breeder whose breeders.terms_version differs is asked to accept it.
CREATE TABLE IF NOT EXISTS terms_versions (
  version      TEXT PRIMARY KEY,
  body         TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  updated_by   TEXT NOT NULL,
  published_at TEXT,
  published_by TEXT
);

-- Plan P3.8. Disputes on a listing payment, written from the payment provider's dispute
-- events (lib/payments.js handleEvent). The id is the provider's dispute id.
CREATE TABLE IF NOT EXISTS disputes (
  id             TEXT PRIMARY KEY,
  payment_intent TEXT NOT NULL,
  checkout_id    TEXT,
  status         TEXT NOT NULL,
  reason         TEXT,
  amount_cents   INTEGER,
  opened_at      TEXT NOT NULL,
  closed_at      TEXT,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS disputes_payment ON disputes(payment_intent);

-- Saved moms and dads (migrations/0050, workplan A19). breed is a slug from lib/healthtests.js,
-- which also names the health tests in health_tests_json. Archived ones leave the litter picker only.
CREATE TABLE IF NOT EXISTS parent_dogs (
  id                TEXT PRIMARY KEY,
  breeder_id        TEXT NOT NULL REFERENCES breeders(id),
  sex               TEXT NOT NULL CHECK (sex IN ('female','male')),
  name              TEXT NOT NULL,
  breed             TEXT,
  registry          TEXT,
  registration      TEXT,
  health_tests_json TEXT NOT NULL DEFAULT '[]',
  health_other      TEXT,
  pedigree          TEXT,
  photo_key         TEXT,
  -- migrations/0095. The photo's size and the focus point its card is cut around, 0..1 across and down.
  photo_width       INTEGER,
  photo_height      INTEGER,
  focus_x           REAL,
  focus_y           REAL,
  archived_at       TEXT,
  -- migrations/0130. The owner editor's own id for this record, for a record automated listing sent (lib/autolist.js).
  source_id         TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  version           INTEGER NOT NULL DEFAULT 1,
  UNIQUE (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS parent_dogs_breeder ON parent_dogs(breeder_id);
CREATE UNIQUE INDEX IF NOT EXISTS parent_dogs_source ON parent_dogs(breeder_id, source_id) WHERE source_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS litters (
  id            TEXT PRIMARY KEY,
  breeder_id    TEXT NOT NULL REFERENCES breeders(id),
  breed_id      TEXT NOT NULL REFERENCES breeds(id),
  born_on       TEXT,
  ready_on      TEXT,
  mom_weight_lb REAL,
  dad_weight_lb REAL,
  description   TEXT,
  archived_at   TEXT,
  legacy_id     TEXT,
  -- The saved mom and dad picked for this litter (migrations/0050). The weights above stay.
  mom_id        TEXT REFERENCES parent_dogs(id),
  dad_id        TEXT REFERENCES parent_dogs(id),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  UNIQUE (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS litters_breeder ON litters(breeder_id);

CREATE TABLE IF NOT EXISTS puppies (
  id                TEXT PRIMARY KEY,
  breeder_id        TEXT NOT NULL,
  litter_id         TEXT NOT NULL,
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  sex               TEXT CHECK (sex IN ('male','female')),
  color             TEXT,
  price_cents       INTEGER CHECK (price_cents >= 0),
  deposit_cents     INTEGER CHECK (deposit_cents >= 0),
  description       TEXT,
  breeder_url       TEXT,
  includes_json     TEXT NOT NULL DEFAULT '[]',
  hypoallergenic    INTEGER NOT NULL DEFAULT 0,
  payment_state     TEXT NOT NULL DEFAULT 'unpaid'
                    CHECK (payment_state IN ('unpaid','paid','comped','refunded','disputed')),
  -- migrations/0094. Why a comped listing was given: 'package' (Hope's $100 package, paid outside) or 'free'.
  comp_basis        TEXT CHECK (comp_basis IN ('package','free')),
  publication_state TEXT NOT NULL DEFAULT 'draft'
                    CHECK (publication_state IN ('draft','published','expired','archived')),
  availability      TEXT NOT NULL DEFAULT 'available'
                    CHECK (availability IN ('available','pending','placed')),
  operator_hold     INTEGER NOT NULL DEFAULT 0 CHECK (operator_hold IN (0,1)),
  published_at      TEXT,
  expires_at        TEXT,
  expiry_warned_at  TEXT,
  legacy_slug       TEXT,
  legacy_url        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  version           INTEGER NOT NULL DEFAULT 1,
  -- The coat type, from the breed's coats list where it has one (migrations/0009).
  coat              TEXT,
  -- More puppy details, all optional (migrations/0016). registry is one name from the
  -- registries setting; deposit_url is the breeder's own deposit page.
  registry          TEXT,
  markings          TEXT,
  health_notes      TEXT,
  vaccinations      TEXT,
  deworming         TEXT,
  disclosures       TEXT,
  deposit_url       TEXT,
  -- What the puppy has been raised around (migrations/0103, Alex 2026-11-27).
  socialization     TEXT,
  -- The breeder's own application for this puppy, sent by their website editor (migrations/0135). With one,
  -- a family applies there before any payment, so no Reserve button is ever shown here.
  apply_url         TEXT,
  -- When the puppy was marked adopted, kept by the triggers below (migrations/0019). The
  -- generator unlists an adopted puppy adopted_index_days after it.
  placed_at         TEXT,
  -- The inactivity schedule (migrations/0020, lib/inactivity.js).
  last_update_at    TEXT,
  inactive_stage    TEXT CHECK (inactive_stage IN ('reminded_1','reminded_2','offline','removed')),
  stage_at          TEXT,
  inactive_at       TEXT,
  still_token_hash  TEXT,
  -- The photo-based schedule (migrations/0030, lib/inactivity.js). The newest photo that passed the
  -- check, or the payment that listed the puppy. last_update_at and still_token_hash are unused.
  last_photo_at     TEXT,
  -- Workplan A14 (migrations/0032). The kind of operator hold: NULL is the plain hold, photos is
  -- take offline until new photos, which a passing photo after hold_at lifts.
  hold_kind         TEXT CHECK (hold_kind IN ('photos')),
  hold_reason       TEXT,
  hold_at           TEXT,
  -- migrations/0129. 1 on a puppy listed under the kennel's plan (lib/plans.js). A live one uses a place.
  plan_listed       INTEGER NOT NULL DEFAULT 0 CHECK (plan_listed IN (0,1)),
  -- migrations/0130. The owner editor's own id for this record, for a record automated listing sent (lib/autolist.js).
  source_id         TEXT,
  -- migrations/0138. The status that editor sent last, so a listing that says something else is pointed out (lib/checks.js).
  source_status     TEXT CHECK (source_status IN ('available','pending','placed')),
  UNIQUE (id, breeder_id),
  FOREIGN KEY (litter_id, breeder_id) REFERENCES litters (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS puppies_breeder ON puppies(breeder_id);
CREATE INDEX IF NOT EXISTS puppies_litter ON puppies(litter_id);
CREATE UNIQUE INDEX IF NOT EXISTS puppies_source ON puppies(breeder_id, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS puppies_inactive ON puppies(inactive_stage, last_update_at);
CREATE UNIQUE INDEX IF NOT EXISTS puppies_still_token ON puppies(still_token_hash) WHERE still_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS puppies_photo_clock ON puppies(inactive_stage, last_photo_at);
-- migrations/0121. Marking a puppy adopted also ends its photo reminders, on every path, so the admin Overview
-- counts only listings still waiting on a photo. A listing already taken offline or removed keeps its stage.
CREATE TRIGGER IF NOT EXISTS puppies_placed_at_update AFTER UPDATE OF availability ON puppies
WHEN NEW.availability IS NOT OLD.availability
BEGIN
  UPDATE puppies SET placed_at = CASE WHEN NEW.availability = 'placed' THEN strftime('%Y-%m-%dT%H:%M:%SZ','now') ELSE NULL END,
         stage_at = CASE WHEN NEW.availability = 'placed' AND inactive_stage IN ('reminded_1','reminded_2') THEN NULL ELSE stage_at END,
         inactive_stage = CASE WHEN NEW.availability = 'placed' AND inactive_stage IN ('reminded_1','reminded_2') THEN NULL ELSE inactive_stage END
   WHERE id = NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS puppies_placed_at_insert AFTER INSERT ON puppies
WHEN NEW.availability = 'placed' AND NEW.placed_at IS NULL
BEGIN
  UPDATE puppies SET placed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = NEW.id;
END;


-- migrations/0113. Each address a puppy had on the site before a rename, forwarded by the build
-- to her current page with a 301. Her address follows her name (lib/store.js puppySlugStmts).
CREATE TABLE IF NOT EXISTS puppy_old_slugs (
  slug       TEXT PRIMARY KEY,
  puppy_id   TEXT NOT NULL REFERENCES puppies(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS puppy_old_slugs_puppy ON puppy_old_slugs (puppy_id);

-- A photo is either uploaded (r2_key) or an imported Wix link kept until the photos are
-- localized (external_url). Never both missing.
CREATE TABLE IF NOT EXISTS photos (
  id           TEXT PRIMARY KEY,
  breeder_id   TEXT NOT NULL,
  puppy_id     TEXT NOT NULL,
  r2_key       TEXT UNIQUE,
  external_url TEXT,
  content_type TEXT,
  bytes        INTEGER,
  position     INTEGER NOT NULL,
  aspect       REAL,
  width        INTEGER,
  height       INTEGER,
  focus_x      REAL,
  focus_y      REAL,
  committed_at TEXT,
  created_at   TEXT NOT NULL,
  -- The photo quality check (migrations/0018, lib/photocheck.js). NULL is never checked
  -- (imported, demo or operator photos); only NULL and pass publish or are served, and pending also counts toward the minimum.
  quality            TEXT CHECK (quality IN ('pending','pass','sent_back','review')),
  quality_reasons    TEXT,
  quality_checked_at TEXT,
  quality_note       TEXT,
  -- migrations/0130. The editor's name for the file, for a photo automated listing sent.
  source_id          TEXT,
  -- migrations/0138. The other puppy that already had this exact photo when it was added anyway.
  shared_with        TEXT,
  CHECK (r2_key IS NOT NULL OR external_url IS NOT NULL),
  FOREIGN KEY (puppy_id, breeder_id) REFERENCES puppies (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS photos_puppy ON photos(puppy_id, position);
CREATE UNIQUE INDEX IF NOT EXISTS photos_source ON photos(puppy_id, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS photos_quality ON photos(quality) WHERE quality IS NOT NULL;

-- Videos stored and played by Cloudflare Stream (migrations/0016, lib/stream.js). Only ready
-- videos of public puppies reach the site.
CREATE TABLE IF NOT EXISTS puppy_videos (
  id           TEXT PRIMARY KEY,
  breeder_id   TEXT NOT NULL,
  puppy_id     TEXT NOT NULL,
  stream_uid   TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','processing','ready','error')),
  duration_s   REAL,
  position     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  ready_at     TEXT,
  FOREIGN KEY (puppy_id, breeder_id) REFERENCES puppies (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS puppy_videos_puppy ON puppy_videos(puppy_id, position);

-- Health records, guarantees and pedigrees for a puppy or a parent (migrations/0050, workplan A20).
-- A public file is under docs/ in R2 and a private one under private/, and only public_documents
-- reaches the site.
CREATE TABLE IF NOT EXISTS documents (
  id           TEXT PRIMARY KEY,
  breeder_id   TEXT NOT NULL REFERENCES breeders(id),
  puppy_id     TEXT,
  parent_id    TEXT,
  kind         TEXT NOT NULL CHECK (kind IN ('health','guarantee','pedigree','other')),
  title        TEXT NOT NULL,
  visibility   TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  r2_key       TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  -- migrations/0130. The editor's name for the file, for a health paper automated listing sent.
  source_id    TEXT,
  CHECK ((puppy_id IS NULL) <> (parent_id IS NULL)),
  FOREIGN KEY (puppy_id, breeder_id) REFERENCES puppies (id, breeder_id),
  FOREIGN KEY (parent_id, breeder_id) REFERENCES parent_dogs (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS documents_puppy ON documents(puppy_id);
CREATE INDEX IF NOT EXISTS documents_parent ON documents(parent_id);
CREATE UNIQUE INDEX IF NOT EXISTS documents_source ON documents(parent_id, source_id) WHERE source_id IS NOT NULL;

-- migrations/0130. One key per kennel for automated listing (lib/autolist.js), stored as its SHA-256 only.
-- The admin issues it and can switch it off, and a new key switches the old one off.
CREATE TABLE IF NOT EXISTS listing_keys (
  id           TEXT PRIMARY KEY,
  breeder_id   TEXT NOT NULL REFERENCES breeders(id),
  key_hash     TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  created_by   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT,
  revoked_by   TEXT,
  -- migrations/0138. Where the kennel's own editor is.
  editor_url   TEXT
);
CREATE INDEX IF NOT EXISTS listing_keys_breeder ON listing_keys(breeder_id, created_at);

-- migrations/0105. Each kennel's one health guarantee, and the signing links sent to families.
CREATE TABLE IF NOT EXISTS breeder_guarantees (
  breeder_id   TEXT PRIMARY KEY REFERENCES breeders(id),
  title        TEXT NOT NULL,
  visibility   TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  r2_key       TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS guarantee_signings (
  id              TEXT PRIMARY KEY,
  breeder_id      TEXT NOT NULL REFERENCES breeders(id),
  puppy_id        TEXT NOT NULL,
  puppy_name      TEXT NOT NULL,
  business_name   TEXT NOT NULL,
  family_name     TEXT NOT NULL,
  family_email    TEXT NOT NULL COLLATE NOCASE,
  token_hash      TEXT NOT NULL UNIQUE,
  r2_key          TEXT NOT NULL UNIQUE,
  content_type    TEXT NOT NULL,
  bytes           INTEGER NOT NULL,
  sha256          TEXT NOT NULL,
  signed_copy_key TEXT,
  sent_at         TEXT NOT NULL,
  sent_by         TEXT NOT NULL,
  expires_at      TEXT NOT NULL,
  signed_name     TEXT,
  signed_at       TEXT,
  FOREIGN KEY (puppy_id, breeder_id) REFERENCES puppies (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS guarantee_signings_breeder ON guarantee_signings(breeder_id);
CREATE INDEX IF NOT EXISTS guarantee_signings_puppy ON guarantee_signings(puppy_id);

-- Breed searches on the browse page, per breed per day, nothing about the visitor (migrations/0021).
CREATE TABLE IF NOT EXISTS breed_searches (
  breed_id  TEXT NOT NULL REFERENCES breeds(id),
  day       TEXT NOT NULL,
  searches  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (breed_id, day)
);

-- Report a listing (migrations/0017, lib/reports.js). The reporter's email is optional and only for a reply.
CREATE TABLE IF NOT EXISTS listing_reports (
  id              TEXT PRIMARY KEY,
  breeder_id      TEXT NOT NULL REFERENCES breeders(id),
  puppy_id        TEXT,
  reason          TEXT NOT NULL CHECK (reason IN ('misleading','not_available','scam','welfare','photos','other')),
  details         TEXT NOT NULL,
  reporter_email  TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','handled','dismissed')),
  created_at      TEXT NOT NULL,
  closed_by       TEXT,
  closed_at       TEXT,
  note            TEXT
);
CREATE INDEX IF NOT EXISTS listing_reports_status ON listing_reports(status, created_at);
CREATE INDEX IF NOT EXISTS listing_reports_breeder ON listing_reports(breeder_id);
-- The retention job deletes reports older than 2 years by this (migrations/0060).
CREATE INDEX IF NOT EXISTS listing_reports_created ON listing_reports(created_at);

CREATE TABLE IF NOT EXISTS checkouts (
  id                       TEXT PRIMARY KEY,
  breeder_id               TEXT NOT NULL REFERENCES breeders(id),
  status                   TEXT NOT NULL
                           CHECK (status IN ('creating','open','paid','expired','failed','needs_review')),
  stripe_session_id        TEXT UNIQUE,
  stripe_payment_intent_id TEXT UNIQUE,
  price_id                 TEXT NOT NULL,
  quantity                 INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  unit_amount_cents        INTEGER NOT NULL,
  amount_total_cents       INTEGER NOT NULL,
  currency                 TEXT NOT NULL DEFAULT 'usd',
  created_at               TEXT NOT NULL,
  expires_at               TEXT,
  paid_at                  TEXT,
  fulfilled_at             TEXT,
  review_reason            TEXT,
  UNIQUE (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS checkouts_breeder ON checkouts(breeder_id, created_at);
CREATE INDEX IF NOT EXISTS checkouts_created ON checkouts(created_at);

-- A payment record outlives the listing it paid for (migrations/0060), so there is no reference to
-- puppies, and puppy_name keeps which puppy it was once a closed account's puppies are removed.
CREATE TABLE IF NOT EXISTS checkout_items (
  checkout_id TEXT NOT NULL,
  puppy_id    TEXT NOT NULL,
  breeder_id  TEXT NOT NULL,
  puppy_name  TEXT,
  PRIMARY KEY (checkout_id, puppy_id),
  FOREIGN KEY (checkout_id, breeder_id) REFERENCES checkouts (id, breeder_id)
);

CREATE TABLE IF NOT EXISTS puppy_holds (
  puppy_id    TEXT PRIMARY KEY REFERENCES puppies(id),
  checkout_id TEXT NOT NULL REFERENCES checkouts(id),
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  stripe_payment_intent_id TEXT PRIMARY KEY,
  checkout_id              TEXT NOT NULL REFERENCES checkouts(id),
  stripe_charge_id         TEXT,
  amount_cents             INTEGER NOT NULL,
  status                   TEXT NOT NULL
                           CHECK (status IN ('succeeded','refunded','partially_refunded',
                                             'disputed','dispute_won','dispute_lost')),
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stripe_events (
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  livemode     INTEGER NOT NULL,
  received_at  TEXT NOT NULL,
  processed_at TEXT,
  result       TEXT
);
CREATE INDEX IF NOT EXISTS stripe_events_received ON stripe_events(received_at);

-- Stripe Connect for breeders (migrations/0107, docs/stripe-connect-plan.md).
-- One Stripe account per kennel. how is linked (OAuth, an account the breeder already had) or
-- created (set up through Puppy Connection). Unlinking deletes the row, and the audit log keeps it.
CREATE TABLE IF NOT EXISTS breeder_stripe_accounts (
  breeder_id        TEXT PRIMARY KEY REFERENCES breeders(id),
  account_id        TEXT NOT NULL,
  how               TEXT NOT NULL CHECK (how IN ('linked','created')),
  livemode          INTEGER NOT NULL CHECK (livemode IN (0,1)),
  charges_enabled   INTEGER NOT NULL DEFAULT 0 CHECK (charges_enabled IN (0,1)),
  payouts_enabled   INTEGER NOT NULL DEFAULT 0 CHECK (payouts_enabled IN (0,1)),
  details_submitted INTEGER NOT NULL DEFAULT 0 CHECK (details_submitted IN (0,1)),
  connected_by      TEXT NOT NULL,
  connected_at      TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS breeder_stripe_accounts_account ON breeder_stripe_accounts(account_id);

-- The one-time state value of an OAuth link, so a returning code belongs to the kennel and the
-- person that started it. Stored hashed, used once, good for 30 minutes.
CREATE TABLE IF NOT EXISTS connect_states (
  state_hash  TEXT PRIMARY KEY,
  breeder_id  TEXT NOT NULL REFERENCES breeders(id),
  email       TEXT NOT NULL COLLATE NOCASE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);

-- A family's payment for one puppy (deposit, full price or balance), paid on the breeder's own
-- Stripe account.
CREATE TABLE IF NOT EXISTS family_payments (
  id                       TEXT PRIMARY KEY,
  -- deposit holds the puppy, full is the whole price up front, balance is the price less a paid
  -- deposit, paid from the link the breeder sends the family (deposit_id names that deposit).
  kind                     TEXT NOT NULL DEFAULT 'deposit' CHECK (kind IN ('deposit','full','balance')),
  deposit_id               TEXT REFERENCES family_payments(id),
  -- On a paid deposit, the hash of the newest balance link. A new link replaces the old one.
  balance_token_hash       TEXT UNIQUE,
  puppy_id                 TEXT NOT NULL REFERENCES puppies(id),
  breeder_id               TEXT NOT NULL REFERENCES breeders(id),
  account_id               TEXT NOT NULL,
  livemode                 INTEGER NOT NULL CHECK (livemode IN (0,1)),
  status                   TEXT NOT NULL
                           CHECK (status IN ('creating','open','paid','expired','failed','needs_review')),
  puppy_name               TEXT NOT NULL,
  -- amount_cents is what the family paid: base_cents (deposit, price or balance) plus the card fee
  -- and the sales tax, each its own line on Stripe's page.
  amount_cents             INTEGER NOT NULL CHECK (amount_cents > 0),
  base_cents               INTEGER NOT NULL DEFAULT 0 CHECK (base_cents >= 0),
  card_fee_cents           INTEGER NOT NULL DEFAULT 0 CHECK (card_fee_cents >= 0),
  tax_cents                INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  fee_cents                INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  currency                 TEXT NOT NULL DEFAULT 'usd',
  stripe_session_id        TEXT UNIQUE,
  stripe_payment_intent_id TEXT UNIQUE,
  refunded_cents           INTEGER NOT NULL DEFAULT 0,
  dispute_status           TEXT,
  review_reason            TEXT,
  reserved                 INTEGER NOT NULL DEFAULT 0 CHECK (reserved IN (0,1)),
  created_at               TEXT NOT NULL,
  expires_at               TEXT,
  paid_at                  TEXT,
  updated_at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS family_payments_breeder ON family_payments(breeder_id, created_at);
CREATE INDEX IF NOT EXISTS family_payments_puppy ON family_payments(puppy_id);
CREATE INDEX IF NOT EXISTS family_payments_deposit ON family_payments(deposit_id);

-- Each kennel's choices for online payments, kept apart from the account so unlinking keeps them.
-- card_fee adds a 3% fee to credit card payments (debit and prepaid are then refused), and tax_bp
-- is the sales tax rate in hundredths of a percent, charged on a payment in full and on the
-- balance, never on a deposit, as on Teapup and Sweet Puppy Paws (2026-11-27).
CREATE TABLE IF NOT EXISTS kennel_pay_settings (
  breeder_id  TEXT PRIMARY KEY REFERENCES breeders(id),
  card_fee    INTEGER NOT NULL DEFAULT 0 CHECK (card_fee IN (0,1)),
  tax_bp      INTEGER NOT NULL DEFAULT 0 CHECK (tax_bp >= 0 AND tax_bp <= 1500),
  updated_by  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- While a family is on the payment page the puppy is held, so two families cannot both pay.
-- Subscription plans (migrations/0129, lib/plans.js).
-- One row per kennel that has a plan, or that Amber has given a Premier offer or her own limit.
-- plan_key and status are NULL until the kennel subscribes. status follows the Stripe subscription.
CREATE TABLE IF NOT EXISTS breeder_plans (
  breeder_id             TEXT PRIMARY KEY REFERENCES breeders(id),
  plan_key               TEXT CHECK (plan_key IN ('starter','plus','premier')),
  status                 TEXT CHECK (status IN ('active','past_due','canceled')),
  stripe_subscription_id TEXT UNIQUE,
  livemode               INTEGER NOT NULL DEFAULT 0 CHECK (livemode IN (0,1)),
  -- The end of the month already paid for. A plan that is stopping runs until then.
  current_period_end     TEXT,
  cancel_at_period_end   INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
  -- When a card first failed, cleared when it is paid. Shown in the admin before any listing comes down.
  past_due_since         TEXT,
  -- Amber turns Premier on for a kennel, and only then does its Plan page show Premier.
  premier_enabled        INTEGER NOT NULL DEFAULT 0 CHECK (premier_enabled IN (0,1)),
  -- Puppy Connection lists this kennel's puppies free (migrations/0137). Off until an owner turns it on.
  list_free              INTEGER NOT NULL DEFAULT 0 CHECK (list_free IN (0,1)),
  -- Amber's own limit for a kennel, for above 100. NULL means the plan's limit.
  limit_override         INTEGER CHECK (limit_override > 0),
  started_at             TEXT,
  ended_at               TEXT,
  updated_at             TEXT NOT NULL
);

-- One row per plan invoice Stripe reports paid, for plan income a month in the admin.
CREATE TABLE IF NOT EXISTS plan_invoices (
  stripe_invoice_id TEXT PRIMARY KEY,
  breeder_id        TEXT NOT NULL REFERENCES breeders(id),
  plan_key          TEXT,
  amount_cents      INTEGER NOT NULL,
  livemode          INTEGER NOT NULL DEFAULT 0 CHECK (livemode IN (0,1)),
  paid_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plan_invoices_paid ON plan_invoices(paid_at);
CREATE INDEX IF NOT EXISTS plan_invoices_breeder ON plan_invoices(breeder_id);

CREATE TABLE IF NOT EXISTS family_holds (
  puppy_id    TEXT PRIMARY KEY REFERENCES puppies(id),
  payment_id  TEXT NOT NULL REFERENCES family_payments(id),
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS site_state (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  dirty                INTEGER NOT NULL DEFAULT 0,
  dirty_since          TEXT,
  generation           INTEGER NOT NULL DEFAULT 0,
  published_generation INTEGER NOT NULL DEFAULT 0,
  last_publish_at      TEXT,
  last_publish_sha     TEXT,
  last_error           TEXT
);

-- The last run of each scheduled job (lib/jobs.js), shown in the admin.
-- The breeder link check (lib/jobs.js, links), migration 0006.
CREATE TABLE IF NOT EXISTS link_checks (
  url           TEXT PRIMARY KEY,
  checked_at    TEXT NOT NULL,
  status        INTEGER,
  final_url     TEXT,
  verdict       TEXT NOT NULL CHECK (verdict IN ('ok', 'broken', 'home')),
  failing_since TEXT
);

CREATE TABLE IF NOT EXISTS job_runs (
  job         TEXT PRIMARY KEY,
  last_run_at TEXT NOT NULL,
  last_result TEXT,
  last_error  TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  actor_type  TEXT NOT NULL CHECK (actor_type IN ('breeder','operator','system','stripe')),
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  before_json TEXT,
  after_json  TEXT
);
CREATE INDEX IF NOT EXISTS audit_entity ON audit_log(entity, entity_id);
-- The retention job finds activity older than two years by this (migrations/0060).
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log(at);

CREATE TABLE IF NOT EXISTS email_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  to_addr     TEXT NOT NULL,
  template    TEXT NOT NULL,
  sent_at     TEXT NOT NULL,
  provider_id TEXT,
  status      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS email_log_to ON email_log(to_addr);

-- LOCAL SIMULATION ONLY. Mail bodies (which hold sign-in links) are kept only while
-- EMAIL_MODE is "log", so a developer can open them at /dev/mail. Production never writes
-- here, because a stored sign-in link is a live credential.
CREATE TABLE IF NOT EXISTS dev_mailbox (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  to_addr  TEXT NOT NULL,
  subject  TEXT NOT NULL,
  body     TEXT NOT NULL,
  link     TEXT,
  sent_at  TEXT NOT NULL
);

-- TEST ONLY. Which browser asked for mail to which address, so the open test portal's
-- mailbox shows each visitor only their own messages. The token is a random cookie.
CREATE TABLE IF NOT EXISTS dev_mailbox_owners (
  token      TEXT NOT NULL,
  email      TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (token, email)
);

-- LOCAL SIMULATION ONLY. The stand-in for Stripe's Checkout Session objects, used while
-- PAYMENTS_MODE is "sim". Shaped like the fields fulfillCheckout reads from Stripe.
CREATE TABLE IF NOT EXISTS sim_sessions (
  id                  TEXT PRIMARY KEY,
  status              TEXT NOT NULL CHECK (status IN ('open','complete','expired')),
  payment_status      TEXT NOT NULL CHECK (payment_status IN ('unpaid','paid')),
  client_reference_id TEXT NOT NULL,
  price_id            TEXT NOT NULL,
  quantity            INTEGER NOT NULL,
  unit_amount         INTEGER NOT NULL,
  amount_total        INTEGER NOT NULL,
  currency            TEXT NOT NULL,
  payment_intent      TEXT,
  customer_email      TEXT,
  success_url         TEXT NOT NULL,
  cancel_url          TEXT NOT NULL,
  created             INTEGER NOT NULL,
  expires_at          INTEGER NOT NULL
);

-- LOCAL SIMULATION ONLY. The stand-in for a breeder's Stripe account while PAYMENTS_MODE is "sim"
-- (lib/connect.js), finished by the practice onboarding page.
CREATE TABLE IF NOT EXISTS sim_connect_accounts (
  id                TEXT PRIMARY KEY,
  email             TEXT,
  charges_enabled   INTEGER NOT NULL DEFAULT 0,
  payouts_enabled   INTEGER NOT NULL DEFAULT 0,
  details_submitted INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO site_state (id) VALUES (1);
INSERT OR IGNORE INTO settings (key, value) VALUES
  -- 0 means a paid listing stays up until it is removed (Alex, 2026-10-04: one-time payment).
  -- Any other number is the days a payment buys, and turns on the expiry job and renewals.
  ('listing_days', '0'),
  ('warn_days', '7'),
  ('suspended_listings_visible', '0'),
  ('min_photos', '1'),
  ('terms_version', 'draft-2026-09-30'),
  ('fee_cents', '1499'),
  ('max_photos', '12'),
  -- migrations/0016. The registry list from Amber's Wix Add Puppy form, and the video limits.
  ('registries', 'AKC, AKC Canine Partners, APRI, ACA, CKC, UKC'),
  ('max_videos', '2'),
  ('video_max_seconds', '120'),
  -- migrations/0018. Where a photo that fails the quality check goes: breeder or review.
  ('photo_check_route', 'breeder'),
  -- migrations/0019. Days after adoption that a puppy page leaves the sitemap and becomes noindex.
  ('adopted_index_days', '30'),
  -- migrations/0030. Days with no new photo to the first email, the last email, offline and removed.
  ('inactivity_days', '28,35,42,84'),
  -- migrations/0033. The go-live date the photo clock waits for (Alex, 2026-10-19).
  ('photo_clock_start', '2026-11-01'),
  -- migrations/0084. The photo clock stops at the first warning until Alex lifts it (2026-11-01).
  ('photo_clock_stop', '1'),
  -- migrations/0107. Puppy Connection's share of each family deposit, in percent, 0 until Amber decides.
  ('family_fee_percent', '0'),
  -- migrations/0115. The draft reminder email, off until Alex turns it on, and its first and repeat days.
  ('draft_reminder_on', '0'),
  ('draft_reminder_first_days', '2'),
  ('draft_reminder_repeat_days', '7');
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('breed_alert_form_on', '0'),
  ('breed_alert_send_on', '0');

-- Plan P3.4. The terms start as Amber's placeholder, marked, both as the version on file and
-- as the first draft. The admin's Terms screen replaces the draft and publishes new versions.
INSERT OR IGNORE INTO terms_versions (version, body, updated_at, updated_by, published_at, published_by) VALUES
  ('draft-2026-09-30', 'REPLACE THIS: the listing terms, in Amber''s own words (build spec section 14). Nothing has been written here on her behalf.',
   '2026-09-30T00:00:00Z', 'setup', '2026-09-30T00:00:00Z', 'setup'),
  -- The draft is Amber's listing terms of 2026-10-25 with her photo standard of 2026-10-19, as
  -- migrations/0058 writes it on staging, waiting to be published from the Terms screen.
  ('draft', '1. Essential breeder listing terms' || char(10) ||
    '1. Accurate and honest listings' || char(10) ||
    'Breeders agree to provide accurate information about each puppy, including breed, date of birth, sex, price, availability, parent information, and any health information they choose or are required to disclose. Photos and descriptions should fairly represent the puppy being advertised.' || char(10) ||
    '2. Puppy care and well-being' || char(10) ||
    'Breeders agree to provide appropriate food, housing, veterinary care, socialization, and humane treatment for their dogs and puppies, in accordance with applicable laws and regulations.' || char(10) ||
    '3. Health information and documentation' || char(10) ||
    'Breeders agree to disclose known health concerns and provide accurate information about veterinary care, vaccinations, health testing, and health guarantees as applicable. They must not misrepresent certifications, registrations, test results, or veterinary records.' || char(10) ||
    '4. Communication with prospective buyers' || char(10) ||
    'Breeders agree to communicate respectfully, answer reasonable questions, and provide prospective families with the information they need to make an informed decision. Buyers and breeders are encouraged to discuss expectations before making arrangements.' || char(10) ||
    '5. Keeping listings current' || char(10) ||
    'Breeders agree to update listings when prices or availability change and promptly mark puppies as pending or sold when appropriate. Puppy Connection may remove or deactivate outdated listings.' || char(10) ||
    '6. Legal and ethical compliance' || char(10) ||
    'Breeders are responsible for complying with applicable animal welfare, licensing, sales, consumer protection, and other relevant laws. They must have the authority and any required permissions to advertise the puppies they list.' || char(10) ||
    '2. Protecting Puppy Connection' || char(10) ||
    'These terms are especially important because Puppy Connection connects buyers and breeders but does not sell or own the puppies.' || char(10) ||
    '' || char(10) ||
    '* Independent breeders: Each breeder operates independently and is responsible for their puppies, representations, contracts, pricing, health guarantees, and sales.' || char(10) ||
    '* No guarantee of a transaction: A listing on Puppy Connection does not guarantee a puppy''s health, temperament, availability, or suitability for a particular family.' || char(10) ||
    '* Direct buyer-breeder transactions: Buyers and breeders arrange purchase terms and payments directly with each other. Puppy Connection is not a party to their puppy sale agreement.' || char(10) ||
    '* Listing review and removal: Puppy Connection may review listings and suspend or remove listings or accounts that violate its terms, contain misleading information, or raise legitimate concerns.' || char(10) ||
    '* Listing fees: Breeders agree to the published listing fees and payment terms. Fees for advertising services are separate from payments for puppies, and any refund policy should be clearly disclosed.' || char(10) ||
    '* Privacy and permission: Breeders confirm they have permission to share submitted photos, videos, and other content and agree to the site''s privacy policy and applicable data practices.' || char(10) ||
    '* No circumvention of buyer protections: Breeders agree not to mislead buyers about payment arrangements, contractual terms, or the identity of the person or business selling the puppy.' || char(10) ||
    '' || char(10) ||
    'Photo standard. Photos must be high quality, not blurry, and show the puppy clearly with no signs of illness or distress. A listing that falls short can be taken offline by Puppy Connection until proper photos are uploaded.' || char(10) ||
    '' || char(10) ||
    'Puppy Connection Breeder Listing Agreement' || char(10) ||
    'By submitting a puppy listing to Puppy Connection, I confirm that:' || char(10) ||
    '' || char(10) ||
    '* The information and materials I provide are accurate to the best of my knowledge, and I have permission to use the photos and other content submitted.' || char(10) ||
    '* I will provide appropriate care for my dogs and puppies and communicate honestly about their health, background, and availability.' || char(10) ||
    '* I will keep my listings current and communicate respectfully with prospective buyers.' || char(10) ||
    '* I am responsible for complying with applicable laws and for the puppies I advertise, including my pricing, sales agreements, health disclosures, and any health guarantees I provide.' || char(10) ||
    '* I understand that Puppy Connection is an advertising and connection platform, not the seller or owner of the puppies. Puppy sales, payments, and agreements are arranged directly between buyers and breeders.' || char(10) ||
    '* I understand that Puppy Connection may review, decline, deactivate, or remove listings that do not comply with its published terms and policies.' || char(10) ||
    '* I agree to the Puppy Connection Terms of Service, Privacy Policy, and applicable listing fees.' || char(10) ||
    '' || char(10) ||
    'I understand that these guidelines help Puppy Connection provide a useful, welcoming place for breeders and families to connect.',
   '2026-09-30T00:00:00Z', 'setup', NULL, NULL);

-- What the public may see. The exporter reads only these views (spec 4.1).
DROP VIEW IF EXISTS public_guarantees;
DROP VIEW IF EXISTS public_documents;
DROP VIEW IF EXISTS public_parents;
DROP VIEW IF EXISTS public_litters;
DROP VIEW IF EXISTS public_puppies;
DROP VIEW IF EXISTS public_breeders;

CREATE VIEW public_breeders AS
SELECT p.breeder_id, p.business_name, p.slug, p.public_phone, p.public_email,
       p.website_url, p.city, p.state, p.description, p.logo_key, p.kennel_key, p.facebook_url
FROM breeder_profiles p JOIN breeders b ON b.id = p.breeder_id
WHERE p.slug IS NOT NULL
  AND (b.status = 'approved'
       OR (b.status = 'suspended'
           AND (SELECT value FROM settings WHERE key = 'suspended_listings_visible') = '1'));

CREATE VIEW public_puppies AS
SELECT pu.id, pu.breeder_id, pu.litter_id, pu.slug, pu.name, pu.sex, pu.color,
       pu.price_cents, pu.deposit_cents, pu.description, pu.breeder_url, pu.includes_json,
       pu.hypoallergenic, pu.availability, pu.published_at, pu.expires_at,
       -- Plan P4.3 (migrations/0004). The old Wix product slug, for the site's 301 map.
       pu.legacy_slug,
       -- migrations/0009. The coat type.
       pu.coat,
       -- migrations/0016. More puppy details.
       pu.registry, pu.markings, pu.health_notes, pu.vaccinations, pu.deworming, pu.disclosures, pu.deposit_url,
       -- migrations/0019. When it was marked adopted.
       pu.placed_at,
       -- migrations/0103. Socialization.
       pu.socialization,
       -- migrations/0135. The breeder's application.
       pu.apply_url
FROM puppies pu JOIN public_breeders pb ON pb.breeder_id = pu.breeder_id
WHERE pu.publication_state = 'published'
  AND pu.payment_state IN ('paid','comped')
  AND pu.operator_hold = 0
  AND (pu.expires_at IS NULL OR pu.expires_at > strftime('%Y-%m-%dT%H:%M:%SZ','now'));

CREATE VIEW public_litters AS
SELECT l.id, l.breeder_id, l.breed_id, l.born_on, l.ready_on, l.mom_weight_lb,
       l.dad_weight_lb, l.description, l.mom_id, l.dad_id
FROM litters l
WHERE l.archived_at IS NULL
  AND EXISTS (SELECT 1 FROM public_puppies pp WHERE pp.litter_id = l.id);

-- migrations/0050. Only parents on a public litter, and only public documents of public puppies and parents.
CREATE VIEW public_parents AS
SELECT d.id, d.breeder_id, d.sex, d.name, d.breed, d.registry, d.registration, d.health_tests_json,
       d.health_other, d.pedigree, d.photo_key, d.photo_width, d.photo_height, d.focus_x, d.focus_y
FROM parent_dogs d
WHERE d.id IN (SELECT mom_id FROM public_litters UNION SELECT dad_id FROM public_litters);
CREATE VIEW public_documents AS
SELECT doc.id, doc.puppy_id, doc.parent_id, doc.kind, doc.title, doc.content_type, doc.r2_key
FROM documents doc
WHERE doc.visibility = 'public' AND doc.r2_key LIKE 'docs/%'
  AND (doc.puppy_id IN (SELECT id FROM public_puppies) OR doc.parent_id IN (SELECT id FROM public_parents));
-- migrations/0105. A kennel's guarantee, only when marked for families and the kennel is public.
CREATE VIEW public_guarantees AS
SELECT g.breeder_id, g.title, g.content_type, g.r2_key
FROM breeder_guarantees g
WHERE g.visibility = 'public' AND g.breeder_id IN (SELECT breeder_id FROM public_breeders);


-- Puppy Connection's own mailing list (migrations/0011_mailing_list.sql). Nothing sends to it
-- until real email is set up. An unsubscribed row is kept so an import cannot re-add the person.
-- A 'contact' is a Wix contact who never subscribed, kept with no list email (migrations/0028).
CREATE TABLE IF NOT EXISTS subscribers (
  id               TEXT PRIMARY KEY,
  email            TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name             TEXT,
  -- Empty once an address unsubscribes (migrations/0060, lib/retention.js).
  source           TEXT CHECK (source IS NULL OR source IN ('site','import','admin')),
  status           TEXT NOT NULL DEFAULT 'subscribed' CHECK (status IN ('subscribed','unsubscribed','contact')),
  unsub_token      TEXT NOT NULL UNIQUE,
  created_at       TEXT NOT NULL,
  unsubscribed_at  TEXT,
  import_batch     TEXT,
  -- migrations/0109. The mailing list the address is on (mailing_lists.id). Everyone is on the family list unless
  -- an owner moves them or imports them into another list. No REFERENCES, as the column was added by ALTER.
  list_id          TEXT NOT NULL DEFAULT 'family'
);
CREATE INDEX IF NOT EXISTS subscribers_status ON subscribers(status, created_at);
CREATE INDEX IF NOT EXISTS subscribers_list ON subscribers(list_id, status);

-- migrations/0109. Named mailing lists (Alex, 2026-12-09). 'family' is the family mailing list and the default.
CREATE TABLE IF NOT EXISTS mailing_lists (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL,
  created_by TEXT
);
INSERT OR IGNORE INTO mailing_lists (id, name, created_at, created_by) VALUES ('family', 'Family mailing list', '2026-12-09T16:38:47Z', NULL);

-- Sending to the mailing list (migrations/0012_campaigns.sql).
CREATE TABLE IF NOT EXISTS campaigns (
  id              TEXT PRIMARY KEY,
  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sending','sent')),
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  send_started_at TEXT,
  sent_at         TEXT,
  total           INTEGER NOT NULL DEFAULT 0,
  sent_count      INTEGER NOT NULL DEFAULT 0,
  failed_count    INTEGER NOT NULL DEFAULT 0,
  -- migrations/0040. Subscribers only, or all contacts who have not unsubscribed, or (migrations/0092) the people
  -- picked on the draft in campaign_picks, or (migrations/0108) a breeder email: 'breeders' for everyone who signs
  -- in for an approved kennel, 'breeder' for one kennel named in campaign_kennel. A breeder email's audience is set
  -- when its draft is made.
  audience        TEXT NOT NULL DEFAULT 'subscribers' CHECK (audience IN ('subscribers','all','selected','breeders','breeder')),
  -- migrations/0109. The mailing list a list email goes to, NULL for the family list. Breeder emails leave it NULL.
  list_id         TEXT
);

CREATE TABLE IF NOT EXISTS campaign_sends (
  campaign_id   TEXT NOT NULL REFERENCES campaigns(id),
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
  provider_id   TEXT,
  error         TEXT,
  sent_at       TEXT,
  PRIMARY KEY (campaign_id, subscriber_id)
);
CREATE INDEX IF NOT EXISTS campaign_sends_pending ON campaign_sends(campaign_id, status);

-- migrations/0108. Breeder emails (Alex, 2026-12-05). Each breeder address's own link for stopping announcement
-- emails, the kennel a one-kennel email goes to, and one send row per address, so a person who signs in for
-- several kennels gets one copy. No foreign key to breeders, so the retention job can remove an account.
CREATE TABLE IF NOT EXISTS breeder_mail_prefs (
  email                TEXT PRIMARY KEY COLLATE NOCASE,
  token                TEXT NOT NULL UNIQUE,
  created_at           TEXT NOT NULL,
  announcements_off_at TEXT
);

-- migrations/0115. Draft reminder emails (Amber via Alex, 2026-12-12). One row per kennel, claimed before a reminder
-- goes, and each address that turned the reminders off. No foreign key to breeders, so retention can remove an account.
-- migrations/0131. Breed alerts (Alex, 2026-12-27, lib/breed-alerts.js).
CREATE TABLE IF NOT EXISTS breed_alert_people (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token      TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_day   TEXT
);

CREATE TABLE IF NOT EXISTS breed_alert_breeds (
  person_id  TEXT NOT NULL,
  breed_id   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (person_id, breed_id)
);
CREATE INDEX IF NOT EXISTS breed_alert_breeds_breed ON breed_alert_breeds(breed_id);

CREATE TABLE IF NOT EXISTS breed_alert_sends (
  person_id   TEXT NOT NULL,
  puppy_id    TEXT NOT NULL,
  sent_at     TEXT NOT NULL,
  provider_id TEXT,
  PRIMARY KEY (person_id, puppy_id)
);
CREATE INDEX IF NOT EXISTS breed_alert_sends_provider ON breed_alert_sends(provider_id);

CREATE TABLE IF NOT EXISTS breed_alert_signups (
  day      TEXT NOT NULL,
  breed_id TEXT NOT NULL,
  n        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, breed_id)
);

CREATE TABLE IF NOT EXISTS draft_reminders (
  breeder_id    TEXT PRIMARY KEY,
  first_sent_at TEXT NOT NULL,
  last_sent_at  TEXT NOT NULL,
  sends         INTEGER NOT NULL DEFAULT 1,
  last_puppies  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS draft_reminder_stops (
  email      TEXT PRIMARY KEY COLLATE NOCASE,
  stopped_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaign_kennel (
  campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
  breeder_id  TEXT NOT NULL,
  kennel      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS campaign_kennel_breeder ON campaign_kennel(breeder_id);

CREATE TABLE IF NOT EXISTS breeder_campaign_sends (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  email       TEXT NOT NULL COLLATE NOCASE,
  name        TEXT,
  kennel      TEXT,
  breeder_id  TEXT,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
  provider_id TEXT,
  error       TEXT,
  sent_at     TEXT,
  PRIMARY KEY (campaign_id, email)
);
CREATE INDEX IF NOT EXISTS breeder_campaign_sends_pending ON breeder_campaign_sends(campaign_id, status);
CREATE INDEX IF NOT EXISTS breeder_campaign_sends_breeder ON breeder_campaign_sends(breeder_id);

-- migrations/0111. What happened to each list and breeder email after it was sent (Alex, 2026-12-10, lib/email-results.js).
CREATE TABLE IF NOT EXISTS campaign_results (
  campaign_id  TEXT PRIMARY KEY REFERENCES campaigns(id),
  delivered    INTEGER NOT NULL DEFAULT 0,
  bounced      INTEGER NOT NULL DEFAULT 0,
  complained   INTEGER NOT NULL DEFAULT 0,
  opened       INTEGER NOT NULL DEFAULT 0,
  clicked      INTEGER NOT NULL DEFAULT 0,
  unsubscribed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS campaign_events (
  campaign_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('delivered','bounced','complained','opened','clicked','unsubscribed')),
  at          TEXT NOT NULL,
  PRIMARY KEY (provider_id, kind)
);
CREATE INDEX IF NOT EXISTS campaign_events_campaign ON campaign_events(campaign_id);

CREATE INDEX IF NOT EXISTS campaign_sends_provider ON campaign_sends(provider_id);
CREATE INDEX IF NOT EXISTS breeder_campaign_sends_provider ON breeder_campaign_sends(provider_id);

-- migrations/0092. The people ticked on a draft for a send to selected people (Alex, 2026-11-05).
CREATE TABLE IF NOT EXISTS campaign_picks (
  campaign_id   TEXT NOT NULL REFERENCES campaigns(id),
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id),
  picked_at     TEXT NOT NULL,
  PRIMARY KEY (campaign_id, subscriber_id)
);

-- Launch checklist (workplan A17). The items Alex and Amber work through to go-live and the
-- Gate 1, 2 and 3 additions. Status, owner and parts live here, and the workplan keeps the
-- detail and evidence (ops/checklist.mjs compares the two). Nothing is ever deleted: an item or
-- part leaves the list by archived_at, and only Alex may archive. Every write is in audit_log
-- under entity checklist_item. ref is the workplan id and is never shown on the screen.
-- An area groups items that are handled together (migrations/0044), listed in the order that
-- unblocks the most. An item has at most one, and one with none groups under its section.
CREATE TABLE IF NOT EXISTS checklist_areas (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  position   INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS checklist_items (
  id            TEXT PRIMARY KEY,
  ref           TEXT UNIQUE,
  section       TEXT NOT NULL CHECK (section IN ('launch','gate1','gate2','gate3')),
  position      INTEGER NOT NULL,
  title         TEXT NOT NULL,
  description   TEXT,
  owner         TEXT NOT NULL CHECK (owner IN ('Alex','Amber','Luke','Claude')),
  status        TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','waiting','done')),
  waiting_on    TEXT,
  waiting_owner TEXT CHECK (waiting_owner IS NULL OR waiting_owner IN ('Alex','Amber','Luke','Claude')),
  done_at       TEXT,
  done_by       TEXT,
  archived_at   TEXT,
  archived_by   TEXT,
  created_at    TEXT NOT NULL,
  created_by    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  area          TEXT REFERENCES checklist_areas(id)
);
CREATE INDEX IF NOT EXISTS checklist_items_section ON checklist_items(section, position);
CREATE TABLE IF NOT EXISTS checklist_parts (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL REFERENCES checklist_items(id),
  position    INTEGER NOT NULL,
  title       TEXT NOT NULL,
  owner       TEXT NOT NULL CHECK (owner IN ('Alex','Amber','Luke','Claude')),
  done_at     TEXT,
  done_by     TEXT,
  archived_at TEXT,
  archived_by TEXT,
  created_at  TEXT NOT NULL,
  created_by  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS checklist_parts_item ON checklist_parts(item_id, position);
CREATE TABLE IF NOT EXISTS checklist_comments (
  id           TEXT PRIMARY KEY,
  item_id      TEXT NOT NULL REFERENCES checklist_items(id),
  author       TEXT NOT NULL,
  author_email TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS checklist_comments_item ON checklist_comments(item_id, created_at);
-- Which checklist names an operator address acts as. The shared address is 'Amber,Luke'.
CREATE TABLE IF NOT EXISTS checklist_signers (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  names TEXT NOT NULL
);
-- end of launch checklist
-- Failure alerts, at most one of each kind an hour (migrations/0040, lib/mail.js alertOnce).
CREATE TABLE IF NOT EXISTS alert_state (
  kind         TEXT PRIMARY KEY,
  last_sent_at TEXT,
  held         INTEGER NOT NULL DEFAULT 0,
  held_since   TEXT,
  last_title   TEXT,
  last_detail  TEXT
);
