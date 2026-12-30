import { API_BASE, DetectMode } from "./config";

// --- Engine selection ------------------------------------------------------
// LOVAIC Engine is the default everywhere. YOLO stays available as a backup
// for clients who explicitly ask for it; the choice is remembered per browser.
export type EngineId = "lovaic" | "yolo";
const ENGINE_KEY = "lovaic.engine";
export const ENGINE_EVENT = "lovaic-engine";

export function getEngine(): EngineId {
  try {
    return localStorage.getItem(ENGINE_KEY) === "yolo" ? "yolo" : "lovaic";
  } catch {
    return "lovaic";
  }
}

export function setEngine(e: EngineId): void {
  try {
    localStorage.setItem(ENGINE_KEY, e);
    window.dispatchEvent(new Event(ENGINE_EVENT));
  } catch {
    /* storage blocked — stays on the default engine */
  }
}

export interface Detection {
  label: string;
  confidence: number;
  bbox: number[];
}

export interface Insight {
  headline: string;
  severity: "low" | "moderate" | "high" | "critical" | "info";
  metrics: Record<string, string | number>;
  recommendations: string[];
}

export interface DetectResult {
  mode: string;
  engine?: string;
  latency_ms?: number;
  annotated_image: string;
  detections: Detection[];
  counts: Record<string, number>;
  insight: Insight;
}

// URL of the backend MJPEG stream for a given source (RTSP/HLS/HTTP/file/webcam-index).
export function streamUrl(
  src: string,
  mode: DetectMode,
  opts: {
    conf?: number;
    count?: boolean;
    line?: "horizontal" | "vertical";
    fid?: string;
    seg?: boolean;
    privacy?: boolean;
    classes?: string;
    linePos?: number;
    roi?: { x: number; y: number; w: number; h: number } | null;
    gender?: boolean;
    engine?: EngineId;
  } = {}
): string {
  const p = new URLSearchParams({ src, mode, conf: String(opts.conf ?? 0.35) });
  const eng = opts.engine ?? getEngine();
  if (eng !== "lovaic") p.set("engine", "compat");
  if (opts.count) {
    p.set("count", "true");
    p.set("line", opts.line ?? "horizontal");
    if (opts.linePos != null) p.set("line_pos", opts.linePos.toFixed(3));
  }
  if (opts.seg) p.set("seg", "true");
  if (opts.privacy) p.set("privacy", "true");
  if (opts.gender) p.set("gender", "true");
  if (opts.classes && opts.classes.trim()) p.set("classes", opts.classes.trim());
  if (opts.roi) {
    const r = opts.roi;
    p.set("roi", [r.x, r.y, r.x + r.w, r.y + r.h].map((n) => n.toFixed(3)).join(","));
  }
  if (opts.fid) p.set("fid", opts.fid);
  // cache-buster so reconnecting with new options always restarts the stream
  p.set("t", String(Date.now()));
  return `${API_BASE}/api/stream?${p.toString()}`;
}

export interface FeedStat {
  mode: string;
  in: number;
  out: number;
  net: number;
  counts: Record<string, number>;
  persons?: number;
  risk_score?: number;
  risk_level?: string;
}
export interface StreamStats {
  feeds: Record<string, FeedStat | null>;
  combined: {
    in: number;
    out: number;
    net: number;
    persons?: number;
    max_risk?: number;
    objects: Record<string, number>;
  };
}

export async function streamStats(fids: string[]): Promise<StreamStats> {
  const res = await fetch(`${API_BASE}/api/stream-stats?fids=${fids.join(",")}`);
  if (!res.ok) throw new Error("stats failed");
  return res.json();
}

// --- LOVAIC SLM (sovereign vision-language model) -------------------------

export interface VlmResult {
  text: string;
  tier?: string;
  error?: boolean;
}

export async function analyzeVLM(file: File, prompt: string, tier = "lite"): Promise<VlmResult> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("prompt", prompt);
  fd.append("tier", tier);
  const res = await fetch(`${API_BASE}/api/vlm`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`LOVAIC SLM failed (${res.status})`);
  return res.json();
}

