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

/* CropDoctor AI — farmer-facing crop-health app. Voice-first, icon-led.
   UI in English (default) or Hindi; spoken advice in English, Hindi or Marwari.
   Renders inside a phone frame in the LOVAIC portal, or full-screen at /fasal. */

export const APP_NAME = "CropDoctor AI";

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

type Ui = "en" | "hi";
type Voice = "en" | "hi" | "mr";
type Screen = "home" | "busy" | "result" | "voice" | "ask" | "kvk" | "history" | "me";
type HistoryItem = { id: string; ts: string; crop: string; crop_en?: string; label: string; label_en?: string; thumb: string };

const T = {
  en: {
    back: "Back", ready: "● AI ready", hello: "Hello, farmer 👋",
    intro: "Take a photo of a leaf or plant — get the disease or pest identified instantly.",
    step1: "1. Choose your crop", step2: "2. Photo of the affected leaf", camera: "📷 Take photo",
    gallery: "🖼️ From gallery", askVoice: "🎤 Ask by voice",
    tip: "💡 For a good photo: one leaf, close up, in daylight, with the spots clearly visible.",
    serverErr: "Couldn't reach the server. Please try again in a moment.",
    busy: "Identifying…", leafCheck: "leaf check", healthyLabel: "Healthy",
    historyTitle: "Past checks", historyEmpty: "No checks yet.",
    meTitle: "My details", myDistrict: "My district", locGot: "Location found ✓",
    locAsk: "Use my location (for the nearest KVK)", adviceLang: "Advice language",
    nav: { home: "Home", history: "History", kvk: "KVK", me: "Me" },
    retake: "Retake photo", crop: "Crop", healthyCrop: "Crop is healthy ✓", pest: "Pest", disease: "Disease",
    confidence: "confidence", severity: "Severity", symptoms: "⭐ Symptoms", actions: "💊 Recommended action",
    voiceAdvice: "🔊 Spoken advice", stop: "⏹ Stop", listen: "▶ Listen",
    kvkBtn: "📍 Nearest KVK & input dealers",
    thanks: "🌱 Thank you! Your feedback makes the app better for farmers' crops.",
    wasRight: "Was this identification correct?", yes: "👍 Correct", no: "👎 Not correct",
    kvkFirst: "First check a crop photo — the nearest KVK and dealers will then appear here.",
    yourLoc: "📍 Your location", kvkTag: "Krishi Vigyan Kendra", km: "km", call: "📞 Call", route: "🧭 Directions",
    helpline: "Kisan Call Centre 1800-180-1551 (toll-free)", dealers: "Nearby input dealers",
    certified: "Certified dealer", inStock: "✓ In stock", askStock: "Ask",
    sampleNote: "Demo: dealer list is a sample — the pilot connects to the state's certified dealer registry.",
    askPrompt: (c: string) => `What's wrong with your ${c.toLowerCase()}? Say it —`,
    askEg: "e.g. “black spots on the leaves”",
    listening: "Listening…", tapMic: "Tap the mic and speak", noMic: "No mic in this browser — type below",
    typeHere: "or type here…", ask: "Ask", replay: "🔊 Play again", confirmPhoto: "📷 Confirm with a photo",
  },
  hi: {
    back: "वापस", ready: "● AI तैयार", hello: "नमस्ते किसान जी 🙏",
    intro: "अपनी फ़सल की पत्ती या पौधे की फोटो लीजिए — बीमारी और कीट की पहचान तुरंत।",
    step1: "1. अपनी फ़सल चुनें", step2: "2. रोगी पत्ती की फोटो", camera: "📷 फोटो खींचें",
    gallery: "🖼️ गैलरी से", askVoice: "🎤 बोलकर पूछें",
    tip: "💡 अच्छी फोटो के लिए: एक पत्ती को पास से, दिन की रोशनी में, धब्बे साफ़ दिखें।",
    serverErr: "सर्वर से जुड़ नहीं पाए। थोड़ी देर बाद फिर कोशिश करें।",
    busy: "पहचान हो रही है…", leafCheck: "पत्ती की जाँच", healthyLabel: "स्वस्थ",
    historyTitle: "पिछली जाँच", historyEmpty: "अभी कोई जाँच नहीं हुई।",
    meTitle: "मेरी जानकारी", myDistrict: "मेरा ज़िला", locGot: "लोकेशन मिल गई ✓",
    locAsk: "मेरी लोकेशन लें (नज़दीकी KVK के लिए)", adviceLang: "सलाह की भाषा",
    nav: { home: "होम", history: "इतिहास", kvk: "KVK", me: "मैं" },
    retake: "फिर से फोटो खींचें", crop: "फ़सल", healthyCrop: "फ़सल स्वस्थ है ✓", pest: "कीट", disease: "रोग",
    confidence: "सटीकता", severity: "गंभीरता", symptoms: "⭐ लक्षण", actions: "💊 सुझाई गई कार्रवाई",
    voiceAdvice: "🔊 आवाज़ में सलाह", stop: "⏹ रोकें", listen: "▶ आवाज़ में सुनें",
    kvkBtn: "📍 नज़दीकी KVK और दवा विक्रेता",
    thanks: "🌱 धन्यवाद! आपकी राय से ऐप राजस्थान की फ़सलों के लिए और बेहतर बनेगा।",
    wasRight: "क्या यह पहचान सही थी?", yes: "👍 सही थी", no: "👎 सही नहीं",
    kvkFirst: "पहले फ़सल की फोटो से जाँच करें — फिर यहाँ नज़दीकी KVK और दवा विक्रेता दिखेंगे।",
    yourLoc: "📍 आपका स्थान", kvkTag: "कृषि विज्ञान केंद्र", km: "किमी", call: "📞 कॉल करें", route: "🧭 रास्ता",
    helpline: "किसान कॉल सेंटर 1800-180-1551 (निःशुल्क)", dealers: "पास के दवा विक्रेता",
    certified: "प्रमाणित विक्रेता", inStock: "✓ स्टॉक", askStock: "पूछें",
    sampleNote: "डेमो: विक्रेता सूची नमूना है — पायलट में राज्य की प्रमाणित विक्रेता सूची से जुड़ेगी।",
    askPrompt: (c: string) => `${c} में क्या परेशानी है? बोलकर बताइए —`,
    askEg: "जैसे “पत्तों पर काले धब्बे हैं”",
    listening: "सुन रहे हैं…", tapMic: "माइक दबाकर बोलें", noMic: "इस ब्राउज़र में माइक नहीं — नीचे लिखें",
    typeHere: "या यहाँ लिखें…", ask: "पूछें", replay: "🔊 फिर सुनें", confirmPhoto: "📷 फोटो से पक्का करें",
  },
};

