-- Multi-tenant support for MsikaFlo Passkeys (backward compatible with existing rows)
ALTER TABLE passkeys ADD COLUMN tenant_id TEXT;
CREATE INDEX IF NOT EXISTS idx_passkeys_tenant_user ON passkeys(tenant_id, user_id);
