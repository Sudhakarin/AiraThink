"use client";

// components/AdminPanel.tsx  (WEBSITE)
// App ke Management panel jaisa hi: Overview · Users · User detail · Requests · Appeals
// · Deletions · Activity · Team (owner only).
// ✅ Saari permissions server par enforce hoti hain (admin.sql). Yahan ka role sirf UI ke liye.

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  roleRank,
  errMsg,
  adminStats,
  adminListUsers,
  adminGetUser,
  adminSetVerified,
  adminSetFlag,
  adminBanUser,
  adminListRequests,
  adminReviewRequest,
  adminListAdmins,
  adminAddAdmin,
  adminRemoveAdmin,
  adminAuditLog,
  adminListAppeals,
  adminReviewAppeal,
  adminSetNote,
  getSelfieUrl,
  adminUserDataStatus,
  adminGetUserLocation,
  adminListUserContacts,
  adminListUserDevices,
  adminExportUserBundle,
  adminListDeletionRequests,
  adminCancelDeletion,
} from "@/lib/admin";
import type {
  AdminRole,
  AdminStats,
  AdminUserRow,
  AdminUserDetail,
  AdminMember,
  AuditEntry,
  RequestStatus,
  UserFilter,
  UserFlag,
  VerificationRequestRow,
  AppealRow,
  AppealStatus,
  UserDataStatus,
  PreciseLocation,
  ContactDetail,
  DeviceRow,
  DeletionRow,
  DeletionStatus,
} from "@/lib/admin";

/* ================= TYPES & CONSTANTS ================= */

type AvatarComp = React.ComponentType<{ name: string; color: string; size?: number; avatarUrl?: string | null }>;
type BadgeComp = React.ComponentType<{ size?: number }>;
type TabId = "overview" | "users" | "requests" | "appeals" | "deletions" | "log" | "team";

type Props = {
  myId: string;
  role: AdminRole;
  onClose: () => void;
  Avatar: AvatarComp;
  VerifiedBadge: BadgeComp;
};

const VIOLET = "#7C5CFF";
const C = {
  amber: "#FFC857",
  green: "#34D399",
  red: "#F87171",
  teal: "#3EE0C4",
  blue: "#6EA8FF",
  lilac: "#B79CFF",
  muted: "rgba(255,255,255,0.55)",
};
const PAGE = 25;

const CARD = "overflow-hidden rounded-2xl bg-white/[0.045] ring-1 ring-inset ring-white/[0.07]";
const INPUT =
  "w-full rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-[15px] text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-violet";

const ROLE_META: Record<AdminRole, { label: string; color: string }> = {
  owner: { label: "Owner", color: C.amber },
  admin: { label: "Admin", color: VIOLET },
  moderator: { label: "Moderator", color: C.blue },
};

const BAN_CATEGORIES = ["Spam", "Harassment", "Fake account", "Scam or fraud", "Other"];
const BAN_DURATIONS: { label: string; days: number | null }[] = [
  { label: "1 day", days: 1 },
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "Permanent", days: null },
];

const PERM_ORDER = ["notifications", "camera", "microphone", "photos", "contacts", "location"];
const PERM_META: Record<string, { label: string; icon: IconName }> = {
  notifications: { label: "Notifications", icon: "bell" },
  camera: { label: "Camera", icon: "camera" },
  microphone: { label: "Microphone", icon: "mic" },
  photos: { label: "Photos and media", icon: "image" },
  contacts: { label: "Contacts", icon: "users" },
  location: { label: "Location", icon: "map-pin" },
};

/* ================= ICONS ================= */

const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  "shield-check": '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  "chevron-left": '<path d="m15 18-6-6 6-6"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  "eye-off": '<path d="M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 10 8 10 8a13 13 0 0 1-1.7 2.7"/><path d="M6.6 6.6A13.5 13.5 0 0 0 2 12s3 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/>',
  eye: '<path d="M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8z"/><circle cx="12" cy="12" r="3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  "user-plus": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>',
  "user-minus": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 11h-6"/>',
  "trending-up": '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  "map-pin": '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h8"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  dot: '<circle cx="12" cy="12" r="4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.5-1.5"/>',
} as const;
type IconName = keyof typeof ICONS;

function Icon({ name, size = 18, className = "", style }: { name: IconName; size?: number; className?: string; style?: React.CSSProperties }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      style={style}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}

/* ================= HELPERS ================= */

function withAlpha(hex: string, a: number) {
  const h = hex.replace("#", "");
  if (h.length !== 6) return hex;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return "Just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function timeLeft(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "due now";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${m}m left`;
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function describeAction(a: string): { label: string; icon: IconName; color: string } {
  switch (a) {
    case "verify": return { label: "Verified account", icon: "shield-check", color: C.teal };
    case "unverify": return { label: "Removed verification", icon: "x", color: C.muted };
    case "ban": return { label: "Banned account", icon: "ban", color: C.red };
    case "unban": return { label: "Unbanned account", icon: "unlock", color: C.green };
    case "messaging_restricted:on": return { label: "Restricted messaging", icon: "message", color: C.amber };
    case "messaging_restricted:off": return { label: "Lifted messaging restriction", icon: "message", color: C.green };
    case "feature_restricted:on": return { label: "Restricted features", icon: "tool", color: C.amber };
    case "feature_restricted:off": return { label: "Lifted feature restriction", icon: "tool", color: C.green };
    case "shadowbanned:on": return { label: "Shadowbanned", icon: "eye-off", color: C.amber };
    case "shadowbanned:off": return { label: "Removed shadowban", icon: "eye", color: C.green };
    case "request:approved": return { label: "Approved verification", icon: "shield-check", color: C.teal };
    case "request:rejected": return { label: "Rejected verification", icon: "shield", color: C.red };
    case "admin:add": return { label: "Added to admin team", icon: "user-plus", color: VIOLET };
    case "admin:remove": return { label: "Removed from admin team", icon: "user-minus", color: C.red };
    case "ban:expired": return { label: "Ban expired automatically", icon: "clock", color: C.green };
    case "appeal:submitted": return { label: "Appeal submitted", icon: "megaphone", color: C.amber };
    case "appeal:approved": return { label: "Approved appeal (ban lifted)", icon: "check", color: C.green };
    case "appeal:rejected": return { label: "Rejected appeal", icon: "x", color: C.red };
    case "note:update": return { label: "Updated admin note", icon: "doc", color: C.muted };
    case "view_precise_location": return { label: "Viewed precise location", icon: "map-pin", color: C.amber };
    case "view_contact_details": return { label: "Viewed contact details", icon: "users", color: C.amber };
    case "export_user_bundle": return { label: "Exported user data (legal request)", icon: "download", color: C.amber };
    case "cancel_account_deletion": return { label: "Cancelled account deletion", icon: "x", color: C.amber };
    case "view_device_info": return { label: "Viewed device & IP info", icon: "phone", color: C.amber };
    default: return { label: a, icon: "dot", color: C.muted };
  }
}

function permInfo(status?: string, canAsk?: boolean | null): { label: string; color: string } {
  switch (status) {
    case "granted": return { label: "Allowed", color: C.green };
    case "limited": return { label: "Limited", color: C.blue };
    case "denied": return { label: canAsk === false ? "Denied (blocked)" : "Denied", color: C.red };
    case "undetermined": return { label: "Not asked yet", color: C.amber };
    default: return { label: "No data", color: "#8A8F9C" };
  }
}

/* ================= CONTEXT (shared Avatar/Badge + toast + clipboard) ================= */

type Ctx = {
  Avatar: AvatarComp;
  VerifiedBadge: BadgeComp;
  notify: (msg: string) => void;
  copy: (text: string, label: string) => void;
  ensureOnline: () => boolean;
};
const UiCtx = createContext<Ctx | null>(null);
function useUi() {
  const c = useContext(UiCtx);
  if (!c) throw new Error("UiCtx missing");
  return c;
}

/* ================= SHARED UI ================= */

function Pill({ label, color, icon }: { label: string; color: string; icon?: IconName }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={{ background: withAlpha(color, 0.14), color }}
    >
      {icon && <Icon name={icon} size={11} />}
      {label}
    </span>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 mt-6 px-1 text-[11px] font-semibold uppercase tracking-wider text-mist">{children}</h3>;
}

function Group({ children }: { children: React.ReactNode }) {
  return <div className={`${CARD} divide-y divide-white/[0.06]`}>{children}</div>;
}

function IconTile({ icon, tint }: { icon: IconName; tint: string }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]" style={{ background: withAlpha(tint, 0.16), color: tint }}>
      <Icon name={icon} size={19} />
    </span>
  );
}

function EmptyCard({ icon, title, sub, onRetry }: { icon: IconName; title: string; sub?: string; onRetry?: () => void }) {
  return (
    <div className={`${CARD} flex flex-col items-center px-6 py-10 text-center`}>
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-mist">
        <Icon name={icon} size={24} />
      </span>
      <p className="text-[15px] font-semibold text-white">{title}</p>
      {sub && <p className="mt-1 max-w-xs text-sm text-mist">{sub}</p>}
      {onRetry && (
        <button onClick={onRetry} className="mt-4 rounded-full bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-95">
          Try again
        </button>
      )}
    </div>
  );
}

