-- ============================================================================
-- FALLBACK FORWARD-ONLY RECONCILIATION SCRIPT (NOT ACTIVE IN supabase/migrations/)
-- Use ONLY if DBA read-only inspection on haofuuvwciqsambgeqyn discovers that
-- Statements 2 (trg_sync_personal_workspace_name) or 3 (backfill) from
-- 20261103160000_sync_personal_workspace_names.sql are missing or incomplete.
-- Do NOT execute without explicit production DBA review & verified backup.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sync_personal_workspace_name()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_clean_name TEXT;
    v_clean_email TEXT;
    v_new_ws_name TEXT;
BEGIN
    IF NEW.full_name IS DISTINCT FROM OLD.full_name THEN
        v_clean_name := TRIM(COALESCE(NEW.full_name, ''));
        v_clean_email := TRIM(COALESCE(NEW.email, ''));

        IF LENGTH(v_clean_name) >= 2 THEN
            IF LOWER(v_clean_name) LIKE '%''s workspace' THEN
                v_new_ws_name := v_clean_name;
            ELSE
                v_new_ws_name := v_clean_name || '''s Workspace';
            END IF;
        ELSIF LENGTH(v_clean_email) > 0 AND POSITION('@' IN v_clean_email) > 1 THEN
            v_new_ws_name := INITCAP(SPLIT_PART(v_clean_email, '@', 1)) || '''s Workspace';
        ELSE
            v_new_ws_name := 'Personal Workspace';
        END IF;

        UPDATE public.workspaces
        SET name = v_new_ws_name,
            updated_at = NOW()
        WHERE owner_id = NEW.id
          AND workspace_type = 'PERSONAL'
          AND name <> v_new_ws_name;
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION public.sync_personal_workspace_name() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_personal_workspace_name() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_sync_personal_workspace_name ON public.profiles;
CREATE TRIGGER trg_sync_personal_workspace_name
AFTER UPDATE OF full_name ON public.profiles
FOR EACH ROW
WHEN (OLD.full_name IS DISTINCT FROM NEW.full_name)
EXECUTE FUNCTION public.sync_personal_workspace_name();

UPDATE public.workspaces w
SET name = CASE
        WHEN LENGTH(TRIM(COALESCE(p.full_name, ''))) >= 2 THEN
            CASE
                WHEN LOWER(TRIM(p.full_name)) LIKE '%''s workspace' THEN TRIM(p.full_name)
                ELSE TRIM(p.full_name) || '''s Workspace'
            END
        WHEN LENGTH(TRIM(COALESCE(p.email, ''))) > 0 AND POSITION('@' IN p.email) > 1 THEN
            INITCAP(SPLIT_PART(p.email, '@', 1)) || '''s Workspace'
        ELSE 'Personal Workspace'
    END,
    updated_at = NOW()
FROM public.profiles p
WHERE w.owner_id = p.id
  AND w.workspace_type = 'PERSONAL'
  AND w.name <> (
      CASE
          WHEN LENGTH(TRIM(COALESCE(p.full_name, ''))) >= 2 THEN
              CASE
                  WHEN LOWER(TRIM(p.full_name)) LIKE '%''s workspace' THEN TRIM(p.full_name)
                  ELSE TRIM(p.full_name) || '''s Workspace'
              END
          WHEN LENGTH(TRIM(COALESCE(p.email, ''))) > 0 AND POSITION('@' IN p.email) > 1 THEN
              INITCAP(SPLIT_PART(p.email, '@', 1)) || '''s Workspace'
          ELSE 'Personal Workspace'
      END
  );

NOTIFY pgrst, 'reload schema';
