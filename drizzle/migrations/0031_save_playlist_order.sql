CREATE OR REPLACE FUNCTION public.reorder_playlist_songs(p_playlist_id uuid, p_song_ids uuid[], p_expected_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE current_ids uuid[]; changed integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  PERFORM 1 FROM public.playlists WHERE id = p_playlist_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Playlist not owned by caller'; END IF;
  PERFORM 1 FROM public.playlist_songs WHERE playlist_id = p_playlist_id FOR UPDATE;
  SELECT coalesce(array_agg(id ORDER BY position, added_at, id), '{}'::uuid[]) INTO current_ids FROM public.playlist_songs WHERE playlist_id = p_playlist_id;
  IF p_expected_ids IS NULL OR current_ids IS DISTINCT FROM p_expected_ids THEN RAISE EXCEPTION 'Playlist changed; reload before reordering'; END IF;
  IF p_song_ids IS NULL OR cardinality(p_song_ids) <> cardinality(current_ids)
    OR (SELECT count(DISTINCT x) FROM unnest(p_song_ids) x) <> cardinality(current_ids)
    OR NOT (p_song_ids @> current_ids AND current_ids @> p_song_ids) THEN
    RAISE EXCEPTION 'Order must contain every playlist song exactly once';
  END IF;
  UPDATE public.playlist_songs s SET position = o.n::integer - 1
  FROM unnest(p_song_ids) WITH ORDINALITY o(id, n) WHERE s.id = o.id AND s.playlist_id = p_playlist_id;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> cardinality(current_ids) THEN RAISE EXCEPTION 'Could not save entire playlist'; END IF;
  RETURN changed;
END $$;
REVOKE ALL ON FUNCTION public.reorder_playlist_songs(uuid, uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_playlist_songs(uuid, uuid[], uuid[]) TO authenticated;