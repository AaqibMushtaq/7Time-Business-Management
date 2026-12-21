-- ============================================================================
-- MIGRATION: 20261209000000_harden_sync_personal_workspace_name_acl.sql
-- Purpose: Remediate Supabase Advisor 0028_anon_security_definer_function_executable
--          (and 0029_authenticated_security_definer_function_executable) on
--          trigger function public.sync_personal_workspace_name().
--
-- Background:
--   20261103160000_sync_personal_workspace_names.sql created SECURITY DEFINER
--   trigger function public.sync_personal_workspace_name() with SET search_path = public
--   without revoking default PUBLIC / anon / authenticated EXECUTE privileges.
--   Trigger execution by trg_sync_personal_workspace_name on public.profiles
--   does not require direct RPC EXECUTE privilege for anon or authenticated callers.
--
-- Safety:
--   - Additive/forward-only privilege hardening only.
--   - Pins OWNER TO postgres and SET search_path = public, pg_temp.
--   - Revokes direct RPC EXECUTE from PUBLIC, anon, and authenticated callers
--     while explicitly preserving service_role EXECUTE (consistent with sister
--     hardened trigger functions in production and Edge Function workflows).
--   - Preserves trigger execution when profiles.full_name is updated.
--   - STATUS: LOCAL PROPOSAL ONLY — DO NOT APPLY TO PRODUCTION WITHOUT AUTHORIZATION.
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = 'sync_personal_workspace_name'
          AND p.pronargs = 0
    ) THEN
        RAISE EXCEPTION 'Precondition Failed: public.sync_personal_workspace_name() not found. Verify 20261103160000_sync_personal_workspace_names.sql.';
    END IF;
END $$;

ALTER FUNCTION public.sync_personal_workspace_name() OWNER TO postgres;
ALTER FUNCTION public.sync_personal_workspace_name() SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION public.sync_personal_workspace_name() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_personal_workspace_name() TO service_role;

NOTIFY pgrst, 'reload schema';
