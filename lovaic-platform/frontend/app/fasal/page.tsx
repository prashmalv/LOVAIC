import type { Metadata, Viewport } from "next";
import FarmerApp from "@/components/agri/FarmerApp";

export const metadata: Metadata = {
  title: "CropDoctor AI — Crop Disease & Pest Advisor",
  description: "AI crop disease & pest advisor for farmers — photo diagnosis, advice in English, Hindi and Marwari.",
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
