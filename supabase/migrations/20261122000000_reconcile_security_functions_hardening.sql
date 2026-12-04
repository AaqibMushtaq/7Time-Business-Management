-- ============================================================================
-- MIGRATION: 20261122000000_reconcile_security_functions_hardening.sql
-- Purpose: Forward-only reconciliation of security hardening from 20261101020000
--          for production environment compatibility.
-- Safety:
--   1. Hardens has_workspace_access(UUID) and is_super_admin() with
--      SECURITY DEFINER, SET search_path = public, pg_temp, and OWNER TO postgres.
--   2. Revokes PUBLIC and anon EXECUTE grants, allowing only authenticated & service_role.
--   3. Enforces active profile and active workspace checks.
--   4. Scopes SUPER_ADMIN bypass in has_workspace_access(UUID) strictly to active
--      BUSINESS workspaces so other users' PERSONAL workspaces remain isolated.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.has_workspace_access(p_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id UUID;
    v_is_active BOOLEAN;
    v_role TEXT;
BEGIN
    IF p_workspace_id IS NULL THEN
        RETURN FALSE;
    END IF;

    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    SELECT is_active, system_role
    INTO v_is_active, v_role
    FROM public.profiles
    WHERE id = v_user_id;

    IF v_is_active IS NOT TRUE THEN
        RETURN FALSE;
    END IF;

    -- Super Admin has operational access to all active BUSINESS (enterprise) workspaces.
    -- Access to PERSONAL workspaces still requires explicit active membership so user
    -- personal workspaces remain private.
    IF v_role = 'SUPER_ADMIN' THEN
        IF EXISTS (
            SELECT 1
            FROM public.workspaces w
            WHERE w.id = p_workspace_id
              AND w.is_active = true
              AND w.workspace_type = 'BUSINESS'
        ) THEN
            RETURN TRUE;
        END IF;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.workspace_members wm
        JOIN public.workspaces w ON w.id = wm.workspace_id
        WHERE wm.workspace_id = p_workspace_id
          AND wm.user_id = v_user_id
          AND wm.is_active = true
          AND w.is_active = true
    );
END;
$$;

ALTER FUNCTION public.has_workspace_access(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.has_workspace_access(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_workspace_access(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.has_workspace_access(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_workspace_access(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = v_user_id
          AND system_role = 'SUPER_ADMIN'
          AND is_active = true
    );
END;
$$;

ALTER FUNCTION public.is_super_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO service_role;

NOTIFY pgrst, 'reload schema';
