# Roadmap

## Current request — Updated loading cards
- [x] Refresh shared music, library, search, artist and playlist skeleton cards and navigation loading screens.
- [x] Show compact Same Vibe placeholders only while its recommendations are loading.
- [x] Build OK; actual shared components checked in Chromium at 1280×1800 and 390×844, with no horizontal overflow and reduced-motion shimmer disabled.
- [ ] Verify Same Vibe loading during live playback on a physical Android phone; isolated browser component checks do not exercise the native player.

## Current request — Stop recommendation loops
- [x] Fix exhausted shuffle and manual Next looping with Repeat off; preserve heard positions across queue edits.
- [x] Explore up to four current/recent related-song seeds, filter queued/heard songs before limits, retain bounded session exclusions, and share in-flight refill results.
- [x] All 300 regressions passed; browser verifies ordinary/shuffled Next do not replay an exhausted Repeat-off queue; build OK.
- [ ] Verify continuous live recommendations in a newly built APK on a physical Android phone; browser fixtures and provider-mocked tests cannot establish real-device behavior.

## Current request — Finish Android verification (25 December)
- [x] Confirm GitHub APK build #1140 includes commit 5a137840; native unit tests, signed release compilation, manifest/signature checks and website publication all succeeded.
- [x] Download the live website APK and verify its actual bundled shell reaches Sign in without page errors in Chromium with a stubbed Android bridge; website startup also passes.
- [x] Rerun all 288 app regression tests; latest preview build reports build OK.
- [ ] Verify streamed-song 403 recovery, song-radio refill, seeking and lock-screen/app-switch playback on a physical Android phone using the latest website APK. Chromium cannot exercise the Android audio service.

## Current request — Workspace connections
- [x] Relink GitHub API and Google Search Console after the workspace move during the radio fix; both live verification reads returned success.
- [x] Relink and verify GitHub API after the latest workspace move; live account read succeeded.
- [x] Relink and verify Google Search Console after the latest workspace move; verified properties read succeeded.
- [x] Both connections passed live reads after the preceding workspace move.

## Current request — Whole Android audit
- [x] Audit native playback, lifecycle, downloads, startup and Android bridge behavior without changing the layout or sound tuning.
- [x] Fix 14 confirmed defects across offline startup, queue/seek identity, recovery, event reconnection, listener cleanup, downloads and empty-service notifications; add focused regression coverage and run native tests for Play AABs.
- [x] 270 app tests, focused reruns, compiled Kotlin state-machine smoke checks, preview build, signed-in online/offline/reconnect browser flow and independent review passed.
- [x] Verify a full APK build: GitHub build #1140 passed native unit tests, signed release compilation and signature checks.
- [ ] Verify real-phone lock-screen/background playback, activity recreation, Bluetooth/audio focus, download migration and update installation; no physical phone is available here.

## Current request — Navigation and workspace connections
- [x] Recheck and relink GitHub API and Google Search Console after the additional workspace move at 12:35 UTC; both live reads succeeded.
- [x] Extend touch feedback to menu actions, Settings Back and Library tabs without duplicate ticks.
- [x] Add current-tab scroll-to-top and improve page preloading/scroll restoration without changing the look.
- [x] 25 focused regressions passed; signed-in switching, Library tabs, Back restoration, current-tab scrolling and Settings Back passed at 1280×1800 and 390×844.
- [x] Link and verify GitHub API and Google Search Console in the new workspace (both live reads succeeded).
- [ ] Verify vibration feel on Android: requires a physical phone.

## Current request — Native haptic touches
- [x] Load the native feedback plugin ahead of taps and fix missing selection ticks.
- [x] Add finger-down feedback to song cards, navigation, hearts, and playback controls; keep visuals and seeking unchanged.
- [x] Nine touch-feedback regressions passed; signed-in Home-to-Search navigation verified at 427×764 with no page errors.
- [ ] Verify vibration feel on an installed Android APK: requires a physical phone.

## Current request — 9 December: do all updates reach GitHub and the APK
- [x] Confirm every change is pushed to GitHub automatically and each push to main starts an APK build that replaces the website download on success.
- [ ] Confirm build #1098 (bass fix + hall reverb) finishes and universflow.in serves the new APK: watcher running, phone listening still needed.

