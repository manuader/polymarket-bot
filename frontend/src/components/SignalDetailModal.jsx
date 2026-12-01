import { useState, useEffect } from "react";

function scoreColor(score) {
  if (score >= 8) return "text-red-400";
  if (score >= 6) return "text-orange-400";
  if (score >= 4) return "text-yellow-400";
  return "text-emerald-400";
}

function scoreBg(score) {
  if (score >= 8) return "bg-red-500/10 border-red-500/30";
  if (score >= 6) return "bg-orange-500/10 border-orange-500/30";
  if (score >= 4) return "bg-yellow-500/10 border-yellow-500/30";
  return "bg-emerald-500/10 border-emerald-500/30";
}

function recBadge(rec) {
  const map = {
    STRONG_BUY: "bg-emerald-500/20 text-emerald-400",
    BUY: "bg-blue-500/20 text-blue-400",
    HOLD: "bg-gray-500/20 text-gray-400",
    SKIP: "bg-red-500/20 text-red-400",
  };
  return map[rec] || map.HOLD;
}

function statusBadge(status) {
  const map = {
    active: "bg-blue-500/20 text-blue-400",
    resolved_win: "bg-emerald-500/20 text-emerald-400",
    resolved_loss: "bg-red-500/20 text-red-400",
    expired: "bg-gray-500/20 text-gray-400",
  };
  return map[status] || map.active;
}

function ConfidenceBar({ value }) {
  const pct = Math.round((value || 0) * 100);
  return (
    <div className="flex items-center gap-2 mt-1">
      <div className="flex-1 h-1.5 bg-gray-800 rounded-full overflow-hidden">
        <div
          className="h-full bg-purple-500 rounded-full transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs text-gray-500 w-8 text-right">{pct}%</span>
    </div>
  );
}

