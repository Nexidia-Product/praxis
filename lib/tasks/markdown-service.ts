/**
 * DB-bound half of the My Tasks Markdown export/import. Loads the user's
 * tasks (same scope as the My Tasks page: assigned to them, in programs they
 * can see), serializes them, and for import runs the pure planner then —
 * only when `apply` is set — pushes each planned change through
 * `updateTask` / `addKeyFinding`, so validation, cascades, notifications,
 * health recalcs and audit entries are exactly those of a normal edit.
 */

import {
  ProjectRepository,
  TaskRepository,
  UserRepository,
} from "@/lib/db";
import type { Session } from "@/lib/auth/permissions";
import { isAssignedToUser } from "@/lib/tasks/display";
import {
  filterProjectsByProgram,
  filterTasksByVisibleProjects,
  getAllowedPrograms,
} from "@/lib/projects/visibility";
import { buildTasksMarkdown, parseTasksMarkdown } from "@/lib/tasks/markdown";
import {
  planTaskImport,
  type ImportContext,
  type ImportPlan,
  type TaskPlan,
} from "@/lib/tasks/markdown-import";
import {
  ValidationError,
  addKeyFinding,
  updateTask,
  type TaskUpdatePayload,
} from "@/lib/tasks/service";

/** Reject absurd uploads before parsing (a real export is well under this). */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

async function loadSnapshot(session: Session) {
  const [allTasksRaw, allProjects, users, allowed] = await Promise.all([
    TaskRepository.getAll(),
    ProjectRepository.getAll(),
    UserRepository.getAll(),
    getAllowedPrograms(session),
  ]);
  const visibleProjects = filterProjectsByProgram(allProjects, allowed);
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.project_id));
  const visibleTasks = filterTasksByVisibleProjects(allTasksRaw, visibleProjectIds);
  const userId = session.user.user_id;
  const userName = session.user.name ?? "";
  const mine = visibleTasks.filter((t) => isAssignedToUser(t, userId, userName));
  return { allTasksRaw, allProjects, users, visibleProjectIds, mine, userId, userName };
}

export async function exportMyTasksMarkdown(
  session: Session,
): Promise<{ filename: string; markdown: string; count: number }> {
  const s = await loadSnapshot(session);
  const today = new Date().toISOString().slice(0, 10);
  const markdown = buildTasksMarkdown(s.mine, {
    projects: s.allProjects,
    users: s.users,
    allTasks: s.allTasksRaw,
    exportedFor: s.userName || s.userId,
    today,
  });
  return { filename: `my-tasks-${today}.md`, markdown, count: s.mine.length };
}

export interface AppliedTaskResult extends TaskPlan {
  /** Set only when applying. */
  applied?: boolean;
  applyError?: string;
}

export interface ImportResult extends Omit<ImportPlan, "plans"> {
  dryRun: boolean;
  plans: AppliedTaskResult[];
  appliedCount: number;
  failedCount: number;
}

export async function importMyTasksMarkdown(
  session: Session,
  markdown: string,
  opts: { apply: boolean },
): Promise<ImportResult> {
  const parsed = parseTasksMarkdown(markdown);
  const s = await loadSnapshot(session);
  const ctx: ImportContext = {
    userId: s.userId,
    userName: s.userName,
    allTasks: s.allTasksRaw,
    allProjects: s.allProjects,
    users: s.users,
    visibleProjectIds: s.visibleProjectIds,
  };
  const plan = planTaskImport(parsed, ctx);
  const plans: AppliedTaskResult[] = plan.plans.map((p) => ({ ...p }));
  let appliedCount = 0;
  let failedCount = 0;

  if (opts.apply) {
    const actor = { userId: s.userId, userName: s.userName || null };
    for (const p of plans) {
      if (p.status !== "update") continue;
      try {
        if (Object.keys(p.patch).length > 0) {
          await updateTask(p.taskId, p.patch as TaskUpdatePayload, actor);
        }
        for (const html of p.findingHtml) {
          await addKeyFinding(p.taskId, html, actor);
        }
        p.applied = true;
        appliedCount += 1;
      } catch (err) {
        p.applied = false;
        p.applyError =
          err instanceof ValidationError || err instanceof Error
            ? err.message
            : "Unexpected error.";
        failedCount += 1;
      }
    }
  }

  return {
    ...plan,
    plans,
    dryRun: !opts.apply,
    appliedCount,
    failedCount,
  };
}
