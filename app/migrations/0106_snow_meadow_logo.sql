-- Alex, 2026-11-28. Snow Meadow Goldens uploaded a phone screenshot of their Wix page as their logo,
-- with the status bar, address bar and close button around it. The logo was cropped to its drawing
-- and lettering on a white ground, and both copies were put in R2 beside the old one under new keys:
-- brand/01M818FY97CXZGTAKYNPCBNHDR/logo-20261128clean.jpg and its .card copy (640 px). The old
-- screenshot stays in R2. This points the profile at the new key, the way the portal's own upload
-- does, with an audit row and the publish marker. Safe to run twice: every write is guarded on the
-- profile still naming the old key, and the publish marker comes first, guarded the same way.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-11-28T22:48:54Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM breeder_profiles WHERE breeder_id = '01M818FY97CXZGTAKYNPCBNHDR'
    AND logo_key = 'brand/01M818FY97CXZGTAKYNPCBNHDR/logo-01M818WAS7HV4K5D7YJHG86PG1.jpg');
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-11-28T22:48:54Z', 'operator', 'claude', 'profile.logo.add', 'breeder', '01M818FY97CXZGTAKYNPCBNHDR',
    json_object('key', logo_key),
    json_object('key', 'brand/01M818FY97CXZGTAKYNPCBNHDR/logo-20261128clean.jpg', 'bytes', 120942, 'why', 'screenshot cropped to the logo, asked for by Alex 2026-11-28')
  FROM breeder_profiles WHERE breeder_id = '01M818FY97CXZGTAKYNPCBNHDR'
    AND logo_key = 'brand/01M818FY97CXZGTAKYNPCBNHDR/logo-01M818WAS7HV4K5D7YJHG86PG1.jpg';
UPDATE breeder_profiles SET logo_key = 'brand/01M818FY97CXZGTAKYNPCBNHDR/logo-20261128clean.jpg', updated_at = '2026-11-28T22:48:54Z'
  WHERE breeder_id = '01M818FY97CXZGTAKYNPCBNHDR'
    AND logo_key = 'brand/01M818FY97CXZGTAKYNPCBNHDR/logo-01M818WAS7HV4K5D7YJHG86PG1.jpg';
