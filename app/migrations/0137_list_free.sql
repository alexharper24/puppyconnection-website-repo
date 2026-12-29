-- Alex, 2026-12-29. A switch on a kennel's Plan panel that lists its puppies free. While it is on, a puppy
-- goes live with no payment step, from the portal and from the kennel's own website editor alike, and is
-- recorded as a free listing (puppies.payment_state comped, comp_basis free). It is off for every kennel.
-- This runs once. A second run stops on "duplicate column name: list_free" and changes nothing.
ALTER TABLE breeder_plans ADD COLUMN list_free INTEGER NOT NULL DEFAULT 0 CHECK (list_free IN (0,1));