export async function analyzeVLMFrame(
  src: string, prompt: string, mode: string, tier = "lite"
): Promise<VlmResult> {
  const p = new URLSearchParams({ src, prompt, mode, tier });
  const res = await fetch(`${API_BASE}/api/vlm-frame?${p.toString()}`);
  if (!res.ok) throw new Error(`LOVAIC SLM failed (${res.status})`);
  return res.json();
}

export function heatmapUrl(fid: string): string {
  return `${API_BASE}/api/heatmap?fid=${encodeURIComponent(fid)}&t=${Date.now()}`;
}

export async function resetHeatmaps(fids: string[]): Promise<void> {
  try {
    await fetch(`${API_BASE}/api/heatmap/reset?fids=${fids.join(",")}`, { method: "POST" });
  } catch {
    /* non-fatal */
  }
}

export interface DetectOpts {
  conf?: number;
  seg?: boolean;
  privacy?: boolean;
  gender?: boolean;
  engine?: EngineId;
}

export async function detect(
  file: File,
  mode: DetectMode,
  opts: DetectOpts = {}
): Promise<DetectResult> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("mode", mode);
  fd.append("conf", String(opts.conf ?? 0.35));
  if (opts.seg) fd.append("seg", "true");
  if (opts.privacy) fd.append("privacy", "true");
  if (opts.gender) fd.append("gender", "true");
  const eng = opts.engine ?? getEngine();
  if (eng !== "lovaic") fd.append("engine", "compat");
  const res = await fetch(`${API_BASE}/api/detect`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`Detection failed (${res.status})`);
  return res.json();
}

export interface Kpi {
  label: string;
  value: string | number;
  delta: number;
  unit: string;
}
export interface Series {
  name: string;
  hours: string[];
  values: number[];
}
export interface Breakdown {
  name: string;
  value: number;
}
export interface Hotspot {
  zone: string;
  score: number;
  trend: "up" | "down" | "flat";
}
export interface ModuleSummary {
  kpis: Kpi[];
  series: Series;
  breakdown: Breakdown[];
  hotspots: Hotspot[];
}

export async function analytics(module: string): Promise<ModuleSummary> {
  const res = await fetch(`${API_BASE}/api/analytics/${module}`);
  if (!res.ok) throw new Error("analytics failed");
  return res.json();
}

// --- Lost & Found ---------------------------------------------------------

export interface LostFoundItem {
  id: string;
  kind: "lost" | "found";
  title: string;
  description: string;
  category: string;
  location: string;
  contact: string;
  image: string;
  created_at: string;
  match_score?: number;
}

export async function reportLostFound(form: {
  file: File;
  kind: "lost" | "found";
  title: string;
  description: string;
  category: string;
  location: string;
  contact: string;
}): Promise<{ item: LostFoundItem; matches: LostFoundItem[] }> {
  const fd = new FormData();
  fd.append("file", form.file);
  fd.append("kind", form.kind);
  fd.append("title", form.title);
  fd.append("description", form.description);
  fd.append("category", form.category);
  fd.append("location", form.location);
  fd.append("contact", form.contact);
  const res = await fetch(`${API_BASE}/api/lostfound/report`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) throw new Error("report failed");
  return res.json();
}

export async function listLostFound(
  kind?: "lost" | "found"
): Promise<LostFoundItem[]> {
  const q = kind ? `?kind=${kind}` : "";
  const res = await fetch(`${API_BASE}/api/lostfound/items${q}`);
  if (!res.ok) throw new Error("list failed");
  return (await res.json()).items;
}

export async function searchLostFound(
  file: File,
  kind?: "lost" | "found"
): Promise<LostFoundItem[]> {
  const fd = new FormData();
  fd.append("file", file);
  if (kind) fd.append("kind", kind);
  const res = await fetch(`${API_BASE}/api/lostfound/search`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) throw new Error("search failed");
  return (await res.json()).results;
}

// --- Reference data -------------------------------------------------------

export interface ShelfAlert {
  sku: string;
  name: string;
  shelf: string;
  stock: number;
  status: "ok" | "low" | "out";
  expiry_days: number;
}
export async function shelfAlerts(): Promise<ShelfAlert[]> {
  const res = await fetch(`${API_BASE}/api/shelf`);
  return (await res.json()).alerts;
}