## Current request — 5 December: revenue currency and workspace connections
- [x] Add INR/USD Revenue Insights conversion using validated current rates (4 tests pass, build OK).
- [ ] View the switch on the admin page: this session’s account is not an admin, so the page was not opened.
- [x] Connect GitHub API in the newly moved workspace (account read verified).
- [x] Connect Google Search Console in the newly moved workspace (verified sites listed).

## Current request — 5 December: Android seeking
- [x] Fix rejected ordinary seek numbers in the Android bridge, preserve the existing bar appearance, and expose seek failures instead of silently moving progress.
- [x] Native seek parsing compiled and passed 3 JVM tests; 18 app playback/progress tests passed and preview build is clean.
- [ ] Verify on a freshly built APK: requires Android CI and a phone.

## Current request — 4 December
- [x] Connect GitHub API in the newly moved workspace; live account read succeeded.
- [x] Connect Google Search Console in the newly moved workspace; verified Universflow properties read successfully.
- [x] Speed up verified New Releases refreshes and phone fetching (aligned two-minute caches, bounded pipelined date checks).
- [x] Capture APK Java/Kotlin and WebView crashes durably; deliver to admin error feed after restart.
- [x] Regression tests and labeled test-report delivery verified through the live backend and temporary admin UI; test access and data removed.
- [ ] Compile/install a fresh APK and trigger a real native crash: Android SDK/JVM and a physical phone are unavailable here; native signals and ANRs are not captured by this handler.

## Current request — 2 December
- [x] Remix/mashup search ranks by YouTube views (live order verified; YouTube search listings do not include likes).
- [x] Honest 320 kbps switch: APK waits up to 1.8 s for a strictly matched JioSaavn 320 kbps original (decision tests pass; full APK build and phone listening still needed).
- [x] Treble (Off/+2/+4/+6 dB) and reverb (Off/Light/Medium/Large) as fixed choices.

## Current request — 1 December: ad screen
- [x] Replace the oversized ad/loading presentation with a restrained opaque full-screen layout and uncropped media.
- [x] Browser checks with isolated test media: loading, mute/unmute, skip callback, phone/desktop screenshots and no overflow; ad stats tests passed and build log clean.
- [ ] Verify the real campaign on an installed APK: requires a new APK build and physical phone; browser test media does not establish live campaign delivery.

## Current request — 30 November: APK audio quality
- [x] Reconnect GitHub API and Google Search Console after the 1 December workspace move (both live reads verified).
- [x] Fix and measure the top EQ band on lower-rate audio (+6 dB verified at supported centres on 32/44.1/48 kHz sources).
- [x] Preserve neutral PCM peaks and normalize the complete room mix instead of attenuating only the dry track.
- [x] Run native audio regressions (22 JVM tests, actual Media3 1.4.1 PCM classes; Android identity/priority calls substituted locally) and 203 app tests.
- [ ] Full APK compilation and physical-phone listening: requires Android CI and a phone; local JVM tests do not verify the Android service, speaker/headphones, or hardware output.

## Current request — 28 November
- [x] Search: explicit remixes/versions, lyric-verified provider matches and Unicode queries (live provider ranking verified; fresh APK not tested)
- [x] Connect GitHub API fresh in the new workspace (profile read verified)
- [x] Connect Google Search Console fresh in the new workspace (verified sites listed)

## Current request — 22 November
- [x] Connect GitHub API in the newest workspace (account read verified)
- [x] Connect Google Search Console in the newest workspace (verified sites listed)
- [x] Background glitch: phone reports showed every reopen re-looked-up the song and failed in background; reopens now reuse the playing address (needs fresh APK test)
- [x] 9D rebuilt as a real head-model sound (7 sound tests pass; phone listening pending)
- [x] Connect GitHub API in the newest workspace
- [x] Connect Google Search Console in the newest workspace

## Earlier — 21 November
- [x] Search: originals lifted, same-title soundalikes and unrequested versions pushed down (tests pass; APK not tried).
- [x] Recommendations: mixes drop slowed/lofi/remix re-uploads and no artist runs more than twice (tests pass).
- [x] New Releases newest first by verified date; live India shelf confirmed newest-first.
- [x] Payments: one review per payment, exact 30/60/90 days, honest manual-review wording; no real payment submitted.
- [x] Security: system push and expiry jobs locked to the backend; saved scan had no active findings.
- [x] EQ and Studio Spaces: user confirms they sound great; leave audio unchanged.
- [x] Connect GitHub API in the newest workspace (account read verified).
- [x] Connect Google Search Console in the newest workspace (verified sites listed).

