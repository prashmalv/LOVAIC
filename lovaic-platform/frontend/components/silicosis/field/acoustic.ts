/* Acoustic triage DSP — port of the SilicoScreen field app's on-device engine.
   Cough events are found by energy above the noise floor; each gets duration,
   tail energy (wet/productive), low-frequency share and tonality, combined
   into a 0–1 abnormality index. A screening aid, not a diagnosis; replaced by
   the HeAR classifier once trained on labelled camp recordings. */

export interface CoughEvent { a: number; b: number; dur: number; centroid: number; flat: number; low: number; tail: number }
export interface AcousticResult {
  x: Float32Array; SR: number; spec: Float32Array[]; events: CoughEvent[]; eventIx: number[];
  index: number | null; snr: number; clip: number; nF: number;
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

function resample(x: Float32Array, sr: number, to: number): Float32Array {
  if (sr === to) return x;
  const r = sr / to, w = Math.max(1, Math.round(r)), n = Math.floor(x.length / r), y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = Math.floor(i * r);
    let s = 0, k = 0;
    for (let j = c; j < c + w && j < x.length; j++) { s += x[j]; k++; }
    y[i] = k ? s / k : 0;
  }
  return y;
}

export function analyze(raw: Float32Array, sr: number): AcousticResult {
  const x = resample(raw, sr, 16000), SR = 16000, N = 512, W = 400, H = 160;
  const nF = Math.max(0, Math.floor((x.length - W) / H));
  const win = new Float64Array(W).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1)));
  const db = new Float64Array(nF), cen = new Float64Array(nF), flat = new Float64Array(nF);
  const low = new Float64Array(nF), en = new Float64Array(nF), spec: Float32Array[] = [];
  let clip = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 0.98) clip++;
  for (let f = 0; f < nF; f++) {
    const re = new Float64Array(N), im = new Float64Array(N);
    let e = 0;
    for (let i = 0; i < W; i++) { const v = x[f * H + i]; e += v * v; re[i] = v * win[i]; }
    fft(re, im);
    const mag = new Float32Array(N / 2);
    let ps = 0, cs = 0, lg = 0, lo = 0;
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k] + 1e-12;
      mag[k] = p; ps += p; cs += (p * k * SR) / N; lg += Math.log(p);
      if ((k * SR) / N < 1000) lo += p;
    }
    spec.push(mag);
    en[f] = e / W; db[f] = 10 * Math.log10(e / W + 1e-10); cen[f] = cs / ps;
    flat[f] = Math.exp(lg / (N / 2 - 1)) / (ps / (N / 2 - 1)); low[f] = lo / ps;
  }
  const sorted = [...db].sort((a, b) => a - b);
  const floor = sorted[Math.floor(nF * 0.2)] ?? -100, peak = sorted[nF - 1] ?? -100, snr = peak - floor;
  const thr = Math.max(floor + 12, peak - 35);
  let ev: [number, number][] = [];
  let on = -1, gap = 0;
  for (let f = 0; f < nF; f++) {
    if (db[f] > thr) { if (on < 0) on = f; gap = 0; }
    else if (on >= 0) { gap++; if (gap > 8) { ev.push([on, f - gap]); on = -1; gap = 0; } }
  }
  if (on >= 0) ev.push([on, nF - 1]);
  ev = ev.filter(([a, b]) => b - a >= 12 && b - a <= 120).slice(0, 10);
  if (snr < 10) ev = [];
  const events = ev.map(([a, b]) => {
    let tot = 0, pk = a, cw = 0, fl = 0, lw = 0;
    for (let f = a; f <= b; f++) {
      tot += en[f]; if (en[f] > en[pk]) pk = f;
      cw += cen[f] * en[f]; fl += flat[f] * en[f]; lw += low[f] * en[f];
    }
    let tail = 0;
    for (let f = pk + 10; f <= b; f++) tail += en[f];
    return { a, b, dur: (b - a + 1) * 10, centroid: cw / tot, flat: fl / tot, low: lw / tot, tail: tail / tot };
  });
  const ix = events.map((e) =>
    0.3 * clamp((e.dur - 300) / 500, 0, 1) + 0.3 * clamp((e.tail - 0.15) / 0.35, 0, 1) +
    0.2 * clamp((e.low - 0.35) / 0.35, 0, 1) + 0.2 * clamp((1 - e.flat - 0.6) / 0.3, 0, 1));
  const index = ix.length ? ix.reduce((s, v) => s + v, 0) / ix.length : null;
  return { x, SR, spec, events, eventIx: ix, index, snr, clip: clip / x.length, nF };
}

/** 2-second 16 kHz clips centred on each detected cough — HeAR's input format. */
export function hearClips(res: AcousticResult): number[][] {
  return res.events.map((e) => {
    const c = new Array(32000), mid = Math.round(((e.a + e.b) / 2) * 160), st = Math.max(0, mid - 16000);
    for (let i = 0; i < 32000; i++) c[i] = Math.round((res.x[st + i] || 0) * 1e4) / 1e4;
    return c;
  });
}

