/**
 * One-off data migration: move Track B (Cognigy bot inputs) onto its new
 * stage list (the Prism Track B path — see `TRACK_MIDDLE_STAGES` in
 * lib/projects/display.ts).
 *
 * The old Track B stages were Development, Testing, Signoff, Integration,
 * Release. Signoff and Integration keep their names. The other three map to
 * the closest stage of the new path:
 *
 *   Development -> Cognigy Build
 *   Testing     -> Final Build
 *   Release     -> Publish
 *
 * What it rewrites, for Track B only:
 *   - projects.stage
 *   - tasks.stage, for tasks that belong to a Track B project
 *   - the `required_stage` of any project dependency whose upstream project
 *     is a Track B project (Blocks Stage dependencies)
 *   - task_template stages on templates that apply to Track B
 *
 * `projects.stage_entered_at` is restored after each project's stage moves:
 * a database trigger resets it to now() on any stage change, which would
 * otherwise zero every project's "days in stage". Renaming a stage is not
 * entering one.
 *
 * Idempotent: a second run finds nothing left to change.
 *
 * Run with (dry run is the default; nothing is written):
 *   npx tsx --env-file=.env.local scripts/migrate-track-b-stages.ts
 * To apply:
 *   npx tsx --env-file=.env.local scripts/migrate-track-b-stages.ts --apply
 */

import { getServiceRoleClient } from "../lib/supabase/server";

const TRACK_B = "Track B - Cognigy bot inputs";
const STAGE_MAP: Record<string, string> = {
  Development: "Cognigy Build",
  Testing: "Final Build",
  Release: "Publish",
};

const apply = process.argv.includes("--apply");
const remap = (s: unknown): string | null =>
  typeof s === "string" && s in STAGE_MAP ? STAGE_MAP[s] : null;

async function main() {
  const db = getServiceRoleClient();
  console.log(apply ? "APPLYING changes.\n" : "DRY RUN — nothing will be written. Pass --apply to write.\n");

  // --- Projects -----------------------------------------------------------
  const { data: projects, error: pErr } = await db
    .from("projects")
    .select("project_id, name, stage, track, stage_entered_at, dependencies");
  if (pErr) throw new Error(`projects read failed: ${pErr.message}`);
  const all = projects ?? [];
  const trackB = all.filter((p) => p.track === TRACK_B);
  const trackBIds = new Set(trackB.map((p) => p.project_id as string));

  const projectMoves = trackB.filter((p) => remap(p.stage));
  console.log(`Track B projects: ${trackB.length}; stage to change: ${projectMoves.length}`);
  for (const p of projectMoves) {
    console.log(`  ${p.project_id}  ${p.stage} -> ${remap(p.stage)}  (${p.name})`);
  }

  for (const p of projectMoves) {
    if (!apply) continue;
    const { error } = await db.from("projects").update({ stage: remap(p.stage) }).eq("project_id", p.project_id);
    if (error) throw new Error(`projects update ${p.project_id} failed: ${error.message}`);
    // The trigger just stamped now(); put the original back (this update
    // does not change stage, so the trigger leaves it alone).
    const { error: e2 } = await db
      .from("projects")
      .update({ stage_entered_at: p.stage_entered_at })
      .eq("project_id", p.project_id);
    if (e2) throw new Error(`stage_entered_at restore ${p.project_id} failed: ${e2.message}`);
  }

  // --- Tasks --------------------------------------------------------------
  const { data: tasks, error: tErr } = await db.from("tasks").select("task_id, project_id, stage");
  if (tErr) throw new Error(`tasks read failed: ${tErr.message}`);
  const taskMoves = (tasks ?? []).filter((t) => trackBIds.has(t.project_id as string) && remap(t.stage));
  console.log(`\nTasks on Track B projects with an old stage: ${taskMoves.length}`);
  if (apply) {
    for (const old of Object.keys(STAGE_MAP)) {
      const ids = taskMoves.filter((t) => t.stage === old).map((t) => t.task_id as string);
      if (ids.length === 0) continue;
      const { error } = await db.from("tasks").update({ stage: STAGE_MAP[old] }).in("task_id", ids);
      if (error) throw new Error(`tasks update (${old}) failed: ${error.message}`);
    }
  }

  // --- Dependencies pointing at Track B projects --------------------------
  let depProjects = 0;
  let depEdges = 0;
  for (const p of all) {
    const deps = Array.isArray(p.dependencies) ? (p.dependencies as Record<string, unknown>[]) : [];
    let changed = false;
    const next = deps.map((d) => {
      if (trackBIds.has(d.upstream_id as string) && remap(d.required_stage)) {
        changed = true;
        depEdges++;
        return { ...d, required_stage: remap(d.required_stage) };
      }
      return d;
    });
    if (!changed) continue;
    depProjects++;
    if (apply) {
      const { error } = await db.from("projects").update({ dependencies: next }).eq("project_id", p.project_id);
      if (error) throw new Error(`dependencies update ${p.project_id} failed: ${error.message}`);
    }
  }
  console.log(`\nStage dependencies on Track B upstreams: ${depEdges} (across ${depProjects} projects)`);

  // --- Templates ----------------------------------------------------------
  const { data: templates, error: tmErr } = await db.from("templates").select("template_id, template_name, tracks, tasks");
  if (tmErr) throw new Error(`templates read failed: ${tmErr.message}`);
  let tmChanged = 0;
  for (const tm of templates ?? []) {
    if (!Array.isArray(tm.tracks) || !tm.tracks.includes(TRACK_B)) continue;
    const items = Array.isArray(tm.tasks) ? (tm.tasks as Record<string, unknown>[]) : [];
    const next = items.map((t) => (remap(t.stage) ? { ...t, stage: remap(t.stage) } : t));
    if (next.every((t, i) => t === items[i])) continue;
    tmChanged++;
    console.log(`  template "${tm.template_name}" has Track B tasks on old stages`);
    if (apply) {
      const { error } = await db.from("templates").update({ tasks: next }).eq("template_id", tm.template_id);
      if (error) throw new Error(`templates update failed: ${error.message}`);
    }
  }
  console.log(`\nTemplates to change: ${tmChanged}`);

  console.log(apply ? "\nDone." : "\nDry run complete.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
