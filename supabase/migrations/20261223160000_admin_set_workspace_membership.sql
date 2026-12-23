-- ============================================================================
-- ADMIN RPCs: WORKSPACE MEMBERSHIP, ROLE ASSIGNMENT & SALES COUNTER PRESET
-- ============================================================================
-- Forward-only migration (separate from already-applied 20261223000000).
-- Eliminates Edge Function drift so SUPER_ADMIN role/workspace changes work
-- immediately via PostgreSQL RPCs.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_set_workspace_membership(
    p_user_id UUID,
    p_workspace_id UUID,
    p_role TEXT DEFAULT 'MEMBER',
    p_remove BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT := UPPER(COALESCE(NULLIF(TRIM(p_role), ''), 'MEMBER'));
    v_ws RECORD;
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid()
          AND system_role = 'SUPER_ADMIN'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Forbidden: active SUPER_ADMIN access required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_user_id IS NULL OR p_workspace_id IS NULL THEN
        RAISE EXCEPTION 'user_id and workspace_id are required.'
            USING ERRCODE = '22004';
    END IF;

    SELECT id, owner_id, workspace_type, name
    INTO v_ws
    FROM public.workspaces
    WHERE id = p_workspace_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Workspace not found.'
            USING ERRCODE = 'P0002';
    END IF;

    IF p_remove THEN
        IF v_ws.owner_id = p_user_id AND v_ws.workspace_type = 'PERSONAL' THEN
            RAISE EXCEPTION 'Cannot remove a user from their own PERSONAL workspace.'
                USING ERRCODE = '22023';
        END IF;

        IF v_ws.owner_id = p_user_id THEN
            RAISE EXCEPTION 'Cannot remove the workspace owner.'
                USING ERRCODE = '22023';
        END IF;

        UPDATE public.workspace_members
        SET is_active = false
        WHERE workspace_id = p_workspace_id
          AND user_id = p_user_id;

        RETURN jsonb_build_object(
            'success', true,
            'removed', true,
            'user_id', p_user_id,
            'workspace_id', p_workspace_id
        );
    END IF;

    IF v_role NOT IN ('OWNER', 'ADMIN', 'MEMBER', 'VIEWER') THEN
        RAISE EXCEPTION 'Invalid workspace role "%". Allowed: OWNER, ADMIN, MEMBER, VIEWER.', v_role
            USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.workspace_members (
        workspace_id,
        user_id,
        role,
        is_active
    ) VALUES (
        p_workspace_id,
        p_user_id,
        v_role,
        true
    )
    ON CONFLICT (workspace_id, user_id)
    DO UPDATE SET
        role = EXCLUDED.role,
        is_active = true;

    RETURN jsonb_build_object(
        'success', true,
        'user_id', p_user_id,
        'workspace_id', p_workspace_id,
        'role', v_role
    );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_workspace_membership(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_workspace_membership(UUID, UUID, TEXT, BOOLEAN) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_set_access_preset(
    p_user_id UUID,
    p_preset TEXT,
    p_business_workspace_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_preset TEXT := UPPER(COALESCE(NULLIF(TRIM(p_preset), ''), 'STANDARD'));
    v_target_role TEXT;
    v_biz_ws_id UUID := p_business_workspace_id;
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid()
          AND system_role = 'SUPER_ADMIN'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Forbidden: active SUPER_ADMIN access required.'
            USING ERRCODE = '42501';
    END IF;

    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'user_id is required.' USING ERRCODE = '22004';
    END IF;

    IF v_preset NOT IN ('SALES_COUNTER', 'STANDARD') THEN
        RAISE EXCEPTION 'Invalid access preset "%". Allowed: SALES_COUNTER, STANDARD.', v_preset
            USING ERRCODE = '22023';
    END IF;

    SELECT system_role INTO v_target_role
    FROM public.profiles
    WHERE id = p_user_id;

    IF v_target_role = 'SUPER_ADMIN' THEN
        RAISE EXCEPTION 'Super Administrator access role cannot be downgraded.'
            USING ERRCODE = '22023';
    END IF;

    IF v_preset = 'SALES_COUNTER' THEN
        INSERT INTO public.user_module_entitlements (
            user_id,
            module_id,
            is_enabled,
            granted_by,
            granted_at
        )
        SELECT
            p_user_id,
            mc.id,
            (mc.id = 'shop_sales_counter'),
            auth.uid(),
            NOW()
        FROM public.module_catalog mc
        ON CONFLICT (user_id, module_id)
        DO UPDATE SET
            is_enabled = EXCLUDED.is_enabled,
            granted_by = EXCLUDED.granted_by,
            granted_at = EXCLUDED.granted_at;

        IF v_biz_ws_id IS NULL THEN
            SELECT id INTO v_biz_ws_id
            FROM public.workspaces
            WHERE workspace_type = 'BUSINESS'
              AND is_active = true
            ORDER BY created_at ASC
            LIMIT 1;
        END IF;

        IF v_biz_ws_id IS NOT NULL THEN
            INSERT INTO public.workspace_members (
                workspace_id,
                user_id,
                role,
                is_active
            ) VALUES (
                v_biz_ws_id,
                p_user_id,
                'MEMBER',
                true
            )
            ON CONFLICT (workspace_id, user_id)
            DO UPDATE SET
                role = CASE
                    WHEN public.workspace_members.role IN ('OWNER', 'ADMIN') THEN public.workspace_members.role
                    ELSE 'MEMBER'
                END,
                is_active = true;
        END IF;
    ELSE
        INSERT INTO public.user_module_entitlements (
            user_id,
            module_id,
            is_enabled,
            granted_by,
            granted_at
        ) VALUES (
            p_user_id,
            'shop_sales_counter',
            false,
            auth.uid(),
            NOW()
        )
        ON CONFLICT (user_id, module_id)
        DO UPDATE SET
            is_enabled = false,
            granted_by = EXCLUDED.granted_by,
            granted_at = EXCLUDED.granted_at;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'user_id', p_user_id,
        'preset', v_preset,
        'business_workspace_id', v_biz_ws_id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_access_preset(UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_access_preset(UUID, TEXT, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_user_workspaces()
RETURNS TABLE (
    user_id UUID,
    workspace_id UUID,
    name TEXT,
    workspace_type TEXT,
    owner_id UUID,
    role TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = auth.uid()
          AND system_role = 'SUPER_ADMIN'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Forbidden: active SUPER_ADMIN access required.'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
        wm.user_id,
        w.id AS workspace_id,
        w.name,
        w.workspace_type,
        w.owner_id,
        wm.role
    FROM public.workspace_members wm
    JOIN public.workspaces w ON w.id = wm.workspace_id
    WHERE wm.is_active = true
      AND w.is_active = true
    ORDER BY w.workspace_type ASC, w.name ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_user_workspaces() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_user_workspaces() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
