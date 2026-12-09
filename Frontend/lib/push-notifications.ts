/**
 * Web Push for stock transfer / stock-in alerts (desktop + Android + installed iOS PWA).
 */

import apiClient from "@/lib/apiClient";
import { API_BASE } from "@/config/constants";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

export async function ensurePushSubscription(): Promise<"granted" | "denied" | "unsupported" | "error"> {
  if (!pushSupported()) return "unsupported";
  try {
    let permission = Notification.permission;
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") return permission === "denied" ? "denied" : "error";

    const keyRes = await apiClient.get(`${API_BASE}/push/vapid-public-key`);
    const publicKey = keyRes.data?.data?.publicKey as string | undefined;
    if (!publicKey) return "error";

    const reg =
      (await navigator.serviceWorker.getRegistration()) ||
      (await navigator.serviceWorker.register("/sw.js"));
    await navigator.serviceWorker.ready;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return "error";

    await apiClient.post(`${API_BASE}/push/subscribe`, {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    });
    return "granted";
  } catch (err) {
    console.warn("[push] subscribe failed", err);
    return "error";
  }
}

/** Local OS notification when the tab is open (complements Web Push). */
export function showLocalInventoryNotification(title: string, body: string, url?: string) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, {
      body,
      icon: "/icons/icon-192x192.png",
      badge: "/icons/icon-96x96.png",
      tag: "manpasand-inventory",
    });
    n.onclick = () => {
      window.focus();
      if (url) {
        const path = url.startsWith("http") ? url : `${window.location.origin}${url}`;
        window.location.href = path;
      }
      n.close();
    };
  } catch {
    // ignore
  }
}
