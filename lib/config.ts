// Everything you'd want to tweak for a new "drop" lives here.

export const BOOTH = {
  name: "AIRMAIL PHOTOBOOTH",
  tagline: "a photobooth for long-distance besties",
  stripTitle: "TWO CITIES, ONE STRIP",
  site: "photobooth.gedearya.com", // printed under the strip

  shots: 4,

  // Timings in ms
  firstDelayMs: 1800, // "get ready" before the first countdown
  betweenMs: 1200, // pause between shots so you can change pose
  countMs: 800, // per countdown number (3, 2, 1)

  // Optional background track. Put an audio file you have the rights to in /public
  // (e.g. /public/track.mp3) and set src: "/track.mp3". null = synth sounds only.
  music: null as null | { src: string; volume: number },
};

export const CELL_W = 600;
export const CELL_H = 480;

// Public STUN servers for the live side-by-side video (WebRTC).
// Optional TURN relay (makes live video work on strict networks): set these three env vars.
const TURN_URL = process.env.NEXT_PUBLIC_TURN_URL;
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ...(TURN_URL
    ? [
        {
          urls: TURN_URL.split(",").map((u) => u.trim()),
          username: process.env.NEXT_PUBLIC_TURN_USERNAME,
          credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
        },
      ]
    : []),
];
