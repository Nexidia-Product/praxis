/**
 * My Tasks <-> Markdown (export + import use ONE format).
 *
 * `buildTasksMarkdown` writes it; `parseTasksMarkdown` reads it back. Both
 * live here so format drift is impossible to miss (the smoke script
 * `scripts/smoke-tasks-markdown.ts` round-trips the real serializer).
 * Pure: no I/O, no DB imports — safe for anything to import.
 *
 * Shape (one block per task):
 *
 *   ## 26-0001 — Task name
 *   - **Task ID:** 26-0001                 (immutable)
 *   - **Project ID:** 2026-024             (immutable)
 *   - **Project (read-only):** Name
 *   - **Responsible:** Pat Lee (u-123)     (immutable)
 *   - **Additional Assignees (read-only):** ...
 *   - **Task Name:** ...
 *   - **Status:** / **Priority:** / **Stage:** / **Due Date:** / **Estimate Hours:**
 *   - **Blocked:** Yes|No   **Blocker Type:** task|project|other|—
 *   - **Blocker Task:** / **Blocker Project:** / **Blocker Note:**
 *
 *   ### Description        free text, replaces the description if edited
 *   ### Comments           the current comment, replaces it if edited
 *   ### Add Comment        new text is APPENDED to the comment
 *   ### Key Findings       existing findings, read-only
 *   ### Add Key Findings   one `- ` bullet per NEW finding (indent continuation lines)
 *   ### Dependencies       `- <predecessor id> — FS|SS|FF|SF`, the full list
 *
 * Conventions shared with `lib/projects/markdown.ts`: `- **Label:** value`
 * field lines, "—" for an empty value, `_None recorded._`-style
 * placeholders for empty sections. Free-text lines that start with `#`
 * are escaped as `\#` so user text can never be mistaken for structure.
 */

import type { Project, Task, User } from "@/lib/db";

export const EXPORT_MARKER = "praxis-my-tasks-export v1";
export const EMPTY = "—";
const NONE = "_None recorded._";

/** Field labels, in export order. `immutable`/`readonly` drive import rules. */
export const FIELD_LABELS = {
  taskId: "Task ID",
  projectId: "Project ID",
  project: "Project (read-only)",
  responsible: "Responsible",
  additional: "Additional Assignees (read-only)",
  taskName: "Task Name",
  status: "Status",
  priority: "Priority",
  stage: "Stage",
  dueDate: "Due Date",
  estimate: "Estimate Hours",
  blocked: "Blocked",
  blockerType: "Blocker Type",
  blockerTask: "Blocker Task",
  blockerProject: "Blocker Project",
  blockerNote: "Blocker Note",
  updated: "Last Updated (read-only)",
} as const;
export type FieldKey = keyof typeof FIELD_LABELS;

const LABEL_TO_KEY = new Map<string, FieldKey>(
  (Object.entries(FIELD_LABELS) as [FieldKey, string][]).map(([k, v]) => [
    v.toLowerCase(),
    k,
  ]),
);

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export interface ExportContext {
  projects: Project[];
  users: User[];
  /** Every task (to name predecessors / blockers). */
  allTasks: Task[];
  exportedFor: string;
  /** `YYYY-MM-DD` */
  today: string;
}

function oneLine(v: string | null | undefined): string {
  const s = (v ?? "").replace(/\s+/g, " ").trim();
  return s || EMPTY;
}

/** Escape lines of free text that would otherwise read as headings. */
export function escapeFreeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => (/^\s*\\?#/.test(l) ? `\\${l}` : l))
    .join("\n");
}

