import { useEffect, useRef, type ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EngineSnapshot, SimEngine } from "@/lib/mylai/sim-engine";

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <div>
    <span className="f">{label}{hint ? <span className="ms-1 opacity-70">· {hint}</span> : null}</span>
    {children}
  </div>
);

export function Range(props: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <div>
      <div className="rv"><span>{props.label}</span><b>{props.value}{props.unit ?? ""}</b></div>
      <input type="range" aria-label={props.label} min={props.min} max={props.max} step={props.step ?? 1} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
    </div>
  );
}

export const Tile = ({ l, v, s }: { l: string; v: ReactNode; s?: ReactNode }) => (
  <div className="tile"><div className="l">{l}</div><div className="v">{v}</div>{s ? <div className="s">{s}</div> : null}</div>
);

export function Seg<T extends string>({ value, options, onChange, disabled, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean; label: string }) {
  return (
    <span className="seg" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={value === id} className={value === id ? "on" : ""} disabled={disabled} onClick={() => onChange(id)}>{text}</button>
      ))}
    </span>
  );
}

/** The project's themed select (never the browser's native list). */
export function Sel({ value, options, onChange, label, placeholder, disabled }: { value: string; options: [string, string][]; onChange: (v: string) => void; label: string; placeholder?: string; disabled?: boolean }) {
  return (
    <Select value={value} onValueChange={onChange} {...(disabled ? { disabled } : {})}>
      <SelectTrigger aria-label={label} className="h-10 w-full rounded-[10px] border-border bg-secondary text-foreground">
        <SelectValue placeholder={placeholder ?? ""} />
      </SelectTrigger>
      <SelectContent>
        {options.map(([id, text]) => (
          <SelectItem key={id} value={id}>{text}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Spark({ data }: { data: number[] }) {
  const max = Math.max(1, ...data);
  const pts = data.map((v, i) => `${(i / Math.max(1, data.length - 1)) * 160},${46 - (v / max) * 42}`).join(" ");
  return <svg viewBox="0 0 160 48" preserveAspectRatio="none" className="spark" aria-hidden="true"><polyline points={pts} fill="none" stroke="var(--acc)" strokeWidth="1.4" /></svg>;
}

export function LossChart({ hist }: { hist: { l: number; v: number | null }[] }) {
  const max = Math.max(1, ...hist.map((h) => h.l));
  const line = (pick: (h: { l: number; v: number | null }) => number | null) =>
    hist.map((h, i) => [i, pick(h)] as const).filter((p): p is readonly [number, number] => p[1] !== null).map(([i, v]) => `${(i / Math.max(1, hist.length - 1)) * 160},${46 - (v / max) * 42}`).join(" ");
  return (
    <svg viewBox="0 0 160 48" preserveAspectRatio="none" className="spark" style={{ height: 110 }} aria-hidden="true">
      <polyline points={line((h) => h.l)} fill="none" stroke="var(--acc)" strokeWidth="1.4" />
      <polyline points={line((h) => h.v)} fill="none" stroke="var(--warn)" strokeWidth="1.2" strokeDasharray="3 2" />
    </svg>
  );
}

export const TIER_COLORS = { hot: "rgb(56,189,248)", warm: "rgb(250,204,21)", fault: "rgb(248,113,113)" };

export function ExpertMap({ eng, snap, governor }: { eng: SimEngine; snap: EngineSnapshot; governor: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef(0);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !eng.N) return;
    const now = performance.now();
    if (now - last.current < governor) return;
    last.current = now;
    const ctx = canvas.getContext("2d");
    const off = document.createElement("canvas");
    off.width = eng.E;
    off.height = eng.L;
    const oc = off.getContext("2d");
    if (!ctx || !oc) return;
    const img = oc.createImageData(eng.E, eng.L);
    const cold = getComputedStyle(canvas).backgroundColor.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [30, 34, 48];
    for (let i = 0; i < eng.N; i++) {
      const t = eng.tier[i];
      let c = t === 0 ? [56, 189, 248] : t === 1 ? [250, 204, 21] : cold;
      if (eng.now - (eng.lastFault[i] ?? -1e9) < 0.5) c = [248, 113, 113];
      const o = i * 4;
      img.data[o] = c[0] ?? 0;
      img.data[o + 1] = c[1] ?? 0;
      img.data[o + 2] = c[2] ?? 0;
      img.data[o + 3] = 255;
    }
    oc.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
  }, [snap, governor, eng]);
  return <canvas ref={ref} width={880} height={230} className="map" />;
}
