import { createClient } from "@/lib/supabase/client";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array) {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

export async function subscribeToPush(userId: string) {
  if (typeof window === "undefined") return;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;

  // Only ask if still undecided (the popup itself is triggered from a user tap in ChatClient)
  let permission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission !== "granted") return;

  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!vapidKey) throw new Error("NEXT_PUBLIC_VAPID_PUBLIC_KEY is missing");

  await navigator.serviceWorker.register("/sw.js");
  // Wait until the service worker is ACTIVE (subscribing earlier fails on iOS/Safari),
  // but never hang forever if it fails to start.
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Service worker not ready")), 10000)
    ),
  ]);

  const appKey = urlBase64ToUint8Array(vapidKey);

  // Re-use the existing subscription only if it was made with the CURRENT VAPID key.
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription.options.applicationServerKey, appKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appKey,
    });
  }

  const raw = subscription.toJSON();
  if (!raw.endpoint || !raw.keys?.p256dh || !raw.keys?.auth) {
    throw new Error("Push subscription is missing keys");
  }

  // The endpoint belongs to whoever is logged in on this browser right now.
  // (A plain upsert fails when another account used the same browser before: RLS blocks it.)
  const supabase = createClient();
  const { error } = await supabase.rpc("claim_push_subscription", {
    p_endpoint: raw.endpoint,
    p_p256dh: raw.keys.p256dh,
    p_auth: raw.keys.auth,
  });
  if (error) throw new Error(`Saving push subscription failed: ${error.message}`);
}
