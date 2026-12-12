-- Alex, 2026-12-12. Which link each click on the public site was, kept so the breeder report can show the
-- split later. The report and the admin keep showing one click number. lib/stats.js adds a row per page per
-- day per kind after the main click count: website, phone, email, facebook, breeder_page, reserve, deposit,
-- or unknown for a page still holding the older script. page is 'puppy:<id>' for a puppy page, as in
-- page_source_stats, and the file name for any other page. Nothing about the visitor is stored.
--
-- Schema only and safe to run twice.
CREATE TABLE IF NOT EXISTS click_kinds (
  page     TEXT NOT NULL,
  day      TEXT NOT NULL,
  kind     TEXT NOT NULL,
  clicks   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (page, day, kind)
);