export default function SignalDetailModal({ signalId, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState(null);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, []);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/signals/${signalId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setData(await res.json());
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [signalId]);

  useEffect(() => {
    function onKey(e) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleRetry() {
    setRetrying(true);
    setRetryError(null);
    try {
      const res = await fetch("/api/signals/retry-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signal_id: signalId }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.detail || `HTTP ${res.status}`);
      }
      // Reload
      const res2 = await fetch(`/api/signals/${signalId}`);
      if (res2.ok) setData(await res2.json());
    } catch (err) {
      setRetryError(err.message);
    } finally {
      setRetrying(false);
    }
  }

  const s = data;
  const m = s?.market;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center overflow-y-auto py-8 px-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-gray-900 border border-gray-800 rounded-xl w-full max-w-4xl shadow-2xl">
        {/* Loading / Error */}
        {loading && (
          <div className="p-12 text-center text-gray-500">Loading signal...</div>
        )}
        {error && (
          <div className="p-12 text-center text-red-400">Error: {error}</div>
        )}

        {s && !loading && (
          <>
            {/* Header */}
            <div className="flex items-start justify-between p-5 border-b border-gray-800">
              <div className="flex-1 min-w-0">
                <h2 className="text-lg font-bold text-gray-100 leading-tight">
                  {m?.question || s.market_id}
                </h2>
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  {m?.category && (
                    <span className="px-2 py-0.5 rounded text-xs bg-gray-800 text-gray-400">{m.category}</span>
                  )}
                  <span className={`px-2 py-0.5 rounded text-xs ${statusBadge(s.status)}`}>{s.status}</span>
                  {s.recommendation && (
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${recBadge(s.recommendation)}`}>
                      {s.recommendation}
                    </span>
                  )}
                  <span className={`text-sm font-medium ${s.direction === "YES" ? "text-emerald-400" : "text-red-400"}`}>
                    {s.direction}
                  </span>
                </div>
              </div>
              <button
                onClick={onClose}
                className="ml-4 p-1 text-gray-500 hover:text-gray-300 text-xl leading-none"
              >
                &times;
              </button>
            </div>

            {/* Dual Score Panel */}
            <div className="grid grid-cols-2 gap-4 p-5 border-b border-gray-800">
              <div className={`rounded-lg border p-4 ${scoreBg(s.insider_score)}`}>
                <div className="text-xs uppercase text-gray-500 font-medium mb-1">Insider Trading</div>
                <div className={`text-3xl font-bold ${scoreColor(s.insider_score)}`}>
                  {s.insider_score != null ? `${s.insider_score}/10` : "N/A"}
                </div>
                {s.insider_confidence != null && <ConfidenceBar value={s.insider_confidence} />}
              </div>
              <div className={`rounded-lg border p-4 ${scoreBg(s.profitability_score)}`}>
                <div className="text-xs uppercase text-gray-500 font-medium mb-1">Profitability</div>
                <div className={`text-3xl font-bold ${scoreColor(s.profitability_score)}`}>
                  {s.profitability_score != null ? `${s.profitability_score}/10` : "N/A"}
                </div>
                {s.profitability_confidence != null && <ConfidenceBar value={s.profitability_confidence} />}
              </div>
            </div>

            {/* Composite Score + Market Info */}
            <div className="grid grid-cols-2 gap-4 p-5 border-b border-gray-800 text-xs">
              <div>
                <div className="text-gray-500 uppercase font-medium mb-2">Market Info</div>
                <div className="space-y-1 text-gray-300">
                  {m?.end_date && <div>Resolution: <span className="text-gray-100">{new Date(m.end_date).toLocaleDateString()}</span></div>}
                  {s.time_to_resolution && <div>Time left: <span className="text-gray-100">{s.time_to_resolution}</span></div>}
                  {m?.outcome_prices && (
                    <div>Price: <span className="text-emerald-400">YES {(m.outcome_prices[0] * 100).toFixed(1)}%</span> / <span className="text-red-400">NO {(m.outcome_prices[1] * 100).toFixed(1)}%</span></div>
                  )}
                  {m?.volume != null && <div>Volume: <span className="text-gray-100">${m.volume?.toLocaleString()}</span></div>}
                  {m?.liquidity != null && <div>Liquidity: <span className="text-gray-100">${m.liquidity?.toLocaleString()}</span></div>}
                </div>
              </div>
              <div>
                <div className="text-gray-500 uppercase font-medium mb-2">Signal Info</div>
                <div className="space-y-1 text-gray-300">
                  <div>Composite Score: <span className={`font-bold ${scoreColor(s.score)}`}>{s.score}/10</span></div>
                  <div>Suspicious Volume: <span className="text-gray-100">${s.total_suspicious_volume?.toLocaleString()}</span></div>
                  {s.market_price_at_detection && <div>Price at Detection: <span className="text-gray-100">{(s.market_price_at_detection * 100).toFixed(1)}%</span></div>}
                  <div>Detected: <span className="text-gray-100">{s.detected_at ? new Date(s.detected_at).toLocaleString() : "N/A"}</span></div>
                </div>
              </div>
            </div>

            {/* Trigger Trades */}
            {s.trades && s.trades.length > 0 && (
              <div className="p-5 border-b border-gray-800">
                <div className="text-xs text-gray-500 uppercase font-medium mb-2">Trigger Trades</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-gray-500 border-b border-gray-800">
                        <th className="pb-1 pr-3">Time</th>
                        <th className="pb-1 pr-3">Side</th>
                        <th className="pb-1 pr-3">Direction</th>
                        <th className="pb-1 pr-3">Price</th>
                        <th className="pb-1 pr-3">Size</th>
                        <th className="pb-1 pr-3">USD</th>
                        <th className="pb-1">Wallet</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.trades.map((t) => (
                        <tr key={t.id} className="border-b border-gray-800/50">
                          <td className="py-1 pr-3 text-gray-500">{t.timestamp ? new Date(t.timestamp).toLocaleString() : ""}</td>
                          <td className={`py-1 pr-3 font-medium ${t.side === "BUY" ? "text-emerald-400" : "text-red-400"}`}>{t.side}</td>
                          <td className={`py-1 pr-3 ${t.outcome === "YES" ? "text-emerald-400" : "text-red-400"}`}>{t.outcome}</td>
                          <td className="py-1 pr-3 text-gray-300 tabular-nums">{t.price?.toFixed(3)}</td>
                          <td className="py-1 pr-3 text-gray-400 tabular-nums">{t.size?.toFixed(0)}</td>
                          <td className="py-1 pr-3 text-gray-200 font-medium tabular-nums">${t.usd_value?.toLocaleString()}</td>
                          <td className="py-1 text-gray-500 font-mono text-[10px]">{t.taker_address?.slice(0, 12)}...</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Wallets */}
            {s.wallets && s.wallets.length > 0 && (
              <div className="p-5 border-b border-gray-800">
                <div className="text-xs text-gray-500 uppercase font-medium mb-2">Wallet Profiles</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {s.wallets.map((w) => (
                    <div key={w.address} className="bg-gray-800/50 rounded-lg p-3 text-xs">
                      <div className="font-mono text-gray-400 text-[10px] mb-1">{w.address?.slice(0, 16)}...</div>
                      {w.total_trades != null ? (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-gray-300">
                          <div>Age: <span className="text-gray-100">{w.first_seen ? `${Math.floor((Date.now() - new Date(w.first_seen).getTime()) / 86400000)}d` : "?"}</span></div>
                          <div>Trades: <span className="text-gray-100">{w.total_trades}</span></div>
                          <div>Volume: <span className="text-gray-100">${w.total_volume?.toLocaleString()}</span></div>
                          <div>Win Rate: <span className="text-gray-100">{w.win_rate != null ? `${(w.win_rate * 100).toFixed(0)}%` : "N/A"}</span></div>
                          <div>Markets: <span className="text-gray-100">{w.markets_traded}</span></div>
                          <div>Avg Size: <span className="text-gray-100">${w.avg_trade_size?.toLocaleString()}</span></div>
                        </div>
                      ) : (
                        <div className="text-gray-500">No profile data</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Rules Triggered */}
            {s.rules_triggered && s.rules_triggered.length > 0 && (
              <div className="p-5 border-b border-gray-800">
                <div className="text-xs text-gray-500 uppercase font-medium mb-2">Rules Triggered</div>
                <div className="flex flex-wrap gap-2">
                  {s.rules_triggered.map((r) => (
                    <span key={r} className="px-2 py-1 rounded bg-yellow-500/10 border border-yellow-500/30 text-yellow-400 text-xs font-mono">
                      {r}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* AI Investigation Report */}
            <div className="p-5">
              <div className="text-xs text-gray-500 uppercase font-medium mb-2">AI Investigation Report</div>
              {!s.analysis && !s.key_findings?.length && s.insider_score == null ? (
                <div className="bg-gray-800/50 rounded-lg p-4">
                  <div className="text-gray-500 text-sm mb-3">AI analysis not available for this signal.</div>
                  <button
                    onClick={handleRetry}
                    disabled={retrying}
                    className="px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-700 disabled:text-gray-500 text-white rounded text-sm font-medium transition-colors"
                  >
                    {retrying ? "Running AI..." : "Run AI Analysis"}
                  </button>
                  {retryError && <div className="mt-2 text-red-400 text-xs">{retryError}</div>}
                </div>
              ) : (
                <div className="space-y-3">
                  {s.key_findings && s.key_findings.length > 0 && (
                    <div>
                      <div className="text-[10px] uppercase text-gray-500 mb-1">Key Findings</div>
                      <ul className="list-disc list-inside text-gray-300 text-xs space-y-0.5">
                        {s.key_findings.map((f, i) => <li key={i}>{f}</li>)}
                      </ul>
                    </div>
                  )}
                  {s.web_context && (
                    <div className="text-yellow-400 text-xs">{s.web_context}</div>
                  )}
                  {s.analysis && (
                    <div className="text-gray-300 text-xs whitespace-pre-wrap leading-relaxed bg-gray-800/30 rounded-lg p-3 border border-gray-800">
                      {s.analysis}
                    </div>
                  )}
                  <div className="flex items-center gap-3 pt-1">
                    <button
                      onClick={handleRetry}
                      disabled={retrying}
                      className="px-3 py-1 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-700 disabled:text-gray-500 text-white rounded text-xs font-medium transition-colors"
                    >
                      {retrying ? "Re-running..." : "Re-run AI Analysis"}
                    </button>
                    {retryError && <span className="text-red-400 text-xs">{retryError}</span>}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
