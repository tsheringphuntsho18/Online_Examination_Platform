// Two small single-series charts (one sequential hue, no legend needed — the title names the series).
// Every chart has a hover tooltip and a "table" alternative view for accessibility.
import { useState } from 'react';
import { BarChart3, Table2 } from 'lucide-react';

function ViewToggle({ table, setTable }) {
  return (
    <button className="btn ghost sm" type="button" onClick={() => setTable(!table)} aria-pressed={table}>
      {table ? <BarChart3 aria-hidden /> : <Table2 aria-hidden />}
      {table ? 'Chart' : 'Table'}
    </button>
  );
}

/**
 * Vertical column chart. data = [{ label, value, hint? }]. Bars are anchored to the baseline with
 * 4px rounded data-ends, 2px gaps between bars, recessive grid, and a per-bar hover tooltip.
 */
export function ColumnChart({ data, height = 200, valueLabel = 'Count', xLabel, formatValue = (v) => v }) {
  const [hover, setHover] = useState(null);
  const [table, setTable] = useState(false);
  const W = 600;
  const pad = { t: 10, r: 8, b: 26, l: 30 };
  const innerW = W - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const max = Math.max(1, ...data.map((d) => d.value));
  const nice = max <= 5 ? max : Math.ceil(max / 5) * 5;
  const ticks = Array.from({ length: Math.min(nice, 5) + 1 }, (_, i) => Math.round((nice / Math.min(nice, 5)) * i));
  const slot = innerW / data.length;
  const barW = Math.max(4, slot - 2); // 2px surface gap between adjacent bars
  const y = (v) => pad.t + innerH - (v / nice) * innerH;

  return (
    <div className="stack tight">
      <div className="row between">
        <span className="xs muted">{xLabel}</span>
        <ViewToggle table={table} setTable={setTable} />
      </div>
      {table ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{xLabel || 'Bucket'}</th>
                <th className="num">{valueLabel}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.label}>
                  <td>{d.label}</td>
                  <td className="num">{formatValue(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`${valueLabel} by ${xLabel || 'bucket'}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line className="grid-line" x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
                <text className="axis-label" x={pad.l - 6} y={y(t) + 4} textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = pad.l + i * slot + 1;
              const h = Math.max(0, pad.t + innerH - y(d.value));
              const r = Math.min(4, barW / 2, h);
              const top = y(d.value);
              const base = pad.t + innerH;
              // rounded top corners only; square at the baseline
              const path = h > 0 ? `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z` : '';
              return (
                <g key={d.label}>
                  {path && <path className={`bar ${hover !== null && hover !== i ? 'dim' : ''}`} d={path} />}
                  <text className="axis-label" x={x + barW / 2} y={height - 8} textAnchor="middle">
                    {d.label}
                  </text>
                  {/* hit target bigger than the mark: the whole column slot */}
                  <rect className="hit" x={pad.l + i * slot} y={pad.t} width={slot} height={innerH} onMouseEnter={() => setHover(i)} />
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div className="chart-tip" style={{ left: `${((pad.l + hover * slot + slot / 2) / W) * 100}%`, top: `${(y(data[hover].value) / height) * 100}%` }}>
              {data[hover].hint || data[hover].label}: <strong>{formatValue(data[hover].value)}</strong> {valueLabel.toLowerCase()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Horizontal bar list (labels can be long, e.g. question texts). Values are directly labeled
 * in text color; bars use the single chart hue. data = [{ key, label, value, max?, hint? }].
 */
export function BarList({ data, max = 100, format = (v) => `${Math.round(v)}%`, valueLabel = 'Value' }) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState(null);
  return (
    <div className="stack tight">
      <div className="row between">
        <span className="xs muted">{valueLabel}</span>
        <ViewToggle table={table} setTable={setTable} />
      </div>
      {table ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">{valueLabel}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.key}>
                  <td>{d.label}</td>
                  <td className="num">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="barlist" onMouseLeave={() => setHover(null)}>
          {data.map((d) => (
            <div
              key={d.key}
              className="barlist-row"
              onMouseEnter={() => setHover(d.key)}
              title={d.hint ? `${d.label} — ${d.hint}` : d.label}
              style={{ opacity: hover && hover !== d.key ? 0.55 : 1 }}
            >
              <span className="truncate">{d.label}</span>
              <div className="track" aria-hidden>
                <div className="fill" style={{ width: `${Math.max(0, Math.min(100, (d.value / (d.max ?? max)) * 100))}%` }} />
              </div>
              <span className="val">{format(d.value)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
