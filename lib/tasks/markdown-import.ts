/**
 * Planning half of the My Tasks Markdown import. Pure (no DB, no I/O): given
 * a parsed file plus a snapshot of the data, work out per task what would
 * change, what is ignored, and what is rejected. The service layer
 * (`markdown-service.ts`) loads the snapshot, calls this for the preview,
 * and for "apply" feeds each planned patch through `updateTask` /
 * `addKeyFinding` so the real validation, cascades and audit run.
 *
 * Rules:
 *   - Immutable: Task ID, Project ID, Responsible. A file that disagrees is
 *     reported under `ignored` and the stored value is kept. A `Task ID`
 *     field that contradicts the block heading rejects the whole block (we
 *     can't tell which task was meant).
 *   - Only tasks assigned to the importing user (and in a program they can
 *     see) are touched — anything else is rejected, same as it would be
 *     unreachable from My Tasks.
 *   - Per-task atomic: any invalid value rejects that task with friendly
 *     messages; the rest of the file still applies.
 *   - Fields/sections missing from the file mean "no change" (never clear).
 *   - Add Comment is appended; Add Key Findings create new findings;
 *     Dependencies is the full desired list. Re-importing the same file is
 *     idempotent (duplicate comments/findings are skipped).
 */

import type { Project, Task, User } from "@/lib/db";
import { stagesForTrack } from "@/lib/projects/display";
import { TASK_PRIORITIES, TASK_STATUSES, isAssignedToUser } from "@/lib/tasks/display";
import {
  EMPTY,
  FIELD_LABELS,
  responsibleLabel,
  type ParsedTaskBlock,
  type ParsedTasksFile,
} from "@/lib/tasks/markdown";

export interface ImportContext {
  userId: string;
  userName: string;
  /** Every task (existence/cycle checks, assignment lookup). */
  allTasks: Task[];
  allProjects: Project[];
  users: User[];
  /** Project IDs the user may see (program restriction). */
  visibleProjectIds: ReadonlySet<string>;
}

export interface PlannedChange {
  field: string;
  from: string;
  to: string;
}

export type PlanStatus = "update" | "unchanged" | "rejected";

export interface TaskPlan {
  taskId: string;
  taskName: string;
  status: PlanStatus;
  changes: PlannedChange[];
  newComment: string | null;
  newFindings: string[];
  /** Attempts to change immutable/read-only data — kept as stored. */
  ignored: string[];
  /** Why the task was rejected (empty unless status === "rejected"). */
  errors: string[];
  /** Partial task update, in `TaskUpdatePayload` shape (what `updateTask` takes). */
  patch: Record<string, unknown>;
  /** Sanitized-later key finding HTML, one per new finding. */
  findingHtml: string[];
}

export interface ImportPlan {
  plans: TaskPlan[];
  fileErrors: string[];
  counts: { update: number; unchanged: number; rejected: number };
}

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const blankToNull = (s: string | undefined): string | null => {
  const t = (s ?? "").trim();
  return t === "" || t === EMPTY ? null : t;
};
const lf = (s: string) => s.replace(/\r\n?/g, "\n").trim();

