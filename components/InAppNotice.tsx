"use client";

import { useEffect, useState } from "react";

// Instagram, TikTok, Facebook, LINE, Snapchat etc. open links in their own browser,
// which often blocks the camera. People arriving from a DM land here first, so tell them.
const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|BytedanceWebview|Line\/|Snapchat|Twitter|LinkedInApp/i;

export default function InAppNotice() {
  const [app, setApp] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent || "";
    const m = ua.match(IN_APP);
    if (!m) return;
    const name = /Instagram/i.test(m[0])
      ? "Instagram"
      : /TikTok|musical_ly|Bytedance/i.test(m[0])
      ? "TikTok"
      : /FB/i.test(m[0])
      ? "Facebook"
      : "this app";
    setApp(name);
  }, []);

  if (!app) return null;

  const isIOS = typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {}
  };

  return (
    <div className="inapp">
      <strong>The camera may not work inside {app}.</strong>{" "}
      Tap <b>•••</b> and choose <b>{isIOS ? "Open in Safari" : "Open in browser"}</b>, or copy the link and paste it there.{" "}
      <button className="btn ghost" onClick={copy}>
        {copied ? "Copied ✓" : "Copy link"}
      </button>
    </div>
  );
}