- [x] APK background recovery: bounded repeated stream restarts, reduced neutral PCM maths, aligned startup buffer; 21 JVM audio/state tests and 154 web tests passed.
- [ ] Verify this background fix in a freshly built APK while switching apps; blocked on full Android CI build and physical-phone testing (service/plugin not compiled locally, room-builder thread requires Android).
- [ ] Restore delivery of current playback fixes to the APK build repository: checked 2026-11-14 17:18 UTC, GitHub main/latest successful APK still uses the 14:59 account/search commit and lacks PlaybackRetryBudget; requires Project settings → Git status/re-check (agent cannot operate sync settings). User confirms glitches affect streams, not downloads.


- [x] Fix stale favorites, followed artists, and typing suggestions; 154 tests passed and signed-in search checked on mobile viewport.

- [x] Reconnect GitHub API and Google Search Console (another workspace move; both verified)
- [x] Unavailable songs: fixed false skips (longer start time, real retry, no cross-song client benching); needs fresh APK test
- [ ] Dead Studio Spaces on phone: code path looks correct and premium is active; needs on-phone check of whether EQ/bass work too

- [x] Connect GitHub API in the latest workspace (account read verified)
- [x] Connect Google Search Console in the latest workspace (verified sites listed)

- [x] APK app-switch stability and clean sound: corrected overlap/focus, recovery, lock renewal and native gain processing; native sound tests pass, phone listening still needs a fresh APK.

- [ ] Studio Spaces rebuilt as convolution with physically modelled rooms (measured -4..-9 dB room level on music vs old -10..-22 dB; 126 tests pass, demos rendered; needs fresh APK on a phone)
- [x] Connect GitHub API (workspace moved again, account read verified)
- [x] Connect Google Search Console (workspace moved again, sites listed)

- [x] Automatic Premium activation and expiry messages (activation, 3-day, 1-day and expired notices; delivery needs real event/device testing)
- [x] Account deletion reason/review/confirmation steps and admin request list (signed-in screens checked without submitting a destructive request)
- [ ] Account deletion confirmation email (sender setup required)
- [x] Connect GitHub API in the newly moved workspace (account read verified)
- [x] Connect Google Search Console in the newly moved workspace (verified properties read)

- [x] Advanced admin panel: user detail drawer, Content Control page, System Health live error feed
- [x] Fix offline player: player now prefers the downloaded local copy before any network resolve (needs fresh APK to verify on phone)
- [x] Merge GitHub PR #2 (Lovable sync) — sitemap conflict resolved, PR merged into main
- [x] Re-link GitHub API + Google Search Console connectors (new workspace)

- [x] Reconnect GitHub API and Search Console in new workspace
- [x] AI Command Center in admin
- [x] Connect GitHub API
- [x] Connect Google Search Console
- [x] Studio Spaces: every space must sound distinct and real (stadium/concert/etc.) — native room engine rebuilt (needs fresh APK on a phone)
- [x] Re-link GitHub API + Google Search Console in this workspace (new move)
- [x] Deliver background-playback changes to GitHub (pushed via API, APK build succeeded; phone test pending)

- [x] Link GitHub API and Google Search Console in the new workspace

- [x] Link GitHub API and Google Search Console in the new workspace (again)
- [x] Fix EQ: 1:1 slider mapping, matched high bands, bass-safe limiter (web tests pass; native compile + phone listening pending)

- [x] Reconnect GitHub API and Google Search Console after workspace move
- [x] Fix APK Search crash on first keystroke (server calls had no server on the phone)

- [x] Reconnect GitHub API and Google Search Console in the new workspace
- [x] Lock-screen streamed playback glitch: chunked googlevideo loading (phone test still needed)

- [x] Splash screen glitch on app load (phone test needed)
- [x] Kotlin audit: app/song glitches (phone test needed)
- [x] YouTube-style recommendations from YouTube Music mixes of own plays
- [x] Reconnect GitHub API + Search Console (workspace move 2)
- [x] Reconnect GitHub API + Search Console (new workspace)
- [x] Reconnect GitHub API + Search Console (workspace move, 19 Nov)

- [x] Reconnect GitHub API and Google Search Console in new workspace

- [x] Relink GitHub API + Search Console in new workspace

- [x] Reconnect GitHub API and Google Search Console in new workspace
- [x] Replace 8D with Live Stage sound

