-- AlterTable
ALTER TABLE "Flag" ADD COLUMN "clientSide" BOOLEAN NOT NULL DEFAULT false;

-- When the deployment runs the application as a separate role (switchyard_app), grant it only what it
-- needs. Migrations keep running as the owner. Without UPDATE, DELETE or TRUNCATE on "AuditLog", and
-- without owning the table, the application cannot disable the append-only triggers either.
-- Later migrations that add tables must grant them the same way.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'switchyard_app') THEN
    GRANT USAGE ON SCHEMA public TO switchyard_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "User", "Session", "Environment", "Flag", "FlagEnvironment", "Segment", "ApiKey" TO switchyard_app;
    GRANT SELECT, INSERT ON "AuditLog" TO switchyard_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO switchyard_app;
  END IF;
END
$$;
