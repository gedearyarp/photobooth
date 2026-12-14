"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BOOTH, ICE_SERVERS } from "@/lib/config";
import { captureFrame, composeStrip, peekFrame, type Column } from "@/lib/image";
import { chime, printer, shutter, tick, unlockAudio } from "@/lib/sound";
import { createTransport, type Msg, type PeerInfo, type Transport } from "@/lib/transport";

type Phase = "lobby" | "shooting" | "waiting" | "printing" | "done";
type Peer = PeerInfo & { lastSeen: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clock = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const order = (a: PeerInfo, b: PeerInfo) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1);

function savedName() {
  try {
    return (localStorage.getItem("booth-name") || "").toUpperCase();
  } catch {
    return "";
  }
}

// What to call someone: their name, or their city if they left it blank
const label = (p: { name?: string; city: string }) => (p.name || "").trim() || p.city;

function defaultCity() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return (tz.split("/").pop() || "HERE").replace(/_/g, " ").toUpperCase();
  } catch {
    return "HERE";
  }
}

// Send one complete SDP (non-trickle ICE) so each side needs a single message.
function waitIce(pc: RTCPeerConnection) {
  return new Promise<void>((res) => {
    if (pc.iceGatheringState === "complete") return res();
    const t = setTimeout(res, 2500);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(t);
        res();
      }
    });
  });
}

