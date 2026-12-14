import { createClient, type RealtimeChannel } from "@supabase/supabase-js";

export type Msg =
  | { t: "hello"; from: string; peer: PeerInfo }
  | { t: "bye"; from: string }
  | { t: "start"; from: string; round: number }
  | { t: "frame"; from: string; round: number; idx: number; data: string; time: string }
  | { t: "resend"; from: string; to: string; round: number; need: number[] }
  | { t: "rtc"; from: string; to: string; kind: "offer" | "answer"; sdp: string }
  | { t: "peek"; from: string; data: string }
  | { t: "ping"; from: string; to: string; ts: number }
  | { t: "pong"; from: string; to: string; ts: number };

export type PeerInfo = {
  id: string; // stable for this tab, survives a refresh
  sid: string; // new on every page load, so a refresh can be told apart
  name: string;
  city: string;
  tz: string;
  joinedAt: number;
  ready: boolean;
  camOk: boolean;
  phase?: string; // which screen they are on, so a start is only sent to someone in the lobby
};

export interface Transport {
  mode: "supabase" | "local";
  send(msg: Msg): void;
  onMessage(cb: (msg: Msg) => void): void;
  onStatus(cb: (ok: boolean) => void): void;
  close(): void;
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export function hasSupabase() {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

// Supabase Realtime "broadcast" only: no tables, no storage, nothing to migrate.
function supabaseTransport(room: string): Transport {
  const client = createClient(SUPABASE_URL!, SUPABASE_KEY!, {
    realtime: { params: { eventsPerSecond: 20 } },
  });
  const channel: RealtimeChannel = client.channel(`booth:${room}`, {
    config: { broadcast: { self: false, ack: false } },
  });
  let msgCb: (m: Msg) => void = () => {};
  let statusCb: (ok: boolean) => void = () => {};

  channel.on("broadcast", { event: "msg" }, ({ payload }) => msgCb(payload as Msg));
  channel.subscribe((status) => statusCb(status === "SUBSCRIBED"));

  return {
    mode: "supabase",
    send(msg) {
      channel.send({ type: "broadcast", event: "msg", payload: msg });
    },
    onMessage(cb) {
      msgCb = cb;
    },
    onStatus(cb) {
      statusCb = cb;
    },
    close() {
      client.removeChannel(channel);
    },
  };
}

// Dev fallback: two tabs in the same browser talk over BroadcastChannel.
function localTransport(room: string): Transport {
  const bc = new BroadcastChannel(`booth:${room}`);
  let msgCb: (m: Msg) => void = () => {};
  bc.onmessage = (e) => msgCb(e.data as Msg);
  return {
    mode: "local",
    send(msg) {
      bc.postMessage(msg);
    },
    onMessage(cb) {
      msgCb = cb;
    },
    onStatus(cb) {
      setTimeout(() => cb(true), 0);
    },
    close() {
      bc.close();
    },
  };
}

export function createTransport(room: string): Transport {
  return hasSupabase() ? supabaseTransport(room) : localTransport(room);
}
