/**
 * Web Push for stock transfer / stock-in alerts (desktop + Android + installed iOS PWA).
 * iOS and Chrome require a user tap before Notification.requestPermission().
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

export function isIosDevice() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const iPadOs = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || iPadOs;
}

export function isStandalonePwa() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

/** iOS Web Push only works after Add to Home Screen (iOS 16.4+). */
export function iosNeedsHomeScreen() {
  return isIosDevice() && !isStandalonePwa();
}

export function pushSupported() {
  if (typeof window === "undefined") return false;
  if (iosNeedsHomeScreen()) return false;
  return (
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

async function getPushRegistration() {
  const existing = await navigator.serviceWorker.getRegistration();
  const reg = existing || (await navigator.serviceWorker.register("/sw.js"));
  await navigator.serviceWorker.ready;
  try {
    await reg.update();
  } catch {
    /* ignore */
  }
  return reg;
}

/** Must run as the first await in a tap handler — iOS drops permission otherwise. */
export async function requestNotificationPermissionFromGesture(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  return Notification.requestPermission();
}

/**
 * Subscribe this browser/PWA and save the endpoint for the signed-in user.
 * Pass `requestPermission: true` only from a click/tap handler.
 */
export async function ensurePushSubscription(opts?: {
  requestPermission?: boolean;
}): Promise<"granted" | "denied" | "unsupported" | "error" | "prompt"> {
  if (iosNeedsHomeScreen()) return "unsupported";
  if (!pushSupported()) return "unsupported";
  try {
    let permission = Notification.permission;
    if (permission === "default") {
      if (!opts?.requestPermission) return "prompt";
      permission = await requestNotificationPermissionFromGesture();
      if (permission === "unsupported") return "unsupported";
    }
    if (permission !== "granted") return permission === "denied" ? "denied" : "error";

    const keyRes = await apiClient.get(`${API_BASE}/push/vapid-public-key`);
    const publicKey = keyRes.data?.data?.publicKey as string | undefined;
    if (!publicKey) return "error";

    const reg = await getPushRegistration();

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

export async function sendTestPushNotification() {
  await apiClient.post(`${API_BASE}/push/test`);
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