- [x] Redesign lyrics screen; remove fake emotion UI
- [x] Reconnect GitHub API + Search Console (new workspace)

- [x] Reconnect GitHub API + Search Console (workspace move 2)

## Smart queue and playlist ordering
- [x] Add Play Next and safe upcoming-only queue controls.
- [x] Add touch/keyboard playlist reordering with atomic owner-only saving.
- [x] Run regressions and verify saved ordering in the signed-in app (25 tests; phone-layout drag/save/reload and queue clear checked; APK device testing not available).

## Notification popup & workspace move
- [x] Replace center-screen notification popup with a clean top-center black pill and verify visually.
- [x] Connect GitHub API in the new workspace.
- [x] Connect Google Search Console in the new workspace.

## Workspace connections
- [x] GitHub API and Google Search Console linked in new workspace

- [x] Big Cover player option + softer cover edges
- [x] Reconnect GitHub API and Google Search Console in new workspace

## Current request — Remove all vibrations
- [x] Remove vibration from bottom navigation taps.
- [x] Turn off every vibration: delete the haptics hook and all call sites, the Settings "Haptic Feedback" toggle, direct navigator.vibrate calls, and the Android VIBRATE permission.
- [ ] Verify on a physical Android phone that nothing vibrates anymore.

## Current request — "Be there" headphone room mode (APK)
- [x] Fix APK build: duplicate onPlayWhenReadyChanged in ExoPlayerService.
- [x] Virtual front speakers ("Be there" toggle, off by default) for Studio Spaces, using the measured head data.
- [x] New Car, Living room and Cinema spaces (modelled rooms, not recordings).
- [x] Full APK build on GitHub: #1140 succeeded, including native tests.
- [ ] Listen on a real phone with headphones.

## Current request — Liquid tabs
- [x] Sliding liquid highlight on the bottom bar, Library, Recap, Studio and admin tabs (same colours and positions).
- [ ] Feel check on a real phone.

## Liquid interaction upgrade
- [x] Strengthen tab transitions with merging drops and preserve the outgoing tab across page switches.
- [x] Add liquid switch movement and like-heart splashes without vibration or layout changes.
- [x] Phone-size preview: tabs stretch with merging droplets and settle on selection; switches toggle and restore correctly; reduced motion suppresses switch effects.
- [x] All 261 regression tests pass; independent review fix keeps heart splashes tied to the tapped song.
- [ ] Check liquid movement on a physical Android phone (requires the next APK).

## Equalizer — real listening tools
- [x] Headphone crossfeed (Off / Light / Medium / Strong), balance slider and mono switch, on Android and web.
- [x] Phone-sized preview: select, save, reload and reset listening controls.
- [x] Compile and pass seven Kotlin output-stage tests; pass the web regression suite.
- [ ] Listen on a real phone with headphones (needs the next APK build).

## Playback failures (from admin error reports)
- [x] A rejected stream (403) now triggers a fresh lookup on the first failed load instead of after twelve retries.
- [x] Android app reports a real "no playable source" event; React crash reports keep their error number.
- [x] Reproduce React #418 from the bundled APK screen and remove first-render mismatches; browser diagnostic build no longer reports #418.
- [x] Restore actual song-radio queue refill and phone-first YouTube Music mixes; do not cache empty Same Vibe responses.
- [x] Check all shared song-radio callers: Home taste pool, Discover, Made For You, Search, fullscreen suggestions and automatic/manual refill.
- [x] Final APK shell and website reach Sign in without page errors; 288 regression tests pass.
- [x] Catch unavailable native audio-focus plugin promises instead of reporting unhandled startup errors.
- [x] Reconnect GitHub API and Google Search Console after the workspace move.
- [ ] Confirm the startup fix, new song-radio path and 403 recovery on a physical phone with the next APK.
- [ ] Songs with genuinely unavailable sources cannot be guaranteed playable; real-device reports after the update are needed to identify any remaining failures.

- [x] Explain web embedded-player fallback; user explicitly chose to keep it on the website.

## Open UI — selected music interactions
- [x] Adapt Apple Music play/pause cover press and springy icon transition (Open UI 1397339491).
- [x] Enhance the existing like splash with a rose ring and un-like dip (Open UI 1352194170).
- [x] Browser: cover repeatedly settles at paused/playing sizes without page errors; like ring appeared; test like removed.
- [ ] Check the two animations on a physical Android phone with the next APK.
