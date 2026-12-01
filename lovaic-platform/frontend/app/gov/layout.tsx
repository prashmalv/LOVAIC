import Shell, { NavItem } from "@/components/Shell";

const NAV: NavItem[] = [
  { href: "/gov", label: "Command Center", icon: "🛰️" },
  { href: "/gov/wall", label: "Camera Wall", icon: "🎛️", tag: "LIVE" },
  { href: "/gov/waste", label: "Waste & Plastic", icon: "♻️", tag: "LIVE" },
  { href: "/gov/traffic", label: "Traffic Control", icon: "🚦", tag: "LIVE" },
  { href: "/gov/safety", label: "Safety & Security", icon: "🛡️", tag: "LIVE" },
  { href: "/gov/dustbin", label: "Smart Dustbins", icon: "🗑️" },
  { href: "/gov/silicosis", label: "Silicosis Screening", icon: "🫁", tag: "HEALTH" },
  { href: "/gov/platform", label: "Why LOVAIC", icon: "◆", tag: "TECH" },
  { href: "/gov/queue", label: "Queue & Booking", icon: "🧍", group: "Citizen services" },
  { href: "/gov/lostfound", label: "Lost & Found", icon: "🔎", tag: "AI", group: "Citizen services" },
  { href: "/gov/agri", label: "CropDoctor AI", icon: "🌾", tag: "AGRI", group: "Citizen services" },
];

export default function GovLayout({ children }: { children: React.ReactNode }) {
  return (
    <Shell portalLabel="AI Intel City" portalTag="Government" accent="#23d0c5" nav={NAV}>
      {children}
    </Shell>
  );
}
