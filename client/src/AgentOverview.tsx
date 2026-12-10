import { useEffect, useRef, useState } from "react";
import "./AgentOverview.css";

type Finding = {
  severity: "Blocker" | "Warning" | "Info";
  engine: string;
  confidence: string;
  title: string;
  description?: string;
  patch?: string;
  evidence: { source: string; before?: string; quote: string; after?: string };
};

const findings: Finding[] = [
  {
    severity: "Blocker", engine: "LLM", confidence: "0.88 · page 1",
    title: "Torque is recorded for every application, but the field holds one number",
    description: "With 20 to 60 applications, the form needs a repeating group or table to record each measurement.",
    evidence: {
      source: "Source page 1",
      before: "The test consists of 20, 40 or 60 braking applications.",
      quote: "Torque and peak disc temperature shall be recorded for every application.",
      after: "Wet evaluation is optional. If requested, water is delivered by spray or drip.",
    },
  },
  {
    severity: "Warning", engine: "LLM", confidence: "0.91 · page 1",
    title: "Two assemblies are tested, but there is one serial number field",
    description: "Add a second serial number field.",
    patch: "addField assemblySerialNumber2 (text, required)",
    evidence: { source: "Source page 1", quote: "Test two brake assemblies and record the serial number of each assembly." },
  },
  {
    severity: "Info", engine: "Rule engine", confidence: "1.00",
    title: "Field ID axleposition may be missing camelCase",
    patch: "renameFieldId axleposition to axlePosition",
    evidence: { source: "Extracted form", quote: "axleposition", after: "The rule engine flagged this field ID for review." },
  },
  {
    severity: "Info", engine: "LLM", confidence: "0.52 · needs human judgment",
    title: "Spray has a duration, but drip has no parameter",
    description: "The requirements leave the drip rate unspecified.",
    evidence: { source: "Source page 1", before: "Wet evaluation is optional.", quote: "If requested, water is delivered by spray or drip." },
  },
];

const stages = [
  ["Load context", "0.1s"],
  ["Rule audit", "0.2s"],
  ["Requirements", "cached"],
  ["Map to fields", "4.8s"],
  ["LLM audit", "6.1s"],
  ["Verify evidence", "0.1s"],
];

type Decision = "Accepted" | "Rejected" | "Dismissed" | "Noted for later" | "Applied in preview";

