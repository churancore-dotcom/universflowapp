CREATE TABLE public.artist_play_starts (
  user_id uuid NOT NULL,
  song_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, song_id)
);
GRANT ALL ON public.artist_play_starts TO service_role;
ALTER TABLE public.artist_play_starts ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.start_artist_song_play(_song_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.artist_songs WHERE id = _song_id AND status = 'live'::public.artist_song_status AND artist_user_id <> v_uid) THEN RETURN; END IF;
  IF NOT public.check_and_increment_rate_limit(v_uid, 'start_artist_song_play', 60) THEN RETURN; END IF;
  INSERT INTO public.artist_play_starts(user_id, song_id, started_at) VALUES (v_uid, _song_id, now())
  ON CONFLICT (user_id, song_id) DO UPDATE SET started_at = now();
END $$;
REVOKE ALL ON FUNCTION public.start_artist_song_play(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.start_artist_song_play(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.increment_artist_song_play(_song_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_artist uuid;
  v_already boolean;
  v_started timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT artist_user_id INTO v_artist FROM public.artist_songs
   WHERE id = _song_id AND status = 'live'::public.artist_song_status;
  IF v_artist IS NULL OR v_artist = v_uid THEN RETURN; END IF;

  -- Server-side playback proof: a play must have started at least 25s ago
  -- (and within the last 6 hours). The start is consumed so one start
  -- yields at most one credit.
  DELETE FROM public.artist_play_starts
   WHERE user_id = v_uid AND song_id = _song_id
     AND started_at <= now() - interval '25 seconds'
     AND started_at >= now() - interval '6 hours'
  RETURNING started_at INTO v_started;
  IF v_started IS NULL THEN RETURN; END IF;

  IF NOT public.check_and_increment_rate_limit(v_uid, 'increment_artist_song_play', 30) THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.song_play_events
     WHERE user_id = v_uid AND song_id = _song_id AND action = 'stream'
       AND created_at >= date_trunc('day', now())
  ) INTO v_already;
  IF v_already THEN RETURN; END IF;

  INSERT INTO public.song_play_events (user_id, track_id, song_id, title, artist, source, action, score_weight)
  SELECT v_uid, s.id::text, s.id, s.title,
         COALESCE((SELECT stage_name FROM public.artist_profiles WHERE user_id = s.artist_user_id LIMIT 1), 'Artist'),
         'artist_upload', 'stream', 1
    FROM public.artist_songs s WHERE s.id = _song_id;

  UPDATE public.artist_songs SET play_count = play_count + 1
   WHERE id = _song_id AND status = 'live'::public.artist_song_status;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_log_event(p_event_type text, p_severity text DEFAULT 'info'::text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_id uuid;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.has_role(auth.uid(), 'admin') THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.audit_logs(event_type, severity, user_id, user_email, details)
  VALUES (left(p_event_type, 100),
          CASE WHEN p_severity IN ('info','warn','error','critical') THEN p_severity ELSE 'info' END,
          auth.uid(), (SELECT email FROM auth.users WHERE id = auth.uid()), coalesce(p_details, '{}'::jsonb))
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

REVOKE EXECUTE ON FUNCTION public.check_artist_phone_taken(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_artist_phone_taken(text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.check_and_increment_ip_rate_limit(text, text, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_ip_rate_limit(text, text, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.cache_stream_songs(_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r jsonb; n integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RETURN 0; END IF;
  IF jsonb_typeof(_rows) <> 'array' THEN RETURN 0; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rows) LIMIT 50 LOOP
    IF char_length(coalesce(r->>'track_id','')) NOT BETWEEN 3 AND 220
       OR char_length(coalesce(r->>'title','')) NOT BETWEEN 1 AND 300
       OR char_length(coalesce(r->>'artist','')) NOT BETWEEN 1 AND 300 THEN
      CONTINUE;
    END IF;
    -- Existing shared rows are never modified by listeners.
    INSERT INTO public.stream_songs (track_id, source, title, artist, album, cover_url, duration, artist_image_url, metadata, last_seen_at)
    VALUES (
      r->>'track_id',
      CASE WHEN r->>'source' IN ('indexed','audius','jiosaavn','youtube') THEN r->>'source' ELSE 'indexed' END,
      left(r->>'title', 300), left(r->>'artist', 300), left(r->>'album', 300),
      CASE WHEN r->>'cover_url' ~* '^https://' THEN left(r->>'cover_url', 1000) END,
      CASE WHEN (r->>'duration') ~ '^\d{1,6}$' THEN (r->>'duration')::integer END,
      CASE WHEN r->>'artist_image_url' ~* '^https://' THEN left(r->>'artist_image_url', 1000) END,
      '{}'::jsonb, now()
    )
    ON CONFLICT (track_id) DO NOTHING;
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;