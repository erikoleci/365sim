-- A cancelled ticket is deleted (ticket + legs). From now on the cancellation keeps a snapshot of both, so the super admin can put it back
-- from the "Anulime" tab if it was cancelled by mistake. Older cancellations have no snapshot (their legs are gone) and cannot be restored.
ALTER TABLE ticket_cancellations ADD COLUMN IF NOT EXISTS snapshot JSONB;
ALTER TABLE ticket_cancellations ADD COLUMN IF NOT EXISTS restored_at BIGINT;
ALTER TABLE ticket_cancellations ADD COLUMN IF NOT EXISTS restored_by TEXT;