function SkeletonRows({ n = 4 }: { n?: number }) {
  return (
    <div className="space-y-2.5" aria-busy="true">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className={`${CARD} flex animate-pulse items-center gap-3 p-3.5`}>
          <div className="h-11 w-11 rounded-full bg-white/10" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-2/3 rounded bg-white/10" />
            <div className="h-3 w-2/5 rounded bg-white/10" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Chips<T extends string>({ items, value, onChange }: { items: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((it) => {
        const on = it.id === value;
        return (
          <button
            key={it.id}
            onClick={() => onChange(it.id)}
            className={`shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition ${
              on ? "border-violet bg-violet/20 text-white" : "border-white/10 bg-white/[0.04] text-mist hover:text-white"
            }`}
          >
            {it.label}
          </button>
        );
      })}
    </div>
  );
}

function Switch({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:cursor-not-allowed ${checked ? "bg-violet" : "bg-white/15"}`}
    >
      <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span
      className="inline-block animate-spin rounded-full border-2 border-white/25 border-t-white"
      style={{ width: size, height: size }}
      role="status"
      aria-label="Loading"
    />
  );
}

function MoreButton({ onClick, loading }: { onClick: () => void; loading: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={loading}
      className="mt-3 flex h-11 w-full items-center justify-center rounded-xl bg-white/[0.06] text-sm font-semibold text-white transition hover:bg-white/10 active:scale-[0.99] disabled:opacity-60"
    >
      {loading ? <Spinner /> : "Load more"}
    </button>
  );
}

function ListCount({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 px-1 text-xs font-medium text-mist">{children}</p>;
}

function UserAvatarName({
  name, username, avatarUrl, color, verified, sub,
}: { name: string; username?: string | null; avatarUrl?: string | null; color?: string | null; verified?: boolean | null; sub?: React.ReactNode }) {
  const { Avatar, VerifiedBadge } = useUi();
  return (
    <>
      <Avatar name={name || username || "?"} color={color || VIOLET} avatarUrl={avatarUrl} size={44} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center text-[15px] font-semibold text-white">
          <span className="truncate">{name || username || "Unknown"}</span>
          {verified ? <VerifiedBadge size={14} /> : null}
        </p>
        {sub !== undefined ? sub : username ? <p className="truncate text-xs text-mist">@{username}</p> : null}
      </div>
    </>
  );
}

function StatusPills({ u }: { u: Pick<AdminUserRow, "account_locked" | "shadowbanned" | "messaging_restricted" | "feature_restricted" | "admin_role"> }) {
  const restricted = u.messaging_restricted || u.feature_restricted;
  if (!u.account_locked && !u.shadowbanned && !restricted && !u.admin_role) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {u.admin_role && <Pill label={ROLE_META[u.admin_role].label} color={ROLE_META[u.admin_role].color} icon="shield" />}
      {u.account_locked && <Pill label="Banned" color={C.red} icon="ban" />}
      {u.shadowbanned && <Pill label="Shadowbanned" color={C.amber} icon="eye-off" />}
      {restricted && <Pill label="Restricted" color={C.amber} icon="alert" />}
    </div>
  );
}

function Field({ label, value, multiline }: { label: string; value: string | null | undefined; multiline?: boolean }) {
  return (
    <div className={multiline ? "flex flex-col gap-1 py-1.5" : "flex items-start justify-between gap-4 py-1.5"}>
      <span className="shrink-0 text-xs text-mist">{label}</span>
      <span className={`select-text break-words text-sm text-white ${multiline ? "whitespace-pre-wrap" : "text-right"}`}>{value || "—"}</span>
    </div>
  );
}

/* ================= DIALOGS ================= */

function Dialog({ onClose, children, wide }: { onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
      style={{ height: "100dvh" }}
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`max-h-[90dvh] w-full ${wide ? "max-w-md" : "max-w-sm"} overflow-y-auto rounded-3xl border border-white/10 bg-ink-900 p-5`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function DialogHead({ icon, color, title, message }: { icon: IconName; color: string; title: string; message?: string }) {
  return (
    <div className="flex flex-col items-center text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full" style={{ background: withAlpha(color, 0.15), color }}>
        <Icon name={icon} size={22} />
      </span>
      <h3 className="font-display text-lg font-bold text-white">{title}</h3>
      {message && <p className="mt-1.5 text-sm text-mist">{message}</p>}
    </div>
  );
}

function PromptDialog({
  icon, tone, title, message, confirmLabel, inputPlaceholder, required, onConfirm, onCancel,
}: {
  icon: IconName;
  tone: "danger" | "success" | "primary";
  title: string;
  message: string;
  confirmLabel: string;
  inputPlaceholder?: string;
  required?: boolean;
  onConfirm: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const color = tone === "danger" ? "#EF4444" : tone === "success" ? C.green : VIOLET;
  const disabled = !!required && text.trim().length < 3;
  return (
    <Dialog onClose={onCancel}>
      <DialogHead icon={icon} color={color} title={title} message={message} />
      {inputPlaceholder !== undefined && (
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={inputPlaceholder}
          maxLength={300}
          rows={3}
          className={`${INPUT} mt-4 resize-none`}
        />
      )}
      <div className="mt-5 flex gap-2.5">
        <button onClick={onCancel} className="h-11 flex-1 rounded-xl bg-white/10 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-[0.98]">
          Cancel
        </button>
        <button
          onClick={() => onConfirm(text.trim())}
          disabled={disabled}
          className="h-11 flex-1 rounded-xl text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
          style={{ background: color }}
        >
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}

function BanDialog({
  username, onConfirm, onCancel,
}: { username: string; onConfirm: (o: { reason: string; category: string; days: number | null }) => void; onCancel: () => void }) {
  const [cat, setCat] = useState(BAN_CATEGORIES[0]);
  const [days, setDays] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1.5 text-[13px] font-medium transition ${on ? "border-red-400 bg-red-500/20 text-white" : "border-white/10 bg-white/[0.04] text-mist hover:text-white"}`;
  return (
    <Dialog onClose={onCancel} wide>
      <DialogHead icon="ban" color="#EF4444" title={`Ban @${username}?`} message="They can still log in, but will only see a ban notice with Logout and Appeal." />
      <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wider text-mist">Category</p>
      <div className="flex flex-wrap gap-2">
        {BAN_CATEGORIES.map((c) => (
          <button key={c} onClick={() => setCat(c)} className={chip(cat === c)}>{c}</button>
        ))}
      </div>
      <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wider text-mist">Duration</p>
      <div className="flex flex-wrap gap-2">
        {BAN_DURATIONS.map((d) => (
          <button key={d.label} onClick={() => setDays(d.days)} className={chip(days === d.days)}>{d.label}</button>
        ))}
      </div>
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason shown to the user (optional)"
        maxLength={300}
        rows={3}
        className={`${INPUT} mt-4 resize-none`}
      />
      <div className="mt-5 flex gap-2.5">
        <button onClick={onCancel} className="h-11 flex-1 rounded-xl bg-white/10 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-[0.98]">Cancel</button>
        <button
          onClick={() => onConfirm({ reason: reason.trim(), category: cat, days })}
          className="h-11 flex-1 rounded-xl bg-[#EF4444] text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
        >
          Ban
        </button>
      </div>
    </Dialog>
  );
}

/* ================= PAGED LIST HOOK ================= */

function usePaged<T>(fetchPage: (offset: number) => Promise<T[]>, deps: unknown[]) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);
  const countRef = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  useEffect(() => {
    countRef.current = rows?.length ?? 0;
  }, [rows]);

  const load = useCallback(async (reset: boolean) => {
    const id = ++reqId.current;
    if (reset) {
      setRows(null);
      setError(null);
    } else {
      setLoadingMore(true);
    }
    try {
      const data = await fetchRef.current(reset ? 0 : countRef.current);
      if (id !== reqId.current) return;
      setRows((prev) => (reset ? data : [...(prev ?? []), ...data]));
      setHasMore(data.length === PAGE);
    } catch (e) {
      if (id !== reqId.current) return;
      setError(errMsg(e));
      if (reset) setRows([]);
    } finally {
      if (id === reqId.current) setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { rows, setRows, hasMore, loadingMore, error, load };
}

/* ================= ROOT ================= */

export default function AdminPanel({ myId, role, onClose, Avatar, VerifiedBadge }: Props) {
  const rank = roleRank(role);

  const [tab, setTab] = useState<TabId>("overview");
  const [visited, setVisited] = useState<TabId[]>(["overview"]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [patches, setPatches] = useState<Record<string, Partial<AdminUserRow>>>({});
  const [filterReq, setFilterReq] = useState<{ filter: UserFilter; nonce: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const copy = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        notify(`${label} copied`);
      } catch {
        notify("Couldn't copy — select and copy manually");
      }
    },
    [notify]
  );

  const ensureOnline = useCallback(() => {
    if (typeof navigator === "undefined" || navigator.onLine) return true;
    notify("You're offline. Connect to the internet to do this.");
    return false;
  }, [notify]);

  const loadStats = useCallback(async () => {
    try {
      setStats(await adminStats());
      setStatsError(null);
    } catch (e) {
      setStatsError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const goTab = useCallback((t: TabId) => {
    setSelectedId(null);
    setTab(t);
    setVisited((v) => (v.includes(t) ? v : [...v, t]));
  }, []);

  const openUsersWith = useCallback(
    (f: UserFilter) => {
      setFilterReq({ filter: f, nonce: Date.now() });
      goTab("users");
    },
    [goTab]
  );

  const onPatch = useCallback((id: string, p: Partial<AdminUserRow>) => {
    setPatches((prev) => ({ ...prev, [id]: { ...prev[id], ...p } }));
  }, []);

  const closeDetail = useCallback(() => {
    setSelectedId(null);
    loadStats();
  }, [loadStats]);

  function back() {
    if (selectedId) closeDetail();
    else onClose();
  }

  const tabs: { id: TabId; label: string; icon: IconName }[] = [
    { id: "overview", label: "Overview", icon: "grid" },
    { id: "users", label: "Users", icon: "users" },
  ];
  if (rank >= 2) {
    tabs.push({ id: "requests", label: "Requests", icon: "shield-check" });
    tabs.push({ id: "appeals", label: "Appeals", icon: "megaphone" });
    tabs.push({ id: "deletions", label: "Deletions", icon: "trash" });
    tabs.push({ id: "log", label: "Activity", icon: "clock" });
  }
  if (rank >= 3) tabs.push({ id: "team", label: "Team", icon: "key" });

  const badgeFor = (id: TabId) => (id === "requests" ? stats?.pending ?? 0 : id === "appeals" ? stats?.appeals ?? 0 : 0);
  const hide = (id: TabId) => (tab !== id || selectedId ? "hidden" : "");

  return (
    <UiCtx.Provider value={{ Avatar, VerifiedBadge, notify, copy, ensureOnline }}>
      <div className="fixed inset-0 z-[60] flex justify-center bg-ink-900" style={{ height: "100dvh" }}>
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-64"
          style={{ background: "radial-gradient(60% 100% at 50% 0%, rgba(124,92,255,0.20) 0%, rgba(124,92,255,0) 100%)" }}
        />
        <div className="relative flex h-full w-full max-w-3xl flex-col">
          <header className="flex items-center gap-1 px-2 pb-2" style={{ paddingTop: "max(0.625rem, env(safe-area-inset-top))" }}>
            <button
              onClick={back}
              aria-label="Back"
              className="flex h-10 w-10 items-center justify-center rounded-full text-white transition hover:bg-white/5 active:scale-95"
            >
              <Icon name="chevron-left" size={24} />
            </button>
            <h2 className="flex-1 font-display text-lg font-bold text-white">{selectedId ? "User" : "Management"}</h2>
            <span className="pr-2"><Pill label={ROLE_META[role].label} color={ROLE_META[role].color} icon="shield" /></span>
          </header>

          {!selectedId && (
            <nav className="flex gap-1.5 overflow-x-auto px-4 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Management sections">
              {tabs.map((t) => {
                const on = t.id === tab;
                const b = badgeFor(t.id);
                return (
                  <button
                    key={t.id}
                    onClick={() => goTab(t.id)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold transition ${
                      on ? "bg-violet text-white" : "bg-white/[0.06] text-mist hover:text-white"
                    }`}
                  >
                    <Icon name={t.icon} size={15} />
                    {t.label}
                    {b > 0 && (
                      <span className="ml-0.5 rounded-full bg-[#F4607A] px-1.5 text-[10px] font-bold leading-4 text-white">{b > 99 ? "99+" : b}</span>
                    )}
                  </button>
                );
              })}
            </nav>
          )}

          <div className="flex-1 overflow-y-auto overscroll-contain px-4 pt-1" style={{ paddingBottom: "max(2rem, env(safe-area-inset-bottom))" }}>
            {selectedId && (
              <UserDetailView key={selectedId} userId={selectedId} myId={myId} myRole={role} onClose={closeDetail} onPatch={onPatch} />
            )}

            {visited.includes("overview") && (
              <div className={hide("overview")}>
                <OverviewTab
                  role={role}
                  stats={stats}
                  error={statsError}
                  onRetry={loadStats}
                  onOpenUsers={openUsersWith}
                  onOpenRequests={() => goTab("requests")}
                  onOpenAppeals={() => goTab("appeals")}
                />
              </div>
            )}
            {visited.includes("users") && (
              <div className={hide("users")}>
                <UsersTab patches={patches} externalFilter={filterReq} onOpen={setSelectedId} />
              </div>
            )}
            {rank >= 2 && visited.includes("requests") && (
              <div className={hide("requests")}>
                <RequestsTab onOpenUser={setSelectedId} onChanged={loadStats} />
              </div>
            )}
            {rank >= 2 && visited.includes("appeals") && (
              <div className={hide("appeals")}>
                <AppealsTab onOpenUser={setSelectedId} onChanged={loadStats} />
              </div>
            )}
            {rank >= 2 && visited.includes("deletions") && (
              <div className={hide("deletions")}>
                <DeletionsTab onOpenUser={setSelectedId} />
              </div>
            )}
            {rank >= 2 && visited.includes("log") && (
              <div className={hide("log")}>
                <LogTab onOpenUser={setSelectedId} />
              </div>
            )}
            {rank >= 3 && visited.includes("team") && (
              <div className={hide("team")}>
                <TeamTab myId={myId} onChanged={loadStats} />
              </div>
            )}
          </div>
        </div>

        {toast && (
          <div
            role="status"
            className="pointer-events-none fixed inset-x-0 z-[90] flex justify-center px-4"
            style={{ bottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
          >
            <div className="rounded-full border border-white/10 bg-[#1b1b22] px-4 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</div>
          </div>
        )}
      </div>
    </UiCtx.Provider>
  );
}

/* ================= OVERVIEW ================= */

function OverviewTab({
  role, stats, error, onRetry, onOpenUsers, onOpenRequests, onOpenAppeals,
}: {
  role: AdminRole;
  stats: AdminStats | null;
  error: string | null;
  onRetry: () => void;
  onOpenUsers: (f: UserFilter) => void;
  onOpenRequests: () => void;
  onOpenAppeals: () => void;
}) {
  const rank = roleRank(role);
  const dayLetters = ["S", "M", "T", "W", "T", "F", "S"];
  const labels = Array.from({ length: 7 }).map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return dayLetters[d.getDay()];
  });

  const cards: { key: string; label: string; value: number; icon: IconName; tint: string; filter?: UserFilter }[] = stats
    ? [
        { key: "total", label: "Total users", value: stats.total, icon: "users", tint: VIOLET, filter: "all" },
        { key: "week", label: "New this week", value: stats.week, icon: "trending-up", tint: C.blue },
        { key: "verified", label: "Verified", value: stats.verified, icon: "shield-check", tint: C.teal, filter: "verified" },
        { key: "banned", label: "Banned", value: stats.banned, icon: "ban", tint: C.red, filter: "banned" },
        { key: "restricted", label: "Restricted", value: stats.restricted, icon: "alert", tint: C.amber, filter: "restricted" },
        { key: "shadow", label: "Shadowbanned", value: stats.shadowbanned, icon: "eye-off", tint: C.lilac, filter: "shadowbanned" },
      ]
    : [];
  const max = stats ? Math.max(1, ...stats.signups) : 1;

  return (
    <div>
      <div
        className="flex items-center gap-3.5 rounded-2xl p-4 ring-1 ring-inset ring-white/[0.08]"
        style={{ background: "linear-gradient(135deg, rgba(124,92,255,0.22), rgba(244,96,122,0.08))" }}
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white" style={{ background: withAlpha(VIOLET, 0.6) }}>
          <Icon name="shield-check" size={24} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg font-bold text-white">Management</p>
          <p className="text-sm text-mist">Moderate users and keep Airalance safe</p>
        </div>
      </div>

      {!stats && !error && <div className="mt-4"><SkeletonRows n={3} /></div>}
      {!stats && !!error && (
        <div className="mt-4"><EmptyCard icon="alert" title="Couldn't load overview" sub={error} onRetry={onRetry} /></div>
      )}

      {!!stats && (
        <>
          {rank >= 2 && stats.pending > 0 && (
            <button
              onClick={onOpenRequests}
              className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-amber-300/25 bg-amber-300/[0.07] p-3.5 text-left transition hover:bg-amber-300/10"
            >
              <IconTile icon="shield-check" tint={C.amber} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-white">
                  {stats.pending} verification {stats.pending === 1 ? "request" : "requests"} waiting
                </span>
                <span className="block text-xs text-mist">Review selfies and approve or reject</span>
              </span>
              <Icon name="chevron-right" size={18} className="text-white/30" />
            </button>
          )}
          {rank >= 2 && stats.appeals > 0 && (
            <button
              onClick={onOpenAppeals}
              className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-red-400/30 bg-red-500/[0.08] p-3.5 text-left transition hover:bg-red-500/10"
            >
              <IconTile icon="megaphone" tint={C.red} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-white">
                  {stats.appeals} ban {stats.appeals === 1 ? "appeal" : "appeals"} waiting
                </span>
                <span className="block text-xs text-mist">Decide whether to lift or keep the ban</span>
              </span>
              <Icon name="chevron-right" size={18} className="text-white/30" />
            </button>
          )}

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {cards.map((c) => {
              const inner = (
                <>
                  <span className="mb-2 flex h-8 w-8 items-center justify-center rounded-[9px]" style={{ background: withAlpha(c.tint, 0.16), color: c.tint }}>
                    <Icon name={c.icon} size={17} />
                  </span>
                  <span className="block font-display text-2xl font-bold text-white tabular-nums">{c.value.toLocaleString()}</span>
                  <span className="block text-xs text-mist">{c.label}</span>
                </>
              );
              return c.filter ? (
                <button key={c.key} onClick={() => onOpenUsers(c.filter as UserFilter)} className={`${CARD} p-3.5 text-left transition hover:bg-white/[0.07] active:scale-[0.98]`}>
                  {inner}
                </button>
              ) : (
                <div key={c.key} className={`${CARD} p-3.5`}>{inner}</div>
              );
            })}
          </div>

          <div className={`${CARD} mt-3 p-4`}>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[15px] font-semibold text-white">New signups</p>
                <p className="text-xs text-mist">Last 7 days</p>
              </div>
              <div className="text-right">
                <p className="font-display text-xl font-bold text-white">+{stats.week}</p>
                <p className="text-xs text-mist">{stats.today} today</p>
              </div>
            </div>
            <div className="mt-4 flex h-[130px] items-end justify-between gap-2">
              {stats.signups.map((v, i) => {
                const last = i === stats.signups.length - 1;
                return (
                  <div key={i} className="flex flex-1 flex-col items-center justify-end gap-1.5">
                    <span className="text-[11px] text-mist tabular-nums">{v}</span>
                    <div
                      className="w-full max-w-[34px] rounded-md"
                      style={{ height: Math.max(4, (v / max) * 84), background: last ? VIOLET : withAlpha(VIOLET, 0.35) }}
                    />
                    <span className={`text-[11px] ${last ? "text-white" : "text-mist"}`}>{labels[i]}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <SectionLabel>Quick actions</SectionLabel>
          <Group>
            <QuickRow icon="users" tint={VIOLET} title="Browse all users" onClick={() => onOpenUsers("all")} />
            <QuickRow icon="search" tint={C.blue} title="Find banned accounts" onClick={() => onOpenUsers("banned")} />
            <QuickRow icon="shield" tint={C.amber} title="Team & staff accounts" onClick={() => onOpenUsers("admins")} />
          </Group>
        </>
      )}
    </div>
  );
}

function QuickRow({ icon, tint, title, onClick }: { icon: IconName; tint: string; title: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3.5 px-4 py-3 text-left transition hover:bg-white/[0.03] active:bg-white/[0.07]">
      <IconTile icon={icon} tint={tint} />
      <span className="flex-1 text-[15px] font-medium text-white">{title}</span>
      <Icon name="chevron-right" size={18} className="text-white/25" />
    </button>
  );
}

/* ================= USERS ================= */

const USER_FILTERS: { id: UserFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "verified", label: "Verified" },
  { id: "unverified", label: "Not verified" },
  { id: "banned", label: "Banned" },
  { id: "restricted", label: "Restricted" },
  { id: "shadowbanned", label: "Shadowbanned" },
  { id: "admins", label: "Staff" },
];

function UsersTab({
  patches, externalFilter, onOpen,
}: {
  patches: Record<string, Partial<AdminUserRow>>;
  externalFilter: { filter: UserFilter; nonce: number } | null;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [filter, setFilter] = useState<UserFilter>("all");

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 350);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (externalFilter) {
      setFilter(externalFilter.filter);
      setQuery("");
      setDebounced("");
    }
  }, [externalFilter]);

  const { rows, hasMore, loadingMore, error, load } = usePaged<AdminUserRow>(
    (offset) => adminListUsers(debounced, filter, PAGE, offset),
    [debounced, filter]
  );

  return (
    <div>
      <div className="relative">
        <Icon name="search" size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/35" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, @username or email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${INPUT} pl-10 pr-10`}
        />
        {query.length > 0 && (
          <button onClick={() => setQuery("")} aria-label="Clear search" className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-white/40 hover:text-white">
            <Icon name="x" size={16} />
          </button>
        )}
      </div>

      <div className="mt-3"><Chips items={USER_FILTERS} value={filter} onChange={setFilter} /></div>

      <div className="mt-4">
        {rows === null ? (
          <SkeletonRows />
        ) : error && rows.length === 0 ? (
          <EmptyCard icon="alert" title="Couldn't load users" sub={error} onRetry={() => load(true)} />
        ) : rows.length === 0 ? (
          <EmptyCard icon="users" title="No users found" sub={debounced ? `Nothing matches “${debounced}”.` : "Nobody in this list yet."} />
        ) : (
          <>
            <ListCount>{rows.length}{hasMore ? "+" : ""} {rows.length === 1 ? "user" : "users"}</ListCount>
            <Group>
              {rows.map((r) => {
                const u = { ...r, ...patches[r.id] } as AdminUserRow;
                return (
                  <button key={r.id} onClick={() => onOpen(r.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/[0.03] active:bg-white/[0.07]">
                    <UserAvatarName
                      name={u.display_name}
                      username={u.username}
                      avatarUrl={u.avatar_url}
                      color={u.avatar_color}
                      verified={u.verified}
                      sub={
                        <>
                          <p className="truncate text-xs text-mist">@{u.username}{u.email ? ` · ${u.email}` : ""}</p>
                          <StatusPills u={u} />
                        </>
                      }
                    />
                    <Icon name="chevron-right" size={18} className="text-white/25" />
                  </button>
                );
              })}
            </Group>
            {hasMore && <MoreButton onClick={() => load(false)} loading={loadingMore} />}
          </>
        )}
      </div>
    </div>
  );
}

/* ================= USER DETAIL ================= */

function ToggleRow({
  icon, tint, title, subtitle, value, disabled, busy, onChange,
}: { icon: IconName; tint: string; title: string; subtitle: string; value: boolean; disabled?: boolean; busy?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className={`flex items-center gap-3.5 px-4 py-3 ${disabled ? "opacity-45" : ""}`}>
      <IconTile icon={icon} tint={tint} />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium text-white">{title}</p>
        <p className="text-xs text-mist">{subtitle}</p>
      </div>
      {busy ? <Spinner /> : <Switch checked={value} onChange={onChange} disabled={disabled} />}
    </div>
  );
}

function InfoLine({ label, value, onCopy }: { label: string; value: string; onCopy?: () => void }) {
  const inner = (
    <>
      <span className="shrink-0 text-sm text-mist">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-sm text-white">{value}</span>
      {onCopy && <Icon name="copy" size={15} className="text-white/35" />}
    </>
  );
  return onCopy ? (
    <button onClick={onCopy} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/[0.03]">{inner}</button>
  ) : (
    <div className="flex items-center gap-3 px-4 py-3">{inner}</div>
  );
}

function UserDetailView({
  userId, myId, myRole, onClose, onPatch,
}: { userId: string; myId: string; myRole: AdminRole; onClose: () => void; onPatch: (id: string, p: Partial<AdminUserRow>) => void }) {
  const { Avatar, VerifiedBadge, notify, copy, ensureOnline } = useUi();
  const [d, setD] = useState<AdminUserDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dlg, setDlg] = useState<"ban" | "unban" | null>(null);
  const [note, setNote] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const noteInit = useRef(false);
  const rank = roleRank(myRole);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setD(await adminGetUser(userId));
    } catch (e) {
      setErr(errMsg(e));
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (d && !noteInit.current) {
      noteInit.current = true;
      setNote(d.note ?? "");
    }
  }, [d]);

  async function refreshSilently() {
    try {
      setD(await adminGetUser(userId));
    } catch {}
  }

  if (!d) {
    return (
      <div>
        {err ? <EmptyCard icon="alert" title="Couldn't load user" sub={err} onRetry={load} /> : <SkeletonRows n={3} />}
      </div>
    );
  }

  const p = d.profile;
  const isSelf = userId === myId;
  const targetRank = roleRank(d.admin_role);
  const locked = isSelf || (targetRank > 0 && rank <= targetRank);
  const canRestrict = rank >= 1 && !locked;
  const canBan = rank >= 2 && !locked;
  const canVerify = rank >= 2;
  const banned = !!p.account_locked;

  async function toggleFlag(flag: UserFlag, value: boolean) {
    if (busy || !ensureOnline()) return;
    const prev = !!p[flag];
    setBusy(flag);
    setD((cur) => (cur ? { ...cur, profile: { ...cur.profile, [flag]: value } as AdminUserDetail["profile"] } : cur));
    try {
      await adminSetFlag(userId, flag, value);
      onPatch(userId, { [flag]: value } as Partial<AdminUserRow>);
      await refreshSilently();
    } catch (e) {
      setD((cur) => (cur ? { ...cur, profile: { ...cur.profile, [flag]: prev } as AdminUserDetail["profile"] } : cur));
      notify(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function toggleVerified(value: boolean) {
    if (busy || !ensureOnline()) return;
    const prev = !!p.verified;
    setBusy("verified");
    setD((cur) => (cur ? { ...cur, profile: { ...cur.profile, verified: value } } : cur));
    try {
      await adminSetVerified(userId, value);
      onPatch(userId, { verified: value });
      await refreshSilently();
    } catch (e) {
      setD((cur) => (cur ? { ...cur, profile: { ...cur.profile, verified: prev } } : cur));
      notify(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function doBan(ban: boolean, opts: { reason?: string; category?: string; days?: number | null } = {}) {
    setDlg(null);
    if (busy || !ensureOnline()) return;
    setBusy("ban");
    try {
      await adminBanUser(userId, ban, opts);
      onPatch(userId, { account_locked: ban, ban_reason: ban ? opts.reason || null : null });
      await refreshSilently();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function saveNote() {
    if (noteSaving || !ensureOnline()) return;
    setNoteSaving(true);
    try {
      await adminSetNote(userId, note.trim());
      setNoteSaved(true);
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setNoteSaving(false);
    }
  }

  const statusColor = (s: string) => (s === "approved" ? C.green : s === "rejected" ? C.red : C.amber);

  return (
    <div>
      <div
        className="flex items-center gap-4 rounded-2xl p-4 ring-1 ring-inset ring-white/[0.08]"
        style={{
          background: banned
            ? "linear-gradient(135deg, rgba(239,68,68,0.22), rgba(255,255,255,0.02))"
            : "linear-gradient(135deg, rgba(124,92,255,0.22), rgba(244,96,122,0.08))",
        }}
      >
        <Avatar name={p.display_name || p.username} color={p.avatar_color} avatarUrl={p.avatar_url} size={64} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center font-display text-lg font-bold text-white">
            <span className="truncate">{p.display_name || p.username}</span>
            {p.verified ? <VerifiedBadge size={17} /> : null}
          </p>
          <p className="truncate text-sm text-mist">@{p.username}</p>
          <StatusPills
            u={{
              account_locked: banned,
              shadowbanned: !!p.shadowbanned,
              messaging_restricted: !!p.messaging_restricted,
              feature_restricted: !!p.feature_restricted,
              admin_role: d.admin_role,
            }}
          />
        </div>
      </div>

      {banned && (
        <div className="mt-3 flex items-start gap-3 rounded-2xl border border-red-400/30 bg-red-500/[0.08] p-3.5">
          <Icon name="ban" size={18} className="mt-0.5 text-[#F87171]" />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-[#F87171]">This account is banned</p>
            <p className="mt-0.5 whitespace-pre-line text-xs text-mist">
              {p.ban_category ? `${p.ban_category} · ` : ""}
              {p.ban_reason ? `Reason: ${p.ban_reason}` : "No reason recorded."}
              {p.banned_at ? `\nSince ${formatDateTime(p.banned_at)}` : ""}
              {`\n${p.ban_until ? `Ends ${formatDateTime(p.ban_until)}` : "Permanent"}`}
            </p>
          </div>
        </div>
      )}

      <SectionLabel>Account</SectionLabel>
      <Group>
        <InfoLine label="Email" value={d.email ?? "—"} onCopy={d.email ? () => copy(d.email as string, "Email") : undefined} />
        <InfoLine label="User ID" value={p.id} onCopy={() => copy(p.id, "User ID")} />
        <InfoLine label="Joined" value={formatDate(p.created_at)} />
        <InfoLine label="Last sign-in" value={d.last_sign_in_at ? timeAgo(d.last_sign_in_at) : "—"} />
        <InfoLine
          label="Area"
          value={[p.location_district, p.location_city, p.location_region, p.location_country].filter(Boolean).join(", ") || "—"}
        />
        <InfoLine label="Contacts" value={(d.contacts_count ?? 0) > 0 ? `${d.contacts_count} encrypted` : "—"} />
      </Group>

      {rank >= 2 && <UserDataSection userId={p.id} canExport={rank >= 3} />}

      {locked && (
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl bg-white/[0.04] p-3.5 text-sm text-mist">
          <Icon name="lock" size={15} className="mt-0.5" />
          <span>
            {isSelf
              ? "This is your own account — moderation actions are disabled."
              : "This person has an equal or higher staff role, so you can’t change their status."}
          </span>
        </div>
      )}

      <SectionLabel>Moderation</SectionLabel>
      <Group>
        <ToggleRow icon="shield-check" tint={C.teal} title="Verified badge" subtitle={canVerify ? "Show the verified badge" : "Admins only"} value={!!p.verified} disabled={!canVerify} busy={busy === "verified"} onChange={toggleVerified} />
        <ToggleRow icon="message" tint={C.amber} title="Restrict messaging" subtitle="Can’t send new messages" value={!!p.messaging_restricted} disabled={!canRestrict} busy={busy === "messaging_restricted"} onChange={(v) => toggleFlag("messaging_restricted", v)} />
        <ToggleRow icon="tool" tint={C.amber} title="Restrict features" subtitle="Limits posting, status and more" value={!!p.feature_restricted} disabled={!canRestrict} busy={busy === "feature_restricted"} onChange={(v) => toggleFlag("feature_restricted", v)} />
        <ToggleRow icon="eye-off" tint={C.lilac} title="Shadowban" subtitle="Content hidden from others silently" value={!!p.shadowbanned} disabled={!canRestrict} busy={busy === "shadowbanned"} onChange={(v) => toggleFlag("shadowbanned", v)} />
      </Group>

      {rank >= 2 && (
        <button
          disabled={!canBan || busy === "ban"}
          onClick={() => setDlg(banned ? "unban" : "ban")}
          className={`mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-[15px] font-semibold transition active:scale-[0.99] disabled:opacity-45 ${
            banned ? "border-emerald-400/30 bg-emerald-400/10 text-[#34D399]" : "border-red-400/30 bg-red-500/10 text-[#F87171]"
          }`}
        >
          {busy === "ban" ? <Spinner /> : (<><Icon name={banned ? "unlock" : "ban"} size={18} />{banned ? "Unban account" : "Ban account"}</>)}
        </button>
      )}

      <SectionLabel>Permissions</SectionLabel>
      <Group>
        {PERM_ORDER.map((key) => {
          const row = (d.permissions ?? []).find((x) => x.permission === key);
          const meta = PERM_META[key];
          const info = permInfo(row?.status, row?.can_ask_again);
          return (
            <div key={key} className="flex items-center gap-3.5 px-4 py-3">
              <IconTile icon={meta.icon} tint={info.color} />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-medium text-white">{meta.label}</p>
                <p className="text-xs text-mist">{row ? `Changed ${timeAgo(row.changed_at)}` : "Not reported yet"}</p>
              </div>
              <Pill label={info.label} color={info.color} />
            </div>
          );
        })}
      </Group>
      <p className="mt-2 px-1 text-xs text-mist">
        {(d.permissions ?? []).length > 0
          ? `${(d.permissions[0].platform ?? "unknown").toString()} · app v${d.permissions[0].app_version ?? "?"} · last reported ${timeAgo(
              d.permissions.map((x) => x.updated_at).sort().slice(-1)[0]
            )}`
          : "Shows up after this user opens the latest app version."}
      </p>

      <SectionLabel>Admin note</SectionLabel>
      <div className={`${CARD} p-3`}>
        <textarea
          value={note}
          onChange={(e) => { setNote(e.target.value); setNoteSaved(false); }}
          placeholder="Private note — only staff can see this"
          maxLength={500}
          rows={4}
          className="w-full resize-none bg-transparent text-[15px] text-white placeholder:text-white/30 focus:outline-none"
        />
        <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5">
          <span className="text-xs text-mist">{note.length}/500</span>
          <button onClick={saveNote} disabled={noteSaving} className="flex h-9 min-w-[96px] items-center justify-center rounded-full bg-violet px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-95 disabled:opacity-60">
            {noteSaving ? <Spinner size={14} /> : noteSaved ? "Saved" : "Save note"}
          </button>
        </div>
      </div>

      {d.appeals.length > 0 && (
        <>
          <SectionLabel>Ban appeals</SectionLabel>
          <Group>
            {d.appeals.map((a) => (
              <div key={a.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium text-white">{formatDate(a.created_at)}</p>
                  <p className="mt-0.5 line-clamp-4 whitespace-pre-wrap text-sm text-white/75">{a.message}</p>
                  {!!a.review_note && <p className="mt-1 text-xs text-mist">Note: {a.review_note}</p>}
                </div>
                <Pill label={cap(a.status)} color={statusColor(a.status)} />
              </div>
            ))}
          </Group>
        </>
      )}

      {d.requests.length > 0 && (
        <>
          <SectionLabel>Verification history</SectionLabel>
          <Group>
            {d.requests.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium text-white">{formatDate(r.created_at)}</p>
                  {!!r.review_note && <p className="text-xs text-mist">{r.review_note}</p>}
                </div>
                <Pill label={cap(r.status)} color={statusColor(r.status)} />
              </div>
            ))}
          </Group>
        </>
      )}

      {d.log.length > 0 && (
        <>
          <SectionLabel>Recent actions</SectionLabel>
          <Group>
            {d.log.map((l, i) => {
              const m = describeAction(l.action);
              const reason = l.details?.reason || l.details?.note;
              return (
                <div key={`${l.created_at}-${i}`} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ background: withAlpha(m.color.startsWith("#") ? m.color : "#FFFFFF", 0.14), color: m.color }}>
                    <Icon name={m.icon} size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white">{m.label}</p>
                    <p className="text-xs text-mist">{l.admin_username ? `by @${l.admin_username} · ` : ""}{timeAgo(l.created_at)}</p>
                    {!!reason && <p className="mt-1 text-xs italic text-white/60">“{String(reason)}”</p>}
                  </div>
                </div>
              );
            })}
          </Group>
        </>
      )}

      {dlg === "ban" && <BanDialog username={p.username} onConfirm={(o) => doBan(true, o)} onCancel={() => setDlg(null)} />}
      {dlg === "unban" && (
        <PromptDialog
          icon="unlock"
          tone="success"
          title={`Unban @${p.username}?`}
          message="The ban notice will go away and they can use Airalance again."
          confirmLabel="Unban"
          onConfirm={() => doBan(false)}
          onCancel={() => setDlg(null)}
        />
      )}
    </div>
  );
}

/* ================= SENSITIVE USER DATA (consent-gated, audit-logged) ================= */

type DataKind = "location" | "contacts" | "devices";

function UserDataSection({ userId, canExport }: { userId: string; canExport: boolean }) {
  const { notify, ensureOnline } = useUi();
  const [status, setStatus] = useState<UserDataStatus | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<DataKind | null>(null);
  const [busy, setBusy] = useState<DataKind | null>(null);
  const [loc, setLoc] = useState<PreciseLocation | null | undefined>(undefined);
  const [contacts, setContacts] = useState<ContactDetail[] | null>(null);
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    adminUserDataStatus(userId)
      .then((s) => alive && setStatus(s))
      .catch((e) => alive && setStatusErr(errMsg(e)));
    return () => { alive = false; };
  }, [userId]);

  async function run(kind: DataKind, reason: string) {
    setAsk(null);
    if (!ensureOnline()) return;
    setBusy(kind);
    try {
      if (kind === "location") setLoc(await adminGetUserLocation(userId, reason));
      if (kind === "contacts") setContacts(await adminListUserContacts(userId, reason, 50, 0));
      if (kind === "devices") setDevices(await adminListUserDevices(userId, reason));
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function doExport(requestRef: string, authority: string) {
    setExportOpen(false);
    if (!ensureOnline()) return;
    try {
      const bundle = await adminExportUserBundle(userId, requestRef, authority);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `user-${userId}-export.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      notify("Export downloaded");
    } catch (e) {
      notify(errMsg(e));
    }
  }

  const btn = "flex w-full items-center gap-3.5 px-4 py-3 text-left transition hover:bg-white/[0.03] active:bg-white/[0.07] disabled:opacity-45";

  return (
    <div>
      <SectionLabel>Sensitive data</SectionLabel>
      <div className="mb-2 flex items-start gap-2.5 rounded-2xl bg-amber-300/[0.07] p-3 text-xs text-amber-200/90">
        <Icon name="lock" size={14} className="mt-0.5" />
        <span>Only available when the user has given consent. Every view is logged with your reason.</span>
      </div>
      {statusErr && <p className="mb-2 px-1 text-xs text-[#F87171]">{statusErr}</p>}
      <Group>
        <button className={btn} disabled={!status?.location_consent || !status?.has_location || busy === "location"} onClick={() => setAsk("location")}>
          <IconTile icon="map-pin" tint={C.amber} />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium text-white">Precise location</span>
            <span className="block text-xs text-mist">
              {!status ? "Checking…" : !status.location_consent ? "No consent given" : !status.has_location ? "No location saved" : "View last known location"}
            </span>
          </span>
          {busy === "location" ? <Spinner /> : <Icon name="chevron-right" size={18} className="text-white/25" />}
        </button>
        {loc !== undefined && (
          <div className="px-4 py-3 text-sm text-white">
            {loc ? (
              <>
                <p className="select-text">{loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}{loc.accuracy_m != null ? ` · ±${Math.round(loc.accuracy_m)} m` : ""}</p>
                <p className="text-xs text-mist">Captured {timeAgo(loc.captured_at)}</p>
                <a href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-violet-light">
                  <Icon name="link" size={13} /> Open in Maps
                </a>
              </>
            ) : (
              <p className="text-mist">No location available.</p>
            )}
          </div>
        )}

        <button className={btn} disabled={!status?.contacts_consent || !(status?.contact_count ?? 0) || busy === "contacts"} onClick={() => setAsk("contacts")}>
          <IconTile icon="users" tint={C.amber} />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium text-white">Contact details</span>
            <span className="block text-xs text-mist">
              {!status ? "Checking…" : !status.contacts_consent ? "No consent given" : status.contact_count === 0 ? "No contacts saved" : `${status.contact_count} contacts`}
            </span>
          </span>
          {busy === "contacts" ? <Spinner /> : <Icon name="chevron-right" size={18} className="text-white/25" />}
        </button>
        {contacts && (
          <div className="max-h-72 divide-y divide-white/[0.06] overflow-y-auto">
            {contacts.length === 0 && <p className="px-4 py-3 text-sm text-mist">No contacts returned.</p>}
            {contacts.map((c, i) => (
              <div key={i} className="px-4 py-2.5">
                <p className="text-sm font-medium text-white">{c.name || "(no name)"}</p>
                <p className="select-text break-words text-xs text-mist">{[...c.phones, ...c.emails].join(" · ") || "—"}</p>
              </div>
            ))}
          </div>
        )}

        <button className={btn} disabled={busy === "devices"} onClick={() => setAsk("devices")}>
          <IconTile icon="phone" tint={C.amber} />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-medium text-white">Devices & IP</span>
            <span className="block text-xs text-mist">Device model, OS, network and IP history</span>
          </span>
          {busy === "devices" ? <Spinner /> : <Icon name="chevron-right" size={18} className="text-white/25" />}
        </button>
        {devices && (
          <div className="max-h-72 divide-y divide-white/[0.06] overflow-y-auto">
            {devices.length === 0 && <p className="px-4 py-3 text-sm text-mist">No devices recorded.</p>}
            {devices.map((r, i) => (
              <div key={i} className="px-4 py-2.5 text-xs text-mist">
                <p className="select-text text-sm font-medium text-white">{[r.device_brand, r.device_model].filter(Boolean).join(" ") || "Unknown device"} · {r.ip}</p>
                <p>{[r.os_name, r.os_version].filter(Boolean).join(" ")}{r.app_version ? ` · app v${r.app_version}` : ""}</p>
                <p>{[r.network_type, r.cellular_gen, r.carrier].filter(Boolean).join(" · ") || "—"}</p>
                <p>{[r.locale, r.timezone].filter(Boolean).join(" · ")} · seen {r.seen_count}× · last {timeAgo(r.last_seen)}</p>
              </div>
            ))}
          </div>
        )}

        {canExport && (
          <button className={btn} onClick={() => setExportOpen(true)}>
            <IconTile icon="download" tint={C.red} />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-white">Export user data</span>
              <span className="block text-xs text-mist">Owner only · for legal requests</span>
            </span>
            <Icon name="chevron-right" size={18} className="text-white/25" />
          </button>
        )}
      </Group>

      {ask && (
        <PromptDialog
          icon="lock"
          tone="primary"
          title="Reason for access"
          message="This view is recorded in the activity log together with your reason."
          confirmLabel="View"
          inputPlaceholder="Why do you need this? (required)"
          required
          onConfirm={(t) => run(ask, t)}
          onCancel={() => setAsk(null)}
        />
      )}
      {exportOpen && <ExportDialog onConfirm={doExport} onCancel={() => setExportOpen(false)} />}
    </div>
  );
}

function ExportDialog({ onConfirm, onCancel }: { onConfirm: (ref: string, authority: string) => void; onCancel: () => void }) {
  const [ref, setRef] = useState("");
  const [authority, setAuthority] = useState("");
  const ok = ref.trim().length >= 3 && authority.trim().length >= 3;
  return (
    <Dialog onClose={onCancel}>
      <DialogHead icon="download" color={C.red} title="Export user data" message="Only for a valid legal request. This action is logged." />
      <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Request reference / case no." className={`${INPUT} mt-4`} />
      <input value={authority} onChange={(e) => setAuthority(e.target.value)} placeholder="Requesting authority" className={`${INPUT} mt-2.5`} />
      <div className="mt-5 flex gap-2.5">
        <button onClick={onCancel} className="h-11 flex-1 rounded-xl bg-white/10 text-sm font-semibold text-white transition hover:bg-white/15 active:scale-[0.98]">Cancel</button>
        <button onClick={() => onConfirm(ref.trim(), authority.trim())} disabled={!ok} className="h-11 flex-1 rounded-xl bg-[#EF4444] text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40">
          Export
        </button>
      </div>
    </Dialog>
  );
}

/* ================= VERIFICATION REQUESTS ================= */

const REQ_FILTERS: { id: RequestStatus; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "all", label: "All" },
];

function statusColor(s: string) {
  return s === "approved" ? C.green : s === "rejected" ? C.red : C.amber;
}

function RequestsTab({ onOpenUser, onChanged }: { onOpenUser: (id: string) => void; onChanged: () => void }) {
  const { notify, ensureOnline } = useUi();
  const [status, setStatus] = useState<RequestStatus>("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dlg, setDlg] = useState<{ req: VerificationRequestRow; approve: boolean } | null>(null);

  const { rows, setRows, hasMore, loadingMore, error, load } = usePaged<VerificationRequestRow>(
    (offset) => adminListRequests(status, PAGE, offset),
    [status]
  );

  async function review(req: VerificationRequestRow, approve: boolean, note: string) {
    setDlg(null);
    if (busyId || !ensureOnline()) return;
    setBusyId(req.id);
    try {
      await adminReviewRequest(req.id, approve, note);
      setRows((prev) =>
        (prev ?? [])
          .map((r) =>
            r.id === req.id
              ? { ...r, status: approve ? "approved" : "rejected", review_note: note || null, reviewed_at: new Date().toISOString(), verified: approve ? true : r.verified }
              : r
          )
          .filter((r) => status === "all" || r.status === status)
      );
      onChanged();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <Chips items={REQ_FILTERS} value={status} onChange={setStatus} />
      <div className="mt-4">
        {rows === null ? (
          <SkeletonRows n={3} />
        ) : error && rows.length === 0 ? (
          <EmptyCard icon="alert" title="Couldn't load requests" sub={error} onRetry={() => load(true)} />
        ) : rows.length === 0 ? (
          <EmptyCard
            icon="shield-check"
            title={status === "pending" ? "All caught up" : "No requests"}
            sub={status === "pending" ? "No verification requests are waiting." : "Nothing here yet."}
          />
        ) : (
          <div className="space-y-3">
            {rows.map((r) => (
              <RequestCard
                key={r.id}
                r={r}
                busy={busyId === r.id}
                onOpenUser={() => onOpenUser(r.user_id)}
                onApprove={() => setDlg({ req: r, approve: true })}
                onReject={() => setDlg({ req: r, approve: false })}
              />
            ))}
            {hasMore && <MoreButton onClick={() => load(false)} loading={loadingMore} />}
          </div>
        )}
      </div>

      {dlg && (
        <PromptDialog
          icon={dlg.approve ? "shield-check" : "x"}
          tone={dlg.approve ? "success" : "danger"}
          title={dlg.approve ? "Approve verification?" : "Reject request?"}
          message={dlg.approve ? `@${dlg.req.username ?? "user"} will get the verified badge.` : `@${dlg.req.username ?? "user"} can apply again later.`}
          confirmLabel={dlg.approve ? "Approve" : "Reject"}
          inputPlaceholder={dlg.approve ? "Note (optional)" : "Reason (optional)"}
          onConfirm={(t) => review(dlg.req, dlg.approve, t)}
          onCancel={() => setDlg(null)}
        />
      )}
    </div>
  );
}

function RequestCard({
  r, busy, onOpenUser, onApprove, onReject,
}: { r: VerificationRequestRow; busy: boolean; onOpenUser: () => void; onApprove: () => void; onReject: () => void }) {
  const [selfie, setSelfie] = useState<string | null>(null);
  const [selfieLoading, setSelfieLoading] = useState(false);
  const [selfieFailed, setSelfieFailed] = useState(false);
  const [zoom, setZoom] = useState(false);

  async function showSelfie() {
    if (!r.selfie_path || selfieLoading) return;
    setSelfieLoading(true);
    setSelfieFailed(false);
    const url = await getSelfieUrl(r.selfie_path);
    setSelfieLoading(false);
    if (url) setSelfie(url);
    else setSelfieFailed(true);
  }

  return (
    <div className={CARD}>
      <button onClick={onOpenUser} className="flex w-full items-center gap-3 p-3.5 text-left transition hover:bg-white/[0.03]">
        <UserAvatarName
          name={r.display_name ?? r.username ?? "?"}
          username={r.username}
          avatarUrl={r.avatar_url}
          color={r.avatar_color}
          verified={r.verified}
          sub={<p className="truncate text-xs text-mist">@{r.username ?? "—"} · {timeAgo(r.created_at)}</p>}
        />
        <Pill label={cap(r.status)} color={statusColor(r.status)} />
      </button>

      <div className="divide-y divide-white/[0.05] border-t border-white/[0.06] px-3.5 py-1.5">
        <Field label="Full name" value={r.full_name} />
        <Field label="Age" value={r.age != null ? String(r.age) : null} />
        <Field label="Nationality" value={r.nationality} />
        <Field label="Email" value={r.email} />
        {!!r.about && <Field label="About" value={r.about} multiline />}
        {!!r.links && <Field label="Links" value={r.links} multiline />}
        {!!r.review_note && <Field label="Review note" value={r.review_note} multiline />}
      </div>

      {!!r.selfie_path && (
        <div className="px-3.5 pb-3.5">
          {selfie ? (
            <button onClick={() => setZoom(true)} className="relative block w-full overflow-hidden rounded-xl" aria-label="Enlarge selfie">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selfie} alt="Selfie with document" className="h-56 w-full object-cover" />
              <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white">Click to enlarge</span>
            </button>
          ) : (
            <button onClick={showSelfie} disabled={selfieLoading} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-white/[0.07] text-sm font-semibold text-white transition hover:bg-white/10 disabled:opacity-60">
              {selfieLoading ? <Spinner /> : (<><Icon name="image" size={17} />{selfieFailed ? "Retry — couldn’t load selfie" : "View selfie with document"}</>)}
            </button>
          )}
        </div>
      )}

      {r.status === "pending" && (
        <div className="flex gap-2.5 border-t border-white/[0.06] p-3.5">
          <button onClick={onReject} disabled={busy} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 text-sm font-semibold text-[#F87171] transition hover:bg-red-500/15 active:scale-[0.98] disabled:opacity-50">
            <Icon name="x" size={17} /> Reject
          </button>
          <button onClick={onApprove} disabled={busy} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#34D399] text-sm font-semibold text-[#04342C] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50">
            {busy ? <Spinner /> : (<><Icon name="check" size={17} /> Approve</>)}
          </button>
        </div>
      )}

      {zoom && !!selfie && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/90 p-4" style={{ height: "100dvh" }} onClick={() => setZoom(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={selfie} alt="Selfie with document" className="max-h-full max-w-full rounded-xl object-contain" />
          <button aria-label="Close" className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white" onClick={() => setZoom(false)}>
            <Icon name="x" size={22} />
          </button>
        </div>
      )}
    </div>
  );
}

/* ================= BAN APPEALS ================= */

const APPEAL_FILTERS: { id: AppealStatus; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Lifted" },
  { id: "rejected", label: "Kept" },
  { id: "all", label: "All" },
];

function AppealsTab({ onOpenUser, onChanged }: { onOpenUser: (id: string) => void; onChanged: () => void }) {
  const { notify, ensureOnline } = useUi();
  const [status, setStatus] = useState<AppealStatus>("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dlg, setDlg] = useState<{ a: AppealRow; approve: boolean } | null>(null);

  const { rows, setRows, hasMore, loadingMore, error, load } = usePaged<AppealRow>(
    (offset) => adminListAppeals(status, PAGE, offset),
    [status]
  );

  async function review(a: AppealRow, approve: boolean, note: string) {
    setDlg(null);
    if (busyId || !ensureOnline()) return;
    setBusyId(a.id);
    try {
      await adminReviewAppeal(a.id, approve, note);
      setRows((prev) =>
        (prev ?? [])
          .map((r) =>
            r.id === a.id
              ? { ...r, status: approve ? "approved" : "rejected", review_note: note || null, reviewed_at: new Date().toISOString(), still_banned: approve ? false : r.still_banned }
              : r
          )
          .filter((r) => status === "all" || r.status === status)
      );
      onChanged();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <Chips items={APPEAL_FILTERS} value={status} onChange={setStatus} />
      <div className="mt-4">
        {rows === null ? (
          <SkeletonRows n={3} />
        ) : error && rows.length === 0 ? (
          <EmptyCard icon="alert" title="Couldn't load appeals" sub={error} onRetry={() => load(true)} />
        ) : rows.length === 0 ? (
          <EmptyCard
            icon="megaphone"
            title={status === "pending" ? "No appeals waiting" : "No appeals"}
            sub={status === "pending" ? "Banned users’ appeals will show up here." : "Nothing here yet."}
          />
        ) : (
          <div className="space-y-3">
            {rows.map((a) => (
              <div key={a.id} className={CARD}>
                <button onClick={() => onOpenUser(a.user_id)} className="flex w-full items-center gap-3 p-3.5 text-left transition hover:bg-white/[0.03]">
                  <UserAvatarName
                    name={a.display_name ?? a.username ?? "?"}
                    username={a.username}
                    avatarUrl={a.avatar_url}
                    color={a.avatar_color}
                    sub={<p className="truncate text-xs text-mist">@{a.username ?? "—"} · {timeAgo(a.created_at)}</p>}
                  />
                  <Pill label={a.status === "approved" ? "Lifted" : a.status === "rejected" ? "Kept" : "Pending"} color={statusColor(a.status)} />
                </button>

                <div className="divide-y divide-white/[0.05] border-t border-white/[0.06] px-3.5 py-1.5">
                  <Field label="Ban category" value={a.ban_category} />
                  <Field label="Ban reason" value={a.ban_reason} multiline />
                  <Field label="Ban ends" value={a.ban_until ? formatDateTime(a.ban_until) : "Permanent"} />
                  <Field label="Email" value={a.email} />
                </div>

                <div className="px-3.5 pb-3.5 pt-1">
                  <p className="mb-1.5 text-xs text-mist">Appeal message</p>
                  <div className="select-text whitespace-pre-wrap rounded-xl bg-white/[0.05] p-3 text-sm text-white">{a.message}</div>
                  {!!a.review_note && <p className="mt-2 text-xs text-mist">Review note: {a.review_note}</p>}
                </div>

                {a.status === "pending" && (
                  <div className="flex gap-2.5 border-t border-white/[0.06] p-3.5">
                    <button onClick={() => setDlg({ a, approve: false })} disabled={busyId === a.id} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 text-sm font-semibold text-[#F87171] transition hover:bg-red-500/15 active:scale-[0.98] disabled:opacity-50">
                      <Icon name="ban" size={16} /> Keep ban
                    </button>
                    <button onClick={() => setDlg({ a, approve: true })} disabled={busyId === a.id} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#34D399] text-sm font-semibold text-[#04342C] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50">
                      {busyId === a.id ? <Spinner /> : (<><Icon name="unlock" size={16} /> Lift ban</>)}
                    </button>
                  </div>
                )}
              </div>
            ))}
            {hasMore && <MoreButton onClick={() => load(false)} loading={loadingMore} />}
          </div>
        )}
      </div>

      {dlg && (
        <PromptDialog
          icon={dlg.approve ? "unlock" : "ban"}
          tone={dlg.approve ? "success" : "danger"}
          title={dlg.approve ? "Lift this ban?" : "Keep the ban?"}
          message={
            dlg.approve
              ? `@${dlg.a.username ?? "user"} will be unbanned right away.`
              : `@${dlg.a.username ?? "user"} will see your note and can appeal again after 24 hours.`
          }
          confirmLabel={dlg.approve ? "Lift ban" : "Keep ban"}
          inputPlaceholder={dlg.approve ? "Note (optional)" : "Note shown to the user (optional)"}
          onConfirm={(t) => review(dlg.a, dlg.approve, t)}
          onCancel={() => setDlg(null)}
        />
      )}
    </div>
  );
}

/* ================= ACCOUNT DELETIONS ================= */

const DELETION_FILTERS: { id: DeletionStatus; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "completed", label: "Deleted" },
  { id: "failed", label: "Failed" },
  { id: "cancelled", label: "Cancelled" },
];

function DeletionsTab({ onOpenUser }: { onOpenUser: (id: string) => void }) {
  const { notify, ensureOnline } = useUi();
  const [status, setStatus] = useState<DeletionStatus>("pending");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<DeletionRow | null>(null);

  const { rows, setRows, hasMore, loadingMore, error, load } = usePaged<DeletionRow>(
    (offset) => adminListDeletionRequests(status, PAGE, offset),
    [status]
  );

  async function cancel(r: DeletionRow) {
    setConfirm(null);
    if (busyId !== null || !ensureOnline()) return;
    setBusyId(r.id);
    try {
      await adminCancelDeletion(r.id);
      setRows((prev) => (prev ?? []).filter((x) => x.id !== r.id));
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <Chips items={DELETION_FILTERS} value={status} onChange={setStatus} />
      <div className="mt-4">
        {rows === null ? (
          <SkeletonRows n={3} />
        ) : error && rows.length === 0 ? (
          <EmptyCard icon="alert" title="Couldn't load deletion requests" sub={error} onRetry={() => load(true)} />
        ) : rows.length === 0 ? (
          <EmptyCard icon="trash" title={`No ${status} deletion requests`} />
        ) : (
          <div className="space-y-3">
            {rows.map((r) => (
              <div key={r.id} className={`${CARD} p-3.5`}>
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-white">{r.full_name || "(no name)"}</p>
                  {r.status === "pending" ? (
                    <span className="text-xs font-semibold text-[#FFC857]">{timeLeft(r.scheduled_for)}</span>
                  ) : (
                    <span className="text-xs font-semibold" style={{ color: r.status === "completed" ? C.green : r.status === "failed" ? C.red : C.muted }}>
                      {r.status}
                    </span>
                  )}
                </div>
                <p className="mt-1 select-text text-xs text-mist">@{r.username ?? "—"} · {r.email ?? "—"}</p>
                {!!r.phone && <p className="select-text text-xs text-mist">{r.phone}</p>}
                {!!r.reason && <p className="mt-2 text-sm text-white">Reason: {r.reason}</p>}
                {!!r.details && <p className="mt-1 text-xs italic text-white/60">“{r.details}”</p>}
                <p className="mt-2 text-[11px] text-mist">
                  Requested {new Date(r.requested_at).toLocaleString()}
                  {r.processed_at ? ` · Processed ${new Date(r.processed_at).toLocaleString()}` : ""}
                </p>
                {!!r.error && <p className="mt-1 text-[11px] text-[#F87171]">Error: {r.error}</p>}

                {(r.status === "pending" || r.status === "failed") && (
                  <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-3">
                    <button onClick={() => onOpenUser(r.user_id)} className="text-sm font-semibold text-violet-light hover:underline">Open user</button>
                    {r.status === "pending" && (
                      <button onClick={() => setConfirm(r)} disabled={busyId === r.id} className="text-sm font-semibold text-[#F87171] hover:underline disabled:opacity-50">
                        {busyId === r.id ? <Spinner size={14} /> : "Cancel deletion"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {hasMore && <MoreButton onClick={() => load(false)} loading={loadingMore} />}
          </div>
        )}
      </div>

      {confirm && (
        <PromptDialog
          icon="x"
          tone="danger"
          title="Cancel deletion?"
          message={`${confirm.full_name || confirm.username || "This user"}'s account will NOT be deleted.`}
          confirmLabel="Cancel deletion"
          onConfirm={() => cancel(confirm)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

/* ================= ACTIVITY LOG ================= */

function LogTab({ onOpenUser }: { onOpenUser: (id: string) => void }) {
  const { rows, hasMore, loadingMore, error, load } = usePaged<AuditEntry>((offset) => adminAuditLog(PAGE, offset), []);

  if (rows === null) return <SkeletonRows n={4} />;
  if (error && rows.length === 0) return <EmptyCard icon="alert" title="Couldn't load activity" sub={error} onRetry={() => load(true)} />;
  if (rows.length === 0) return <EmptyCard icon="clock" title="No activity yet" sub="Admin actions will be logged here." />;

  return (
    <div>
      <ListCount>Recent admin actions</ListCount>
      <Group>
        {rows.map((l) => {
          const m = describeAction(l.action);
          const reason = l.details?.reason || l.details?.note;
          const tint = m.color.startsWith("#") ? m.color : "#FFFFFF";
          const Row = l.target_id ? "button" : "div";
          return (
            <Row
              key={l.id}
              {...(l.target_id ? { onClick: () => onOpenUser(l.target_id as string) } : {})}
              className={`flex w-full items-start gap-3 px-4 py-3 text-left ${l.target_id ? "transition hover:bg-white/[0.03]" : ""}`}
            >
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ background: withAlpha(tint, 0.14), color: m.color }}>
                <Icon name={m.icon} size={15} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-white">{m.label}{l.target_username ? ` · @${l.target_username}` : ""}</span>
                <span className="block text-xs text-mist">{l.admin_username ? `by @${l.admin_username} · ` : ""}{timeAgo(l.created_at)}</span>
                {!!reason && <span className="mt-1 block text-xs italic text-white/60">“{String(reason)}”</span>}
              </span>
            </Row>
          );
        })}
      </Group>
      {hasMore && <MoreButton onClick={() => load(false)} loading={loadingMore} />}
    </div>
  );
}

/* ================= TEAM (owner only) ================= */

function TeamTab({ myId, onChanged }: { myId: string; onChanged: () => void }) {
  const { notify, ensureOnline } = useUi();
  const [members, setMembers] = useState<AdminMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [newRole, setNewRole] = useState<"admin" | "moderator">("admin");
  const [adding, setAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<AdminMember | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMembers(await adminListAdmins());
    } catch (e) {
      setError(errMsg(e));
      setMembers((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function add() {
    const v = identifier.trim();
    if (!v || adding || !ensureOnline()) return;
    setAdding(true);
    try {
      await adminAddAdmin(v, newRole);
      setIdentifier("");
      await load();
      onChanged();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setAdding(false);
    }
  }

  async function remove(m: AdminMember) {
    setRemoveTarget(null);
    if (!ensureOnline()) return;
    try {
      await adminRemoveAdmin(m.user_id);
      setMembers((prev) => (prev ?? []).filter((x) => x.user_id !== m.user_id));
      onChanged();
    } catch (e) {
      notify(errMsg(e));
    }
  }

  return (
    <div>
      <div className={`${CARD} p-4`}>
        <p className="text-[15px] font-semibold text-white">Give someone access</p>
        <p className="mb-3 mt-0.5 text-xs text-mist">Enter their email or @username. They need an Airalance account.</p>
        <div className="relative">
          <Icon name="user-plus" size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/35" />
          <input
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") add(); }}
            placeholder="email or @username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={`${INPUT} pl-10`}
          />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {(["admin", "moderator"] as const).map((r) => {
            const on = newRole === r;
            return (
              <button
                key={r}
                onClick={() => setNewRole(r)}
                className={`rounded-xl border p-3 text-left transition ${on ? "border-violet bg-violet/10" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"}`}
              >
                <span className={`block text-sm font-semibold ${on ? "text-white" : "text-white/75"}`}>{ROLE_META[r].label}</span>
                <span className="block text-[11px] text-mist">{r === "admin" ? "Verify, ban, review requests" : "Restrict & shadowban only"}</span>
              </button>
            );
          })}
        </div>

        <button
          onClick={add}
          disabled={!identifier.trim() || adding}
          className="mt-3 flex h-11 w-full items-center justify-center rounded-xl bg-violet text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
        >
          {adding ? <Spinner /> : "Add to team"}
        </button>
      </div>

      <SectionLabel>Staff</SectionLabel>
      {members === null ? (
        <SkeletonRows n={2} />
      ) : error && members.length === 0 ? (
        <EmptyCard icon="alert" title="Couldn't load team" sub={error} onRetry={load} />
      ) : (
        <Group>
          {members.map((m) => {
            const meta = ROLE_META[m.role];
            const removable = m.role !== "owner" && m.user_id !== myId;
            return (
              <div key={m.user_id} className="flex items-center gap-3 px-4 py-3">
                <UserAvatarName
                  name={m.display_name ?? m.username ?? "?"}
                  username={m.username}
                  avatarUrl={m.avatar_url}
                  color={m.avatar_color}
                  sub={
                    <>
                      <p className="truncate text-xs text-mist">{m.username ? `@${m.username}` : ""}{m.email ? ` · ${m.email}` : ""}</p>
                      <div className="mt-1.5"><Pill label={meta.label} color={meta.color} icon="shield" /></div>
                    </>
                  }
                />
                {removable && (
                  <button onClick={() => setRemoveTarget(m)} className="rounded-full border border-red-400/30 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-[#F87171] transition hover:bg-red-500/15 active:scale-95">
                    Remove
                  </button>
                )}
              </div>
            );
          })}
        </Group>
      )}

      {removeTarget && (
        <PromptDialog
          icon="user-minus"
          tone="danger"
          title="Remove from team?"
          message={`@${removeTarget.username ?? "user"} will lose access to Management immediately.`}
          confirmLabel="Remove"
          onConfirm={() => remove(removeTarget)}
          onCancel={() => setRemoveTarget(null)}
        />
      )}
    </div>
  );
}