export function textToFindingHtml(text: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function enumMatch<T extends string>(v: string, allowed: readonly T[]): T | null {
  const t = v.trim().toLowerCase();
  return allowed.find((a) => a.toLowerCase() === t) ?? null;
}

function pushChange(plan: TaskPlan, field: string, from: string, to: string) {
  plan.changes.push({ field, from: from || EMPTY, to: to || EMPTY });
}

function planBlock(
  block: ParsedTaskBlock,
  ctx: ImportContext,
  seen: Set<string>,
): TaskPlan {
  const plan: TaskPlan = {
    taskId: block.headingId,
    taskName: "",
    status: "unchanged",
    changes: [],
    newComment: null,
    newFindings: [],
    ignored: [],
    errors: [],
    patch: {},
    findingHtml: [],
  };
  const reject = (msg: string) => {
    plan.errors.push(msg);
  };
  const where = `line ${block.line}`;

  const task = ctx.allTasks.find((t) => t.task_id === block.headingId);
  if (seen.has(block.headingId)) {
    reject(`Task ${block.headingId} appears more than once in the file (${where}); only the first copy is used.`);
    plan.status = "rejected";
    return plan;
  }
  seen.add(block.headingId);

  if (!task || !ctx.visibleProjectIds.has(task.project_id)) {
    reject(`Task ${block.headingId} (${where}) was not found.`);
    plan.status = "rejected";
    return plan;
  }
  plan.taskName = task.task_name;
  if (!isAssignedToUser(task, ctx.userId, ctx.userName)) {
    reject(`Task ${task.task_id} isn't assigned to you, so it can't be changed from your My Tasks import.`);
    plan.status = "rejected";
    return plan;
  }

  const f = block.fields;

  // ---- Immutable fields ---------------------------------------------------
  if (f.taskId !== undefined && f.taskId.trim() !== task.task_id) {
    reject(
      `Task ID is immutable: the heading says ${task.task_id} but the Task ID field says "${f.taskId.trim()}". Nothing was applied to this task.`,
    );
    plan.status = "rejected";
    return plan;
  }
  if (f.projectId !== undefined && f.projectId.trim() !== task.project_id) {
    plan.ignored.push(
      `Project ID is immutable — file says "${f.projectId.trim()}", kept ${task.project_id}.`,
    );
  }
  if (f.responsible !== undefined) {
    const v = f.responsible.trim();
    const same =
      v === responsibleLabel(task, ctx.users) ||
      v === task.responsible ||
      (task.responsible !== "" && v.includes(`(${task.responsible})`));
    if (!same) {
      plan.ignored.push(
        `Responsible is immutable — file says "${v}", kept ${responsibleLabel(task, ctx.users)}.`,
      );
    }
  }

  // ---- Simple fields ------------------------------------------------------
  const patch = plan.patch;
  const project = ctx.allProjects.find((p) => p.project_id === task.project_id);

  if (f.taskName !== undefined) {
    const v = norm(f.taskName);
    if (!v || v === EMPTY) reject("Task Name can't be empty.");
    else if (v !== norm(task.task_name)) {
      patch.task_name = v;
      pushChange(plan, FIELD_LABELS.taskName, task.task_name, v);
    }
  }
  if (f.status !== undefined) {
    const v = enumMatch(f.status, TASK_STATUSES);
    if (!v) reject(`Status "${f.status}" isn't valid. Use one of: ${TASK_STATUSES.join(", ")}.`);
    else if (v !== task.status) {
      patch.status = v;
      pushChange(plan, FIELD_LABELS.status, task.status, v);
    }
  }
  if (f.priority !== undefined) {
    const v = enumMatch(f.priority, TASK_PRIORITIES);
    if (!v) reject(`Priority "${f.priority}" isn't valid. Use one of: ${TASK_PRIORITIES.join(", ")}.`);
    else if (v !== task.priority) {
      patch.priority = v;
      pushChange(plan, FIELD_LABELS.priority, task.priority, v);
    }
  }
  // An unchanged stage is never re-validated: a legacy/retired stored value
  // must not make an otherwise untouched task unimportable.
  if (f.stage !== undefined && f.stage.trim() !== task.stage) {
    const stages = project ? stagesForTrack(project.track) : [];
    const v = enumMatch(f.stage, stages);
    if (!v) reject(`Stage "${f.stage}" isn't valid for this project's track. Use one of: ${stages.join(", ")}.`);
    else if (v !== task.stage) {
      patch.stage = v;
      pushChange(plan, FIELD_LABELS.stage, task.stage, v);
    }
  }
  if (f.dueDate !== undefined) {
    const v = blankToNull(f.dueDate);
    if (v !== null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      reject(`Due Date "${v}" must be YYYY-MM-DD (or — for none).`);
    } else if (v !== task.target_date) {
      patch.target_date = v;
      pushChange(plan, FIELD_LABELS.dueDate, task.target_date ?? "", v ?? "");
    }
  }
  if (f.estimate !== undefined) {
    const raw = blankToNull(f.estimate);
    if (raw === null) {
      if (task.estimate_hours !== null) reject("Estimate Hours can't be cleared.");
    } else {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 999) {
        reject(`Estimate Hours "${raw}" must be a number between 0 and 999.`);
      } else if (n !== task.estimate_hours) {
        patch.estimate_hours = n;
        pushChange(plan, FIELD_LABELS.estimate, String(task.estimate_hours ?? ""), String(n));
      }
    }
  }
  if (f.blocked !== undefined) {
    const t = f.blocked.trim().toLowerCase();
    if (!["yes", "no", "true", "false"].includes(t)) {
      reject(`Blocked "${f.blocked}" must be Yes or No.`);
    } else {
      const v = t === "yes" || t === "true";
      if (v !== task.blocked) {
        patch.blocked = v;
        pushChange(plan, FIELD_LABELS.blocked, task.blocked ? "Yes" : "No", v ? "Yes" : "No");
      }
    }
  }

  // ---- Blocker classification (type + refs go together) -------------------
  const anyBlocker =
    f.blockerType !== undefined ||
    f.blockerTask !== undefined ||
    f.blockerProject !== undefined;
  if (anyBlocker) {
    const typeRaw =
      f.blockerType === undefined ? task.blocker_type : blankToNull(f.blockerType)?.toLowerCase() ?? null;
    const bTask = f.blockerTask === undefined ? task.blocker_task_id : blankToNull(f.blockerTask);
    const bProj = f.blockerProject === undefined ? task.blocker_project_id : blankToNull(f.blockerProject);
    if (typeRaw !== null && !["task", "project", "other"].includes(typeRaw)) {
      reject(`Blocker Type "${typeRaw}" must be task, project, other, or —.`);
    } else {
      const type = typeRaw as Task["blocker_type"];
      const finalTask = type === "task" ? bTask : null;
      const finalProj = type === "project" ? bProj : null;
      let ok = true;
      if (type === "task") {
        if (!finalTask) { reject("Blocker Task is required when Blocker Type is task."); ok = false; }
        else if (finalTask === task.task_id) { reject("A task can't block itself."); ok = false; }
        else if (!ctx.allTasks.some((t) => t.task_id === finalTask)) { reject(`Blocker Task ${finalTask} doesn't exist.`); ok = false; }
      }
      if (type === "project") {
        if (!finalProj) { reject("Blocker Project is required when Blocker Type is project."); ok = false; }
        else if (!ctx.allProjects.some((p) => p.project_id === finalProj)) { reject(`Blocker Project ${finalProj} doesn't exist.`); ok = false; }
      }
      if (
        ok &&
        (type !== task.blocker_type ||
          finalTask !== task.blocker_task_id ||
          finalProj !== task.blocker_project_id)
      ) {
        patch.blocker_type = type;
        patch.blocker_task_id = finalTask;
        patch.blocker_project_id = finalProj;
        const show = (t: string | null, a: string | null, b: string | null) =>
          [t, a, b].filter(Boolean).join(" ");
        pushChange(
          plan,
          "Blocker",
          show(task.blocker_type, task.blocker_task_id, task.blocker_project_id),
          show(type, finalTask, finalProj),
        );
      }
    }
  }
  if (f.blockerNote !== undefined) {
    const v = blankToNull(f.blockerNote) ?? "";
    if (norm(v) !== norm(task.blocker_issue_task)) {
      patch.blocker_issue_task = v;
      pushChange(plan, FIELD_LABELS.blockerNote, task.blocker_issue_task, v);
    }
  }

  // ---- Free-text sections -------------------------------------------------
  if (block.description !== undefined && lf(block.description) !== lf(task.detailed_description ?? "")) {
    patch.detailed_description = block.description;
    pushChange(plan, "Description", task.detailed_description ?? "", block.description);
  }
  let comments = task.comments ?? "";
  if (block.comments !== undefined && lf(block.comments) !== lf(comments)) {
    comments = block.comments;
    patch.comments = comments;
    pushChange(plan, "Comments", task.comments ?? "", comments);
  }
  if (block.addComment) {
    const add = block.addComment.trim();
    if (!lf(comments).includes(lf(add))) {
      comments = comments.trim() ? `${comments.trim()}\n\n${add}` : add;
      patch.comments = comments;
      plan.newComment = add;
    }
  }

  // ---- Dependencies -------------------------------------------------------
  if (block.dependencies !== undefined) {
    const parsed: { predecessor_task_id: string; type: string }[] = [];
    const seenDep = new Set<string>();
    for (const d of block.dependencies) {
      if (!d.predecessor_task_id || !d.type) {
        reject(`Couldn't read dependency line "${d.raw}". Use "- <task id> — FS" (FS, SS, FF or SF).`);
        continue;
      }
      if (d.predecessor_task_id === task.task_id) {
        reject("A task can't depend on itself.");
        continue;
      }
      if (!ctx.allTasks.some((t) => t.task_id === d.predecessor_task_id)) {
        reject(`Dependency ${d.predecessor_task_id} doesn't exist.`);
        continue;
      }
      const key = `${d.predecessor_task_id}|${d.type}`;
      if (seenDep.has(key)) continue;
      seenDep.add(key);
      parsed.push({ predecessor_task_id: d.predecessor_task_id, type: d.type });
    }
    // Cycle check against the stored graph with this task's edges replaced.
    const adj = new Map(
      ctx.allTasks.map((t) => [t.task_id, (t.dependencies ?? []).map((x) => x.predecessor_task_id)]),
    );
    adj.set(task.task_id, parsed.map((p) => p.predecessor_task_id));
    const reaches = (from: string, to: string, vis = new Set<string>()): boolean => {
      if (from === to) return true;
      if (vis.has(from)) return false;
      vis.add(from);
      return (adj.get(from) ?? []).some((n) => reaches(n, to, vis));
    };
    for (const p of parsed) {
      if (reaches(p.predecessor_task_id, task.task_id)) {
        reject(`Dependency on ${p.predecessor_task_id} would create a cycle.`);
      }
    }
    const before = (task.dependencies ?? []).map((d) => `${d.predecessor_task_id} ${d.type}`).sort();
    const after = parsed.map((d) => `${d.predecessor_task_id} ${d.type}`).sort();
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      patch.dependencies = parsed;
      pushChange(plan, "Dependencies", before.join(", "), after.join(", "));
    }
  }

  // ---- Key findings -------------------------------------------------------
  const existingText = new Set(
    task.key_findings.map((k) =>
      norm(k.html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")),
    ),
  );
  for (const text of block.addFindings) {
    if (existingText.has(norm(text))) continue;
    existingText.add(norm(text));
    plan.newFindings.push(text);
    plan.findingHtml.push(textToFindingHtml(text));
  }

  // updateTask refuses any save on a task that never had an estimate.
  if (
    Object.keys(patch).length > 0 &&
    task.estimate_hours == null &&
    patch.estimate_hours === undefined
  ) {
    reject("Estimate Hours is required before this task can be updated — add one and re-import.");
  }

  if (plan.errors.length > 0) {
    plan.status = "rejected";
    plan.patch = {};
    plan.changes = [];
    plan.newComment = null;
    plan.newFindings = [];
    plan.findingHtml = [];
  } else if (Object.keys(patch).length > 0 || plan.newFindings.length > 0) {
    plan.status = "update";
  }
  return plan;
}

export function planTaskImport(parsed: ParsedTasksFile, ctx: ImportContext): ImportPlan {
  const seen = new Set<string>();
  const plans = parsed.blocks.map((b) => planBlock(b, ctx, seen));
  const counts = { update: 0, unchanged: 0, rejected: 0 };
  for (const p of plans) counts[p.status] += 1;
  return { plans, fileErrors: parsed.errors, counts };
}
