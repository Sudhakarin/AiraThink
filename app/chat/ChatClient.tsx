"use client";

import React, { useCallback, useEffect, useRef, useState, Fragment, useMemo, type UIEvent } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { subscribeToPush } from "@/lib/push";
import MusicPicker from "@/components/MusicPicker";
import type { MusicTrack } from "@/app/api/music/search/route";

type Profile = {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  status: string;
  last_seen?: string;
  avatar_url?: string | null;
  bio?: string | null;
  bio_link?: string | null;
  verified?: boolean | null;
  status_total?: number | null;
  mention_privacy?: "connections" | "everyone" | null;
};

type MessageType = "text" | "image" | "voice";

type Message = {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  created_at: string;
  read_at?: string | null;
  message_type?: MessageType;
  media_url?: string | null;
  media_duration?: number | null;
  reply_to_id?: string | null;
  edited_at?: string | null;
  is_forwarded?: boolean;
  original_message_id?: string | null;
  deleted_at?: string | null;
  is_deleted?: boolean;
};

type Reaction = {
  id: string;
  message_id: string;
  user_id: string;
  emoji: string;
};

type Status = {
  id: string;
  user_id: string;
  media_url: string | null;
  media_type?: "image" | "video" | "text" | null;
  text_content: string | null;
  bg_color: string | null;
  created_at: string;
  expires_at: string;
  profile?: Profile;
  music_track_id?: string | null;
  music_title?: string | null;
  music_artist?: string | null;
  music_thumbnail?: string | null;
  music_stream_url?: string | null;
  music_duration_sec?: number | null;
  music_start_sec?: number | null;
};

type StatusViewer = {
  viewer_id: string;
  created_at: string;
  liked: boolean;
  profile?: Profile;
};

type ConversationRow = {
  id: string;
  is_group: boolean;
  name: string | null;
  otherProfile: Profile | null;
  lastMessage: string;
  lastAt: string;
  unreadCount: number;
};

type ConnectionRequest = {
  id: string;
  from_user_id: string;
  to_user_id: string;
  status: string;
  created_at: string;
  from_profile?: Profile;
};

type AppNotification = {
  id: string;
  user_id: string;
  type:
    | "request_accepted"
    | "request_declined"
    | "verified"
    | "message"
    | "status_like"
    | "status_mention"
    | "status_reply"
    | "follow";
  title: string;
  body: string;
  actor_id?: string | null;
  read?: boolean;
  created_at: string;
  actor_profile?: Profile;
};

type NewsArticle = {
  id: string;
  category: string;
  emoji: string;
  thumb_gradient: string;
  image_url?: string | null;
  source_url?: string | null;
  title: string;
  source: string;
  read_time: string;
  body: string[];
  is_featured: boolean;
  created_at: string;
};

type MobileTab = "home" | "status" | "chats" | "search" | "profile";
type CallStatus = "idle" | "outgoing" | "incoming" | "connected";

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

const PAGE_SIZE = 30;
const CHAT_MEDIA_BUCKET = "chat-media";
const STATUS_MEDIA_BUCKET = "status-media";
const NEWS_MEDIA_BUCKET = "news-media";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const PHOTO_FILTERS: { id: string; label: string; css: string }[] = [
  { id: "normal", label: "Normal", css: "" },
  { id: "vivid", label: "Vivid", css: "saturate(1.45) contrast(1.12) brightness(1.02)" },
  { id: "bw", label: "B&W", css: "grayscale(1) contrast(1.1)" },
  { id: "warm", label: "Warm", css: "sepia(0.28) saturate(1.3) brightness(1.04) hue-rotate(-6deg)" },
  { id: "cool", label: "Cool", css: "saturate(1.15) hue-rotate(12deg) brightness(1.02) contrast(1.05)" },
  { id: "fade", label: "Fade", css: "contrast(0.88) brightness(1.1) saturate(0.78) sepia(0.14)" },
];
const QUICK_EMOJIS = ["❤️", "😂", "👍", "😮", "😢", "🙏"];
const SWIPE_REPLY_THRESHOLD = 44;
const SWIPE_REPLY_MAX = 64;
const CHAT_SWIPE_MAX = 84;
const CHAT_SWIPE_DELETE_THRESHOLD = 60;
const MAX_BIO_LENGTH = 160;
const STATUS_DURATION_MS = 15000;
const STATUS_MAX_VIDEO_MS = 30000;
const STATUS_COLORS = ["#7C5CFF", "#22D3B8", "#EF4444", "#F59E0B", "#3B82F6", "#EC4899", "#111827"];
const STATUS_REPLY_PREFIX = "\u27E6STATUS_REPLY\u27E7";
const TYPING_IDLE_MS = 3000;
const TYPING_THROTTLE_MS = 2000;
const GROUPED_GAP_MS = 2 * 60 * 1000;
const POLL_INTERVAL_MS = 3000;
const ACTIVE_STATUS_STORAGE_KEY = "airalance-active-status";
const EDIT_TIMEOUT_MS = 300000;

type StatusReplyPayload = {
  statusId: string;
  mediaUrl: string | null;
  mediaType: string | null;
  textContent: string | null;
  bgColor: string | null;
};

function encodeStatusReply(status: Status, replyText: string): string {
  const payload: StatusReplyPayload = {
    statusId: status.id,
    mediaUrl: status.media_url,
    mediaType: status.media_type ?? (status.media_url ? "image" : "text"),
    textContent: status.text_content,
    bgColor: status.bg_color,
  };
  let encoded = "";
  try {
    encoded = btoa(encodeURIComponent(JSON.stringify(payload)));
  } catch {
    encoded = "";
  }
  return `${STATUS_REPLY_PREFIX}${encoded}${STATUS_REPLY_PREFIX}${replyText}`;
}

function decodeStatusReply(content: string | null | undefined): { payload: StatusReplyPayload; text: string } | null {
  if (!content || !content.startsWith(STATUS_REPLY_PREFIX)) return null;
  const rest = content.slice(STATUS_REPLY_PREFIX.length);
  const sepIdx = rest.indexOf(STATUS_REPLY_PREFIX);
  if (sepIdx === -1) return null;
  const encoded = rest.slice(0, sepIdx);
  const text = rest.slice(sepIdx + STATUS_REPLY_PREFIX.length);
  try {
    const payload = JSON.parse(decodeURIComponent(atob(encoded))) as StatusReplyPayload;
    return { payload, text };
  } catch {
    return null;
  }
}

// ---- Status mention (tag a connection in your status; they get a chat
// notification with a preview + the option to reshare it to their own status) ----
const STATUS_MENTION_PREFIX = "\u27E6STATUS_MENTION\u27E7";

type StatusMentionPayload = {
  statusId: string;
  mediaUrl: string | null;
  mediaType: string | null;
  textContent: string | null;
  bgColor: string | null;
  musicTitle?: string | null;
  musicArtist?: string | null;
  musicThumbnail?: string | null;
  musicStreamUrl?: string | null;
  musicStartSec?: number | null;
  musicDurationSec?: number | null;
  fromUsername?: string;
  fromDisplayName?: string;
};

function encodeStatusMention(status: Status, from: Profile): string {
  const payload: StatusMentionPayload = {
    statusId: status.id,
    mediaUrl: status.media_url,
    mediaType: status.media_type ?? (status.media_url ? "image" : "text"),
    textContent: status.text_content,
    bgColor: status.bg_color,
    musicTitle: status.music_title ?? null,
    musicArtist: status.music_artist ?? null,
    musicThumbnail: status.music_thumbnail ?? null,
    musicStreamUrl: status.music_stream_url ?? null,
    musicStartSec: status.music_start_sec ?? null,
    musicDurationSec: status.music_duration_sec ?? null,
    fromUsername: from.username,
    fromDisplayName: from.display_name,
  };
  let encoded = "";
  try {
    encoded = btoa(encodeURIComponent(JSON.stringify(payload)));
  } catch {
    encoded = "";
  }
  return `${STATUS_MENTION_PREFIX}${encoded}`;
}

function decodeStatusMention(content: string | null | undefined): StatusMentionPayload | null {
  if (!content || !content.startsWith(STATUS_MENTION_PREFIX)) return null;
  const encoded = content.slice(STATUS_MENTION_PREFIX.length);
  try {
    return JSON.parse(decodeURIComponent(atob(encoded))) as StatusMentionPayload;
  } catch {
    return null;
  }
}

function sendPushNotification(opts: { userId?: string | null; title: string; body: string; url?: string }) {
  if (!opts.userId) return;
  fetch("/api/send-push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: opts.userId,
      title: opts.title,
      body: opts.body,
      url: opts.url || "/",
    }),
  }).catch(() => {});
}

function initials(name: string) {
  return name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
}

function formatLastSeen(iso?: string) {
  if (!iso) return "";
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function formatDuration(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60).toString().padStart(2, "0");
  const sec = (s % 60).toString().padStart(2, "0");
  return `${m}:${sec}`;
}

function formatDayLabel(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined });
}

function seededViewCount(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  const positive = Math.abs(hash);
  return 800 + (positive % 67200);
}

function formatViewCount(n: number) {
  if (n >= 1000) {
    const k = n / 1000;
    const rounded = k >= 10 ? Math.round(k) : Math.round(k * 10) / 10;
    return `${rounded}K views`;
  }
  return `${n} views`;
}

function linkifyText(text: string): React.ReactNode[] {
  const regex = /(https?:\/\/[^\s<]+[^\s<.,!?:;'")\]]|www\.[^\s<]+[^\s<.,!?:;'")\]])/gi;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    const href = raw.startsWith("www.") ? `https://${raw}` : raw;
    nodes.push(
      <a
        key={key++}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="underline underline-offset-2 text-teal hover:opacity-80 break-all"
      >
        {raw}
      </a>
    );
    lastIndex = match.index + raw.length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function isVerified(username?: string, verifiedFlag?: boolean | null) {
  if (verifiedFlag) return true;
  return ["sudhakarin", "tanushree2251", "airalance", "shikhamishra", "manjumishra"].includes(username?.toLowerCase() || "");
}

function isAiralanceSource(source?: string) {
  return (source || "").toLowerCase() === "airalance";
}

function VerifiedBadge({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="ml-1 inline-block shrink-0 align-middle" xmlns="http://www.w3.org/2000/svg">
      <path 
        d="M12 1.8l2.2 1.6 2.8-.4 1.1 2.6 2.6 1.1-.4 2.8L22.2 12l-1.9 2.3.4 2.8-2.6 1.1-1.1 2.6-2.8-.4L12 22.2l-2.2-1.8-2.8.4-1.1-2.6-2.6-1.1.4-2.8L1.8 12l1.9-2.3-.4-2.8 2.6-1.1 1.1-2.6 2.8.4L12 1.8Z" 
        fill="white" 
      />
      <path 
        d="M7.6 12.1L10.4 14.9L16.6 8.7" 
        fill="none" 
        stroke="#111827" 
        strokeWidth="1.9" 
        strokeLinecap="round" 
        strokeLinejoin="round" 
      />
    </svg>
  );
}

function Avatar({ name, color, size = 40, online = false, avatarUrl }: {
  name: string; color: string; size?: number; online?: boolean; avatarUrl?: string | null;
}) {
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {avatarUrl ? (
        <img src={avatarUrl} alt={name} className="h-full w-full rounded-full object-cover" style={{ width: size, height: size }} />
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-full font-display text-xs font-bold text-white" style={{ background: color }}>
          {initials(name)}
        </div>
      )}
      {online && (
        <span className="absolute bottom-0 right-0 rounded-full border-2 border-ink-900 bg-teal" style={{ width: size * 0.3, height: size * 0.3 }} />
      )}
    </div>
  );
}

// Status ring look (lavender -> purple -> pink -> coral, with a soft light spot top-right)
const STATUS_RING_GRADIENT =
  "radial-gradient(circle at 82% 6%, rgba(255,255,255,0.8) 0%, rgba(255,255,255,0) 30%), linear-gradient(215deg, #C9C2FF 0%, #A78BFA 28%, #D66BE0 58%, #F4607A 100%)";
const STATUS_RING_VIEWED = "linear-gradient(215deg, #5A6172 0%, #3A3F4C 100%)";
const STATUS_RING_GLOW = "0 0 14px -3px rgba(214,107,224,0.6), inset 0 0 0 1px rgba(255,255,255,0.2)";

function StatusRing({ hasStatus, viewed, children }: { hasStatus: boolean; viewed: boolean; children: React.ReactNode }) {
  if (!hasStatus) return <>{children}</>;
  return (
    <div
      className="relative rounded-full p-[3.5px] transition-transform duration-150 ease-out active:scale-95"
      style={{
        background: viewed ? STATUS_RING_VIEWED : STATUS_RING_GRADIENT,
        boxShadow: viewed ? undefined : STATUS_RING_GLOW,
      }}
    >
      <div className="rounded-full bg-ink-900 p-[2.5px]">{children}</div>
    </div>
  );
}

function Ticks({ read, className = "text-white" }: { read: boolean; className?: string }) {
  return read ? (
    <svg width="16" height="10" viewBox="0 0 16 10" fill="none" className={`inline-block align-middle ${className}`}>
      <path d="M1 5l3 3 5-7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 5l3 3 6-8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width="12" height="10" viewBox="0 0 12 10" fill="none" className={`inline-block align-middle ${className}`}>
      <path d="M1 5l3 3 6-8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TabIcon({ tab, active = false }: { tab: MobileTab; active?: boolean }) {
  if (tab === "home") return active ? (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.6 2.4 10.8a1 1 0 0 0 .65 1.76H4.5V20a1.5 1.5 0 0 0 1.5 1.5h4a1 1 0 0 0 1-1V15h2v5.5a1 1 0 0 0 1 1h4a1.5 1.5 0 0 0 1.5-1.5v-7.44h1.45a1 1 0 0 0 .65-1.76L12 2.6Z" />
    </svg>
  ) : (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
      <path d="M4 11l8-7 8 7" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 10v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  if (tab === "status") return active ? (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" fill="currentColor" opacity="0.18" />
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="3.5" fill="currentColor" />
    </svg>
  ) : (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.3" strokeDasharray="3 3" />
      <circle cx="12" cy="12" r="3.5" fill="currentColor" />
    </svg>
  );
  if (tab === "chats") return active ? (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor">
      <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.35 0-2.62-.32-3.75-.9L3 21l1.9-5.75A8.47 8.47 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z" />
    </svg>
  ) : (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
      <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.35 0-2.62-.32-3.75-.9L3 21l1.9-5.75A8.47 8.47 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" />
    </svg>
  );
  if (tab === "search") return active ? (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
      <circle cx="11" cy="11" r="7" fill="currentColor" opacity="0.18" />
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2.2" />
      <path d="M21 21l-4.3-4.3" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  ) : (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2.3" />
      <path d="M21 21l-4.3-4.3" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
  return active ? (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 4-6 8-6s8 2 8 6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z" />
    </svg>
  ) : (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="8" r="4" stroke="currentColor" strokeWidth="2.3" />
      <path d="M4 20c0-4 4-6 8-6s8 2 8 6" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
}

function VoiceMessage({ url, duration, mine, onDelete, isDeleted }: { 
  url: string; 
  duration: number; 
  mine: boolean;
  onDelete?: () => void;
  isDeleted?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [liveDuration, setLiveDuration] = useState(duration);
  const [speed, setSpeed] = useState(1);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
    const onTime = () => { if (audio.duration && isFinite(audio.duration)) setProgress(audio.currentTime / audio.duration); };
    const onLoaded = () => { if (audio.duration && isFinite(audio.duration)) setLiveDuration(audio.duration); };
    const onEnd = () => { setPlaying(false); setProgress(0); };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onLoaded);
    audio.addEventListener("ended", onEnd);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onLoaded);
      audio.removeEventListener("ended", onEnd);
    };
  }, [speed]);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) { audio.pause(); setPlaying(false); } else { audio.play(); setPlaying(true); }
  }

  const speedOptions = [0.5, 0.75, 1, 1.25, 1.5, 2];

  if (isDeleted) {
    return (
      <div className="flex min-w-[190px] items-center gap-2.5 py-0.5 opacity-50">
        <span className="text-sm text-mist">This message was deleted</span>
      </div>
    );
  }

  return (
    <div className="flex min-w-[190px] items-center gap-2.5 py-0.5">
      <audio ref={audioRef} src={url} preload="metadata" className="hidden" />
      <button type="button" onClick={toggle} className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${mine ? "bg-white/20 hover:bg-white/30" : "bg-violet/20 hover:bg-violet/30"}`} aria-label={playing ? "Pause" : "Play"}>
        {playing ? (
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="4" width="5" height="16" rx="1" /><rect x="14" y="4" width="5" height="16" rx="1" /></svg>
        ) : (
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l14 8-14 8V4z" /></svg>
        )}
      </button>
      <div className="flex-1">
        <div className={`h-1 w-full overflow-hidden rounded-full ${mine ? "bg-white/25" : "bg-black/15 dark:bg-white/15"}`}>
          <div className={`h-full rounded-full ${mine ? "bg-white" : "bg-violet-light"}`} style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
      </div>
      <div className="relative">
        <button 
          type="button" 
          onClick={() => setShowSpeedMenu(!showSpeedMenu)} 
          className="shrink-0 text-[10px] font-medium tabular-nums text-mist hover:text-white transition"
        >
          {speed}x
        </button>
        {showSpeedMenu && (
          <div className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 rounded-lg bg-ink-800 p-1 shadow-xl">
            {speedOptions.map(s => (
              <button
                key={s}
                onClick={() => { setSpeed(s); setShowSpeedMenu(false); }}
                className={`block w-full px-3 py-1 text-xs text-left hover:bg-white/5 rounded ${speed === s ? 'text-violet-light' : 'text-mist'}`}
              >
                {s}x
              </button>
            ))}
          </div>
        )}
      </div>
      <span className={`shrink-0 text-[10px] tabular-nums ${mine ? "text-white/70" : "text-mist"}`}>{formatDuration(liveDuration)}</span>
    </div>
  );
}

function useVisualViewportHeight() {
  useEffect(() => {
    function setHeight() {
      const vv = window.visualViewport;
      const height = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty("--app-height", `${height}px`);
      const offsetTop = vv ? vv.offsetTop : 0;
      document.documentElement.style.setProperty("--app-offset-top", `${offsetTop}px`);
    }
    setHeight();
    window.visualViewport?.addEventListener("resize", setHeight);
    window.visualViewport?.addEventListener("scroll", setHeight);
    window.addEventListener("resize", setHeight);
    return () => {
      window.visualViewport?.removeEventListener("resize", setHeight);
      window.visualViewport?.removeEventListener("scroll", setHeight);
      window.removeEventListener("resize", setHeight);
    };
  }, []);
}

function ReactionPills({ msgReactions, myId, onToggle }: { msgReactions: Reaction[]; myId: string; onToggle: (emoji: string) => void; }) {
  if (!msgReactions || msgReactions.length === 0) return null;
  const grouped: Record<string, { count: number; mine: boolean }> = {};
  msgReactions.forEach((r) => {
    if (!grouped[r.emoji]) grouped[r.emoji] = { count: 0, mine: false };
    grouped[r.emoji].count += 1;
    if (r.user_id === myId) grouped[r.emoji].mine = true;
  });
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {Object.entries(grouped).map(([emoji, info]) => (
        <button key={emoji} onClick={() => onToggle(emoji)} className={`flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] transition ${info.mine ? "bg-violet/30 ring-1 ring-violet-light" : "bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15"}`}>
          <span>{emoji}</span>
          {info.count > 1 && <span className="text-[10px] text-[color:var(--color-text)]/70">{info.count}</span>}
        </button>
      ))}
    </div>
  );
}

function TypingBubble() {
  return (
    <div className="flex justify-start items-end gap-2">
      <div className="glass flex items-center gap-1.5 rounded-2xl rounded-bl-sm px-4 py-3.5 shadow-sm">
        <span className="h-2 w-2 rounded-full bg-mist/60" style={{ animation: "typingDot 1.4s ease-in-out infinite", animationDelay: "0s" }} />
        <span className="h-2 w-2 rounded-full bg-mist/60" style={{ animation: "typingDot 1.4s ease-in-out infinite", animationDelay: "0.2s" }} />
        <span className="h-2 w-2 rounded-full bg-mist/60" style={{ animation: "typingDot 1.4s ease-in-out infinite", animationDelay: "0.4s" }} />
      </div>
    </div>
  );
}

function ErrorToast({ msg, onDismiss }: { msg: string; onDismiss: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 3500);
    return () => clearTimeout(t);
  }, [onDismiss]);
  return (
    <div className="fixed bottom-24 left-1/2 z-[100] -translate-x-1/2 rounded-2xl bg-red-500/90 px-4 py-2.5 text-sm font-medium text-white shadow-xl backdrop-blur-sm">
      {msg}
    </div>
  );
}

function ActiveStatusSwitch({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      onClick={onChange}
      aria-label="Toggle Active Status"
      className="relative flex h-8 w-[58px] shrink-0 items-center rounded-full transition-colors duration-300"
      style={{
        background: on ? "linear-gradient(90deg, #22D3B8, #16A98C)" : "linear-gradient(90deg, #3A3550, #2A2540)",
        boxShadow: on
          ? "inset 0 0 0 1px rgba(0,0,0,0.06), 0 0 14px rgba(34,211,184,0.35)"
          : "inset 0 0 0 1px rgba(255,255,255,0.08)",
      }}
    >
      <span
        className="absolute flex h-[22px] w-[22px] items-center justify-center rounded-full bg-white transition-all duration-300 ease-out"
        style={{
          top: 4,
          left: on ? 32 : 4,
          boxShadow: "0 2px 5px rgba(0,0,0,0.2)",
        }}
      />
    </button>
  );
}

// 1234 -> "1.2K", 84000 -> "84K", 1500000 -> "1.5M" (same style as the reference)
function formatCount(n: number): string {
  if (n < 1000) return String(n);
  const fmt = (v: number, unit: string) => `${(v < 10 ? Math.round(v * 10) / 10 : Math.round(v)).toString().replace(/\.0$/, "")}${unit}`;
  if (n < 1_000_000) return fmt(n / 1000, "K");
  return fmt(n / 1_000_000, "M");
}

// Notifications the user has dismissed with the X. Remembered on the device so a
// dismissed one can never come back — not from the 4-second refresh, not from a
// slow request that was already in flight, and not if the database delete is
// blocked by a permission rule.
function readDismissedAppIds(userId: string): Set<string> {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(`ci_dismissed_app_notifs:${userId}`) || "[]"));
  } catch {
    return new Set<string>();
  }
}
function writeDismissedAppIds(userId: string, ids: Set<string>) {
  try { localStorage.setItem(`ci_dismissed_app_notifs:${userId}`, JSON.stringify(Array.from(ids).slice(-500))); } catch {}
}

// Card-suit style heart (♥) drawn as SVG so it looks the same on every device.
// filled = liked (red), outline = not liked yet.
function HeartSuit({ size = 22, filled = false, className = "" }: { size?: number; filled?: boolean; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="ciHeartSuitGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FF5468" />
          <stop offset="1" stopColor="#D90F2E" />
        </linearGradient>
      </defs>
      <path
        d="M12 21C10 19.6 3 14.4 3 9C3 5.9 5.3 3.8 8 3.8C9.7 3.8 11.2 4.7 12 6.2C12.8 4.7 14.3 3.8 16 3.8C18.7 3.8 21 5.9 21 9C21 14.4 14 19.6 12 21Z"
        fill={filled ? "url(#ciHeartSuitGrad)" : "none"}
        stroke={filled ? "none" : "white"}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Soft placeholder for a number that hasn't been fetched yet (first ever visit only)
function CountSkeleton() {
  return <span className="inline-block h-[15px] w-7 animate-pulse rounded-md bg-white/10" />;
}

// Skeleton for the Chats list (avatar + name + last message + time)
function ChatListSkeleton({ count = 7 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading chats">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="mb-1 flex items-center gap-3 rounded-xl px-3 py-2.5">
          <div className="h-12 w-12 shrink-0 animate-pulse rounded-full bg-white/10" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 animate-pulse rounded bg-white/10" style={{ width: `${40 + ((i * 17) % 30)}%` }} />
            <div className="h-3 animate-pulse rounded bg-white/[0.07]" style={{ width: `${55 + ((i * 23) % 35)}%` }} />
          </div>
          <div className="h-2.5 w-8 animate-pulse rounded bg-white/[0.07]" />
        </div>
      ))}
    </div>
  );
}

// Skeleton rows for any "avatar + name + @username" list (search, viewers, mentions, suggestions)
function PersonRowsSkeleton({ count = 4, avatar = 40, padX = "px-3", action = false }: { count?: number; avatar?: number; padX?: string; action?: boolean }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={`flex items-center gap-3 rounded-xl py-2.5 ${padX}`}>
          <div className="shrink-0 animate-pulse rounded-full bg-white/10" style={{ width: avatar, height: avatar }} />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 animate-pulse rounded bg-white/10" style={{ width: `${35 + ((i * 19) % 30)}%` }} />
            <div className="h-3 w-1/4 animate-pulse rounded bg-white/[0.07]" />
          </div>
          {action && <div className="h-7 w-20 shrink-0 animate-pulse rounded-full bg-white/10" />}
        </div>
      ))}
    </div>
  );
}

// Skeleton for the Status tab list (big avatar + name + time)
function StatusListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading status updates">
      <div className="mx-3 mb-1 mt-3 h-3 w-28 animate-pulse rounded bg-white/[0.07]" />
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-2.5">
          <div className="h-16 w-16 shrink-0 animate-pulse rounded-full bg-white/10" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 animate-pulse rounded bg-white/10" style={{ width: `${35 + ((i * 21) % 30)}%` }} />
            <div className="h-3 w-1/3 animate-pulse rounded bg-white/[0.07]" />
          </div>
        </div>
      ))}
    </div>
  );
}

// Skeleton chat bubbles for an opening conversation (compact = older messages loading at the top)
function MessagesSkeleton({ compact = false }: { compact?: boolean }) {
  const rows = [
    { mine: false, w: "55%" }, { mine: false, w: "34%" }, { mine: true, w: "48%" },
    { mine: false, w: "62%" }, { mine: true, w: "30%" }, { mine: true, w: "52%" },
  ];
  return (
    <div className="space-y-3 pb-3 pt-2" aria-busy="true" aria-label="Loading messages">
      {rows.slice(0, compact ? 2 : rows.length).map((r, i) => (
        <div key={i} className={`flex ${r.mine ? "justify-end" : "justify-start"}`}>
          <div
            className={`h-10 animate-pulse rounded-2xl ${r.mine ? "rounded-br-md bg-violet/20" : "rounded-bl-md bg-white/[0.08]"}`}
            style={{ width: r.w }}
          />
        </div>
      ))}
    </div>
  );
}

// Skeleton placeholder for the Home "News for you" feed (featured card + list rows)
function NewsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading news">
      {/* Featured card */}
      <div className="relative mb-3 w-full animate-pulse overflow-hidden rounded-2xl border border-white/10 bg-white/[0.06]" style={{ height: 168 }}>
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 p-4">
          <div className="h-4 w-24 rounded-full bg-white/10" />
          <div className="h-3.5 w-4/5 rounded bg-white/15" />
          <div className="h-3.5 w-3/5 rounded bg-white/10" />
          <div className="mt-1 h-2.5 w-2/5 rounded bg-white/10" />
        </div>
      </div>
      {/* List rows */}
      <div className="flex flex-col">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3 px-2 py-2.5">
            <div className="h-[70px] w-[70px] shrink-0 animate-pulse rounded-2xl bg-white/10" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-2.5 w-16 animate-pulse rounded bg-white/10" />
              <div className="h-3.5 w-full animate-pulse rounded bg-white/10" />
              <div className="h-3.5 w-2/3 animate-pulse rounded bg-white/[0.07]" />
              <div className="h-2.5 w-1/3 animate-pulse rounded bg-white/[0.07]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

type ProfileCacheEntry = {
  followers?: number;
  following?: number;
  statusCount?: number;
  isFollowing?: boolean;
  blocked?: boolean;
  status?: "none" | "pending" | "declined" | "connected";
  convoId?: string | null;
  mutuals?: { profiles: Profile[]; count: number };
  t?: number;
};

// =====================================================================
// Settings (opened from the gear icon on the Profile tab)
// =====================================================================
type SupabaseClientLike = ReturnType<typeof createClient>;

const INVITE_URL = "https://airalance.com";
const INVITE_LABEL = "Airalance.com";
const VERIFICATION_BUCKET = "verification-docs";

// ---- Time spent in the app (stored per user, per day, on this device) ----
const USAGE_STORAGE_PREFIX = "airalance-usage:";
const USAGE_KEEP_DAYS = 60;
let flushUsageNow: (() => void) | null = null;

function localDateKey(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function readUsage(userId: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_PREFIX + userId);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function formatUsageDuration(sec: number) {
  if (sec <= 0) return "0m";
  if (sec < 60) return "<1m";
  const totalMin = Math.round(sec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// ---- Daily time limit (saved per user on this device) ----
const USAGE_LIMIT_PREFIX = "airalance-timelimit:";
const USAGE_LIMIT_SHOWN_PREFIX = "airalance-timelimit-shown:";
let usageLimitMinutes: number | null = null; // in-memory copy read by the tracker
let usageLimitShown = ""; // "<day>|<minutes>" once the popup was shown

function readUsageLimit(userId: string): number | null {
  try {
    const n = Number(localStorage.getItem(USAGE_LIMIT_PREFIX + userId));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  } catch {
    return null;
  }
}

function writeUsageLimit(userId: string, minutes: number | null) {
  usageLimitMinutes = minutes && minutes > 0 ? minutes : null;
  usageLimitShown = "";
  try {
    if (usageLimitMinutes) localStorage.setItem(USAGE_LIMIT_PREFIX + userId, String(usageLimitMinutes));
    else localStorage.removeItem(USAGE_LIMIT_PREFIX + userId);
    localStorage.removeItem(USAGE_LIMIT_SHOWN_PREFIX + userId);
  } catch {}
}

// Counts seconds while the app is visible and saves them per day.
// Calls onLimitReached once per day when today's time reaches the saved daily limit.
function useUsageTracker(userId: string | undefined, onLimitReached: (minutes: number) => void) {
  const onLimitRef = useRef(onLimitReached);
  onLimitRef.current = onLimitReached;

  useEffect(() => {
    if (!userId || typeof window === "undefined") return;
    let pending = 0;
    let pendingDay = localDateKey(new Date());
    let storedToday = readUsage(userId)[pendingDay] ?? 0;
    let last = Date.now();
    let ticks = 0;
    usageLimitMinutes = readUsageLimit(userId);
    try { usageLimitShown = localStorage.getItem(USAGE_LIMIT_SHOWN_PREFIX + userId) ?? ""; } catch { usageLimitShown = ""; }

    const flush = () => {
      const whole = Math.floor(pending);
      if (whole <= 0) return;
      try {
        const data = readUsage(userId);
        data[pendingDay] = (data[pendingDay] ?? 0) + whole;
        const days = Object.keys(data).sort();
        for (const k of days.slice(0, Math.max(0, days.length - USAGE_KEEP_DAYS))) delete data[k];
        localStorage.setItem(USAGE_STORAGE_PREFIX + userId, JSON.stringify(data));
        pending -= whole;
        storedToday += whole;
      } catch {}
    };

    const tick = () => {
      const now = Date.now();
      // Cap the step so a throttled/sleeping timer can't inflate the total.
      const delta = Math.min(now - last, 5000) / 1000;
      last = now;
      const day = localDateKey(new Date(now));
      if (day !== pendingDay) {
        flush();
        pending = 0;
        pendingDay = day;
        storedToday = readUsage(userId)[day] ?? 0;
      }
      if (document.visibilityState === "visible") {
        pending += delta;
        const limit = usageLimitMinutes;
        if (limit && storedToday + pending >= limit * 60) {
          const marker = `${day}|${limit}`;
          if (usageLimitShown !== marker) {
            usageLimitShown = marker;
            try { localStorage.setItem(USAGE_LIMIT_SHOWN_PREFIX + userId, marker); } catch {}
            onLimitRef.current(limit);
          }
        }
      }
      ticks += 1;
      if (ticks % 15 === 0) flush();
    };

    const onVisibility = () => {
      last = Date.now();
      if (document.visibilityState === "hidden") flush();
    };
    const onHide = () => flush();

    const interval = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    flushUsageNow = flush;
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      flush();
      if (flushUsageNow === flush) flushUsageNow = null;
    };
  }, [userId]);
}

type SettingsScreenId = "home" | "time" | "timelimit" | "verify" | "blocked" | "mentions" | "invite" | "account" | "subscription" | "appearance";
type SettingsGlyphName =
  | "clock" | "badge" | "ban" | "at" | "invite" | "shield" | "one" | "timer" | "heart" | "sprout" | "calendar" | "palette"
  | "chevron-right" | "chevron-left" | "copy" | "share" | "check" | "alert" | "camera";

function SettingsGlyph({ name, size = 20 }: { name: SettingsGlyphName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "clock" && (<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>)}
      {name === "badge" && (<><path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z" /><path d="m9 12 2 2 4-4" /></>)}
      {name === "ban" && (<><circle cx="12" cy="12" r="10" /><path d="m4.9 4.9 14.2 14.2" /></>)}
      {name === "at" && (<><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></>)}
      {name === "invite" && (<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>)}
      {name === "shield" && (<><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /><path d="m9 12 2 2 4-4" /></>)}
      {name === "one" && (<><circle cx="12" cy="12" r="10" /><path d="m10 9.5 2.5-1.5V16" /></>)}
      {name === "timer" && (<><line x1="10" y1="2" x2="14" y2="2" /><line x1="12" y1="14" x2="15" y2="11" /><circle cx="12" cy="14" r="8" /></>)}
      {name === "heart" && <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />}
      {name === "sprout" && (<><path d="M7 20h10" /><path d="M10 20c5.5-2.5.8-6.4 3-10" /><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z" /><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z" /></>)}
      {name === "calendar" && (<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4" /><path d="M8 2v4" /><path d="M3 10h18" /><path d="M8 14h.01" /><path d="M12 14h.01" /><path d="M16 14h.01" /><path d="M8 18h.01" /><path d="M12 18h.01" /></>)}
      {name === "palette" && (<><circle cx="13.5" cy="6.5" r=".5" fill="currentColor" /><circle cx="17.5" cy="10.5" r=".5" fill="currentColor" /><circle cx="8.5" cy="7.5" r=".5" fill="currentColor" /><circle cx="6.5" cy="12.5" r=".5" fill="currentColor" /><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" /></>)}
      {name === "chevron-right" && <path d="m9 18 6-6-6-6" />}
      {name === "chevron-left" && <path d="m15 18-6-6 6-6" />}
      {name === "copy" && (<><rect x="8" y="8" width="14" height="14" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></>)}
      {name === "share" && (<><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" /><polyline points="16 6 12 2 8 6" /><line x1="12" y1="2" x2="12" y2="15" /></>)}
      {name === "check" && <path d="M20 6 9 17l-5-5" />}
      {name === "alert" && (<><line x1="12" y1="7" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>)}
      {name === "camera" && (<><path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3" /></>)}
    </svg>
  );
}

const SETTINGS_TINTS = {
  blue: "linear-gradient(135deg, #6EA8FF 0%, #5B6CFF 100%)",
  teal: "linear-gradient(135deg, #3EE0C4 0%, #12A08F 100%)",
  coral: "linear-gradient(135deg, #FF8A8A 0%, #F0475F 100%)",
  violet: "linear-gradient(135deg, #B79CFF 0%, #7C5CFF 100%)",
  amber: "linear-gradient(135deg, #FFC857 0%, #F59E0B 100%)",
  green: "linear-gradient(135deg, #4ADE9A 0%, #10B981 100%)",
  pink: "linear-gradient(135deg, #F0A0FF 0%, #F4607A 100%)",
  orange: "linear-gradient(135deg, #FFB067 0%, #FF6B4A 100%)",
};
type SettingsTint = keyof typeof SETTINGS_TINTS;

const SETTINGS_CARD_CLASS = "overflow-hidden rounded-2xl bg-white/[0.045] ring-1 ring-inset ring-white/[0.07]";

const SETTINGS_FIELD_CLASS =
  "w-full rounded-xl border border-white/10 bg-white/5 px-3.5 py-3 text-base text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-violet";

function SettingsTile({ icon, tint, size = 36 }: { icon: SettingsGlyphName; tint: SettingsTint; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), background: SETTINGS_TINTS[tint] }}
    >
      <SettingsGlyph name={icon} size={Math.round(size * 0.53)} />
    </span>
  );
}

function SettingsSection({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="mt-6 first:mt-0">
      {title && <h3 className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-mist">{title}</h3>}
      {children}
    </section>
  );
}

function SettingsGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <SettingsSection title={title}>
      <div className={`${SETTINGS_CARD_CLASS} divide-y divide-white/[0.06]`}>{children}</div>
    </SettingsSection>
  );
}

function SettingsRow({
  icon, tint, title, subtitle, value, onClick,
}: { icon: SettingsGlyphName; tint: SettingsTint; title: string; subtitle?: string; value?: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3.5 px-4 py-3 text-left transition hover:bg-white/[0.03] active:bg-white/[0.07]">
      <SettingsTile icon={icon} tint={tint} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium text-white">{title}</span>
        {subtitle && <span className="mt-0.5 block truncate text-xs text-mist">{subtitle}</span>}
      </span>
      {value && <span className="shrink-0 text-sm text-mist">{value}</span>}
      <span className="shrink-0 text-white/25"><SettingsGlyph name="chevron-right" size={18} /></span>
    </button>
  );
}

function SettingsScreen({
  supabase,
  myProfile,
  onClose,
  onUnblocked,
  chatThemeId,
  onChatThemeChange,
}: {
  supabase: SupabaseClientLike;
  myProfile: Profile;
  onClose: () => void;
  onUnblocked?: (userId: string) => void;
  chatThemeId: string;
  onChatThemeChange: (id: string) => void;
}) {
  const [screen, setScreen] = useState<SettingsScreenId>("home");
  const verified = isVerified(myProfile.username, myProfile.verified);
  // TODO: drive this from the database once subscriptions are wired up.
  const subscribed: boolean = false;

  const titles: Record<SettingsScreenId, string> = {
    home: "Settings",
    time: "Time management",
    timelimit: "Time limit",
    verify: "Request verification",
    blocked: "Blocked",
    mentions: "Tag & mention",
    invite: "Invite friends",
    account: "Account status",
    subscription: "Aira One",
    appearance: "Appearance",
  };

  function goBack() {
    if (screen === "home") onClose();
    else setScreen(screen === "timelimit" ? "time" : "home");
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-ink-900" style={{ height: "100dvh" }}>
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-64"
        style={{ background: "radial-gradient(60% 100% at 50% 0%, rgba(124,92,255,0.20) 0%, rgba(124,92,255,0) 100%)" }}
      />
      <div className="relative flex h-full w-full max-w-lg flex-col">
        <header className="flex items-center gap-1 px-2 pb-2" style={{ paddingTop: "max(0.625rem, env(safe-area-inset-top))" }}>
          <button
            onClick={goBack}
            aria-label="Back"
            className="flex h-10 w-10 items-center justify-center rounded-full text-white transition hover:bg-white/5 active:scale-95"
          >
            <SettingsGlyph name="chevron-left" size={24} />
          </button>
          <h2 className="font-display text-lg font-bold text-white">{titles[screen]}</h2>
        </header>

        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pt-3" style={{ paddingBottom: "max(2rem, env(safe-area-inset-bottom))" }}>
          {screen === "home" && (
            <>
              <div
                className="flex items-center gap-3.5 rounded-2xl p-4 ring-1 ring-inset ring-white/[0.08]"
                style={{ background: "linear-gradient(135deg, rgba(124,92,255,0.16), rgba(34,211,184,0.06))" }}
              >
                <Avatar name={myProfile.display_name} color={myProfile.avatar_color} avatarUrl={myProfile.avatar_url} size={56} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center truncate text-base font-semibold text-white">
                    <span className="truncate">{myProfile.display_name}</span>
                    {verified && <VerifiedBadge size={16} />}
                  </p>
                  <p className="truncate text-sm text-mist">@{myProfile.username}</p>
                </div>
              </div>

              <SettingsGroup title="How you use Airalance">
                <SettingsRow icon="clock" tint="blue" title="Time management" subtitle="See how much time you spend on Airalance" onClick={() => setScreen("time")} />
                <SettingsRow icon="palette" tint="orange" title="Appearance" subtitle="Chat theme and wallpaper" onClick={() => setScreen("appearance")} />
              </SettingsGroup>

              <SettingsGroup title="Privacy">
                <SettingsRow icon="at" tint="violet" title="Tag & mention" subtitle="Choose who can tag or mention you" onClick={() => setScreen("mentions")} />
                <SettingsRow icon="ban" tint="coral" title="Blocked" subtitle="Accounts you've blocked" onClick={() => setScreen("blocked")} />
              </SettingsGroup>

              <SettingsGroup title="Account">
                <SettingsRow icon="badge" tint="teal" title="Request verification" subtitle={verified ? "Your account is verified" : "Apply for the verified badge"} onClick={() => setScreen("verify")} />
                <SettingsRow icon="shield" tint="green" title="Account status" subtitle="Check your account's standing" onClick={() => setScreen("account")} />
                <SettingsRow icon="invite" tint="amber" title="Invite friends" subtitle="Share Airalance with your friends" onClick={() => setScreen("invite")} />
              </SettingsGroup>

              <SettingsSection title="Subscription">
                <button
                  onClick={() => setScreen("subscription")}
                  className="block w-full rounded-2xl p-[1px] text-left transition active:scale-[0.99]"
                  style={{ background: "linear-gradient(135deg, rgba(167,139,250,0.75), rgba(244,96,122,0.55))" }}
                >
                  <span
                    className="flex w-full items-center gap-3.5 rounded-[15px] bg-ink-900 px-4 py-3.5"
                    style={{ backgroundImage: "linear-gradient(135deg, rgba(124,92,255,0.20), rgba(244,96,122,0.10))" }}
                  >
                    <SettingsTile icon="one" tint="pink" size={40} />
                    <span className="min-w-0 flex-1 truncate font-display text-base font-bold text-white">Aira One</span>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${subscribed ? "bg-violet/25 text-violet-light" : "bg-white/10 text-mist"}`}>
                      {subscribed ? "Subscribed" : "Unsubscribed"}
                    </span>
                    <span className="shrink-0 text-white/30"><SettingsGlyph name="chevron-right" size={18} /></span>
                  </span>
                </button>
              </SettingsSection>
            </>
          )}
          {screen === "time" && <TimeManagementPanel userId={myProfile.id} onOpenLimit={() => setScreen("timelimit")} />}
          {screen === "timelimit" && <TimeLimitPanel userId={myProfile.id} />}
          {screen === "verify" && <VerificationPanel supabase={supabase} myProfile={myProfile} verified={verified} />}
          {screen === "blocked" && <BlockedPanel supabase={supabase} myId={myProfile.id} onUnblocked={onUnblocked} />}
          {screen === "mentions" && <MentionPrivacyPanel supabase={supabase} myId={myProfile.id} />}
          {screen === "invite" && <InvitePanel />}
          {screen === "account" && <AccountStatusPanel />}
          {screen === "subscription" && <SubscriptionPanel subscribed={subscribed} />}
          {screen === "appearance" && <AppearancePanel chatThemeId={chatThemeId} onChange={onChatThemeChange} />}
        </div>
      </div>
    </div>
  );
}

// =====================================================================
// Chat themes (wallpaper + bubble colours) — chosen in Settings > Appearance
// =====================================================================
const CHAT_THEME_STORAGE_PREFIX = "airalance-chat-theme:";

type ChatTheme = {
  id: string;
  name: string;
  bg: string; // wallpaper base colour
  image: string; // CSS background-image (doodles + gradient)
  sizes: (tile: number) => string; // CSS background-size matching `image`
  bubble: string; // your message bubble (CSS background)
  bubbleShadow: string;
  incoming: string; // other person's bubble colour
  accent: string; // 6-digit hex used for glows / focus
  glass: string; // header + composer glass tint (translucent)
  glassBorder: string;
};

const DOODLE_ICONS: Record<string, string> = {
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  star: '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8 5.8 21.1 7 14.2 2 9.3l6.9-1z"/>',
  bubble: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.35 0-2.62-.32-3.75-.9L3 21l1.9-5.75A8.47 8.47 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01M15 9h.01"/>',
  plane: '<path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  note: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9z"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  sparkle: '<path d="M12 3c.6 4.5 2.6 6.4 7 7-4.4.6-6.4 2.5-7 7-.6-4.5-2.6-6.4-7-7 4.4-.6 6.4-2.5 7-7z"/>',
};

// [icon, x, y, rotation] inside a 240x240 tile (kept away from the edges so the tile repeats cleanly)
const DOODLE_LAYOUT: [string, number, number, number][] = [
  ["heart", 20, 20, -12], ["star", 100, 14, 10], ["bubble", 176, 30, 8],
  ["smile", 52, 78, 6], ["plane", 130, 76, -14], ["moon", 196, 100, 12],
  ["note", 14, 140, -8], ["cloud", 86, 136, 0], ["bolt", 160, 150, 10],
  ["sparkle", 44, 200, 0], ["heart", 120, 196, 14], ["star", 196, 196, -10],
];

// WhatsApp-style doodle wallpaper as a tiling SVG.
function chatDoodle(stroke: string) {
  const items = DOODLE_LAYOUT
    .map(([k, x, y, r]) => `<g transform="translate(${x} ${y}) rotate(${r} 12 12)">${DOODLE_ICONS[k]}</g>`)
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240" fill="none" stroke="${stroke}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${items}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const CHAT_THEMES: ChatTheme[] = [
  {
    id: "default",
    name: "Default",
    bg: "#0A0C12",
    image:
      "radial-gradient(ellipse 60% 40% at 15% 0%, rgba(124,92,255,0.10), transparent 60%), radial-gradient(ellipse 55% 35% at 100% 100%, rgba(34,211,184,0.06), transparent 60%), radial-gradient(circle at 1px 1px, rgba(255,255,255,0.05) 1px, transparent 0)",
    sizes: () => "auto, auto, 22px 22px",
    bubble: "linear-gradient(135deg, #A78BFA 0%, #7C5CFF 55%, #5B3FE0 100%)",
    bubbleShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 4px 16px -4px rgba(124,92,255,0.5)",
    incoming: "#171A24",
    accent: "#7C5CFF",
    glass: "rgba(11,13,20,0.85)",
    glassBorder: "rgba(255,255,255,0.06)",
  },
  {
    id: "ocean",
    name: "Ocean",
    bg: "#0A1A30",
    image: `${chatDoodle("rgba(140,190,255,0.10)")}, linear-gradient(180deg, #0C2140 0%, #081528 100%)`,
    sizes: (t) => `${t}px ${t}px, auto`,
    bubble: "linear-gradient(135deg, #4F8DFF 0%, #2F6BFF 55%, #2050D8 100%)",
    bubbleShadow: "inset 0 1px 0 rgba(255,255,255,0.2), 0 4px 16px -4px rgba(47,107,255,0.55)",
    incoming: "#14284A",
    accent: "#4F8DFF",
    glass: "rgba(12,36,70,0.55)",
    glassBorder: "rgba(140,190,255,0.18)",
  },
  {
    id: "forest",
    name: "Forest",
    bg: "#08211B",
    image: `${chatDoodle("rgba(110,231,183,0.09)")}, linear-gradient(180deg, #0B2B22 0%, #071B15 100%)`,
    sizes: (t) => `${t}px ${t}px, auto`,
    bubble: "linear-gradient(135deg, #1FBF83 0%, #0F9E69 55%, #0B7F55 100%)",
    bubbleShadow: "inset 0 1px 0 rgba(255,255,255,0.2), 0 4px 16px -4px rgba(15,158,105,0.5)",
    incoming: "#12332A",
    accent: "#1FBF83",
    glass: "rgba(10,44,34,0.55)",
    glassBorder: "rgba(110,231,183,0.18)",
  },
  {
    id: "sunset",
    name: "Sunset",
    bg: "#241026",
    image: `${chatDoodle("rgba(255,170,140,0.09)")}, linear-gradient(180deg, #3A1430 0%, #1E0D22 100%)`,
    sizes: (t) => `${t}px ${t}px, auto`,
    bubble: "linear-gradient(135deg, #F2664F 0%, #E63E69 55%, #C4305F 100%)",
    bubbleShadow: "inset 0 1px 0 rgba(255,255,255,0.2), 0 4px 16px -4px rgba(230,62,105,0.5)",
    incoming: "#36192F",
    accent: "#F2664F",
    glass: "rgba(58,20,48,0.55)",
    glassBorder: "rgba(255,170,140,0.18)",
  },
  {
    id: "midnight",
    name: "Midnight",
    bg: "#050608",
    image: `${chatDoodle("rgba(255,255,255,0.05)")}, linear-gradient(180deg, #0A0B10 0%, #000000 100%)`,
    sizes: (t) => `${t}px ${t}px, auto`,
    bubble: "linear-gradient(135deg, #4B5163 0%, #2C303C 100%)",
    bubbleShadow: "inset 0 1px 0 rgba(255,255,255,0.12), 0 4px 16px -6px rgba(0,0,0,0.6)",
    incoming: "#14151B",
    accent: "#8B93A7",
    glass: "rgba(14,15,20,0.6)",
    glassBorder: "rgba(255,255,255,0.11)",
  },
];

function chatThemeById(id: string | null | undefined): ChatTheme {
  return CHAT_THEMES.find((t) => t.id === id) ?? CHAT_THEMES[0];
}

function chatWallpaperStyle(theme: ChatTheme, tile = 260): React.CSSProperties {
  return { backgroundColor: theme.bg, backgroundImage: theme.image, backgroundSize: theme.sizes(tile) };
}

// Frosted-glass look for the chat header / composer, tinted to match the theme.
function chatGlassStyle(theme: ChatTheme): React.CSSProperties {
  return {
    backgroundColor: theme.glass,
    backgroundImage: "linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.02) 100%)",
    borderColor: theme.glassBorder,
    backdropFilter: "blur(22px) saturate(1.6)",
    WebkitBackdropFilter: "blur(22px) saturate(1.6)",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.10)",
  };
}

function ChatThemeThumb({ theme, selected, onSelect }: { theme: ChatTheme; selected: boolean; onSelect: () => void }) {
  return (
    <button onClick={onSelect} aria-pressed={selected} aria-label={`${theme.name} theme`} className="flex flex-col items-center gap-2 transition active:scale-[0.97]">
      <span
        className={`relative block w-full overflow-hidden rounded-2xl transition ${selected ? "ring-2 ring-violet-light" : "ring-1 ring-white/10"}`}
        style={{ aspectRatio: "3 / 4", ...chatWallpaperStyle(theme, 120) }}
      >
        <span className="absolute left-2.5 top-3 h-4 w-11 rounded-full rounded-bl-sm ring-1 ring-white/10" style={{ background: theme.incoming }} />
        <span className="absolute right-2.5 top-[44%] h-4 w-12 rounded-full rounded-br-sm" style={{ background: theme.bubble, boxShadow: theme.bubbleShadow }} />
        <span className="absolute left-2.5 top-[62%] h-4 w-9 rounded-full rounded-bl-sm ring-1 ring-white/10" style={{ background: theme.incoming }} />
        {selected && (
          <span className="absolute bottom-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-violet-light text-white shadow">
            <SettingsGlyph name="check" size={12} />
          </span>
        )}
      </span>
      <span className={`text-xs font-medium ${selected ? "text-white" : "text-mist"}`}>{theme.name}</span>
    </button>
  );
}

function AppearancePanel({ chatThemeId, onChange }: { chatThemeId: string; onChange: (id: string) => void }) {
  const theme = chatThemeById(chatThemeId);
  const glass = chatGlassStyle(theme);
  const bubbleBase = "max-w-[78%] rounded-[18px] px-3.5 py-2 text-[13.5px] leading-snug text-white";
  return (
    <div>
      <div className="flex flex-col overflow-hidden rounded-3xl ring-1 ring-inset ring-white/[0.08]" style={{ height: 320, ...chatWallpaperStyle(theme) }}>
        <div className="flex items-center gap-2.5 border-b px-3.5 py-2.5" style={glass}>
          <span className="h-8 w-8 shrink-0 rounded-full" style={{ background: theme.bubble }} />
          <div className="min-w-0">
            <p className="text-[13px] font-semibold leading-tight text-white">Aira</p>
            <p className="text-[11px] leading-tight text-white/60">Active now</p>
          </div>
        </div>

        <div className="flex flex-1 flex-col justify-end gap-2 px-4 pb-3">
          <div className={`${bubbleBase} self-start rounded-bl-md ring-1 ring-white/[0.07]`} style={{ background: theme.incoming }}>
            Hey! Are we still on for tonight?
          </div>
          <div className={`${bubbleBase} self-end rounded-br-md`} style={{ background: theme.bubble, boxShadow: theme.bubbleShadow }}>
            Yes! See you at 8 🎉
          </div>
          <div className={`${bubbleBase} self-start rounded-bl-md ring-1 ring-white/[0.07]`} style={{ background: theme.incoming }}>
            Perfect, can&apos;t wait 😄
          </div>
        </div>

        <div className="flex items-center gap-2 border-t px-3 py-2.5" style={glass}>
          <span className="flex-1 rounded-full border px-4 py-2 text-[13px] text-white/50" style={{ background: "rgba(255,255,255,0.09)", borderColor: "rgba(255,255,255,0.14)" }}>Message</span>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white" style={{ background: theme.bubble }}>
            <SettingsGlyph name="share" size={14} />
          </span>
        </div>
      </div>

      <SettingsSection title="Chat theme">
        <div className={`${SETTINGS_CARD_CLASS} p-4`}>
          <div className="grid grid-cols-3 gap-x-3 gap-y-4">
            {CHAT_THEMES.map((t) => (
              <ChatThemeThumb key={t.id} theme={t} selected={t.id === theme.id} onSelect={() => onChange(t.id)} />
            ))}
          </div>
        </div>
        <p className="mt-3 px-2 text-xs leading-relaxed text-white/45">The chat bubble, wallpaper, header and message bar will all change.</p>
      </SettingsSection>
    </div>
  );
}

// ---- 1. Time management ----
function TimeManagementPanel({ userId, onOpenLimit }: { userId: string; onOpenLimit: () => void }) {
  const [data, setData] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState(6);
  const [limit] = useState<number | null>(() => readUsageLimit(userId));

  useEffect(() => {
    const load = () => { flushUsageNow?.(); setData(readUsage(userId)); };
    load();
    const interval = setInterval(load, 15000);
    return () => clearInterval(interval);
  }, [userId]);

  const days = useMemo(() => {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const out: { key: string; date: Date; secs: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = localDateKey(d);
      out.push({ key, date: d, secs: data[key] ?? 0 });
    }
    return out;
  }, [data]);

  const firstIdx = days.findIndex((d) => d.secs > 0);
  const total = days.reduce((a, d) => a + d.secs, 0);
  const avg = firstIdx === -1 ? 0 : total / (7 - firstIdx);
  const yMax = Math.max(...days.map((d) => d.secs), 900);
  const sel = days[selected];
  const selLabel = selected === 6
    ? "Today"
    : sel.date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });

  return (
    <div>
      <div
        className="rounded-3xl p-5 ring-1 ring-inset ring-white/[0.08]"
        style={{ background: "linear-gradient(160deg, rgba(124,92,255,0.16) 0%, rgba(255,255,255,0.03) 60%)" }}
      >
        <p className="text-[11px] font-semibold uppercase tracking-wider text-mist">Daily average</p>
        <p className="mt-1 font-display text-5xl font-bold tabular-nums text-white">{formatUsageDuration(avg)}</p>

        <div className="relative mt-7 h-40">
          {avg > 0 && (
            <div className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-white/30" style={{ bottom: `${(avg / yMax) * 100}%` }}>
              <span className="absolute -top-4 right-0 text-[10px] text-white/50">avg</span>
            </div>
          )}
          <div className="flex h-full items-end gap-2.5">
            {days.map((d, i) => {
              const pct = (d.secs / yMax) * 100;
              const isSel = i === selected;
              return (
                <button
                  key={d.key}
                  onClick={() => setSelected(i)}
                  aria-label={`${d.date.toLocaleDateString(undefined, { weekday: "long" })}: ${formatUsageDuration(d.secs)}`}
                  className="flex h-full flex-1 flex-col justify-end"
                >
                  <span
                    className={`block w-full rounded-t-lg transition-all duration-200 ${isSel ? "" : d.secs > 0 ? "bg-violet/40" : "bg-white/10"}`}
                    style={{
                      height: d.secs > 0 ? `${Math.max(pct, 3)}%` : "3px",
                      background: isSel ? "linear-gradient(180deg, #A78BFA 0%, #7C5CFF 100%)" : undefined,
                    }}
                  />
                </button>
              );
            })}
          </div>
        </div>
        <div className="mt-2 flex gap-2.5">
          {days.map((d, i) => (
            <span key={d.key} className={`flex-1 text-center text-[11px] ${i === selected ? "font-semibold text-white" : "text-white/45"}`}>
              {d.date.toLocaleDateString(undefined, { weekday: "short" })}
            </span>
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between rounded-xl bg-white/[0.07] px-3.5 py-3">
          <span className="text-sm text-mist">{selLabel}</span>
          <span className="font-display text-lg font-bold tabular-nums text-white">{formatUsageDuration(sel.secs)}</span>
        </div>
      </div>

      <SettingsGroup title="Limits">
        <SettingsRow
          icon="timer"
          tint="blue"
          title="Time Limit"
          subtitle="Get a reminder when you reach your daily limit"
          value={limit ? formatUsageDuration(limit * 60) : "Off"}
          onClick={onOpenLimit}
        />
      </SettingsGroup>

      <p className="mt-4 px-2 text-xs leading-relaxed text-white/45">Time is counted while Airalance is open on this device.</p>
    </div>
  );
}

// ---- Time limit ----
const TIME_LIMIT_QUESTIONS: { icon: SettingsGlyphName; text: string }[] = [
  { icon: "heart", text: "Which activities, online or offline, deserve most of your time?" },
  { icon: "sprout", text: "When does being online matter less than what's around you?" },
  { icon: "calendar", text: "Is there a part of your day when you'd like to put the phone down?" },
];

const WHEEL_ITEM_HEIGHT = 40;
const WHEEL_HEIGHT = 200;

// iOS-style scroll wheel: snaps to one value at a time, selected value sits in the middle.
function WheelColumn({ count, value, onChange, unit }: { count: number; value: number; onChange: (n: number) => void; unit: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.scrollTop = value * WHEEL_ITEM_HEIGHT;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleScroll() {
    const el = ref.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(count - 1, Math.round(el.scrollTop / WHEEL_ITEM_HEIGHT)));
    if (idx !== value) onChange(idx);
  }

  const mask = "linear-gradient(to bottom, transparent 0%, #000 28%, #000 72%, transparent 100%)";
  const pad = (WHEEL_HEIGHT - WHEEL_ITEM_HEIGHT) / 2;

  return (
    <div className="relative h-full flex-1">
      <div
        ref={ref}
        onScroll={handleScroll}
        className="h-full overflow-y-scroll overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ scrollSnapType: "y mandatory", maskImage: mask, WebkitMaskImage: mask, paddingTop: pad, paddingBottom: pad }}
        role="listbox"
        aria-label={unit}
      >
        {Array.from({ length: count }, (_, i) => {
          const d = Math.abs(i - value);
          return (
            <div
              key={i}
              className="flex items-center justify-end pr-16"
              style={{ height: WHEEL_ITEM_HEIGHT, scrollSnapAlign: "center", scrollSnapStop: "always" }}
            >
              <span
                className="font-display text-[22px] tabular-nums text-white"
                style={{ opacity: d === 0 ? 1 : d === 1 ? 0.5 : d === 2 ? 0.28 : 0.15, fontWeight: d === 0 ? 600 : 500 }}
              >
                {i}
              </span>
            </div>
          );
        })}
      </div>
      <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-white">{unit}</span>
    </div>
  );
}

function TimeLimitPanel({ userId }: { userId: string }) {
  const [savedLimit, setSavedLimit] = useState<number | null>(() => readUsageLimit(userId));
  const initial = savedLimit ?? 60;
  const [hours, setHours] = useState(Math.floor(initial / 60));
  const [mins, setMins] = useState(initial % 60);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (!justSaved) return;
    const t = setTimeout(() => setJustSaved(false), 1800);
    return () => clearTimeout(t);
  }, [justSaved]);

  const totalMinutes = hours * 60 + mins;
  const dirty = totalMinutes > 0 && totalMinutes !== savedLimit;

  function save() {
    if (!dirty) return;
    writeUsageLimit(userId, totalMinutes);
    setSavedLimit(totalMinutes);
    setJustSaved(true);
  }

  function remove() {
    writeUsageLimit(userId, null);
    setSavedLimit(null);
    setJustSaved(false);
  }

  return (
    <div>
      <h3 className="font-display text-2xl font-bold leading-tight text-white">Make your time count</h3>
      <p className="mt-2 text-[15px] leading-relaxed text-mist">
        Screen time isn&apos;t only about how long you spend. It&apos;s about what matters to you when you&apos;re online.
      </p>

      <p className="mt-6 font-display text-base font-bold text-white">Ask yourself questions like:</p>
      <div className="mt-3 flex flex-col gap-4">
        {TIME_LIMIT_QUESTIONS.map((q) => (
          <div key={q.icon} className="flex items-start gap-3.5">
            <span className="mt-0.5 shrink-0 text-violet-light"><SettingsGlyph name={q.icon} size={24} /></span>
            <p className="text-[15px] leading-snug text-white/90">{q.text}</p>
          </div>
        ))}
      </div>

      <p className="mt-6 font-display text-base font-bold leading-snug text-white">
        Keep your answers in mind and set a daily limit that feels right for you.
      </p>

      <SettingsSection title="Daily limit">
        <div className={`${SETTINGS_CARD_CLASS} px-2 py-3`}>
          <div className="relative flex" style={{ height: WHEEL_HEIGHT }}>
            <div className="pointer-events-none absolute inset-x-1 top-1/2 h-10 -translate-y-1/2 rounded-xl bg-white/[0.10]" />
            <WheelColumn count={24} value={hours} onChange={setHours} unit="hours" />
            <WheelColumn count={60} value={mins} onChange={setMins} unit="min" />
          </div>
        </div>
        <p className="mt-3 px-2 text-xs leading-relaxed text-white/45">
          You&apos;ll see a reminder when you reach this time each day.
        </p>
      </SettingsSection>

      <button
        onClick={save}
        disabled={!dirty}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-violet to-violet-light py-3.5 text-sm font-semibold text-white shadow-lg shadow-violet/30 transition active:scale-[0.99] disabled:opacity-50 disabled:shadow-none"
      >
        {justSaved && <SettingsGlyph name="check" size={16} />}
        {justSaved ? "Saved" : "Save time limit"}
      </button>

      {savedLimit !== null && (
        <button onClick={remove} className="mt-2 w-full rounded-full py-3 text-sm font-semibold text-red-400 transition hover:bg-white/5 active:scale-[0.99]">
          Remove limit
        </button>
      )}
    </div>
  );
}

// Shown once per day when today's time reaches the saved daily limit.
function TimeLimitPopup({ minutes, onContinue }: { minutes: number; onContinue: () => void }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 px-6 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Time limit">
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-ink-800 p-6 text-center shadow-2xl">
        <div className="mx-auto w-fit"><SettingsTile icon="timer" tint="blue" size={56} /></div>
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-mist">Time limit</p>
        <p className="mt-1 font-display text-4xl font-bold tabular-nums text-white">{formatUsageDuration(minutes * 60)}</p>
        <p className="mt-2 text-sm text-mist">You&apos;ve reached your daily limit.</p>
        <button
          onClick={onContinue}
          className="mt-6 w-full rounded-full bg-gradient-to-r from-violet to-violet-light py-3.5 text-sm font-semibold text-white shadow-lg shadow-violet/30 transition active:scale-[0.99]"
        >
          Continue
        </button>
      </div>
    </div>
  );
}

// ---- 2. Request verification ----
function VerificationPanel({ supabase, myProfile, verified }: { supabase: SupabaseClientLike; myProfile: Profile; verified: boolean }) {
  const [requestStatus, setRequestStatus] = useState<"loading" | "none" | "pending" | "rejected">("loading");
  const [name, setName] = useState(myProfile.display_name ?? "");
  const [age, setAge] = useState("");
  const [nationality, setNationality] = useState("");
  const [about, setAbout] = useState("");
  const [links, setLinks] = useState("");
  const [selfie, setSelfie] = useState<File | null>(null);
  const [selfieUrl, setSelfieUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const selfieInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (verified) return;
    let cancelled = false;
    (async () => {
      const { data, error: qErr } = await supabase
        .from("verification_requests")
        .select("status")
        .eq("user_id", myProfile.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      const status = !qErr ? (data as { status?: string } | null)?.status : undefined;
      setRequestStatus(status === "pending" ? "pending" : status === "rejected" ? "rejected" : "none");
    })();
    return () => { cancelled = true; };
  }, [supabase, myProfile.id, verified]);

  useEffect(() => () => { if (selfieUrl) URL.revokeObjectURL(selfieUrl); }, [selfieUrl]);

  function pickSelfie(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("Please choose a photo."); return; }
    if (file.size > MAX_IMAGE_BYTES) { setError("Photo is too large. Maximum size is 8 MB."); return; }
    setError("");
    setSelfie(file);
    setSelfieUrl(URL.createObjectURL(file));
  }

  const ageNum = Number(age);
  const canSubmit =
    name.trim().length >= 2 &&
    Number.isInteger(ageNum) && ageNum >= 13 && ageNum <= 120 &&
    nationality.trim().length >= 2 &&
    !!selfie;

  async function submit() {
    if (!canSubmit || !selfie || submitting) return;
    setSubmitting(true);
    setError("");
    const ext = (selfie.name.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const path = `${myProfile.id}/verification-${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from(VERIFICATION_BUCKET)
      .upload(path, selfie, { cacheControl: "3600", upsert: false, contentType: selfie.type || undefined });
    if (uploadError) {
      setSubmitting(false);
      setError("Couldn't upload your photo. Please try again.");
      return;
    }
    const { error: insertError } = await supabase.from("verification_requests").insert({
      user_id: myProfile.id,
      full_name: name.trim(),
      age: ageNum,
      nationality: nationality.trim(),
      about: about.trim() || null,
      links: links.trim() || null,
      selfie_path: path,
      status: "pending",
    });
    setSubmitting(false);
    if (insertError) {
      setError("Couldn't submit your request. Please try again.");
      return;
    }
    setRequestStatus("pending");
  }

  if (verified) {
    return (
      <div className="flex flex-col items-center rounded-2xl bg-white/[0.04] px-6 py-10 text-center ring-1 ring-inset ring-white/[0.06]">
        <VerifiedBadge size={44} />
        <p className="mt-4 font-display text-lg font-bold text-white">You're verified</p>
        <p className="mt-1 text-sm text-mist">Your account already has the verified badge.</p>
      </div>
    );
  }

  if (requestStatus === "loading") {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-white/10" />)}
      </div>
    );
  }

  if (requestStatus === "pending") {
    return (
      <div className="flex flex-col items-center rounded-2xl bg-white/[0.04] px-6 py-10 text-center ring-1 ring-inset ring-white/[0.06]">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-violet/15 text-violet-light"><SettingsGlyph name="clock" size={24} /></span>
        <p className="mt-4 font-display text-lg font-bold text-white">Request submitted</p>
        <p className="mt-1 text-sm text-mist">Your verification request is under review.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3.5 rounded-2xl bg-white/[0.045] p-4 ring-1 ring-inset ring-white/[0.07]">
        <SettingsTile icon="badge" tint="teal" size={44} />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-white">Get verified</p>
          <p className="text-xs text-mist">Fill in your details and add a selfie with your document.</p>
        </div>
      </div>

      {requestStatus === "rejected" && (
        <p className="rounded-xl bg-red-500/10 px-3.5 py-3 text-sm text-red-300 ring-1 ring-inset ring-red-500/20">
          Your last request wasn't approved. You can submit a new one.
        </p>
      )}

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-mist">Full name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your full name" autoComplete="name" className={SETTINGS_FIELD_CLASS} />
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-mist">Age</label>
        <input value={age} onChange={(e) => setAge(e.target.value.replace(/\D/g, "").slice(0, 3))} placeholder="Your age" inputMode="numeric" className={SETTINGS_FIELD_CLASS} />
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-mist">Selfie with document</label>
        <input ref={selfieInputRef} type="file" accept="image/*" className="hidden" onChange={pickSelfie} />
        {selfieUrl ? (
          <div className="relative overflow-hidden rounded-2xl ring-1 ring-inset ring-white/10">
            <img src={selfieUrl} alt="Selfie with document" className="max-h-72 w-full object-cover" />
            <button
              type="button"
              onClick={() => selfieInputRef.current?.click()}
              className="absolute bottom-2 right-2 rounded-full bg-black/60 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md transition active:scale-95"
            >
              Change photo
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => selfieInputRef.current?.click()}
            className="flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed border-white/20 bg-white/[0.03] px-4 py-7 text-center transition hover:bg-white/[0.05] active:scale-[0.99]"
          >
            <span className="text-violet-light"><SettingsGlyph name="camera" size={26} /></span>
            <span className="text-sm font-semibold text-white">Add a selfie holding your document</span>
            <span className="text-xs text-mist">Your face and the document must both be clearly visible.</span>
          </button>
        )}
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-mist">Nationality</label>
        <input value={nationality} onChange={(e) => setNationality(e.target.value)} placeholder="Your nationality" autoComplete="country-name" className={SETTINGS_FIELD_CLASS} />
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-mist">About (optional)</label>
        <textarea value={about} onChange={(e) => setAbout(e.target.value)} rows={3} maxLength={500} placeholder="Tell us why your account should be verified" className={`${SETTINGS_FIELD_CLASS} resize-none`} />
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-mist">Links (optional)</label>
        <textarea value={links} onChange={(e) => setLinks(e.target.value)} rows={2} maxLength={500} placeholder="Website or social profiles, one per line" className={`${SETTINGS_FIELD_CLASS} resize-none`} />
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {canSubmit && (
        <button
          onClick={submit}
          disabled={submitting}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-violet to-violet-light py-3.5 text-sm font-semibold text-white shadow-lg shadow-violet/30 transition active:scale-[0.99] disabled:opacity-60"
        >
          {submitting && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
          {submitting ? "Submitting" : "Submit request"}
        </button>
      )}
    </div>
  );
}

// ---- 3. Blocked ----
function BlockedPanel({ supabase, myId, onUnblocked }: { supabase: SupabaseClientLike; myId: string; onUnblocked?: (userId: string) => void }) {
  const [people, setPeople] = useState<Profile[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: rows, error } = await supabase.from("blocked_users").select("blocked_id").eq("blocker_id", myId);
      if (cancelled) return;
      if (error) { setLoadFailed(true); setPeople([]); return; }
      const ids = (rows ?? []).map((r: { blocked_id: string }) => r.blocked_id);
      if (ids.length === 0) { setPeople([]); return; }
      const { data: profs } = await supabase.from("profiles").select("*").in("id", ids);
      if (!cancelled) setPeople((profs ?? []) as Profile[]);
    })();
    return () => { cancelled = true; };
  }, [supabase, myId]);

  async function unblock(target: Profile) {
    if (busyId) return;
    setBusyId(target.id);
    const { error } = await supabase.from("blocked_users").delete().eq("blocker_id", myId).eq("blocked_id", target.id);
    setBusyId(null);
    if (error) return;
    setPeople((prev) => (prev ?? []).filter((p) => p.id !== target.id));
    onUnblocked?.(target.id);
  }

  if (people === null) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 px-1 py-1.5">
            <div className="h-11 w-11 animate-pulse rounded-full bg-white/10" />
            <div className="flex-1">
              <div className="h-3.5 w-32 animate-pulse rounded bg-white/10" />
              <div className="mt-2 h-3 w-20 animate-pulse rounded bg-white/10" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (loadFailed) {
    return <p className="px-2 py-10 text-center text-sm text-mist">Couldn't load your blocked accounts. Please try again later.</p>;
  }

  if (people.length === 0) {
    return (
      <div className="flex flex-col items-center px-6 py-14 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.06] text-white/60"><SettingsGlyph name="ban" size={24} /></span>
        <p className="mt-4 text-[15px] font-semibold text-white">No blocked accounts</p>
        <p className="mt-1 text-sm text-mist">People you block will show up here.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {people.map((p) => (
        <div key={p.id} className="flex items-center gap-3 px-1 py-2.5">
          <Avatar name={p.display_name} color={p.avatar_color} avatarUrl={p.avatar_url} size={44} />
          <div className="min-w-0 flex-1">
            <p className="flex items-center truncate text-[15px] font-semibold text-white">
              <span className="truncate">{p.display_name}</span>
              {isVerified(p.username, p.verified) && <VerifiedBadge size={15} />}
            </p>
            <p className="truncate text-xs text-mist">@{p.username}</p>
          </div>
          <button
            onClick={() => unblock(p)}
            disabled={busyId === p.id}
            className="shrink-0 rounded-full bg-white/[0.08] px-4 py-1.5 text-xs font-semibold text-white ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.12] active:scale-95 disabled:opacity-50"
          >
            Unblock
          </button>
        </div>
      ))}
    </div>
  );
}

// ---- 4. Tag & mention ----
function MentionPrivacyPanel({ supabase, myId }: { supabase: SupabaseClientLike; myId: string }) {
  const [value, setValue] = useState<"connections" | "everyone" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: qErr } = await supabase.from("profiles").select("mention_privacy").eq("id", myId).maybeSingle();
      if (cancelled) return;
      const v = !qErr ? (data as { mention_privacy?: string | null } | null)?.mention_privacy : null;
      setValue(v === "everyone" ? "everyone" : "connections");
    })();
    return () => { cancelled = true; };
  }, [supabase, myId]);

  async function choose(next: "connections" | "everyone") {
    if (saving || next === value) return;
    const prev = value;
    setValue(next);
    setSaving(true);
    setError("");
    const { error: upErr } = await supabase.from("profiles").update({ mention_privacy: next }).eq("id", myId);
    setSaving(false);
    if (upErr) {
      setValue(prev);
      setError("Couldn't save your choice. Please try again.");
    }
  }

  const options: { id: "connections" | "everyone"; title: string; desc: string }[] = [
    { id: "connections", title: "Only connections", desc: "Only people you're connected with can tag or mention you." },
    { id: "everyone", title: "Everyone", desc: "Anyone on Airalance can tag or mention you." },
  ];

  return (
    <div>
      <p className="mb-3 px-1 text-sm text-mist">Choose who can tag or mention you in their status.</p>
      {value === null ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          {[0, 1].map((i) => <div key={i} className="h-[76px] animate-pulse rounded-2xl bg-white/10" />)}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {options.map((o) => {
            const on = value === o.id;
            return (
              <button
                key={o.id}
                onClick={() => choose(o.id)}
                role="radio"
                aria-checked={on}
                className={`flex items-center gap-3 rounded-2xl px-4 py-4 text-left ring-1 ring-inset transition active:scale-[0.99] ${on ? "bg-violet/10 ring-violet/50" : "bg-white/[0.04] ring-white/[0.06] hover:bg-white/[0.06]"}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-white">{o.title}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-mist">{o.desc}</span>
                </span>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition ${on ? "border-violet bg-violet text-white" : "border-white/25"}`}>
                  {on && <SettingsGlyph name="check" size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {error && <p className="mt-3 px-1 text-sm text-red-400">{error}</p>}
    </div>
  );
}

// ---- 5. Invite friends ----
function InvitePanel() {
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(INVITE_URL);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = INVITE_URL;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function shareLink() {
    try {
      await navigator.share({ title: "Airalance", text: "Join me on Airalance!", url: INVITE_URL });
    } catch {}
  }

  return (
    <div className="flex flex-col items-center rounded-2xl bg-white/[0.04] px-5 py-8 text-center ring-1 ring-inset ring-white/[0.06]">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-light via-violet to-violet-dark text-white shadow-[0_8px_24px_-8px_rgba(124,92,255,0.7)]">
        <SettingsGlyph name="invite" size={26} />
      </span>
      <p className="mt-4 font-display text-lg font-bold text-white">Invite your friends</p>
      <p className="mt-1 text-sm text-mist">Share this link and bring them to Airalance.</p>

      <div className="mt-5 w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-[15px] font-semibold text-white select-all">{INVITE_LABEL}</div>

      <div className="mt-3 flex w-full gap-3">
        <button
          onClick={copyLink}
          className="flex flex-1 items-center justify-center gap-2 rounded-full bg-white/[0.08] py-3 text-sm font-semibold text-white ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.12] active:scale-95"
        >
          <SettingsGlyph name={copied ? "check" : "copy"} size={16} />
          {copied ? "Copied" : "Copy link"}
        </button>
        {canShare && (
          <button
            onClick={shareLink}
            className="flex flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-violet to-violet-light py-3 text-sm font-semibold text-white shadow-lg shadow-violet/30 transition active:scale-95"
          >
            <SettingsGlyph name="share" size={16} />
            Share
          </button>
        )}
      </div>
    </div>
  );
}

// ---- 6. Account status ----
// `ok: true` shows the green tick. Drive these from the database later.
const ACCOUNT_STATUS_ITEMS: { id: string; title: string; ok: boolean }[] = [
  { id: "messaging", title: "Messaging restrictions", ok: true },
  { id: "features", title: "Feature restrictions", ok: true },
  { id: "shadowban", title: "Shadowban", ok: true },
  { id: "locked", title: "Account locked", ok: true },
];

function AccountStatusPanel() {
  const allGood = ACCOUNT_STATUS_ITEMS.every((i) => i.ok);
  return (
    <div>
      <div className="mb-4 flex items-center gap-3 rounded-2xl bg-white/[0.04] px-4 py-4 ring-1 ring-inset ring-white/[0.06]">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${allGood ? "bg-emerald-500/15 text-emerald-400" : "bg-red-500/15 text-red-400"}`}>
          <SettingsGlyph name={allGood ? "shield" : "alert"} size={20} />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-white">{allGood ? "Everything looks good" : "Your account needs attention"}</p>
          <p className="text-xs text-mist">{allGood ? "Your account is in good standing." : "Some features are limited on your account."}</p>
        </div>
      </div>

      <div className="divide-y divide-white/5 overflow-hidden rounded-2xl bg-white/[0.04] ring-1 ring-inset ring-white/[0.06]">
        {ACCOUNT_STATUS_ITEMS.map((item) => (
          <div key={item.id} className="flex items-center gap-3 px-4 py-4">
            <span className="min-w-0 flex-1 text-[15px] font-medium text-white">{item.title}</span>
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${item.ok ? "border-emerald-400 text-emerald-400" : "border-red-400 text-red-400"}`}
              aria-label={item.ok ? "No issues" : "Needs attention"}
            >
              <SettingsGlyph name={item.ok ? "check" : "alert"} size={13} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- 7. Subscription (Aira One) ----
const AIRA_ONE_FEATURES = ["Regional Languages", "Priority Access", "Support 24/7", "Ads Free in News Feed"];

function SubscriptionPanel({ subscribed }: { subscribed: boolean }) {
  function handleSubscribe() {
    // TODO: start the Aira One checkout here.
  }

  return (
    <div>
      <div
        className="flex items-center gap-4 rounded-3xl p-5 ring-1 ring-inset ring-white/[0.08]"
        style={{ background: "linear-gradient(135deg, rgba(124,92,255,0.24), rgba(244,96,122,0.12))" }}
      >
        <SettingsTile icon="one" tint="pink" size={52} />
        <div className="min-w-0 flex-1">
          <p className="font-display text-xl font-bold text-white">Aira One</p>
          <p className="text-sm text-mist">{subscribed ? "Subscribed" : "Unsubscribed"}</p>
        </div>
      </div>

      <SettingsGroup title="Features">
        {AIRA_ONE_FEATURES.map((feature) => (
          <div key={feature} className="flex items-center gap-3 px-4 py-3.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-violet/20 text-violet-light">
              <SettingsGlyph name="check" size={14} />
            </span>
            <span className="text-[15px] font-medium text-white">{feature}</span>
          </div>
        ))}
      </SettingsGroup>

      <SettingsSection title="Cost">
        <div className={`${SETTINGS_CARD_CLASS} px-4 py-4`}>
          <span className="font-display text-3xl font-bold text-white">$2</span>
          <span className="ml-1.5 text-sm text-mist">per month</span>
        </div>
      </SettingsSection>

      <button
        onClick={handleSubscribe}
        disabled={subscribed}
        className="mt-6 w-full rounded-full bg-gradient-to-r from-violet to-violet-light py-3.5 text-sm font-semibold text-white shadow-lg shadow-violet/30 transition active:scale-[0.99] disabled:opacity-60 disabled:shadow-none"
      >
        {subscribed ? "Subscribed" : "Subscribe Now"}
      </button>
    </div>
  );
}

// =====================================================================
// Background loading & caches — nothing should be fetched twice
// =====================================================================
const STATUS_CACHE_PREFIX = "airalance-status-cache:";
const NEWS_CACHE_KEY = "airalance-news-cache";
const PREFETCH_CHAT_COUNT = 8;
const MESSAGES_CACHE_LIMIT = 40;

type ChatCacheEntry = { messages: Message[]; hasMore: boolean; reactions: Record<string, Reaction[]> };

function readStatusCache(userId: string): Status[] | null {
  try {
    const raw = localStorage.getItem(STATUS_CACHE_PREFIX + userId);
    if (!raw) return null;
    const list = JSON.parse(raw) as Status[];
    if (!Array.isArray(list)) return null;
    const now = Date.now();
    return list.filter((s) => s && new Date(s.expires_at).getTime() > now);
  } catch {
    return null;
  }
}

function writeStatusCache(userId: string, list: Status[]) {
  try { localStorage.setItem(STATUS_CACHE_PREFIX + userId, JSON.stringify(list)); } catch {}
}

function readNewsCache(): NewsArticle[] | null {
  try {
    const raw = localStorage.getItem(NEWS_CACHE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as NewsArticle[];
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

function writeNewsCache(list: NewsArticle[]) {
  try { localStorage.setItem(NEWS_CACHE_KEY, JSON.stringify(list)); } catch {}
}

function messageTime(m: Message) {
  return new Date(m.created_at).getTime();
}

// Merge the newest page from the server into what we already have (cache / realtime).
// Server copy wins; older pages, in-flight sends and newer realtime arrivals are kept.
function mergeFreshMessages(prev: Message[], fresh: Message[], freshIsComplete: boolean): Message[] {
  const isTemp = (m: Message) => m.id.startsWith("temp-");
  // An empty answer (expired session / RLS / network hiccup) must never wipe messages we already have.
  if (fresh.length === 0) return prev;
  const freshIds = new Set(fresh.map((m) => m.id));
  const oldest = messageTime(fresh[0]);
  const newest = messageTime(fresh[fresh.length - 1]);
  const older = freshIsComplete ? [] : prev.filter((m) => !isTemp(m) && !freshIds.has(m.id) && messageTime(m) < oldest);
  const newer = prev.filter((m) => !isTemp(m) && !freshIds.has(m.id) && messageTime(m) > newest);
  const temps = prev.filter(
    (m) => isTemp(m) && !fresh.some((f) => f.sender_id === m.sender_id && (f.content === m.content || (!!f.media_url && f.media_url === m.media_url)))
  );
  return [...older, ...fresh, ...newer, ...temps];
}

function sameMessages(a: Message[], b: Message[]) {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

function runWhenIdle(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const w = window as any;
  if (typeof w.requestIdleCallback === "function") {
    const id = w.requestIdleCallback(fn, { timeout: 2500 });
    return () => w.cancelIdleCallback?.(id);
  }
  const t = setTimeout(fn, 400);
  return () => clearTimeout(t);
}

// Downloads images / clips in the background and keeps a reference, so opening them later is instant.
const warmedMedia = new Map<string, HTMLImageElement | HTMLVideoElement>();
const WARM_LIMIT = 80;
const WARM_VIDEO_LIMIT = 6;
let warmedVideoCount = 0;

function warmMedia(url: string | null | undefined, kind: "image" | "video" = "image") {
  if (!url || typeof window === "undefined" || warmedMedia.has(url)) return;
  const conn = (navigator as any).connection;
  if (conn?.saveData) return; // respect Data Saver
  if (kind === "video") {
    if (warmedVideoCount >= WARM_VIDEO_LIMIT) return;
    warmedVideoCount += 1;
    const v = document.createElement("video");
    v.preload = "auto";
    v.muted = true;
    v.playsInline = true;
    v.src = url;
    warmedMedia.set(url, v);
  } else {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    warmedMedia.set(url, img);
  }
  if (warmedMedia.size > WARM_LIMIT) {
    const first = warmedMedia.keys().next().value;
    if (first) warmedMedia.delete(first);
  }
}

export default function ChatClient({ profile: initialProfile }: { profile: Profile }) {
  // Memoized so the Supabase client keeps a stable identity across re-renders.
  // Without this, every render created a brand-new client, which made every
  // effect depending on `supabase` (including presence tracking) tear down
  // and re-subscribe constantly — the real cause of "Active Status" toggling
  // off but still showing online a moment later.
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  useVisualViewportHeight();

  useEffect(() => {
    let meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "viewport");
      document.head.appendChild(meta);
    }
    const desired = "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover, interactive-widget=resizes-content";
    if (meta.getAttribute("content") !== desired) {
      meta.setAttribute("content", desired);
    }
  }, []);

  const [myProfile, setMyProfile] = useState<Profile>(initialProfile);
  const [myEmail, setMyEmail] = useState<string>("");
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [sending, setSending] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // which conversation's first page of messages has finished loading (drives the skeleton bubbles)
  const [messagesLoadedFor, setMessagesLoadedFor] = useState<string | null>(null);
  // Chats that were already loaded stay in memory, so re-opening one is instant (no reload, no skeleton).
  const messagesCacheRef = useRef<Map<string, ChatCacheEntry>>(new Map());
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<Profile[]>([]);
  const [suggestedProfiles, setSuggestedProfiles] = useState<Profile[]>([]);
  const [suggestedLoaded, setSuggestedLoaded] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchSeqRef = useRef(0);
  const [loadingConvos, setLoadingConvos] = useState(true);
  const [presenceIds, setPresenceIds] = useState<Set<string>>(new Set());
  const [recentSeenIds, setRecentSeenIds] = useState<Set<string>>(new Set());
  // "Active now" = live in the presence channel OR heartbeat (profiles.last_seen) is fresh.
  // The heartbeat fallback is what makes users on the mobile app show up as active on web.
  const onlineIds = useMemo(() => {
    const all = new Set<string>(presenceIds);
    recentSeenIds.forEach((id) => all.add(id));
    return all;
  }, [presenceIds, recentSeenIds]);
  const [otherProfileFresh, setOtherProfileFresh] = useState<Profile | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>("home");
  useEffect(() => {
    mobileTabScrollRef.current?.scrollTo({ top: 0 });
    (document.activeElement as HTMLElement | null)?.blur?.();
  }, [mobileTab]);
  const [newsArticles, setNewsArticles] = useState<NewsArticle[]>([]);
  const [loadingNews, setLoadingNews] = useState(true);
  const [selectedNewsCategory, setSelectedNewsCategory] = useState("For you");
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [publishTitle, setPublishTitle] = useState("");
  const [publishBody, setPublishBody] = useState("");
  const [publishCategory, setPublishCategory] = useState("India");
  const [publishImageUrl, setPublishImageUrl] = useState("");
  const [publishFeatured, setPublishFeatured] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [editingArticleId, setEditingArticleId] = useState<string | null>(null);
  const [deletingArticle, setDeletingArticle] = useState(false);
  const [uploadingPublishImage, setUploadingPublishImage] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [activeArticle, setActiveArticle] = useState<NewsArticle | null>(null);
  const [readerProgress, setReaderProgress] = useState(0);
  const [nameDraft, setNameDraft] = useState(initialProfile.display_name);
  const [bioDraft, setBioDraft] = useState(initialProfile.bio ?? "");
  const [uploading, setUploading] = useState(false);
  const [showContactInfo, setShowContactInfo] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imageViewerUrl, setImageViewerUrl] = useState<string | null>(null);
  const [avatarViewer, setAvatarViewer] = useState<{ url: string; name: string; color: string } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const mobileTabScrollRef = useRef<HTMLDivElement>(null);
  const messageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isPrependingRef = useRef(false);
  const realtimeConnectedRef = useRef(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [newMessagesCount, setNewMessagesCount] = useState(0);
  const prevMessagesInfoRef = useRef<{ lastId: string; len: number }>({ lastId: "", len: 0 });

  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [editContent, setEditContent] = useState("");
  const [forwardingMessage, setForwardingMessage] = useState<Message | null>(null);
  const [showForwardModal, setShowForwardModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResultsMessages, setSearchResultsMessages] = useState<Message[]>([]);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState<Set<string>>(new Set());

  const lastMessageIdRef = useRef<string | null>(null);
  const lastMessageCreatedAtRef = useRef<string | null>(null);

  const [notifications, setNotifications] = useState<ConnectionRequest[]>([]);
  const [appNotifications, setAppNotifications] = useState<AppNotification[]>([]);
  const dismissedAppIdsRef = useRef<Set<string> | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [timeLimitPopup, setTimeLimitPopup] = useState<number | null>(null);
  const [chatThemeId, setChatThemeId] = useState<string>("default");
  const [dismissedRequestIds, setDismissedRequestIds] = useState<Set<string>>(new Set());
  const visibleNotifications = useMemo(
    () => notifications.filter((n) => !dismissedRequestIds.has(n.id)),
    [notifications, dismissedRequestIds]
  );

  const [connectPopupTarget, setConnectPopupTarget] = useState<Profile | null>(null);
  const [connectPopupMode, setConnectPopupMode] = useState<"ask" | "pending" | "declined" | null>(null);
  const [connectSending, setConnectSending] = useState(false);

  const [profileView, setProfileView] = useState<Profile | null>(null);
  const [profileViewStatus, setProfileViewStatus] = useState<"loading" | "none" | "pending" | "declined" | "connected" | null>(null);
  const [profileViewConvoId, setProfileViewConvoId] = useState<string | null>(null);
  const [profileViewConnCount, setProfileViewConnCount] = useState<number | null>(null);
  const [profileViewAnimCount, setProfileViewAnimCount] = useState(0);
  const [profileViewMutuals, setProfileViewMutuals] = useState<{ profiles: Profile[]; count: number }>({ profiles: [], count: 0 });
  const [profileViewFollowing, setProfileViewFollowing] = useState(false);
  const [profileViewFollowerCount, setProfileViewFollowerCount] = useState<number | null>(null);
  const [profileViewFollowingCount, setProfileViewFollowingCount] = useState<number | null>(null);
  const [followToggling, setFollowToggling] = useState(false);
  const [profileViewBlocked, setProfileViewBlocked] = useState(false);
  const [blockToggling, setBlockToggling] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileViewStatusCount, setProfileViewStatusCount] = useState<number | null>(null);
  const profileViewIdRef = useRef<string | null>(null);

  // Logged-in user's own follower / following numbers + the list popup
  const [myFollowerCount, setMyFollowerCount] = useState<number | null>(null);
  const [myFollowingCount, setMyFollowingCount] = useState<number | null>(null);
  const [myStatusCount, setMyStatusCount] = useState<number | null>(null);
  const [followSheet, setFollowSheet] = useState<"followers" | "following" | null>(null);
  const [followLists, setFollowLists] = useState<{ ownerId: string; followers: Profile[]; following: Profile[] } | null>(null);
  // whose lists the popup is showing: me (Profile tab) or a connected user (their profile)
  const [followSheetUser, setFollowSheetUser] = useState<Profile | null>(null);
  const [myFollowerIds, setMyFollowerIds] = useState<Set<string>>(new Set());
  const followSheetUserRef = useRef<Profile | null>(null);
  followSheetUserRef.current = followSheetUser;
  const [myFollowingIds, setMyFollowingIds] = useState<Set<string>>(new Set());
  const [followBusyId, setFollowBusyId] = useState<string | null>(null);
  const [followSearch, setFollowSearch] = useState("");
  const [unfollowTarget, setUnfollowTarget] = useState<Profile | null>(null);
  const followSheetRef = useRef<"followers" | "following" | null>(null);
  followSheetRef.current = followSheet;
  const profileCacheRef = useRef<Record<string, ProfileCacheEntry> | null>(null);

  // Profile numbers/state are remembered per user (in memory + localStorage), so
  // re-opening a profile shows the last known values instantly and refreshes
  // them silently in the background instead of restarting from 0 / loading.
  function getProfileCache(): Record<string, ProfileCacheEntry> {
    if (!profileCacheRef.current) {
      try {
        profileCacheRef.current = JSON.parse(localStorage.getItem(`ci_profile_cache_v1:${myProfile.id}`) || "{}") ?? {};
      } catch {
        profileCacheRef.current = {};
      }
    }
    return profileCacheRef.current as Record<string, ProfileCacheEntry>;
  }

  function saveProfileCache(userId: string, patch: Partial<ProfileCacheEntry>) {
    const cache = getProfileCache();
    cache[userId] = { ...cache[userId], ...patch, t: Date.now() };
    const ids = Object.keys(cache);
    if (ids.length > 80) {
      ids.sort((a, b) => (cache[a].t ?? 0) - (cache[b].t ?? 0)).slice(0, ids.length - 80).forEach((id) => delete cache[id]);
    }
    try { localStorage.setItem(`ci_profile_cache_v1:${myProfile.id}`, JSON.stringify(cache)); } catch {}
  }

  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [reactionsByMsg, setReactionsByMsg] = useState<Record<string, Reaction[]>>({});
  const [reactionPickerFor, setReactionPickerFor] = useState<string | null>(null);
  const swipeStartRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const [swipeState, setSwipeState] = useState<{ id: string; dx: number } | null>(null);
  const chatSwipeStartRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const [chatSwipeState, setChatSwipeState] = useState<{ id: string; dx: number } | null>(null);

  const [peerTyping, setPeerTyping] = useState(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeChannelRef = useRef<any>(null);
  const lastTypingSentRef = useRef<number>(0);

  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingMimeTypeRef = useRef<string>("audio/webm");

  const [statuses, setStatuses] = useState<Status[]>([]);
  const [statusesLoaded, setStatusesLoaded] = useState(false); // first load only, so realtime refreshes never flash a skeleton
  const [myViewedStatusIds, setMyViewedStatusIds] = useState<Set<string>>(new Set());
  const [statusViewerUserId, setStatusViewerUserId] = useState<string | null>(null);
  const [statusViewerIndex, setStatusViewerIndex] = useState(0);
  const [uploadingStatus, setUploadingStatus] = useState(false);
  const [photoEditorFile, setPhotoEditorFile] = useState<File | null>(null);
  const [photoEditorTarget, setPhotoEditorTarget] = useState<"status" | "chat" | null>(null);
  const [photoEditorPreviewUrl, setPhotoEditorPreviewUrl] = useState<string | null>(null);
  const [photoEditorFilterId, setPhotoEditorFilterId] = useState("normal");
  const [photoEditorBusy, setPhotoEditorBusy] = useState(false);
  const [showTextStatusComposer, setShowTextStatusComposer] = useState(false);
  const [textStatusDraft, setTextStatusDraft] = useState("");
  const [textStatusColor, setTextStatusColor] = useState(STATUS_COLORS[0]);
  const [showMusicPicker, setShowMusicPicker] = useState(false);
  const [pendingMusic, setPendingMusic] = useState<(MusicTrack & { startSec: number; clipDurationSec: number }) | null>(null);
  const statusMusicAudioRef = useRef<HTMLAudioElement | null>(null);
  const statusFileInputRef = useRef<HTMLInputElement>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [myLikedStatusIds, setMyLikedStatusIds] = useState<Set<string>>(new Set());
  const [myStatusViewCounts, setMyStatusViewCounts] = useState<Record<string, number>>({});
  const [statusProgress, setStatusProgress] = useState(0);
  const [statusPaused, setStatusPaused] = useState(false);
  const statusPausedRef = useRef(false);
  const statusDurationRef = useRef(STATUS_DURATION_MS);
  const statusElapsedRef = useRef(0);
  const statusFrameStartRef = useRef(0);
  const statusRafRef = useRef<number | null>(null);
  const [showStatusReplyInput, setShowStatusReplyInput] = useState(false);
  const [statusReplyText, setStatusReplyText] = useState("");
  const [sendingStatusReply, setSendingStatusReply] = useState(false);
  const [statusViewersOpen, setStatusViewersOpen] = useState(false);
  // Viewers are cached per status so re-opening the list is instant (no "Loading…" flash)
  const [statusViewersByStatus, setStatusViewersByStatus] = useState<Record<string, StatusViewer[]>>({});
  const [statusViewersLoading, setStatusViewersLoading] = useState(false);
  const statusViewersSwipeStartRef = useRef<number | null>(null);
  const statusViewersSwipeFiredRef = useRef(false);
  const [pendingMentions, setPendingMentions] = useState<Profile[]>([]);
  const [showMentionPicker, setShowMentionPicker] = useState(false);
  const [mentionSearch, setMentionSearch] = useState("");
  const [mentionSearchResults, setMentionSearchResults] = useState<Profile[]>([]);
  const [mentionSearchLoading, setMentionSearchLoading] = useState(false);
  const statusVideoRef = useRef<HTMLVideoElement>(null);
  const [statusVideoMuted, setStatusVideoMuted] = useState(true);
  const [statusDragY, setStatusDragY] = useState(0);
  const statusDragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [statusClosing, setStatusClosing] = useState(false);
  const [statusEntering, setStatusEntering] = useState(false);
  const [statusHeartBurst, setStatusHeartBurst] = useState(false);
  const statusLastTapRef = useRef(0);
  const [statusMediaLoading, setStatusMediaLoading] = useState(false);

  const [callStatus, setCallStatus] = useState<CallStatus>("idle");
  const [callPeer, setCallPeer] = useState<Profile | null>(null);
  const [incomingOffer, setIncomingOffer] = useState<RTCSessionDescriptionInit | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [callSeconds, setCallSeconds] = useState(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const callTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [contactMuted, setContactMuted] = useState(false);
  const [contactBlocked, setContactBlocked] = useState(false);

  const [activeStatusOn, setActiveStatusOn] = useState(true);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(ACTIVE_STATUS_STORAGE_KEY);
      if (stored === "off") setActiveStatusOn(false);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_STATUS_STORAGE_KEY, activeStatusOn ? "on" : "off");
    } catch {}
  }, [activeStatusOn]);

  function toggleActiveStatus() {
    setActiveStatusOn((v) => !v);
  }

  const active = useMemo(
    () => conversations.find((c) => c.id === activeId),
    [conversations, activeId]
  );

  useEffect(() => {
    if (!activeId) return;
    const loadPinned = async () => {
      const { data } = await supabase
        .from('message_pins')
        .select('message_id')
        .eq('conversation_id', activeId)
        .eq('user_id', myProfile.id);
      setPinnedMessages(new Set(data?.map(d => d.message_id) || []));
    };
    loadPinned();
  }, [activeId, myProfile.id, supabase]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user?.email) setMyEmail(data.user.email);
    });
  }, [supabase]);

  // ---- Push permission ----
  // No custom card: the native OS/browser permission popup is shown directly.
  // Browsers/iOS only allow that popup from a real user gesture, so we ask on
  // the user's FIRST tap anywhere in the app. If permission is already
  // granted we just (re)subscribe silently.
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;

    const setupPush = async () => {
      try {
        await subscribeToPush(myProfile.id);
      } catch (e: any) {
        console.warn("[push] subscribeToPush failed", e);
        setErrorMsg(`Notifications setup failed: ${e?.message || "unknown error"}`);
        return;
      }
      // Diagnostic: confirm the browser really has a push subscription.
      try {
        if (!("serviceWorker" in navigator)) { setErrorMsg("Notifications: service worker not supported here."); return; }
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) { setErrorMsg("Notifications: service worker not registered (is /sw.js present?)."); return; }
        const sub = await reg.pushManager.getSubscription();
        if (!sub) setErrorMsg("Notifications: push subscription was not created (check VAPID public key).");
      } catch (e) {
        console.warn("[push] verify failed", e);
      }
    };

    if (Notification.permission === "granted") {
      setupPush();
      return;
    }
    if (Notification.permission === "denied") return;

    const ask = async () => {
      window.removeEventListener("click", ask);
      window.removeEventListener("touchend", ask);
      try {
        const result = await Notification.requestPermission();
        if (result === "granted") await setupPush();
      } catch (e) {
        console.warn("[push] requestPermission failed", e);
      }
    };
    window.addEventListener("click", ask);
    window.addEventListener("touchend", ask);
    return () => {
      window.removeEventListener("click", ask);
      window.removeEventListener("touchend", ask);
    };
  }, [myProfile.id]);

  const loadConversations = useCallback(async () => {
    const { data: participantRows } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", myProfile.id);
    const convoIds = (participantRows ?? []).map((r) => r.conversation_id);
    if (convoIds.length === 0) { setConversations([]); setLoadingConvos(false); return; }

    const { data: convos } = await supabase.from("conversations").select("id, is_group, name").in("id", convoIds);
    const { data: otherParticipants } = await supabase.from("conversation_participants").select("conversation_id, user_id, profiles(*)").in("conversation_id", convoIds).neq("user_id", myProfile.id);
    const { data: lastMessages } = await supabase.from("messages").select("conversation_id, content, message_type, created_at, is_deleted").in("conversation_id", convoIds).order("created_at", { ascending: false });
    const { data: unreadRows } = await supabase.from("messages").select("id, conversation_id").in("conversation_id", convoIds).neq("sender_id", myProfile.id).is("read_at", null);

    const unreadCounts: Record<string, number> = {};
    (unreadRows ?? []).forEach((m: any) => { unreadCounts[m.conversation_id] = (unreadCounts[m.conversation_id] || 0) + 1; });

    const previewFor = (m: any) => {
      if (!m) return "Say hello 👋";
      if (m.is_deleted) return "This message was deleted";
      if (m.message_type === "image") return "📷 Photo";
      if (m.message_type === "voice") return "🎤 Voice message";
      const statusReply = decodeStatusReply(m.content);
      if (statusReply) return `↩️ Replied to status: ${statusReply.text}`;
      if (decodeStatusMention(m.content)) return "@ Mentioned you in a status";
      return m.content;
    };

    const rows = (convos ?? []).map((c) => {
      const other = (otherParticipants ?? []).find((p) => p.conversation_id === c.id);
      const last = (lastMessages ?? []).find((m) => m.conversation_id === c.id);
      return { id: c.id, is_group: c.is_group, name: c.name, otherProfile: other?.profiles ?? null, lastMessage: previewFor(last), lastAt: last?.created_at ?? "", unreadCount: unreadCounts[c.id] ?? 0 };
    });

    rows.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
    setConversations(rows as any);
    setLoadingConvos(false);
  }, [myProfile.id, supabase]);

  useEffect(() => { loadConversations(); }, [loadConversations]);

  async function deleteConversation(convoId: string) {
    setChatSwipeState(null);
    messagesCacheRef.current.delete(convoId);
    // Remove only my own membership row — hides the chat from my list without
    // deleting it for the other participant(s).
    setConversations(prev => prev.filter(c => c.id !== convoId));
    if (activeId === convoId) setActiveId(null);
    const { data, error } = await supabase
      .from("conversation_participants")
      .delete()
      .eq("conversation_id", convoId)
      .eq("user_id", myProfile.id)
      .select();
    // Some Supabase RLS setups return no error but also delete 0 rows when the
    // DELETE policy is missing — that silently "un-deletes" the chat on the
    // next refresh. Treat "nothing actually removed" as a failure too.
    if (error || !data || data.length === 0) {
      setErrorMsg("Could not delete chat. Please try again.");
      loadConversations();
    }
  }

  const [deleteChatTarget, setDeleteChatTarget] = useState<{ id: string; name: string } | null>(null);
  function confirmDeleteConversation(convoId: string, name: string) {
    setChatSwipeState(null);
    setDeleteChatTarget({ id: convoId, name });
  }

  function onChatRowTouchStart(e: React.TouchEvent, convoId: string) {
    chatSwipeStartRef.current = { id: convoId, x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onChatRowTouchMove(e: React.TouchEvent, convoId: string) {
    const start = chatSwipeStartRef.current;
    if (!start || start.id !== convoId) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    if (Math.abs(dy) > Math.abs(dx)) return;
    const clamped = Math.max(-CHAT_SWIPE_MAX, Math.min(dx, 0));
    setChatSwipeState({ id: convoId, dx: clamped });
  }
  function onChatRowTouchEnd(convoId: string) {
    chatSwipeStartRef.current = null;
    setChatSwipeState(prev => (prev && prev.id === convoId && Math.abs(prev.dx) > CHAT_SWIPE_MAX / 2 ? prev : null));
  }


  useEffect(() => {
    const interval = setInterval(() => {
      if (!realtimeConnectedRef.current) loadConversations();
    }, 4000);
    return () => clearInterval(interval);
  }, [loadConversations]);

  const fetchNews = useCallback(async () => {
    setLoadingNews(true);
    const { data, error } = await supabase
      .from("news_articles")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      console.error("Failed to fetch news:", error.message);
      setLoadingNews(false);
      return;
    }

    const next = (data ?? []) as NewsArticle[];
    setNewsArticles(next);
    writeNewsCache(next);
    next.slice(0, 8).forEach((a) => warmMedia(a.image_url));
    setLoadingNews(false);
  }, [supabase]);

  // Show the last known news instantly, then refresh quietly in the background.
  useEffect(() => {
    const cached = readNewsCache();
    if (cached && cached.length > 0) { setNewsArticles(cached); setLoadingNews(false); }
  }, []);

  useEffect(() => { fetchNews(); }, [fetchNews]);

  const handlePublish = useCallback(async () => {
    setPublishError("");
    if (!publishTitle.trim() || !publishBody.trim()) {
      setPublishError("Title aur body dono zaroori hain.");
      return;
    }
    setPublishing(true);
    try {
      const isEditing = !!editingArticleId;
      const res = await fetch(isEditing ? `/api/publish/${editingArticleId}` : "/api/publish", {
        method: isEditing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: publishTitle,
          body: publishBody,
          category: publishCategory,
          image_url: publishImageUrl || undefined,
          is_featured: publishFeatured,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setPublishError(json.error || "Publish nahi ho paya.");
        return;
      }
      setPublishTitle("");
      setPublishBody("");
      setPublishImageUrl("");
      setPublishFeatured(true);
      setEditingArticleId(null);
      setShowPublishModal(false);
      if (activeArticle && isEditing) {
        setActiveArticle({ ...activeArticle, title: publishTitle, body: [publishBody], category: publishCategory, image_url: publishImageUrl || null, is_featured: publishFeatured });
      }
      await fetchNews();
    } catch {
      setPublishError("Network error — dubara try karo.");
    } finally {
      setPublishing(false);
    }
  }, [publishTitle, publishBody, publishCategory, publishImageUrl, publishFeatured, editingArticleId, activeArticle, fetchNews]);

  async function handlePublishImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) {
      setPublishError("Image is too large. Maximum size is 8 MB.");
      return;
    }
    setUploadingPublishImage(true);
    setPublishError("");
    const ext = file.name.split(".").pop() ?? "jpg";
    const path = `${myProfile?.id || "anon"}-${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from(NEWS_MEDIA_BUCKET)
      .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type || undefined });
    if (uploadError) {
      setUploadingPublishImage(false);
      setPublishError("Image upload nahi ho paya. Dubara try karo.");
      return;
    }
    const { data: publicUrlData } = supabase.storage.from(NEWS_MEDIA_BUCKET).getPublicUrl(path);
    setPublishImageUrl(publicUrlData.publicUrl);
    setUploadingPublishImage(false);
  }

  const openEditArticle = useCallback((article: NewsArticle) => {
    setEditingArticleId(article.id);
    setPublishTitle(article.title);
    setPublishBody(article.body?.[0] || "");
    setPublishCategory(article.category);
    setPublishImageUrl(article.image_url || "");
    setPublishFeatured(article.is_featured);
    setPublishError("");
    setShowPublishModal(true);
  }, []);

  const handleDeleteArticle = useCallback(async (id: string) => {
    setDeletingArticle(true);
    try {
      const res = await fetch(`/api/publish/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        setPublishError(json.error || "Delete nahi ho paya.");
        return;
      }
      setConfirmDeleteId(null);
      setActiveArticle(null);
      await fetchNews();
    } catch {
      setPublishError("Network error — dubara try karo.");
    } finally {
      setDeletingArticle(false);
    }
  }, [fetchNews]);

  const openArticle = useCallback((article: NewsArticle) => {
    setActiveArticle(article);
    setReaderProgress(0);
  }, []);

  const closeArticle = useCallback(() => {
    setActiveArticle(null);
    setReaderProgress(0);
  }, []);

  const handleReaderScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const max = el.scrollHeight - el.clientHeight;
    const pct = max > 0 ? (el.scrollTop / max) * 100 : 0;
    setReaderProgress(Math.min(100, Math.max(0, pct)));
  }, []);

  const loadNotifications = useCallback(async () => {
    const { data } = await supabase
      .from("connection_requests")
      .select("*, from_profile:profiles!connection_requests_from_user_id_fkey(*)")
      .eq("to_user_id", myProfile.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    setNotifications((data ?? []) as any);
    const { data: appData } = await supabase
      .from("app_notifications")
      .select("*, actor_profile:profiles!app_notifications_actor_id_fkey(*)")
      .eq("user_id", myProfile.id)
      .neq("type", "message") // chat messages only get a push, never a bell entry
      .order("created_at", { ascending: false })
      .limit(30);
    if (!dismissedAppIdsRef.current) dismissedAppIdsRef.current = readDismissedAppIds(myProfile.id);
    const hidden = dismissedAppIdsRef.current;
    setAppNotifications(((appData ?? []) as any[]).filter((n) => n.type !== "message" && !hidden.has(n.id)) as any);
  }, [myProfile.id, supabase]);

  // Central helper: writes an in-app notification row (so it shows up in the
  // bell/dropdown) AND fires the browser push notification. Every event that
  // should notify someone (new message, verification, status mention/like,
  // status reply, connection requests) should go through this instead of
  // calling sendPushNotification directly, so the bell always stays in sync.
  const notifyUser = useCallback(
    async (opts: { userId?: string | null; type: AppNotification["type"]; title: string; body: string; url?: string; chatId?: string | null; skipAppPush?: boolean }) => {
      if (!opts.userId || opts.userId === myProfile.id) return;
      // New chat messages are push-only: they must not be stored in the
      // in-app notifications tab (the chat list already shows unread counts).
      if (opts.type !== "message") {
        await supabase.from("app_notifications").insert({
          user_id: opts.userId,
          type: opts.type,
          title: opts.title,
          body: opts.body,
          actor_id: myProfile.id,
        });
      }
      sendPushNotification({ userId: opts.userId, title: opts.title, body: opts.body, url: opts.url || "/" });
      // Mobile-app recipients are reached through the Supabase Edge Function (FCM / Expo tokens);
      // /api/send-push above only covers browser (web-push) subscriptions.
      if (!opts.skipAppPush) {
        supabase.functions
          .invoke("send-push", {
            body: {
              userId: opts.userId,
              title: opts.title,
              body: opts.body,
              data: opts.chatId ? { screen: "chat", chatId: opts.chatId } : { screen: "notifications" },
            },
          })
          .catch(() => {});
      }
    },
    [supabase, myProfile.id]
  );

  useEffect(() => { loadNotifications(); }, [loadNotifications]);
  useEffect(() => { loadSuggestedProfiles(); }, [myProfile.id]); // preload in the background
  useEffect(() => {
    if (mobileTab === "search" && !suggestedLoaded) loadSuggestedProfiles();
  }, [mobileTab]);
  useEffect(() => {
    const interval = setInterval(() => { loadNotifications(); }, 4000);
    return () => clearInterval(interval);
  }, [loadNotifications]);

  useEffect(() => {
    const channel = supabase
      .channel("connection-requests-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "connection_requests", filter: `to_user_id=eq.${myProfile.id}` }, () => {
        loadNotifications();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [myProfile.id, supabase, loadNotifications]);

  useEffect(() => {
    const channel = supabase
      .channel("app-notifications-realtime")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "app_notifications", filter: `user_id=eq.${myProfile.id}` }, () => {
        loadNotifications();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [myProfile.id, supabase, loadNotifications]);

  useEffect(() => {
    const channel = supabase
      .channel("my-new-conversation-participant")
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "conversation_participants",
        filter: `user_id=eq.${myProfile.id}`,
      }, () => { loadConversations(); })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [myProfile.id, supabase, loadConversations]);

  async function acceptRequest(req: ConnectionRequest) {
    await supabase.from("connection_requests").update({ status: "accepted" }).eq("id", req.id);
    saveProfileCache(req.from_user_id, { status: "connected" });
    const { data: existing } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", myProfile.id);
    const myConvoIds = (existing ?? []).map((r: any) => r.conversation_id);
    let convoId: string | null = null;
    if (myConvoIds.length > 0) {
      const { data: shared } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", req.from_user_id).in("conversation_id", myConvoIds);
      if (shared && shared.length > 0) convoId = shared[0].conversation_id;
    }
    if (!convoId) {
      const { data: convo } = await supabase.from("conversations").insert({ is_group: false, created_by: myProfile.id }).select().single();
      if (!convo) { loadNotifications(); setShowNotifications(false); return; }
      convoId = convo.id;
      await supabase.from("conversation_participants").insert([
        { conversation_id: convoId, user_id: myProfile.id },
        { conversation_id: convoId, user_id: req.from_user_id },
      ]);
    }
    notifyUser({ userId: req.from_user_id, type: "request_accepted", title: myProfile.display_name, body: `${myProfile.display_name} accepted your connect request!` });
    await loadConversations();
    setActiveId(convoId);
    setMobileTab("chats");
    loadNotifications();
    setShowNotifications(false);
  }

  async function declineRequest(req: ConnectionRequest) {
    await supabase.from("connection_requests").update({ status: "declined" }).eq("id", req.id);
    notifyUser({ userId: req.from_user_id, type: "request_declined", title: myProfile.display_name, body: `${myProfile.display_name} declined your connect request` });
    loadNotifications();
  }

  // Dismiss a single notification: connection-request rows are only hidden
  // locally (the underlying request itself is untouched — the person can
  // still Accept/Decline it from elsewhere), while app_notifications rows
  // (message/verified/status like/mention/reply/accepted/declined) are
  // actually deleted so older notifications don't keep piling up.
  function dismissRequestNotification(id: string) {
    setDismissedRequestIds((prev) => new Set(prev).add(id));
  }
  async function dismissAppNotification(id: string) {
    if (!dismissedAppIdsRef.current) dismissedAppIdsRef.current = readDismissedAppIds(myProfile.id);
    dismissedAppIdsRef.current.add(id);
    writeDismissedAppIds(myProfile.id, dismissedAppIdsRef.current);
    setAppNotifications((prev) => prev.filter((n) => n.id !== id));
    // also remove it from the database (best effort)
    await supabase.from("app_notifications").delete().eq("id", id);
  }

  useEffect(() => {
    const channel = supabase.channel("global-messages")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
        const msg = payload.new as Message;
        if (msg.sender_id !== myProfile.id) loadConversations();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages" }, (payload) => {
        loadConversations();
        const updated = payload.new as Message;
        setMessages(prev => prev.map(m => m.id === updated.id ? updated : m));
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [myProfile.id, supabase, loadConversations]);

  const presenceChannelRef = useRef<any>(null);
  const presenceSubscribedRef = useRef(false);
  // Always-fresh copy of the toggle: the subscribe() callback below outlives renders, so reading the
  // state directly there would use a stale value (and re-announce us as online after a reconnect
  // even when Active Status was switched off).
  const activeStatusOnRef = useRef(activeStatusOn);
  activeStatusOnRef.current = activeStatusOn;

  useEffect(() => {
    const channel = supabase.channel("presence:online", { config: { presence: { key: myProfile.id } } });
    presenceChannelRef.current = channel;
    const announce = () => {
      if (!presenceSubscribedRef.current || !activeStatusOnRef.current) return;
      channel.track({ online_at: new Date().toISOString() });
    };
    channel.on("presence", { event: "sync" }, () => {
      const state = channel.presenceState();
      setPresenceIds(new Set(Object.keys(state)));
    }).subscribe(async (status: string) => {
      if (status === "SUBSCRIBED") {
        presenceSubscribedRef.current = true;
        // Runs again after every automatic reconnect (phone sleep, wifi change…) → re-announce.
        announce();
      } else {
        presenceSubscribedRef.current = false;
      }
    });
    // Coming back to the tab / network: make sure we are announced again.
    const onWake = () => { if (document.visibilityState === "visible") announce(); };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("focus", onWake);
      presenceSubscribedRef.current = false;
      supabase.removeChannel(channel);
      presenceChannelRef.current = null;
    };
    // Intentionally NOT depending on activeStatusOn — toggling it should track/untrack on
    // the existing channel (see effect below), not tear down and recreate the channel,
    // which caused a race where other users kept seeing us as online after turning it off.
  }, [myProfile.id, supabase]);

  useEffect(() => {
    const channel = presenceChannelRef.current;
    if (!channel || !presenceSubscribedRef.current) return;
    if (activeStatusOn) {
      channel.track({ online_at: new Date().toISOString() });
    } else {
      channel.untrack();
    }
  }, [activeStatusOn]);

  // Heartbeat fallback: anyone whose last_seen is < 45s old counts as active (covers the mobile app).
  // Also keeps the "Last seen …" text in the open chat fresh instead of frozen at open time.
  useEffect(() => {
    const ids = Array.from(
      new Set(
        [...conversations.map((c) => c.otherProfile?.id), active?.otherProfile?.id].filter(
          (id): id is string => !!id && id !== myProfile.id
        )
      )
    );
    if (ids.length === 0) { setRecentSeenIds(new Set()); return; }
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const { data } = await supabase.from("profiles").select("id, last_seen").in("id", ids);
      if (cancelled || !data) return;
      const now = Date.now();
      const fresh = new Set<string>();
      for (const row of data as { id: string; last_seen?: string }[]) {
        if (row.last_seen && now - new Date(row.last_seen).getTime() < 45000) fresh.add(row.id);
      }
      setRecentSeenIds((prev) => {
        if (prev.size === fresh.size && Array.from(fresh).every((id) => prev.has(id))) return prev;
        return fresh;
      });
      const openId = active?.otherProfile?.id;
      const openRow = openId ? (data as { id: string; last_seen?: string }[]).find((r) => r.id === openId) : undefined;
      if (openRow?.last_seen) {
        setOtherProfileFresh((prev) => (prev && prev.id === openRow.id && prev.last_seen !== openRow.last_seen ? { ...prev, last_seen: openRow.last_seen } : prev));
      }
    };
    refresh();
    const interval = setInterval(refresh, 15000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [conversations, active?.otherProfile?.id, myProfile.id, supabase]);

  useEffect(() => {
    if (!activeStatusOn) return;
    const update = () => { supabase.from("profiles").update({ last_seen: new Date().toISOString() }).eq("id", myProfile.id).then(() => {}); };
    update();
    const interval = setInterval(update, 20000);
    return () => clearInterval(interval);
  }, [myProfile.id, supabase, activeStatusOn]);

  // Time management (Settings): counts time the app is open, per day, on this device.
  useUsageTracker(myProfile.id, (minutes) => setTimeLimitPopup(minutes));

  // Chat theme (wallpaper + bubble colours), saved per user on this device.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(CHAT_THEME_STORAGE_PREFIX + myProfile.id);
      if (saved) setChatThemeId(chatThemeById(saved).id);
    } catch {}
  }, [myProfile.id]);
  function changeChatTheme(id: string) {
    setChatThemeId(id);
    try { localStorage.setItem(CHAT_THEME_STORAGE_PREFIX + myProfile.id, id); } catch {}
  }
  const chatTheme = chatThemeById(chatThemeId);
  const themedChat = chatTheme.id !== "default";

  useEffect(() => {
    const otherId = active?.otherProfile?.id;
    if (!otherId) { setOtherProfileFresh(null); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("profiles").select("*").eq("id", otherId).single();
      if (!cancelled) setOtherProfileFresh(data ?? null);
    })();
    return () => { cancelled = true; };
  }, [active?.otherProfile?.id, supabase]);

  const cancelRecordingRef = useRef<() => void>(() => {});

  function cancelRecording() {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") { recorder.onstop = null; recorder.stop(); }
    recordingStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordingStreamRef.current = null; mediaRecorderRef.current = null; audioChunksRef.current = [];
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = null; setRecording(false); setRecordingPaused(false); setRecordingSeconds(0); setRecordingDuration(0);
  }

  function pauseRecording() {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    recorder.pause();
    setRecordingPaused(true);
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
  }

  function resumeRecording() {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== "paused") return;
    recorder.resume();
    setRecordingPaused(false);
    recordingTimerRef.current = setInterval(() => {
      setRecordingSeconds(prev => prev + 1);
      setRecordingDuration(prev => prev + 1);
    }, 1000);
  }

  useEffect(() => {
    cancelRecordingRef.current = cancelRecording;
  });

  const searchMessagesInChat = async (query: string) => {
    setSearchQuery(query);
    if (!activeId || query.length < 2) {
      setSearchResultsMessages([]);
      return;
    }
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', activeId)
      .ilike('content', `%${query}%`)
      .order('created_at', { ascending: false })
      .limit(20);
    setSearchResultsMessages(data || []);
  };

  const togglePinMessage = async (messageId: string) => {
    const isPinned = pinnedMessages.has(messageId);
    if (isPinned) {
      await supabase.from('message_pins').delete()
        .eq('message_id', messageId)
        .eq('conversation_id', activeId)
        .eq('user_id', myProfile.id);
      setPinnedMessages(prev => {
        const newSet = new Set(prev);
        newSet.delete(messageId);
        return newSet;
      });
    } else {
      await supabase.from('message_pins').insert({
        message_id: messageId,
        conversation_id: activeId,
        user_id: myProfile.id
      });
      setPinnedMessages(prev => new Set(prev).add(messageId));
    }
  };

  const startEditMessage = (message: Message) => {
    if (message.sender_id !== myProfile.id) return;
    const timeSince = Date.now() - new Date(message.created_at).getTime();
    if (timeSince > EDIT_TIMEOUT_MS) {
      setErrorMsg("You can only edit messages within 5 minutes");
      return;
    }
    setEditingMessage(message);
    setEditContent(message.content);
  };

  const saveEditMessage = async () => {
    if (!editingMessage || !editContent.trim()) return;
    const { error } = await supabase
      .from('messages')
      .update({ 
        content: editContent.trim(), 
        edited_at: new Date().toISOString() 
      })
      .eq('id', editingMessage.id)
      .eq('sender_id', myProfile.id);
    
    if (error) {
      setErrorMsg("Failed to edit message");
      return;
    }
    setEditingMessage(null);
    setEditContent("");
    setMessages(prev => prev.map(m => 
      m.id === editingMessage.id 
        ? { ...m, content: editContent.trim(), edited_at: new Date().toISOString() }
        : m
    ));
  };

  const deleteMessage = async (messageId: string, forEveryone: boolean) => {
    const message = messages.find(m => m.id === messageId);
    if (!message) return;

    if (forEveryone) {
      if (message.sender_id !== myProfile.id) {
        setErrorMsg("You can only delete your own messages");
        return;
      }
      await supabase
        .from('messages')
        .update({ is_deleted: true, deleted_at: new Date().toISOString() })
        .eq('id', messageId);
    } else {
      await supabase
        .from('message_deletions')
        .insert({
          message_id: messageId,
          user_id: myProfile.id,
          deleted_at: new Date().toISOString()
        });
    }
    
    if (forEveryone) {
      setMessages(prev => prev.map(m =>
        m.id === messageId
          ? { ...m, is_deleted: true, deleted_at: new Date().toISOString() }
          : m
      ));
    } else {
      // Delete just for me — hide it locally without touching the row for others.
      setMessages(prev => prev.filter(m => m.id !== messageId));
    }
  };

  const forwardMessage = async (targetConversationId: string) => {
    if (!forwardingMessage) return;
    const { error } = await supabase.from('messages').insert({
      conversation_id: targetConversationId,
      sender_id: myProfile.id,
      content: forwardingMessage.content,
      message_type: forwardingMessage.message_type,
      media_url: forwardingMessage.media_url,
      is_forwarded: true,
      original_message_id: forwardingMessage.id
    });
    if (error) {
      setErrorMsg("Failed to forward message");
      return;
    }
    setShowForwardModal(false);
    setForwardingMessage(null);
    loadConversations();
  };

  // Messages the user deleted "for me" only exist as hidden locally; the server still returns them,
  // so every server load must drop them again (otherwise they pop back on refresh / sync).
  async function dropMessagesDeletedForMe(rows: Message[]): Promise<Message[]> {
    if (rows.length === 0) return rows;
    const { data } = await supabase
      .from("message_deletions")
      .select("message_id")
      .eq("user_id", myProfile.id)
      .in("message_id", rows.map((m) => m.id));
    if (!data || data.length === 0) return rows;
    const hidden = new Set((data as { message_id: string }[]).map((d) => d.message_id));
    return rows.filter((m) => !hidden.has(m.id));
  }

  useEffect(() => {
    if (!activeId) { setMessagesLoadedFor(null); return; }
    let cancelled = false;
    const cached = messagesCacheRef.current.get(activeId);
    setReplyingTo(null);
    setPeerTyping(false);
    if (cached) {
      // Loaded before: show it instantly and refresh quietly in the background.
      setMessages(cached.messages);
      setHasMore(cached.hasMore);
      setReactionsByMsg(cached.reactions);
      setMessagesLoadedFor(activeId);
      const last = cached.messages[cached.messages.length - 1];
      lastMessageCreatedAtRef.current = last?.created_at ?? null;
      lastMessageIdRef.current = last?.id ?? null;
    } else {
      setMessagesLoadedFor(null);
      setMessages([]); setHasMore(true); setReactionsByMsg({});
      lastMessageCreatedAtRef.current = null;
      lastMessageIdRef.current = null;
    }

    (async () => {
      const { data, error } = await supabase.from("messages").select("*").eq("conversation_id", activeId).order("created_at", { ascending: false }).limit(PAGE_SIZE);
      if (cancelled) return;
      if (cached && (error || !data)) return; // keep what we already have if the quiet refresh fails
      const rawFresh = ((data ?? []) as Message[]).slice().reverse();
      const fresh = await dropMessagesDeletedForMe(rawFresh);
      if (cancelled) return;
      const complete = rawFresh.length < PAGE_SIZE;
      if (cached) {
        setMessages((prev) => {
          const merged = mergeFreshMessages(prev, fresh, complete);
          return sameMessages(prev, merged) ? prev : merged;
        });
        if (complete) setHasMore(false);
      } else {
        setMessages(fresh);
        setMessagesLoadedFor(activeId);
        setHasMore(!complete);
      }
      if (fresh.length > 0) {
        const latest = fresh[fresh.length - 1];
        const known = lastMessageCreatedAtRef.current;
        if (!known || messageTime(latest) >= new Date(known).getTime()) {
          lastMessageCreatedAtRef.current = latest.created_at;
          lastMessageIdRef.current = latest.id;
        }
      }
      const ids = new Set(fresh.map((m) => m.id));
      if (cached) for (const m of messagesRef.current) if (!m.id.startsWith("temp-")) ids.add(m.id);
      loadReactionsFor(Array.from(ids));
    })();

    // Catch-up: realtime silently drops events while the socket is down (phone sleep, tab in background,
    // wifi switch) and does NOT replay them on reconnect → messages "vanish" until a reload. So we
    // re-pull the newest page on reconnect, when the tab wakes up, and as a slow safety sweep.
    const syncLatest = async () => {
      const { data, error } = await supabase.from("messages").select("*").eq("conversation_id", activeId).order("created_at", { ascending: false }).limit(PAGE_SIZE);
      if (cancelled || error || !data || data.length === 0) return;
      const fresh = await dropMessagesDeletedForMe((data as Message[]).slice().reverse());
      if (cancelled || fresh.length === 0) return;
      setMessages((prev) => {
        const merged = mergeFreshMessages(prev, fresh, false);
        return sameMessages(prev, merged) ? prev : merged;
      });
      const latest = fresh[fresh.length - 1];
      const known = lastMessageCreatedAtRef.current;
      if (!known || messageTime(latest) >= new Date(known).getTime()) {
        lastMessageCreatedAtRef.current = latest.created_at;
        lastMessageIdRef.current = latest.id;
      }
    };
    const onWake = () => { if (document.visibilityState === "visible") syncLatest(); };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("focus", onWake);
    const sweepInterval = setInterval(onWake, 20000);

    const channel = supabase.channel(`messages:${activeId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${activeId}` }, (payload) => {
        setPeerTyping(false);
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        const incoming = payload.new as Message;
        lastMessageCreatedAtRef.current = incoming.created_at;
        lastMessageIdRef.current = incoming.id;
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          const withoutTemp = prev.filter((m) => !(m.id.startsWith("temp-") && m.sender_id === incoming.sender_id && (m.content === incoming.content || (m.media_url && m.media_url === incoming.media_url))));
          return [...withoutTemp, incoming];
        });
        loadConversations();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${activeId}` }, (payload) => {
        const updated = payload.new as Message;
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        loadConversations();
      })
      .on("broadcast", { event: "typing" }, ({ payload }: any) => {
        if (!payload || payload.userId === myProfile.id) return;
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        if (payload.typing === false) { setPeerTyping(false); return; }
        setPeerTyping(true);
        typingTimeoutRef.current = setTimeout(() => setPeerTyping(false), TYPING_IDLE_MS);
      })
      .subscribe((status) => {
        realtimeConnectedRef.current = status === "SUBSCRIBED";
        // (Re)connected → fetch whatever arrived while we were offline.
        if (status === "SUBSCRIBED") syncLatest();
      });

    activeChannelRef.current = channel;

    const reactionsChannel = supabase.channel(`reactions:${activeId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "message_reactions" }, (payload: any) => {
        const row = (payload.new ?? payload.old) as Reaction | undefined;
        if (!row) return;
        setMessages((current) => { if (current.some((m) => m.id === row.message_id)) loadReactionsFor(current.map((m) => m.id)); return current; });
      })
      .subscribe();

    return () => {
      cancelled = true;
      realtimeConnectedRef.current = false;
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("focus", onWake);
      clearInterval(sweepInterval);
      supabase.removeChannel(channel);
      supabase.removeChannel(reactionsChannel);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      activeChannelRef.current = null;
    };
  }, [activeId, supabase, loadConversations]);

  function putChatCache(convoId: string, entry: ChatCacheEntry) {
    const cache = messagesCacheRef.current;
    cache.delete(convoId);
    cache.set(convoId, entry);
    while (cache.size > MESSAGES_CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  // Keep the open chat's cache up to date (messages, edits, reactions).
  useEffect(() => {
    if (!activeId || messagesLoadedFor !== activeId) return;
    putChatCache(activeId, {
      messages: messages.filter((m) => !m.id.startsWith("temp-")),
      hasMore,
      reactions: reactionsByMsg,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, hasMore, reactionsByMsg, activeId, messagesLoadedFor]);

  async function prefetchChat(convoId: string) {
    if (messagesCacheRef.current.has(convoId)) return;
    const { data, error } = await supabase.from("messages").select("*").eq("conversation_id", convoId).order("created_at", { ascending: false }).limit(PAGE_SIZE);
    if (error || !data) return;
    const ordered = await dropMessagesDeletedForMe((data as Message[]).slice().reverse());
    const reactions: Record<string, Reaction[]> = {};
    if (ordered.length > 0) {
      const { data: rx } = await supabase.from("message_reactions").select("*").in("message_id", ordered.map((m) => m.id));
      (rx ?? []).forEach((r: Reaction) => { reactions[r.message_id] = [...(reactions[r.message_id] ?? []), r]; });
    }
    if (messagesCacheRef.current.has(convoId)) return; // opened in the meantime
    putChatCache(convoId, { messages: ordered, hasMore: data.length === PAGE_SIZE, reactions });
  }

  // Right after the app opens: quietly load the most recent chats (and avatars) so opening one never waits.
  const chatPrefetchStartedRef = useRef(false);
  useEffect(() => {
    if (loadingConvos || conversations.length === 0 || chatPrefetchStartedRef.current) return;
    chatPrefetchStartedRef.current = true;
    conversations.forEach((c) => warmMedia(c.otherProfile?.avatar_url));
    runWhenIdle(async () => {
      const ids = conversations.slice(0, PREFETCH_CHAT_COUNT).map((c) => c.id);
      for (let i = 0; i < ids.length; i += 2) {
        await Promise.all(ids.slice(i, i + 2).map((id) => prefetchChat(id)));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingConvos, conversations]);

  useEffect(() => {
    if (!activeId) return;
    const poll = async () => {
      if (realtimeConnectedRef.current) return;
      const since = lastMessageCreatedAtRef.current;
      let query = supabase.from("messages").select("*").eq("conversation_id", activeId).order("created_at", { ascending: true });
      if (since) {
        query = query.gt("created_at", since);
      } else {
        return;
      }
      const { data } = await query;
      if (!data || data.length === 0) return;
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const newMsgs = data.filter((m: Message) => !existingIds.has(m.id));
        if (newMsgs.length === 0) return prev;
        const withoutTemps = prev.filter((m) => {
          if (!m.id.startsWith("temp-")) return true;
          return !newMsgs.some(
            (nm: Message) => nm.sender_id === m.sender_id && (nm.content === m.content || (nm.media_url && nm.media_url === m.media_url))
          );
        });
        return [...withoutTemps, ...newMsgs];
      });
      const latest = data[data.length - 1];
      lastMessageCreatedAtRef.current = latest.created_at;
      lastMessageIdRef.current = latest.id;
    };
    const interval = setInterval(poll, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [activeId, supabase]);

  async function loadReactionsFor(messageIds: string[]) {
    if (messageIds.length === 0) return;
    const { data } = await supabase.from("message_reactions").select("*").in("message_id", messageIds);
    const grouped: Record<string, Reaction[]> = {};
    (data ?? []).forEach((r: Reaction) => { grouped[r.message_id] = [...(grouped[r.message_id] ?? []), r]; });
    setReactionsByMsg(grouped);
  }

  async function toggleReaction(messageId: string, emoji: string) {
    setReactionPickerFor(null);
    const existing = reactionsByMsg[messageId]?.find((r) => r.user_id === myProfile.id && r.emoji === emoji);
    if (existing) {
      await supabase.from("message_reactions").delete().eq("message_id", messageId).eq("user_id", myProfile.id).eq("emoji", emoji);
    } else {
      await supabase.from("message_reactions").insert({ message_id: messageId, user_id: myProfile.id, emoji });
      const targetMsg = messages.find((m) => m.id === messageId);
      if (targetMsg && targetMsg.sender_id !== myProfile.id) {
        sendPushNotification({ userId: targetMsg.sender_id, title: myProfile.display_name, body: `${emoji} reacted to your message`, url: "/" });
      }
    }
    loadReactionsFor(messages.map((m) => m.id));
  }

  const isInitialLoadRef = useRef(true);

  // Reset the jump-to-latest state and initial-load flag whenever the open conversation changes.
  useEffect(() => {
    setShowScrollToBottom(false);
    setNewMessagesCount(0);
    prevMessagesInfoRef.current = { lastId: "", len: 0 };
    isInitialLoadRef.current = true;
  }, [activeId]);

  useEffect(() => {
    if (isPrependingRef.current) { isPrependingRef.current = false; return; }
    const el = scrollRef.current;
    if (!el) return;

    const prevInfo = prevMessagesInfoRef.current;
    const lastMsg = messages[messages.length - 1];
    prevMessagesInfoRef.current = { lastId: lastMsg?.id ?? "", len: messages.length };
    if (!lastMsg) return;

    if (isInitialLoadRef.current) {
      // First paint of this conversation: jump straight to the latest message, no button, no badge.
      isInitialLoadRef.current = false;
      el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
      setNewMessagesCount(0);
      setShowScrollToBottom(false);
      return;
    }

    const isNewMessage = lastMsg.id !== prevInfo.lastId;
    if (!isNewMessage) return;

    const isMine = lastMsg.sender_id === myProfile.id;
    const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 150;

    if (isMine || isNearBottom) {
      // My own message, or the person is already at the bottom — snap to the latest, WhatsApp-style.
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      setNewMessagesCount(0);
      setShowScrollToBottom(false);
    } else {
      // Scrolled up reading old chat — don't yank them down, just surface the jump-to-latest pill.
      setNewMessagesCount((n) => n + 1);
      setShowScrollToBottom(true);
    }
  }, [messages, myProfile.id]);

  const scrollToLatest = useCallback((smooth: boolean = true) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setNewMessagesCount(0);
    setShowScrollToBottom(false);
  }, []);

  useEffect(() => {
    if (!peerTyping) return;
    const el = scrollRef.current;
    if (!el) return;
    const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
    if (isNearBottom) {
      setTimeout(() => {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      }, 50);
    }
  }, [peerTyping]);

  async function loadMoreMessages() {
    if (!activeId || loadingMore || !hasMore || messages.length === 0) return;
    const container = scrollRef.current;
    const prevHeight = container?.scrollHeight ?? 0; // measured before the skeleton bubbles are inserted
    setLoadingMore(true);
    const oldest = messages[0];
    const { data } = await supabase.from("messages").select("*").eq("conversation_id", activeId).lt("created_at", oldest.created_at).order("created_at", { ascending: false }).limit(PAGE_SIZE);
    const olderRaw = ((data ?? []) as Message[]).slice().reverse();
    if (olderRaw.length < PAGE_SIZE) setHasMore(false);
    const older = await dropMessagesDeletedForMe(olderRaw);
    if (older.length > 0) {
      isPrependingRef.current = true;
      setMessages((prev) => [...older, ...prev]);
      loadReactionsFor(older.map((m) => m.id));
      requestAnimationFrame(() => { if (container) container.scrollTop = container.scrollHeight - prevHeight; });
    }
    setLoadingMore(false);
  }

  function handleMessagesScroll() {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop < 60) loadMoreMessages();
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 80) {
      if (showScrollToBottom) setShowScrollToBottom(false);
      if (newMessagesCount) setNewMessagesCount(0);
    } else if (distanceFromBottom > 200) {
      if (!showScrollToBottom) setShowScrollToBottom(true);
    }
  }

  useEffect(() => {
    if (!activeId) return;
    const unreadIds = messages.filter((m) => m.sender_id !== myProfile.id && !m.read_at && !m.id.startsWith("temp-")).map((m) => m.id);
    if (unreadIds.length === 0) return;
    supabase.from("messages").update({ read_at: new Date().toISOString() }).in("id", unreadIds).then(() => loadConversations());
  }, [messages, activeId, myProfile.id, supabase, loadConversations]);

  useEffect(() => { setShowContactInfo(false); }, [activeId]);

  useEffect(() => {
    if (recording) cancelRecordingRef.current();
  }, [activeId]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    if (callStatus === "connected") {
      setCallSeconds(0);
      callTimerRef.current = setInterval(() => setCallSeconds((s) => s + 1), 1000);
    } else if (callTimerRef.current) {
      clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
    return () => { if (callTimerRef.current) clearInterval(callTimerRef.current); };
  }, [callStatus]);

  useEffect(() => {
    if (profileViewConnCount === null || profileViewConnCount === 0) { setProfileViewAnimCount(0); return; }
    let raf: number;
    const target = profileViewConnCount;
    const start = performance.now();
    const duration = 650;
    function step(now: number) {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setProfileViewAnimCount(Math.floor(eased * target));
      if (p < 1) raf = requestAnimationFrame(step);
      else setProfileViewAnimCount(target);
    }
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [profileViewConnCount]);

  async function sendToUser(targetId: string, event: string, payload: any) {
    const channel = supabase.channel(`calls:${targetId}`);
    await new Promise<void>((resolve) => { channel.subscribe((status) => { if (status === "SUBSCRIBED") resolve(); }); });
    await channel.send({ type: "broadcast", event, payload });
    setTimeout(() => supabase.removeChannel(channel), 500);
  }

  function endCall(notifyPeer = true) {
    if (notifyPeer && callPeer) sendToUser(callPeer.id, "hangup", {});
    pcRef.current?.close();
    pcRef.current = null;
    localStream?.getTracks().forEach((t) => t.stop());
    setLocalStream(null); setRemoteStream(null);
    pendingCandidatesRef.current = [];
    setCallStatus("idle"); setCallPeer(null); setIncomingOffer(null); setMicOn(true);
  }

  useEffect(() => {
    const channel = supabase.channel(`calls:${myProfile.id}`);
    channel
      .on("broadcast", { event: "offer" }, ({ payload }: any) => {
        if (payload.from === myProfile.id) return;
        setIncomingOffer(payload.offer);
        setCallPeer({ id: payload.from, username: payload.fromUsername, display_name: payload.fromName, avatar_color: payload.fromColor, status: "", avatar_url: payload.fromAvatar });
        setCallStatus("incoming");
      })
      .on("broadcast", { event: "answer" }, async ({ payload }: any) => {
        if (!pcRef.current) return;
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.answer));
        for (const c of pendingCandidatesRef.current) { try { await pcRef.current.addIceCandidate(new RTCIceCandidate(c)); } catch {} }
        pendingCandidatesRef.current = [];
        setCallStatus("connected");
      })
      .on("broadcast", { event: "ice-candidate" }, async ({ payload }: any) => {
        if (!pcRef.current) return;
        if (pcRef.current.remoteDescription) { try { await pcRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch {} }
        else { pendingCandidatesRef.current.push(payload.candidate); }
      })
      .on("broadcast", { event: "hangup" }, () => { endCall(false); })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [myProfile.id, supabase]);

  async function handleSearch(q: string) {
    setSearch(q);
    const seq = ++searchSeqRef.current; // ignore out-of-date responses while typing
    if (q.trim().length < 2) { setSearchResults([]); setSearchLoading(false); return; }
    setSearchLoading(true);
    const { data } = await supabase.from("profiles").select("*").ilike("username", `%${q.trim()}%`).neq("id", myProfile.id).limit(8);
    if (seq !== searchSeqRef.current) return;
    setSearchResults(data ?? []);
    setSearchLoading(false);
  }

  async function loadSuggestedProfiles() {
    const { data } = await supabase
      .from("profiles")
      .select("*")
      .or("username.ilike.sudhakarin,username.ilike.airalance")
      .neq("id", myProfile.id);
    if (data) {
      const order = ["airalance", "sudhakarin"];
      const sorted = [...data].sort(
        (a, b) => order.indexOf((a.username || "").toLowerCase()) - order.indexOf((b.username || "").toLowerCase())
      );
      setSuggestedProfiles(sorted);
    }
    setSuggestedLoaded(true);
  }

  async function openConnectPopup(other: Profile) {
    const { data: mine } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", myProfile.id);
    const myIds = (mine ?? []).map((r) => r.conversation_id);
    if (myIds.length > 0) {
      const { data: theirs } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", other.id).in("conversation_id", myIds);
      if (theirs && theirs.length > 0) {
        setSearch(""); setSearchResults([]); setMobileTab("chats"); setActiveId(theirs[0].conversation_id);
        return;
      }
    }
    const { data: existing } = await supabase.from("connection_requests").select("*").eq("from_user_id", myProfile.id).eq("to_user_id", other.id).maybeSingle();
    if (existing) {
      setConnectPopupTarget(other);
      if (existing.status === "pending") setConnectPopupMode("pending");
      else if (existing.status === "declined") setConnectPopupMode("declined");
      else setConnectPopupMode("ask");
      return;
    }
    setConnectPopupTarget(other);
    setConnectPopupMode("ask");
  }

  async function fetchAcceptedConnectionIds(userId: string): Promise<string[]> {
    const { data } = await supabase
      .from("connection_requests")
      .select("from_user_id, to_user_id")
      .eq("status", "accepted")
      .or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`);
    return (data ?? []).map((r: any) => (r.from_user_id === userId ? r.to_user_id : r.from_user_id));
  }

  async function openProfileView(other: Profile) {
    const cached = getProfileCache()[other.id];
    profileViewIdRef.current = other.id;
    const isCurrent = () => profileViewIdRef.current === other.id;

    // Show whatever we already know right away (no reset to 0 / spinner)
    setProfileView(other);
    setProfileViewStatus(cached?.status ?? "loading");
    setProfileViewConvoId(cached?.convoId ?? null);
    setProfileViewConnCount(null);
    setProfileViewAnimCount(0);
    setProfileViewMutuals(cached?.mutuals ?? { profiles: [], count: 0 });
    setProfileViewFollowing(cached?.isFollowing ?? false);
    setProfileViewFollowerCount(cached?.followers ?? null);
    setProfileViewFollowingCount(cached?.following ?? null);
    const knownStatusTotal = Math.max(cached?.statusCount ?? -1, typeof other.status_total === "number" ? other.status_total : -1);
    setProfileViewStatusCount(knownStatusTotal >= 0 ? knownStatusTotal : null);
    setProfileViewBlocked(cached?.blocked ?? false);
    setProfileMenuOpen(false);

    // Silent background refresh — only touches the UI if a value actually came back
    supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("followed_id", other.id).then(({ count }) => {
      if (count === null) return;
      saveProfileCache(other.id, { followers: count });
      if (isCurrent()) setProfileViewFollowerCount(count);
    });
    supabase.from("follows").select("followed_id", { count: "exact", head: true }).eq("follower_id", other.id).then(({ count }) => {
      if (count === null) return;
      saveProfileCache(other.id, { following: count });
      if (isCurrent()) setProfileViewFollowingCount(count);
    });
    const activeStatusCount = statuses.filter((s) => s.user_id === other.id).length;
    fetchStatusTotal(other.id).then((total) => {
      if (total === null) return;
      // the count only goes up — never show less than what was already seen
      const n = Math.max(total, activeStatusCount, cached?.statusCount ?? 0);
      saveProfileCache(other.id, { statusCount: n });
      if (isCurrent()) setProfileViewStatusCount(n);
    });
    supabase.from("follows").select("follower_id").eq("follower_id", myProfile.id).eq("followed_id", other.id).maybeSingle().then(({ data, error }) => {
      if (error) return;
      saveProfileCache(other.id, { isFollowing: !!data });
      if (isCurrent()) setProfileViewFollowing(!!data);
    });
    supabase.from("blocked_users").select("blocker_id").eq("blocker_id", myProfile.id).eq("blocked_id", other.id).maybeSingle().then(({ data, error }) => {
      if (error) return;
      saveProfileCache(other.id, { blocked: !!data });
      if (isCurrent()) setProfileViewBlocked(!!data);
    });

    fetchAcceptedConnectionIds(other.id).then(async (theirIds) => {
      if (isCurrent()) setProfileViewConnCount(theirIds.length);
      const myIds = await fetchAcceptedConnectionIds(myProfile.id);
      const mutualIds = myIds.filter((id) => theirIds.includes(id));
      let mutuals: { profiles: Profile[]; count: number } = { profiles: [], count: 0 };
      if (mutualIds.length > 0) {
        const { data: mutualProfiles } = await supabase.from("profiles").select("*").in("id", mutualIds.slice(0, 3));
        mutuals = { profiles: (mutualProfiles ?? []) as Profile[], count: mutualIds.length };
      }
      saveProfileCache(other.id, { mutuals });
      if (isCurrent()) setProfileViewMutuals(mutuals);
    });

    const applyConnection = (status: "none" | "pending" | "declined" | "connected", convoId: string | null) => {
      saveProfileCache(other.id, { status, convoId });
      if (!isCurrent()) return;
      setProfileViewStatus(status);
      setProfileViewConvoId(convoId);
    };

    const { data: mine } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", myProfile.id);
    const myConvoIds = (mine ?? []).map((r) => r.conversation_id);
    if (myConvoIds.length > 0) {
      const { data: theirs } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", other.id).in("conversation_id", myConvoIds);
      if (theirs && theirs.length > 0) {
        applyConnection("connected", theirs[0].conversation_id);
        return;
      }
    }
    const { data: existing } = await supabase
      .from("connection_requests")
      .select("*")
      .or(`and(from_user_id.eq.${myProfile.id},to_user_id.eq.${other.id}),and(from_user_id.eq.${other.id},to_user_id.eq.${myProfile.id})`)
      .maybeSingle();
    if (existing) {
      if (existing.status === "accepted") {
        // Connected, but no conversation row exists yet (e.g. an older
        // connection) — let the "Message" button create one on demand.
        applyConnection("connected", null);
        return;
      }
      if (existing.status === "pending") applyConnection("pending", null);
      else if (existing.status === "declined") applyConnection("declined", null);
      else applyConnection("none", null);
      return;
    }
    applyConnection("none", null);
  }

  function closeProfileView() {
    profileViewIdRef.current = null;
    setProfileViewStatusCount(null);
    setProfileView(null);
    setProfileViewStatus(null);
    setProfileViewConvoId(null);
    setProfileViewConnCount(null);
    setProfileViewMutuals({ profiles: [], count: 0 });
    setProfileViewFollowing(false);
    setProfileViewFollowerCount(null);
    setProfileViewFollowingCount(null);
    setProfileViewBlocked(false);
    setProfileMenuOpen(false);
  }

  const [startingProfileChat, setStartingProfileChat] = useState(false);
  async function goToProfileChat() {
    if (profileViewConvoId) {
      setSearch(""); setSearchResults([]);
      setActiveId(profileViewConvoId);
      setMobileTab("chats");
      closeProfileView();
      return;
    }
    // Connected but no conversation exists yet — start a new chat now.
    if (!profileView || startingProfileChat) return;
    setStartingProfileChat(true);
    const otherId = profileView.id;
    const { data: mineRows } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", myProfile.id);
    const myConvoIds = (mineRows ?? []).map((r) => r.conversation_id);
    let convoId: string | null = null;
    if (myConvoIds.length > 0) {
      const { data: shared } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", otherId).in("conversation_id", myConvoIds);
      if (shared && shared.length > 0) convoId = shared[0].conversation_id;
    }
    if (!convoId) {
      const { data: convo, error } = await supabase.from("conversations").insert({ is_group: false, created_by: myProfile.id }).select().single();
      if (error || !convo) { setErrorMsg("Could not start chat. Please try again."); setStartingProfileChat(false); return; }
      convoId = convo.id;
      await supabase.from("conversation_participants").insert([
        { conversation_id: convoId, user_id: myProfile.id },
        { conversation_id: convoId, user_id: otherId },
      ]);
    }
    setStartingProfileChat(false);
    await loadConversations();
    setSearch(""); setSearchResults([]);
    setActiveId(convoId);
    setMobileTab("chats");
    closeProfileView();
  }

  const [grantingVerification, setGrantingVerification] = useState(false);
  async function setVerification(target: Profile, makeVerified: boolean) {
    setGrantingVerification(true);
    const { error } = await supabase.rpc("set_verification", { target_user_id: target.id, should_verify: makeVerified });
    if (error) { setErrorMsg(makeVerified ? "Failed to grant verification. Please try again." : "Failed to remove verification. Please try again."); setGrantingVerification(false); return; }
    if (makeVerified) {
      await notifyUser({
        userId: target.id,
        type: "verified",
        title: "You're verified",
        body: "Congratulations — your account has been verified on Airalance.",
      });
    }
    setProfileView((prev) => (prev && prev.id === target.id ? { ...prev, verified: makeVerified } : prev));
    setGrantingVerification(false);
  }

  // ---- Own followers / following (Profile tab) ----
  async function loadMyFollowCounts() {
    const [f1, f2] = await Promise.all([
      supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("followed_id", myProfile.id),
      supabase.from("follows").select("followed_id", { count: "exact", head: true }).eq("follower_id", myProfile.id),
    ]);
    if (f1.count !== null) setMyFollowerCount(f1.count);
    if (f2.count !== null) setMyFollowingCount(f2.count);
    loadMyStatusTotal();
  }

  // Lifetime number of statuses a user has posted. It only ever goes up:
  // profiles.status_total is bumped by a DB trigger on every new status and is
  // untouched when a status expires or is deleted. Until that column exists we
  // fall back to the statuses still in the table.
  async function fetchStatusTotal(userId: string): Promise<number | null> {
    const { data, error } = await supabase.from("profiles").select("status_total").eq("id", userId).maybeSingle();
    const v = (data as any)?.status_total;
    if (!error && typeof v === "number") return v;
    const r = await supabase.from("statuses").select("id", { count: "exact", head: true }).eq("user_id", userId);
    return !r.error && r.count !== null ? r.count : null;
  }

  async function loadMyStatusTotal() {
    const n = await fetchStatusTotal(myProfile.id);
    if (n !== null) setMyStatusCount((prev) => Math.max(prev ?? 0, n));
  }

  // Returns null on error so a failed request never wipes what's already shown
  async function fetchFollowIds(pick: "follower_id" | "followed_id", match: "follower_id" | "followed_id", userId: string): Promise<string[] | null> {
    const sb: any = supabase;
    let res = await sb.from("follows").select(`${pick}, created_at`).eq(match, userId).order("created_at", { ascending: false });
    if (res.error) res = await sb.from("follows").select(pick).eq(match, userId);
    if (res.error) return null;
    return ((res.data ?? []) as any[]).map((r) => r[pick] as string);
  }

  // Loads the followers / following of `target` (me, or a connected user).
  // My own follow lists are always loaded too, so the Follow / Following /
  // Follow back buttons know where I stand with each person in the list.
  async function loadFollowLists(target: Profile) {
    const isMe = target.id === myProfile.id;
    const [tFollowers, tFollowing, mineFollowing, mineFollowers] = await Promise.all([
      fetchFollowIds("follower_id", "followed_id", target.id),
      fetchFollowIds("followed_id", "follower_id", target.id),
      isMe ? Promise.resolve(null) : fetchFollowIds("followed_id", "follower_id", myProfile.id),
      isMe ? Promise.resolve(null) : fetchFollowIds("follower_id", "followed_id", myProfile.id),
    ]);
    if (!tFollowers || !tFollowing) return;
    const myFollowingList = isMe ? tFollowing : mineFollowing;
    const myFollowersList = isMe ? tFollowers : mineFollowers;
    if (!myFollowingList || !myFollowersList) return;

    const allIds = Array.from(new Set([...tFollowers, ...tFollowing]));
    const byId: Record<string, Profile> = {};
    const chunks: string[][] = [];
    for (let i = 0; i < allIds.length; i += 100) chunks.push(allIds.slice(i, i + 100));
    const results = await Promise.all(chunks.map((ids) => supabase.from("profiles").select("*").in("id", ids)));
    results.forEach((r) => ((r.data ?? []) as Profile[]).forEach((pr) => { byId[pr.id] = pr; }));

    setMyFollowingIds(new Set(myFollowingList));
    setMyFollowerIds(new Set(myFollowersList));
    if (isMe) {
      setMyFollowerCount(tFollowers.length);
      setMyFollowingCount(tFollowing.length);
    } else if (profileViewIdRef.current === target.id) {
      setProfileViewFollowerCount(tFollowers.length);
      setProfileViewFollowingCount(tFollowing.length);
      saveProfileCache(target.id, { followers: tFollowers.length, following: tFollowing.length });
    }
    // ignore the result if the popup moved on to someone else meanwhile
    if (followSheetUserRef.current?.id !== target.id) return;
    setFollowLists({
      ownerId: target.id,
      followers: tFollowers.map((id) => byId[id]).filter(Boolean),
      following: tFollowing.map((id) => byId[id]).filter(Boolean),
    });
  }

  function refreshOpenFollowSheet() {
    if (followSheetRef.current && followSheetUserRef.current) loadFollowLists(followSheetUserRef.current);
  }

  function refreshMyFollowData() {
    loadMyFollowCounts();
    refreshOpenFollowSheet();
  }

  function openFollowSheet(tab: "followers" | "following", user: Profile = myProfile) {
    setFollowSearch("");
    setFollowSheetUser(user);
    followSheetUserRef.current = user;
    setFollowLists((prev) => (prev && prev.ownerId === user.id ? prev : null));
    setFollowSheet(tab);
    loadFollowLists(user);
  }

  async function toggleFollowFromList(target: Profile) {
    if (followBusyId) return;
    setFollowBusyId(target.id);
    const wasFollowing = myFollowingIds.has(target.id);
    const { error } = wasFollowing
      ? await supabase.from("follows").delete().eq("follower_id", myProfile.id).eq("followed_id", target.id)
      : await supabase.from("follows").insert({ follower_id: myProfile.id, followed_id: target.id });
    if (!error) {
      setMyFollowingIds((prev) => {
        const next = new Set(prev);
        if (wasFollowing) next.delete(target.id); else next.add(target.id);
        return next;
      });
      setMyFollowingCount((c) => (c === null ? c : Math.max(0, c + (wasFollowing ? -1 : 1))));
      const prevFollowers = getProfileCache()[target.id]?.followers;
      saveProfileCache(target.id, {
        isFollowing: !wasFollowing,
        ...(prevFollowers !== undefined ? { followers: Math.max(0, prevFollowers + (wasFollowing ? -1 : 1)) } : {}),
      });
      if (!wasFollowing) {
        notifyUser({ userId: target.id, type: "follow", title: "New follower", body: `${myProfile.display_name} started following you.` });
      }
    }
    setFollowBusyId(null);
  }

  const myActiveStatusCount = statuses.filter((st) => st.user_id === myProfile.id).length;
  useEffect(() => {
    loadMyStatusTotal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myActiveStatusCount]);

  // Show saved numbers instantly, then refresh quietly
  useEffect(() => {
    const c = getProfileCache()[myProfile.id];
    if (c?.followers !== undefined) setMyFollowerCount(c.followers);
    if (c?.following !== undefined) setMyFollowingCount(c.following);
    if (c?.statusCount !== undefined) setMyStatusCount(c.statusCount);
    loadMyFollowCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myProfile.id]);

  useEffect(() => {
    if (mobileTab === "profile") loadMyFollowCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobileTab]);

  useEffect(() => {
    if (myFollowerCount !== null) saveProfileCache(myProfile.id, { followers: myFollowerCount });
    if (myFollowingCount !== null) saveProfileCache(myProfile.id, { following: myFollowingCount });
    if (myStatusCount !== null) saveProfileCache(myProfile.id, { statusCount: myStatusCount });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myFollowerCount, myFollowingCount, myStatusCount]);

  useEffect(() => {
    const channel = supabase
      .channel(`my-follows:${myProfile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "follows", filter: `followed_id=eq.${myProfile.id}` }, () => refreshMyFollowData())
      .on("postgres_changes", { event: "*", schema: "public", table: "follows", filter: `follower_id=eq.${myProfile.id}` }, () => refreshMyFollowData())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, myProfile.id]);

  async function toggleFollow(target: Profile) {
    if (followToggling) return;
    setFollowToggling(true);
    if (profileViewFollowing) {
      const { error } = await supabase.from("follows").delete().eq("follower_id", myProfile.id).eq("followed_id", target.id);
      if (!error) {
        setProfileViewFollowing(false);
        setProfileViewFollowerCount((c) => (c === null ? c : Math.max(0, c - 1)));
        saveProfileCache(target.id, { isFollowing: false, ...(profileViewFollowerCount !== null ? { followers: Math.max(0, profileViewFollowerCount - 1) } : {}) });
        setMyFollowingIds((prev) => { const next = new Set(prev); next.delete(target.id); return next; });
        setMyFollowingCount((c) => (c === null ? c : Math.max(0, c - 1)));
        refreshOpenFollowSheet();
      }
    } else {
      const { error } = await supabase.from("follows").insert({ follower_id: myProfile.id, followed_id: target.id });
      if (!error) {
        setProfileViewFollowing(true);
        setProfileViewFollowerCount((c) => (c === null ? c : c + 1));
        saveProfileCache(target.id, { isFollowing: true, ...(profileViewFollowerCount !== null ? { followers: profileViewFollowerCount + 1 } : {}) });
        setMyFollowingIds((prev) => new Set(prev).add(target.id));
        setMyFollowingCount((c) => (c === null ? c : c + 1));
        refreshOpenFollowSheet();
        notifyUser({
          userId: target.id,
          type: "follow",
          title: "New follower",
          body: `${myProfile.display_name} started following you.`,
        });
      }
    }
    setFollowToggling(false);
  }

  async function toggleProfileBlock(target: Profile) {
    if (blockToggling) return;
    setBlockToggling(true);
    if (profileViewBlocked) {
      const { error } = await supabase.from("blocked_users").delete().eq("blocker_id", myProfile.id).eq("blocked_id", target.id);
      if (!error) { setProfileViewBlocked(false); saveProfileCache(target.id, { blocked: false }); }
    } else {
      const { error } = await supabase.from("blocked_users").insert({ blocker_id: myProfile.id, blocked_id: target.id });
      if (!error) { setProfileViewBlocked(true); saveProfileCache(target.id, { blocked: true }); }
    }
    setBlockToggling(false);
    setProfileMenuOpen(false);
  }

  async function confirmConnect() {
    if (!connectPopupTarget) return;
    setConnectSending(true);
    const { data: existingReq } = await supabase
      .from("connection_requests")
      .select("id")
      .eq("from_user_id", myProfile.id)
      .eq("to_user_id", connectPopupTarget.id)
      .maybeSingle();
    const { error } = existingReq
      ? await supabase.from("connection_requests").update({ status: "pending", created_at: new Date().toISOString() }).eq("id", existingReq.id)
      : await supabase.from("connection_requests").insert({ from_user_id: myProfile.id, to_user_id: connectPopupTarget.id });
    setConnectSending(false);
    if (error) { setErrorMsg("Could not send request. Please try again."); setConnectPopupMode(null); setConnectPopupTarget(null); return; }
    sendPushNotification({ userId: connectPopupTarget.id, title: myProfile.display_name, body: `${myProfile.display_name} wants to connect with you!`, url: "/" });
    saveProfileCache(connectPopupTarget.id, { status: "pending" });
    if (profileView?.id === connectPopupTarget.id) { setProfileViewStatus("pending"); }
    setConnectPopupMode(null);
    setConnectPopupTarget(null);
    setSearch("");
    setSearchResults([]);
  }

  function closeConnectPopup() {
    setConnectPopupTarget(null);
    setConnectPopupMode(null);
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const value = e.target.value;
    setInput(value);
    const channel = activeChannelRef.current;
    if (!channel) return;
    if (value.trim().length === 0) {
      channel.send({ type: "broadcast", event: "typing", payload: { userId: myProfile.id, typing: false } });
      lastTypingSentRef.current = 0;
      return;
    }
    const now = Date.now();
    if (now - lastTypingSentRef.current > TYPING_THROTTLE_MS) {
      lastTypingSentRef.current = now;
      channel.send({ type: "broadcast", event: "typing", payload: { userId: myProfile.id, typing: true } });
    }
  }

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    const content = input.trim();
    if (!content || !activeId) return;
    setSending(true); setInput("");
    messageInputRef.current?.focus();
    activeChannelRef.current?.send({ type: "broadcast", event: "typing", payload: { userId: myProfile.id, typing: false } });
    const replyTo = replyingTo; setReplyingTo(null);
    const tempId = `temp-${Date.now()}`;
    const optimisticMsg: Message = { 
      id: tempId, 
      conversation_id: activeId, 
      sender_id: myProfile.id, 
      content, 
      created_at: new Date().toISOString(), 
      read_at: null, 
      message_type: "text", 
      reply_to_id: replyTo?.id ?? null,
      is_forwarded: false,
      is_deleted: false
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    const { data: inserted, error } = await supabase.from("messages").insert({ 
      conversation_id: activeId, 
      sender_id: myProfile.id, 
      content, 
      message_type: "text", 
      reply_to_id: replyTo?.id ?? null 
    }).select().single();
    if (error || !inserted) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInput(content); setReplyingTo(replyTo);
      setErrorMsg("Failed to send message. Please try again.");
      setSending(false); return;
    }
    lastMessageCreatedAtRef.current = (inserted as Message).created_at;
    lastMessageIdRef.current = (inserted as Message).id;
    setMessages((prev) => {
      if (prev.some((m) => m.id === (inserted as Message).id)) return prev.filter((m) => m.id !== tempId);
      return prev.map((m) => (m.id === tempId ? (inserted as Message) : m));
    });
    notifyUser({ userId: active?.otherProfile?.id, type: "message", title: myProfile.display_name, body: content, chatId: activeId });
    loadConversations();
    setSending(false);
    messageInputRef.current?.focus();
  }

  async function sendMediaMessage(opts: { type: "image" | "voice"; url: string; duration?: number }) {
    if (!activeId) return;
    const replyTo = replyingTo; setReplyingTo(null);
    const tempId = `temp-${Date.now()}`;
    const optimisticMsg: Message = { 
      id: tempId, 
      conversation_id: activeId, 
      sender_id: myProfile.id, 
      content: "", 
      created_at: new Date().toISOString(), 
      read_at: null, 
      message_type: opts.type, 
      media_url: opts.url, 
      media_duration: opts.duration ?? null, 
      reply_to_id: replyTo?.id ?? null,
      is_forwarded: false,
      is_deleted: false
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    const { data: inserted, error } = await supabase.from("messages").insert({ 
      conversation_id: activeId, 
      sender_id: myProfile.id, 
      content: "", 
      message_type: opts.type, 
      media_url: opts.url, 
      media_duration: opts.duration ?? null, 
      reply_to_id: replyTo?.id ?? null 
    }).select().single();
    if (error || !inserted) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setErrorMsg("Failed to send media. Please try again.");
      return;
    }
    lastMessageCreatedAtRef.current = (inserted as Message).created_at;
    lastMessageIdRef.current = (inserted as Message).id;
    setMessages((prev) => {
      if (prev.some((m) => m.id === (inserted as Message).id)) return prev.filter((m) => m.id !== tempId);
      return prev.map((m) => (m.id === tempId ? (inserted as Message) : m));
    });
    notifyUser({ userId: active?.otherProfile?.id, type: "message", title: myProfile.display_name, body: opts.type === "image" ? "📷 Photo" : "🎤 Voice message", chatId: activeId });
    loadConversations();
  }

  async function handleMediaFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file || !activeId) return;
    if (file.size > MAX_IMAGE_BYTES) {
      setErrorMsg("Image is too large. Maximum size is 8 MB.");
      return;
    }
    openPhotoEditor(file, "chat");
  }

  function openPhotoEditor(file: File, target: "status" | "chat") {
    const url = URL.createObjectURL(file);
    setPhotoEditorFile(file);
    setPhotoEditorTarget(target);
    setPhotoEditorPreviewUrl(url);
    setPhotoEditorFilterId("normal");
  }

  function closePhotoEditor() {
    if (photoEditorPreviewUrl) URL.revokeObjectURL(photoEditorPreviewUrl);
    setPhotoEditorFile(null);
    setPhotoEditorTarget(null);
    setPhotoEditorPreviewUrl(null);
    setPhotoEditorFilterId("normal");
    setPhotoEditorBusy(false);
  }

  function bakeFilteredImage(file: File, filterCss: string): Promise<Blob> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) { URL.revokeObjectURL(objUrl); reject(new Error("no ctx")); return; }
        ctx.filter = filterCss || "none";
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(objUrl);
        canvas.toBlob((blob) => {
          if (blob) resolve(blob); else reject(new Error("toBlob failed"));
        }, file.type === "image/png" ? "image/png" : "image/jpeg", 0.92);
      };
      img.onerror = () => { URL.revokeObjectURL(objUrl); reject(new Error("image load failed")); };
      img.src = objUrl;
    });
  }

  async function confirmPhotoFilter() {
    if (!photoEditorFile || !photoEditorTarget) return;
    setPhotoEditorBusy(true);
    const filter = PHOTO_FILTERS.find((f) => f.id === photoEditorFilterId);
    let blob: Blob;
    try {
      blob = filter && filter.css ? await bakeFilteredImage(photoEditorFile, filter.css) : photoEditorFile;
    } catch {
      blob = photoEditorFile;
    }
    const ext = photoEditorFile.type === "image/png" ? "png" : "jpg";
    const mime = blob.type || photoEditorFile.type || "image/jpeg";
    const target = photoEditorTarget;
    closePhotoEditor();

    if (target === "status") {
      setUploadingStatus(true);
      const path = `${myProfile.id}/${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from(STATUS_MEDIA_BUCKET).upload(path, blob, { cacheControl: "3600", contentType: mime });
      if (uploadError) {
        setUploadingStatus(false);
        setErrorMsg("Status upload failed. Please try again.");
        return;
      }
      const { data: publicUrlData } = supabase.storage.from(STATUS_MEDIA_BUCKET).getPublicUrl(path);
      const { data: insertedStatus, error } = await supabase.from("statuses").insert({
        user_id: myProfile.id,
        media_url: publicUrlData.publicUrl,
        media_type: "image",
        music_track_id: pendingMusic?.id ?? null,
        music_title: pendingMusic?.title ?? null,
        music_artist: pendingMusic?.artist ?? null,
        music_thumbnail: pendingMusic?.thumbnail ?? null,
        music_stream_url: pendingMusic?.streamUrl ?? null,
        music_start_sec: pendingMusic?.startSec ?? null,
        music_duration_sec: pendingMusic?.clipDurationSec ?? null,
      }).select().single();
      if (error) { setErrorMsg("Failed to post status. Please try again."); }
      else if (insertedStatus) notifyMentionedUsers(insertedStatus as Status, pendingMentions);
      setUploadingStatus(false); setPendingMusic(null); setPendingMentions([]); loadStatuses();
    } else if (target === "chat" && activeId) {
      setUploadingMedia(true);
      const path = `${activeId}/${myProfile.id}-${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from(CHAT_MEDIA_BUCKET).upload(path, blob, { cacheControl: "3600", upsert: false, contentType: mime });
      if (uploadError) {
        setUploadingMedia(false);
        setErrorMsg("Upload failed. Please try again.");
        return;
      }
      const { data: publicUrlData } = supabase.storage.from(CHAT_MEDIA_BUCKET).getPublicUrl(path);
      await sendMediaMessage({ type: "image", url: publicUrlData.publicUrl });
      setUploadingMedia(false);
    }
  }

  async function startRecording() {
    if (!activeId || recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      const candidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/aac", "audio/ogg"];
      const supportedType = candidates.find((t) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(t)) || "";
      const recorder = supportedType ? new MediaRecorder(stream, { mimeType: supportedType }) : new MediaRecorder(stream);
      recordingMimeTypeRef.current = recorder.mimeType || supportedType || "audio/webm";
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true); setRecordingPaused(false); setRecordingSeconds(0); setRecordingDuration(0);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds(prev => prev + 1);
        setRecordingDuration(prev => prev + 1);
      }, 1000);
    } catch (err: any) {
      setErrorMsg("Microphone access denied. Please allow microphone permission.");
    }
  }

  async function stopAndSendRecording() {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    const finalDuration = recordingDuration || recordingSeconds;
    const mimeType = recordingMimeTypeRef.current || "audio/webm";
    const blob: Blob = await new Promise((resolve) => { recorder.onstop = () => { resolve(new Blob(audioChunksRef.current, { type: mimeType })); }; recorder.stop(); });
    recordingStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordingStreamRef.current = null; mediaRecorderRef.current = null; audioChunksRef.current = [];
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = null; setRecording(false); setRecordingPaused(false); setRecordingSeconds(0); setRecordingDuration(0);
    if (!activeId || finalDuration < 1) return;
    setUploadingMedia(true);
    const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("webm") ? "webm" : mimeType.includes("ogg") ? "ogg" : mimeType.includes("aac") ? "aac" : "webm";
    const path = `${activeId}/${myProfile.id}-${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from(CHAT_MEDIA_BUCKET).upload(path, blob, { cacheControl: "3600", contentType: mimeType });
    if (uploadError) {
      setUploadingMedia(false);
      setErrorMsg("Voice upload failed. Please try again.");
      return;
    }
    const { data: publicUrlData } = supabase.storage.from(CHAT_MEDIA_BUCKET).getPublicUrl(path);
    await sendMediaMessage({ type: "voice", url: publicUrlData.publicUrl, duration: finalDuration });
    setUploadingMedia(false);
  }

  async function handleLogout() {
    try { localStorage.removeItem(STATUS_CACHE_PREFIX + myProfile.id); } catch {}
    await supabase.auth.signOut();
    router.push("/login"); router.refresh();
  }

  async function handleAvatarPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) {
      setErrorMsg("Image is too large. Maximum size is 8 MB.");
      return;
    }
    setUploading(true);
    const ext = file.name.split(".").pop() ?? "jpg";
    const path = `${myProfile.id}/avatar-${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from("avatars").upload(path, file, { cacheControl: "3600", upsert: true });
    if (uploadError) {
      setUploading(false);
      setErrorMsg("Avatar upload failed. Please try again.");
      return;
    }
    const { data: publicUrlData } = supabase.storage.from("avatars").getPublicUrl(path);
    const avatarUrl = publicUrlData.publicUrl;
    const { error: updateError } = await supabase.from("profiles").update({ avatar_url: avatarUrl }).eq("id", myProfile.id);
    if (updateError) {
      setUploading(false);
      setErrorMsg("Failed to update avatar. Please try again.");
      return;
    }
    setMyProfile((prev) => ({ ...prev, avatar_url: avatarUrl }));
    setUploading(false);
  }

  async function saveDisplayName() {
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === myProfile.display_name) return;
    const { error } = await supabase.from("profiles").update({ display_name: trimmed }).eq("id", myProfile.id);
    if (error) { setErrorMsg("Failed to save name. Please try again."); return; }
    setMyProfile((prev) => ({ ...prev, display_name: trimmed }));
  }

  async function saveBio() {
    const trimmed = bioDraft.trim();
    if (trimmed === (myProfile.bio ?? "")) return;
    const { error } = await supabase.from("profiles").update({ bio: trimmed }).eq("id", myProfile.id);
    if (error) { setErrorMsg("Failed to save bio. Please try again."); return; }
    setMyProfile((prev) => ({ ...prev, bio: trimmed }));
  }

  const statusesJsonRef = useRef("");
  const loadStatuses = useCallback(async () => {
    const { data, error } = await supabase.from("statuses").select("*, profile:profiles(*)").gt("expires_at", new Date().toISOString()).order("created_at", { ascending: true });
    if (!error) {
      const next = (data ?? []) as Status[];
      const json = JSON.stringify(next);
      // Only touch state when something really changed, so an open status never restarts.
      if (json !== statusesJsonRef.current) {
        statusesJsonRef.current = json;
        setStatuses(next);
        writeStatusCache(myProfile.id, next);
      }
    }
    setStatusesLoaded(true);
  }, [supabase, myProfile.id]);

  // Show the last known statuses instantly, then refresh quietly in the background.
  useEffect(() => {
    const cached = readStatusCache(myProfile.id);
    if (cached && cached.length > 0) {
      statusesJsonRef.current = JSON.stringify(cached);
      setStatuses(cached);
      setStatusesLoaded(true);
    }
  }, [myProfile.id]);

  useEffect(() => { loadStatuses(); }, [loadStatuses]);

  // Download status photos / clips / avatars in the background so opening a status is instant.
  useEffect(() => {
    if (statuses.length === 0) return;
    return runWhenIdle(() => {
      const ordered = [...statuses].sort((a, b) => Number(a.user_id === myProfile.id) - Number(b.user_id === myProfile.id));
      for (const st of ordered) {
        warmMedia(st.profile?.avatar_url);
        if (st.media_url) warmMedia(st.media_url, st.media_type === "video" ? "video" : "image");
      }
    });
  }, [statuses, myProfile.id]);

  useEffect(() => {
    const channel = supabase.channel("statuses-realtime").on("postgres_changes", { event: "*", schema: "public", table: "statuses" }, () => loadStatuses()).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [supabase, loadStatuses]);

  useEffect(() => {
    supabase.from("status_views").select("status_id").eq("viewer_id", myProfile.id)
      .then(({ data, error }) => {
        if (error || !data) return;
        setMyViewedStatusIds((prev) => {
          const next = new Set(prev);
          data.forEach((r: any) => next.add(r.status_id));
          return next;
        });
      });
  }, [myProfile.id, supabase, statuses.length]);

  useEffect(() => {
    supabase.from("status_likes").select("status_id").eq("user_id", myProfile.id)
      .then(({ data }) => setMyLikedStatusIds(new Set((data ?? []).map((r: any) => r.status_id))));
  }, [myProfile.id, supabase, statuses.length]);

  const myStatuses = statuses.filter((s) => s.user_id === myProfile.id);
  const otherStatusesGrouped: Record<string, Status[]> = {};
  statuses.filter((s) => s.user_id !== myProfile.id).forEach((s) => { otherStatusesGrouped[s.user_id] = [...(otherStatusesGrouped[s.user_id] ?? []), s]; });

  const myStatusIdsKey = myStatuses.map((s) => s.id).join(",");
  const myStatusIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => { myStatusIdsRef.current = new Set(myStatuses.map((s) => s.id)); }, [myStatusIdsKey]);

  useEffect(() => {
    if (myStatuses.length === 0) { setMyStatusViewCounts({}); return; }
    supabase.from("status_views").select("status_id").in("status_id", myStatuses.map((s) => s.id))
      .then(({ data }) => {
        const counts: Record<string, number> = {};
        (data ?? []).forEach((r: any) => { counts[r.status_id] = (counts[r.status_id] || 0) + 1; });
        setMyStatusViewCounts(counts);
      });
  }, [myStatusIdsKey, supabase]);

  useEffect(() => {
    const channel = supabase
      .channel("status-views-live")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "status_views" }, (payload: any) => {
        const row = payload.new;
        if (!row || !myStatusIdsRef.current.has(row.status_id)) return;
        setMyStatusViewCounts((prev) => ({ ...prev, [row.status_id]: (prev[row.status_id] || 0) + 1 }));
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [supabase]);

  const myTotalStatusViews = Object.values(myStatusViewCounts).reduce((a, b) => a + b, 0);

  function statusRingPropsFor(userId: string) {
    const list = userId === myProfile.id ? myStatuses : otherStatusesGrouped[userId] ?? [];
    if (list.length === 0) return { hasStatus: false, viewed: true };
    const allViewed = list.every((s) => myViewedStatusIds.has(s.id));
    return { hasStatus: true, viewed: allViewed };
  }

  async function markStatusViewed(statusId: string) {
    if (myViewedStatusIds.has(statusId)) return;
    setMyViewedStatusIds((prev) => new Set(prev).add(statusId));
    await supabase.from("status_views").upsert({ status_id: statusId, viewer_id: myProfile.id }, { onConflict: "status_id,viewer_id", ignoreDuplicates: true });
  }

  async function handleStatusFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    const isVideo = file.type.startsWith("video/");
    if (file.size > (isVideo ? MAX_IMAGE_BYTES * 4 : MAX_IMAGE_BYTES)) {
      setErrorMsg(isVideo ? "Video is too large. Maximum size is 32 MB." : "Image is too large. Maximum size is 8 MB.");
      return;
    }
    if (!isVideo) {
      openPhotoEditor(file, "status");
      return;
    }
    setUploadingStatus(true);
    const ext = file.name.split(".").pop() ?? "mp4";
    const path = `${myProfile.id}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from(STATUS_MEDIA_BUCKET).upload(path, file, { cacheControl: "3600", contentType: file.type || undefined });
    if (uploadError) {
      setUploadingStatus(false);
      setErrorMsg("Status upload failed. Please try again.");
      return;
    }
    const { data: publicUrlData } = supabase.storage.from(STATUS_MEDIA_BUCKET).getPublicUrl(path);
    const { data: insertedStatus, error } = await supabase.from("statuses").insert({
      user_id: myProfile.id,
      media_url: publicUrlData.publicUrl,
      media_type: "video",
      music_track_id: pendingMusic?.id ?? null,
      music_title: pendingMusic?.title ?? null,
      music_artist: pendingMusic?.artist ?? null,
      music_thumbnail: pendingMusic?.thumbnail ?? null,
      music_stream_url: pendingMusic?.streamUrl ?? null,
      music_start_sec: pendingMusic?.startSec ?? null,
      music_duration_sec: pendingMusic?.clipDurationSec ?? null,
    }).select().single();
    if (error) { setErrorMsg("Failed to post status. Please try again."); }
    else if (insertedStatus) notifyMentionedUsers(insertedStatus as Status, pendingMentions);
    setUploadingStatus(false); setPendingMusic(null); setPendingMentions([]); loadStatuses();
  }

  async function postTextStatus() {
    const trimmed = textStatusDraft.trim(); if (!trimmed) return;
    const { data: insertedStatus, error } = await supabase.from("statuses").insert({
      user_id: myProfile.id,
      text_content: trimmed,
      bg_color: textStatusColor,
      media_type: "text",
      music_track_id: pendingMusic?.id ?? null,
      music_title: pendingMusic?.title ?? null,
      music_artist: pendingMusic?.artist ?? null,
      music_thumbnail: pendingMusic?.thumbnail ?? null,
      music_stream_url: pendingMusic?.streamUrl ?? null,
      music_start_sec: pendingMusic?.startSec ?? null,
      music_duration_sec: pendingMusic?.clipDurationSec ?? null,
    }).select().single();
    if (error) { setErrorMsg("Failed to post status. Please try again."); return; }
    if (insertedStatus) notifyMentionedUsers(insertedStatus as Status, pendingMentions);
    (document.activeElement as HTMLElement | null)?.blur?.();
    setTextStatusDraft(""); setShowTextStatusComposer(false); setPendingMusic(null); setPendingMentions([]); loadStatuses();
  }

  async function deleteStatus(id: string) {
    await supabase.from("statuses").delete().eq("id", id);
    closeStatusViewer(); loadStatuses();
  }

  function openStatusViewer(userId: string) {
    setStatusViewerUserId(userId);
    setStatusViewerIndex(0);
    setStatusDragY(0);
    setStatusClosing(false);
    setStatusEntering(true);
    requestAnimationFrame(() => requestAnimationFrame(() => setStatusEntering(false)));
  }
  function closeStatusViewer() {
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    if (statusRafRef.current) cancelAnimationFrame(statusRafRef.current);
    statusMusicAudioRef.current?.pause();
    setStatusClosing(true);
    setTimeout(() => {
      setStatusViewerUserId(null); setStatusViewerIndex(0);
      setShowStatusReplyInput(false); setStatusReplyText("");
      setStatusViewersOpen(false);
      setStatusPaused(false); statusPausedRef.current = false;
      setStatusDragY(0); setStatusClosing(false); statusDragStartRef.current = null;
    }, 180);
  }

  function onStatusDragStart(e: React.PointerEvent) {
    if (statusViewersOpen || showStatusReplyInput) return;
    statusDragStartRef.current = { x: e.clientX, y: e.clientY };
    pauseStatusTimer();
  }
  function onStatusDragMove(e: React.PointerEvent) {
    const start = statusDragStartRef.current;
    if (!start) return;
    const dy = e.clientY - start.y;
    const dx = e.clientX - start.x;
    if (dy > 0 && dy > Math.abs(dx)) setStatusDragY(Math.min(dy, 220));
  }
  function onStatusDragEnd() {
    const start = statusDragStartRef.current;
    statusDragStartRef.current = null;
    if (!start) return;
    if (statusDragY > 90) {
      closeStatusViewer();
    } else {
      setStatusDragY(0);
      if (!showStatusReplyInput) resumeStatusTimer();
    }
  }

  function onStatusMediaTap() {
    const now = Date.now();
    if (now - statusLastTapRef.current < 280) {
      if (activeStatusItem && !myLikedStatusIds.has(activeStatusItem.id)) toggleStatusLike(activeStatusItem);
      setStatusHeartBurst(true);
      setTimeout(() => setStatusHeartBurst(false), 700);
    }
    statusLastTapRef.current = now;
  }

  async function toggleStatusLike(status: Status) {
    const alreadyLiked = myLikedStatusIds.has(status.id);
    setMyLikedStatusIds((prev) => {
      const next = new Set(prev);
      if (alreadyLiked) next.delete(status.id); else next.add(status.id);
      return next;
    });
    if (alreadyLiked) {
      await supabase.from("status_likes").delete().eq("status_id", status.id).eq("user_id", myProfile.id);
    } else {
      await supabase.from("status_likes").insert({ status_id: status.id, user_id: myProfile.id });
      if (status.user_id !== myProfile.id) {
        notifyUser({ userId: status.user_id, type: "status_like", title: myProfile.display_name, body: `${myProfile.display_name} liked your status ❤️` });
      }
    }
    if (statusViewersOpen) fetchStatusViewers(status.id);
  }

  // Silent refresh: never toggles a loading state and never wipes the list on error,
  // so whatever is already shown stays and new viewers/likes just get added.
  async function fetchStatusViewers(statusId: string) {
    const [viewsRes, likesRes] = await Promise.all([
      supabase.from("status_views").select("viewer_id, created_at, profile:profiles(*)").eq("status_id", statusId).order("created_at", { ascending: false }),
      supabase.from("status_likes").select("user_id").eq("status_id", statusId),
    ]);
    if (viewsRes.error || !viewsRes.data) return;
    const likedSet = new Set(((likesRes.data ?? []) as any[]).map((l) => l.user_id));
    const fresh: StatusViewer[] = (viewsRes.data as any[]).map((v) => ({
      viewer_id: v.viewer_id,
      created_at: v.created_at,
      liked: likedSet.has(v.viewer_id),
      profile: v.profile as Profile,
    }));
    setStatusViewersByStatus((prev) => {
      // keep anyone already shown who isn't in the response yet (replication lag)
      const freshIds = new Set(fresh.map((f) => f.viewer_id));
      const kept = (prev[statusId] ?? []).filter((p) => !freshIds.has(p.viewer_id));
      const merged = [...fresh, ...kept].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      return { ...prev, [statusId]: merged };
    });
    setMyStatusViewCounts((prev) => (myStatusIdsRef.current.has(statusId) ? { ...prev, [statusId]: Math.max(prev[statusId] || 0, fresh.length) } : prev));
  }

  async function openStatusViewersList(statusId: string) {
    setStatusViewersOpen(true);
    setStatusPaused(true); statusPausedRef.current = true;
    // Show "Loading…" only the very first time, when there is nothing cached yet
    if (!statusViewersByStatus[statusId]) setStatusViewersLoading(true);
    try {
      await fetchStatusViewers(statusId);
    } finally {
      setStatusViewersLoading(false);
    }
  }

  const activeStatusListForEffects = statusViewerUserId ? (statusViewerUserId === myProfile.id ? myStatuses : otherStatusesGrouped[statusViewerUserId] ?? []) : [];
  const activeStatusIdsKey = activeStatusListForEffects.map((s) => s.id).join(",");
  const activeStatusIdForEffects = activeStatusListForEffects[statusViewerIndex]?.id ?? null;
  const statusViewersList: StatusViewer[] = activeStatusIdForEffects ? statusViewersByStatus[activeStatusIdForEffects] ?? [] : [];

  useEffect(() => {
    if (!statusViewersOpen || !activeStatusIdForEffects) return;
    const statusId = activeStatusIdForEffects;
    const channel = supabase
      .channel(`status-viewers-${statusId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "status_views", filter: `status_id=eq.${statusId}` }, () => fetchStatusViewers(statusId))
      .on("postgres_changes", { event: "*", schema: "public", table: "status_likes", filter: `status_id=eq.${statusId}` }, () => fetchStatusViewers(statusId))
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [statusViewersOpen, activeStatusIdForEffects, supabase]);

  function closeStatusViewersList() {
    setStatusViewersOpen(false);
    setStatusPaused(false); statusPausedRef.current = false;
  }

  // Instagram-style: let the small "views" bar at the bottom of your own
  // status be swiped up (not just tapped) to open the full viewer list.
  function onStatusViewersBarPointerDown(e: React.PointerEvent) {
    statusViewersSwipeStartRef.current = e.clientY;
    statusViewersSwipeFiredRef.current = false;
  }
  function onStatusViewersBarPointerMove(e: React.PointerEvent, statusId: string) {
    const start = statusViewersSwipeStartRef.current;
    if (start === null || statusViewersSwipeFiredRef.current) return;
    if (start - e.clientY > 18) {
      statusViewersSwipeFiredRef.current = true;
      openStatusViewersList(statusId);
    }
  }
  function onStatusViewersBarPointerUp() {
    statusViewersSwipeStartRef.current = null;
  }

  // ---- Mentions ----
  async function loadMentionCandidates(q: string) {
    setMentionSearchLoading(true);
    const term = q.trim();
    const connectionIds = await fetchAcceptedConnectionIds(myProfile.id);
    let people: Profile[] = [];
    if (connectionIds.length > 0) {
      let query = supabase.from("profiles").select("*").in("id", connectionIds);
      if (term) query = query.or(`username.ilike.%${term}%,display_name.ilike.%${term}%`);
      const { data } = await query.limit(20);
      people = (data ?? []) as Profile[];
    }
    // People who set "Tag & mention" to Everyone can be mentioned even when
    // you're not connected (found by searching their name or username).
    if (term) {
      const { data: open, error: openErr } = await supabase
        .from("profiles")
        .select("*")
        .eq("mention_privacy", "everyone")
        .neq("id", myProfile.id)
        .or(`username.ilike.%${term}%,display_name.ilike.%${term}%`)
        .limit(10);
      if (!openErr && open) {
        const have = new Set(people.map((p) => p.id));
        for (const p of open as Profile[]) if (!have.has(p.id)) people.push(p);
      }
    }
    setMentionSearchResults(people);
    setMentionSearchLoading(false);
  }

  function openMentionPicker() {
    setShowMentionPicker(true);
    setMentionSearch("");
    loadMentionCandidates("");
  }
  function closeMentionPicker() {
    setShowMentionPicker(false);
  }
  function handleMentionSearchChange(q: string) {
    setMentionSearch(q);
    loadMentionCandidates(q);
  }
  function toggleMentionSelect(profile: Profile) {
    setPendingMentions((prev) =>
      prev.some((p) => p.id === profile.id) ? prev.filter((p) => p.id !== profile.id) : [...prev, profile]
    );
  }
  function removePendingMention(id: string) {
    setPendingMentions((prev) => prev.filter((p) => p.id !== id));
  }

  async function findConversationWith(userId: string): Promise<string | null> {
    const { data: mine } = await supabase.from("conversation_participants").select("conversation_id").eq("user_id", myProfile.id);
    const myIds = (mine ?? []).map((r: any) => r.conversation_id);
    if (myIds.length === 0) return null;
    const { data: theirs } = await supabase
      .from("conversation_participants")
      .select("conversation_id")
      .eq("user_id", userId)
      .in("conversation_id", myIds);
    return theirs && theirs.length > 0 ? theirs[0].conversation_id : null;
  }

  async function notifyMentionedUsers(status: Status, mentioned: Profile[]) {
    if (mentioned.length === 0) return;
    const content = encodeStatusMention(status, myProfile);
    for (const profile of mentioned) {
      const convoId = await findConversationWith(profile.id);
      // Not connected (no chat yet): they still get the bell notification, just no chat preview.
      if (convoId) await supabase.from("messages").insert({ conversation_id: convoId, sender_id: myProfile.id, content, message_type: "text" });
      notifyUser({ userId: profile.id, type: "status_mention", title: myProfile.display_name, body: `${myProfile.display_name} mentioned you in their status` });
    }
  }

  function viewMentionedStatus(payload: StatusMentionPayload) {
    const original = statuses.find((s) => s.id === payload.statusId);
    if (original) {
      openStatusViewer(original.user_id);
    } else {
      setErrorMsg("This status has expired.");
    }
  }

  async function reshareMentionedStatus(payload: StatusMentionPayload) {
    const { error } = await supabase.from("statuses").insert({
      user_id: myProfile.id,
      media_url: payload.mediaUrl,
      media_type: payload.mediaType,
      text_content: payload.textContent,
      bg_color: payload.bgColor,
      music_title: payload.musicTitle ?? null,
      music_artist: payload.musicArtist ?? null,
      music_thumbnail: payload.musicThumbnail ?? null,
      music_stream_url: payload.musicStreamUrl ?? null,
      music_start_sec: payload.musicStartSec ?? null,
      music_duration_sec: payload.musicDurationSec ?? null,
    });
    if (error) { setErrorMsg("Couldn't add to your status. Please try again."); return; }
    setErrorMsg("Added to your status!");
    loadStatuses();
  }

  // ===== FIXED: sendStatusReply with proper connection check =====
  async function sendStatusReply(status: Status) {
    const text = statusReplyText.trim();
    if (!text || sendingStatusReply) return;
    setSendingStatusReply(true);
    
    try {
      // Check if a conversation exists between the two users
      const { data: mine } = await supabase
        .from("conversation_participants")
        .select("conversation_id")
        .eq("user_id", myProfile.id);
      
      const myIds = (mine ?? []).map((r: any) => r.conversation_id);
      let convoId: string | null = null;
      let isConnected = false;
      
      if (myIds.length > 0) {
        const { data: theirs } = await supabase
          .from("conversation_participants")
          .select("conversation_id")
          .eq("user_id", status.user_id)
          .in("conversation_id", myIds);
        if (theirs && theirs.length > 0) {
          convoId = theirs[0].conversation_id;
          isConnected = true;
        }
      }

      // If NOT connected, show a connection request option instead
      if (!isConnected) {
        setSendingStatusReply(false);
        setShowStatusReplyInput(false);
        setStatusReplyText("");
        
        // Close status viewer and show connection popup
        const statusOwner = statuses.find(s => s.id === status.id)?.profile;
        if (statusOwner) {
          closeStatusViewer();
          // Show connect popup
          setConnectPopupTarget(statusOwner);
          setConnectPopupMode("ask");
          setErrorMsg(`You need to connect with ${statusOwner.display_name} to reply to their status.`);
        } else {
          setErrorMsg("You need to be connected to reply to this status.");
        }
        return;
      }

      // If connected, send the reply
      const content = encodeStatusReply(status, text);
      const { error: msgError } = await supabase
        .from("messages")
        .insert({ 
          conversation_id: convoId!, 
          sender_id: myProfile.id, 
          content, 
          message_type: "text" 
        });
      
      if (msgError) {
        setSendingStatusReply(false);
        setErrorMsg(msgError.message || "Failed to send reply. Please try again.");
        return;
      }

      // Send notification (bell + push)
      notifyUser({
        userId: status.user_id,
        type: "status_reply",
        title: myProfile.display_name,
        body: `${myProfile.display_name} replied to your status: ${text}`,
      });

      // Reset state
      setSendingStatusReply(false);
      setStatusReplyText("");
      setShowStatusReplyInput(false);
      
      // Close status viewer and navigate to chat
      const targetConvoId = convoId;
      closeStatusViewer();
      setActiveId(targetConvoId);
      setMobileTab("chats");
      
    } catch (err: any) {
      setSendingStatusReply(false);
      setErrorMsg(err.message || "Something went wrong. Please try again.");
    }
  }

  function advanceStatus(dir: 1 | -1) {
    if (!statusViewerUserId) return;
    const list = statusViewerUserId === myProfile.id ? myStatuses : otherStatusesGrouped[statusViewerUserId] ?? [];
    const next = statusViewerIndex + dir;
    if (next < 0) return;
    if (next >= list.length) { closeStatusViewer(); return; }
    setStatusViewerIndex(next);
  }

  function pauseStatusTimer() { setStatusPaused(true); statusPausedRef.current = true; }
  function resumeStatusTimer() { setStatusPaused(false); statusPausedRef.current = false; }

  function handleStatusVideoMeta() {
    const el = statusVideoRef.current;
    if (!el || !isFinite(el.duration) || el.duration <= 0) return;
    const ms = Math.min(el.duration * 1000, STATUS_MAX_VIDEO_MS);
    statusDurationRef.current = ms;
    statusElapsedRef.current = 0;
    statusFrameStartRef.current = performance.now();
    setStatusProgress(0);
  }

  useEffect(() => {
    if (!statusViewerUserId) return;
    const list = statusViewerUserId === myProfile.id ? myStatuses : otherStatusesGrouped[statusViewerUserId] ?? [];
    const current = list[statusViewerIndex];
    if (!current) { closeStatusViewer(); return; }
    markStatusViewed(current.id);
    setShowStatusReplyInput(false); setStatusReplyText("");

    const isVideo = current.media_type === "video";
    statusDurationRef.current = isVideo ? STATUS_MAX_VIDEO_MS : STATUS_DURATION_MS;
    statusElapsedRef.current = 0;
    statusFrameStartRef.current = performance.now();
    setStatusProgress(0);
    setStatusPaused(false); statusPausedRef.current = false;

    if (statusRafRef.current) cancelAnimationFrame(statusRafRef.current);
    const tick = (now: number) => {
      if (statusPausedRef.current) {
        statusFrameStartRef.current = now;
      } else {
        statusElapsedRef.current += now - statusFrameStartRef.current;
        statusFrameStartRef.current = now;
        const pct = Math.min(100, (statusElapsedRef.current / statusDurationRef.current) * 100);
        setStatusProgress(pct);
        if (pct >= 100) { advanceStatus(1); return; }
      }
      statusRafRef.current = requestAnimationFrame(tick);
    };
    statusRafRef.current = requestAnimationFrame(tick);
    return () => { if (statusRafRef.current) cancelAnimationFrame(statusRafRef.current); };
  }, [statusViewerUserId, statusViewerIndex, activeStatusIdsKey]);

  async function startCall() {
    if (!active?.otherProfile || callStatus !== "idle") return;
    const peer = active.otherProfile;
    setCallPeer(peer); setCallStatus("outgoing");
    sendPushNotification({ userId: peer.id, title: myProfile.display_name, body: "Incoming call…", url: "/" });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setLocalStream(stream);
      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pc.ontrack = (e) => setRemoteStream(e.streams[0]);
      pc.onicecandidate = (e) => { if (e.candidate) sendToUser(peer.id, "ice-candidate", { candidate: e.candidate.toJSON() }); };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendToUser(peer.id, "offer", { from: myProfile.id, fromName: myProfile.display_name, fromUsername: myProfile.username, fromColor: myProfile.avatar_color, fromAvatar: myProfile.avatar_url, offer });
    } catch (err: any) {
      endCall(false);
      setErrorMsg("Could not access microphone to start call.");
    }
  }

  async function acceptCall() {
    if (!incomingOffer || !callPeer) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setLocalStream(stream);
      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pc.ontrack = (e) => setRemoteStream(e.streams[0]);
      pc.onicecandidate = (e) => { if (e.candidate) sendToUser(callPeer.id, "ice-candidate", { candidate: e.candidate.toJSON() }); };
      await pc.setRemoteDescription(new RTCSessionDescription(incomingOffer));
      for (const c of pendingCandidatesRef.current) { try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch {} }
      pendingCandidatesRef.current = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await sendToUser(callPeer.id, "answer", { answer });
      setCallStatus("connected");
    } catch (err: any) {
      declineCall();
      setErrorMsg("Could not connect the call. Please try again.");
    }
  }

  function declineCall() { endCall(true); }
  function toggleMic() { localStream?.getAudioTracks().forEach((t) => (t.enabled = !micOn)); setMicOn((v) => !v); }
  function formatCallTime(s: number) { const m = Math.floor(s / 60).toString().padStart(2, "0"); const sec = (s % 60).toString().padStart(2, "0"); return `${m}:${sec}`; }
  function messageById(id?: string | null) { if (!id) return null; return messages.find((m) => m.id === id) ?? null; }
  function previewForQuote(m: Message | null) { 
    if (!m) return "Message"; 
    if (m.is_deleted) return "This message was deleted";
    if (m.message_type === "image") return "📷 Photo"; 
    if (m.message_type === "voice") return "🎤 Voice message"; 
    const statusReply = decodeStatusReply(m.content);
    if (statusReply) return `↩️ Replied to status: ${statusReply.text}`;
    if (decodeStatusMention(m.content)) return "@ Mentioned you in a status";
    return m.content; 
  }

  function onBubbleTouchStart(e: React.TouchEvent, m: Message) {
    if (reactionPickerFor) setReactionPickerFor(null);
    swipeStartRef.current = { id: m.id, x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onBubbleTouchMove(e: React.TouchEvent, m: Message) {
    const start = swipeStartRef.current;
    if (!start || start.id !== m.id) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    if (Math.abs(dy) > Math.abs(dx)) return;
    const clamped = Math.max(0, Math.min(dx, SWIPE_REPLY_MAX));
    setSwipeState({ id: m.id, dx: clamped });
  }
  function onBubbleTouchEnd(m: Message) {
    const state = swipeState;
    swipeStartRef.current = null; setSwipeState(null);
    if (state && state.id === m.id && state.dx > SWIPE_REPLY_THRESHOLD) setReplyingTo(m);
  }

  const otherIsOnline = active?.otherProfile ? onlineIds.has(active.otherProfile.id) : false;
  const otherDisplayProfile = otherProfileFresh ?? active?.otherProfile ?? null;
  const activeStatusList = statusViewerUserId ? (statusViewerUserId === myProfile.id ? myStatuses : otherStatusesGrouped[statusViewerUserId] ?? []) : [];
  const activeStatusItem = activeStatusList[statusViewerIndex] ?? null;
  const activeStatusProfile = activeStatusItem?.profile ?? (statusViewerUserId === myProfile.id ? myProfile : active?.otherProfile) ?? null;

  useEffect(() => {
    if (!statusMusicAudioRef.current) statusMusicAudioRef.current = new Audio();
    const audio = statusMusicAudioRef.current;
    if (activeStatusItem?.music_stream_url) {
      const clipStart = activeStatusItem.music_start_sec ? Number(activeStatusItem.music_start_sec) : 0;
      const clipLen = activeStatusItem.music_duration_sec ? Number(activeStatusItem.music_duration_sec) : null;
      audio.src = activeStatusItem.music_stream_url;
      audio.currentTime = clipStart;
      audio.loop = clipLen ? false : (activeStatusItem.media_type === "text" || activeStatusItem.media_type === "image");
      audio.play().catch(() => {});
      const onTimeUpdate = () => {
        if (clipLen && audio.currentTime >= clipStart + clipLen) {
          if (activeStatusItem.media_type === "text" || activeStatusItem.media_type === "image") {
            audio.currentTime = clipStart;
          } else {
            audio.pause();
          }
        }
      };
      audio.addEventListener("timeupdate", onTimeUpdate);
      return () => { audio.pause(); audio.removeEventListener("timeupdate", onTimeUpdate); };
    } else {
      audio.pause();
      return () => { audio.pause(); };
    }
  }, [activeStatusItem?.id, activeStatusItem?.music_stream_url]);

  useEffect(() => {
    const audio = statusMusicAudioRef.current;
    if (!audio) return;
    if (statusPaused) audio.pause();
    else if (activeStatusItem?.music_stream_url) audio.play().catch(() => {});
  }, [statusPaused, activeStatusItem?.music_stream_url]);

  // Helper function to check if current user is connected to a specific user
  const isConnectedTo = useCallback((userId: string) => {
    return conversations.some(c => c.otherProfile?.id === userId);
  }, [conversations]);

  const startAvatarLongPress = useCallback((avatar: { url?: string | null; name: string; color: string }) => {
    if (!avatar.url) return;
    longPressFiredRef.current = false;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      setAvatarViewer({ url: avatar.url as string, name: avatar.name, color: avatar.color });
      if (navigator.vibrate) navigator.vibrate(12);
    }, 450);
  }, []);

  const cancelAvatarLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    setAvatarViewer(null);
  }, []);

  const handleAvatarClick = useCallback((e: React.MouseEvent | React.TouchEvent, onShortClick?: () => void) => {
    if (longPressFiredRef.current) {
      e.preventDefault();
      e.stopPropagation();
      longPressFiredRef.current = false;
      return;
    }
    onShortClick?.();
  }, []);

  return (
    <div
      className="relative flex w-full overflow-x-hidden bg-ink-900 text-white"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: "100%",
        height: "var(--app-height, 100dvh)",
        transform: "translateY(var(--app-offset-top, 0px))",
        overscrollBehavior: "none",
        fontFamily: "var(--app-font, 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif)",
        WebkitFontSmoothing: "antialiased",
        textSizeAdjust: "100%",
        WebkitTextSizeAdjust: "100%",
      } as React.CSSProperties}
    >
      <style>{`
        html, body {
          overscroll-behavior: none;
          -webkit-text-size-adjust: 100%;
          text-size-adjust: 100%;
        }
        * {
          -webkit-tap-highlight-color: transparent;
        }
        input, textarea {
          -webkit-appearance: none;
          appearance: none;
        }
        .no-callout {
          -webkit-touch-callout: none;
          -webkit-user-select: none;
          user-select: none;
        }
        svg {
          shape-rendering: geometricPrecision;
        }
        @keyframes typingDot {
          0%, 60%, 100% { opacity: 0.25; transform: translateY(0px); }
          30% { opacity: 1; transform: translateY(-5px); }
        }
        @keyframes ciSlideUp { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes ciSlideIn { from { opacity: 0; transform: translateX(28px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes ciLikePop { 0% { transform: scale(0.6); } 55% { transform: scale(1.25); } 100% { transform: scale(1); } }
        @keyframes ciSheetUp { from { opacity: 0; transform: translateY(40px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes floatSlow { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
        .animate-floatSlow { animation: floatSlow 4s ease-in-out infinite; }
        @keyframes statusFadeIn { from { opacity: 0; } to { opacity: 1; } }
        .status-fade-in { animation: statusFadeIn 160ms ease-out; }
        @keyframes statusHeartPop {
          0% { opacity: 0; transform: scale(0.4); }
          25% { opacity: 1; transform: scale(1.15); }
          40% { transform: scale(0.98); }
          80% { opacity: 1; transform: scale(1); }
          100% { opacity: 0; transform: scale(1); }
        }
        .status-heart-pop { display: inline-block; animation: statusHeartPop 700ms cubic-bezier(0.2, 0.9, 0.3, 1); filter: drop-shadow(0 4px 16px rgba(0,0,0,0.4)); }
        @keyframes scrollBtnPop { from { opacity: 0; transform: translateY(6px) scale(0.85); } to { opacity: 1; transform: translateY(0) scale(1); } }
      `}</style>
      <audio ref={remoteAudioRef} autoPlay />

      {errorMsg && <ErrorToast msg={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      {/* Article Reader Modal - same as before */}
      {activeArticle && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-ink-900">
          <div className="h-0.5 w-full bg-white/10">
            <div className="h-full bg-violet-light" style={{ width: `${readerProgress}%` }} />
          </div>
          
          <header className="flex items-center justify-between px-4 py-3 bg-ink-900/95 border-b border-white/5">
            <button 
              onClick={closeArticle} 
              className="flex h-9 w-9 items-center justify-center rounded-full text-mist hover:bg-white/5 hover:text-white"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              </svg>
            </button>
            <div className="flex items-center gap-2">
              <span className="flex items-center text-xs text-mist">
                {activeArticle.source}
                {isAiralanceSource(activeArticle.source) && <VerifiedBadge size={13} />}
              </span>
              <span className="text-xs text-mist">·</span>
              <span className="text-xs text-mist">{activeArticle.read_time}</span>
            </div>
            <div className="flex items-center gap-1">
              {isAiralanceSource(activeArticle.source) && myEmail && myEmail.toLowerCase() === (process.env.NEXT_PUBLIC_ADMIN_EMAIL || "").toLowerCase() && (
                <>
                  <button
                    onClick={() => openEditArticle(activeArticle)}
                    className="flex h-9 w-9 items-center justify-center rounded-full text-mist hover:bg-white/5 hover:text-white"
                    aria-label="Edit article"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                      <path d="M12 20h9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                  <button
                    onClick={() => setConfirmDeleteId(activeArticle.id)}
                    className="flex h-9 w-9 items-center justify-center rounded-full text-mist hover:bg-white/5 hover:text-red-400"
                    aria-label="Delete article"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                </>
              )}
              <button 
                onClick={() => {
                  if (navigator.share) {
                    navigator.share({
                      title: activeArticle.title,
                      text: activeArticle.title,
                      url: window.location.href,
                    });
                  }
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full text-mist hover:bg-white/5 hover:text-white"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>
            </div>
          </header>
          
          <div 
            className="flex-1 overflow-y-auto px-6 py-8"
            onScroll={handleReaderScroll}
          >
            <div className="mx-auto max-w-2xl">
              <span className="inline-block rounded-full bg-violet/20 px-3 py-1 text-xs font-semibold text-violet-light">
                {activeArticle.category}
              </span>
              
              <h1 className="mt-4 font-display text-2xl font-bold text-white leading-tight">
                {activeArticle.title}
              </h1>
              
              <div className="mt-3 flex items-center gap-3 text-sm text-mist">
                <span className="flex items-center">
                  {activeArticle.source}
                  {isAiralanceSource(activeArticle.source) && <VerifiedBadge size={14} />}
                </span>
                <span>·</span>
                <span>{activeArticle.read_time}</span>
                <span>·</span>
                <span>{new Date(activeArticle.created_at).toLocaleDateString()}</span>
                <span>·</span>
                <span className="text-teal">{formatViewCount(seededViewCount(activeArticle.id))}</span>
              </div>
              
              <div className="mt-6 h-48 w-full rounded-2xl overflow-hidden flex items-center justify-center bg-ink-800">
                {activeArticle.image_url ? (
                  <img 
                    src={activeArticle.image_url} 
                    alt={activeArticle.title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span 
                    className="flex h-full w-full items-center justify-center text-6xl"
                    style={{ background: activeArticle.thumb_gradient }}
                  >
                    {activeArticle.emoji}
                  </span>
                )}
              </div>
              
              <div className="mt-6 space-y-4 text-[15px] leading-relaxed text-white/80">
                {activeArticle.body.map((paragraph, index) => (
                  <p key={index}>{linkifyText(paragraph)}</p>
                ))}
              </div>

              {activeArticle.source_url && (
                <a
                  href={activeArticle.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-violet to-violet-light px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-violet/30"
                >
                  Read full story on {activeArticle.source}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <path d="M7 17L17 7M17 7H9M17 7v8" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Message Modal */}
      {editingMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-ink-800 p-6">
            <h3 className="mb-2 font-semibold text-white">Edit Message</h3>
            <textarea
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-white/5 p-3 text-sm text-white focus:outline-none focus:ring-2 focus:ring-violet"
              rows={3}
              autoFocus
            />
            <div className="mt-3 flex gap-2">
              <button onClick={() => setEditingMessage(null)} className="flex-1 rounded-full border border-white/10 py-2 text-sm text-mist hover:bg-white/5">
                Cancel
              </button>
              <button onClick={saveEditMessage} className="flex-1 rounded-full bg-violet py-2 text-sm text-white">
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Forward Message Modal */}
      {showForwardModal && forwardingMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-ink-800 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-semibold text-white">Forward to</h3>
              <button onClick={() => { setShowForwardModal(false); setForwardingMessage(null); }} className="text-mist hover:text-white">
                ✕
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto">
              {conversations.filter(c => c.id !== activeId).map(c => (
                <button
                  key={c.id}
                  onClick={() => forwardMessage(c.id)}
                  className="flex w-full items-center gap-3 rounded-lg p-2 hover:bg-white/5"
                >
                  <Avatar 
                    name={c.otherProfile?.display_name || 'Unknown'} 
                    color={c.otherProfile?.avatar_color || '#7C5CFF'} 
                    size={36}
                  />
                  <span className="text-sm text-white">{c.otherProfile?.display_name || 'Unknown'}</span>
                </button>
              ))}
              {conversations.filter(c => c.id !== activeId).length === 0 && (
                <p className="text-center text-sm text-mist">No other conversations to forward to</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Chat Search Modal */}
      {isSearchOpen && (
        <div className="fixed inset-0 z-50 bg-black/50" onClick={() => { setIsSearchOpen(false); setSearchQuery(""); setSearchResultsMessages([]); }}>
          <div className="mx-auto max-w-2xl bg-ink-900 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-semibold text-white">Search Messages</h3>
              <button onClick={() => { setIsSearchOpen(false); setSearchQuery(''); setSearchResultsMessages([]); }} className="text-mist hover:text-white">
                ✕
              </button>
            </div>
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => searchMessagesInChat(e.target.value)}
              placeholder="Search in this chat..."
              className="w-full rounded-lg border border-white/10 bg-white/5 p-3 text-sm text-white placeholder:text-white/25 focus:outline-none focus:ring-2 focus:ring-violet"
            />
            <div className="mt-4 max-h-96 overflow-y-auto">
              {searchResultsMessages.length > 0 ? (
                searchResultsMessages.map(msg => (
                  <div key={msg.id} className="rounded-lg p-3 text-sm hover:bg-white/5">
                    <p className={msg.is_deleted ? 'text-mist italic' : 'text-white'}>
                      {msg.is_deleted ? 'This message was deleted' : (decodeStatusReply(msg.content)?.text ?? msg.content)}
                    </p>
                    <p className="mt-1 text-xs text-mist">
                      {new Date(msg.created_at).toLocaleString()}
                    </p>
                  </div>
                ))
              ) : searchQuery.length >= 2 ? (
                <p className="text-center text-sm text-mist">No messages found</p>
              ) : (
                <p className="text-center text-sm text-mist">Type at least 2 characters to search</p>
              )}
            </div>
          </div>
        </div>
      )}

      {followSheet && (() => {
        const sheetUser = followSheetUser ?? myProfile;
        const isOwn = sheetUser.id === myProfile.id;
        const lists = followLists && followLists.ownerId === sheetUser.id ? followLists : null;
        const counts = isOwn
          ? { followers: myFollowerCount, following: myFollowingCount }
          : { followers: profileViewFollowerCount, following: profileViewFollowingCount };
        const q = followSearch.trim().toLowerCase();
        const fullList = lists ? lists[followSheet] : null;
        const shown = fullList ? fullList.filter((pr) => !q || pr.username.toLowerCase().includes(q) || pr.display_name.toLowerCase().includes(q)) : null;
        return (
          <div
            // over the profile view (z-60) when looking at someone else's lists
            className={`fixed inset-0 ${isOwn ? "z-[55]" : "z-[65]"} flex justify-center sm:items-center sm:p-6 sm:bg-black/60 sm:backdrop-blur-md`}
            onClick={() => setFollowSheet(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={followSheet === "followers" ? "Followers" : "Following"}
              onClick={(e) => e.stopPropagation()}
              className="flex h-full w-full max-w-md flex-col bg-ink-900 sm:h-[82vh] sm:rounded-3xl sm:border sm:border-white/10 sm:shadow-2xl"
              style={{ animation: "ciSlideIn 0.22s cubic-bezier(0.2, 0.9, 0.3, 1) both", paddingTop: "env(safe-area-inset-top)" }}
            >
              <div className="relative flex h-12 shrink-0 items-center justify-center px-2">
                <button onClick={() => setFollowSheet(null)} aria-label="Back" className="absolute left-2 flex h-9 w-9 items-center justify-center rounded-full text-white transition hover:bg-white/10">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                <p className="flex max-w-[65%] items-center font-display text-[16px] font-bold text-white">
                  <span className="truncate">{sheetUser.username}</span>
                  {isVerified(sheetUser.username, sheetUser.verified) && <VerifiedBadge size={14} />}
                </p>
              </div>

              <div className="grid shrink-0 grid-cols-2 border-b border-white/10">
                {(["followers", "following"] as const).map((tab) => {
                  const on = followSheet === tab;
                  const n = counts[tab];
                  return (
                    <button
                      key={tab}
                      onClick={() => { setFollowSheet(tab); setFollowSearch(""); }}
                      className={`relative py-3 text-[14px] font-semibold transition ${on ? "text-white" : "text-white/45 hover:text-white/70"}`}
                    >
                      <span className="tabular-nums">{n === null ? "" : `${formatCount(n)} `}</span>{tab}
                      {on && <span className="absolute inset-x-0 bottom-[-1px] h-[1.5px] bg-white" />}
                    </button>
                  );
                })}
              </div>

              <div className="shrink-0 px-4 pb-2 pt-3">
                <div className="flex h-9 items-center gap-2 rounded-xl bg-white/8 px-3">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" className="shrink-0 text-white/45"><circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" /><path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                  <input
                    value={followSearch}
                    onChange={(e) => setFollowSearch(e.target.value)}
                    placeholder="Search"
                    className="min-w-0 flex-1 bg-transparent text-[14px] text-white outline-none placeholder:text-white/40"
                  />
                  {followSearch && (
                    <button onClick={() => setFollowSearch("")} aria-label="Clear search" className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/40 text-ink-900">
                      <svg width="8" height="8" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" /></svg>
                    </button>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
                {shown === null ? (
                  Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                      <div className="h-12 w-12 animate-pulse rounded-full bg-white/10" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3 w-28 animate-pulse rounded bg-white/10" />
                        <div className="h-3 w-20 animate-pulse rounded bg-white/5" />
                      </div>
                      <div className="h-8 w-24 animate-pulse rounded-lg bg-white/10" />
                    </div>
                  ))
                ) : shown.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-8 pb-16 text-center">
                    <p className="text-[15px] font-semibold text-white">
                      {q ? "No results found" : followSheet === "followers" ? "No followers yet" : "Not following anyone yet"}
                    </p>
                    <p className="mt-1 text-[13px] text-white/50">
                      {q
                        ? "Try a different name or username."
                        : isOwn
                        ? followSheet === "followers" ? "When someone follows you, they'll show up here." : "People you follow will show up here."
                        : "Nothing to show here yet."}
                    </p>
                  </div>
                ) : (
                  <>
                    <p className="px-4 pb-1 pt-2 text-[14px] font-semibold text-white">{followSheet === "followers" ? "All followers" : "All following"}</p>
                    {shown.map((pr) => {
                      const isMeRow = pr.id === myProfile.id;
                      const iFollow = myFollowingIds.has(pr.id);
                      const followsMe = myFollowerIds.has(pr.id);
                      return (
                        <div key={pr.id} className="flex items-center gap-3 px-4 py-2">
                          <button
                            onClick={() => {
                              if (isOwn) { openProfileView(pr); return; }
                              // another person's list: leave it and open that profile (or go to my own tab)
                              setFollowSheet(null);
                              if (isMeRow) { closeProfileView(); setMobileTab("profile"); } else openProfileView(pr);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <Avatar name={pr.display_name} color={pr.avatar_color} avatarUrl={pr.avatar_url} size={48} />
                            <div className="min-w-0 leading-tight">
                              <p className="flex items-center truncate text-[14px] font-semibold text-white">
                                <span className="truncate">{pr.display_name}</span>
                                {isVerified(pr.username, pr.verified) && <VerifiedBadge size={13} />}
                              </p>
                              <p className="mt-0.5 truncate text-[14px] text-white/50">{pr.username}</p>
                            </div>
                          </button>
                          {!isMeRow && (
                            <button
                              onClick={() => (iFollow ? setUnfollowTarget(pr) : toggleFollowFromList(pr))}
                              disabled={followBusyId === pr.id}
                              className={`h-8 min-w-[96px] shrink-0 rounded-lg px-4 text-[13.5px] font-semibold text-white transition active:scale-95 disabled:opacity-60 ${
                                iFollow ? "bg-white/10 hover:bg-white/15" : "bg-[#E54E60] hover:bg-[#EC5C6D]"
                              }`}
                            >
                              {followBusyId === pr.id ? "…" : iFollow ? "Following" : followsMe ? "Follow back" : "Follow"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {unfollowTarget && (
        <div
          className="fixed inset-0 z-[66] flex items-end justify-center sm:items-center sm:p-6"
          style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)", animation: "statusFadeIn 160ms ease-out" }}
          onClick={() => setUnfollowTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-t-3xl border border-white/10 bg-ink-800 px-4 pt-3 shadow-2xl sm:rounded-3xl sm:pt-5"
            style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))", animation: "ciSheetUp 0.26s cubic-bezier(0.2, 0.9, 0.3, 1) both" }}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/15 sm:hidden" />
            <div className="flex flex-col items-center pb-4 text-center">
              <Avatar name={unfollowTarget.display_name} color={unfollowTarget.avatar_color} avatarUrl={unfollowTarget.avatar_url} size={64} />
              <p className="mt-3 text-[14px] text-white/70">Unfollow @{unfollowTarget.username}?</p>
            </div>
            <div className="h-px w-full bg-white/10" />
            <button
              onClick={() => { const t = unfollowTarget; setUnfollowTarget(null); toggleFollowFromList(t); }}
              className="w-full py-3.5 text-[15px] font-semibold text-red-400 transition hover:bg-white/5"
            >
              Unfollow
            </button>
            <div className="h-px w-full bg-white/10" />
            <button onClick={() => setUnfollowTarget(null)} className="w-full py-3.5 text-[15px] text-white transition hover:bg-white/5">
              Cancel
            </button>
          </div>
        </div>
      )}

      {profileView && (
        <div className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-ink-900">
          <div
            className="pointer-events-none absolute left-1/2 top-0 h-64 w-64 -translate-x-1/2 rounded-full opacity-25"
            style={{ background: `radial-gradient(circle, ${profileView.avatar_color ?? "#7C5CFF"} 0%, transparent 70%)` }}
          />
          <header className="relative z-10 flex items-center justify-between px-4 py-4">
            <button onClick={closeProfileView} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/5 text-mist transition hover:bg-white/10 hover:text-white" aria-label="Back">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <p className="text-sm font-semibold text-white/70 tx2">@{profileView.username}</p>
            <button
              onClick={() => setProfileMenuOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/5 text-mist transition hover:bg-white/10 hover:text-white"
              aria-label="More"
              aria-haspopup="dialog"
              aria-expanded={profileMenuOpen}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
            </button>
          </header>
          <div className="relative z-10 flex flex-col items-center px-6 pt-2 pb-6 text-center" style={{ animation: "ciSlideUp 0.3s ease-out forwards" }}>
            <div className="relative">
              <div className="rounded-full p-[3px]" style={{ background: onlineIds.has(profileView.id) ? "linear-gradient(135deg, #7C5CFF, #22D3B8)" : "rgba(255,255,255,0.12)" }}>
                <div className="rounded-full bg-ink-900 p-[3px]">
                  <Avatar name={profileView.display_name} color={profileView.avatar_color} avatarUrl={profileView.avatar_url} size={104} />
                </div>
              </div>
              {onlineIds.has(profileView.id) && (
                <span className="absolute bottom-2 right-2 h-4 w-4 rounded-full border-[3px] border-ink-900 bg-teal" />
              )}
            </div>
            <h2 className="mt-4 flex items-center font-display text-xl font-bold text-white tx1">
              {profileView.display_name}
              {isVerified(profileView.username, profileView.verified) && <VerifiedBadge size={18} />}
            </h2>
            <p className="text-sm text-white/40 tx2">@{profileView.username}</p>
            <div
              className="mt-3 flex items-center gap-1.5 rounded-full border px-3 py-1"
              style={{
                borderColor: onlineIds.has(profileView.id) ? "rgba(34,211,184,0.28)" : "rgba(255,255,255,0.1)",
                background: onlineIds.has(profileView.id) ? "rgba(34,211,184,0.08)" : "rgba(255,255,255,0.04)",
              }}
            >
              <span className="relative flex h-2 w-2">
                {onlineIds.has(profileView.id) && (
                  <span className="absolute inset-0 animate-ping rounded-full bg-teal opacity-60" />
                )}
                <span className="relative h-2 w-2 rounded-full" style={{ background: onlineIds.has(profileView.id) ? "#22D3B8" : "rgba(255,255,255,0.3)" }} />
              </span>
              <span className="text-[11.5px] font-medium" style={{ color: onlineIds.has(profileView.id) ? "#22D3B8" : "rgba(255,255,255,0.45)" }}>
                {onlineIds.has(profileView.id) ? "Active now" : profileView.last_seen ? `Last seen ${formatLastSeen(profileView.last_seen)}` : "Offline"}
              </span>
            </div>
            {(() => {
              // Only people who are connected with each other can open the lists;
              // everyone else just sees the numbers.
              const canOpenLists = profileViewStatus === "connected";
              const items: { key: string; label: string; n: number | null; list?: "followers" | "following" }[] = [
                { key: "followers", label: "Followers", n: profileViewFollowerCount, list: "followers" },
                { key: "following", label: "Following", n: profileViewFollowingCount, list: "following" },
                { key: "status", label: "Status", n: profileViewStatusCount },
              ];
              return (
                <div className="mt-5 flex items-center gap-6">
                  {items.map((it, i) => {
                    const inner = (
                      <>
                        <span className="flex h-6 items-center text-[17px] font-bold text-white tx1 tabular-nums">{it.n === null ? <CountSkeleton /> : formatCount(it.n)}</span>
                        <span className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-white/40 tx2">{it.label}</span>
                      </>
                    );
                    return (
                      <Fragment key={it.key}>
                        {i > 0 && <div className="h-8 w-px bg-white/8" />}
                        {it.list && canOpenLists ? (
                          <button onClick={() => openFollowSheet(it.list!, profileView)} aria-label={`View ${it.label.toLowerCase()}`} className="flex flex-col items-center transition active:opacity-60">
                            {inner}
                          </button>
                        ) : (
                          <div className="flex flex-col items-center">{inner}</div>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              );
            })()}
            <div className="mt-6 flex items-center justify-center gap-1.5">
              <button
                onClick={() => toggleFollow(profileView)}
                disabled={followToggling}
                className={`h-[46px] w-[170px] rounded-xl text-[15px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60 ${
                  profileViewFollowing ? "bg-[#2E2E2E] ring-1 ring-inset ring-white/[0.06] hover:bg-[#3A3A3A]" : "bg-[#E54E60] shadow-[0_8px_20px_-8px_rgba(229,78,96,0.65)] hover:bg-[#EC5C6D]"
                }`}
              >
                {followToggling ? "…" : profileViewFollowing ? "Following" : "Follow"}
              </button>

              {profileViewStatus === "loading" && (
                <div className="h-[46px] w-[46px] shrink-0 animate-pulse rounded-xl bg-[#2E2E2E] ring-1 ring-inset ring-white/[0.06]" aria-busy="true" aria-label="Loading" />
              )}
              {profileViewStatus === "none" && (
                <button onClick={() => { setConnectPopupTarget(profileView); setConnectPopupMode("ask"); }} aria-label="Connect" className="flex h-[46px] w-[46px] shrink-0 flex-col items-center justify-center gap-[3px] rounded-xl bg-[#2E2E2E] ring-1 ring-inset ring-white/[0.06] text-white transition active:scale-95 hover:bg-[#3A3A3A]">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="9" cy="7" r="4" stroke="currentColor" strokeWidth="1.8" /><path d="M19 8v6M22 11h-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  <span className="text-[9px] font-medium leading-none">Connect</span>
                </button>
              )}
              {profileViewStatus === "pending" && (
                <button disabled aria-label="Request sent" className="flex h-[46px] w-[46px] shrink-0 flex-col items-center justify-center gap-[3px] rounded-xl bg-[#2E2E2E] ring-1 ring-inset ring-white/[0.06] text-white transition active:scale-95 text-white/60 active:scale-100">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M12 7v5l3 3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" /></svg>
                  <span className="text-[9px] font-medium leading-none">Pending</span>
                </button>
              )}
              {profileViewStatus === "declined" && (
                <button onClick={() => { setConnectPopupTarget(profileView); setConnectPopupMode("declined"); }} aria-label="Request declined" className="flex h-[46px] w-[46px] shrink-0 flex-col items-center justify-center gap-[3px] rounded-xl bg-[#2E2E2E] ring-1 ring-inset ring-white/[0.06] text-white transition active:scale-95 !text-red-400 hover:bg-[#3A3A3A]">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" /><path d="M5.5 5.5l13 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  <span className="text-[9px] font-medium leading-none">Declined</span>
                </button>
              )}
              {profileViewStatus === "connected" && (
                <button onClick={goToProfileChat} disabled={startingProfileChat} aria-label="Message" className="flex h-[46px] w-[46px] shrink-0 flex-col items-center justify-center gap-[3px] rounded-xl bg-[#2E2E2E] ring-1 ring-inset ring-white/[0.06] text-white transition active:scale-95 hover:bg-[#3A3A3A] disabled:opacity-60">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.35 0-2.62-.32-3.75-.9L3 21l1.9-5.75A8.47 8.47 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
                  <span className="text-[9px] font-medium leading-none">Message</span>
                </button>
              )}

              <button
                onClick={() => setProfileMenuOpen(true)}
                aria-label="More options"
                aria-haspopup="dialog"
                className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl bg-[#2E2E2E] ring-1 ring-inset ring-white/[0.06] text-white transition hover:bg-[#3A3A3A] active:scale-95"
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M1.5 3.5h9L6 9.5z" /></svg>
              </button>
            </div>
            {profileView.bio && (
              <p className="mt-4 max-w-xs whitespace-pre-wrap text-sm leading-relaxed text-white/60 tx2">{profileView.bio}</p>
            )}
            {profileView.bio_link && (
              <a
                href={profileView.bio_link.startsWith("http") ? profileView.bio_link : `https://${profileView.bio_link}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-semibold text-teal"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07l-1.5 1.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.5-1.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                {profileView.bio_link.replace(/^https?:\/\//, "")}
              </a>
            )}
            {profileViewMutuals.count > 0 && (
              <div className="mt-4 flex items-center gap-2">
                <div className="flex -space-x-2">
                  {profileViewMutuals.profiles.map((p) => (
                    <div key={p.id} className="rounded-full border-2 border-ink-900">
                      <Avatar name={p.display_name} color={p.avatar_color} avatarUrl={p.avatar_url} size={24} />
                    </div>
                  ))}
                </div>
                <p className="text-[12px] text-white/40 tx2">
                  Connected with <span className="text-white/70 tx2">{profileViewMutuals.profiles.map((p) => p.display_name).join(", ")}</span>
                  {profileViewMutuals.count > profileViewMutuals.profiles.length ? ` +${profileViewMutuals.count - profileViewMutuals.profiles.length}` : ""}
                </p>
              </div>
            )}
          </div>
          {myEmail && myEmail.toLowerCase() === (process.env.NEXT_PUBLIC_ADMIN_EMAIL || "").toLowerCase() && (
            <div className="relative z-10 px-6 pb-8">
              {isVerified(profileView.username, false) ? (
                <p className="text-center text-[11px] text-mist">This account is verified by default and can't be changed here.</p>
              ) : profileView.verified ? (
                <button
                  onClick={() => setVerification(profileView, false)}
                  disabled={grantingVerification}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full border border-red-500/25 bg-red-500/10 py-3 text-sm font-semibold text-red-400 disabled:opacity-50"
                >
                  {grantingVerification ? "Updating…" : "Remove Verification"}
                </button>
              ) : (
                <button
                  onClick={() => setVerification(profileView, true)}
                  disabled={grantingVerification}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full border border-violet/30 bg-violet/10 py-3 text-sm font-semibold text-violet-light disabled:opacity-50"
                >
                  {grantingVerification ? "Verifying…" : "Grant Verification"}
                </button>
              )}
            </div>
          )}

          {profileMenuOpen && (
            <div
              className="fixed inset-0 z-30 flex items-end justify-center sm:items-center sm:p-6"
              style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)", animation: "statusFadeIn 160ms ease-out" }}
              onClick={() => setProfileMenuOpen(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Profile options"
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-t-3xl border border-white/10 bg-ink-800 px-4 pt-3 shadow-2xl sm:rounded-3xl sm:pt-4"
                style={{ paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))", animation: "ciSheetUp 0.26s cubic-bezier(0.2, 0.9, 0.3, 1) both" }}
              >
                <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 sm:hidden" />
                <div className="flex items-center gap-3 px-1 pb-3">
                  <Avatar name={profileView.display_name} color={profileView.avatar_color} avatarUrl={profileView.avatar_url} size={40} />
                  <div className="min-w-0">
                    <p className="flex items-center truncate font-display text-[15px] font-bold text-white tx1">
                      {profileView.display_name}
                      {isVerified(profileView.username, profileView.verified) && <VerifiedBadge size={14} />}
                    </p>
                    <p className="truncate text-xs text-mist">@{profileView.username}</p>
                  </div>
                </div>
                <div className="h-px w-full bg-white/10" />
                <button
                  onClick={() => toggleProfileBlock(profileView)}
                  disabled={blockToggling}
                  className="mt-3 flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition hover:bg-red-500/10 active:bg-red-500/10 disabled:opacity-50"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-red-400">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" /><path d="M5.5 5.5l13 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  </span>
                  <span className="text-[14.5px] font-semibold text-red-400">
                    {blockToggling ? "Please wait…" : profileViewBlocked ? "Unblock User" : "Block User"}
                  </span>
                </button>
                <button
                  onClick={() => setProfileMenuOpen(false)}
                  className="mt-2 w-full rounded-full border border-white/10 py-3 text-sm font-semibold text-mist transition hover:border-white/30 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {connectPopupTarget && connectPopupMode && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-6" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)" }}>
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-ink-800 p-6 shadow-2xl">
            <div className="flex flex-col items-center gap-3 pb-5">
              <Avatar name={connectPopupTarget.display_name} color={connectPopupTarget.avatar_color} size={72} avatarUrl={connectPopupTarget.avatar_url} />
              <div className="text-center">
                <p className="flex items-center justify-center font-display text-lg font-bold text-white">
                  {connectPopupTarget.display_name}
                  {isVerified(connectPopupTarget.username, connectPopupTarget.verified) && <VerifiedBadge size={16} />}
                </p>
                <p className="text-sm text-mist">@{connectPopupTarget.username}</p>
              </div>
            </div>
            <div className="mb-6 h-px w-full bg-white/10" />
            {connectPopupMode === "ask" && (
              <>
                <p className="mb-6 text-center text-sm text-[color:var(--color-text)]/80">Do you want to connect with <span className="font-semibold text-white tx1">{connectPopupTarget.display_name}</span>?</p>
                <div className="flex gap-3">
                  <button onClick={closeConnectPopup} className="flex-1 rounded-full border border-white/10 py-3 text-sm font-semibold text-mist transition hover:border-white/30 hover:text-white">Cancel</button>
                  <button onClick={confirmConnect} disabled={connectSending} className="flex-1 rounded-full bg-gradient-to-r from-violet to-violet-light py-3 text-sm font-semibold text-white shadow-lg shadow-violet/30 transition hover:shadow-violet/50 disabled:opacity-50">
                    {connectSending ? "Sending…" : "Yes, Connect"}
                  </button>
                </div>
              </>
            )}
            {connectPopupMode === "pending" && (
              <>
                <div className="mb-6 flex flex-col items-center gap-2">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-violet/15 text-2xl">⏳</span>
                  <p className="text-center text-sm text-[color:var(--color-text)]/80">You already sent a request to <span className="font-semibold text-white tx1">{connectPopupTarget.display_name}</span>. Waiting for them to accept.</p>
                </div>
                <button onClick={closeConnectPopup} className="w-full rounded-full border border-white/10 py-3 text-sm font-semibold text-mist transition hover:border-white/30 hover:text-white">OK</button>
              </>
            )}
            {connectPopupMode === "declined" && (
              <>
                <div className="mb-6 flex flex-col items-center gap-2">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/15 text-2xl">😔</span>
                  <p className="text-center text-sm text-[color:var(--color-text)]/80"><span className="font-semibold text-white tx1">{connectPopupTarget.display_name}</span> has declined your request.</p>
                </div>
                <button onClick={closeConnectPopup} className="w-full rounded-full border border-white/10 py-3 text-sm font-semibold text-mist transition hover:border-white/30 hover:text-white">OK</button>
              </>
            )}
          </div>
        </div>
      )}

      {deleteChatTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-6" style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)" }} onClick={() => setDeleteChatTarget(null)}>
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-ink-800 p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-5 flex flex-col items-center gap-3 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-red-500/15 text-red-400">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7h12Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
              </span>
              <div>
                <p className="font-display text-lg font-bold text-white">Delete chat with {deleteChatTarget.name}?</p>
                <p className="mt-1 text-sm text-mist">This removes it from your chat list. {deleteChatTarget.name} will still see the conversation on their side.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setDeleteChatTarget(null)} className="flex-1 rounded-full border border-white/10 py-3 text-sm font-semibold text-mist transition hover:border-white/30 hover:text-white">Cancel</button>
              <button
                onClick={() => { deleteConversation(deleteChatTarget.id); setDeleteChatTarget(null); }}
                className="flex-1 rounded-full bg-red-500 py-3 text-sm font-semibold text-white shadow-lg shadow-red-500/30 transition hover:bg-red-600"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {callStatus !== "idle" && callPeer && (
        <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#07080D]">
          <div className="pointer-events-none absolute inset-0 bg-aurora" />
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                "radial-gradient(ellipse 70% 50% at 50% 8%, rgba(124,92,255,0.22), transparent 60%), radial-gradient(ellipse 60% 45% at 85% 95%, rgba(34,211,184,0.10), transparent 60%), radial-gradient(circle at 1px 1px, rgba(255,255,255,0.035) 1px, transparent 0)",
              backgroundSize: "auto, auto, 26px 26px",
            }}
          />
          <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="relative flex items-center justify-center">
              {callStatus !== "connected" && (
                <>
                  <span className="absolute h-[150px] w-[150px] animate-ping rounded-full bg-violet/15" style={{ animationDuration: "2.2s" }} />
                  <span className="absolute h-[150px] w-[150px] rounded-full ring-1 ring-violet/25" />
                </>
              )}
              <div className={`rounded-full ${callStatus === "connected" ? "shadow-[0_0_0_3px_rgba(34,211,184,0.25),0_0_40px_-6px_rgba(34,211,184,0.35)]" : "shadow-[0_0_0_3px_rgba(124,92,255,0.3),0_0_50px_-4px_rgba(124,92,255,0.45)]"}`}>
                <Avatar name={callPeer.display_name} color={callPeer.avatar_color} size={120} avatarUrl={callPeer.avatar_url} />
              </div>
            </div>
            <p className="mt-6 flex items-center gap-1 font-display text-xl font-bold tracking-[-0.01em] text-white">
              {callPeer.display_name}{isVerified(callPeer.username, callPeer.verified) && <VerifiedBadge size={18} />}
            </p>
            <p className={`mt-2 text-sm ${callStatus === "connected" ? "font-medium text-teal" : "text-mist"}`}>
              {callStatus === "outgoing" && "Calling…"}
              {callStatus === "incoming" && "Incoming call…"}
              {callStatus === "connected" && formatCallTime(callSeconds)}
            </p>
          </div>
          <div className="relative z-10 flex items-center justify-center gap-6 pb-14">
            {callStatus === "incoming" ? (
              <>
                <button onClick={declineCall} className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500 text-white shadow-[0_4px_24px_-4px_rgba(239,68,68,0.6)] ring-1 ring-white/10 transition-transform hover:scale-105 active:scale-95" aria-label="Decline">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="white" strokeWidth="2.2" strokeLinecap="round" /></svg>
                </button>
                <button onClick={acceptCall} className="flex h-16 w-16 items-center justify-center rounded-full bg-teal text-white shadow-[0_4px_24px_-4px_rgba(34,211,184,0.65)] ring-1 ring-white/10 transition-transform hover:scale-105 active:scale-95" aria-label="Accept">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M4 5c0-1 1-2 2-2l3 3-1.5 3a13 13 0 0 0 6.5 6.5l3-1.5 3 3c0 1-1 2-2 2C11 19 5 13 4 5Z" stroke="white" strokeWidth="1.8" strokeLinejoin="round" /></svg>
                </button>
              </>
            ) : (
              <>
                {callStatus === "connected" && (
                  <button onClick={toggleMic} className={`flex h-14 w-14 items-center justify-center rounded-full shadow-lg ring-1 ring-white/10 backdrop-blur-xl transition-transform hover:scale-105 active:scale-95 ${micOn ? "bg-white/[0.08] text-white" : "bg-white text-ink-900"}`}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><rect x="9" y="3" width="6" height="10" rx="3" stroke="currentColor" strokeWidth="1.8" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  </button>
                )}
                <button onClick={() => endCall(true)} className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500 text-white shadow-[0_4px_24px_-4px_rgba(239,68,68,0.6)] ring-1 ring-white/10 transition-transform hover:scale-105 active:scale-95" aria-label="End call">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="white" strokeWidth="2.2" strokeLinecap="round" /></svg>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {statusViewerUserId && activeStatusItem && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black transition-[opacity,transform] duration-200 ease-out"
          style={{
            opacity: statusClosing ? 0 : statusEntering ? 0 : Math.max(0.25, 1 - statusDragY / 260),
            transform: statusEntering
              ? "scale(0.94)"
              : statusClosing
                ? "scale(0.96)"
                : `translateY(${statusDragY}px) scale(${1 - Math.min(statusDragY, 220) / 2200})`,
          }}
          onPointerDown={onStatusDragStart}
          onPointerMove={onStatusDragMove}
          onPointerUp={onStatusDragEnd}
          onPointerCancel={onStatusDragEnd}
        >
          <div className="flex gap-1 px-3 pt-3">
            {activeStatusList.map((s, i) => (
              <div key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
                <div
                  className="h-full bg-white"
                  style={{
                    width: i < statusViewerIndex ? "100%" : i > statusViewerIndex ? "0%" : `${statusProgress}%`,
                    transition: i === statusViewerIndex ? "none" : "width 150ms ease-out",
                  }}
                />
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3 px-4 py-3">
            <Avatar name={activeStatusProfile?.display_name ?? ""} color={activeStatusProfile?.avatar_color ?? "#7C5CFF"} avatarUrl={activeStatusProfile?.avatar_url} size={36} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center text-sm font-semibold text-white">
                <span className="truncate">{activeStatusProfile?.display_name}</span>
                {isVerified(activeStatusProfile?.username, activeStatusProfile?.verified) && <VerifiedBadge />}
              </p>
              <p className="text-xs text-white/60">{formatLastSeen(activeStatusItem.created_at)}</p>
            </div>
            {activeStatusItem.music_title && (
              <div className="flex max-w-[38%] items-center gap-1.5 rounded-full bg-black/30 px-2.5 py-1 backdrop-blur-sm">
                <span className="text-xs">🎵</span>
                <div className="min-w-0 overflow-hidden">
                  <p className="truncate text-[11px] font-medium text-white">{activeStatusItem.music_title}</p>
                </div>
              </div>
            )}
            {activeStatusItem.media_type === "video" && activeStatusItem.media_url && (
              <button
                onClick={(e) => { e.stopPropagation(); setStatusVideoMuted((v) => !v); }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10"
                aria-label={statusVideoMuted ? "Unmute" : "Mute"}
              >
                {statusVideoMuted ? (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" /><path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                )}
              </button>
            )}
            {activeStatusItem.user_id === myProfile.id && (
              <button onClick={(e) => { e.stopPropagation(); deleteStatus(activeStatusItem.id); }} onPointerDown={(e) => e.stopPropagation()} className="text-xs font-medium text-white/70 hover:text-white">Delete</button>
            )}
            <button onClick={(e) => { e.stopPropagation(); closeStatusViewer(); }} onPointerDown={(e) => e.stopPropagation()} className="px-2 text-xl leading-none text-white" aria-label="Close">✕</button>
          </div>
          <div className="relative flex flex-1 items-center justify-center overflow-hidden" onClick={onStatusMediaTap}>
            <button
              className="absolute left-0 top-0 z-10 h-full w-[28%]"
              onClick={(e) => { e.stopPropagation(); advanceStatus(-1); }}
              aria-label="Previous status"
            />
            <button
              className="absolute right-0 top-0 z-10 h-full w-[28%]"
              onClick={(e) => { e.stopPropagation(); advanceStatus(1); }}
              aria-label="Next status"
            />
            {activeStatusItem.user_id === myProfile.id && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center pb-3">
                <button
                  onClick={(e) => { e.stopPropagation(); openStatusViewersList(activeStatusItem.id); }}
                  onPointerDown={(e) => { e.stopPropagation(); onStatusViewersBarPointerDown(e); }}
                  onPointerMove={(e) => { e.stopPropagation(); onStatusViewersBarPointerMove(e, activeStatusItem.id); }}
                  onPointerUp={(e) => { e.stopPropagation(); onStatusViewersBarPointerUp(); }}
                  className="pointer-events-auto touch-none px-6 py-2"
                  aria-label="Tap or swipe up to see who viewed"
                >
                  <span
                    className="flex items-center gap-2 rounded-full border border-white/25 bg-white/15 py-2 pl-3.5 pr-3 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_30px_-10px_rgba(0,0,0,0.6)] transition active:scale-95"
                    style={{ backdropFilter: "blur(20px) saturate(160%)", WebkitBackdropFilter: "blur(20px) saturate(160%)" }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" /></svg>
                    <span className="tabular-nums">{myStatusViewCounts[activeStatusItem.id] ?? 0} {(myStatusViewCounts[activeStatusItem.id] ?? 0) === 1 ? "view" : "views"}</span>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" className="opacity-70"><path d="M6 15l6-6 6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </span>
                </button>
              </div>
            )}
            {statusMediaLoading && (
              <div className="absolute inset-0 z-[5] animate-pulse bg-white/[0.07]" aria-busy="true" aria-label="Loading status" />
            )}
            {statusHeartBurst && (
              <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                <span className="status-heart-pop"><HeartSuit size={104} filled /></span>
              </div>
            )}
            <div
              key={activeStatusItem.id}
              className="flex h-full w-full items-center justify-center status-fade-in"
            >
              {activeStatusItem.media_type === "video" && activeStatusItem.media_url ? (
                <video
                  ref={statusVideoRef}
                  src={activeStatusItem.media_url}
                  className="max-h-full max-w-full object-contain"
                  autoPlay
                  playsInline
                  muted={statusVideoMuted}
                  onLoadStart={() => setStatusMediaLoading(true)}
                  onLoadedMetadata={handleStatusVideoMeta}
                  onCanPlay={() => setStatusMediaLoading(false)}
                  onEnded={() => advanceStatus(1)}
                />
              ) : activeStatusItem.media_url ? (
                <img
                  src={activeStatusItem.media_url}
                  alt="Status"
                  className="max-h-full max-w-full object-contain"
                  onLoad={() => setStatusMediaLoading(false)}
                  onLoadStart={() => setStatusMediaLoading(true)}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center p-8" style={{ background: activeStatusItem.bg_color ?? "#7C5CFF" }}>
                  <p className="break-words text-center text-2xl font-semibold text-white">{activeStatusItem.text_content}</p>
                </div>
              )}
            </div>
          </div>

          {/* Footer with proper connection check */}
          {activeStatusItem.user_id === myProfile.id ? null : (
            <div className="flex items-center gap-2 px-4 pb-4 pt-2">
              {(() => {
                // Check if connected
                const connected = isConnectedTo(activeStatusItem.user_id);
                
                if (!connected) {
                  return (
                    <button
                      onClick={() => {
                        const statusOwner = statuses.find(s => s.id === activeStatusItem.id)?.profile;
                        if (statusOwner) {
                          closeStatusViewer();
                          setConnectPopupTarget(statusOwner);
                          setConnectPopupMode("ask");
                        }
                      }}
                      className="flex-1 rounded-full bg-gradient-to-r from-violet to-violet-light px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-violet/30"
                    >
                      Connect to reply
                    </button>
                  );
                }
                
                return (
                  <>
                    {!showStatusReplyInput ? (
                      <button
                        onClick={() => { setShowStatusReplyInput(true); pauseStatusTimer(); }}
                        className="flex-1 rounded-full border border-white/30 px-4 py-2.5 text-left text-sm text-white/70"
                      >
                        Reply to status…
                      </button>
                    ) : (
                      <form
                        onSubmit={(e) => { e.preventDefault(); sendStatusReply(activeStatusItem); }}
                        className="flex flex-1 items-center gap-2"
                      >
                        <input
                          autoFocus
                          value={statusReplyText}
                          onChange={(e) => setStatusReplyText(e.target.value)}
                          onBlur={() => { if (!statusReplyText.trim()) { setShowStatusReplyInput(false); resumeStatusTimer(); } }}
                          placeholder="Reply to status…"
                          className="flex-1 rounded-full border border-white/30 bg-transparent px-4 py-2.5 text-sm text-white placeholder:text-white/50 outline-none"
                        />
                        <button
                          type="submit"
                          disabled={!statusReplyText.trim() || sendingStatusReply}
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-violet text-white disabled:opacity-40"
                          aria-label="Send reply"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M4 12h16M13 6l6 6-6 6" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        </button>
                      </form>
                    )}
                    <button
                      onClick={() => toggleStatusLike(activeStatusItem)}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 transition active:scale-90"
                      style={{ backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)" }}
                      aria-label={myLikedStatusIds.has(activeStatusItem.id) ? "Unlike status" : "Like status"}
                    >
                      <span key={myLikedStatusIds.has(activeStatusItem.id) ? "liked" : "not-liked"} style={myLikedStatusIds.has(activeStatusItem.id) ? { animation: "ciLikePop 0.32s cubic-bezier(0.2, 0.9, 0.3, 1)" } : undefined} className="flex">
                        <HeartSuit size={22} filled={myLikedStatusIds.has(activeStatusItem.id)} />
                      </span>
                    </button>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {statusViewersOpen && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60" onClick={closeStatusViewersList}>
          <div
            className="w-full max-w-md rounded-t-3xl border-t border-white/15 bg-ink-900/70 pb-6 pt-3 shadow-[0_-20px_60px_-20px_rgba(0,0,0,0.7)]"
            style={{ backdropFilter: "blur(28px) saturate(160%)", WebkitBackdropFilter: "blur(28px) saturate(160%)", animation: "ciSheetUp 0.26s cubic-bezier(0.2, 0.9, 0.3, 1) both" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <p className="px-5 pb-2 text-sm font-semibold text-white">
              {statusViewersList.length} {statusViewersList.length === 1 ? "view" : "views"}
            </p>
            <div className="max-h-80 overflow-y-auto px-2">
              {statusViewersList.length === 0 && statusViewersLoading ? (
                <PersonRowsSkeleton count={4} />
              ) : statusViewersList.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-mist">No views yet.</p>
              ) : (
                statusViewersList.map((v) => (
                  <div key={v.viewer_id} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
                    <Avatar name={v.profile?.display_name ?? "Unknown"} color={v.profile?.avatar_color ?? "#7C5CFF"} avatarUrl={v.profile?.avatar_url} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center truncate text-sm font-medium text-white">
                        <span className="truncate">{v.profile?.display_name ?? "Unknown"}</span>
                        {isVerified(v.profile?.username, v.profile?.verified) && <VerifiedBadge />}
                      </p>
                      <p className="text-xs text-mist">{formatLastSeen(v.created_at)}</p>
                    </div>
                    {v.liked && <span className="flex" aria-label="Liked"><HeartSuit size={20} filled /></span>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showMentionPicker && (
        <div className="fixed inset-0 z-[65] flex items-end justify-center bg-black/60" onClick={closeMentionPicker}>
          <div className="w-full max-w-md rounded-t-2xl bg-ink-900 pb-6 pt-3" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <div className="flex items-center justify-between px-5 pb-2">
              <p className="text-sm font-semibold text-white">Mention someone</p>
              <button onClick={closeMentionPicker} className="text-sm font-semibold text-violet-light">Done</button>
            </div>
            <div className="px-4 pb-3">
              <input
                autoFocus
                value={mentionSearch}
                onChange={(e) => handleMentionSearchChange(e.target.value)}
                placeholder="Search by username…"
                className="w-full rounded-full bg-white/10 px-4 py-2 text-sm text-white placeholder:text-white/50 outline-none"
              />
            </div>
            <div className="max-h-80 overflow-y-auto px-2">
              {mentionSearchLoading ? (
                <PersonRowsSkeleton count={4} />
              ) : mentionSearchResults.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-mist">No connections found.</p>
              ) : (
                mentionSearchResults.map((p) => {
                  const selected = pendingMentions.some((m) => m.id === p.id);
                  return (
                    <button key={p.id} onClick={() => toggleMentionSelect(p)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/5">
                      <Avatar name={p.display_name} color={p.avatar_color} avatarUrl={p.avatar_url} size={40} />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center truncate text-sm font-medium text-white">
                          <span className="truncate">{p.display_name}</span>
                          {isVerified(p.username, p.verified) && <VerifiedBadge />}
                        </p>
                        <p className="truncate text-xs text-mist">@{p.username}</p>
                      </div>
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${selected ? "border-violet bg-violet text-white" : "border-white/30 text-transparent"}`}>✓</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {showTextStatusComposer && (
        <div className="fixed inset-0 z-50 flex flex-col" style={{ background: textStatusColor }}>
          <div className="flex items-center justify-between gap-1.5 px-4 py-4">
            <button onClick={() => { (document.activeElement as HTMLElement | null)?.blur?.(); setShowTextStatusComposer(false); setTextStatusDraft(""); }} className="text-xl text-white" aria-label="Cancel">✕</button>
            <div className="flex items-center gap-1.5">
              <button onClick={() => setShowMusicPicker(true)} className="rounded-full bg-white/20 px-3 py-1.5 text-sm font-semibold text-white" aria-label="Add music">🎵</button>
              <button onClick={openMentionPicker} className="rounded-full bg-white/20 px-3 py-1.5 text-sm font-semibold text-white" aria-label="Mention someone">@</button>
            </div>
            <button onClick={postTextStatus} disabled={!textStatusDraft.trim()} className="rounded-full bg-white/20 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40">Post</button>
          </div>
          <div className="flex flex-1 items-center justify-center px-8">
            <textarea autoFocus value={textStatusDraft} onChange={(e) => setTextStatusDraft(e.target.value.slice(0, 200))} placeholder="Type a status…" rows={4} className="w-full resize-none bg-transparent text-center text-2xl font-semibold text-white placeholder:text-white/60 outline-none" />
          </div>
          {pendingMentions.length > 0 && (
            <div className="mx-8 mb-3 flex flex-wrap items-center justify-center gap-1.5">
              {pendingMentions.map((p) => (
                <span key={p.id} className="flex items-center gap-1 rounded-full bg-black/20 px-2.5 py-1 text-[11px] font-medium text-white">
                  @{p.username}
                  <button onClick={() => removePendingMention(p.id)} className="text-white/70 hover:text-white" aria-label={`Remove mention ${p.username}`}>✕</button>
                </span>
              ))}
            </div>
          )}
          {pendingMusic && (
            <div className="mx-8 mb-3 flex items-center gap-2 rounded-xl bg-black/20 px-3 py-2">
              {pendingMusic.thumbnail && (
                <img src={pendingMusic.thumbnail} alt="" className="h-8 w-8 shrink-0 rounded-lg object-cover" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-white">{pendingMusic.title}</p>
                <p className="truncate text-[11px] text-white/70">{pendingMusic.artist}</p>
              </div>
              <button onClick={() => setPendingMusic(null)} className="shrink-0 text-xs text-white/70 hover:text-white" aria-label="Remove music">✕</button>
            </div>
          )}
          <div className="flex justify-center gap-3 pb-8">
            {STATUS_COLORS.map((c) => (
              <button key={c} onClick={() => setTextStatusColor(c)} className={`h-8 w-8 rounded-full transition ${textStatusColor === c ? "ring-2 ring-white ring-offset-2 ring-offset-black/20" : ""}`} style={{ background: c }} aria-label={`Choose color ${c}`} />
            ))}
          </div>
        </div>
      )}

      <MusicPicker
        open={showMusicPicker}
        onClose={() => setShowMusicPicker(false)}
        onSelect={(track, startSec, clipDurationSec) => {
          setPendingMusic({ ...track, startSec, clipDurationSec });
          setShowMusicPicker(false);
        }}
      />

      {photoEditorFile && photoEditorPreviewUrl && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black status-fade-in">
          <div className="flex items-center justify-between px-4 py-4">
            <button onClick={closePhotoEditor} disabled={photoEditorBusy} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-lg text-white disabled:opacity-40" aria-label="Cancel">✕</button>
            <p className="text-sm font-semibold text-white/80">Choose a filter</p>
            <button
              onClick={confirmPhotoFilter}
              disabled={photoEditorBusy}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-violet to-violet-light text-white shadow-lg shadow-violet/30 disabled:opacity-50"
              aria-label={photoEditorTarget === "status" ? "Post status" : "Send photo"}
            >
              {photoEditorBusy ? (
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M4 12h16M13 6l6 6-6 6" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              )}
            </button>
          </div>

          <div className="flex flex-1 items-center justify-center overflow-hidden px-4">
            <img
              src={photoEditorPreviewUrl}
              alt="Preview"
              className="max-h-full max-w-full rounded-lg object-contain transition-[filter] duration-150"
              style={{ filter: PHOTO_FILTERS.find((f) => f.id === photoEditorFilterId)?.css || "none" }}
            />
          </div>

          <div className="flex gap-3 overflow-x-auto px-4 pb-8 pt-3 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {PHOTO_FILTERS.map((f) => (
              <button
                key={f.id}
                onClick={() => setPhotoEditorFilterId(f.id)}
                className="flex shrink-0 flex-col items-center gap-1.5"
              >
                <span
                  className="h-14 w-14 overflow-hidden rounded-xl transition"
                  style={{
                    boxShadow: photoEditorFilterId === f.id ? "0 0 0 2px #fff" : "0 0 0 1px rgba(255,255,255,0.15)",
                  }}
                >
                  <img src={photoEditorPreviewUrl} alt={f.label} className="h-full w-full object-cover" style={{ filter: f.css || "none" }} />
                </span>
                <span className={`text-[11px] font-medium ${photoEditorFilterId === f.id ? "text-white" : "text-white/55"}`}>{f.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <aside className={`${activeId ? "hidden md:flex" : "flex"} w-full md:max-w-xs flex-col border-r border-black/5 dark:border-white/5 bg-ink-800/60`}>
        <div className="flex items-center justify-between px-5 py-2.5">
          <span className="font-display text-2xl font-bold text-white">Airalance!</span>
          <div className="relative flex items-center gap-1.5">
            {activeId && (
              <button onClick={() => setIsSearchOpen(true)} className="flex h-8 w-8 items-center justify-center rounded-full text-mist transition hover:bg-black/5 dark:hover:bg-white/5 hover:text-black dark:hover:text-white" aria-label="Search messages">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M21 21l-4.3-4.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
            )}
            {mobileTab === "profile" ? (
              <button
                onClick={() => setShowSettings(true)}
                className="group flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-white ring-1 ring-inset ring-white/10 transition hover:bg-white/10 active:scale-95"
                aria-label="Settings"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="transition-transform duration-300 group-active:rotate-90">
                  <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </button>
            ) : (
              <button onClick={() => setShowNotifications((v) => !v)} className="relative flex h-8 w-8 items-center justify-center rounded-full text-white transition hover:bg-black/5 dark:hover:bg-white/5" aria-label="Notifications">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {(visibleNotifications.length + appNotifications.length) > 0 && (
                  <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white">
                    {(visibleNotifications.length + appNotifications.length) > 9 ? "9+" : visibleNotifications.length + appNotifications.length}
                  </span>
                )}
              </button>
            )}
            {showNotifications && mobileTab !== "profile" && (
              <div className="absolute right-0 top-11 z-50 w-80 rounded-2xl border border-white/10 bg-ink-800 shadow-2xl">
                <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                  <p className="text-sm font-semibold text-white">Notifications</p>
                  <button onClick={() => setShowNotifications(false)} className="text-mist hover:text-white">✕</button>
                </div>
                {visibleNotifications.length === 0 && appNotifications.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-mist">No new notifications</p>
                ) : (
                  <div className="max-h-96 overflow-y-auto">
                    {visibleNotifications.map((req) => (
                      <div key={req.id} className="group relative border-b border-white/5 px-4 py-3">
                        <button
                          onClick={() => dismissRequestNotification(req.id)}
                          aria-label="Remove notification"
                          className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full text-mist/70 transition hover:bg-white/10 hover:text-white"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
                        </button>
                        <div className="flex items-center gap-3 pr-5">
                          <Avatar name={req.from_profile?.display_name ?? "User"} color={req.from_profile?.avatar_color ?? "#7C5CFF"} avatarUrl={req.from_profile?.avatar_url} size={36} />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-white tx1">{req.from_profile?.display_name} wants to connect with you!</p>
                            <p className="mt-0.5 text-[10px] text-mist">@{req.from_profile?.username}</p>
                          </div>
                        </div>
                        <div className="mt-2.5 flex gap-2">
                          <button onClick={() => acceptRequest(req)} className="flex-1 rounded-full bg-gradient-to-r from-violet to-violet-light py-1.5 text-xs font-semibold text-white">Accept</button>
                          <button onClick={() => declineRequest(req)} className="flex-1 rounded-full border border-white/10 py-1.5 text-xs font-semibold text-mist hover:text-white">Leave</button>
                        </div>
                      </div>
                    ))}
                    {appNotifications.map((n) => (
                      <div key={n.id} className="group relative flex items-center gap-3 border-b border-white/5 px-4 py-3">
                        {n.type === "verified" ? (
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet/15">
                            <VerifiedBadge size={20} />
                          </span>
                        ) : n.type === "status_like" ? (
                          <span className="relative shrink-0">
                            <Avatar name={n.actor_profile?.display_name ?? "User"} color={n.actor_profile?.avatar_color ?? "#EF4444"} avatarUrl={n.actor_profile?.avatar_url} size={36} />
                            <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-ink-800 text-[9px]">❤️</span>
                          </span>
                        ) : n.type === "status_mention" || n.type === "status_reply" ? (
                          <span className="relative shrink-0">
                            <Avatar name={n.actor_profile?.display_name ?? "User"} color={n.actor_profile?.avatar_color ?? "#7C5CFF"} avatarUrl={n.actor_profile?.avatar_url} size={36} />
                            <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-ink-800 text-[9px]">💬</span>
                          </span>
                        ) : (
                          <Avatar name={n.actor_profile?.display_name ?? "User"} color={n.actor_profile?.avatar_color ?? "#22D3B8"} avatarUrl={n.actor_profile?.avatar_url} size={36} />
                        )}
                        <div className="min-w-0 flex-1 pr-5">
                          <p className="text-xs font-semibold text-white tx1">{n.body}</p>
                          <p className="mt-0.5 text-[10px] text-mist">{formatLastSeen(n.created_at)}</p>
                        </div>
                        <button
                          onClick={() => dismissAppNotification(n.id)}
                          aria-label="Remove notification"
                          className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full text-mist/70 transition hover:bg-white/10 hover:text-white"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div ref={mobileTabScrollRef} className="flex-1 overflow-y-auto">
          {mobileTab === "home" && (
            <div className="flex h-full flex-col overflow-y-auto pb-10">
              <div className="flex flex-col items-center px-8 pt-10 text-center">
                <div className="glass animate-floatSlow mb-6 flex h-20 w-20 items-center justify-center rounded-3xl">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none">
                    <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.35 0-2.62-.32-3.75-.9L3 21l1.9-5.75A8.47 8.47 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z" stroke="url(#homeGrad)" strokeWidth="1.6" strokeLinejoin="round" />
                    <defs><linearGradient id="homeGrad" x1="3" y1="3" x2="21" y2="21"><stop stopColor="#9C82FF" /><stop offset="1" stopColor="#22D3B8" /></linearGradient></defs>
                  </svg>
                </div>
                <h2 className="font-display text-2xl font-bold text-white">Welcome to Airalance!</h2>
                <p className="mt-2 text-sm text-mist">Let&apos;s connect. Real conversations, real time.</p>
                <button onClick={() => setMobileTab("search")} className="mt-6 rounded-full bg-gradient-to-r from-violet to-violet-light px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-violet/30">
                  Start a conversation
                </button>
                {conversations.length > 0 && (
                  <button onClick={() => setMobileTab("chats")} className="mt-3 text-xs font-medium text-mist transition hover:text-black dark:hover:text-white">
                    Or go to your chats →
                  </button>
                )}
              </div>

              {/* News feed */}
              <div className="mt-8 px-4">
                <div className="mb-3 flex items-center justify-between px-1">
                  <h3 className="font-display text-sm font-bold text-white">News for you</h3>
                  {myEmail && myEmail.toLowerCase() === (process.env.NEXT_PUBLIC_ADMIN_EMAIL || "").toLowerCase() && (
                    <button
                      type="button"
                      onClick={() => { setEditingArticleId(null); setPublishTitle(""); setPublishBody(""); setPublishImageUrl(""); setPublishCategory("India"); setPublishFeatured(true); setShowPublishModal(true); }}
                      className="rounded-full bg-gradient-to-r from-violet to-violet-dark px-3 py-1 text-[11px] font-semibold text-white"
                    >
                      + Write article
                    </button>
                  )}
                </div>

                <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
                  {["For you", "World", "India", "Business", "Education", "Awareness"].map((label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setSelectedNewsCategory(label)}
                      className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        selectedNewsCategory === label
                          ? "bg-gradient-to-r from-violet to-violet-dark text-white"
                          : "border border-white/10 bg-white/5 text-mist hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {(() => {
                  const filteredNews =
                    selectedNewsCategory === "For you"
                      ? newsArticles
                      : newsArticles.filter(
                          (a) => a.category?.toLowerCase() === selectedNewsCategory.toLowerCase()
                        );

                  // Skeleton only on first load (nothing cached yet) — refetch after publish/delete won't flash it
                  if (loadingNews && newsArticles.length === 0) {
                    return <NewsSkeleton />;
                  }

                  if (filteredNews.length === 0) {
                    return (
                      <p className="px-1 py-6 text-center text-sm text-mist">
                        No {selectedNewsCategory === "For you" ? "news" : selectedNewsCategory} articles yet. Check back soon.
                      </p>
                    );
                  }

                  const featured = filteredNews.find((a) => a.is_featured) ?? filteredNews[0];
                  const rest = filteredNews.filter((a) => a.id !== featured.id);
                  return (
                        <>
                          <button
                            onClick={() => openArticle(featured)}
                            className="relative mb-3 block h-42 w-full overflow-hidden rounded-2xl border border-white/10 text-left"
                            style={{ height: 168 }}
                          >
                            {featured.image_url ? (
                              <img 
                                src={featured.image_url} 
                                alt={featured.title}
                                className="absolute inset-0 h-full w-full object-cover"
                              />
                            ) : (
                              <div className="absolute inset-0" style={{ background: featured.thumb_gradient }} />
                            )}
                            <div className="absolute inset-0 bg-gradient-to-t from-ink-900/90 via-ink-900/20 to-transparent" />
                            <div className="relative flex h-full flex-col justify-end p-4">
                              <span className="mb-2 self-start rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur">
                                Featured · {featured.category}
                              </span>
                              <h4 className="font-display text-base font-bold leading-snug text-white">{featured.title}</h4>
                              <p className="mt-1.5 flex items-center gap-1 text-xs text-white/75">
                                {featured.source}{isAiralanceSource(featured.source) && <VerifiedBadge size={11} />} · {featured.read_time}
                                <span className="ml-1 inline-flex items-center gap-1 text-teal">
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" /></svg>
                                  {formatViewCount(seededViewCount(featured.id))}
                                </span>
                              </p>
                            </div>
                          </button>

                          {/* Live */}
                          <div className="mb-4">
                            <div className="mb-2 flex items-center gap-2 px-1">
                              <span className="relative flex h-2 w-2">
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75 motion-reduce:animate-none" />
                                <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
                              </span>
                              <h3 className="font-display text-sm font-bold text-white">Live</h3>
                            </div>
                            <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-black">
                              <iframe
                                src="https://www.youtube.com/embed/Nq2wYlWFucg?autoplay=1&mute=1&playsinline=1&rel=0"
                                title="Live"
                                className="absolute inset-0 h-full w-full"
                                frameBorder="0"
                                allow="autoplay; encrypted-media; picture-in-picture"
                                allowFullScreen
                                referrerPolicy="strict-origin-when-cross-origin"
                              />
                            </div>
                          </div>

                          <div className="flex flex-col">
                            {rest.map((article) => (
                              <button
                                key={article.id}
                                onClick={() => openArticle(article)}
                                className="flex items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition hover:bg-white/5"
                              >
                                {article.image_url ? (
                                  <img 
                                    src={article.image_url} 
                                    alt={article.title}
                                    className="h-[70px] w-[70px] shrink-0 rounded-2xl object-cover"
                                  />
                                ) : (
                                  <span
                                    className="flex h-[70px] w-[70px] shrink-0 items-center justify-center rounded-2xl text-2xl"
                                    style={{ background: article.thumb_gradient }}
                                  >
                                    {article.emoji}
                                  </span>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="mb-1 text-[10.5px] font-bold uppercase tracking-wide text-teal">{article.category}</p>
                                  <p className="text-[13.5px] font-semibold leading-snug text-white">{article.title}</p>
                                  <p className="mt-1.5 flex items-center gap-1 text-[11px] text-mist">
                                    {article.source}{isAiralanceSource(article.source) && <VerifiedBadge size={10} />} · {article.read_time}
                                    <span className="ml-1 inline-flex items-center gap-1 text-teal">
                                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" /></svg>
                                      {formatViewCount(seededViewCount(article.id))}
                                    </span>
                                  </p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </>
                      );
                })()}
              </div>
            </div>
          )}

          {mobileTab === "status" && (
            <div className="px-2 pb-4">
              <input ref={statusFileInputRef} type="file" accept="image/*,video/*" className="hidden" onChange={handleStatusFilePick} />
              <div className="flex items-center gap-3 px-3 py-3">
                <div className="relative">
                  {myStatuses.length > 0 ? (
                    <button onClick={() => openStatusViewer(myProfile.id)}>
                      <StatusRing {...statusRingPropsFor(myProfile.id)}>
                        <Avatar name={myProfile.display_name} color={myProfile.avatar_color} avatarUrl={myProfile.avatar_url} size={64} />
                      </StatusRing>
                    </button>
                  ) : (
                    <Avatar name={myProfile.display_name} color={myProfile.avatar_color} avatarUrl={myProfile.avatar_url} size={64} />
                  )}
                  <button onClick={() => statusFileInputRef.current?.click()} disabled={uploadingStatus} className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-ink-800 bg-violet text-white disabled:opacity-50" aria-label="Add photo status">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M12 5v14M5 12h14" stroke="white" strokeWidth="2.4" strokeLinecap="round" /></svg>
                  </button>
                </div>
                <button onClick={() => (myStatuses.length > 0 ? openStatusViewer(myProfile.id) : setShowTextStatusComposer(true))} className="flex-1 text-left">
                  <p className="text-base font-semibold text-white">My Status</p>
                  <p className="text-sm text-mist">
                    {uploadingStatus
                      ? "Uploading…"
                      : myStatuses.length > 0
                        ? `Tap to view · 👁 ${myTotalStatusViews} ${myTotalStatusViews === 1 ? "view" : "views"}`
                        : "Tap to add a status update"}
                  </p>
                </button>
                <button onClick={() => setShowMusicPicker(true)} className="rounded-full px-3 py-1.5 text-xs font-medium text-violet-light transition hover:bg-black/5 dark:hover:bg-white/5" aria-label="Add music to status">🎵</button>
                <button onClick={openMentionPicker} className="rounded-full px-3 py-1.5 text-xs font-medium text-violet-light transition hover:bg-black/5 dark:hover:bg-white/5" aria-label="Mention someone">@</button>
                <button onClick={() => setShowTextStatusComposer(true)} className="rounded-full px-3 py-1.5 text-xs font-medium text-violet-light transition hover:bg-black/5 dark:hover:bg-white/5">Aa</button>
              </div>
              {pendingMusic && (
                <div className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-violet/10 px-3 py-2">
                  {pendingMusic.thumbnail && (
                    <img src={pendingMusic.thumbnail} alt="" className="h-8 w-8 shrink-0 rounded-lg object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">{pendingMusic.title}</p>
                    <p className="truncate text-[11px] text-mist">{pendingMusic.artist} · Agli status pe lagega</p>
                  </div>
                  <button onClick={() => setPendingMusic(null)} className="shrink-0 text-xs text-mist hover:text-white" aria-label="Remove music">✕</button>
                </div>
              )}
              {pendingMentions.length > 0 && (
                <div className="mx-3 mb-2 flex flex-wrap items-center gap-1.5">
                  {pendingMentions.map((p) => (
                    <span key={p.id} className="flex items-center gap-1 rounded-full bg-violet/15 px-2.5 py-1 text-[11px] font-medium text-violet-light">
                      @{p.username}
                      <button onClick={() => removePendingMention(p.id)} className="text-violet-light/70 hover:text-violet-light" aria-label={`Remove mention ${p.username}`}>✕</button>
                    </span>
                  ))}
                </div>
              )}
              {(() => {
                const entries = Object.entries(otherStatusesGrouped);
                const recent = entries.filter(([userId]) => !statusRingPropsFor(userId).viewed);
                const viewed = entries.filter(([userId]) => statusRingPropsFor(userId).viewed);
                const renderRow = ([userId, list]: [string, Status[]]) => {
                  const p = list[0].profile; const latest = list[list.length - 1]; const ring = statusRingPropsFor(userId);
                  return (
                    <button key={userId} onClick={() => openStatusViewer(userId)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition active:scale-[0.99] hover:bg-black/5 dark:hover:bg-white/5">
                      <StatusRing {...ring}>
                        <Avatar name={p?.display_name ?? "Unknown"} color={p?.avatar_color ?? "#7C5CFF"} avatarUrl={p?.avatar_url} size={64} />
                      </StatusRing>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center truncate text-base font-semibold text-white">
                          <span className="truncate">{p?.display_name ?? "Unknown"}</span>
                          {isVerified(p?.username, p?.verified) && <VerifiedBadge />}
                        </p>
                        <p className="text-sm text-mist">{list.length > 1 ? `${list.length} updates · ` : ""}{formatLastSeen(latest.created_at)}</p>
                      </div>
                    </button>
                  );
                };
                return (
                  <>
                    {recent.length > 0 && (
                      <>
                        <p className="px-3 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-mist/70">Recent updates</p>
                        {recent.map(renderRow)}
                      </>
                    )}
                    {viewed.length > 0 && (
                      <>
                        <p className="px-3 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-mist/70">Viewed updates</p>
                        {viewed.map(renderRow)}
                      </>
                    )}
                  </>
                );
              })()}
              {!statusesLoaded && <StatusListSkeleton />}
              {statusesLoaded && Object.keys(otherStatusesGrouped).length === 0 && myStatuses.length === 0 && (
                <p className="px-3 py-6 text-center text-sm text-mist">No status updates yet.</p>
              )}
            </div>
          )}

          {mobileTab === "chats" && (
            <div className="px-2 pb-4">
              {loadingConvos && <ChatListSkeleton />}
              {!loadingConvos && conversations.length === 0 && (
                <p className="px-3 py-6 text-center text-sm text-mist">No conversations yet. Tap Search to start one.</p>
              )}
              {conversations.map((c) => {
                const name = c.is_group ? c.name ?? "Group" : c.otherProfile?.display_name ?? "Unknown";
                const color = c.otherProfile?.avatar_color ?? "#7C5CFF";
                const online = c.otherProfile ? onlineIds.has(c.otherProfile.id) : false;
                const ring = c.otherProfile ? statusRingPropsFor(c.otherProfile.id) : { hasStatus: false, viewed: true };
                const isSwiping = chatSwipeState?.id === c.id;
                const translateX = isSwiping ? chatSwipeState!.dx : 0;
                return (
                  <div key={c.id} className="relative mb-1 overflow-hidden rounded-xl">
                    <button
                      onClick={() => confirmDeleteConversation(c.id, name)}
                      aria-label={`Delete chat with ${name}`}
                      className="absolute inset-y-0 right-0 flex w-20 items-center justify-center gap-1 bg-red-500 text-xs font-semibold text-white"
                      style={{ opacity: Math.min(1, Math.abs(translateX) / CHAT_SWIPE_DELETE_THRESHOLD) }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7h12Z" stroke="white" strokeWidth="1.8" strokeLinejoin="round" /></svg>
                      Delete
                    </button>
                    <button
                      onClick={() => { if (translateX !== 0) { setChatSwipeState(null); return; } setActiveId(c.id); setMobileTab("chats"); }}
                      onTouchStart={(e) => onChatRowTouchStart(e, c.id)}
                      onTouchMove={(e) => onChatRowTouchMove(e, c.id)}
                      onTouchEnd={() => onChatRowTouchEnd(c.id)}
                      style={{ transform: `translateX(${translateX}px)` }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-transform active:bg-black/10 dark:active:bg-white/10 ${translateX !== 0 ? "bg-ink-800" : ""} ${activeId === c.id ? "bg-violet/15" : "md:hover:bg-black/5 md:dark:hover:bg-white/5"}`}
                    >
                      <StatusRing {...ring}>
                        <Avatar name={name} color={color} online={online} avatarUrl={c.otherProfile?.avatar_url} size={56} />
                      </StatusRing>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center truncate text-lg font-semibold text-white">
                          <span className="truncate">{name}</span>
                          {isVerified(c.otherProfile?.username, c.otherProfile?.verified) && <VerifiedBadge size={16} />}
                        </p>
                        <p className="truncate text-sm text-mist">{c.lastMessage}</p>
                      </div>
                      {c.unreadCount > 0 && (
                        <span className="flex h-6 min-w-[24px] items-center justify-center rounded-full bg-teal px-1.5 text-xs font-bold text-[#0A0C12]">
                          {c.unreadCount > 99 ? "99+" : c.unreadCount}
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {mobileTab === "search" && (
            <div className="p-4">
              <input
                autoFocus
                value={search}
                onChange={(e) => handleSearch(e.target.value)}
                placeholder="Search by username…"
                inputMode="search"
                style={{ fontSize: 16 }}
                className="w-full rounded-lg border border-black/10 dark:border-white/10 bg-ink-800 px-3 py-2 text-white placeholder:text-mist/50 focus:border-violet focus:outline-none"
              />
              {search.trim().length === 0 && (!suggestedLoaded || suggestedProfiles.length > 0) && (
                <div className="glass mt-4 rounded-2xl px-4 py-3.5">
                  <p className="mb-3 text-xs font-semibold text-mist">Suggestions for you</p>
                  {!suggestedLoaded && <PersonRowsSkeleton count={2} avatar={44} padX="px-1" action />}
                  <div className="space-y-1">
                    {suggestedProfiles.map((s) => (
                      <div key={s.id} className="flex items-center gap-3 rounded-xl px-1 py-2 transition hover:bg-black/5 dark:hover:bg-white/5">
                        <button onClick={() => openProfileView(s)} className="shrink-0">
                          <Avatar name={s.display_name} color={s.avatar_color} avatarUrl={s.avatar_url} size={44} />
                        </button>
                        <button onClick={() => openProfileView(s)} className="min-w-0 flex-1 text-left">
                          <p className="flex items-center truncate text-sm font-semibold text-white">
                            {s.display_name}{isVerified(s.username, s.verified) && <VerifiedBadge />}
                          </p>
                          <p className="truncate text-xs text-mist">@{s.username}</p>
                        </button>
                        <button
                          onClick={() => openConnectPopup(s)}
                          className="shrink-0 rounded-full bg-gradient-to-r from-violet to-violet-light px-4 py-1.5 text-xs font-semibold text-white shadow-md shadow-violet/30 transition hover:shadow-violet/50"
                        >
                          Connect
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-3">
                {searchLoading && searchResults.length === 0 && <PersonRowsSkeleton count={4} avatar={36} padX="px-2" />}
                {searchResults.map((r) => (
                  <button key={r.id} onClick={() => openProfileView(r)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left text-sm transition hover:bg-black/5 dark:hover:bg-white/5">
                    <Avatar name={r.display_name} color={r.avatar_color} size={36} avatarUrl={r.avatar_url} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center font-semibold text-white">{r.display_name}{isVerified(r.username, r.verified) && <VerifiedBadge />}</p>
                      <p className="text-xs text-mist">@{r.username}</p>
                    </div>
                  </button>
                ))}
                {search.trim().length >= 2 && !searchLoading && searchResults.length === 0 && (
                  <p className="px-2 py-2 text-xs text-mist">No users found.</p>
                )}
              </div>
            </div>
          )}

          {mobileTab === "profile" && (
            <div className="px-5 py-6">
              <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarPick} />
              {(() => {
                const ownActive = statuses.filter((st) => st.user_id === myProfile.id).length;
                const statusShown = myStatusCount === null ? null : Math.max(myStatusCount, ownActive);
                const stats: { label: string; n: number | null; onClick: () => void; aria: string }[] = [
                  { label: "status", n: statusShown, onClick: () => setMobileTab("status"), aria: "Open status" },
                  { label: "followers", n: myFollowerCount, onClick: () => openFollowSheet("followers"), aria: "View followers" },
                  { label: "following", n: myFollowingCount, onClick: () => openFollowSheet("following"), aria: "View following" },
                ];
                return (
                  <div className="flex items-center gap-5">
                    <button onClick={() => fileInputRef.current?.click()} className="relative shrink-0" disabled={uploading} aria-label="Change profile photo">
                      <span
                        className="relative block rounded-full p-[3.5px]"
                        style={{ background: ownActive > 0 ? STATUS_RING_GRADIENT : "rgba(255,255,255,0.12)", boxShadow: ownActive > 0 ? STATUS_RING_GLOW : undefined }}
                      >
                        <span className="block rounded-full bg-ink-900 p-[2.5px]">
                          <Avatar name={myProfile.display_name} color={myProfile.avatar_color} size={82} avatarUrl={myProfile.avatar_url} />
                        </span>
                      </span>
                      {uploading && (
                        <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/55">
                          <svg className="animate-spin" width="22" height="22" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="white" strokeWidth="2.2" strokeDasharray="14 40" strokeLinecap="round" /></svg>
                        </span>
                      )}
                  <span className="absolute bottom-0.5 right-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink-900 bg-violet text-white shadow-lg">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" stroke="white" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="12" cy="13" r="3" stroke="white" strokeWidth="1.6" /></svg>
                  </span>
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-3">
                      <p className="flex min-w-0 items-center font-display text-[20px] font-bold leading-none text-white">
                        <span className="truncate">{myProfile.display_name}</span>
                        {isVerified(myProfile.username, myProfile.verified) && <VerifiedBadge size={18} />}
                      </p>
                      <div className="grid grid-cols-3 text-left">
                        {stats.map((item) => (
                          <button key={item.label} onClick={item.onClick} aria-label={item.aria} className="flex flex-col items-start gap-0.5 transition active:opacity-60">
                            <span className="flex h-6 items-center font-display text-[18px] font-bold leading-none tabular-nums text-white">
                              {item.n === null ? <CountSkeleton /> : formatCount(item.n)}
                            </span>
                            <span className="text-[13px] leading-tight text-white/70">{item.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="mb-1 mt-3">
                <p className="text-[14.5px] font-semibold leading-tight text-white">@{myProfile.username}</p>
                {myProfile.bio && <p className="mt-1 whitespace-pre-wrap text-[14px] leading-snug text-white/85">{myProfile.bio}</p>}
                {myProfile.bio_link && (
                  <a
                    href={myProfile.bio_link.startsWith("http") ? myProfile.bio_link : `https://${myProfile.bio_link}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-block text-[14px] font-semibold text-teal"
                  >
                    {myProfile.bio_link.replace(/^https?:\/\//, "")}
                  </a>
                )}
              </div>

              <div className="glass mt-4 divide-y divide-black/5 dark:divide-white/5 overflow-hidden rounded-2xl">
                <div className="flex items-center justify-between px-4 py-3.5">
                  <span className="text-xs font-medium text-mist">Full name</span>
                  <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} className="w-40 bg-transparent text-right text-sm text-white outline-none" />
                </div>
                <div className="flex items-center justify-between px-4 py-3.5">
                  <span className="text-xs font-medium text-mist">Email</span>
                  <span className="truncate text-sm text-white">{myEmail || "—"}</span>
                </div>
                <div className="flex items-center justify-between px-4 py-3.5">
                  <span className="text-xs font-medium text-mist">Username</span>
                  <span className="inline-flex items-center text-sm text-white">@{myProfile.username}{isVerified(myProfile.username, myProfile.verified) && <VerifiedBadge />}</span>
                </div>
                <button onClick={handleLogout} className="flex w-full items-center justify-between px-4 py-3.5 text-left transition hover:bg-black/5 dark:hover:bg-white/5">
                  <span className="text-xs font-medium text-mist">Account</span>
                  <span className="text-sm font-medium text-red-400">Log out</span>
                </button>
              </div>
              <div className="glass mt-4 rounded-2xl px-4 py-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-mist">Bio</span>
                  <span className="text-[10px] text-mist/70">{bioDraft.length}/{MAX_BIO_LENGTH}</span>
                </div>
                <textarea value={bioDraft} onChange={(e) => setBioDraft(e.target.value.slice(0, MAX_BIO_LENGTH))} placeholder="Write something about yourself…" rows={3} className="mt-2 w-full resize-none bg-transparent text-sm text-white placeholder:text-mist/50 outline-none" />
              </div>
              <button
                onClick={() => { saveDisplayName(); saveBio(); }}
                disabled={(!nameDraft.trim() || nameDraft.trim() === myProfile.display_name) && bioDraft.trim() === (myProfile.bio ?? "")}
                className="mt-6 w-full rounded-full bg-gradient-to-r from-violet to-violet-light py-3 text-sm font-semibold text-white shadow-lg shadow-violet/30 disabled:opacity-40"
              >
                Save Changes
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-5 border-t border-black/10 dark:border-white/10 bg-ink-900/95 backdrop-blur-md px-1 pb-[env(safe-area-inset-bottom)]">
          {(["home", "status", "chats", "search", "profile"] as MobileTab[]).map((tab) => {
            const isActive = mobileTab === tab;
            return (
              <button
                key={tab}
                onClick={() => setMobileTab(tab)}
                className="flex flex-col items-center justify-center gap-0.5 py-1.5 transition-transform active:scale-90"
                aria-label={tab}
                aria-current={isActive ? "page" : undefined}
              >
                <span
                  className={`flex h-7 w-7 items-center justify-center transition-all duration-150 ${
                    isActive ? "text-violet-light scale-105" : "text-white"
                  }`}
                >
                  <TabIcon tab={tab} active={isActive} />
                </span>
                <span
                  className={`text-[9px] font-bold capitalize transition-colors ${
                    isActive ? "text-violet-light" : "text-white"
                  }`}
                >
                  {tab}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <section
        className={`${activeId ? "flex" : "hidden md:flex"} relative min-w-0 flex-1 flex-col`}
        style={themedChat && active && !showContactInfo ? chatWallpaperStyle(chatTheme) : undefined}
      >
        <div className={`pointer-events-none absolute inset-0 bg-aurora opacity-40 ${themedChat && active && !showContactInfo ? "hidden" : ""}`} />

        {!active ? (
          <div className="relative z-10 flex flex-1 flex-col items-center justify-center text-center">
            <div className="glass animate-floatSlow mb-6 flex h-20 w-20 items-center justify-center rounded-3xl">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.35 0-2.62-.32-3.75-.9L3 21l1.9-5.75A8.47 8.47 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z" stroke="#9C82FF" strokeWidth="1.6" strokeLinejoin="round" /></svg>
            </div>
            <h2 className="font-display text-xl font-semibold text-white">Pick a conversation</h2>
            <p className="mt-1 max-w-xs text-sm text-mist">Or start a new one from Search — your messages sync in real time.</p>
          </div>
        ) : showContactInfo ? (
          <div className="relative z-10 flex flex-1 flex-col overflow-y-auto">
            <div className="pointer-events-none absolute left-1/2 top-0 h-64 w-64 -translate-x-1/2 rounded-full opacity-30"
              style={{ background: `radial-gradient(circle, ${otherDisplayProfile?.avatar_color ?? "#7C5CFF"}55 0%, transparent 70%)` }} />
            <header className="glass relative z-10 flex items-center gap-3 border-b border-white/5 px-4 py-4">
              <button onClick={() => setShowContactInfo(false)} className="flex h-8 w-8 items-center justify-center rounded-full text-mist transition hover:bg-white/5 hover:text-white" aria-label="Back to chat">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              <p className="text-sm font-semibold text-white/80 tx2">Contact info</p>
            </header>
            <div className="relative z-10 flex flex-col items-center px-6 pt-8 pb-6 text-center" style={{ animation: "ciSlideUp 0.35s ease-out forwards" }}>
              <div className="mb-4 rounded-full p-[3px]" style={{ background: "linear-gradient(135deg, #7C5CFF, #22D3B8)" }}>
                <div className="rounded-full border-[3px] border-[#0A0C12]">
                  <Avatar
                    name={active.is_group ? active.name ?? "Group" : otherDisplayProfile?.display_name ?? "Unknown"}
                    color={otherDisplayProfile?.avatar_color ?? "#7C5CFF"}
                    size={100}
                    avatarUrl={otherDisplayProfile?.avatar_url}
                  />
                </div>
              </div>
              <h2 className="flex items-center font-display text-xl font-bold text-white tx1">
                {active.is_group ? active.name ?? "Group" : otherDisplayProfile?.display_name ?? "Unknown"}
                {isVerified(otherDisplayProfile?.username, otherDisplayProfile?.verified) && <VerifiedBadge size={18} />}
              </h2>
              {!active.is_group && <p className="mt-1 text-sm text-white/45 tx2">@{otherDisplayProfile?.username}</p>}
              {!active.is_group && (
                <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5">
                  <span className={`h-2 w-2 rounded-full ${otherIsOnline ? "bg-teal" : "bg-white/25"}`} />
                  <span className="text-xs text-white/60 tx2">
                    {otherIsOnline ? "Active now" : otherDisplayProfile?.last_seen ? `Last seen ${formatLastSeen(otherDisplayProfile.last_seen)}` : "Offline"}
                  </span>
                </div>
              )}
              {otherDisplayProfile?.bio && (
                <p className="mt-4 max-w-xs whitespace-pre-wrap text-sm leading-relaxed text-white/60 tx2">{otherDisplayProfile.bio}</p>
              )}
            </div>
            {!active.is_group && (
              <div className="relative z-10 flex gap-3 px-5 pb-5">
                <button onClick={() => setShowContactInfo(false)} className="flex flex-1 flex-col items-center gap-1.5 rounded-2xl border border-white/8 bg-white/4 py-3.5 text-white/75 tx2 transition hover:bg-white/8">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.35 0-2.62-.32-3.75-.9L3 21l1.9-5.75A8.47 8.47 0 0 1 3.5 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
                  <span className="text-[11px] font-semibold tracking-wide">Message</span>
                </button>
                <button onClick={() => { setShowContactInfo(false); startCall(); }} disabled={callStatus !== "idle"} className="flex flex-1 flex-col items-center gap-1.5 rounded-2xl border border-white/8 bg-white/4 py-3.5 text-white/75 tx2 transition hover:bg-white/8 disabled:opacity-40">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M4 5c0-1 1-2 2-2l3 3-1.5 3a13 13 0 0 0 6.5 6.5l3-1.5 3 3c0 1-1 2-2 2C11 19 5 13 4 5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
                  <span className="text-[11px] font-semibold tracking-wide">Call</span>
                </button>
                <button onClick={() => setContactMuted((v) => !v)} className="flex flex-1 flex-col items-center gap-1.5 rounded-2xl border border-white/8 bg-white/4 py-3.5 text-white/75 tx2 transition hover:bg-white/8">
                  {contactMuted ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0M2 2l20 20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  )}
                  <span className="text-[11px] font-semibold tracking-wide">{contactMuted ? "Unmute" : "Mute"}</span>
                </button>
              </div>
            )}
            <div className="relative z-10 mx-5 mb-4 h-px bg-white/6" />
            <div className="relative z-10 flex flex-col gap-2 px-5 pb-8">
              <button onClick={() => setContactBlocked((v) => !v)} className="flex w-full items-center justify-center gap-2 rounded-2xl border py-3.5 text-sm font-semibold transition" style={{ background: contactBlocked ? "rgba(248,113,113,0.10)" : "rgba(255,255,255,0.03)", borderColor: contactBlocked ? "rgba(248,113,113,0.25)" : "rgba(255,255,255,0.07)", color: "#F87171" }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" /><path d="M5.5 5.5l13 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                {contactBlocked ? "Unblock User" : "Block User"}
              </button>
              <button className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/7 bg-white/3 py-3.5 text-sm font-semibold text-red-400 transition hover:bg-red-500/8">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><polyline points="3 6 5 6 21 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><path d="M19 6l-1 14H6L5 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><path d="M10 11v6M14 11v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                Delete Chat
              </button>
            </div>
          </div>
        ) : (
          <>
            <header
              className="relative z-10 flex items-center gap-3 border-b border-white/[0.06] bg-[#0B0D14]/85 px-4 py-3.5 backdrop-blur-2xl md:px-6"
              style={themedChat ? chatGlassStyle(chatTheme) : undefined}
            >
              <div
                className="pointer-events-none absolute inset-0 bg-gradient-to-b from-violet/[0.05] via-transparent to-transparent"
                style={themedChat ? { backgroundImage: `linear-gradient(to bottom, ${chatTheme.accent}14, transparent)` } : undefined}
              />
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-violet/50 to-transparent"
                style={themedChat ? { backgroundImage: `linear-gradient(90deg, transparent, ${chatTheme.accent}80, transparent)` } : undefined}
              />
              <button onClick={() => setActiveId(null)} className="relative z-10 mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-mist transition-all hover:bg-white/[0.06] hover:text-white active:scale-90 md:hidden" aria-label="Back to conversations">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M15 18l-6-6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              <button
                onClick={(e) => handleAvatarClick(e, () => setShowContactInfo(true))}
                onMouseDown={() => startAvatarLongPress({ url: active.otherProfile?.avatar_url, name: active.is_group ? active.name ?? "Group" : active.otherProfile?.display_name ?? "Unknown", color: active.otherProfile?.avatar_color ?? "#7C5CFF" })}
                onMouseUp={cancelAvatarLongPress}
                onMouseLeave={cancelAvatarLongPress}
                onTouchStart={() => startAvatarLongPress({ url: active.otherProfile?.avatar_url, name: active.is_group ? active.name ?? "Group" : active.otherProfile?.display_name ?? "Unknown", color: active.otherProfile?.avatar_color ?? "#7C5CFF" })}
                onTouchEnd={(e) => { cancelAvatarLongPress(); if (longPressFiredRef.current) { e.preventDefault(); longPressFiredRef.current = false; } }}
                onContextMenu={(e) => e.preventDefault()}
                className="no-callout relative z-10 flex min-w-0 flex-1 items-center gap-3 rounded-xl py-1.5 pl-1 text-left transition-colors hover:bg-white/[0.05]"
              >
                <span className={`relative shrink-0 rounded-full ${otherIsOnline ? "shadow-[0_0_0_2px_rgba(34,211,184,0.35)]" : ""}`}>
                  <Avatar name={active.is_group ? active.name ?? "Group" : active.otherProfile?.display_name ?? "Unknown"} color={active.otherProfile?.avatar_color ?? "#7C5CFF"} online={otherIsOnline} avatarUrl={active.otherProfile?.avatar_url} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center text-[15px] font-semibold tracking-[-0.01em] text-white">
                    <span className="truncate">{active.is_group ? active.name ?? "Group" : active.otherProfile?.display_name ?? "Unknown"}</span>
                    {isVerified(active.otherProfile?.username, active.otherProfile?.verified) && <VerifiedBadge />}
                  </p>
                  {!active.is_group && (
                    <p className="flex items-center gap-1.5 truncate text-[12.5px] text-mist">
                      {peerTyping ? (
                        <span className="flex items-center gap-1 text-teal">
                          <span className="flex gap-0.5">
                            <span className="h-1 w-1 animate-bounce rounded-full bg-teal" style={{ animationDelay: "0ms" }} />
                            <span className="h-1 w-1 animate-bounce rounded-full bg-teal" style={{ animationDelay: "120ms" }} />
                            <span className="h-1 w-1 animate-bounce rounded-full bg-teal" style={{ animationDelay: "240ms" }} />
                          </span>
                          typing…
                        </span>
                      ) : otherIsOnline ? (
                        <span className="flex items-center gap-1.5 text-teal">
                          <span className="relative flex h-1.5 w-1.5">
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal opacity-75" />
                            <span className="relative h-1.5 w-1.5 rounded-full bg-teal" />
                          </span>
                          Active now
                        </span>
                      ) : otherProfileFresh?.last_seen ? (
                        `Last seen ${formatLastSeen(otherProfileFresh.last_seen)}`
                      ) : (
                        `@${active.otherProfile?.username}`
                      )}
                    </p>
                  )}
                </div>
              </button>
              <div className="relative z-10 flex items-center gap-1.5">
                <button onClick={() => setIsSearchOpen(true)} className="flex h-10 w-10 items-center justify-center rounded-full text-mist transition-all hover:bg-white/[0.06] hover:text-white active:scale-90" aria-label="Search messages">
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
                    <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="1.8" />
                    <path d="M21 21l-4.3-4.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </button>
                {!active.is_group && (
                  <button onClick={startCall} disabled={callStatus !== "idle"} className="relative flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-violet-light via-violet to-violet-dark text-white shadow-[0_2px_14px_-2px_rgba(124,92,255,0.55)] ring-1 ring-white/10 transition-all hover:shadow-[0_2px_20px_-2px_rgba(124,92,255,0.75)] hover:scale-105 active:scale-95 disabled:opacity-40 disabled:hover:scale-100" aria-label="Voice call">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M4 5c0-1 1-2 2-2l3 3-1.5 3a13 13 0 0 0 6.5 6.5l3-1.5 3 3c0 1-1 2-2 2C11 19 5 13 4 5Z" stroke="white" strokeWidth="1.8" strokeLinejoin="round" /></svg>
                  </button>
                )}
              </div>
            </header>

            <div
              ref={scrollRef}
              onScroll={handleMessagesScroll}
              className="relative z-10 flex-1 space-y-1 overflow-y-auto overflow-x-hidden bg-[#0A0C12] px-4 py-6 md:px-8"
              style={
                themedChat
                  ? { backgroundColor: "transparent", backgroundImage: "none" }
                  : {
                      backgroundImage:
                        "radial-gradient(ellipse 60% 40% at 15% 0%, rgba(124,92,255,0.10), transparent 60%), radial-gradient(ellipse 55% 35% at 100% 100%, rgba(34,211,184,0.06), transparent 60%), radial-gradient(circle at 1px 1px, rgba(255,255,255,0.05) 1px, transparent 0)",
                      backgroundSize: "auto, auto, 22px 22px",
                    }
              }
            >
              {loadingMore && <MessagesSkeleton compact />}
              {messages.map((m, idx) => {
                const mine = m.sender_id === myProfile.id;
                const isImage = m.message_type === "image" && !!m.media_url;
                const isVoice = m.message_type === "voice" && !!m.media_url;
                const quoted = messageById(m.reply_to_id);
                const statusReply = !isImage && !isVoice ? decodeStatusReply(m.content) : null;
                const statusMention = !isImage && !isVoice && !statusReply ? decodeStatusMention(m.content) : null;
                const isSwiping = swipeState?.id === m.id;
                const translateX = isSwiping ? swipeState!.dx : 0;
                const prevMsg = messages[idx - 1];
                const showDayDivider = !prevMsg || formatDayLabel(prevMsg.created_at) !== formatDayLabel(m.created_at);
                const grouped = !!prevMsg && !showDayDivider && prevMsg.sender_id === m.sender_id
                  && (new Date(m.created_at).getTime() - new Date(prevMsg.created_at).getTime()) < GROUPED_GAP_MS;
                const isPinned = pinnedMessages.has(m.id);
                const isDeleted = m.is_deleted || false;
                const canEdit = mine && !isDeleted && Date.now() - new Date(m.created_at).getTime() < EDIT_TIMEOUT_MS;

                return (
                  <Fragment key={m.id}>
                    {showDayDivider && (
                      <div className="my-5 flex items-center justify-center">
                        <span className="glass rounded-full px-3.5 py-1 text-[11.5px] font-semibold uppercase tracking-wide text-mist shadow-sm shadow-black/10">
                          {formatDayLabel(m.created_at)}
                        </span>
                      </div>
                    )}
                    <div className={`relative flex ${mine ? "justify-end" : "justify-start"} ${grouped ? "mt-0.5" : "mt-2.5"}`} onTouchStart={(e) => onBubbleTouchStart(e, m)} onTouchMove={(e) => onBubbleTouchMove(e, m)} onTouchEnd={() => onBubbleTouchEnd(m)}>
                      {isSwiping && translateX > 12 && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 text-violet-light" style={{ opacity: Math.min(1, translateX / SWIPE_REPLY_THRESHOLD) }}>↩</span>
                      )}
                      <div style={{ transform: `translateX(${translateX}px)`, transition: isSwiping ? "none" : "transform 0.15s ease-out" }} className="max-w-[80%] md:max-w-md" onDoubleClick={() => toggleReaction(m.id, "❤️")} onContextMenu={(e) => { e.preventDefault(); setReactionPickerFor(reactionPickerFor === m.id ? null : m.id); }}>
                        {reactionPickerFor === m.id && (
                          <div className={`mb-1.5 flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}`}>
                            <div className="flex gap-1 rounded-full bg-ink-800 px-2 py-1.5 shadow-lg">
                              {QUICK_EMOJIS.map((emo) => (
                                <button key={emo} onClick={() => { toggleReaction(m.id, emo); setReactionPickerFor(null); }} className="text-lg leading-none hover:scale-110 transition">{emo}</button>
                              ))}
                            </div>
                            {!isDeleted && (
                              <div className="min-w-[168px] overflow-hidden rounded-2xl bg-ink-800 shadow-lg">
                                <button
                                  onClick={() => { togglePinMessage(m.id); setReactionPickerFor(null); }}
                                  className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm transition hover:bg-white/5 ${isPinned ? "text-violet-light" : "text-white"}`}
                                >
                                  <span className="text-base">📌</span> {isPinned ? "Unpin" : "Pin"}
                                </button>
                                <button
                                  onClick={() => { setForwardingMessage(m); setShowForwardModal(true); setReactionPickerFor(null); }}
                                  className="flex w-full items-center gap-2.5 border-t border-white/5 px-4 py-2.5 text-left text-sm text-white transition hover:bg-white/5"
                                >
                                  <span className="text-base">➡️</span> Forward
                                </button>
                                {canEdit && (
                                  <button
                                    onClick={() => { startEditMessage(m); setReactionPickerFor(null); }}
                                    className="flex w-full items-center gap-2.5 border-t border-white/5 px-4 py-2.5 text-left text-sm text-white transition hover:bg-white/5"
                                  >
                                    <span className="text-base">✏️</span> Edit
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    if (mine) {
                                      const forEveryone = window.confirm(
                                        "Delete this message for everyone?\n\nOK = Delete for everyone\nCancel = Delete just for me"
                                      );
                                      deleteMessage(m.id, forEveryone);
                                    } else {
                                      deleteMessage(m.id, false);
                                    }
                                    setReactionPickerFor(null);
                                  }}
                                  className="flex w-full items-center gap-2.5 border-t border-white/5 px-4 py-2.5 text-left text-sm text-red-400 transition hover:bg-white/5"
                                >
                                  <span className="text-base">🗑️</span> Delete
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                        <div className={`relative ${isDeleted ? 'opacity-50' : ''}`}>
                          {isPinned && (
                            <div className="absolute -top-3 -right-1 text-xs text-violet-light">📌</div>
                          )}
                          <div className={`text-[15.5px] leading-relaxed transition-shadow duration-150 ${isImage ? "overflow-hidden rounded-[20px] p-1" : "rounded-[20px] px-4 py-2.5"} ${mine ? `${isImage ? "" : "bg-gradient-to-br from-violet-light via-violet to-violet-dark shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_4px_16px_-4px_rgba(124,92,255,0.5)]"} rounded-br-md text-white` : `${isImage ? "" : "bg-[#171A24] ring-1 ring-white/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_2px_10px_-4px_rgba(0,0,0,0.4)]"} rounded-bl-md text-[color:var(--color-text)]`}`}
                            style={themedChat && !isImage ? (mine ? { background: chatTheme.bubble, boxShadow: chatTheme.bubbleShadow } : { backgroundColor: chatTheme.incoming }) : undefined}>
                            {quoted && (
                              <div className={`mb-1.5 rounded-lg border-l-2 border-violet-light bg-black/25 px-2 py-1 text-xs ${isImage ? "mx-2 mt-2" : ""}`}>
                                <p className="font-medium text-violet-light">{quoted.sender_id === myProfile.id ? "You" : active.otherProfile?.display_name ?? "Message"}</p>
                                <p className="truncate text-white/70">{previewForQuote(quoted)}</p>
                              </div>
                            )}
                            {statusReply && (
                              <div className="mb-1.5 flex items-center gap-2 rounded-lg border-l-2 border-violet-light bg-black/25 px-2 py-1.5 text-xs">
                                {statusReply.payload.mediaType === "image" && statusReply.payload.mediaUrl ? (
                                  <img src={statusReply.payload.mediaUrl} alt="Status" className="h-9 w-9 shrink-0 rounded-md object-cover" />
                                ) : statusReply.payload.mediaType === "video" && statusReply.payload.mediaUrl ? (
                                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-black/40 text-[10px]">▶️</div>
                                ) : (
                                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[9px] text-white/90" style={{ background: statusReply.payload.bgColor ?? "#7C5CFF" }}>
                                    <span className="line-clamp-3 px-0.5 text-center leading-tight">{statusReply.payload.textContent}</span>
                                  </div>
                                )}
                                <p className="text-white/70">↩️ Replied to {mine ? "their" : "your"} status</p>
                              </div>
                            )}
                            {isDeleted ? (
                              <p className="text-sm italic text-mist">This message was deleted</p>
                            ) : statusMention ? (
                              <div className="w-56 max-w-full">
                                <div className="flex items-center gap-2">
                                  {statusMention.mediaType === "image" && statusMention.mediaUrl ? (
                                    <img src={statusMention.mediaUrl} alt="Status" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
                                  ) : statusMention.mediaType === "video" && statusMention.mediaUrl ? (
                                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-black/40 text-xs">▶️</div>
                                  ) : (
                                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-[9px] text-white/90" style={{ background: statusMention.bgColor ?? "#7C5CFF" }}>
                                      <span className="line-clamp-3 px-0.5 text-center leading-tight">{statusMention.textContent}</span>
                                    </div>
                                  )}
                                  <p className="text-xs text-white/80">
                                    {mine ? "You mentioned them in your status" : `${statusMention.fromDisplayName ?? "They"} mentioned you in their status`}
                                  </p>
                                </div>
                                {!mine && (
                                  <div className="mt-2 flex gap-2">
                                    <button onClick={() => viewMentionedStatus(statusMention)} className="flex-1 rounded-full bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-white/20">View status</button>
                                    <button onClick={() => reshareMentionedStatus(statusMention)} className="flex-1 rounded-full bg-violet px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-violet-light">Add to my status</button>
                                  </div>
                                )}
                              </div>
                            ) : isImage ? (
                              <img src={m.media_url!} alt="Shared photo" className="no-callout max-h-72 w-full cursor-pointer rounded-xl object-cover" onClick={() => setImageViewerUrl(m.media_url!)} />
                            ) : isVoice ? (
                              <VoiceMessage 
                                url={m.media_url!} 
                                duration={m.media_duration ?? 0} 
                                mine={mine} 
                                isDeleted={isDeleted}
                              />
                            ) : (
                              <p className="no-callout whitespace-pre-wrap break-words text-white">
                                {linkifyText(statusReply ? statusReply.text : m.content)}
                                {m.edited_at && <span className="ml-1 text-[10px] text-mist">(edited)</span>}
                                {m.is_forwarded && <span className="ml-1 text-[10px] text-mist">↪ forwarded</span>}
                              </p>
                            )}
                            {isImage && !isDeleted && (
                              <p className="mt-1 flex items-center justify-end gap-1 px-2 pb-1 text-[10px] text-white/60">
                                {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                {mine && <Ticks read={!!m.read_at} />}
                              </p>
                            )}
                          </div>
                          {!isImage && !isDeleted && (
                            <p className={`mt-1 flex items-center gap-1 px-1 text-[12px] text-mist ${mine ? "justify-end" : "justify-start"}`}>
                              <span>{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                              {mine && <Ticks read={!!m.read_at} className={m.read_at ? "text-sky-500" : "text-mist"} />}
                            </p>
                          )}
                          <ReactionPills msgReactions={reactionsByMsg[m.id] ?? []} myId={myProfile.id} onToggle={(emoji) => toggleReaction(m.id, emoji)} />
                        </div>
                      </div>
                    </div>
                  </Fragment>
                );
              })}
              {peerTyping && !active.is_group && (
                <div className="mt-2.5">
                  <TypingBubble />
                </div>
              )}
              {messagesLoadedFor !== activeId && messages.length === 0 && <MessagesSkeleton />}
              {messagesLoadedFor === activeId && messages.length === 0 && !peerTyping && <p className="pt-10 text-center text-sm text-mist">No messages yet — say hello 👋</p>}
            </div>

            {showScrollToBottom && (
              <button
                type="button"
                onClick={() => scrollToLatest(true)}
                aria-label="Scroll to latest messages"
                className="absolute bottom-24 right-4 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-ink-800/90 text-white shadow-lg shadow-black/30 ring-1 ring-white/10 backdrop-blur-md transition-all hover:scale-110 hover:ring-violet/40 active:scale-95"
                style={{ animation: "scrollBtnPop 0.18s ease-out" }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {newMessagesCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-teal px-1 text-[10px] font-bold text-ink-900 shadow">
                    {newMessagesCount > 99 ? "99+" : newMessagesCount}
                  </span>
                )}
              </button>
            )}

            {replyingTo && (
              <div className="relative z-10 mx-3 mb-1.5 flex items-center justify-between rounded-2xl border border-white/[0.06] bg-[#171A24] px-4 py-2.5 shadow-[0_4px_16px_-6px_rgba(0,0,0,0.5)] md:mx-6" style={{ animation: "scrollBtnPop 0.16s ease-out", ...(themedChat ? chatGlassStyle(chatTheme) : {}) }}>
                <div className="min-w-0 flex-1 border-l-2 border-violet-light pl-2.5">
                  <p className="text-xs font-semibold text-violet-light">Replying to {replyingTo.sender_id === myProfile.id ? "yourself" : active.otherProfile?.display_name ?? "message"}</p>
                  <p className="truncate text-xs text-mist">{previewForQuote(replyingTo)}</p>
                </div>
                <button type="button" onClick={() => setReplyingTo(null)} className="ml-3 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-mist transition hover:bg-white/10 hover:text-white" aria-label="Cancel reply">✕</button>
              </div>
            )}

            <form
              onSubmit={sendMessage}
              className="relative z-10 border-t border-white/[0.06] bg-[#0B0D14] px-3 py-3 md:px-6"
              style={themedChat ? chatGlassStyle(chatTheme) : undefined}
            >
              {themedChat && (
                <style>{`.ci-pill:focus-within{border-color:${chatTheme.accent}66 !important;box-shadow:0 0 0 3px ${chatTheme.accent}26 !important}`}</style>
              )}
              <input ref={mediaInputRef} type="file" accept="image/*" className="hidden" onChange={handleMediaFilePick} />
              <div
                className="ci-pill flex items-center gap-1.5 rounded-[28px] border border-white/[0.08] bg-[#171A24] px-1.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_8px_24px_-8px_rgba(0,0,0,0.5)] transition-all duration-200 focus-within:border-violet/40 focus-within:shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_0_0_3px_rgba(124,92,255,0.12)]"
                style={themedChat ? { backgroundColor: "rgba(255,255,255,0.09)", borderColor: "rgba(255,255,255,0.14)" } : undefined}
              >
                <button type="button" onClick={() => mediaInputRef.current?.click()} disabled={uploadingMedia} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-mist transition-all hover:bg-white/[0.08] hover:text-white hover:scale-105 active:scale-95 disabled:opacity-30" aria-label="Send image">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <rect x="2" y="4" width="20" height="16" rx="3" stroke="currentColor" strokeWidth="1.6"/>
                    <circle cx="8" cy="10" r="2" fill="currentColor"/>
                    <path d="M22 16l-5-5-5 5M17 11l-3 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </button>
                {recording ? (
                  <>
                    <div className="flex flex-1 items-center gap-3 px-3">
                      <span className="relative flex h-3 w-3 shrink-0">
                        <span className={`absolute inset-0 animate-ping rounded-full ${recordingPaused ? 'bg-yellow-400' : 'bg-red-400'} opacity-75`} />
                        <span className={`relative h-3 w-3 rounded-full ${recordingPaused ? 'bg-yellow-500' : 'bg-red-500'}`} />
                      </span>
                      <span className={`flex-1 text-sm font-medium tracking-wide ${recordingPaused ? 'text-yellow-400' : 'text-red-400'}`}>
                        {recordingPaused ? 'Paused' : 'Recording'} {formatDuration(recordingSeconds)}
                      </span>
                      {recordingPaused ? (
                        <button type="button" onClick={resumeRecording} className="rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/20 transition">
                          Resume
                        </button>
                      ) : (
                        <button type="button" onClick={pauseRecording} className="rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/20 transition">
                          Pause
                        </button>
                      )}
                      <button type="button" onClick={cancelRecording} className="rounded-full bg-white/5 px-4 py-1.5 text-xs font-semibold text-mist hover:bg-white/10 hover:text-white transition">
                        Cancel
                      </button>
                    </div>
                    <button type="button" onClick={stopAndSendRecording} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet to-violet-light text-white shadow-lg shadow-violet/30 transition-all hover:shadow-violet/50 hover:scale-105 active:scale-95" aria-label="Send voice note">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                        <path d="M22 2L11 13" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
                        <path d="M22 2l-7 20-4-9-9-4 20-7z" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    </button>
                  </>
                ) : (
                  <>
                    <input
                      ref={messageInputRef}
                      value={input}
                      onChange={handleInputChange}
                      onFocus={() => { setTimeout(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, 300); }}
                      placeholder={uploadingMedia ? "Sending…" : replyingTo ? "Reply…" : "Message"}
                      disabled={uploadingMedia}
                      className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base text-white placeholder:text-white/30 msg-input-tx outline-none ring-0 focus:ring-0 focus:outline-none focus:border-none disabled:opacity-40"
                      style={{ fontSize: 16 }}
                    />
                    {input.trim() ? (
                      <button
                        type="submit"
                        disabled={sending}
                        onMouseDown={(e) => e.preventDefault()}
                        onTouchStart={(e) => e.preventDefault()}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-light via-violet to-violet-dark text-white shadow-[0_2px_16px_-2px_rgba(124,92,255,0.65)] ring-1 ring-white/15 transition-all hover:shadow-[0_2px_22px_-2px_rgba(124,92,255,0.85)] hover:scale-105 active:scale-95 disabled:opacity-40 disabled:scale-100"
                        aria-label="Send message"
                      >
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
                          <path d="M22 2L11 13" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
                          <path d="M22 2l-7 20-4-9-9-4 20-7z" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      </button>
                    ) : (
                      <button type="button" onClick={startRecording} disabled={uploadingMedia} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-mist transition-all hover:bg-white/[0.08] hover:text-white hover:scale-105 active:scale-95 disabled:opacity-30" aria-label="Record voice note">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                          <rect x="9" y="3" width="6" height="10" rx="3" stroke="currentColor" strokeWidth="1.8"/>
                          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                        </svg>
                      </button>
                    )}
                  </>
                )}
              </div>
            </form>
          </>
        )}
      </section>

      {showSettings && typeof document !== "undefined" && createPortal(
        <SettingsScreen
          supabase={supabase}
          myProfile={myProfile}
          onClose={() => setShowSettings(false)}
          onUnblocked={(id) => saveProfileCache(id, { blocked: false })}
          chatThemeId={chatThemeId}
          onChatThemeChange={changeChatTheme}
        />,
        document.body
      )}

      {timeLimitPopup !== null && typeof document !== "undefined" && createPortal(
        <TimeLimitPopup minutes={timeLimitPopup} onContinue={() => setTimeLimitPopup(null)} />,
        document.body
      )}

      {showPublishModal && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center" style={{ height: "100dvh" }}>
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-white/10 bg-ink-900 p-5 sm:rounded-3xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">{editingArticleId ? "Edit article" : "Write article"}</h3>
              <button
                type="button"
                onClick={() => { setShowPublishModal(false); setPublishError(""); setEditingArticleId(null); }}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/5 text-mist hover:text-white"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-col gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-mist">Title</label>
                <input
                  value={publishTitle}
                  onChange={(e) => setPublishTitle(e.target.value)}
                  placeholder="Article title"
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/30 focus:border-violet"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-mist">Category</label>
                <select
                  value={publishCategory}
                  onChange={(e) => setPublishCategory(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none focus:border-violet"
                >
                  {["World", "India", "Business", "Education", "Awareness"].map((c) => (
                    <option key={c} value={c} className="bg-ink-900">{c}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-mist">Body</label>
                <textarea
                  value={publishBody}
                  onChange={(e) => setPublishBody(e.target.value)}
                  placeholder="Article content — blank line = new paragraph"
                  rows={8}
                  className="w-full resize-none rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/30 focus:border-violet"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-mist">Image</label>
                {publishImageUrl ? (
                  <div className="relative mb-2 h-36 w-full overflow-hidden rounded-xl">
                    <img src={publishImageUrl} alt="Preview" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setPublishImageUrl("")}
                      className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
                      aria-label="Remove image"
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <label className="mb-2 flex h-24 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/5 text-sm text-mist hover:border-violet hover:text-white">
                    {uploadingPublishImage ? (
                      "Uploading…"
                    ) : (
                      <>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                          <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                        </svg>
                        Upload photo from device
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handlePublishImagePick}
                      disabled={uploadingPublishImage}
                    />
                  </label>
                )}
                <input
                  value={publishImageUrl}
                  onChange={(e) => setPublishImageUrl(e.target.value)}
                  placeholder="or paste an image URL…"
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/30 focus:border-violet"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-mist">
                <input
                  type="checkbox"
                  checked={publishFeatured}
                  onChange={(e) => setPublishFeatured(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-white/5"
                />
                Show in featured section
              </label>

              {publishError && (
                <p className="text-xs font-medium text-red-400">{publishError}</p>
              )}

              <button
                type="button"
                onClick={handlePublish}
                disabled={publishing || uploadingPublishImage}
                className="mt-1 w-full rounded-full bg-gradient-to-r from-violet to-violet-light py-3 text-sm font-semibold text-white shadow-lg shadow-violet/30 disabled:opacity-50"
              >
                {publishing ? (editingArticleId ? "Saving…" : "Publishing…") : (editingArticleId ? "Save changes" : "Publish")}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {confirmDeleteId && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm px-6" style={{ height: "100dvh" }}>
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-ink-900 p-5">
            <h3 className="font-display text-base font-bold text-white">Article delete karein?</h3>
            <p className="mt-2 text-sm text-mist">Ye action undo nahi ho sakta.</p>
            {publishError && (
              <p className="mt-2 text-xs font-medium text-red-400">{publishError}</p>
            )}
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => { setConfirmDeleteId(null); setPublishError(""); }}
                className="flex-1 rounded-full bg-white/5 py-2.5 text-sm font-semibold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteArticle(confirmDeleteId)}
                disabled={deletingArticle}
                className="flex-1 rounded-full bg-red-500 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {deletingArticle ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {imageViewerUrl && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/95"
          style={{ height: "100dvh", animation: "statusFadeIn 140ms ease-out" }}
          onClick={() => setImageViewerUrl(null)}
        >
          <button
            type="button"
            onClick={() => setImageViewerUrl(null)}
            aria-label="Close photo"
            className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm transition hover:bg-white/20"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
          </button>
          <img
            src={imageViewerUrl}
            alt="Photo"
            className="no-callout max-h-[90vh] max-w-[94vw] rounded-lg object-contain shadow-2xl"
            style={{ WebkitTouchCallout: "none" } as React.CSSProperties}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          />
        </div>,
        document.body
      )}

      {avatarViewer && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/95"
          style={{ height: "100dvh", animation: "statusFadeIn 140ms ease-out" }}
          onClick={() => setAvatarViewer(null)}
        >
          <button
            type="button"
            onClick={() => setAvatarViewer(null)}
            aria-label="Close profile photo"
            className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm transition hover:bg-white/20"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
          </button>
          <div className="flex flex-col items-center gap-4 px-6" onClick={(e) => e.stopPropagation()}>
            <img
              src={avatarViewer.url}
              alt={avatarViewer.name}
              onTouchEnd={(e) => e.preventDefault()}
              className="no-callout h-[min(80vw,360px)] w-[min(80vw,360px)] rounded-full object-cover shadow-2xl ring-1 ring-white/10"
              style={{ animation: "scrollBtnPop 0.2s ease-out", WebkitTouchCallout: "none" } as React.CSSProperties}
              onContextMenu={(e) => e.preventDefault()}
            />
            <p className="font-display text-base font-semibold text-white">{avatarViewer.name}</p>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
