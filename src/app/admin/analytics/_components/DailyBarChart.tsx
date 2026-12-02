// Single-series daily bar chart (server-rendered SVG, no client JS).
// Each bar has an oversized hover target with a native tooltip; the same
// numbers are available in the table on the page and in the CSV export.

interface Point {
  day: string;
  value: number;
}

const WIDTH = 720;
const HEIGHT = 180;
const PAD = { top: 12, right: 8, bottom: 24, left: 36 };

function niceMax(max: number): number {
  if (max <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => max / s <= 4) ?? pow * 10;
  return Math.ceil(max / step) * step;
}

function shortDay(day: string): string {
  const [, m, d] = day.split("-");
  return `${Number(m)}/${Number(d)}`;
}

export default function DailyBarChart({
  title,
  points,
  unit,
}: {
  title: string;
  points: Point[];
  unit: string;
}) {
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const slot = plotW / Math.max(points.length, 1);
  const gap = 2;
  const barW = Math.max(1, slot - gap);
  const ticks = [0, max / 2, max];
  const labelEvery = Math.ceil(points.length / 8);
  const total = points.reduce((s, p) => s + p.value, 0);

  return (
    <figure className="rounded-2xl border border-gray-200 bg-white p-5">
      <figcaption className="mb-3 flex items-baseline justify-between">
        <span className="font-heading text-[11px] uppercase tracking-widest text-gray-600">{title}</span>
        <span className="font-body text-xs text-gray-500">
          {total.toLocaleString()} {unit} total
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full" role="img" aria-label={`${title}, ${total} ${unit}`}>
        {ticks.map((t) => {
          const y = PAD.top + plotH - (t / max) * plotH;
          return (
            <g key={t}>
              <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y} y2={y} stroke="#eef0f2" strokeWidth={1} />
              <text x={PAD.left - 6} y={y + 3} textAnchor="end" className="fill-gray-400" fontSize={10}>
                {Number.isInteger(t) ? t : t.toFixed(1)}
              </text>
            </g>
          );
        })}
        {points.map((p, i) => {
          const x = PAD.left + i * slot + gap / 2;
          const h = (p.value / max) * plotH;
          const y = PAD.top + plotH - h;
          const r = Math.min(4, barW / 2, h);
          return (
            <g key={p.day} className="group">
              <title>{`${p.day}: ${p.value.toLocaleString()} ${unit}`}</title>
              {/* hit target larger than the mark */}
              <rect x={PAD.left + i * slot} y={PAD.top} width={slot} height={plotH} fill="transparent" />
              {h > 0 && (
                <path
                  d={`M${x},${PAD.top + plotH} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${PAD.top + plotH} Z`}
                  className="fill-[#efa522] group-hover:fill-[#c47d0a]"
                />
              )}
              {i % labelEvery === 0 && (
                <text x={x + barW / 2} y={HEIGHT - 6} textAnchor="middle" className="fill-gray-400" fontSize={10}>
                  {shortDay(p.day)}
                </text>
              )}
            </g>
          );
        })}
        <line x1={PAD.left} x2={WIDTH - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="#d1d5db" strokeWidth={1} />
      </svg>
    </figure>
  );
}