export function unescapeFreeText(text: string): string {
  return text
    .split("\n")
    .map((l) => (/^\\#/.test(l) ? l.slice(1) : l))
    .join("\n");
}

function freeTextSection(title: string, text: string | null | undefined): string[] {
  const t = (text ?? "").trim();
  return ["", `### ${title}`, "", t ? escapeFreeText(t) : NONE];
}

/** Rough HTML -> text for READ-ONLY display of existing key findings. */
function htmlToText(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/tr|\/li|\/h[1-6]|\/blockquote)\s*\/?>/gi, "\n")
    .replace(/<\s*\/(td|th)\s*>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** `Name (user-id)` when the stored value resolves to a user, else the raw value. */
export function responsibleLabel(task: Task, users: User[]): string {
  const raw = task.responsible ?? "";
  if (!raw) return EMPTY;
  const u = users.find((x) => x.user_id === raw);
  return u ? `${u.name} (${u.user_id})` : raw;
}

export function buildTasksMarkdown(tasks: Task[], ctx: ExportContext): string {
  const projById = new Map(ctx.projects.map((p) => [p.project_id, p]));
  const taskById = new Map(ctx.allTasks.map((t) => [t.task_id, t]));
  const userName = (id: string) =>
    ctx.users.find((u) => u.user_id === id)?.name ?? id;

  const out: string[] = [
    `# My Tasks — ${ctx.exportedFor}`,
    `<!-- ${EXPORT_MARKER} -->`,
    "",
    `Exported ${ctx.today}: ${tasks.length} task${tasks.length === 1 ? "" : "s"}.`,
    "",
    "Edit this file and upload it back on the My Tasks page. Change any field value,",
    "write under **Add Comment**, add `- ` bullets under **Add Key Findings**, and edit",
    "the **Dependencies** list. **Task ID**, **Project ID** and **Responsible** can't be",
    "changed by import (edits to them are ignored and reported), and lines marked",
    "read-only are ignored. Keep each `## <Task ID> — name` heading as it is.",
  ];

  for (const t of [...tasks].sort((a, b) => a.task_id.localeCompare(b.task_id))) {
    const project = projById.get(t.project_id);
    out.push(
      "",
      "",
      `## ${t.task_id} — ${oneLine(t.task_name)}`,
      "",
      line("taskId", t.task_id),
      line("projectId", t.project_id),
      line("project", project?.name),
      line("responsible", responsibleLabel(t, ctx.users)),
      line(
        "additional",
        t.additional_assignees.map((a) => userName(a)).join(", "),
      ),
      line("taskName", t.task_name),
      line("status", t.status),
      line("priority", t.priority),
      line("stage", t.stage),
      line("dueDate", t.target_date),
      line("estimate", t.estimate_hours == null ? "" : String(t.estimate_hours)),
      line("blocked", t.blocked ? "Yes" : "No"),
      line("blockerType", t.blocker_type),
      line("blockerTask", t.blocker_task_id),
      line("blockerProject", t.blocker_project_id),
      line("blockerNote", t.blocker_issue_task),
      line("updated", t.updated_at?.slice(0, 10)),
      ...freeTextSection("Description", t.detailed_description),
      ...freeTextSection("Comments", t.comments),
      "",
      "### Add Comment",
      "",
      "_Write a new comment here; it is appended to the Comments above._",
      "",
      "### Key Findings",
      "",
    );
    if (t.key_findings.length === 0) {
      out.push(NONE);
    } else {
      out.push("_Existing findings (read-only)._", "");
      for (const f of t.key_findings) {
        const who = f.created_by_name ?? "system";
        const body = htmlToText(f.html).split("\n");
        out.push(`- (${f.created_at.slice(0, 10)}, ${who}) ${escapeFreeText(body[0] ?? "")}`);
        for (const l of body.slice(1)) out.push(`  ${escapeFreeText(l)}`);
      }
    }
    out.push(
      "",
      "### Add Key Findings",
      "",
      "_Add one `- ` bullet per new finding (indent continuation lines)._",
      "",
      "### Dependencies",
      "",
    );
    if (t.dependencies.length === 0) {
      out.push(NONE);
    } else {
      for (const d of t.dependencies) {
        const pred = taskById.get(d.predecessor_task_id);
        out.push(
          `- ${d.predecessor_task_id} — ${d.type}${pred ? ` (${oneLine(pred.task_name)})` : ""}`,
        );
      }
    }
  }
  return out.join("\n") + "\n";
}

function line(key: FieldKey, value: string | null | undefined): string {
  return `- **${FIELD_LABELS[key]}:** ${oneLine(value)}`;
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

export interface ParsedDependencyLine {
  raw: string;
  predecessor_task_id?: string;
  type?: string;
}

export interface ParsedTaskBlock {
  /** ID from the `## <id> — name` heading — the key used to find the task. */
  headingId: string;
  /** 1-based line number of the heading, for error messages. */
  line: number;
  fields: Partial<Record<FieldKey, string>>;
  /** Section text; `undefined` when the section is absent from the file. */
  description?: string;
  comments?: string;
  addComment?: string;
  addFindings: string[];
  dependencies?: ParsedDependencyLine[];
}

export interface ParsedTasksFile {
  blocks: ParsedTaskBlock[];
  /** File-level problems (not a Praxis export, no task blocks…). */
  errors: string[];
}

function cleanFree(text: string): string {
  const t = unescapeFreeText(text.replace(/\r\n?/g, "\n")).trim();
  return t === NONE || t === "_None._" ? "" : t;
}

const DEP_LINE = /^[-*]\s+(\S+)\s+[—–-]\s+(FS|SS|FF|SF)\b/i;

export function parseTasksMarkdown(md: string): ParsedTasksFile {
  const lines = md.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  const errors: string[] = [];
  const blocks: ParsedTaskBlock[] = [];

  let cur: ParsedTaskBlock | null = null;
  let section: string | null = null; // null = field list
  let buf: string[] = [];

  const flush = () => {
    if (!cur) return;
    const text = buf.join("\n");
    switch (section) {
      case "description":
        cur.description = cleanFree(text);
        break;
      case "comments":
        cur.comments = cleanFree(text);
        break;
      case "add comment": {
        // The placeholder instruction italics line counts as empty.
        const t = cleanFree(text);
        cur.addComment = /^_Write a new comment here[^_]*_$/.test(t) ? "" : t;
        break;
      }
      case "add key findings": {
        let item: string[] | null = null;
        const items: string[][] = [];
        for (const l of text.split("\n")) {
          if (/^[-*]\s+/.test(l)) {
            item = [l.replace(/^[-*]\s+/, "")];
            items.push(item);
          } else if (item && (/^\s+\S/.test(l) || l.trim() === "")) {
            item.push(l.replace(/^ {1,2}/, ""));
          }
        }
        cur.addFindings = items
          .map((i) => unescapeFreeText(i.join("\n")).trim())
          .filter((s) => s && s !== "_None._" && s !== NONE);
        break;
      }
      case "dependencies": {
        const deps: ParsedDependencyLine[] = [];
        for (const l of text.split("\n")) {
          const t = l.trim();
          if (!t || t === NONE || t === "_None._") continue;
          const m = DEP_LINE.exec(t);
          deps.push(
            m
              ? { raw: t, predecessor_task_id: m[1], type: m[2].toUpperCase() }
              : { raw: t },
          );
        }
        cur.dependencies = deps;
        break;
      }
      default:
        break; // field list handled inline; read-only sections ignored
    }
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h2 = /^##\s+(\S+)/.exec(l);
    if (h2 && !l.startsWith("###")) {
      flush();
      cur = {
        headingId: h2[1],
        line: i + 1,
        fields: {},
        addFindings: [],
      };
      blocks.push(cur);
      section = null;
      continue;
    }
    if (!cur) continue;
    const h3 = /^###\s+(.+?)\s*$/.exec(l);
    if (h3) {
      flush();
      section = h3[1].toLowerCase();
      continue;
    }
    if (section === null) {
      const f = /^\s*[-*]\s+\*\*(.+?):\*\*\s*(.*)$/.exec(l);
      if (f) {
        const key = LABEL_TO_KEY.get(f[1].trim().toLowerCase());
        if (key) cur.fields[key] = f[2].trim();
      }
    } else {
      buf.push(l);
    }
  }
  flush();

  if (blocks.length === 0) {
    errors.push(
      "No task blocks found. Expected headings like `## 26-0001 — Task name` — was this file exported from My Tasks?",
    );
  }
  return { blocks, errors };
}
