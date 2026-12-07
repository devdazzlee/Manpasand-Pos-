"use client";

import { useState, useEffect } from "react";
import { LoginForm } from "@/components/login-form";
import { Dashboard } from "@/components/dashboard";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { clearTabFromUrl } from "@/lib/dashboard-tabs";
import { clearPosBranchChoice } from "@/hooks/use-pos-branch";
import { clearBranchScope } from "@/lib/branch-scope";

export default function Home() {
  const [token, setToken] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const storedToken = localStorage.getItem("token");
    setToken(storedToken);
    
    // Log branch information if already logged in
    if (storedToken) {
      const branchName = localStorage.getItem("branchName");
      const branchAddress = localStorage.getItem("branchAddress");
      const branchId = localStorage.getItem("branch");
      const userRole = localStorage.getItem("role");
      
      if (branchName) {
        console.log("🏢 Current Branch:", branchName);
        console.log("📍 Branch Address:", branchAddress || "N/A");
        console.log("🆔 Branch ID:", branchId);
        console.log("👤 User Role:", userRole);
      } else if (branchId && branchId !== "Not Found" && userRole !== "ADMIN" && userRole !== "SUPER_ADMIN") {
        // Fetch branch name if not in localStorage (skip for admin users)
        (async () => {
          try {
            const apiClient = (await import("@/lib/apiClient")).default;
            const branchResponse = await apiClient.get(`/branches/${branchId}`);
            const name = branchResponse.data?.data?.name || "Unknown Branch";
            const address = branchResponse.data?.data?.address || "";
            
            console.log("🏢 Current Branch:", name);
            console.log("📍 Branch Address:", address || "N/A");
            console.log("🆔 Branch ID:", branchId);
            console.log("👤 User Role:", userRole);
            
            localStorage.setItem("branchName", name);
            localStorage.setItem("branchAddress", address);
          } catch (error) {
            console.log("🏢 Branch ID:", branchId);
            console.log("👤 User Role:", userRole);
          }
        })();
      } else {
        console.log("🏢 No branch assigned (Admin user)");
        console.log("👤 User Role:", userRole);
      }
    }
    
    setChecking(false);
  }, []);

  const handleLogin = async (
    jwt: string,
    _branch: string, // you can ignore/remove this param
    user: { email: string; role: string; branch_id: string | null }
  ) => {
    // A new identity must never inherit the previous account's branch
    // (e.g. an admin's picked branch on a shared shop PC).
    clearPosBranchChoice();
    clearBranchScope(); // back office starts on All branches for each new login
    localStorage.removeItem("branchName");
    localStorage.removeItem("branchAddress");
    localStorage.setItem("token", jwt);
    localStorage.setItem("branch", user.branch_id ?? "Not Found");
    localStorage.setItem("role", user.role);
    localStorage.setItem("userEmail", user.email);
    // Offline http_cache / outbox scope (same key Sarwat uses).
    if (user.email) localStorage.setItem("email", user.email);
    setToken(jwt);

    // Sarwat-style: after login, force a full offline POS download and start auto-upload.
    // Do not wait for "Update now" / "Sync now" — those are manual fallbacks only.
    try {
      const { markLoginForPrefetch, startOfflinePrefetch } = await import("@/lib/offline/prefetch");
      const { startSyncEngine, flush } = await import("@/lib/offline/sync-engine");
      markLoginForPrefetch();
      startSyncEngine();
      startOfflinePrefetch({ justLoggedIn: true });
      void flush();
    } catch (error) {
      console.warn("[offline] Could not start auto sync after login:", error);
    }

    // Fetch and log branch name
    if (user.branch_id && user.branch_id !== "Not Found") {
      try {
        const apiClient = (await import("@/lib/apiClient")).default;
        const branchResponse = await apiClient.get(`/branches/${user.branch_id}`);
        const branchName = branchResponse.data?.data?.name || "Unknown Branch";
        const branchAddress = branchResponse.data?.data?.address || "";
        
        console.log("🏢 Logged in from Branch:", branchName);
        console.log("📍 Branch Address:", branchAddress);
        console.log("👤 User Role:", user.role);
        console.log("📧 User Email:", user.email);
        
        // Store branch name for easy access
        localStorage.setItem("branchName", branchName);
        localStorage.setItem("branchAddress", branchAddress);
      } catch (error) {
        console.error("❌ Failed to fetch branch details:", error);
        console.log("🏢 Branch ID:", user.branch_id);
      }
    } else {
      console.log("🏢 No branch assigned (Admin user)");
    }
  };

  const handleLogout = async () => {
    try {
      const apiClient = (await import("@/lib/apiClient")).default;
      await apiClient.post("/auth/logout");
    } catch {
      // Proceed with local cleanup even if backend call fails
    }

    // Wipe session/UI state so the next login doesn't inherit another
    // account's data — except device preferences that should stick until
    // the user changes them (remember-me, and printer picks from Printer Settings).
    const preserveKeys = [
      "rememberMe",
      "savedUsername",
      "rememberPassword",
      "savedPassword",
      "pos_printer_settings", // receipt + barcode printer; not account-specific
    ];
    const preserved: Record<string, string> = {};
    preserveKeys.forEach((key) => {
      const value = localStorage.getItem(key);
      if (value !== null) preserved[key] = value;
    });

    localStorage.clear();
    clearPosBranchChoice();

    Object.entries(preserved).forEach(([key, value]) => localStorage.setItem(key, value));

    clearTabFromUrl();

    // Force a full reload (not just setToken(null)) so every in-memory cache —
    // React Query's included — is torn down with the page. Without this, a
    // second account logging in on the same tab/device can keep seeing
    // another account's cached reference data (branches, customers, etc.)
    // for up to its staleTime, even though localStorage was cleared above.
    window.location.href = "/";
  };
  if (checking) {
    return (
      <div className="flex h-screen items-center justify-center">
        <LoadingSpinner className="w-12 h-12" />
      </div>
    );
  }
  if (!token) {
    return <LoginForm onLogin={handleLogin} />;
  }

  return <Dashboard onLogout={handleLogout} />;
}
