import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Loader2, Users } from 'lucide-react';
import { summarizeByCampaign, summarizeByHour, type AdEventRow } from '@/lib/adBreakStats';

const RANGES = [7, 30, 90] as const;
const PAGE = 1000;

const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function AdAudienceDashboard({ campaignNames }: { campaignNames: Record<string, string> }) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [events, setEvents] = useState<AdEventRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setEvents(null);
    setError(null);
    (async () => {
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      const all: AdEventRow[] = [];
      for (let from = 0; from < 50_000; from += PAGE) {
        const { data, error: err } = await supabase
          .from('ad_events')
          .select('campaign_id,user_id,action,created_at')
          .gte('created_at', since)
          .order('created_at', { ascending: true })
          .range(from, from + PAGE - 1);
        if (err) { if (!cancelled) setError(err.message); return; }
        all.push(...((data ?? []) as AdEventRow[]));
        if (!data || data.length < PAGE) break;
      }
      if (!cancelled) setEvents(all);
    })();
    return () => { cancelled = true; };
  }, [days]);

  const campaigns = useMemo(() => (events ? summarizeByCampaign(events) : []), [events]);
  const hours = useMemo(() => (events ? summarizeByHour(events) : []), [events]);
  const maxBreaks = Math.max(1, ...hours.map((h) => h.breaks));
  const totals = campaigns.reduce((t, c) => ({ breaks: t.breaks + c.breaks, watched: t.watched + c.watched }), { breaks: 0, watched: 0 });
  const listeners = useMemo(() => new Set((events ?? []).filter((e) => e.action === 'view' && e.user_id).map((e) => e.user_id)).size, [events]);
  const best = [...hours].filter((h) => h.breaks >= 3).sort((a, b) => b.watchRate - a.watchRate || b.breaks - a.breaks).slice(0, 3);

  return (
    <section className="space-y-4 rounded-2xl border border-border/60 bg-card/60 p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <h2 className="flex min-w-0 items-center gap-2 truncate text-sm font-semibold text-foreground">
          <Users className="h-4 w-4 shrink-0 text-primary" /> Who watches your ad breaks
        </h2>
        <div className="flex shrink-0 gap-1">
          {RANGES.map((d) => (
            <button key={d} onClick={() => setDays(d)}
              className={`rounded-full px-2.5 py-1 text-xs ${d === days ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
              {d}d
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-xs text-rose-400">Couldn't load ad stats: {error}</p>}
      {!events && !error && <div className="flex h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>}

      {events && (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Free listeners reached" value={String(listeners)} />
            <Stat label="Ad breaks shown" value={String(totals.breaks)} />
            <Stat label="Watched to the end" value={totals.breaks ? pct(totals.watched / totals.breaks) : '—'} />
          </div>

          {totals.breaks === 0 ? (
            <p className="text-xs text-muted-foreground">No ad breaks in the last {days} days. Make sure a campaign is switched on and its dates include today.</p>
          ) : (
            <>
              <div>
                <p className="mb-2 text-xs text-muted-foreground">Ad breaks by hour (your local time) — taller = more listeners, brighter = more watched to the end</p>
                <div className="flex h-24 items-end gap-[2px]">
                  {hours.map((h) => (
                    <div key={h.hour} className="flex h-full flex-1 flex-col justify-end"
                      title={`${h.hour}:00 — ${h.breaks} breaks, ${pct(h.watchRate)} watched`}>
                      <div className="w-full rounded-t-sm bg-primary"
                        style={{ height: `${(h.breaks / maxBreaks) * 100}%`, opacity: h.breaks ? 0.3 + h.watchRate * 0.7 : 0 }} />
                    </div>
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-muted-foreground"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
                {best.length > 0 && (
                  <p className="mt-2 text-xs text-foreground">
                    Best hours to run ads: {best.map((h) => `${h.hour}:00 (${pct(h.watchRate)} watched)`).join(', ')}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                {campaigns.map((c) => (
                  <div key={c.campaignId} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-xl border border-border/40 px-3 py-2 text-xs">
                    <span className="min-w-0 truncate font-medium text-foreground">{campaignNames[c.campaignId] ?? 'Deleted campaign'}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {c.listeners} listeners · {c.breaks} breaks · {pct(c.watchRate)} watched · {c.skipped} skipped · {c.clicks} clicks
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/40 p-2">
      <div className="text-lg font-bold text-foreground">{value}</div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  );
}