/** Synthetic 8 s recording with three coughs (dry or wet) for demos. */
export function synth(wet: boolean): Float32Array {
  const SR = 16000, x = new Float32Array(SR * 8);
  let seed = wet ? 7 : 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
  for (let i = 0; i < x.length; i++) x[i] = rnd() * 0.004;
  [1.0, 3.2, 5.4].forEach((t, ci) => {
    const s0 = Math.floor(t * SR), burst = 0.05 * SR, tail = (wet ? 0.55 : 0.18) * SR;
    let lp = 0;
    for (let i = 0; i < burst + tail; i++) {
      const n = rnd();
      let v: number;
      if (i < burst) v = n * 0.8 * (1 - (i / burst) * 0.5);
      else {
        const k = (i - burst) / tail;
        lp = wet ? lp * 0.97 + n * 0.03 : lp * 0.5 + n * 0.5;
        v = (lp * (wet ? 5 : 0.6) + (wet ? 0.12 : 0.03) * Math.sin((2 * Math.PI * (140 + ci * 8) * i) / SR)) *
          Math.exp(-k * (wet ? 2.2 : 4.5)) * (wet ? 0.75 : 0.35);
      }
      x[s0 + i] += v;
    }
  });
  return x;
}

function sizeCanvas(c: HTMLCanvasElement) {
  const d = window.devicePixelRatio || 1;
  c.width = Math.max(1, c.clientWidth * d);
  c.height = Math.max(1, c.clientHeight * d);
  return c.getContext("2d")!;
}

/** Waveform + spectrogram with detected coughs boxed. */
export function drawAudio(wave: HTMLCanvasElement | null, specC: HTMLCanvasElement | null, res: AcousticResult | null) {
  if (!wave || !specC) return;
  const g = sizeCanvas(wave), W = wave.width, Hh = wave.height;
  g.fillStyle = "#0f0e0d"; g.fillRect(0, 0, W, Hh);
  const s = sizeCanvas(specC);
  s.fillStyle = "#0f0e0d"; s.fillRect(0, 0, specC.width, specC.height);
  if (!res) return;
  const x = res.x, step = x.length / W;
  g.strokeStyle = "#e7e4df"; g.beginPath();
  for (let i = 0; i < W; i++) {
    let mn = 1, mx = -1;
    for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step); j++) { if (x[j] < mn) mn = x[j]; if (x[j] > mx) mx = x[j]; }
    g.moveTo(i, Hh / 2 - (mx * Hh) / 2); g.lineTo(i, Hh / 2 - (mn * Hh) / 2);
  }
  g.stroke();
  const sp = res.spec, nF = sp.length, B = 128;
  if (!nF) return;
  const img = document.createElement("canvas");
  img.width = nF; img.height = B;
  const ic = img.getContext("2d")!, id = ic.createImageData(nF, B);
  let mx = -1e9;
  for (const m of sp) for (let k = 1; k < B; k++) mx = Math.max(mx, Math.log10(m[k]));
  for (let f = 0; f < nF; f++)
    for (let k = 0; k < B; k++) {
      const v = clamp((Math.log10(sp[f][k] || 1e-12) - mx + 6) / 6, 0, 1), o = ((B - 1 - k) * nF + f) * 4;
      id.data[o] = 255 * Math.min(1, v * 1.6); id.data[o + 1] = 255 * clamp(v * 1.6 - 0.6, 0, 1);
      id.data[o + 2] = 60 * v; id.data[o + 3] = 255;
    }
  ic.putImageData(id, 0, 0);
  s.imageSmoothingEnabled = true;
  s.drawImage(img, 0, 0, specC.width, specC.height);
  const lw = 2 * (window.devicePixelRatio || 1);
  for (const [c, w, h] of [[g, W, Hh], [s, specC.width, specC.height]] as [CanvasRenderingContext2D, number, number][]) {
    c.strokeStyle = "#c8371e"; c.lineWidth = lw;
    res.events.forEach((e) => c.strokeRect((e.a * w) / nF, 2, ((e.b - e.a) * w) / nF, h - 4));
  }
}

/** Record `seconds` of raw microphone audio (no echo cancellation / AGC). */
export async function recordMic(seconds: number, onTick: (left: number) => void): Promise<{ data: Float32Array; sr: number }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const AC = window.AudioContext || (window as any).webkitAudioContext;
  const ac: AudioContext = new AC();
  const src = ac.createMediaStreamSource(stream);
  const pr = ac.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  pr.onaudioprocess = (ev) => chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
  src.connect(pr);
  pr.connect(ac.destination);
  for (let t = seconds; t > 0; t--) {
    onTick(t);
    await new Promise((r) => setTimeout(r, 1000));
  }
  pr.disconnect(); src.disconnect();
  stream.getTracks().forEach((k) => k.stop());
  const n = chunks.reduce((s, c) => s + c.length, 0), all = new Float32Array(n);
  let o = 0;
  chunks.forEach((c) => { all.set(c, o); o += c.length; });
  const sr = ac.sampleRate;
  await ac.close();
  return { data: all, sr };
}

export async function decodeFile(f: File): Promise<{ data: Float32Array; sr: number }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const AC = window.AudioContext || (window as any).webkitAudioContext;
  const ac: AudioContext = new AC();
  const buf = await ac.decodeAudioData(await f.arrayBuffer());
  const d = buf.getChannelData(0).slice(0, buf.sampleRate * 20);
  await ac.close();
  return { data: d, sr: buf.sampleRate };
}
