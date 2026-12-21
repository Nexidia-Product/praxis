/**
 * Smoke test for the My Tasks Markdown export/import
 * (`lib/tasks/markdown.ts` + `lib/tasks/markdown-import.ts`).
 *
 * Pure (no DB): round-trips the real serializer through the real parser and
 * planner, so format drift fails here.
 *
 * Run with:
 *   npm run smoke:tasks-markdown
 */

import assert from "node:assert/strict";

import type { Project, Task, User } from "@/lib/db";
import { buildTasksMarkdown, parseTasksMarkdown } from "@/lib/tasks/markdown";
import { planTaskImport, type ImportContext } from "@/lib/tasks/markdown-import";

const users = [
  { user_id: "u-pat", name: "Pat Lee" },
  { user_id: "u-sam", name: "Sam Roe" },
] as unknown as User[];

const project = {
  project_id: "2026-001",
  name: "Smoke Project",
  track: "Analysis",
  program: "Innovation",
} as unknown as Project;

function task(over: Partial<Task>): Task {
  return {
    task_id: "26-0001",
    project_id: "2026-001",
    task_name: "Write the spec",
    detailed_description: "Line one\n# not a heading\n## nor this",
    status: "In Progress",
    priority: "High",
    stage: "Qualification",
    responsible: "u-pat",
    additional_assignees: [],
    target_date: "2026-12-20",
    blocked: false,
    blocker_issue_task: "",
    blocker_type: null,
    blocker_task_id: null,
    blocker_project_id: null,
    comments: "First comment",
    comment_history: [],
    key_findings: [
      {
        id: "k1",
        html: "<p>Existing <b>finding</b></p>",
        created_at: "2026-11-01T00:00:00Z",
        created_by: "u-pat",
        created_by_name: "Pat Lee",
      },
    ],
    document_links: [],
    dependencies: [],
    estimate_hours: 4,
    friday_anchor: false,
    fixed_lag_business_days_after: null,
    drives_project_date: null,
    template_id: null,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-02T00:00:00Z",
    ...over,
  } as Task;
}

const t1 = task({});
const t2 = task({ task_id: "26-0002", task_name: "Review it", responsible: "u-sam" });
const t3 = task({
  task_id: "26-0003",
  task_name: "Ship it",
  dependencies: [{ predecessor_task_id: "26-0001", type: "FS" }],
});
const all = [t1, t2, t3];

function ctx(): ImportContext {
  return {
    userId: "u-pat",
    userName: "Pat Lee",
    allTasks: all,
    allProjects: [project],
    users,
    visibleProjectIds: new Set(["2026-001"]),
  };
}
const exportMd = (tasks: Task[] = [t1, t3]) =>
  buildTasksMarkdown(tasks, {
    projects: [project],
    users,
    allTasks: all,
    exportedFor: "Pat Lee",
    today: "2026-12-08",
  });
const plan = (md: string) => planTaskImport(parseTasksMarkdown(md), ctx());

