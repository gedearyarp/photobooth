# Airmail Photobooth

A photobooth for long-distance besties. One person opens a booth and sends the link, both hit ready, and you each strike 4 prompted poses at the same moment from your own city. Both screens get the same black and white strip: two columns, airmail border, city names, local times and a postmark.

Stack: Next.js 15 (App Router) + Supabase Realtime (broadcast only). No database tables, no storage bucket, no auth. Photos go straight from one browser to the other through the realtime channel and are never saved on a server.

## Run it locally (no Supabase needed)

```bash
npm install
npm run dev
```

Open http://localhost:3000, click **Open a booth**, then open the same booth URL in a second tab. Without Supabase keys the app runs in LOCAL MODE and the two tabs talk over `BroadcastChannel`, so you can test the whole flow on one laptop.

## Make it work across devices (Supabase)

1. Create a free project at supabase.com.
2. Project Settings > API: copy the **Project URL** and the **anon public key**.
3. `cp .env.example .env.local` and fill in:
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...
   ```
4. Restart `npm run dev`. The LOCAL MODE banner disappears.

That's all: Realtime broadcast on public channels works out of the box. If you turned on "private channels only" in Realtime settings, turn it off for this app.

## Deploy (Vercel)

1. Push this folder to a GitHub repo.
2. Import it on vercel.com.
3. Add the two `NEXT_PUBLIC_SUPABASE_*` env vars.
4. Deploy. The camera needs HTTPS, which Vercel gives you.

## How it works

| Piece | Where |
| --- | --- |
| Landing + "open a booth" (random 6 char room id) | `app/page.tsx` |
| Booth flow: lobby, synced shoot, printing, done | `components/Booth.tsx` |
| Realtime transport (Supabase or BroadcastChannel) | `lib/transport.ts` |
| B&W capture, grain, vignette, strip compositing | `lib/image.ts` |
| Synth sounds (tick, shutter, chime, printer) | `lib/sound.ts` |
| Prompts, timings, titles, optional music | `lib/config.ts` |

Sync flow:
- Both cameras show live side by side (WebRTC, signalled over the same channel), in the same left/right order as the final strip.
- Each tab sends a small `hello` heartbeat every 4s (a refresh keeps the same id via sessionStorage) (city, timezone, ready, camera ok).
- The first two people in the room are the pair; a third visitor sees "booth full".
- Whoever opened the booth first is the host. When both are ready, the host broadcasts `start` (repeated until the partner is seen shooting; both back out to the lobby after 3.5s if not) and delays its own countdown by half the measured round trip so both shutters line up.
- Each photo is a clean 600x480 JPEG (about 40 KB) sent as its own broadcast message; film grain is added when the strip is composed. Only missing photos are re-requested.
- Both browsers composite the strip with the host on the left, so the two strips match.

## Customise

Everything for a new "drop" is in `lib/config.ts`:
- `shots` and the timings: 4 shots, a 3 2 1 countdown each, no pose prompts.
- `stripTitle`, `name`, `tagline`.
- `music`: put a track you have the rights to in `/public` and set `music: { src: "/track.mp3", volume: 0.6 }`. It starts on both devices when the shoot starts.

Colors and type live at the top of `app/globals.css` (airmail red `#c8102e`, blue `#1d3c8f`, Anton + Courier Prime, self-hosted via `@fontsource`).

## Known limits

- Live video is peer-to-peer WebRTC with public STUN only (no TURN server). On strict networks it can't connect; the booth then falls back to swapping small snapshots about 3 times a second over Supabase so you can still line up poses.
- The shot timing starts when each browser receives `start`, so the two sides can be a few hundred ms apart. Fine for a photobooth.
- Supabase free tier limits concurrent realtime connections (200) and messages. Plenty for a launch; upgrade if a reel really blows up.

## Smoother live video on strict networks (optional TURN)

Without TURN, some pairs (mobile data, office or uni Wi-Fi) can't connect peer to peer and get the low-bandwidth snapshot view. To fix that, get free TURN credentials (for example Metered or Cloudflare Realtime TURN) and add on Vercel:

```
NEXT_PUBLIC_TURN_URL=turn:your.turn.host:443?transport=tcp
NEXT_PUBLIC_TURN_USERNAME=...
NEXT_PUBLIC_TURN_CREDENTIAL=...
```

Add `?nortc` to a booth URL to force the snapshot fallback when testing.

## Supabase limits to watch

Free plan: 200 concurrent connections, 100 messages/second for the whole project, 256 KB per broadcast. Exceeding messages/second disconnects every client, so keep this app on its own Supabase project and upgrade to Pro if it gets busy.