export default function Booth({ room }: { room: string }) {
  // ---------- identity ----------
  const [me, setMe] = useState<PeerInfo>(() => ({
    id: crypto.randomUUID().slice(0, 8),
    name: savedName(),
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
  const [frameTick, setFrameTick] = useState(0);
  const [shot, setShot] = useState(-1); // -1 = get ready
  const [count, setCount] = useState(0);
  const [flashKey, setFlashKey] = useState(0);
  const [strip, setStrip] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // ---------- my camera ----------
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

  // ---------- their camera (WebRTC, with a low-fps fallback) ----------
  const pcRef = useRef<{ pc: RTCPeerConnection; peer: string } | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteEl = useRef<HTMLVideoElement | null>(null);
  const [remoteLive, setRemoteLive] = useState(false);
  const [peek, setPeek] = useState<string | null>(null);

  const remoteRef = useCallback((el: HTMLVideoElement | null) => {
    remoteEl.current = el;
    if (el && remoteStreamRef.current) {
      el.srcObject = remoteStreamRef.current;
      el.play().catch(() => {});
    }
  }, []);

  const closePc = useCallback(() => {
    pcRef.current?.pc.close();
    pcRef.current = null;
    remoteStreamRef.current = null;
    setRemoteLive(false);
  }, []);

  const makePc = useCallback(
    (peer: string) => {
      closePc();
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const s = streamRef.current;
      s?.getTracks().forEach((t) => pc.addTrack(t, s));
      pc.ontrack = (e) => {
        const rs = e.streams[0] || new MediaStream([e.track]);
        remoteStreamRef.current = rs;
        if (remoteEl.current) {
          remoteEl.current.srcObject = rs;
          remoteEl.current.play().catch(() => {});
        }
      };
      // only call it "live" once media can actually flow
      const update = () => {
        if (pcRef.current?.pc !== pc) return;
        const ice = pc.iceConnectionState;
        const live =
          (pc.connectionState === "connected" || ice === "connected" || ice === "completed") &&
          !!remoteStreamRef.current;
        setRemoteLive(live);
      };
      pc.onconnectionstatechange = update;
      pc.oniceconnectionstatechange = update;
      pcRef.current = { pc, peer };
      return pc;
    },
    [closePc]
  );

  // ---------- who's who ----------
  const everyone = useMemo(() => [me, ...Object.values(peers)].sort(order), [me, peers]);
  const myIndex = everyone.findIndex((p) => p.id === me.id);
  const isFull = myIndex >= 2;
  const partner = isFull ? null : everyone.slice(0, 2).find((p) => p.id !== me.id) ?? null;
  const amHost = myIndex === 0;

  // ---------- messaging ----------
  const send = useCallback((m: Msg) => transportRef.current?.send(m), []);
  const sayHello = useCallback(() => send({ t: "hello", from: meRef.current.id, peer: meRef.current }), [send]);

  const callPeer = useCallback(
    async (peer: string) => {
      try {
        const pc = makePc(peer);
        await pc.setLocalDescription(await pc.createOffer());
        await waitIce(pc);
        if (pcRef.current?.pc !== pc) return;
        send({ t: "rtc", from: meRef.current.id, to: peer, kind: "offer", sdp: pc.localDescription!.sdp });
      } catch {}
    },
    [makePc, send]
  );

  const answerPeer = useCallback(
    async (peer: string, sdp: string) => {
      try {
        const pc = makePc(peer);
        await pc.setRemoteDescription({ type: "offer", sdp });
        await pc.setLocalDescription(await pc.createAnswer());
        await waitIce(pc);
        if (pcRef.current?.pc !== pc) return;
        send({ t: "rtc", from: meRef.current.id, to: peer, kind: "answer", sdp: pc.localDescription!.sdp });
      } catch {}
    },
    [makePc, send]
  );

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
      setShot(-1);
      await sleep(BOOTH.firstDelayMs);
      for (let i = 0; i < BOOTH.shots; i++) {
        if (!alive()) return;
        setShot(i);
        if (i > 0) await sleep(BOOTH.betweenMs);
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
      }
      await sleep(600);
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
      setMe((m) => ({ ...m, ready: false }));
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
        case "rtc":
          if (m.to !== myId) return;
          if (m.kind === "offer") answerPeer(m.from, m.sdp);
          else {
            const cur = pcRef.current;
            if (cur && cur.peer === m.from && cur.pc.signalingState === "have-local-offer")
              cur.pc.setRemoteDescription({ type: "answer", sdp: m.sdp }).catch(() => {});
          }
          break;
        case "peek":
          setPeek(m.data);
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
      closePc();
    };
  }, [room, sayHello, onStart, sendMyFrames, answerPeer, closePc]);

  useEffect(() => {
    setMe((m) => (m.phase === phase ? m : { ...m, phase }));
  }, [phase]);

  useEffect(() => {
    if (connected) sayHello();
  }, [me.phase, me.ready, me.camOk, me.city, me.name, connected, sayHello]);

  // ---------- live video wiring ----------
  const partnerId = partner?.id;
  const partnerCam = partner?.camOk ?? false;

  // drop the call when the partner leaves or changes
  useEffect(() => {
    if (pcRef.current && pcRef.current.peer !== partnerId) closePc();
    if (!partnerId) setPeek(null);
  }, [partnerId, closePc]);

  // the host places the call, and re-dials if it drops or nobody answered
  useEffect(() => {
    if (!partnerId || !amHost || !me.camOk || !partnerCam) return;
    if (window.location.search.includes("nortc")) return; // debug: test the snapshot fallback
    const check = () => {
      const c = pcRef.current;
      const st = c?.pc.connectionState;
      if (!c || c.peer !== partnerId || st === "failed" || st === "closed" || st === "disconnected" || c.pc.signalingState === "have-local-offer")
        callPeer(partnerId);
    };
    check();
    const iv = setInterval(check, 8000);
    return () => clearInterval(iv);
  }, [partnerId, partnerCam, amHost, me.camOk, callPeer]);

  // fallback: if no live video after a while, trade small snapshots instead
  const [peekOn, setPeekOn] = useState(false);
  useEffect(() => {
    if (!partnerId || !me.camOk || !partnerCam || remoteLive) {
      setPeekOn(false);
      return;
    }
    const t = setTimeout(() => setPeekOn(true), 5000);
    return () => clearTimeout(t);
  }, [partnerId, me.camOk, partnerCam, remoteLive]);

  useEffect(() => {
    if (!peekOn || phase === "printing" || phase === "done") return;
    const c = document.createElement("canvas");
    const iv = setInterval(() => {
      if (!videoEl.current) return;
      const data = peekFrame(videoEl.current, c);
      if (data) send({ t: "peek", from: meRef.current.id, data });
    }, 200);
    return () => clearInterval(iv);
  }, [peekOn, phase, send]);

  // ---------- start + print ----------
  const startedRef = useRef(-1);
  useEffect(() => {
    if (phase !== "lobby" || !amHost || !partner) return;
    if (!(me.ready && me.camOk && partner.ready && partner.camOk)) return;
    if (partner.phase && partner.phase !== "lobby") return;
    const round = roundRef.current + 1;
    if (startedRef.current === round) return;
    startedRef.current = round;
    send({ t: "start", from: me.id, round });
    onStart(round);
  }, [phase, amHost, partner, me, send, onStart]);

  const f = framesRef.current;
  const mineDone = f.mine.filter(Boolean).length === BOOTH.shots;
  const theirsDone = f.theirs.filter(Boolean).length === BOOTH.shots;

  useEffect(() => {
    if (phase !== "waiting") return;
    if (mineDone && theirsDone) {
      (async () => {
        setPhase("printing");
        const p = partnerRef.current!;
        const mineCol: Column = { name: label(meRef.current), city: meRef.current.city, time: f.myTime, frames: f.mine };
        const theirCol: Column = { name: label(p), city: p.city, time: f.theirTime, frames: f.theirs };
        const cols: [Column, Column] = order(meRef.current, p) < 0 ? [mineCol, theirCol] : [theirCol, mineCol];
        const url = await composeStrip(cols, room);
        setStrip(url);
        printer(4.4);
        await sleep(5400);
        if (phaseRef.current === "printing") setPhase("done");
      })();
      return;
    }
    const iv = setInterval(() => {
      if (partnerRef.current) send({ t: "resend", from: meRef.current.id, to: partnerRef.current.id, round: roundRef.current });
    }, 3500);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, mineDone, theirsDone, frameTick]);

  // if their photos never show up, don't spin forever
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    setStuck(false);
    if (phase !== "waiting") return;
    const t = setTimeout(() => setStuck(true), 15000);
    return () => clearTimeout(t);
  }, [phase]);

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

  // ---------- render helpers ----------
  const them = (phase === "lobby" ? partner : partnerRef.current) ?? partner;
  const meLeft = !them || order(me, them) < 0;

  const myCell = (
    <div className="frame live" key="me">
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
      <span className="tag">{label(me)} · you</span>
    </div>
  );

  const theirCell = (
    <div className="frame live" key="them">
      {remoteLive ? (
        <video ref={remoteRef} muted playsInline autoPlay />
      ) : peek && them ? (
        <>
          <img className="peek" src={peek} alt="" />
          <span className="netnote">low-bandwidth mode</span>
        </>
      ) : (
        <div className="empty">
          {them ? (
            <div>
              <div className="display dots">{them.camOk ? "Connecting video" : `${label(them)} is here`}</div>
              <p>{them.camOk ? "linking your cameras" : "waiting for their camera"}</p>
            </div>
          ) : (
            <div>
              <div className="display dots">Waiting for your half</div>
              <p>Send them this booth&apos;s link. Any city, any timezone.</p>
            </div>
          )}
        </div>
      )}
      {them && <span className="tag">{label(them)}</span>}
    </div>
  );

  const pair = meLeft ? [myCell, theirCell] : [theirCell, myCell];

  // "ARYA & KIM PHOTOBOOTH" once both are here, otherwise the brand
  const title = them
    ? `${label(meLeft ? me : peers[them.id] ?? them)} & ${label(meLeft ? peers[them.id] ?? them : me)} PHOTOBOOTH`
    : BOOTH.name;

  const colsForMini = (() => {
    const p = partnerRef.current;
    const mine = { city: label(me), frames: f.mine };
    const theirs = { city: p ? label(peers[p.id] ?? p) : "…", frames: f.theirs };
    return !p || order(me, p) < 0 ? [mine, theirs] : [theirs, mine];
  })();

  const MiniStrip = (
    <div className="mini">
      <div className="mini-head">
        <span>{colsForMini[0].city}</span>
        <span>{colsForMini[1].city}</span>
      </div>
      <div className="mini-grid">
        {Array.from({ length: BOOTH.shots }).flatMap((_, r) =>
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
            {title}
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
          <section className="card">
            <div className="pair">{pair}</div>
            <div className="row lobby-row">
              <input
                className="input name"
                value={me.name}
                maxLength={12}
                placeholder="YOUR NAME"
                onChange={(e) => {
                  const name = e.target.value.toUpperCase();
                  setMe((m) => ({ ...m, name }));
                  try {
                    localStorage.setItem("booth-name", name);
                  } catch {}
                }}
                aria-label="Your name"
              />
              <input
                className="input city"
                value={me.city}
                maxLength={16}
                placeholder="CITY"
                onChange={(e) => setMe((m) => ({ ...m, city: e.target.value.toUpperCase() }))}
                aria-label="Your city"
              />
              <button className="btn ghost" onClick={copyLink}>
                {copied ? "Link copied ✓" : "Send the link"}
              </button>
              <button className={`btn ${me.ready ? "on" : ""}`} disabled={!me.camOk || !partner} onClick={toggleReady}>
                {me.ready ? "Ready ✓" : "I'm ready"}
              </button>
            </div>
            <p className="kicker" style={{ marginTop: 12 }}>
              {!partner
                ? "ready unlocks once your other half joins"
                : partner.ready
                ? `${label(partner)} is ready. 4 shots, 3 2 1 each.`
                : me.ready
                ? `waiting for ${label(partner)} to hit ready`
                : "both hit ready to start. 4 shots, 3 2 1 each."}
            </p>
          </section>
        )}

        {/* ---------------- SHOOTING / WAITING ---------------- */}
        {(phase === "shooting" || phase === "waiting") && (
          <div className="shoot">
            <div className="stage">
              <div className="pair">{pair}</div>
              {phase === "shooting" && (
                <div className="shotbadge">{shot < 0 ? "get ready" : `${shot + 1} / ${BOOTH.shots}`}</div>
              )}
              {phase === "waiting" && (
                <div className="overlay">
                  {stuck ? (
                    <div>
                      <div className="display">{them ? label(peers[them.id] ?? them) : "They"} didn&apos;t shoot</div>
                      <p>Their photos never arrived. Go back and both hit ready again.</p>
                      <button className="btn" onClick={backToLobby}>
                        Back to lobby
                      </button>
                    </div>
                  ) : (
                    <div className="display dots">Collecting your strip</div>
                  )}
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