function main() {
  const md = exportMd();

  // 1. Round trip: parse the export, plan it => nothing changes, no errors.
  const parsed = parseTasksMarkdown(md);
  assert.equal(parsed.blocks.length, 2);
  assert.equal(parsed.blocks[0].fields.taskId, "26-0001");
  assert.equal(parsed.blocks[0].description, t1.detailed_description, "escaped # lines survive");
  const noop = plan(md);
  assert.deepEqual(noop.fileErrors, []);
  assert.equal(noop.counts.update, 0);
  assert.equal(noop.counts.rejected, 0);
  assert.equal(noop.plans.every((p) => p.ignored.length === 0), true);

  // 2. Field edits are planned.
  const edited = md
    .replace("- **Status:** In Progress", "- **Status:** Under Review")
    .replace("- **Due Date:** 2026-12-20", "- **Due Date:** 2026-12-30")
    .replace("- **Estimate Hours:** 4", "- **Estimate Hours:** 6.5");
  const p2 = plan(edited).plans[0];
  assert.equal(p2.status, "update");
  assert.equal(p2.patch.status, "Under Review");
  assert.equal(p2.patch.target_date, "2026-12-30");
  assert.equal(p2.patch.estimate_hours, 6.5);
  assert.equal(p2.changes.length, 3);

  //    A legacy stage value that isn't in the track list doesn't block an untouched task.
  const old = task({ stage: "Retired Phase" });
  const legacyMd = exportMd([old]);
  const legacyPlan = planTaskImport(parseTasksMarkdown(legacyMd), { ...ctx(), allTasks: [old] });
  assert.equal(legacyPlan.counts.rejected, 0);

  // 3. Immutable fields: ignored + reported, the rest still applies.
  const tamper = edited
    .replace("- **Project ID:** 2026-001", "- **Project ID:** 2026-999")
    .replace("- **Responsible:** Pat Lee (u-pat)", "- **Responsible:** Sam Roe (u-sam)");
  const p3 = plan(tamper).plans[0];
  assert.equal(p3.status, "update");
  assert.equal(p3.ignored.length, 2);
  assert.match(p3.ignored.join(" "), /Project ID is immutable/);
  assert.match(p3.ignored.join(" "), /Responsible is immutable/);
  assert.equal("project_id" in p3.patch, false);
  assert.equal("responsible" in p3.patch, false);

  //    A Task ID field that contradicts the heading rejects that block only.
  const idTamper = md.replace("- **Task ID:** 26-0001", "- **Task ID:** 26-0002");
  const p3b = plan(idTamper);
  assert.equal(p3b.plans[0].status, "rejected");
  assert.match(p3b.plans[0].errors[0], /Task ID is immutable/);
  assert.equal(p3b.plans[1].status, "unchanged");

  // 4. New comment, new key findings, new dependency.
  const richer = md
    .replace(/(### Add Comment\n\n)_Write[^\n]*_/, "$1Please @sam take a look.")
    .replace(
      /(### Add Key Findings\n\n)_Add[^\n]*_/,
      "$1- Churn drops 12% after the fix\n  second line of the finding\n- Another <b>finding</b> & more",
    );
  const withDep = richer.replace(
    /(## 26-0001[\s\S]*?### Dependencies\n\n)_None recorded\._/,
    "$1- 26-0002 — SS (Review it)",
  );
  const p4 = plan(withDep).plans[0];
  assert.equal(p4.status, "update");
  assert.equal(p4.newComment, "Please @sam take a look.");
  assert.equal(p4.patch.comments, "First comment\n\nPlease @sam take a look.");
  assert.equal(p4.newFindings.length, 2);
  assert.match(p4.findingHtml[0], /<p>Churn drops 12% after the fix<br>second line of the finding<\/p>/);
  assert.match(p4.findingHtml[1], /&lt;b&gt;finding&lt;\/b&gt; &amp; more/, "finding text is escaped");
  assert.deepEqual(p4.patch.dependencies, [{ predecessor_task_id: "26-0002", type: "SS" }]);

  //    Idempotent: an existing finding is not re-added.
  const dupe = md.replace(/(### Add Key Findings\n\n)_Add[^\n]*_/, "$1- Existing finding");
  assert.equal(plan(dupe).plans[0].newFindings.length, 0, "existing finding text is skipped");

  // 5. Per-task errors don't fail the file.
  const bad = md
    .replace("- **Status:** In Progress", "- **Status:** Doing")
    .replace(
      /(## 26-0003[\s\S]*?### Dependencies\n\n)- 26-0001 — FS[^\n]*/,
      "$1- 26-0003 — FS\n- 99-9999 — FS\n- 26-0001 — XX",
    );
  const p5 = plan(bad);
  assert.equal(p5.plans[0].status, "rejected");
  assert.match(p5.plans[0].errors[0], /Status "Doing" isn't valid/);
  assert.equal(p5.plans[1].status, "rejected");
  assert.equal(p5.plans[1].errors.length, 3, "self, unknown, unreadable");
  assert.equal(p5.counts.rejected, 2);

  //    Cycle: 26-0001 -> 26-0003, which already depends on 26-0001.
  const cyc = md.replace(
    /(## 26-0001[\s\S]*?### Dependencies\n\n)_None recorded\._/,
    "$1- 26-0003 — FS",
  );
  assert.match(plan(cyc).plans[0].errors.join(" "), /cycle/);

  // 6. Tasks you can't touch are rejected.
  const p6 = plan(exportMd([t2])).plans[0];
  assert.equal(p6.status, "rejected");
  assert.match(p6.errors[0], /isn't assigned to you/);
  const ghost = md.replace("## 26-0001 —", "## 26-4040 —");
  assert.match(plan(ghost).plans[0].errors[0], /not found/);

  // 7. Not an export at all.
  const none = plan("# hello\nsome notes");
  assert.equal(none.plans.length, 0);
  assert.equal(none.fileErrors.length, 1);

  // 8. Blocker set from the file.
  const blocked = md
    .replace("- **Blocked:** No", "- **Blocked:** Yes")
    .replace("- **Blocker Type:** —", "- **Blocker Type:** task")
    .replace("- **Blocker Task:** —", "- **Blocker Task:** 26-0003");
  const p8 = plan(blocked).plans[0];
  assert.equal(p8.patch.blocked, true);
  assert.equal(p8.patch.blocker_type, "task");
  assert.equal(p8.patch.blocker_task_id, "26-0003");

  console.log("smoke-tasks-markdown: all assertions passed");
}

main();
