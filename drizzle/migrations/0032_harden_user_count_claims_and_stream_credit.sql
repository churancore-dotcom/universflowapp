CREATE OR REPLACE FUNCTION public.get_user_count()
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin only' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT count(*) FROM public.profiles);
END $function$;
REVOKE ALL ON FUNCTION public.get_user_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_count() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_review_artist_claim(_claim_id uuid, _decision text, _admin_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.artist_claim_requests%ROWTYPE;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin only' USING ERRCODE='42501';
  END IF;
  IF _decision NOT IN ('approved','rejected') THEN
    RAISE EXCEPTION 'Invalid decision';
  END IF;
  -- Separation of duties: nobody decides their own claim.
  IF EXISTS (SELECT 1 FROM public.artist_claim_requests WHERE id = _claim_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'You cannot review your own claim' USING ERRCODE='42501';
  END IF;

  UPDATE public.artist_claim_requests
    SET status = _decision,
        admin_note = COALESCE(_admin_note, admin_note),
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        updated_at = now()
    WHERE id = _claim_id AND status = 'pending' AND user_id <> auth.uid()
    RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Claim not found or already reviewed'; END IF;

  IF _decision = 'approved' THEN
    UPDATE public.artist_profiles
      SET user_id = v_row.user_id, is_verified = true, updated_at = now()
      WHERE id = v_row.target_profile_id;

    INSERT INTO public.user_roles(user_id, role)
      VALUES (v_row.user_id, 'artist'::public.app_role)
      ON CONFLICT DO NOTHING;

    UPDATE public.profiles SET account_type='artist' WHERE user_id = v_row.user_id;

    BEGIN
      PERFORM public.notify_system_push(
        ARRAY[v_row.user_id]::uuid[],
        '✓ Profile claim approved',
        'You now own "' || v_row.stage_name || '" on Universflow.',
        '/artist/studio'
      );
    EXCEPTION WHEN OTHERS THEN NULL; END;
  ELSE
    BEGIN
      PERFORM public.notify_system_push(
        ARRAY[v_row.user_id]::uuid[],
        'Claim update',
        'Your claim for "' || v_row.stage_name || '" needs another look.',
        '/artist/onboarding'
      );
    EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;

  PERFORM public.admin_log_event('artist_claim_' || _decision, 'info',
    jsonb_build_object('claim_id', _claim_id, 'user_id', v_row.user_id, 'profile_id', v_row.target_profile_id));

  RETURN jsonb_build_object('success', true, 'status', _decision);
END $function$;

CREATE OR REPLACE FUNCTION public.start_artist_song_play(_song_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.artist_songs WHERE id = _song_id AND status = 'live'::public.artist_song_status AND artist_user_id <> v_uid) THEN RETURN; END IF;
  IF NOT public.check_and_increment_rate_limit(v_uid, 'start_artist_song_play', 60) THEN RETURN; END IF;
  -- A person hears one song at a time: starting another cancels every earlier
  -- unfinished start, so starts cannot be stockpiled and cashed in together.
  DELETE FROM public.artist_play_starts WHERE user_id = v_uid AND song_id <> _song_id;
  INSERT INTO public.artist_play_starts(user_id, song_id, started_at) VALUES (v_uid, _song_id, now())
  ON CONFLICT (user_id, song_id) DO UPDATE SET started_at = now();
END $function$;

CREATE OR REPLACE FUNCTION public.increment_artist_song_play(_song_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_artist uuid;
  v_started timestamptz;
  v_inserted int;
  v_today date := (now() AT TIME ZONE 'utc')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT artist_user_id INTO v_artist FROM public.artist_songs
   WHERE id = _song_id AND status = 'live'::public.artist_song_status;
  IF v_artist IS NULL OR v_artist = v_uid THEN RETURN; END IF;

  -- Only established, verified, active listener accounts can earn artists money.
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.user_id = v_uid AND p.status = 'active' AND p.email_verified
       AND p.created_at <= now() - interval '7 days'
  ) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.artist_team_members m JOIN public.artist_profiles ap ON ap.id = m.artist_profile_id
              WHERE m.user_id = v_uid AND ap.user_id = v_artist AND m.status = 'active') THEN RETURN; END IF;

  -- Server-side playback proof: the single open start for this listener,
  -- recorded 30s+ ago and not stale, consumed once.
  DELETE FROM public.artist_play_starts
   WHERE user_id = v_uid AND song_id = _song_id
     AND started_at <= now() - interval '30 seconds'
     AND started_at >= now() - interval '2 hours'
  RETURNING started_at INTO v_started;
  IF v_started IS NULL THEN RETURN; END IF;

  IF NOT public.check_and_increment_rate_limit(v_uid, 'increment_artist_song_play', 30) THEN
    RETURN;
  END IF;

  -- Daily ceilings per listener bound what any one account can ever credit.
  IF (SELECT count(*) FROM public.artist_verified_streams
       WHERE listener_id = v_uid AND stream_day = v_today) >= 200 THEN RETURN; END IF;
  IF (SELECT count(*) FROM public.artist_verified_streams
       WHERE listener_id = v_uid AND stream_day = v_today AND artist_user_id = v_artist) >= 60 THEN RETURN; END IF;

  INSERT INTO public.artist_verified_streams(listener_id, song_id, artist_user_id)
  VALUES (v_uid, _song_id, v_artist)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN RETURN; END IF;

  UPDATE public.artist_songs SET play_count = play_count + 1
   WHERE id = _song_id AND status = 'live'::public.artist_song_status;
END $function$;