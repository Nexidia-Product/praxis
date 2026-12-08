"use client";

/**
 * My Tasks "Export / Import" controls.
 *
 *   Export — downloads every task assigned to the user as Markdown.
 *   Import — picks an edited .md file, shows a PREVIEW (what changes per
 *            task, what is ignored, what is rejected and why), and only
 *            writes after the user confirms. Format: lib/tasks/markdown.ts.
 */

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface PlanChange {
  field: string;
  from: string;
  to: string;
}
interface PlanRow {
  taskId: string;
  taskName: string;
  status: "update" | "unchanged" | "rejected";
  changes: PlanChange[];
  newComment: string | null;
  newFindings: string[];
  ignored: string[];
  errors: string[];
  applied?: boolean;
  applyError?: string;
}
interface Result {
  dryRun: boolean;
  plans: PlanRow[];
  fileErrors: string[];
  counts: { update: number; unchanged: number; rejected: number };
  appliedCount: number;
  failedCount: number;
}

const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function MarkdownTransfer({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post(apply: boolean, md: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/tasks/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markdown: md, apply }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: Result;
        error?: string;
      };
      if (!res.ok || !data.result) {
        setError(data.error ?? "The import failed.");
        return;
      }
      setResult(data.result);
      if (apply) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setResult(null);
    setError(null);
    if (file.size > 2 * 1024 * 1024) {
      setError("That file is too large (limit 2 MB).");
      return;
    }
    const text = await file.text();
    setMarkdown(text);
    setFileName(file.name);
    await post(false, text);
  }

  function reset() {
    setMarkdown(null);
    setResult(null);
    setError(null);
    setFileName("");
  }

  const applied = result !== null && !result.dryRun;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <a
          href="/api/tasks/export"
          download
          className="pol-btn pol-btn-secondary pol-btn-sm"
          title="Download all tasks assigned to you as a Markdown file"
        >
          Export tasks (.md)
        </a>
        {canEdit ? (
          <>
            <button
              type="button"
              className="pol-btn pol-btn-secondary pol-btn-sm"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              title="Upload an edited export to apply your changes"
            >
              Import tasks (.md)
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".md,text/markdown,text/plain"
              className="hidden"
              onChange={onFile}
            />
          </>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="pol-notice pol-notice-err">
          <span aria-hidden="true">!</span>
          <span>{error}</span>
        </div>
      ) : null}

      {result ? (
        <div className="pol-card pol-card-pad space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold">
              {applied ? "Import finished" : "Import preview"}
              {fileName ? ` — ${fileName}` : ""}
            </div>
            <div className="text-xs text-gray-600">
              {applied
                ? `${result.appliedCount} updated · ${result.failedCount} failed · ${result.counts.unchanged} unchanged · ${result.counts.rejected} rejected`
                : `${result.counts.update} to update · ${result.counts.unchanged} unchanged · ${result.counts.rejected} rejected`}
            </div>
          </div>

          {result.fileErrors.map((m) => (
            <div key={m} className="pol-notice pol-notice-err">
              <span aria-hidden="true">!</span>
              <span>{m}</span>
            </div>
          ))}

          <ul className="space-y-2">
            {result.plans
              .filter((p) => p.status !== "unchanged" || p.ignored.length > 0)
              .map((p) => (
                <li
                  key={p.taskId}
                  className="rounded border border-gray-200 p-2 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{p.taskId}</span>
                    <span className="font-medium">{p.taskName}</span>
                    <span
                      className={
                        p.status === "rejected" || p.applyError
                          ? "text-red-700"
                          : p.applied
                            ? "text-emerald-700"
                            : "text-gray-600"
                      }
                    >
                      {p.status === "rejected"
                        ? "Rejected"
                        : p.applyError
                          ? "Failed"
                          : p.applied
                            ? "Updated"
                            : p.status === "update"
                              ? "Will update"
                              : "No other changes"}
                    </span>
                  </div>
                  {p.errors.map((m) => (
                    <div key={m} className="text-xs text-red-700">
                      ✗ {m}
                    </div>
                  ))}
                  {p.applyError ? (
                    <div className="text-xs text-red-700">✗ {p.applyError}</div>
                  ) : null}
                  {p.ignored.map((m) => (
                    <div key={m} className="text-xs text-amber-700">
                      ⚠ {m}
                    </div>
                  ))}
                  {p.changes.map((c) => (
                    <div key={c.field} className="text-xs text-gray-700">
                      <span className="font-medium">{c.field}:</span>{" "}
                      {clip(c.from)} → {clip(c.to)}
                    </div>
                  ))}
                  {p.newComment ? (
                    <div className="text-xs text-gray-700">
                      <span className="font-medium">New comment:</span>{" "}
                      {clip(p.newComment)}
                    </div>
                  ) : null}
                  {p.newFindings.map((f, i) => (
                    <div key={i} className="text-xs text-gray-700">
                      <span className="font-medium">New key finding:</span>{" "}
                      {clip(f)}
                    </div>
                  ))}
                </li>
              ))}
          </ul>

          <div className="flex gap-2">
            {!applied && result.counts.update > 0 && markdown ? (
              <button
                type="button"
                className="pol-btn pol-btn-primary pol-btn-sm"
                disabled={busy}
                onClick={() => post(true, markdown)}
              >
                {busy
                  ? "Applying…"
                  : `Apply ${result.counts.update} change${result.counts.update === 1 ? "" : "s"}`}
              </button>
            ) : null}
            <button
              type="button"
              className="pol-btn pol-btn-ghost pol-btn-sm"
              disabled={busy}
              onClick={reset}
            >
              {applied ? "Close" : "Cancel"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
