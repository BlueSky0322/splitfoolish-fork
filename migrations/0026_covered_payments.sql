-- Taking on what someone else owes ("Ryan covers Lucy's 50"): a payment row like any
-- other to the balances (from_person_id owes that much less, to_person_id that much more),
-- marked so it never reads as money Lucy gave Ryan. Every payment so far was a real one.
ALTER TABLE payments ADD COLUMN covered INTEGER NOT NULL DEFAULT 0
  CHECK (covered IN (0, 1));
