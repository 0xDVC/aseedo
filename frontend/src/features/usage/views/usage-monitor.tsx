import { agentTokenTotal } from "../../../shared/cost/parse-cost-summary";
import type { CostSummary } from "../../../shared/cost/types";
import { formatAudioSeconds, formatTokenCount, formatUsd } from "../../../shared/cost/format";

export interface UsageMonitorProps {
  readonly summary: CostSummary;
  readonly agentStatus: "idle" | "thinking" | string;
  readonly collapsed?: boolean;
  readonly onToggleCollapsed?: () => void;
}

function TokenRow({ label, value }: { readonly label: string; readonly value: number }) {
  if (value <= 0) return null;
  return (
    <div className="usage-monitor-row">
      <span className="usage-monitor-k">{label}</span>
      <span className="usage-monitor-v">{formatTokenCount(value)}</span>
    </div>
  );
}

export function UsageMonitor({ summary, agentStatus, collapsed, onToggleCollapsed }: UsageMonitorProps) {
  const agent = summary.agent;
  const xcr = summary.transcription;
  const pipe = summary.pipeline;
  const tok = agent.tokens;
  const agentTotal = agentTokenTotal(tok);
  const hasAgent = agentTotal > 0 || agent.provider !== "" || agent.model !== "" || pipe.agentTurns > 0;
  const hasXcr = xcr.seconds > 0 || xcr.provider !== "";
  const sessionTotalUsd = (agent.priced ? agent.cost : 0) + (xcr.priced ? xcr.cost : 0);
  const showUsd = agent.priced || xcr.priced;

  return (
    <aside
      className={`usage-monitor${agentStatus === "thinking" ? " usage-monitor--active" : ""}${
        collapsed ? " usage-monitor--collapsed" : ""
      }`}
      aria-label="Session usage"
    >
      <div className="usage-monitor-head">
        <h2 className="usage-monitor-title">Usage</h2>
        {onToggleCollapsed ? (
          <button
            type="button"
            className="usage-monitor-toggle"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand usage panel" : "Collapse usage panel"}
          >
            {collapsed ? "+" : "−"}
          </button>
        ) : null}
      </div>

      {!collapsed ? (
        <div className="usage-monitor-body">
          <section className="usage-monitor-section">
            <h3 className="usage-monitor-section-title">Agent</h3>
            {hasAgent ? (
              <>
                {(agent.provider || agent.model) && (
                  <p className="usage-monitor-meta">
                    {[agent.provider, agent.model].filter(Boolean).join(" · ")}
                  </p>
                )}
                {pipe.agentTurns > 0 ? (
                  <div className="usage-monitor-row">
                    <span className="usage-monitor-k">Turns</span>
                    <span className="usage-monitor-v">{pipe.agentTurns}</span>
                  </div>
                ) : null}
                <TokenRow label="In" value={tok.input} />
                <TokenRow label="Cached" value={tok.cached} />
                <TokenRow label="Out" value={tok.output} />
                <TokenRow label="Reasoning" value={tok.reasoning} />
                <div className="usage-monitor-row usage-monitor-row--total">
                  <span className="usage-monitor-k">Total</span>
                  <span className="usage-monitor-v">{formatTokenCount(agentTotal)}</span>
                </div>
                {agent.priced ? (
                  <p className="usage-monitor-priced">{formatUsd(agent.cost)}</p>
                ) : null}
              </>
            ) : (
              <p className="usage-monitor-empty">No agent turns yet</p>
            )}
          </section>

          {pipe.sttCommits > 0 ? (
            <section className="usage-monitor-section">
              <h3 className="usage-monitor-section-title">Transcript pipeline</h3>
              <div className="usage-monitor-row">
                <span className="usage-monitor-k">STT commits</span>
                <span className="usage-monitor-v">{pipe.sttCommits}</span>
              </div>
              <div className="usage-monitor-row">
                <span className="usage-monitor-k">Skipped (noise filter)</span>
                <span className="usage-monitor-v">{pipe.skippedTrivial}</span>
              </div>
              <p className="usage-monitor-empty">
                Agent runs after a short debounce once a phrase passes the filter; skipped lines never hit the LLM.
              </p>
            </section>
          ) : null}

          <section className="usage-monitor-section">
            <h3 className="usage-monitor-section-title">Speech-to-text</h3>
            {hasXcr ? (
              <>
                {(xcr.provider || xcr.model) && (
                  <p className="usage-monitor-meta">
                    {[xcr.provider, xcr.model].filter(Boolean).join(" · ")}
                    {xcr.reason === "local" ? (
                      <span className="usage-monitor-badge">local</span>
                    ) : null}
                  </p>
                )}
                <div className="usage-monitor-row">
                  <span className="usage-monitor-k">Audio</span>
                  <span className="usage-monitor-v">{formatAudioSeconds(xcr.seconds)}</span>
                </div>
                {xcr.priced ? <p className="usage-monitor-priced">{formatUsd(xcr.cost)}</p> : null}
              </>
            ) : (
              <p className="usage-monitor-empty">
                {xcr.reason === "idle" ? "Not listening" : "No audio metered"}
              </p>
            )}
          </section>

          <footer className="usage-monitor-foot">
            {showUsd ? (
              <span className="usage-monitor-foot-total">Est. {formatUsd(sessionTotalUsd)}</span>
            ) : (
              <span className="usage-monitor-foot-hint">Token meter · pricing TBD</span>
            )}
          </footer>
        </div>
      ) : (
        <p className="usage-monitor-collapsed-stat" aria-hidden={!collapsed}>
          {formatTokenCount(agentTotal)} tok
          {pipe.agentTurns > 0 ? ` · ${pipe.agentTurns} turns` : ""}
          {hasXcr ? ` · ${formatAudioSeconds(xcr.seconds)}` : ""}
        </p>
      )}
    </aside>
  );
}