export interface Bin {
  id: string;
  zone: string;
  fill: number;
  status: "ok" | "filling" | "overflow";
  lat: number;
  lng: number;
}
export interface BinSuggestion {
  zone: string;
  reason: string;
  action: string;
}
export async function dustbins(): Promise<{ bins: Bin[]; suggestions: BinSuggestion[] }> {
  const res = await fetch(`${API_BASE}/api/dustbins`);
  return res.json();
}


// --- NVR / IP-camera discovery --------------------------------------------

export interface DiscoveredCamera {
  channel: number;
  name: string;
  url: string;
  display_url: string;
  codec: string;
  width: number;
  height: number;
  fps: number;
}

export interface DiscoverResult {
  ok: boolean;
  error?: string;
  host?: string;
  vendor?: string;
  vendor_label?: string;
  scanned?: number;
  found?: number;
  private?: boolean;
  cameras: DiscoveredCamera[];
  note?: string | null;
}

export async function discoverCameras(form: {
  host: string;
  user?: string;
  pwd?: string;
  rtsp_port?: number;
  channels?: number;
  vendor?: string;
  sub?: number;
}): Promise<DiscoverResult> {
  const fd = new FormData();
  fd.append("host", form.host);
  fd.append("user", form.user ?? "");
  fd.append("pwd", form.pwd ?? "");
  fd.append("rtsp_port", String(form.rtsp_port ?? 554));
  fd.append("channels", String(form.channels ?? 16));
  fd.append("vendor", form.vendor ?? "dahua");
  fd.append("sub", String(form.sub ?? 0));
  const res = await fetch(`${API_BASE}/api/discover`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`discover failed (${res.status})`);
  return res.json();
}

// --- QSR showcase: POS Intelligence + Store Performance Copilot -------------

export interface YumInsights {
  generated_at: string;
  source_files: string[];
  store_raw: {
    store: {
      id: string | number;
      city: string;
      class: string;
      type: string;
      date_from: string;
      date_to: string;
    };
    kpis: {
      total_sales: number;
      total_sales_fmt: string;
      transactions: number;
      line_items: number;
      units_sold: number;
      aov: number;
      aov_fmt: string;
      basket_size: number;
      unique_skus: number;
    };
    hours: { hour: number; sales: number; txns: number }[];
    peak_hour: number;
    months: { name: string; value: number }[];
    categories: { name: string; value: number; share: number }[];
    brands: { name: string; value: number }[];
    top_items: { name: string; revenue: number; qty: number; category: string }[];
    slow_movers: { name: string; qty: number; revenue: number; category: string }[];
    discount: {
      lines_discounted: number;
      discount_value: number;
      discount_value_fmt: string;
      overcharge_lines: number;
      discount_pct_of_lines: number;
    };
  };
  sales_sample: {
    lines: number;
    total_sales: number;
    cities: { name: string; value: number; txns: number }[];
    credit_share_pct: number;
    credit_value: number;
    credit_value_fmt: string;
    price_anomalies: number;
  };
  inward: {
    lines: number;
    orders: number;
    total_inward: number;
    total_inward_fmt: string;
    po_count: number;
    avg_margin_pct: number;
    best_margin: { name: string; purchase: number; mrp: number; margin_pct: number; qty: number }[];
    worst_margin: { name: string; purchase: number; mrp: number; margin_pct: number; qty: number }[];
  };
  classification: { city: string; billed_stores: number; a: number; b: number; c: number }[];
}

export interface YumCopilotAnswer {
  question: string;
  answer: string;
  recommendations: string[];
  metrics: { label: string; value: string }[];
  chart: string;
  source: string;
  suggested: string[];
}

export async function yumInsights(): Promise<YumInsights> {
  const res = await fetch(`${API_BASE}/api/yum/insights`);
  if (!res.ok) throw new Error("yum insights failed");
  return res.json();
}