export default function AgentOverview() {
  const [selected, setSelected] = useState(0);
  const [completedStages, setCompletedStages] = useState(stages.length);
  const [decisions, setDecisions] = useState<Partial<Record<number, Decision>>>({});
  const [patches, setPatches] = useState<Partial<Record<number, string>>>({});
  const [editing, setEditing] = useState(false);
  const [patchText, setPatchText] = useState("");
  const evidencePanel = useRef<HTMLElement>(null);
  const running = completedStages < stages.length;

  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => setCompletedStages(completedStages + 1), 230);
    return () => window.clearTimeout(timer);
  }, [completedStages, running]);

  const accepted = Object.values(decisions).filter((decision) => decision === "Accepted").length;
  const applied = Object.values(decisions).filter((decision) => decision === "Applied in preview").length;
  const pending = findings.length - Object.keys(decisions).length;
  const evidence = findings[selected].evidence;

  function runCheck() {
    setCompletedStages(0);
    setSelected(0);
    setDecisions({});
    setPatches({});
    setEditing(false);
  }

  function decide(index: number, decision: Decision) {
    setSelected(index);
    setEditing(false);
    setDecisions({ ...decisions, [index]: decision });
  }

  function undo(index: number) {
    const next = { ...decisions };
    delete next[index];
    setDecisions(next);
  }

  function applyPreview() {
    const next = { ...decisions };
    findings.forEach((_, index) => {
      if (next[index] === "Accepted") next[index] = "Applied in preview";
    });
    setDecisions(next);
  }

  return (
    <main className="agent-overview">
      <header className="agent-overview-header">
        <div>
          <h1>Check this form against its source</h1>
          <p>Review proposed changes alongside the requirements that support them.</p>
        </div>
        <div className="agent-overview-controls">
          <span className="agent-source">Brake assembly evaluation request <small>Demo data</small></span>
          <button type="button" className="agent-primary" onClick={runCheck} disabled={running}>
            {running ? "Running check…" : "Run agent check"}
          </button>
        </div>
      </header>

      <div className="agent-overview-grid">
        <aside className="agent-stack" aria-label="Run summary">
          <section className="agent-card">
            <h2>Run progress</h2>
            <ol className="agent-steps" aria-label="Check stages">
              {stages.map(([label, duration], index) => (
                <li key={label} data-state={index < completedStages ? "done" : index === completedStages ? "current" : "pending"}>
                  {label}<span>{index < completedStages ? duration : index === completedStages ? "Running" : "Pending"}</span>
                </li>
              ))}
              <li data-state={running ? "pending" : pending ? "current" : "done"} role="status">
                {running ? "Review pending" : pending ? "Waiting for you" : "Review complete"}
              </li>
            </ol>
          </section>
          <section className="agent-card">
            <h2>Coverage</h2>
            {running ? <p>Calculating coverage…</p> : (
              <>
                <strong className="agent-coverage">8 / 11</strong>
                <p>requirements fully covered</p>
                <div className="agent-coverage-details">
                  3 partial, 0 missing<br />
                  1 finding dropped by the evidence check<br />
                  9.4k tokens, about $0.002
                </div>
              </>
            )}
          </section>
        </aside>

        <section className="agent-stack" aria-label="Review decisions" aria-busy={running}>
          <div className="agent-decision-heading">
            <h2>{running ? "Checking requirements…" : `${findings.length} decisions`}</h2>
            {!running && <span>Sorted by severity</span>}
          </div>
          {!running && findings.map((finding, index) => {
            const decision = decisions[index];
            const isEditing = selected === index && editing;
            const patch = patches[index] ?? finding.patch;

            return (
              <article className={selected === index ? "agent-card agent-selected" : "agent-card"} key={finding.title}>
                <div className="agent-finding-meta">
                  <span className={`agent-pill agent-${finding.severity.toLowerCase()}`}>{finding.severity}</span>
                  <span className="agent-pill">{finding.engine}</span>
                  <small>confidence {finding.confidence}</small>
                </div>
                <h3>{finding.title}</h3>
                {finding.description && <p>{finding.description}</p>}
                {patch && (
                  isEditing ? (
                    <label className="agent-edit">
                      Proposed patch
                      <textarea value={patchText} onChange={(event) => setPatchText(event.target.value)} />
                    </label>
                  ) : <code className="agent-patch">{patch}</code>
                )}
                <div className="agent-actions">
                  {decision ? (
                    <>
                      <strong role="status">{decision}</strong>
                      {decision !== "Applied in preview" && <button type="button" onClick={() => undo(index)}>Undo</button>}
                    </>
                  ) : isEditing ? (
                    <>
                      <button type="button" className="agent-primary" disabled={!patchText.trim()} onClick={() => {
                        setPatches({ ...patches, [index]: patchText.trim() });
                        setEditing(false);
                      }}>Save patch</button>
                      <button type="button" onClick={() => setEditing(false)}>Cancel</button>
                    </>
                  ) : patch ? (
                    <>
                      <button type="button" className="agent-primary" onClick={() => decide(index, "Accepted")}>Accept</button>
                      <button type="button" onClick={() => decide(index, "Rejected")}>Reject</button>
                      {finding.severity === "Warning" && <button type="button" onClick={() => {
                        setSelected(index);
                        setPatchText(patch);
                        setEditing(true);
                      }}>Edit patch</button>}
                    </>
                  ) : (
                    <>
                      <button type="button" onClick={() => decide(index, "Dismissed")}>Dismiss</button>
                      {finding.severity === "Blocker" && <button type="button" onClick={() => decide(index, "Noted for later")}>Note for later</button>}
                    </>
                  )}
                  {!isEditing && <button type="button" className="agent-evidence-button" aria-pressed={selected === index} onClick={() => {
                    if (index !== selected) setEditing(false);
                    setSelected(index);
                    evidencePanel.current?.scrollIntoView({ block: "nearest" });
                  }}>Evidence</button>}
                </div>
              </article>
            );
          })}
        </section>

        <aside className="agent-stack" aria-label="Evidence and draft changes">
          <section className="agent-card" aria-live="polite" ref={evidencePanel}>
            <h2>Evidence</h2>
            {running ? <p>Verifying evidence…</p> : (
              <>
                <p className="agent-evidence-source">Decision {selected + 1} · {evidence.source}</p>
                <blockquote>{evidence.before} <mark>{evidence.quote}</mark> {evidence.after}</blockquote>
              </>
            )}
          </section>
          <section className="agent-card">
            <h2>Draft changes</h2>
            <p role="status">{accepted} accepted · {applied} applied in preview</p>
            <p>Changes apply to this demo preview only.</p>
            {applied > 0 && (
              <ul className="agent-applied">
                {findings.map((finding, index) => decisions[index] === "Applied in preview" && (
                  <li key={finding.title}><code>{patches[index] ?? finding.patch}</code></li>
                ))}
              </ul>
            )}
            <button type="button" className="agent-primary agent-apply" disabled={accepted === 0 || running} onClick={applyPreview}>
              Apply to draft
            </button>
          </section>
        </aside>
      </div>
    </main>
  );
}
