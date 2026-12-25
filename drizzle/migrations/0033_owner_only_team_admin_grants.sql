CREATE OR REPLACE FUNCTION public.create_artist_invite(_artist_profile_id uuid, _email text, _role artist_team_role)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_code text;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('error','unauthorized'); END IF;
  IF _role = 'owner' THEN RETURN jsonb_build_object('error','cannot_invite_owner'); END IF;
  IF NOT public.has_artist_access(v_uid, _artist_profile_id, 'admin') THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  -- Only the owner may hand out admin access.
  IF _role = 'admin' AND NOT public.has_artist_access(v_uid, _artist_profile_id, 'owner') THEN
    RETURN jsonb_build_object('error','only_owner_can_grant_admin');
  END IF;
  IF _email IS NULL OR _email !~ '^[^@]+@[^@]+\.[^@]+$' THEN
    RETURN jsonb_build_object('error','invalid_email');
  END IF;

  -- pgcrypto is not enabled in this project; derive an 18-hex-char token
  -- from two random UUIDs instead of gen_random_bytes().
  v_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 9)
         || substr(replace(gen_random_uuid()::text, '-', ''), 1, 9);

  INSERT INTO public.artist_team_invites (artist_profile_id, email, role, code, invited_by)
  VALUES (_artist_profile_id, lower(_email), _role, v_code, v_uid)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'invite_id', v_id, 'code', v_code);
END $function$;

CREATE OR REPLACE FUNCTION public.update_artist_member_role(_artist_profile_id uuid, _user_id uuid, _role artist_team_role)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_target public.artist_team_members;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('error','unauthorized'); END IF;
  IF _role = 'owner' THEN RETURN jsonb_build_object('error','use_transfer_ownership'); END IF;
  IF NOT public.has_artist_access(v_uid, _artist_profile_id, 'admin') THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  -- Only the owner may hand out admin access.
  IF _role = 'admin' AND NOT public.has_artist_access(v_uid, _artist_profile_id, 'owner') THEN
    RETURN jsonb_build_object('error','only_owner_can_grant_admin');
  END IF;
  SELECT * INTO v_target FROM public.artist_team_members
   WHERE artist_profile_id=_artist_profile_id AND user_id=_user_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','not_found'); END IF;
  IF v_target.role = 'owner' THEN RETURN jsonb_build_object('error','cannot_change_owner'); END IF;
  IF v_target.role = 'admin' AND NOT public.has_artist_access(v_uid, _artist_profile_id, 'owner') THEN
    RETURN jsonb_build_object('error','only_owner_can_change_admin');
  END IF;
  UPDATE public.artist_team_members SET role=_role, updated_at=now() WHERE id=v_target.id;
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.accept_artist_invite(_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_inv public.artist_team_invites;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('error','unauthorized'); END IF;

  -- Use the server-side, app-verified email only (never the JWT claim).
  SELECT lower(coalesce(p.email,'')) INTO v_email
    FROM public.profiles p
   WHERE p.user_id = v_uid AND p.email_verified = true;
  IF v_email IS NULL OR v_email = '' THEN
    RETURN jsonb_build_object('error','email_not_verified');
  END IF;

  SELECT * INTO v_inv FROM public.artist_team_invites WHERE code = _code FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','invite_not_found'); END IF;
  IF v_inv.status <> 'pending' THEN RETURN jsonb_build_object('error','invite_'||v_inv.status); END IF;
  IF v_inv.expires_at < now() THEN
    UPDATE public.artist_team_invites SET status='revoked', updated_at=now() WHERE id=v_inv.id;
    RETURN jsonb_build_object('error','invite_expired');
  END IF;
  IF v_email <> lower(v_inv.email) THEN
    RETURN jsonb_build_object('error','email_mismatch');
  END IF;

  -- Admin access is only valid when the inviter is still the team owner.
  IF v_inv.role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.artist_team_members m
     WHERE m.artist_profile_id = v_inv.artist_profile_id
       AND m.user_id = v_inv.invited_by
       AND m.status = 'active'
       AND m.role = 'owner'
  ) THEN
    UPDATE public.artist_team_invites SET status='revoked', updated_at=now() WHERE id=v_inv.id;
    RETURN jsonb_build_object('error','invite_revoked');
  END IF;

  -- An invite can never change the owner's own membership.
  IF EXISTS (
    SELECT 1 FROM public.artist_team_members m
     WHERE m.artist_profile_id = v_inv.artist_profile_id
       AND m.user_id = v_uid
       AND m.role = 'owner'
  ) THEN
    RETURN jsonb_build_object('error','already_owner');
  END IF;

  INSERT INTO public.artist_team_members (artist_profile_id, user_id, role, status, invited_by, invited_at, joined_at)
  VALUES (v_inv.artist_profile_id, v_uid, v_inv.role, 'active', v_inv.invited_by, v_inv.created_at, now())
  ON CONFLICT (artist_profile_id, user_id) DO UPDATE
    SET role = EXCLUDED.role, status = 'active', revoked_at = NULL, updated_at = now();

  UPDATE public.artist_team_invites
     SET status='active', accepted_by=v_uid, accepted_at=now(), updated_at=now()
   WHERE id=v_inv.id;

  RETURN jsonb_build_object('ok', true, 'artist_profile_id', v_inv.artist_profile_id, 'role', v_inv.role);
END $function$;