export async function yumCopilot(q: string): Promise<YumCopilotAnswer> {
  const res = await fetch(`${API_BASE}/api/yum/copilot?q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error("yum copilot failed");
  return res.json();
}

// --- Fasal Rakshak: crop disease & pest advisor ---------------------------

export interface AgriCrop {
  id: string;
  hi: string;
  mr: string;
  en: string;
  icon: string;
  season: string;
}
export interface AgriDisease {
  id: string;
  type: "disease" | "pest";
  hi: string;
  en: string;
  symptoms: string;
  remedy: string[];
  symptoms_en?: string;
  remedy_en?: string[];
  product: string;
}
export interface AgriLinkage {
  kvk: { name: string; name_en?: string; district: string; km: number }[];
  dealers: { name: string; name_en?: string; km: number; in_stock: boolean; product: string; product_en?: string }[];
  sample_directory: boolean;
}
export interface AgriDiagnosis {
  id: string;
  status: "diagnosed" | "healthy" | "retake";
  crop: AgriCrop;
  is_plant: boolean;
  top: { id: string; hi: string; en: string; type: string; prob: number }[];
  confidence: number;
  severity: { level: "none" | "low" | "medium" | "high"; hi: string; en?: string; pct: number };
  engine: string;
  latency_ms: number;
  colour: Record<string, number>;
  disease?: AgriDisease | null;
  product_hi?: string;
  product_en?: string;
  advisory?: string;
  advisory_en?: string;
  low_confidence?: boolean;
  message_hi?: string;
  message_en?: string;
  speech_hi?: string;
  speech_en?: string;
  speech_mr?: string;
  linkage?: AgriLinkage;
}
export interface AgriMeta {
  crops: AgriCrop[];
  diseases: { id: string; crop: string; type: string; hi: string; en: string }[];
  districts: { id: string; hi: string }[];
  engine: string;
}
export interface AgriAlert {
  district: string;
  district_hi: string;
  disease: string;
  disease_hi: string;
  disease_en: string;
  crop_hi: string;
  reports_3d: number;
  ratio: number;
  severity: string;
  action: string;
}
export interface AgriDashboard {
  kpis: Kpi[];
  alerts: AgriAlert[];
  districts: { district: string; hi: string; lat: number; lon: number; reports: number; top: string; alert: boolean }[];
  breakdown: Breakdown[];
  trend: Series;
  recent: {
    id: string; ts: string; crop: string; crop_hi: string; label_hi: string; label_en: string;
    conf: number; severity: string; district: string; feedback: string | null;
  }[];
  feedback_pool: number;
  real_reports: number;
  simulated: boolean;
}

export async function agriMeta(): Promise<AgriMeta> {
  const res = await fetch(`${API_BASE}/api/agri/meta`);
  if (!res.ok) throw new Error("agri meta failed");
  return res.json();
}

export async function agriDiagnose(
  file: File | Blob, crop: string, district: string, pos?: { lat: number; lon: number } | null
): Promise<AgriDiagnosis> {
  const fd = new FormData();
  fd.append("file", file, "leaf.jpg");
  fd.append("crop", crop);
  fd.append("district", district);
  if (pos) {
    fd.append("lat", String(pos.lat));
    fd.append("lon", String(pos.lon));
  }
  const res = await fetch(`${API_BASE}/api/agri/diagnose`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`Diagnosis failed (${res.status})`);
  return res.json();
}

export async function agriFeedback(reportId: string, correct: boolean): Promise<void> {
  const fd = new FormData();
  fd.append("report_id", reportId);
  fd.append("correct", String(correct));
  await fetch(`${API_BASE}/api/agri/feedback`, { method: "POST", body: fd });
}

export async function agriAsk(q: string, crop?: string): Promise<{
  crop: string; match: AgriDisease | null; answer_hi: string; answer_en?: string; speech_mr: string;
}> {
  const p = new URLSearchParams({ q });
  if (crop) p.set("crop", crop);
  const res = await fetch(`${API_BASE}/api/agri/ask?${p.toString()}`);
  if (!res.ok) throw new Error("ask failed");
  return res.json();
}

export async function agriDashboard(): Promise<AgriDashboard> {
  const res = await fetch(`${API_BASE}/api/agri/dashboard`);
  if (!res.ok) throw new Error("agri dashboard failed");
  return res.json();
}

export function agriImageUrl(id: string): string {
  return `${API_BASE}/api/agri/image/${id}`;
}

// --- Silicosis Screening & Prevention ---------------------------------------

export interface SilMethod {
  id: string; icon: string; name: string; what: string; role: string; lovaic: string; status: string;
}
export interface SilSample {
  id: string; file: string; kind: "xray" | "site"; title: string; note: string; credit: string;
}
export interface SilMeta {
  methods: SilMethod[];
  samples: SilSample[];
  districts: string[];
  occupations: { id: string; en: string; hi: string }[];
  symptoms: { id: string; en: string }[];
}
export interface SilClinicalInput {
  district: string; occupation: string; years: string; mask: string;
  symptoms: string[]; fev1_fvc: string; fvc_pct: string;
}
export interface SilResult {
  status: "ok" | "not_xray";
  message?: string;
  id: string;
  is_cxr: number;
  classes: { id: string; en: string; hi: string; prob: number }[];
  silicosis_prob: number;
  cxr_score: number;
  band: { code: string; label: string; hi: string };
  findings: { key: string; name: string; prob: number; flag: boolean }[];
  zones: { zone: string; side: string; share: number }[];
  upper_zone_predominant: boolean;
  heatmap: string;
  input: string;
  clinical: {
    occupation: string; years: number; mask: string; exposure: number; symptoms: string[]; symptom: number;
    spirometry: { pattern: string; score: number; fev1_fvc: number | null; fvc_pct: number | null } | null;
  };
  risk: { score: number; key: string; label: string; hi: string; severity: string;
    parts: { name: string; weight: number; score: number }[] };
  tb_flag: boolean;
  actions: { icon: string; t: string; hi: string }[];
  engine: string;
  latency_ms: number;
  disclaimer: string;
}
export interface SilWorksite {
  dust_index: number; dust_level: string; workers: number; without_respirator: number;
  compliance: number | null; alerts: string[]; annotated: string; engine: string; latency_ms: number;
}
export interface SilDashboard {
  kpis: Kpi[];
  districts: { district: string; hi: string; lat: number; lon: number; screened: number; suspected: number;
    rate: number; tb: number; board: number; mask_compliance: number; dust: number; hotspot: boolean }[];
  trend: Series;
  funnel: Breakdown[];
  by_rate: Breakdown[];
  sites: { name: string; district: string; dust: number; compliance: number; workers: number; alert: boolean }[];
  recent: { id: string; ts: string; district: string; risk: number; category: string; severity: string;
    band: string; top: string; tb_flag: boolean; occupation: string; years: number }[];
  real_screenings: number;
}

export async function silMeta(): Promise<SilMeta> {
  const res = await fetch(`${API_BASE}/api/silicosis/meta`);
  if (!res.ok) throw new Error("silicosis meta failed");
  return res.json();
}

export async function silXray(file: File | Blob, c: SilClinicalInput, sample?: string): Promise<SilResult> {
  const fd = new FormData();
  fd.append("file", file, "xray.jpg");
  fd.append("district", c.district);
  fd.append("occupation", c.occupation);
  fd.append("years", c.years);
  fd.append("mask", c.mask);
  fd.append("symptoms", c.symptoms.join(","));
  fd.append("fev1_fvc", c.fev1_fvc);
  fd.append("fvc_pct", c.fvc_pct);
  if (sample) fd.append("sample", sample);
  const res = await fetch(`${API_BASE}/api/silicosis/xray`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`X-ray analysis failed (${res.status})`);
  return res.json();
}

export async function silWorksite(file: File | Blob): Promise<SilWorksite> {
  const fd = new FormData();
  fd.append("file", file, "site.jpg");
  const res = await fetch(`${API_BASE}/api/silicosis/worksite`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`Worksite analysis failed (${res.status})`);
  return res.json();
}

export async function silDashboard(): Promise<SilDashboard> {
  const res = await fetch(`${API_BASE}/api/silicosis/dashboard`);
  if (!res.ok) throw new Error("silicosis dashboard failed");
  return res.json();
}

export function silImageUrl(id: string): string {
  return `${API_BASE}/api/silicosis/image/${id}`;
}

// --- LOVAIC Engine: model family, Ground (type anything), engine comparison --

export interface EngineModel {
  id: string;
  name: string;
  task: string;
  base: string;
  license: string;
  runtime: string;
  speed: string;
  use: string;
  status: "ready" | "on demand" | "error";
}
export interface EngineCatalogue {
  default: EngineId;
  engines: { id: EngineId; name: string; license: string }[];
  models: EngineModel[];
}

export async function engineCatalogue(): Promise<EngineCatalogue> {
  const res = await fetch(`${API_BASE}/api/engine`);
  if (!res.ok) throw new Error("engine info failed");
  return res.json();
}

export interface GroundResult {
  engine: string;
  prompts: string[];
  found: Record<string, number>;
  counts: Record<string, number>;
  detections: Detection[];
  annotated_image: string;
  latency_ms: number;
  error?: string;
}

export async function ground(
  file: File | Blob,
  prompts: string[],
  opts: { conf?: number; seg?: boolean; privacy?: boolean } = {}
): Promise<GroundResult> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("prompts", prompts.join(","));
  fd.append("conf", String(opts.conf ?? 0.35));
  if (opts.seg) fd.append("seg", "true");
  if (opts.privacy) fd.append("privacy", "true");
  const res = await fetch(`${API_BASE}/api/ground`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`LOVAIC Ground failed (${res.status})`);
  return res.json();
}

export interface CompareSide {
  engine: string;
  latency_ms: number;
  objects: number;
  counts: Record<string, number>;
  headline: string;
  annotated_image: string;
}
export interface CompareResult {
  mode: string;
  lovaic: CompareSide;
  yolo: CompareSide;
}

export async function compareEngines(file: File | Blob, mode: DetectMode): Promise<CompareResult> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("mode", mode);
  const res = await fetch(`${API_BASE}/api/compare`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`Compare failed (${res.status})`);
  return res.json();
}

// --- SilicoScreen field-camp triage (6-step pipeline) ------------------------

export interface FieldExposure {
  site: string; job: string; years: number | null; hours: number | null; dry: boolean; mask: string;
  camera?: { dust: number; ppe: number | null; source: string } | null;
}
export interface FieldAcoustic { index: number; source: string; events: number; snr?: number; label?: string }
export interface FieldResult {
  score: number; tier: "High" | "Borderline" | "Low"; tb: boolean; refer: boolean;
  parts: [string, number | null, number][]; why: string[]; confidence: string; next_action: string;
}
export interface FieldCertainty { silicosis: number; tb: number | null; prior?: number; xray_ai?: number; basis: string }
export interface FieldBoard {
  ilo: string; lo: string; naat: string; tbx: boolean; dx: string; date: string;
  certainty?: FieldCertainty; ai_agreement?: string | null;
  ai?: { id: string; silicosis_prob: number; band: { code: string; label: string }; tb_flag: boolean } | null;
}
export interface FieldRecord {
  id: string; wid: string; name: string; age: number | null; sex: "M" | "F"; height: number | null;
  weight: number | null; phone: string; village: string; smoker: boolean; mmrc: number;
  cough2w: boolean; fever: boolean; sweats: boolean; wtloss: boolean; hemo: boolean; chest: boolean;
  exposure: FieldExposure;
  spiro: { fev1: number | null; fvc: number | null; pef?: number | null; blows: number };
  acoustic: FieldAcoustic | null;
  date: string; demo?: boolean; source?: string;
  result?: FieldResult; asha?: { status: string }; board?: FieldBoard;
}
export interface FieldSpiro {
  ratio: number; fvc_pct: number | null; fev1_pct: number | null; pattern: string;
  pred: { fev1: number; fvc: number } | null;
}
export interface FieldMeta {
  sites: { id: string; name: string; dust: number | null; ppe: number | null }[];
  jobs: { id: string; name: string }[];
  mmrc: string[];
  asha_status: string[];
  wellness: Record<"Low" | "Borderline" | "High", [string, string, string][]>;
  eth_adj: number;
  hear: boolean;
}
export interface FieldDashboardData {
  screened: number; tiers: Record<string, number>; referred: number; tb: number; confirmed: number;
  xray_saved_pct: number; asha: Record<string, number>; demo_records: number;
  by_site: { site: string; screened: number; dust: number; ppe: number; mean_score: number | null }[];
}

async function fjson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) throw new Error(`${path} failed (${res.status})`);
  return res.json();
}
const jpost = (body: unknown): RequestInit => ({
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export const fieldMeta = () => fjson<FieldMeta>("/api/silicosis/field/meta");
export const fieldScore = (r: FieldRecord) =>
  fjson<{ result: FieldResult; spiro: FieldSpiro | null; predicted: { fev1: number; fvc: number } | null;
    history: { id: string; date: string; name: string; score: number; tier: string }[] }>(
    "/api/silicosis/field/score", jpost(r));
export const fieldRecords = () => fjson<{ records: FieldRecord[] }>("/api/silicosis/field/records");
export const fieldSave = (r: FieldRecord) => fjson<FieldRecord>("/api/silicosis/field/records", jpost(r));
export const fieldAsha = (id: string, status: string) => fjson<FieldRecord>("/api/silicosis/field/asha", jpost({ id, status }));
export const fieldAshaPayload = () => fjson<unknown[]>("/api/silicosis/field/asha-payload");
export const fieldDashboard = () => fjson<FieldDashboardData>("/api/silicosis/field/dashboard");
export const fieldDemo = (action: "clear" | "reseed") => fjson<unknown>("/api/silicosis/field/demo", jpost({ action }));
export const fieldHear = (clips: number[][]) =>
  fjson<{ n_clips?: number; dim?: number; probability?: number; error?: string }>("/api/silicosis/field/hear", jpost({ clips }));

export async function fieldBoard(form: {
  id: string; ilo: string; lo: string; naat: string; tbx: boolean; file?: Blob | null;
}): Promise<{ record: FieldRecord; xray_ai: SilResult | null }> {
  const fd = new FormData();
  fd.append("id", form.id);
  fd.append("ilo", form.ilo);
  fd.append("lo", form.lo);
  fd.append("naat", form.naat);
  fd.append("tbx", form.tbx ? "true" : "false");
  if (form.file) fd.append("file", form.file, "xray.jpg");
  return fjson("/api/silicosis/field/board", { method: "POST", body: fd });
}

// --- LOVAIC Agent (perceive → verify → cross-check → decide → act → learn) ----

export interface AgentStep { step: string; icon: string; ms: number; text: string }
export interface AgentIncident {
  id: string; ts: string; camera: string; mode: string; severity: string; headline: string;
  department: string; sla: string; actions: string[]; confidence: number; engine: string; status: string; note?: string | null;
}
export interface AgentResult {
  mode: string; engine: string; trace: AgentStep[]; incident: AgentIncident | null; note: string | null;
  confidence: number; metric: { name: string; raw: number; verified: number; other_engine: number | null };
  headline: string; severity: string; annotated_image: string; latency_ms: number;
}

export async function agentInspect(file: File | Blob, mode: DetectMode, opts: { explain?: boolean; camera?: string } = {}): Promise<AgentResult> {
  const fd = new FormData();
  fd.append("file", file, "frame.jpg");
  fd.append("mode", mode);
  const eng = getEngine();
  if (eng !== "lovaic") fd.append("engine", "compat");
  if (opts.explain) fd.append("explain", "true");
  if (opts.camera) fd.append("camera", opts.camera);
  const res = await fetch(`${API_BASE}/api/agent/inspect`, { method: "POST", body: fd });
  if (!res.ok) throw new Error(`Agent failed (${res.status})`);
  return res.json();
}

export async function agentIncidents(): Promise<AgentIncident[]> {
  const res = await fetch(`${API_BASE}/api/agent/incidents`);
  if (!res.ok) throw new Error("incidents failed");
  return (await res.json()).incidents;
}

export async function agentReviewQueue(): Promise<{ total: number }> {
  const res = await fetch(`${API_BASE}/api/agent/review-queue`);
  if (!res.ok) throw new Error("review queue failed");
  return res.json();
}

export const agentEvidenceUrl = (id: string) => `${API_BASE}/api/agent/evidence/${encodeURIComponent(id)}`;
