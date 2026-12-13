// Everything you'd want to tweak for a new "drop" lives here.

export const BOOTH = {
  name: "AIRMAIL BOOTH",
  tagline: "a photobooth for long-distance besties",
  stripTitle: "TWO CITIES, ONE STRIP",

  // One prompt per shot. Both people see the same prompt at the same time,
  // and the poses are designed so the two halves "connect" across the strip.
  prompts: [
    { title: "WAVE ACROSS THE MAP", hint: "wave at the other half of the strip" },
    { title: "HALF A HEART", hint: "make one half, they make the other" },
    { title: "UNWRAP SOMETHING", hint: "pretend to open the gift they sent you" },
    { title: "IT'S COLD HERE", hint: "show how cold (or hot) your city is" },
  ],

  // Timings in ms
  promptMs: 2200, // how long the pose prompt shows before the countdown
  countMs: 750, // per countdown number (3, 2, 1)
  afterShotMs: 700,

  // Optional background track. Put an audio file you have the rights to in /public
  // (e.g. /public/track.mp3) and set src: "/track.mp3". null = synth sounds only.
  music: null as null | { src: string; volume: number },
};

export const CELL_W = 600;
export const CELL_H = 480;
