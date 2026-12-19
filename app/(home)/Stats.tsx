"use client";
import { useEffect, useState } from "react";

// One statistics window from the firmware. It is closed on a VSYNC edge, so the counts are
// exact for that window:
//   vs = handed + skip + lost      (lost = frames the camera never received)
//   handed = sent + bad + failed/in flight
type Esp = {
  vs?: number; // frames produced by the sensor
  handed?: number; // received and passed to the sender
  skip?: number; // received, dropped: sender still busy
  sent?: number; // fully sent
  bad?: number; // handed over, but not a complete JPEG
  kb_frame?: number; // average size of sent frames, KB
  ms?: number; // exact window length
};
type Sample = {
  seq: number;
  ts: number;
  esp: Esp;
  ffmpeg_cpu: number;
  mtx_cpu: number;
};

const lost = (e: Esp) =>
  e.vs === undefined || e.handed === undefined || e.skip === undefined
    ? undefined
    : e.vs - e.handed - e.skip;

const CARDS: {
  label: string;
  unit: string;
  get: (s: Sample) => number | undefined;
}[] = [
  { label: "Sensor frames (VSYNC)", unit: "/window", get: (s) => s.esp.vs },
  { label: "Handed to sender", unit: "/window", get: (s) => s.esp.handed },
  { label: "Skipped (sender busy)", unit: "/window", get: (s) => s.esp.skip },
  { label: "Lost by camera", unit: "/window", get: (s) => lost(s.esp) },
  { label: "Sent", unit: "/window", get: (s) => s.esp.sent },
  { label: "Bad JPEG", unit: "/window", get: (s) => s.esp.bad },
  { label: "Frame size", unit: "KB", get: (s) => s.esp.kb_frame },
  {
    label: "Upload",
    unit: "KB/s",
    get: (s) =>
      s.esp.sent !== undefined && s.esp.kb_frame !== undefined && s.esp.ms
        ? Math.round((s.esp.sent * s.esp.kb_frame * 1000) / s.esp.ms)
        : undefined,
  },
  { label: "Transcoder CPU", unit: "% of 1 core", get: (s) => s.ffmpeg_cpu },
];

function Spark({ data }: { data: number[] }) {
  // zero-based for normal counters; spans down to the minimum for negative values
  const lo = Math.min(0, ...data);
  const hi = Math.max(lo + 1, ...data);
  const pts = data
    .map(
      (v, i) =>
        `${(i / Math.max(1, data.length - 1)) * 100},${29 - ((v - lo) / (hi - lo)) * 27}`,
    )
    .join(" ");
  return (
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      // className="h-8 w-full text-emerald-500"
      // className="h-8 w-full text-[#ab47bc]"
      className="h-8 w-full text-[#808080]"
    >
      <polyline
        points={pts}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function Card({
  label,
  value,
  unit,
  data,
}: {
  label: string;
  value: number;
  unit: string;
  data: number[];
}) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold tabular-nums">
        {value} <span className="text-xs font-normal">{unit}</span>
      </div>
      <Spark data={data} />
    </div>
  );
}

export default function Stats() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [offline, setOffline] = useState(true);

  useEffect(() => {
    let since = 0,
      boot = 0,
      lastTs = 0,
      stop = false;
    async function tick() {
      try {
        const d = await (
          await fetch(`/api/stats?since=${since}`, { cache: "no-store" })
        ).json();
        if (d.boot && d.boot !== boot) {
          boot = d.boot;
          since = 0;
          setSamples([]);
        }
        if (d.samples?.length) {
          since = d.samples[d.samples.length - 1].seq;
          lastTs = d.samples[d.samples.length - 1].ts;
          setSamples((p) => [...p, ...d.samples].slice(-120));
        }
        setOffline(!!d.offline || !lastTs || d.now - lastTs > 5);
      } catch {
        setOffline(true);
      }
      if (!stop) setTimeout(tick, 1000);
    }
    tick();
    return () => {
      stop = true;
    };
  }, []);

  const last = samples[samples.length - 1];
  if (!last)
    return (
      <p className="text-sm text-muted-foreground">
        SoC stats: waiting for data…
      </p>
    );

  const e = last.esp;
  const inFlight =
    e.handed !== undefined && e.sent !== undefined && e.bad !== undefined
      ? e.handed - e.sent - e.bad
      : undefined;

  return (
    <section
      className={`mx-auto mt-4 w-full max-w-160 ${offline ? "opacity-50" : ""}`}
    >
      <h2 className="mb-2 text-sm font-medium">
        ESP32-S3 + OV5640 {offline && "(offline)"}
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {CARDS.map((c) => {
          const value = c.get(last);
          if (value === undefined) return null; // firmware doesn't send this field
          return (
            <Card
              key={c.label}
              label={c.label}
              value={value}
              unit={c.unit}
              data={samples.map((s) => c.get(s) ?? 0)}
            />
          );
        })}
      </div>

      <p className="mt-1 text-xs text-muted-foreground">
        Window {e.ms ?? "?"} ms (closed on VSYNC)
        {inFlight !== undefined && ` · in flight / failed ${inFlight}`}
      </p>
    </section>
  );
}
