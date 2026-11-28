-- Whether GitHub served each repository as private when it was collected.
-- NULL for snapshots taken before this column: unknown, never counted as
-- open source.
ALTER TABLE github_snapshots ADD COLUMN private INTEGER CHECK (private IN (0, 1));
