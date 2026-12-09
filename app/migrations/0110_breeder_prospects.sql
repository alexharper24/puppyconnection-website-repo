-- Alex, 2026-12-09. The breeder addresses Amber imported through the mailing list import on 2026-12-09 at 16:26 UTC,
-- import batch 01M9DT1PN4GJGJ47D1VB4F5GWX, move from the family mailing list to a list called "Breeder prospects",
-- so a family email no longer reaches them. Read from production at 16:30 UTC the same day: 37 addresses, all
-- subscribed, all from that import. Nothing else about them changes, so each keeps its state and unsubscribe link.
-- The site does not show the mailing list, so no publish marker.
--
-- Needs migrations/0109. Safe to run twice: the list is made only when no list has that name, the move only takes
-- rows still on the family list, and the audit row is written only while such rows remain.
-- Generated 2026-12-09T16:59:08Z.

INSERT OR IGNORE INTO mailing_lists (id, name, created_at, created_by) VALUES ('01M9DVX70N6JN9MCHNFD3FZ5T9', 'Breeder prospects', '2026-12-09T16:59:08Z', 'claude');

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-09T16:59:08Z', 'operator', 'claude', 'subscriber.move', 'mailing_list', l.id,
         json_object('list', 'family', 'batch', '01M9DT1PN4GJGJ47D1VB4F5GWX'),
         json_object('list', l.name, 'moved', (SELECT COUNT(*) FROM subscribers WHERE import_batch = '01M9DT1PN4GJGJ47D1VB4F5GWX' AND list_id = 'family'),
                     'why', 'breeder addresses imported 2026-12-09, moved by Alex''s request so family emails skip them')
    FROM mailing_lists l
   WHERE l.name = 'Breeder prospects'
     AND EXISTS (SELECT 1 FROM subscribers WHERE import_batch = '01M9DT1PN4GJGJ47D1VB4F5GWX' AND list_id = 'family');

UPDATE subscribers SET list_id = (SELECT id FROM mailing_lists WHERE name = 'Breeder prospects')
 WHERE import_batch = '01M9DT1PN4GJGJ47D1VB4F5GWX' AND list_id = 'family';
