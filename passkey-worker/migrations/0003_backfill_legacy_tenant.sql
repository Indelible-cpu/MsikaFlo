-- Backfill existing legacy single-tenant passkeys to Tenant #1 (jef-investment)
UPDATE passkeys SET tenant_id = 'jef-investment' WHERE tenant_id IS NULL;
