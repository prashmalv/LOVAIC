"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getSession, signOut, Session, verifyToken } from "@/lib/auth";
import { useEngine } from "@/components/engine/useEngine";

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  tag?: string;
  /** Items with a group render in a separate panel at the bottom of the sidebar. */
  group?: string;
}

export default function Shell({
  portalLabel,
  portalTag,
  accent,
  nav,
  children,
}: {
  portalLabel: string;
  portalTag: string;
  accent: string;
  nav: NavItem[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [engine] = useEngine();

  useEffect(() => {
    const s = getSession();
    if (!s) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    setSession(s);
    verifyToken(s.token).then((ok) => {
      if (!ok) {
        signOut();
        router.replace("/login");
      }
    });
    const saved =
      (typeof document !== "undefined" && document.documentElement.dataset.theme) || "dark";
    setTheme(saved === "light" ? "light" : "dark");
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("lovaic-theme", next);
    } catch {
      /* ignore */
    }
  };

  function renderItem(item: NavItem) {
    const active = pathname === item.href;
    return (
              <Link
                key={item.href}
                href={item.href}
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-colors"
                style={{
                  textDecoration: "none",
                  background: active ? `${accent}1c` : "transparent",
                  color: active ? "var(--text)" : "var(--text-dim)",
                  border: active ? `1px solid ${accent}55` : "1px solid transparent",
                  fontWeight: active ? 600 : 500,
                }}
              >
                <span style={{ fontSize: 16 }}>{item.icon}</span>
                <span className="flex-1">{item.label}</span>
                {item.tag && (
                  <span
                    className="text-[9px] px-1.5 py-0.5 rounded-md font-bold"
                    style={{ background: `${accent}22`, color: accent }}
                  >
                    {item.tag}
                  </span>
                )}
              </Link>
    );
  }

  // nothing from the console renders until a signed-in session is confirmed
  if (!session) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: "var(--text-faint)" }}>
        Checking access…
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      {/* Sidebar */}
      <aside
        className="w-64 shrink-0 flex flex-col p-4 sticky top-0 h-screen"
        style={{ borderRight: "1px solid var(--border-soft)", background: "var(--bg-2)" }}
      >
        <Link href="/" className="flex items-center gap-2 mb-1" style={{ textDecoration: "none" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/rlailogo.png" alt="RLAI" style={{ height: 32, borderRadius: 7 }} />
          <div>
            <div className="font-extrabold leading-none" style={{ color: "var(--text)" }}>
              LOVAIC
            </div>
            <div className="text-[10px] tracking-widest uppercase" style={{ color: "var(--text-faint)" }}>
              Vision Intelligence
            </div>
          </div>
        </Link>

        <div
          className="mt-4 mb-4 p-2 rounded-xl text-xs"
          style={{ background: `${accent}14`, color: accent, border: `1px solid ${accent}44` }}
        >
          <div className="font-bold uppercase tracking-wider text-[10px]">{portalTag}</div>
          <div style={{ color: "var(--text-dim)" }}>{portalLabel}</div>
        </div>

        <nav className="flex flex-col gap-1 overflow-y-auto flex-1 pr-1">
          {nav.filter((i) => !i.group).map((item) => renderItem(item))}
        </nav>

        {Array.from(new Set(nav.filter((i) => i.group).map((i) => i.group as string))).map((g) => (
          <div
            key={g}
            className="mt-3 p-2 rounded-xl flex flex-col gap-1"
            style={{ background: "var(--surface-2)", border: "1px solid var(--border-soft)" }}
          >
            <div className="px-2 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--text-faint)" }}>
              {g}
            </div>
            {nav.filter((i) => i.group === g).map((item) => renderItem(item))}
          </div>
        ))}

        <button
          className="btn btn-ghost mt-3 text-sm"
          onClick={() => {
            signOut();
            router.push("/login");
          }}
        >
          Sign out
        </button>
      </aside>

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0">
        <header
          className="flex items-center justify-between px-8 py-4 sticky top-0 z-10"
          style={{
            borderBottom: "1px solid var(--border-soft)",
            background: "var(--header-bg)",
            backdropFilter: "blur(12px)",
          }}
        >
          <div className="flex items-center gap-2 text-sm" style={{ color: "var(--text-dim)" }}>
            <span className="live-dot" /> {engine === "yolo" ? "Compatibility engine" : "LOVAIC Engine"} online · {nav.length} modules
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={toggleTheme}
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="w-9 h-9 rounded-full flex items-center justify-center"
              style={{ background: "var(--surface-2)", border: "1px solid var(--border)", cursor: "pointer", fontSize: 15 }}
            >
              {theme === "dark" ? "☀️" : "🌙"}
            </button>
            <div className="text-right">
              <div className="text-sm font-semibold">{session?.org ?? "—"}</div>
              <div className="text-xs" style={{ color: "var(--text-faint)" }}>
                {session?.user ?? "guest"}
              </div>
            </div>
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center font-bold"
              style={{ background: `${accent}22`, color: accent }}
            >
              {(session?.org ?? "L")[0]}
            </div>
          </div>
        </header>

        <main className="p-8 flex-1">{children}</main>
      </div>
    </div>
  );
}
