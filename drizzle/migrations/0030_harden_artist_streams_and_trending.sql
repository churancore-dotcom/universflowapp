CREATE TABLE public.artist_verified_streams (
  listener_id uuid NOT NULL,
  song_id uuid NOT NULL REFERENCES public.artist_songs(id) ON DELETE CASCADE,
  artist_user_id uuid NOT NULL,
  stream_day date NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (listener_id, song_id, stream_day)
);
CREATE INDEX artist_verified_streams_artist_idx ON public.artist_verified_streams(artist_user_id);
GRANT ALL ON public.artist_verified_streams TO service_role;
ALTER TABLE public.artist_verified_streams ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.artist_verified_streams FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.increment_artist_song_play(_song_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_artist uuid;
  v_started timestamptz;
  v_inserted int;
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

  -- Server-side playback proof: start recorded 30s+ ago, consumed once.
  DELETE FROM public.artist_play_starts
   WHERE user_id = v_uid AND song_id = _song_id
     AND started_at <= now() - interval '30 seconds'
     AND started_at >= now() - interval '6 hours'
  RETURNING started_at INTO v_started;
  IF v_started IS NULL THEN RETURN; END IF;

  IF NOT public.check_and_increment_rate_limit(v_uid, 'increment_artist_song_play', 30) THEN
    RETURN;
  END IF;

  INSERT INTO public.artist_verified_streams(listener_id, song_id, artist_user_id)
  VALUES (v_uid, _song_id, v_artist)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN RETURN; END IF;

  UPDATE public.artist_songs SET play_count = play_count + 1
   WHERE id = _song_id AND status = 'live'::public.artist_song_status;
END $function$;

CREATE OR REPLACE FUNCTION public.get_artist_earnings_summary(_artist_user_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_total_streams bigint;
  v_paid_streams bigint;
  v_pending_streams bigint;
  v_unpaid_streams bigint;
  v_rate_inr numeric := 0.025;
  v_rate_usd numeric := 0.003;
BEGIN
  IF NOT (auth.uid() = _artist_user_id OR public.has_role(auth.uid(), 'admin'::public.app_role)) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  -- Payable streams come only from server-verified listens.
  SELECT COUNT(*) INTO v_total_streams
    FROM public.artist_verified_streams WHERE artist_user_id = _artist_user_id;
  SELECT COALESCE(SUM(streams_count),0) INTO v_paid_streams
    FROM public.artist_payouts WHERE artist_user_id = _artist_user_id AND status = 'paid';
  SELECT COALESCE(SUM(streams_count),0) INTO v_pending_streams
    FROM public.artist_payouts WHERE artist_user_id = _artist_user_id AND status IN ('pending','processing');

  v_unpaid_streams := GREATEST(v_total_streams - v_paid_streams - v_pending_streams, 0);

  RETURN jsonb_build_object(
    'total_streams', v_total_streams,
    'paid_streams', v_paid_streams,
    'pending_streams', v_pending_streams,
    'unpaid_streams', v_unpaid_streams,
    'unpaid_amount_inr', round(v_unpaid_streams * v_rate_inr, 2),
    'unpaid_amount_usd', round(v_unpaid_streams * v_rate_usd, 2),
    'lifetime_amount_inr', round(v_total_streams * v_rate_inr, 2),
    'lifetime_amount_usd', round(v_total_streams * v_rate_usd, 2),
    'min_payout_inr', 500,
    'rate_per_1000_inr', 25
  );
END $function$;

CREATE OR REPLACE FUNCTION public.app_trending_tracks(p_country text DEFAULT NULL::text, p_hours integer DEFAULT 48, p_limit integer DEFAULT 40)
 RETURNS TABLE(track_id text, title text, artist text, cover_url text, listeners bigint, plays bigint, score numeric)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH win AS (
    SELECT e.track_id, e.title, e.artist, e.cover_url, e.user_id, e.action, e.score_weight, e.created_at
    FROM public.song_play_events e
    WHERE e.created_at > now() - (LEAST(GREATEST(COALESCE(p_hours, 48), 1), 720) || ' hours')::interval
      AND e.track_id IS NOT NULL
      AND e.user_id IS NOT NULL
      AND (p_country IS NULL OR e.country_code = upper(p_country))
  ), agg AS (
    SELECT
      w.track_id,
      (array_agg(w.title ORDER BY w.created_at DESC))[1] AS title,
      (array_agg(w.artist ORDER BY w.created_at DESC))[1] AS artist,
      (array_agg(w.cover_url ORDER BY w.created_at DESC) FILTER (WHERE w.cover_url IS NOT NULL))[1] AS cover_url,
      COUNT(DISTINCT w.user_id) AS listeners,
      COUNT(*) FILTER (WHERE w.action IN ('stream', 'play')) AS plays,
      COUNT(*) FILTER (WHERE w.action = 'skip') AS skips,
      COUNT(*) FILTER (WHERE w.action IN ('like', 'download')) AS loves,
      SUM(GREATEST(w.score_weight, 0) * exp(-EXTRACT(EPOCH FROM (now() - w.created_at)) / 86400.0)) AS weighted
    FROM win w
    GROUP BY w.track_id
  )
  SELECT a.track_id, a.title, a.artist, a.cover_url, a.listeners, a.plays,
    ROUND((a.listeners * 3.0) + sqrt(GREATEST(a.plays, 0)::numeric) * 1.5 + (a.loves * 2.0) + a.weighted - (a.skips * 1.75), 4) AS score
  FROM agg a
  WHERE a.title IS NOT NULL AND a.artist IS NOT NULL
    AND a.listeners >= 5
  ORDER BY score DESC, a.listeners DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100);
$function$;