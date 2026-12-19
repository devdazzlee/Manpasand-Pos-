"use client";

import { useEffect, useState } from "react";
import { Bell, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ensurePushSubscription,
  getNotificationPermission,
  iosNeedsHomeScreen,
  isIosDevice,
  isStandalonePwa,
  pushSupported,
  requestNotificationPermissionFromGesture,
  sendTestPushNotification,
} from "@/lib/push-notifications";

const DISMISS_KEY = "manpasand:notify-banner-dismissed";

export function NotificationEnableBanner() {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [iosHint, setIosHint] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    const iosTab = iosNeedsHomeScreen();
    // iPhone Safari tab cannot keep this banner dismissed — Home Screen is required.
    if (!iosTab) {
      try {
        if (sessionStorage.getItem(DISMISS_KEY) === "1") return;
      } catch {
        /* ignore */
      }
    }
    const permission = getNotificationPermission();
    setIosHint(iosTab);
    setDenied(permission === "denied");
    if (iosTab || permission !== "granted" || !pushSupported()) {
      setVisible(true);
    } else {
      void ensurePushSubscription().then((status) => {
        if (status !== "granted") setVisible(true);
      });
    }
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  const enable = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (iosNeedsHomeScreen()) {
        setMessage("iPhone steps: 1) Safari Share  2) Add to Home Screen  3) Open MANPASAND POS from the new icon  4) Tap Enable notifications.");
        return;
      }
      // iOS/Chrome: permission prompt must be the first await after the tap.
      const permission = await requestNotificationPermissionFromGesture();
      if (permission === "denied") {
        setDenied(true);
        setMessage(
          isIosDevice()
            ? "Open iPhone Settings → Notifications → MANPASAND POS → Allow Notifications, then tap Enable again."
            : "Notifications are blocked. Allow them in the browser / phone settings for this site, then tap Enable.",
        );
        return;
      }
      const status = await ensurePushSubscription({ requestPermission: false });
      if (status === "granted") {
        try {
          await sendTestPushNotification();
        } catch {
          /* subscribe succeeded; test is optional */
        }
        setVisible(false);
        return;
      }
      if (status === "denied") {
        setDenied(true);
        setMessage("Notifications are blocked. Allow them in the browser / phone settings for this site, then tap Enable.");
        return;
      }
      if (status === "unsupported") {
        setMessage("This browser cannot receive app-style alerts. Use Chrome/Edge on desktop or Android, or the Home Screen app on iOS.");
        return;
      }
      setMessage("Could not turn on alerts. Check that you are signed in and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-x-3 bottom-3 z-[70] mx-auto max-w-xl rounded-xl border border-blue-200 bg-white p-3 shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4 sm:left-auto">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
          <Bell className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900">Enable stock transfer alerts</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            {iosHint
              ? "iPhone/iPad: open this site in Safari → Share → Add to Home Screen. Then open MANPASAND POS from that icon (not Safari) and tap Enable. Alerts then appear on the lock screen like other apps."
              : denied
                ? isIosDevice() && isStandalonePwa()
                  ? "iPhone blocked alerts. Settings → Notifications → MANPASAND POS → Allow Notifications."
                  : "Alerts are blocked on this device. Allow notifications for pos.manpasandstore.com, then tap Enable."
                : "Get lock-screen alerts for incoming stock transfers on iPhone, Android, and desktop — even when the till is in the background."}
          </p>
          {message ? <p className="mt-1.5 text-xs text-amber-800">{message}</p> : null}
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              className="h-8 bg-blue-600 text-white hover:bg-blue-700"
              disabled={busy}
              onClick={() => void enable()}
            >
              {busy ? "Enabling…" : iosHint ? "Show iPhone steps" : "Enable notifications"}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 text-slate-600" onClick={dismiss}>
              Not now
            </Button>
          </div>
        </div>
        <button
          type="button"
          className="rounded-md p-1 text-slate-400 hover:bg-slate-50 hover:text-slate-700"
          onClick={dismiss}
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
