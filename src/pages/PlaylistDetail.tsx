import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence, Reorder } from 'framer-motion';
import { useParams, useNavigate } from '@/lib/router-compat';
import { 
  ChevronLeft, Play, Pause, Shuffle, Music, 
  Plus, Trash2, Edit2, Lock, Globe, Loader2, ListPlus, ImagePlus, Share2, GripVertical, Check, X
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { usePlayer, Song } from '@/contexts/PlayerContext';
import { useDownloads } from '@/contexts/DownloadContext';
import BottomNav from '@/components/BottomNav';
import LikeButton from '@/components/LikeButton';
import DownloadButton from '@/components/DownloadButton';
import DownloadAllButton from '@/components/DownloadAllButton';
import AddSongsToPlaylistModal from '@/components/AddSongsToPlaylistModal';
import { TabTransition } from '@/components/PageTransition';
import { Button } from '@/components/ui/button';
import { iosSpring, iosBounce } from '@/lib/animations';
import { toast } from 'sonner';
import { hydratePlaylistCoverUrls, loadPlaylistSongs } from '@/lib/streamSongs';
import PlaylistCover from '@/components/PlaylistCover';
import { SortableSongRow } from '@/components/SortableSongRow';
import { SongQueueMenu } from '@/components/SongQueueMenu';
import { moveListItem } from '@/lib/queueManagement';
import SEOHead from '@/components/SEOHead';
import RoseHero from '@/components/RoseHero';
import { getLocalPlaylistCover, setLocalPlaylistCover, clearLocalPlaylistCover } from '@/lib/playlistCoverStore';
import { renderListCard } from '@/lib/shareCard';
import { shareImage, saveImageToDevice } from '@/lib/nativeShare';

interface Playlist {
  id: string;
  title: string;
  description: string | null;
  cover_url: string | null;
  is_public: boolean;
  user_id: string;
}

interface PlaylistSong extends Song {
  position: number;
  playlist_song_id: string;
}

const PlaylistDetail = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { playSong, currentSong, isPlaying, setQueue } = usePlayer();
  const { getDownloadedUrl } = useDownloads();
  
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [songs, setSongs] = useState<PlaylistSong[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddSongs, setShowAddSongs] = useState(false);
  const [removingSongId, setRemovingSongId] = useState<string | null>(null);

  const isOwner = Boolean(user?.id && playlist?.user_id === user.id);
  const [editingOrder, setEditingOrder] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const orderSnapshot = useRef<PlaylistSong[]>([]);
  const activePlaylistRef = useRef(id);
  activePlaylistRef.current = id;

  const beginReorder = () => {
    orderSnapshot.current = songs;
    setEditingOrder(true);
  };
  const cancelReorder = () => { setSongs(orderSnapshot.current); setEditingOrder(false); };
  const saveOrder = async () => {
    if (!id || !isOwner || savingOrder) return;
    const playlistId = id;
    setSavingOrder(true);
    try {
      const { data, error } = await supabase.rpc('reorder_playlist_songs', {
        p_playlist_id: playlistId,
        p_song_ids: songs.map(s => s.playlist_song_id),
        p_expected_ids: orderSnapshot.current.map(s => s.playlist_song_id),
      });
      if (activePlaylistRef.current !== playlistId) return;
      if (error || data !== songs.length) throw new Error('Could not save order');
      setSongs(songs.map((s, position) => ({ ...s, position })));
      setEditingOrder(false);
      toast.success('Playlist order saved');
    } catch {
      if (activePlaylistRef.current === playlistId) {
        setSongs(orderSnapshot.current);
        setEditingOrder(false);
        toast.error('Could not save order. Reload the playlist and try again.');
      }
    } finally { if (activePlaylistRef.current === playlistId) setSavingOrder(false); }
  };
  const [localCover, setLocalCover] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (id) setLocalCover(getLocalPlaylistCover(user?.id, id));
  }, [id, user?.id]);

  const onPickCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !id) return;
    try {
      setLocalCover(await setLocalPlaylistCover(user?.id, id, file));
      toast.success('Cover updated on this device');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not use that image');
    }
  };

  const resetCover = () => {
    if (!id) return;
    clearLocalPlaylistCover(user?.id, id);
    setLocalCover(null);
  };

  const sharePlaylistCard = async () => {
    if (!playlist || sharing) return;
    setSharing(true);
    try {
      const total = songs.reduce((a, s) => a + (s.duration || 0), 0);
      const mins = Math.round(total / 60);
      const dataUrl = await renderListCard({
        eyebrow: 'My mix',
        title: playlist.title || 'Playlist',
        subtitle: `${songs.length} songs${mins > 0 ? ` · ${mins} min` : ''}`,
        covers: localCover ? [localCover] : songs.map((s) => s.cover_url),
        rows: songs.map((s) => ({ title: s.title, sub: s.artist })),
      });
      const link = `https://universflow.in/playlist/${playlist.id}`;
      const ok = await shareImage(dataUrl, playlist.title || 'playlist', `${playlist.title} on UniversFlow ${link}`);
      if (!ok) {
        await saveImageToDevice(dataUrl, playlist.title || 'playlist');
        toast.success('Playlist card saved');
      }
    } catch {
      toast.error('Could not make the playlist card');
    } finally {
      setSharing(false);
    }
  };

  const playlistRequestRef = useRef(0);

  useEffect(() => {
    if (id) {
      setLoading(true);
      setEditingOrder(false);
      setSavingOrder(false);
      setPlaylist(null);
      setSongs([]);
      fetchPlaylist();
    }
  }, [id]);

  const fetchPlaylist = async () => {
    if (!id) return;
    // Only the newest request for the current playlist may update the screen.
    const requestId = ++playlistRequestRef.current;
    const isStale = () => requestId !== playlistRequestRef.current;
    try {
      const [playlistRes, songsData] = await Promise.all([
        supabase
          .from('playlists')
          .select('*')
          .eq('id', id)
          .maybeSingle(),
        loadPlaylistSongs(id),
      ]);
      if (isStale()) return;

      if (playlistRes.data) {
        const [playlistWithCover] = await hydratePlaylistCoverUrls([playlistRes.data]);
        if (isStale()) return;
        setPlaylist(playlistWithCover as any);
      } else {
        setPlaylist(null);
      }
      setSongs(songsData as PlaylistSong[]);
    } catch {
      if (!isStale()) setPlaylist(null);
    } finally {
      if (!isStale()) setLoading(false);
    }
  };

  const handlePlayAll = () => {
    if (songs.length === 0) return;
    const songsForQueue = songs.map(s => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      album: s.album,
      cover_url: s.cover_url,
      audio_url: s.audio_url,
      duration: s.duration,
    }));
    setQueue(songsForQueue);
    const offlineUrl = getDownloadedUrl(songs[0].id);
    playSong(songsForQueue[0], offlineUrl, songsForQueue, { curated: true });
  };

  const handleShufflePlay = () => {
    if (songs.length === 0) return;
    const shuffled = [...songs].sort(() => Math.random() - 0.5);
    const songsForQueue = shuffled.map(s => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      album: s.album,
      cover_url: s.cover_url,
      audio_url: s.audio_url,
      duration: s.duration,
    }));
    setQueue(songsForQueue);
    const offlineUrl = getDownloadedUrl(shuffled[0].id);
    playSong(songsForQueue[0], offlineUrl, songsForQueue, { curated: true });
  };

  const handlePlaySong = (song: PlaylistSong) => {
    const offlineUrl = getDownloadedUrl(song.id);
    playSong(song, offlineUrl, songs, { curated: true });
  };

  const handleRemoveSong = async (playlistSongId: string) => {
    setRemovingSongId(playlistSongId);
    
    const { error } = await supabase
      .from('playlist_songs')
      .delete()
      .eq('id', playlistSongId);

    if (error) {
      console.error('Error removing song:', error);
      toast.error('Failed to remove song');
    } else {
      setSongs(prev => prev.filter(s => s.playlist_song_id !== playlistSongId));
      toast.success('Song removed from playlist');
    }

    setRemovingSongId(null);
  };

  const handleSongsAdded = () => {
    fetchPlaylist();
    setShowAddSongs(false);
  };

  const totalDuration = songs.reduce((acc, song) => acc + (song.duration || 0), 0);
  const formatDuration = (seconds: number) => {
    const hours = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    if (hours > 0) return `${hours} hr ${mins} min`;
    return `${mins} min`;
  };

  if (loading) {
    return (
      <div className="min-h-dvh bg-black flex items-center justify-center">
        <motion.div
          className="w-10 h-10 rounded-full border-2 border-primary border-t-transparent"
          animate={{ rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
        />
      </div>
    );
  }

  if (!playlist) {
    return (
      <div className="min-h-dvh bg-black flex flex-col items-center justify-center">
        <Music className="w-16 h-16 text-muted-foreground/50 mb-4" />
        <p className="text-muted-foreground">Playlist not found</p>
        <Button
          variant="ghost"
          className="mt-4"
          onClick={() => navigate('/library')}
        >
          Go Back
        </Button>
      </div>
    );
  }

  return (
    <TabTransition>
      <motion.div 
        className="ethereal-page min-h-dvh pb-44"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
      >
        <SEOHead
          title={`${playlist.title} — Playlist on Univers Flow`}
          description={playlist.description?.slice(0, 155) || `Listen to "${playlist.title}" — a ${songs.length}-song playlist on Univers Flow.`}
          image={playlist.cover_url || undefined}
          path={`/playlist/${playlist.id}`}
          type="music.playlist"
          jsonLdId="playlist-jsonld"
          jsonLd={[
            {
              '@context': 'https://schema.org',
              '@type': 'MusicPlaylist',
              '@id': `https://universflow.in/playlist/${playlist.id}#playlist`,
              name: playlist.title,
              url: `https://universflow.in/playlist/${playlist.id}`,
              ...(playlist.description ? { description: playlist.description } : {}),
              ...(playlist.cover_url ? { image: playlist.cover_url } : {}),
              numTracks: songs.length,
              track: songs.slice(0, 50).map((s) => ({
                '@type': 'MusicRecording',
                name: s.title,
                ...(s.artist ? { byArtist: { '@type': 'MusicGroup', name: s.artist } } : {}),
                ...(s.album ? { inAlbum: { '@type': 'MusicAlbum', name: s.album } } : {}),
                ...(s.duration ? { duration: `PT${Math.floor(s.duration / 60)}M${s.duration % 60}S` } : {}),
              })),
            },
            {
              '@context': 'https://schema.org',
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://universflow.in/' },
                { '@type': 'ListItem', position: 2, name: 'Library', item: 'https://universflow.in/library' },
                { '@type': 'ListItem', position: 3, name: playlist.title, item: `https://universflow.in/playlist/${playlist.id}` },
              ],
            },
          ]}
        />
        {/* Header with back button */}
        <motion.header
          className="sticky top-0 z-30 px-4 py-3 safe-area-pt flex items-center gap-3"
          style={{
            background: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(40px) saturate(180%)',
            WebkitBackdropFilter: 'blur(40px) saturate(180%)',
          }}
          initial={{ opacity: 0, y: -30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={iosSpring}
        >
          <motion.button
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="p-2 -ml-2 rounded-full hover:bg-white/10 transition-colors"
            whileTap={{ scale: 0.9 }}
          >
            <ChevronLeft className="w-6 h-6" />
          </motion.button>
          <div className="flex-1 min-w-0">
            <p className="font-semibold truncate">{playlist.title}</p>
          </div>
        </motion.header>

        {/* Rose-ember hero — playlist identity */}
        <div className="px-3 pt-3 pb-2">
          <RoseHero
            eyebrow={playlist.is_public ? 'Public playlist' : 'Private playlist'}
            title={(playlist.title || 'PLAYLIST').toUpperCase()}
            subtitle={
              <span>
                {songs.length} songs{totalDuration > 0 ? ` · ${formatDuration(totalDuration)}` : ''}
                {playlist.description ? ` · ${playlist.description}` : ''}
              </span>
            }
            coverUrl={localCover || playlist.cover_url || songs.find((s) => s.cover_url)?.cover_url || null}
          />
        </div>

        {/* Spacer (preserves layout) */}
        <div className="px-6 pt-2">


          {/* Action buttons */}
          <motion.div
            className="flex items-center justify-center gap-4 mt-6 rounded-3xl bg-card border border-white/5 p-3"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...iosSpring, delay: 0.2 }}
          >
            <motion.button
              onClick={handleShufflePlay}
              aria-label="Shuffle play"
              className="p-3 rounded-full bg-white/10"
              whileTap={{ scale: 0.9 }}
              disabled={songs.length === 0}
            >
              <Shuffle className="w-5 h-5" />
            </motion.button>
            <motion.button
              onClick={handlePlayAll}
              aria-label="Play all"
              className="w-14 h-14 rounded-full uf-rose-gradient flex items-center justify-center"
              whileTap={{ scale: 0.9 }}
              disabled={songs.length === 0}
            >
              <Play className="w-7 h-7 text-black ml-1" fill="currentColor" />
            </motion.button>
            {songs.length > 0 && (
              <DownloadAllButton songs={songs} />
            )}
            <motion.button
              onClick={sharePlaylistCard}
              aria-label="Share playlist card"
              className="p-3 rounded-full bg-white/10"
              whileTap={{ scale: 0.9 }}
              disabled={songs.length === 0 || sharing}
            >
              {sharing ? <Loader2 className="w-5 h-5 animate-spin" /> : <Share2 className="w-5 h-5" />}
            </motion.button>
            {isOwner && (
              <motion.button
                onClick={() => coverInputRef.current?.click()}
                aria-label="Change cover"
                className="p-3 rounded-full bg-white/10"
                whileTap={{ scale: 0.9 }}
              >
                <ImagePlus className="w-5 h-5" />
              </motion.button>
            )}
            <input ref={coverInputRef} type="file" accept="image/*" className="hidden" onChange={onPickCover} />
          </motion.div>
          {isOwner && localCover && (
            <button onClick={resetCover} className="mt-2 w-full text-center text-[12px] text-muted-foreground">
              Use song artwork instead
            </button>
          )}

          {/* Add songs button for owner */}
          {isOwner && (
            <motion.button
              onClick={() => setShowAddSongs(true)}
              disabled={editingOrder}
              className="w-full mt-6 py-3 rounded-3xl bg-card border border-white/5 flex items-center justify-center gap-2 font-bold text-primary"
              whileTap={{ scale: 0.98 }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3 }}
            >
              <Plus className="w-5 h-5" />
              Add Songs
            </motion.button>
          )}
        </div>

        {isOwner && songs.length > 1 && <div className="flex items-center justify-end gap-2 px-4 py-3">
          {editingOrder ? <>
            <Button variant="ghost" size="sm" disabled={savingOrder} onClick={cancelReorder}><X />Cancel</Button>
            <Button size="sm" disabled={savingOrder} onClick={saveOrder}>{savingOrder ? <Loader2 className="animate-spin" /> : <Check />}Save Order</Button>
          </> : <Button variant="ghost" size="sm" disabled={Boolean(removingSongId)} onClick={beginReorder}><GripVertical />Reorder</Button>}
        </div>}

        {/* Songs list */}
        <div className="px-4">
          {songs.length === 0 ? (
            <motion.div
              className="text-center py-12"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
            >
              <ListPlus className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
              <p className="text-muted-foreground">No songs in this playlist</p>
              {isOwner && (
                <motion.button
                  onClick={() => setShowAddSongs(true)}
                  className="mt-4 px-6 py-2 rounded-full bg-primary text-primary-foreground font-medium"
                  whileTap={{ scale: 0.95 }}
                >
                  Add Songs
                </motion.button>
              )}
            </motion.div>
          ) : (
            <Reorder.Group axis="y" values={songs} onReorder={next => { if (editingOrder && !savingOrder) setSongs(next); }} className="space-y-1">
              {songs.map((song, index) => {
                const isActive = currentSong?.id === song.id;
                const isRemoving = removingSongId === song.playlist_song_id;

                return (
                  <SortableSongRow
                    value={song} label={song.title} enabled={editingOrder && !savingOrder}
                    onMove={direction => setSongs(moveListItem(songs, index, index + direction))}
                    key={song.playlist_song_id}
                    className={`flex items-center gap-3 p-3 rounded-3xl transition-all ${
                      isActive ? 'bg-primary/10' : 'bg-card/40 active:bg-white/5'
                    } ${isRemoving ? 'opacity-50' : ''}`}
                  >
                    <span className="w-6 text-center text-sm text-muted-foreground">
                      {index + 1}
                    </span>
                    
                    <motion.button
                      className="flex-1 flex items-center gap-3 text-left min-w-0"
                      onClick={() => handlePlaySong(song)}
                      whileTap={{ scale: 0.98 }}
                      disabled={isRemoving}
                    >
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-primary/30 to-accent/30 flex items-center justify-center overflow-hidden flex-shrink-0 shadow-lg">
                        {song.cover_url ? (
                          <img src={song.cover_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-primary/20 to-accent/20" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className={`font-medium text-[15px] truncate ${isActive ? 'text-primary' : ''}`}>
                          {song.title}
                        </p>
                        <p className="text-[13px] text-muted-foreground truncate">{song.artist}</p>
                      </div>
                    </motion.button>
                    
                    {/* Action buttons */}
                    <div className="flex items-center gap-1">
                      {!editingOrder && <SongQueueMenu song={song} />}
                      {editingOrder ? null : isActive && isPlaying ? (
                        <div className="flex items-end gap-[3px] h-4 mr-2">
                          {[...Array(3)].map((_, i) => (
                            <motion.div
                              key={i}
                              className="w-[3px] bg-primary rounded-full"
                              animate={{ height: [5, 14, 5] }}
                              transition={{ duration: 0.5, repeat: Infinity, delay: i * 0.12, ease: "easeInOut" }}
                            />
                          ))}
                        </div>
                      ) : (
                        <>
                          <LikeButton songId={song.id} size="sm" />
                          <DownloadButton song={song} size="sm" />
                          {isOwner && (
                            <motion.button
                              className="p-2 rounded-full text-muted-foreground hover:text-destructive transition-colors"
                              onClick={() => handleRemoveSong(song.playlist_song_id)}
                              aria-label={`Remove ${song.title} from playlist`}
                              whileTap={{ scale: 0.9 }}
                              disabled={isRemoving || editingOrder}
                            >
                              {isRemoving ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Trash2 className="w-4 h-4" />
                              )}
                            </motion.button>
                          )}
                        </>
                      )}
                    </div>
                  </SortableSongRow>
                );
              })}
            </Reorder.Group>
          )}
        </div>

        <BottomNav />

        {/* Add songs modal */}
        <AddSongsToPlaylistModal
          isOpen={showAddSongs}
          onClose={() => setShowAddSongs(false)}
          playlistId={id || ''}
          existingSongIds={songs.map(s => s.id)}
          onSongsAdded={handleSongsAdded}
        />
      </motion.div>
    </TabTransition>
  );
};

export default PlaylistDetail;