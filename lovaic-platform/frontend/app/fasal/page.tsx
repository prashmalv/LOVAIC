import type { Metadata, Viewport } from "next";
import FarmerApp from "@/components/agri/FarmerApp";

export const metadata: Metadata = {
  title: "फ़सल रक्षक — Fasal Rakshak",
  description: "AI crop disease & pest advisor for Rajasthan farmers — photo diagnosis, advice in Hindi and Marwari.",
};

export const viewport: Viewport = {
  themeColor: "#1b7a43",
  width: "device-width",
  initialScale: 1,
};

// Standalone, phone-first farmer app (no portal login) — share this link with the jury.
export default function FasalPage() {
  return (
    <div style={{ maxWidth: 520, margin: "0 auto" }}>
      <FarmerApp framed={false} />
    </div>
  );
}
