"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import {
  AgriCrop,
  AgriDiagnosis,
  AgriDisease,
  agriAsk,
  agriDiagnose,
  agriFeedback,
  agriMeta,
} from "@/lib/api";

/* Fasal Rakshak — farmer-facing app. Voice-first, Hindi + Marwari, icon-led.
   Renders inside a phone frame in the LOVAIC portal, or full-screen at /fasal. */

const G = {
  bg: "#f3f6f1",
  card: "#ffffff",
  brand: "#1b7a43",
  brandDark: "#155f34",
  soft: "#e6f2e9",
  text: "#18261c",
  dim: "#5d6b61",
  border: "#dfe7e1",
  amber: "#b7791f",
  red: "#c0392b",
};

const FALLBACK_CROPS: AgriCrop[] = [
  { id: "bajra", hi: "बाजरा", mr: "बाजरो", en: "Pearl millet", icon: "🌾", season: "kharif" },
  { id: "sarson", hi: "सरसों", mr: "सरसों", en: "Mustard", icon: "🌼", season: "rabi" },
  { id: "guar", hi: "ग्वार", mr: "ग्वार", en: "Cluster bean", icon: "🫘", season: "kharif" },
  { id: "jeera", hi: "जीरा", mr: "जीरो", en: "Cumin", icon: "🌿", season: "rabi" },
];

type Screen = "home" | "busy" | "result" | "voice" | "ask" | "kvk" | "history" | "me";
type HistoryItem = { id: string; ts: string; crop: string; label: string; thumb: string };

const SEV_COLOR: Record<string, string> = { none: G.brand, low: G.brand, medium: G.amber, high: G.red };

function speak(text: string, onEnd?: () => void) {
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    const v = synth.getVoices().find((x) => x.lang?.toLowerCase().startsWith("hi"));
    if (v) u.voice = v;
    u.rate = 0.92;
    u.onend = () => onEnd?.();
    synth.speak(u);
  } catch {
    onEnd?.();
  }
}

function stopSpeaking() {
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

async function downscale(file: File, max = 1024): Promise<{ blob: Blob; url: string }> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.85));
  return { blob, url: c.toDataURL("image/jpeg", 0.5) };
}

function loadHistory(): HistoryItem[] {
  try {
    return JSON.parse(localStorage.getItem("fasal-history") ?? "[]");
  } catch {
    return [];
  }
}
function saveHistory(items: HistoryItem[]) {
  try {
    localStorage.setItem("fasal-history", JSON.stringify(items.slice(0, 20)));
  } catch {
    /* ignore */
  }
}