const VOICE_LABEL: Record<Ui, Record<Voice, string>> = {
  en: { en: "English", hi: "Hindi", mr: "Marwari" },
  hi: { en: "English", hi: "हिंदी", mr: "मारवाड़ी" },
};

const SEV_COLOR: Record<string, string> = { none: G.brand, low: G.brand, medium: G.amber, high: G.red };

function speak(text: string, voice: Voice, onEnd?: () => void) {
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const code = voice === "en" ? "en-IN" : "hi-IN";
    u.lang = code;
    const v =
      synth.getVoices().find((x) => x.lang?.toLowerCase() === code.toLowerCase()) ??
      synth.getVoices().find((x) => x.lang?.toLowerCase().startsWith(voice === "en" ? "en" : "hi"));
    if (v) u.voice = v;
    u.rate = 0.95;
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

function writePref(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}

// language-aware views of backend data
const cropName = (c: AgriCrop, ui: Ui) => (ui === "en" ? c.en : c.hi);
const disName = (d: AgriDisease | null | undefined, ui: Ui) => (d ? (ui === "en" ? d.en : d.hi) : "");
const symptomsOf = (d: AgriDisease, ui: Ui) => (ui === "en" && d.symptoms_en ? d.symptoms_en : d.symptoms);
const remedyOf = (d: AgriDisease, ui: Ui) => (ui === "en" && d.remedy_en?.length ? d.remedy_en : d.remedy);
const messageOf = (d: AgriDiagnosis, ui: Ui) => (ui === "en" ? d.message_en ?? d.message_hi : d.message_hi) ?? "";
const speechOf = (d: AgriDiagnosis, v: Voice) =>
  (v === "en" ? d.speech_en ?? d.message_en : v === "mr" ? d.speech_mr : d.speech_hi ?? d.message_hi) ?? "";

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
  const [ui, setUiState] = useState<Ui>("en");
  const [pos, setPos] = useState<{ lat: number; lon: number } | null>(null);
  const [screen, setScreen] = useState<Screen>("home");
  const [result, setResult] = useState<AgriDiagnosis | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [voice, setVoiceState] = useState<Voice>("en");
  const [speaking, setSpeaking] = useState(false);
  const [feedback, setFeedback] = useState<"correct" | "wrong" | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>(() => (typeof window !== "undefined" ? loadHistory() : []));
  const fileRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const t = T[ui];

  useEffect(() => {
    agriMeta()
      .then((m) => {
        setCrops(m.crops);
        setDistricts(m.districts);
      })
      .catch(() => {});
    return () => stopSpeaking();
  }, []);

  const setUi = (u: Ui) => {
    setUiState(u);
    writePref("cropdoctor-ui", u);
    // keep spoken advice in step with the screen language unless Marwari was chosen
    if (voice !== "mr") setVoice(u);
  };
  const setVoice = (v: Voice) => {
    stopSpeaking();
    setSpeaking(false);
    setVoiceState(v);
  };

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
        const healthy = d.status === "healthy";
        const item: HistoryItem = {
          id: d.id, ts: new Date().toISOString(), crop: cropInfo.hi, crop_en: cropInfo.en,
          label: healthy ? T.hi.healthyLabel : d.disease?.hi ?? "",
          label_en: healthy ? T.en.healthyLabel : d.disease?.en ?? "", thumb: url,
        };
        const next = [item, ...loadHistory()];
        saveHistory(next);
        setHistory(next);
      }
    } catch {
      setErr(t.serverErr);
      setScreen("home");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
      if (galleryRef.current) galleryRef.current.value = "";
    }
  };

  const playAdvice = () => {
    if (!result) return;
    setSpeaking(true);
    speak(speechOf(result, voice), voice, () => setSpeaking(false));
  };

  const body = (
    <div
      className="flex flex-col h-full"
      style={{ background: G.bg, color: G.text, fontFamily: "'Inter', 'Noto Sans Devanagari', system-ui, sans-serif" }}
    >
      {/* App bar */}
      <div className="flex items-center gap-2 px-4 py-3" style={{ background: G.brand, color: "#fff" }}>
        {screen !== "home" && (
          <button onClick={() => go("home")} aria-label={t.back} style={{ fontSize: 20, background: "none", border: 0, color: "#fff", cursor: "pointer" }}>
            ‹
          </button>
        )}
        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "#fff", color: G.brand, fontSize: 18 }}>
          🌱
        </div>
        <div className="flex-1 leading-tight">
          <div className="font-bold text-[15px]">{APP_NAME}</div>
          <div className="text-[10px] opacity-80">LOVAIC · Crop Health AI</div>
        </div>
        <div className="flex rounded-full overflow-hidden text-[10px] font-semibold" style={{ border: "1px solid #ffffff88" }}>
          {(["en", "hi"] as const).map((l) => (
            <button
              key={l}
              onClick={() => setUi(l)}
              className="px-2 py-1"
              style={{ background: ui === l ? "#fff" : "transparent", color: ui === l ? G.brand : "#fff", border: 0, cursor: "pointer" }}
            >
              {l === "en" ? "EN" : "HI"}
            </button>
          ))}
        </div>
      </div>

      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
      <input ref={galleryRef} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />

      <div className="flex-1 overflow-y-auto p-4">
        {screen === "home" && (
          <div className="flex flex-col gap-3">
            <div className="rounded-2xl p-4" style={{ background: `linear-gradient(135deg, ${G.brand}, ${G.brandDark})`, color: "#fff" }}>
              <div className="flex items-center justify-between">
                <div className="font-bold">{t.hello}</div>
                <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ border: "1px solid #ffffff88" }}>
                  {t.ready}
                </span>
              </div>
              <div className="text-[13px] mt-1 opacity-90">{t.intro}</div>
            </div>

            <div className="text-[12px] font-semibold mt-1" style={{ color: G.dim }}>
              {t.step1}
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
                  <span className="text-[11px] font-semibold text-center leading-tight px-0.5">{cropName(c, ui)}</span>
                </button>
              ))}
            </div>

            <div className="text-[12px] font-semibold mt-1" style={{ color: G.dim }}>
              {t.step2}
            </div>
            <button
              onClick={() => fileRef.current?.click()}
              className="rounded-2xl py-4 font-bold text-[16px] flex items-center justify-center gap-2"
              style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer", boxShadow: "0 6px 18px #1b7a4340" }}
            >
              {t.camera}
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => galleryRef.current?.click()}
                className="rounded-xl py-3 text-[13px] font-semibold"
                style={{ background: G.card, border: `1px solid ${G.border}`, color: G.text, cursor: "pointer" }}
              >
                {t.gallery}
              </button>
              <button
                onClick={() => go("ask")}
                className="rounded-xl py-3 text-[13px] font-semibold"
                style={{ background: G.soft, border: `1px solid ${G.border}`, color: G.brandDark, cursor: "pointer" }}
              >
                {t.askVoice}
              </button>
            </div>

            {err && (
              <div className="rounded-xl p-3 text-[13px]" style={{ background: "#fdecea", color: G.red }}>
                {err}
              </div>
            )}

            <div className="rounded-xl p-3 text-[12px]" style={{ background: G.card, border: `1px solid ${G.border}`, color: G.dim }}>
              {t.tip}
            </div>
          </div>
        )}

        {screen === "busy" && (
          <div className="flex flex-col items-center justify-center gap-4 pt-10">
            {photo && <img src={photo} alt="" className="w-40 h-40 object-cover rounded-2xl" />}
            <div className="w-10 h-10 rounded-full animate-spin" style={{ border: `4px solid ${G.soft}`, borderTopColor: G.brand }} />
            <div className="font-semibold">{t.busy}</div>
            <div className="text-[12px]" style={{ color: G.dim }}>
              {cropName(cropInfo, ui)} · {t.leafCheck}
            </div>
          </div>
        )}

        {screen === "result" && result && (
          <ResultView
            d={result}
            ui={ui}
            photo={photo}
            speaking={speaking}
            voice={voice}
            setVoice={setVoice}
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

        {screen === "ask" && <AskView crop={crop} cropLabel={cropName(cropInfo, ui)} ui={ui} voice={voice} onPhoto={() => fileRef.current?.click()} />}

        {screen === "kvk" && <KvkView d={result} ui={ui} />}

        {screen === "history" && (
          <div className="flex flex-col gap-2">
            <div className="font-bold mb-1">{t.historyTitle}</div>
            {history.length === 0 && (
              <div className="text-[13px]" style={{ color: G.dim }}>
                {t.historyEmpty}
              </div>
            )}
            {history.map((h) => (
              <div key={h.id} className="flex gap-3 items-center rounded-xl p-2" style={{ background: G.card, border: `1px solid ${G.border}` }}>
                <img src={h.thumb} alt="" className="w-12 h-12 rounded-lg object-cover" />
                <div className="flex-1">
                  <div className="text-[13px] font-semibold">{ui === "en" ? h.label_en ?? h.label : h.label}</div>
                  <div className="text-[11px]" style={{ color: G.dim }}>
                    {ui === "en" ? h.crop_en ?? h.crop : h.crop} · {new Date(h.ts).toLocaleDateString(ui === "en" ? "en-IN" : "hi-IN")}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {screen === "me" && (
          <div className="flex flex-col gap-3">
            <div className="font-bold">{t.meTitle}</div>
            <label className="text-[12px]" style={{ color: G.dim }}>
              {t.myDistrict}
            </label>
            <select
              value={district}
              onChange={(e) => {
                setDistrict(e.target.value);
                writePref("fasal-district", e.target.value);
              }}
              className="rounded-xl p-3 text-[14px]"
              style={{ background: G.card, border: `1px solid ${G.border}`, color: G.text }}
            >
              {districts.map((d) => (
                <option key={d.id} value={d.id}>
                  {ui === "en" ? d.id : `${d.hi} (${d.id})`}
                </option>
              ))}
            </select>
            <button
              onClick={askLocation}
              className="rounded-xl py-3 text-[13px] font-semibold"
              style={{ background: G.soft, border: `1px solid ${G.border}`, color: G.brandDark, cursor: "pointer" }}
            >
              📍 {pos ? t.locGot : t.locAsk}
            </button>
            <div className="text-[12px]" style={{ color: G.dim }}>
              {t.adviceLang}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["en", "hi", "mr"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => setVoice(l)}
                  className="rounded-xl py-2 text-[13px] font-semibold"
                  style={{
                    background: voice === l ? G.brand : G.card,
                    color: voice === l ? "#fff" : G.text,
                    border: `1px solid ${voice === l ? G.brand : G.border}`,
                    cursor: "pointer",
                  }}
                >
                  {VOICE_LABEL[ui][l]}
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
            ["home", "🏠"],
            ["history", "📋"],
            ["kvk", "📍"],
            ["me", "👤"],
          ] as const
        ).map(([s, icon]) => (
          <button
            key={s}
            onClick={() => go(s)}
            className="flex flex-col items-center text-[11px]"
            style={{ background: "none", border: 0, cursor: "pointer", color: screen === s ? G.brand : G.dim, fontWeight: screen === s ? 700 : 500 }}
          >
            <span style={{ fontSize: 17 }}>{icon}</span>
            {t.nav[s]}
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
  ui,
  photo,
  speaking,
  voice,
  setVoice,
  onPlay,
  onStop,
  onRetake,
  onKvk,
  feedback,
  onFeedback,
}: {
  d: AgriDiagnosis;
  ui: Ui;
  photo: string | null;
  speaking: boolean;
  voice: Voice;
  setVoice: (v: Voice) => void;
  onPlay: () => void;
  onStop: () => void;
  onRetake: () => void;
  onKvk: () => void;
  feedback: "correct" | "wrong" | null;
  onFeedback: (ok: boolean) => void;
}) {
  const t = T[ui];
  if (d.status === "retake") {
    return (
      <div className="flex flex-col gap-3 items-center pt-6 text-center">
        {photo && <img src={photo} alt="" className="w-36 h-36 object-cover rounded-2xl opacity-80" />}
        <div className="text-3xl">📷</div>
        <div className="font-semibold">{messageOf(d, ui)}</div>
        <button onClick={onRetake} className="rounded-xl px-6 py-3 font-bold" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
          {t.retake}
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
            {t.crop}: {cropName(d.crop, ui)}
          </div>
          <div className="font-bold text-[17px] leading-snug">{healthy ? t.healthyCrop : disName(dis, ui)}</div>
          {!healthy && (
            <div className="text-[11px]" style={{ color: G.dim }}>
              {ui === "en" ? dis?.hi : dis?.en} · {dis?.type === "pest" ? t.pest : t.disease}
            </div>
          )}
          <div className="flex gap-1.5 mt-1.5 flex-wrap">
            <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold" style={{ background: G.soft, color: G.brandDark }}>
              ● {Math.round(d.confidence * 100)}% {t.confidence}
            </span>
            {!healthy && (
              <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold" style={{ background: `${sevC}1a`, color: sevC }}>
                {t.severity}: {ui === "en" ? d.severity.en ?? d.severity.level : d.severity.hi}
              </span>
            )}
          </div>
        </div>
      </div>

      {d.low_confidence && (
        <div className="rounded-xl p-2.5 text-[12px]" style={{ background: "#fff6e5", color: G.amber }}>
          ⚠️ {messageOf(d, ui)}
        </div>
      )}

      {healthy ? (
        <div className="rounded-xl p-3 text-[13px]" style={{ background: G.soft }}>
          {messageOf(d, ui)}
        </div>
      ) : (
        dis && (
          <>
            <div className="rounded-xl p-3" style={{ background: G.card, border: `1px solid ${G.border}` }}>
              <div className="text-[12px] font-bold mb-1">{t.symptoms}</div>
              <div className="text-[12px]" style={{ color: G.dim }}>
                {symptomsOf(dis, ui)}
              </div>
            </div>
            <div className="rounded-xl p-3" style={{ background: G.soft, border: `1px solid ${G.border}` }}>
              <div className="text-[12px] font-bold mb-1">{t.actions}</div>
              <ul className="text-[12px] flex flex-col gap-1 pl-4" style={{ listStyle: "disc" }}>
                {remedyOf(dis, ui).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <div className="text-[10px] mt-2" style={{ color: G.dim }}>
                {ui === "en" ? d.advisory_en ?? d.advisory : d.advisory}
              </div>
            </div>
          </>
        )
      )}

      {/* Voice advice */}
      <div className="rounded-2xl p-3" style={{ background: `linear-gradient(135deg, ${G.brand}, ${G.brandDark})`, color: "#fff" }}>
        <div className="flex items-center justify-between mb-2">
          <div className="text-[12px] font-semibold">{t.voiceAdvice}</div>
          <div className="flex rounded-full overflow-hidden text-[10px]" style={{ border: "1px solid #ffffff66" }}>
            {(["en", "hi", "mr"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setVoice(l)}
                className="px-2 py-0.5"
                style={{ background: voice === l ? "#fff" : "transparent", color: voice === l ? G.brand : "#fff", border: 0, cursor: "pointer" }}
              >
                {VOICE_LABEL[ui][l]}
              </button>
            ))}
          </div>
        </div>
        <div className="text-[12px] opacity-90 mb-2 italic">&ldquo;{speechOf(d, voice)}&rdquo;</div>
        <button
          onClick={speaking ? onStop : onPlay}
          className="w-full rounded-xl py-2.5 font-bold text-[14px]"
          style={{ background: "#fff", color: G.brand, border: 0, cursor: "pointer" }}
        >
          {speaking ? t.stop : t.listen}
        </button>
      </div>

      {!healthy && (
        <button onClick={onKvk} className="rounded-xl py-3 font-semibold text-[14px]" style={{ background: G.card, border: `2px solid ${G.brand}`, color: G.brand, cursor: "pointer" }}>
          {t.kvkBtn}
        </button>
      )}

      {/* Feedback loop */}
      <div className="rounded-xl p-3 text-center" style={{ background: G.card, border: `1px solid ${G.border}` }}>
        {feedback ? (
          <div className="text-[13px]" style={{ color: G.brandDark }}>
            {t.thanks}
          </div>
        ) : (
          <>
            <div className="text-[13px] font-semibold mb-2">{t.wasRight}</div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => onFeedback(true)} className="rounded-xl py-2 font-semibold text-[13px]" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
                {t.yes}
              </button>
              <button onClick={() => onFeedback(false)} className="rounded-xl py-2 font-semibold text-[13px]" style={{ background: G.card, color: G.text, border: `1px solid ${G.border}`, cursor: "pointer" }}>
                {t.no}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function KvkView({ d, ui }: { d: AgriDiagnosis | null; ui: Ui }) {
  const t = T[ui];
  const link = d?.linkage;
  if (!link) {
    return (
      <div className="text-[13px] pt-4" style={{ color: G.dim }}>
        {t.kvkFirst}
      </div>
    );
  }
  const product = ui === "en" ? d?.product_en ?? d?.product_hi : d?.product_hi;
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
          {t.yourLoc}
        </span>
      </div>
      {link.kvk.slice(0, 1).map((k) => (
        <div key={k.name} className="rounded-2xl p-3" style={{ background: G.card, border: `1px solid ${G.border}` }}>
          <div className="flex justify-between">
            <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: G.soft, color: G.brandDark }}>
              {t.kvkTag}
            </span>
            <span className="text-[13px] font-bold" style={{ color: G.brand }}>
              {k.km} {t.km}
            </span>
          </div>
          <div className="font-bold mt-1">{ui === "en" ? k.name_en ?? k.name : k.name}</div>
          <div className="grid grid-cols-2 gap-2 mt-2">
            <a href="tel:1800-180-1551" className="rounded-xl py-2 text-center text-[13px] font-semibold" style={{ background: G.brand, color: "#fff", textDecoration: "none" }}>
              {t.call}
            </a>
            <a
              href={`https://www.google.com/maps/search/${encodeURIComponent(`Krishi Vigyan Kendra ${k.district} Rajasthan`)}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl py-2 text-center text-[13px] font-semibold"
              style={{ background: G.soft, color: G.brandDark, textDecoration: "none" }}
            >
              {t.route}
            </a>
          </div>
          <div className="text-[10px] mt-1.5" style={{ color: G.dim }}>
            {t.helpline}
          </div>
        </div>
      ))}
      <div className="text-[12px] font-semibold" style={{ color: G.dim }}>
        {t.dealers} {product ? `· ${product}` : ""}
      </div>
      {link.dealers.map((s) => (
        <div key={s.name} className="flex items-center justify-between rounded-xl p-3" style={{ background: G.card, border: `1px solid ${G.border}` }}>
          <div>
            <div className="text-[13px] font-semibold">{ui === "en" ? s.name_en ?? s.name : s.name}</div>
            <div className="text-[11px]" style={{ color: G.dim }}>
              {t.certified} · {s.km} {t.km}
            </div>
          </div>
          <span
            className="text-[11px] px-2 py-0.5 rounded-full font-semibold"
            style={s.in_stock ? { background: G.soft, color: G.brandDark } : { background: "#fff6e5", color: G.amber }}
          >
            {s.in_stock ? t.inStock : t.askStock}
          </span>
        </div>
      ))}
      {link.sample_directory && (
        <div className="text-[10px]" style={{ color: G.dim }}>
          {t.sampleNote}
        </div>
      )}
    </div>
  );
}

function AskView({
  crop,
  cropLabel,
  ui,
  voice,
  onPhoto,
}: {
  crop: string;
  cropLabel: string;
  ui: Ui;
  voice: Voice;
  onPhoto: () => void;
}) {
  const t = T[ui];
  const [listening, setListening] = useState(false);
  const [text, setText] = useState("");
  const [ans, setAns] = useState<{ answer_hi: string; answer_en?: string; speech_mr: string; match: AgriDisease | null } | null>(null);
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

  const answerText = (a: NonNullable<typeof ans>) => (ui === "en" ? a.answer_en ?? a.answer_hi : a.answer_hi);
  const spoken = (a: NonNullable<typeof ans>) =>
    voice === "mr" ? a.speech_mr : voice === "en" ? a.answer_en ?? a.answer_hi : a.answer_hi;

  const submit = async (q: string) => {
    if (!q.trim()) return;
    try {
      const r = await agriAsk(q, crop);
      setAns(r);
      speak(spoken(r), voice);
    } catch {
      setAns({ answer_hi: T.hi.serverErr, answer_en: T.en.serverErr, speech_mr: "", match: null });
    }
  };

  const listen = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;
    stopSpeaking();
    const rec = new SR();
    rec.lang = ui === "en" ? "en-IN" : "hi-IN";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (e: any) => {
      const tr = Array.from(e.results)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((r: any) => r[0].transcript)
        .join(" ");
      setText(tr);
      if (e.results[e.results.length - 1].isFinal) submit(tr);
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
        {t.askPrompt(cropLabel)}
        <br />
        {t.askEg}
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
        {listening ? t.listening : supported ? t.tapMic : t.noMic}
      </div>
      <div className="flex w-full gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit(text)}
          placeholder={t.typeHere}
          className="flex-1 rounded-xl px-3 py-2 text-[13px]"
          style={{ background: G.card, border: `1px solid ${G.border}`, color: G.text }}
        />
        <button onClick={() => submit(text)} className="rounded-xl px-3 text-[13px] font-semibold" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
          {t.ask}
        </button>
      </div>
      {ans && (
        <div className="w-full rounded-2xl p-3 flex flex-col gap-2" style={{ background: G.card, border: `1px solid ${G.border}` }}>
          <div className="text-[13px] font-semibold">{answerText(ans)}</div>
          {ans.match && (
            <ul className="text-[12px] pl-4" style={{ listStyle: "disc", color: G.dim }}>
              {remedyOf(ans.match, ui).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => speak(spoken(ans), voice)} className="rounded-xl py-2 text-[12px] font-semibold" style={{ background: G.soft, color: G.brandDark, border: 0, cursor: "pointer" }}>
              {t.replay}
            </button>
            <button onClick={onPhoto} className="rounded-xl py-2 text-[12px] font-semibold" style={{ background: G.brand, color: "#fff", border: 0, cursor: "pointer" }}>
              {t.confirmPhoto}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
