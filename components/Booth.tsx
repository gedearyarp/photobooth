"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BOOTH } from "@/lib/config";
import { captureFrame, composeStrip, type Column } from "@/lib/image";
import { chime, printer, shutter, tick, unlockAudio } from "@/lib/sound";
import { createTransport, type Msg, type PeerInfo, type Transport } from "@/lib/transport";

type Phase = "lobby" | "shooting" | "waiting" | "printing" | "done";
type Peer = PeerInfo & { lastSeen: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clock = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const order = (a: PeerInfo, b: PeerInfo) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1);

function defaultCity() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return (tz.split("/").pop() || "HERE").replace(/_/g, " ").toUpperCase();
  } catch {
    return "HERE";
  }
}

export default function Booth({ room }: { room: string }) {
  // ---------- identity ----------
  const [me, setMe] = useState<PeerInfo>(() => ({
    id: crypto.randomUUID().slice(0, 8),
    city: defaultCity(),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    joinedAt: Date.now(),
    ready: false,
    camOk: false,
  }));
  const meRef = useRef(me);
  meRef.current = me;

  const [peers, setPeers] = useState<Record<string, Peer>>({});
  const peersRef = useRef(peers);
  peersRef.current = peers;

  const [connected, setConnected] = useState(false);
  const [mode, setMode] = useState<"supabase" | "local">("local");
  const transportRef = useRef<Transport | null>(null);

  // ---------- session ----------
  const [phase, setPhaseState] = useState<Phase>("lobby");
  const phaseRef = useRef<Phase>("lobby");
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const roundRef = useRef(0);
  const partnerRef = useRef<PeerInfo | null>(null);
  const framesRef = useRef<{ mine: string[]; theirs: string[]; myTime: string; theirTime: string }>({
    mine: [],
    theirs: [],
    myTime: "",
    theirTime: "",
  });
  const [frameTick, setFrameTick] = useState(0); // re-render when frames arrive
  const [shot, setShot] = useState(-1);
  const [count, setCount] = useState(0);
  const [flashKey, setFlashKey] = useState(0);
  const [strip, setStrip] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // ---------- camera ----------
  const streamRef = useRef<MediaStream | null>(null);
  const videoEl = useRef<HTMLVideoElement | null>(null);
  const [camErr, setCamErr] = useState<string | null>(null);

  const videoRef = useCallback((el: HTMLVideoElement | null) => {
    videoEl.current = el;
    if (el && streamRef.current) {
      el.srcObject = streamRef.current;
      el.play().catch(() => {});
    }
  }, []);

  const startCamera = useCallback(async () => {
    setCamErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoEl.current) {
        videoEl.current.srcObject = stream;
        videoEl.current.play().catch(() => {});
      }
      setMe((m) => ({ ...m, camOk: true }));
    } catch (e: any) {
      setCamErr(e?.name === "NotAllowedError" ? "Camera blocked. Allow it in your browser settings." : "Couldn't open the camera.");
    }
  }, []);

  useEffect(() => {
    startCamera();
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, [startCamera]);

  // ---------- who's who ----------
  const everyone = useMemo(() => [me, ...Object.values(peers)].sort(order), [me, peers]);
  const myIndex = everyone.findIndex((p) => p.id === me.id);
  const isFull = myIndex >= 2;
  const partner = isFull ? null : everyone.slice(0, 2).find((p) => p.id !== me.id) ?? null;
  const amHost = myIndex === 0;

  // ---------- messaging ----------
  const send = useCallback((m: Msg) => transportRef.current?.send(m), []);
  const sayHello = useCallback(() => send({ t: "hello", from: meRef.current.id, peer: meRef.current }), [send]);

  const sendMyFrames = useCallback(() => {
    const f = framesRef.current;
    f.mine.forEach((data, idx) => {
      if (data) send({ t: "frame", from: meRef.current.id, round: roundRef.current, idx, data, time: f.myTime });
    });
  }, [send]);

  const runSequence = useCallback(
    async (round: number) => {
      chime();
      const alive = () => roundRef.current === round && phaseRef.current === "shooting";
      for (let i = 0; i < BOOTH.prompts.length; i++) {
        if (!alive()) return;
        setShot(i);
        await sleep(BOOTH.promptMs);
        for (let n = 3; n >= 1; n--) {
          if (!alive()) return;
          setCount(n);
          tick();
          await sleep(BOOTH.countMs);
        }
        setCount(0);
        if (!alive() || !videoEl.current) return;
        const data = captureFrame(videoEl.current);
        shutter();
        setFlashKey((k) => k + 1);
        const f = framesRef.current;
        if (i === 0) f.myTime = clock();
        f.mine[i] = data;
        setFrameTick((t) => t + 1);
        send({ t: "frame", from: meRef.current.id, round, idx: i, data, time: f.myTime });
        await sleep(BOOTH.afterShotMs);
      }
      setShot(-1);
      if (alive()) setPhase("waiting");
    },
    [send]
  );

  const onStart = useCallback(
    (round: number) => {
      if (phaseRef.current !== "lobby") return;
      const all = [meRef.current, ...Object.values(peersRef.current)].sort(order).slice(0, 2);
      const p = all.find((x) => x.id !== meRef.current.id);
      if (!p) return;
      roundRef.current = round;
      partnerRef.current = p;
      framesRef.current = { mine: [], theirs: [], myTime: "", theirTime: "" };
      setStrip(null);
      setFrameTick((t) => t + 1);
      setPhase("shooting");
      if (BOOTH.music) {
        const a = new Audio(BOOTH.music.src);
        a.volume = BOOTH.music.volume;
        a.play().catch(() => {});
      }
      runSequence(round);
    },
    [runSequence]
  );

  // transport lifecycle
  useEffect(() => {
    const t = createTransport(room);
    transportRef.current = t;
    setMode(t.mode);
    t.onStatus((ok) => {
      setConnected(ok);
      if (ok) sayHello();
    });
    t.onMessage((m) => {
      const myId = meRef.current.id;
      if (m.from === myId) return;
      switch (m.t) {
        case "hello": {
          const isNew = !peersRef.current[m.from];
          setPeers((ps) => ({ ...ps, [m.from]: { ...m.peer, lastSeen: Date.now() } }));
          if (isNew) sayHello();
          break;
        }
        case "bye":
          setPeers((ps) => {
            const { [m.from]: _, ...rest } = ps;
            return rest;
          });
          break;
        case "start":
          onStart(m.round);
          break;
        case "frame": {
          if (m.round !== roundRef.current || m.from !== partnerRef.current?.id) return;
          const f = framesRef.current;
          f.theirs[m.idx] = m.data;
          f.theirTime = m.time;
          setFrameTick((x) => x + 1);
          break;
        }
        case "resend":
          if (m.to === myId && m.round === roundRef.current) sendMyFrames();
          break;
      }
    });

    const hb = setInterval(sayHello, 1500);
    const prune = setInterval(() => {
      const now = Date.now();
      setPeers((ps) => {
        const next: Record<string, Peer> = {};
        let changed = false;
        for (const [k, v] of Object.entries(ps)) {
          if (now - v.lastSeen < 5500) next[k] = v;
          else changed = true;
        }
        return changed ? next : ps;
      });
    }, 1000);
    const bye = () => t.send({ t: "bye", from: meRef.current.id });
    window.addEventListener("pagehide", bye);

    return () => {
      bye();
      window.removeEventListener("pagehide", bye);
      clearInterval(hb);
      clearInterval(prune);
      t.close();
    };
  }, [room, sayHello, onStart, sendMyFrames]);

  // re-announce whenever my own state changes
  useEffect(() => {
    if (connected) sayHello();
  }, [me.ready, me.camOk, me.city, connected, sayHello]);

  // host kicks things off when both are ready
  const startedRef = useRef(-1);
  useEffect(() => {
    if (phase !== "lobby" || !amHost || !partner) return;
    if (!(me.ready && me.camOk && partner.ready && partner.camOk)) return;
    const round = roundRef.current + 1;
    if (startedRef.current === round) return;
    startedRef.current = round;
    send({ t: "start", from: me.id, round });
    onStart(round);
  }, [phase, amHost, partner, me, send, onStart]);

  // when both halves are in, print
  const f = framesRef.current;
  const mineDone = f.mine.filter(Boolean).length === BOOTH.prompts.length;
  const theirsDone = f.theirs.filter(Boolean).length === BOOTH.prompts.length;

  useEffect(() => {
    if (phase !== "waiting") return;
    if (mineDone && theirsDone) {
      (async () => {
        setPhase("printing");
        const p = partnerRef.current!;
        const mineCol: Column = { city: meRef.current.city, time: f.myTime, frames: f.mine };
        const theirCol: Column = { city: p.city, time: f.theirTime, frames: f.theirs };
        // left column = whoever opened the booth first, so both strips match
        const cols: [Column, Column] = order(meRef.current, p) < 0 ? [mineCol, theirCol] : [theirCol, mineCol];
        const url = await composeStrip(cols, room);
        setStrip(url);
        printer(4.4);
        await sleep(5400);
        if (phaseRef.current === "printing") setPhase("done");
      })();
      return;
    }
    // missing photos? ask for them again every few seconds
    const iv = setInterval(() => {
      if (partnerRef.current) send({ t: "resend", from: meRef.current.id, to: partnerRef.current.id, round: roundRef.current });
    }, 3500);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, mineDone, theirsDone, frameTick]);

  const partnerGone =
    (phase === "shooting" || phase === "waiting") && partnerRef.current && !peers[partnerRef.current.id];

  const backToLobby = () => {
    setPhase("lobby");
    setShot(-1);
    setCount(0);
    setMe((m) => ({ ...m, ready: false }));
  };

  const toggleReady = () => {
    unlockAudio();
    setMe((m) => ({ ...m, ready: !m.ready }));
  };

  const copyLink = async () => {
    const url = window.location.href;
    try {
      if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) {
        await navigator.share({ title: "Join my booth", text: "Be my other half of the strip", url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const saveStrip = () => {
    if (!strip) return;
    const a = document.createElement("a");
    a.href = strip;
    a.download = `airmail-strip-${room}.jpg`;
    a.click();
  };

  const shareStrip = async () => {
    if (!strip) return;
    try {
      const blob = await (await fetch(strip)).blob();
      const file = new File([blob], `airmail-strip-${room}.jpg`, { type: "image/jpeg" });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: BOOTH.stripTitle });
      else saveStrip();
    } catch {}
  };

  // ---------- render ----------
  const leftIsMe = !partner || order(me, partner) < 0;
  const p = partnerRef.current;
  const colsForMini = (() => {
    const mine = { city: me.city, frames: f.mine };
    const theirs = { city: p?.city ?? "…", frames: f.theirs };
    const meFirst = p ? order(me, p) < 0 : true;
    return meFirst ? [mine, theirs] : [theirs, mine];
  })();

  const MiniStrip = (
    <div className="mini">
      <div className="mini-head">
        <span>{colsForMini[0].city}</span>
        <span>{colsForMini[1].city}</span>
      </div>
      <div className="mini-grid">
        {Array.from({ length: BOOTH.prompts.length }).flatMap((_, r) =>
          colsForMini.map((c, ci) => (
            <div key={`${r}-${ci}`} className={`cell ${c.frames[r] ? "" : "pending"}`}>
              {c.frames[r] && <img src={c.frames[r]} alt="" />}
            </div>
          ))
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="edge" />
      <main className="booth">
        <div className="topbar">
          <Link href="/" className="display">
            {BOOTH.name}
          </Link>
          <span className="kicker">
            booth {room} · {connected ? "connected" : "connecting"}
          </span>
        </div>

        {mode === "local" && (
          <div className="banner">
            LOCAL MODE: no Supabase keys set. Open this same link in a second tab to test both halves.
          </div>
        )}

        {isFull && phase === "lobby" && (
          <div className="card" style={{ textAlign: "center", padding: 48 }}>
            <h2 className="display" style={{ fontSize: 56 }}>This booth is full</h2>
            <p>Two people are already in here. Open your own booth instead.</p>
            <Link href="/" className="btn">Open a booth</Link>
          </div>
        )}

        {partnerGone && (
          <div className="banner" style={{ background: "var(--red)" }}>
            Your other half lost connection.{" "}
            <button className="btn ghost" style={{ padding: "4px 10px", marginLeft: 10, color: "#fff" }} onClick={backToLobby}>
              Back to lobby
            </button>
          </div>
        )}

        {/* ---------------- LOBBY ---------------- */}
        {phase === "lobby" && !isFull && (
          <div className="cards" style={{ direction: leftIsMe ? "ltr" : "rtl" }}>
            <section className="card" style={{ direction: "ltr" }}>
              <div className="label">
                <h2 className="display">You</h2>
                {me.ready ? <span className="pill ok">ready</span> : <span className="pill wait">not ready</span>}
              </div>
              <div className="frame">
                <video ref={videoRef} muted playsInline autoPlay />
                {!me.camOk && (
                  <div className="empty">
                    <div>
                      <div className="display">{camErr ? "No camera" : "Camera"}</div>
                      <p>{camErr ?? "Allow camera access to join the strip."}</p>
                      {camErr && (
                        <button className="btn ghost" onClick={startCamera}>
                          Try again
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <div className="row">
                <input
                  className="input"
                  value={me.city}
                  maxLength={16}
                  onChange={(e) => setMe((m) => ({ ...m, city: e.target.value.toUpperCase() }))}
                  aria-label="Your city"
                />
                <button className={`btn ${me.ready ? "on" : ""}`} disabled={!me.camOk || !partner} onClick={toggleReady}>
                  {me.ready ? "Ready ✓" : "I'm ready"}
                </button>
              </div>
              {!partner && <p className="kicker" style={{ marginTop: 12 }}>ready unlocks once your other half joins</p>}
            </section>

            <section className="card" style={{ direction: "ltr" }}>
              <div className="label">
                <h2 className="display">Your other half</h2>
                {partner ? (
                  partner.ready ? <span className="pill ok">ready</span> : <span className="pill wait">joined</span>
                ) : (
                  <span className="pill red">waiting</span>
                )}
              </div>
              <div className="frame">
                <div className="empty">
                  {partner ? (
                    <div>
                      <div className="display">{partner.city} is here</div>
                      <p>{partner.ready ? "Ready when you are." : partner.camOk ? "Getting ready" : "Turning on their camera"}</p>
                    </div>
                  ) : (
                    <div>
                      <div className="display dots">Waiting for your half</div>
                      <p>Send them this booth&apos;s link. Any city, any timezone.</p>
                    </div>
                  )}
                </div>
              </div>
              <div className="row">
                <button className="btn ghost" onClick={copyLink}>
                  {copied ? "Link copied ✓" : "Send the link"}
                </button>
              </div>
            </section>
          </div>
        )}

        {/* ---------------- SHOOTING / WAITING ---------------- */}
        {(phase === "shooting" || phase === "waiting") && (
          <div className="shoot">
            <div className="stage">
              <div className="frame">
                <video ref={videoRef} muted playsInline autoPlay />
                {phase === "waiting" && (
                  <div className="empty" style={{ background: "rgba(244,239,228,.88)" }}>
                    <div>
                      <div className="display dots" style={{ fontSize: 44 }}>Waiting for {p?.city}</div>
                      <p>their photos are on the way</p>
                    </div>
                  </div>
                )}
              </div>
              {phase === "shooting" && shot >= 0 && (
                <div className="prompt" key={shot}>
                  <div className="kicker">
                    pose {shot + 1}/{BOOTH.prompts.length}
                  </div>
                  <div className="display">{BOOTH.prompts[shot].title}</div>
                  <div className="hint">{BOOTH.prompts[shot].hint}</div>
                </div>
              )}
              {count > 0 && (
                <div className="count">
                  <span key={count}>{count}</span>
                </div>
              )}
              {flashKey > 0 && <div className="flash" key={flashKey} />}
            </div>
            {MiniStrip}
          </div>
        )}

        {/* ---------------- PRINTING ---------------- */}
        {phase === "printing" && (
          <div className="printing">
            <h2 className="display dots" style={{ fontSize: 48 }}>Posting your strip</h2>
            <div className="slot" />
            <div className="outtray">{strip && <img src={strip} alt="Your photo strip" />}</div>
          </div>
        )}

        {/* ---------------- DONE ---------------- */}
        {phase === "done" && strip && (
          <div className="done">
            <div className="strip">
              <img src={strip} alt="Your photo strip" />
            </div>
            <div>
              <span className="stamp">DELIVERED</span>
              <h2 className="display">
                Two cities.
                <br />
                One strip.
              </h2>
              <p>Same strip landed on both screens. Save it before you close the tab.</p>
              <div className="row">
                <button className="btn" onClick={saveStrip}>
                  Save strip
                </button>
                <button className="btn ghost" onClick={shareStrip}>
                  Share
                </button>
                <button className="btn ghost" onClick={backToLobby}>
                  Shoot again
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