export default function FarmerApp({
  framed = true,
  onDiagnosis,
}: {
  framed?: boolean;
  onDiagnosis?: (d: AgriDiagnosis | null) => void;
}) {
  const [crops, setCrops] = useState<AgriCrop[]>(FALLBACK_CROPS);
  const [districts, setDistricts] = useState<{ id: string; hi: string }[]>([{ id: "Nagaur", hi: "नागौर" }]);
  const [crop, setCrop] = useState("sarson");
  // Read lazily from storage: these values only render on screens opened after mount.
  const [district, setDistrict] = useState(() => {
    try {
      return (typeof window !== "undefined" && localStorage.getItem("fasal-district")) || "Nagaur";
    } catch {
      return "Nagaur";
    }
  });
  const [pos, setPos] = useState<{ lat: number; lon: number } | null>(null);
  const [screen, setScreen] = useState<Screen>("home");
  const [result, setResult] = useState<AgriDiagnosis | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lang, setLang] = useState<"mr" | "hi">("mr");
  const [speaking, setSpeaking] = useState(false);
  const [feedback, setFeedback] = useState<"correct" | "wrong" | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>(() => (typeof window !== "undefined" ? loadHistory() : []));
  const fileRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    agriMeta()
      .then((m) => {
        setCrops(m.crops);
        setDistricts(m.districts);
      })
      .catch(() => {});
    return () => stopSpeaking();
  }, []);

  const cropInfo = crops.find((c) => c.id === crop) ?? FALLBACK_CROPS[1];

  const go = (s: Screen) => {
    stopSpeaking();
    setSpeaking(false);
    setScreen(s);
  };

  const askLocation = () => {
    navigator.geolocation?.getCurrentPosition(
      (p) => setPos({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => {},
      { timeout: 8000 }
    );
  };

  const onPhoto = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    setFeedback(null);
    setScreen("busy");
    try {
      const { blob, url } = await downscale(f);
      setPhoto(url);
      const d = await agriDiagnose(blob, crop, district, pos);
      setResult(d);
      onDiagnosis?.(d);
      setScreen("result");
      if (d.status !== "retake") {
        const label = d.status === "healthy" ? "स्वस्थ" : d.disease?.hi ?? "";
        const next = [{ id: d.id, ts: new Date().toISOString(), crop: cropInfo.hi, label, thumb: url }, ...loadHistory()];
        saveHistory(next);
        setHistory(next);
      }
    } catch {
      setErr("सर्वर से जुड़ नहीं पाए। थोड़ी देर बाद फिर कोशिश करें।");
      setScreen("home");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
      if (galleryRef.current) galleryRef.current.value = "";
    }
  };

  const speechText = (d: AgriDiagnosis) =>
    lang === "mr" ? d.speech_mr ?? d.message_hi ?? "" : d.speech_hi ?? d.message_hi ?? "";

  const playAdvice = () => {
    if (!result) return;
    setSpeaking(true);
    speak(speechText(result), () => setSpeaking(false));
  };

  const body = (
    <div
      className="flex flex-col h-full"
      style={{ background: G.bg, color: G.text, fontFamily: "'Noto Sans Devanagari', 'Inter', system-ui, sans-serif" }}
    >
      {/* App bar */}
      <div className="flex items-center gap-2 px-4 py-3" style={{ background: G.brand, color: "#fff" }}>
        {screen !== "home" && (
          <button onClick={() => go("home")} aria-label="वापस" style={{ fontSize: 20, background: "none", border: 0, color: "#fff", cursor: "pointer" }}>
            ‹
          </button>
        )}
        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "#fff", color: G.brand, fontSize: 18 }}>
          🌱
        </div>
        <div className="flex-1 leading-tight">
          <div className="font-bold text-[15px]">फ़सल रक्षक</div>
          <div className="text-[10px] opacity-80">LOVAIC · Crop Health AI</div>
        </div>
        <span className="text-[10px] px-2 py-1 rounded-full" style={{ border: "1px solid #ffffff88" }}>
          ● AI तैयार
        </span>
      </div>

      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
      <input ref={galleryRef} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />

      <div className="flex-1 overflow-y-auto p-4">
        {screen === "home" && (
          <div className="flex flex-col gap-3">
            <div className="rounded-2xl p-4" style={{ background: `linear-gradient(135deg, ${G.brand}, ${G.brandDark})`, color: "#fff" }}>
              <div className="font-bold">नमस्ते किसान जी 🙏</div>
              <div className="text-[13px] mt-1 opacity-90">
                अपनी फ़सल की पत्ती या पौधे की फोटो लीजिए — बीमारी और कीट की पहचान तुरंत।
              </div>
            </div>

            <div className="text-[12px] font-semibold mt-1" style={{ color: G.dim }}>
              1. अपनी फ़सल चुनें
            </div>
            <div className="grid grid-cols-4 gap-2">
              {crops.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCrop(c.id)}
                  className="rounded-xl py-2 flex flex-col items-center"
                  style={{
                    background: crop === c.id ? G.soft : G.card,
                    border: `2px solid ${crop === c.id ? G.brand : G.border}`,
                    cursor: "pointer",
                    color: G.text,
                  }}
                >
                  <span style={{ fontSize: 24 }}>{c.icon}</span>
                  <span className="text-[12px] font-semibold">{c.hi}</span>
                </button>
              ))}
            </div>

            <div className="text-[12px] font-semibold mt-1" style={{ color: G.dim }}>
              2. रोगी पत्ती की फोटो
            </div>
            <button
              onClick={() => fileRef.current?.click()}
              className="rounded-2xl py-4 font-bold text-[16px] flex items-center justify-center gap-2"
              style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer", boxShadow: "0 6px 18px #1b7a4340" }}
            >
              📷 फोटो खींचें
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => galleryRef.current?.click()}
                className="rounded-xl py-3 text-[13px] font-semibold"
                style={{ background: G.card, border: `1px solid ${G.border}`, color: G.text, cursor: "pointer" }}
              >
                🖼️ गैलरी से
              </button>
              <button
                onClick={() => go("ask")}
                className="rounded-xl py-3 text-[13px] font-semibold"
                style={{ background: G.soft, border: `1px solid ${G.border}`, color: G.brandDark, cursor: "pointer" }}
              >
                🎤 बोलकर पूछें
              </button>
            </div>

            {err && (
              <div className="rounded-xl p-3 text-[13px]" style={{ background: "#fdecea", color: G.red }}>
                {err}
              </div>
            )}

            <div className="rounded-xl p-3 text-[12px]" style={{ background: G.card, border: `1px solid ${G.border}`, color: G.dim }}>
              💡 अच्छी फोटो के लिए: एक पत्ती को पास से, दिन की रोशनी में, धब्बे साफ़ दिखें।
            </div>
          </div>
        )}

        {screen === "busy" && (
          <div className="flex flex-col items-center justify-center gap-4 pt-10">
            {photo && <img src={photo} alt="" className="w-40 h-40 object-cover rounded-2xl" />}
            <div className="w-10 h-10 rounded-full animate-spin" style={{ border: `4px solid ${G.soft}`, borderTopColor: G.brand }} />
            <div className="font-semibold">पहचान हो रही है…</div>
            <div className="text-[12px]" style={{ color: G.dim }}>
              {cropInfo.hi} · पत्ती की जाँच
            </div>
          </div>
        )}

        {screen === "result" && result && (
          <ResultView
            d={result}
            photo={photo}
            speaking={speaking}
            lang={lang}
            setLang={(l) => {
              stopSpeaking();
              setSpeaking(false);
              setLang(l);
            }}
            onPlay={playAdvice}
            onStop={() => {
              stopSpeaking();
              setSpeaking(false);
            }}
            onRetake={() => fileRef.current?.click()}
            onKvk={() => go("kvk")}
            feedback={feedback}
            onFeedback={async (ok) => {
              setFeedback(ok ? "correct" : "wrong");
              await agriFeedback(result.id, ok).catch(() => {});
            }}
          />
        )}

        {screen === "ask" && <AskView crop={crop} cropHi={cropInfo.hi} onPhoto={() => fileRef.current?.click()} />}

        {screen === "kvk" && <KvkView d={result} />}

        {screen === "history" && (
          <div className="flex flex-col gap-2">
            <div className="font-bold mb-1">पिछली जाँच</div>
            {history.length === 0 && (
              <div className="text-[13px]" style={{ color: G.dim }}>
                अभी कोई जाँच नहीं हुई।
              </div>
            )}
            {history.map((h) => (
              <div key={h.id} className="flex gap-3 items-center rounded-xl p-2" style={{ background: G.card, border: `1px solid ${G.border}` }}>
                <img src={h.thumb} alt="" className="w-12 h-12 rounded-lg object-cover" />
                <div className="flex-1">
                  <div className="text-[13px] font-semibold">{h.label}</div>
                  <div className="text-[11px]" style={{ color: G.dim }}>
                    {h.crop} · {new Date(h.ts).toLocaleDateString("hi-IN")}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {screen === "me" && (
          <div className="flex flex-col gap-3">
            <div className="font-bold">मेरी जानकारी</div>
            <label className="text-[12px]" style={{ color: G.dim }}>
              मेरा ज़िला
            </label>
            <select
              value={district}
              onChange={(e) => {
                setDistrict(e.target.value);
                try {
                  localStorage.setItem("fasal-district", e.target.value);
                } catch {
                  /* ignore */
                }
              }}
              className="rounded-xl p-3 text-[14px]"
              style={{ background: G.card, border: `1px solid ${G.border}`, color: G.text }}
            >
              {districts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.hi} ({d.id})
                </option>
              ))}
            </select>
            <button
              onClick={askLocation}
              className="rounded-xl py-3 text-[13px] font-semibold"
              style={{ background: G.soft, border: `1px solid ${G.border}`, color: G.brandDark, cursor: "pointer" }}
            >
              📍 {pos ? "लोकेशन मिल गई ✓" : "मेरी लोकेशन लें (नज़दीकी KVK के लिए)"}
            </button>
            <div className="text-[12px]" style={{ color: G.dim }}>
              सलाह की भाषा
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(["mr", "hi"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => setLang(l)}
                  className="rounded-xl py-2 text-[13px] font-semibold"
                  style={{
                    background: lang === l ? G.brand : G.card,
                    color: lang === l ? "#fff" : G.text,
                    border: `1px solid ${lang === l ? G.brand : G.border}`,
                    cursor: "pointer",
                  }}
                >
                  {l === "mr" ? "मारवाड़ी" : "हिंदी"}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bottom nav */}
      <div className="grid grid-cols-4 py-2" style={{ background: G.card, borderTop: `1px solid ${G.border}` }}>
        {(
          [
            ["home", "🏠", "होम"],
            ["history", "📋", "इतिहास"],
            ["kvk", "📍", "KVK"],
            ["me", "👤", "मैं"],
          ] as const
        ).map(([s, icon, label]) => (
          <button
            key={s}
            onClick={() => go(s)}
            className="flex flex-col items-center text-[11px]"
            style={{ background: "none", border: 0, cursor: "pointer", color: screen === s ? G.brand : G.dim, fontWeight: screen === s ? 700 : 500 }}
          >
            <span style={{ fontSize: 17 }}>{icon}</span>
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  if (!framed) return <div style={{ height: "100dvh" }}>{body}</div>;

  return (
    <div
      className="mx-auto"
      style={{
        width: 360,
        height: 720,
        borderRadius: 44,
        padding: 10,
        background: "#111",
        boxShadow: "0 30px 80px rgba(0,0,0,0.35)",
      }}
    >
      <div style={{ width: "100%", height: "100%", borderRadius: 34, overflow: "hidden", position: "relative" }}>{body}</div>
    </div>
  );
}

function ResultView({
  d,
  photo,
  speaking,
  lang,
  setLang,
  onPlay,
  onStop,
  onRetake,
  onKvk,
  feedback,
  onFeedback,
}: {
  d: AgriDiagnosis;
  photo: string | null;
  speaking: boolean;
  lang: "mr" | "hi";
  setLang: (l: "mr" | "hi") => void;
  onPlay: () => void;
  onStop: () => void;
  onRetake: () => void;
  onKvk: () => void;
  feedback: "correct" | "wrong" | null;
  onFeedback: (ok: boolean) => void;
}) {
  if (d.status === "retake") {
    return (
      <div className="flex flex-col gap-3 items-center pt-6 text-center">
        {photo && <img src={photo} alt="" className="w-36 h-36 object-cover rounded-2xl opacity-80" />}
        <div className="text-3xl">📷</div>
        <div className="font-semibold">{d.message_hi}</div>
        <button onClick={onRetake} className="rounded-xl px-6 py-3 font-bold" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
          फिर से फोटो खींचें
        </button>
      </div>
    );
  }

  const healthy = d.status === "healthy";
  const dis = d.disease;
  const sevC = SEV_COLOR[d.severity.level];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-3 rounded-2xl p-3" style={{ background: G.card, border: `1px solid ${G.border}` }}>
        {photo && <img src={photo} alt="" className="w-20 h-20 rounded-xl object-cover" />}
        <div className="flex-1">
          <div className="text-[11px]" style={{ color: G.dim }}>
            फ़सल: {d.crop.hi}
          </div>
          <div className="font-bold text-[17px] leading-snug">{healthy ? "फ़सल स्वस्थ है ✓" : dis?.hi}</div>
          {!healthy && (
            <div className="text-[11px]" style={{ color: G.dim }}>
              {dis?.en} · {dis?.type === "pest" ? "कीट" : "रोग"}
            </div>
          )}
          <div className="flex gap-1.5 mt-1.5 flex-wrap">
            <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold" style={{ background: G.soft, color: G.brandDark }}>
              ● {Math.round(d.confidence * 100)}% सटीकता
            </span>
            {!healthy && (
              <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold" style={{ background: `${sevC}1a`, color: sevC }}>
                गंभीरता: {d.severity.hi}
              </span>
            )}
          </div>
        </div>
      </div>

      {d.low_confidence && (
        <div className="rounded-xl p-2.5 text-[12px]" style={{ background: "#fff6e5", color: G.amber }}>
          ⚠️ {d.message_hi}
        </div>
      )}

      {healthy ? (
        <div className="rounded-xl p-3 text-[13px]" style={{ background: G.soft }}>
          {d.message_hi}
        </div>
      ) : (
        dis && (
          <>
            <div className="rounded-xl p-3" style={{ background: G.card, border: `1px solid ${G.border}` }}>
              <div className="text-[12px] font-bold mb-1">⭐ लक्षण</div>
              <div className="text-[12px]" style={{ color: G.dim }}>
                {dis.symptoms}
              </div>
            </div>
            <div className="rounded-xl p-3" style={{ background: G.soft, border: `1px solid ${G.border}` }}>
              <div className="text-[12px] font-bold mb-1">💊 सुझाई गई कार्रवाई</div>
              <ul className="text-[12px] flex flex-col gap-1 pl-4" style={{ listStyle: "disc" }}>
                {dis.remedy.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <div className="text-[10px] mt-2" style={{ color: G.dim }}>
                {d.advisory}
              </div>
            </div>
          </>
        )
      )}

      {/* Voice advice */}
      <div className="rounded-2xl p-3" style={{ background: `linear-gradient(135deg, ${G.brand}, ${G.brandDark})`, color: "#fff" }}>
        <div className="flex items-center justify-between mb-2">
          <div className="text-[12px] font-semibold">🔊 आवाज़ में सलाह</div>
          <div className="flex rounded-full overflow-hidden text-[11px]" style={{ border: "1px solid #ffffff66" }}>
            {(["mr", "hi"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLang(l)}
                className="px-2.5 py-0.5"
                style={{ background: lang === l ? "#fff" : "transparent", color: lang === l ? G.brand : "#fff", border: 0, cursor: "pointer" }}
              >
                {l === "mr" ? "मारवाड़ी" : "हिंदी"}
              </button>
            ))}
          </div>
        </div>
        <div className="text-[12px] opacity-90 mb-2 italic">&ldquo;{lang === "mr" ? d.speech_mr : d.speech_hi ?? d.message_hi}&rdquo;</div>
        <button
          onClick={speaking ? onStop : onPlay}
          className="w-full rounded-xl py-2.5 font-bold text-[14px]"
          style={{ background: "#fff", color: G.brand, border: 0, cursor: "pointer" }}
        >
          {speaking ? "⏹ रोकें" : "▶ आवाज़ में सुनें"}
        </button>
      </div>

      {!healthy && (
        <button onClick={onKvk} className="rounded-xl py-3 font-semibold text-[14px]" style={{ background: G.card, border: `2px solid ${G.brand}`, color: G.brand, cursor: "pointer" }}>
          📍 नज़दीकी KVK और दवा विक्रेता
        </button>
      )}

      {/* Feedback loop */}
      <div className="rounded-xl p-3 text-center" style={{ background: G.card, border: `1px solid ${G.border}` }}>
        {feedback ? (
          <div className="text-[13px]" style={{ color: G.brandDark }}>
            🌱 धन्यवाद! आपकी राय से ऐप राजस्थान की फ़सलों के लिए और बेहतर बनेगा।
          </div>
        ) : (
          <>
            <div className="text-[13px] font-semibold mb-2">क्या यह पहचान सही थी?</div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => onFeedback(true)} className="rounded-xl py-2 font-semibold text-[13px]" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
                👍 सही थी
              </button>
              <button onClick={() => onFeedback(false)} className="rounded-xl py-2 font-semibold text-[13px]" style={{ background: G.card, color: G.text, border: `1px solid ${G.border}`, cursor: "pointer" }}>
                👎 सही नहीं
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function KvkView({ d }: { d: AgriDiagnosis | null }) {
  const link = d?.linkage;
  if (!link) {
    return (
      <div className="text-[13px] pt-4" style={{ color: G.dim }}>
        पहले फ़सल की फोटो से जाँच करें — फिर यहाँ नज़दीकी KVK और दवा विक्रेता दिखेंगे।
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-2xl h-28 relative overflow-hidden" style={{ background: "#dcebdc" }}>
        <svg width="100%" height="100%" viewBox="0 0 300 110" preserveAspectRatio="none">
          <path d="M0 70 C 80 40, 160 95, 300 55" stroke="#fff" strokeWidth="6" fill="none" />
          <path d="M120 0 L 140 110" stroke="#fff" strokeWidth="4" fill="none" />
          <circle cx="135" cy="62" r="7" fill={G.brand} stroke="#fff" strokeWidth="3" />
          <circle cx="230" cy="40" r="5" fill="#e07b1a" />
          <circle cx="60" cy="30" r="5" fill="#e07b1a" />
        </svg>
        <span className="absolute left-2 bottom-2 text-[11px] px-2 py-0.5 rounded-full" style={{ background: "#fff" }}>
          📍 आपका स्थान
        </span>
      </div>
      {link.kvk.slice(0, 1).map((k) => (
        <div key={k.name} className="rounded-2xl p-3" style={{ background: G.card, border: `1px solid ${G.border}` }}>
          <div className="flex justify-between">
            <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: G.soft, color: G.brandDark }}>
              कृषि विज्ञान केंद्र
            </span>
            <span className="text-[13px] font-bold" style={{ color: G.brand }}>
              {k.km} किमी
            </span>
          </div>
          <div className="font-bold mt-1">{k.name}</div>
          <div className="grid grid-cols-2 gap-2 mt-2">
            <a href="tel:1800-180-1551" className="rounded-xl py-2 text-center text-[13px] font-semibold" style={{ background: G.brand, color: "#fff", textDecoration: "none" }}>
              📞 कॉल करें
            </a>
            <a
              href={`https://www.google.com/maps/search/${encodeURIComponent(`Krishi Vigyan Kendra ${k.district} Rajasthan`)}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl py-2 text-center text-[13px] font-semibold"
              style={{ background: G.soft, color: G.brandDark, textDecoration: "none" }}
            >
              🧭 रास्ता
            </a>
          </div>
          <div className="text-[10px] mt-1.5" style={{ color: G.dim }}>
            कॉल: किसान कॉल सेंटर 1800-180-1551 (निःशुल्क)
          </div>
        </div>
      ))}
      <div className="text-[12px] font-semibold" style={{ color: G.dim }}>
        पास के दवा विक्रेता {d?.product_hi ? `· ${d.product_hi}` : ""}
      </div>
      {link.dealers.map((s) => (
        <div key={s.name} className="flex items-center justify-between rounded-xl p-3" style={{ background: G.card, border: `1px solid ${G.border}` }}>
          <div>
            <div className="text-[13px] font-semibold">{s.name}</div>
            <div className="text-[11px]" style={{ color: G.dim }}>
              प्रमाणित विक्रेता · {s.km} किमी
            </div>
          </div>
          <span
            className="text-[11px] px-2 py-0.5 rounded-full font-semibold"
            style={s.in_stock ? { background: G.soft, color: G.brandDark } : { background: "#fff6e5", color: G.amber }}
          >
            {s.in_stock ? "✓ स्टॉक" : "पूछें"}
          </span>
        </div>
      ))}
      {link.sample_directory && (
        <div className="text-[10px]" style={{ color: G.dim }}>
          डेमो: विक्रेता सूची नमूना है — पायलट में राज्य की प्रमाणित विक्रेता सूची से जुड़ेगी।
        </div>
      )}
    </div>
  );
}

function AskView({ crop, cropHi, onPhoto }: { crop: string; cropHi: string; onPhoto: () => void }) {
  const [listening, setListening] = useState(false);
  const [text, setText] = useState("");
  const [ans, setAns] = useState<{ answer_hi: string; speech_mr: string; match: AgriDisease | null } | null>(null);
  // AskView mounts only after a tap, so reading `window` here is client-side.
  const [supported] = useState(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = (typeof window !== "undefined" ? window : {}) as any;
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      recRef.current?.abort?.();
      stopSpeaking();
    };
  }, []);

  const submit = async (q: string) => {
    if (!q.trim()) return;
    try {
      const r = await agriAsk(q, crop);
      setAns(r);
      speak(r.speech_mr);
    } catch {
      setAns({ answer_hi: "सर्वर से जुड़ नहीं पाए।", speech_mr: "", match: null });
    }
  };

  const listen = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;
    stopSpeaking();
    const rec = new SR();
    rec.lang = "hi-IN";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (e: any) => {
      const t = Array.from(e.results)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((r: any) => r[0].transcript)
        .join(" ");
      setText(t);
      if (e.results[e.results.length - 1].isFinal) submit(t);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="flex flex-col gap-3 items-center">
      <div className="text-[13px] text-center" style={{ color: G.dim }}>
        {cropHi} में क्या परेशानी है? बोलकर बताइए —<br />
        जैसे &ldquo;पत्तों पर काले धब्बे हैं&rdquo;
      </div>
      <button
        onClick={listen}
        disabled={!supported || listening}
        className="rounded-full flex items-center justify-center"
        style={{
          width: 110,
          height: 110,
          fontSize: 40,
          background: listening ? G.red : G.brand,
          color: "#fff",
          border: `10px solid ${listening ? "#f5c6c0" : G.soft}`,
          cursor: supported ? "pointer" : "not-allowed",
          transition: "all .2s",
        }}
      >
        🎤
      </button>
      <div className="text-[12px] font-semibold" style={{ color: listening ? G.red : G.dim }}>
        {listening ? "सुन रहे हैं…" : supported ? "माइक दबाकर बोलें" : "इस ब्राउज़र में माइक नहीं — नीचे लिखें"}
      </div>
      <div className="flex w-full gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit(text)}
          placeholder="या यहाँ लिखें…"
          className="flex-1 rounded-xl px-3 py-2 text-[13px]"
          style={{ background: G.card, border: `1px solid ${G.border}`, color: G.text }}
        />
        <button onClick={() => submit(text)} className="rounded-xl px-3 text-[13px] font-semibold" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
          पूछें
        </button>
      </div>
      {ans && (
        <div className="w-full rounded-2xl p-3 flex flex-col gap-2" style={{ background: G.card, border: `1px solid ${G.border}` }}>
          <div className="text-[13px] font-semibold">{ans.answer_hi}</div>
          {ans.match && (
            <ul className="text-[12px] pl-4" style={{ listStyle: "disc", color: G.dim }}>
              {ans.match.remedy.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => speak(ans.speech_mr)} className="rounded-xl py-2 text-[12px] font-semibold" style={{ background: G.soft, color: G.brandDark, border: 0, cursor: "pointer" }}>
              🔊 फिर सुनें
            </button>
            <button onClick={onPhoto} className="rounded-xl py-2 text-[12px] font-semibold" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
              📷 फोटो से पक्का करें
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
