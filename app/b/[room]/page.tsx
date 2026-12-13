"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";

// Camera, crypto and BroadcastChannel are browser-only, so skip SSR for the booth.
const Booth = dynamic(() => import("@/components/Booth"), { ssr: false });

export default function BoothPage() {
  const { room } = useParams<{ room: string }>();
  const clean = String(room || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  return <Booth room={clean} />;
}
