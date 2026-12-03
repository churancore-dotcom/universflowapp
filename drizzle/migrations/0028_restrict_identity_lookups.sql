CREATE OR REPLACE FUNCTION public.is_active_user(_user_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN _user_id IS DISTINCT FROM auth.uid()
         AND COALESCE(auth.role(), '') <> 'service_role'
         AND NOT public.has_role(auth.uid(), 'admin') THEN false
    ELSE COALESCE(
      (SELECT status IS NULL OR status NOT IN ('banned', 'suspended')
       FROM public.profiles WHERE user_id = _user_id),
      true)
  END;
$function$;
REVOKE ALL ON FUNCTION public.is_active_user(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_active_user(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_artist_access(_user_id uuid, _artist_profile_id uuid, _min_role artist_team_role DEFAULT 'viewer'::artist_team_role)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT (
    _user_id = auth.uid()
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.has_role(auth.uid(), 'admin')
  ) AND EXISTS (
    SELECT 1 FROM public.artist_team_members m
    WHERE m.artist_profile_id = _artist_profile_id
      AND m.user_id = _user_id
      AND m.status = 'active'
      AND CASE _min_role
        WHEN 'viewer'  THEN m.role IN ('viewer','analyst','editor','admin','owner')
        WHEN 'analyst' THEN m.role IN ('analyst','editor','admin','owner')
        WHEN 'editor'  THEN m.role IN ('editor','admin','owner')
        WHEN 'admin'   THEN m.role IN ('admin','owner')
        WHEN 'owner'   THEN m.role = 'owner'
      END
  );
$function$;