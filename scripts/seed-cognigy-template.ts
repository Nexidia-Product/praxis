/**
 * Seed the "Cognigy Template" — Track B's task template, authored from the
 * "Prism Track B Path" artifact (37 tasks, 16 stages).
 *
 * Run with:
 *   npm run seed:cognigy-template
 *
 * Prereqs: NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in
 * .env.local, and an existing user to attribute the template to.
 *
 * The path is the Visualization template with its visualization stages
 * swapped for Cognigy ones, so durations, owners and descriptions are
 * copied from `scripts/seed-visualization-template.ts` wherever a task
 * carries over. Where the Visualization task was Min's (the dashboard
 * developer), the Cognigy build tasks are Jake's.
 *
 * Tasks the Visualization template had no equivalent for use these
 * placeholders (marked PLACEHOLDER below) — adjust them in Configuration ->
 * Templates once the real numbers are known:
 *   - Buildout Project Details, Validate data availability, Project
 *     prioritized for implementation: 1 day each
 *   - Analysis and Insights Review (reviewing team): 1 day
 *   - Published to the customer's Cognigy project, Flow tested in the
 *     customer's project: 1 day each
 * The flow design / build / review tasks reuse the durations of the
 * visualization design / build / review tasks they replace.
 *
 * Dependencies follow the artifact's "After" column: a bare number is
 * finish-to-start, "FF" is finish-to-finish. One deliberate simplification:
 * "Final run in, flow rebuilt from it" is "after 21 or 23, 29" in the
 * artifact; a template can only express "and", so it depends on 21 (Package
 * Accepted) and 29. When the flow needs an AutoInsights output, add the
 * dependency on "Version, changelog, build, deploy" on that project.
 *
 * Not carried over from the Visualization template: the release-calendar
 * Friday anchors and the target-date syncing (the artifact doesn't define
 * them for Track B), and conditional inclusion of the Integration tasks
 * (not supported by templates; mark them complete when not needed).
 *
 * Re-running UPDATES the existing "Cognigy Template" in place (by name +
 * track). It only changes the template definition; tasks already created
 * from it keep what they had.
 */

import { TemplateRepository, UserRepository, type UserId } from "../lib/db";
import { createTemplate, updateTemplate } from "../lib/tasks/template-service";

const TRACK_B = "Track B - Cognigy bot inputs";
const TEMPLATE_NAME = "Cognigy Template";
const HOURS_PER_DAY = 8;
const days = (n: number) => n * HOURS_PER_DAY;

type DepType = "FS" | "SS" | "FF" | "SF";
interface RawTask {
  n: number; // position in the Prism Track B Path artifact
  name: string;
  description: string;
  stage: string;
  owner: string | null;
  days: number;
  complexity?: Partial<Record<"Low" | "High", number>>;
  after: [number, DepType][];
}

const fs = (...ns: number[]): [number, DepType][] => ns.map((n) => [n, "FS"]);

const TASKS: RawTask[] = [
  { n: 1, name: "Buildout Project Details", description: "", stage: "Qualification", owner: null, days: 1, after: [] }, // PLACEHOLDER duration
  { n: 2, name: "Validate data availability", description: "", stage: "Qualification", owner: null, days: 1, after: fs(1) }, // PLACEHOLDER duration
  { n: 3, name: "Project prioritized for implementation", description: "", stage: "Prioritization", owner: null, days: 1, after: fs(2) }, // PLACEHOLDER duration
  {
    n: 4,
    name: "Export project, run kickoff and write brief",
    description:
      "Export the Praxis project as PROJECT.md into the project folder\n" +
      "Confirm or tighten the scope, definition of done, tier and builder\n" +
      "Write the business question, the lever (AHT, automation, resolution, revenue, risk) and a rough size of the prize\n" +
      "List the data needed and which modes have it\n" +
      "Check it is not already produced by an existing AutoInsights output",
    stage: "Kickoff",
    owner: null,
    days: 1,
    after: fs(3),
  },
  {
    n: 5,
    name: "Update scope, definition of done and sizing in Praxis",
    description: "Push scope or sizing changes back into Praxis so the dates recalculate",
    stage: "Kickoff",
    owner: null,
    days: 1,
    after: [[4, "FF"]],
  },
  {
    n: 6,
    name: "EDA notes and data coverage",
    description:
      "Pull any additional data (air-gapped sources: export a minimal derivative, IDs plus needed columns)\n" +
      "Check coverage per column and per day, and id overlap between intent, action and metadata files\n" +
      "Run on at least one real customer, ideally two with different ontologies\n" +
      "Compare like for like and state confidence (CIs, sample sizes)",
    stage: "Analysis and EDA",
    owner: null,
    days: 9,
    complexity: { Low: days(4), High: days(19) },
    after: fs(5),
  },
  {
    n: 7,
    name: "Builder route check and target intents, from a run",
    description: "Check which builder fits the project and pick the target intents, using a finished run",
    stage: "Analysis and EDA",
    owner: null,
    days: 1,
    after: fs(6),
  },
  {
    n: 8,
    name: "Review packet",
    description:
      "One-page packet: question, approach in three bullets, headline result with confidence, impact arithmetic, what was dropped, open doubts\n" +
      "The builder route check and target intents, so they get reviewed before the build starts\n" +
      "Answers to the three hardest questions a skeptic would ask",
    stage: "Approach Review",
    owner: null,
    days: 1,
    after: [[6, "FS"], [7, "FF"]],
  },
  { n: 9, name: "Hold review and record outcome", description: "", stage: "Approach Review", owner: "Josh", days: 1, after: fs(8) },
  {
    n: 10,
    name: "Revisions and delta note",
    description:
      "Make the changes from the review\n" +
      "Send a short \"what changed and why\" note plus the updated packet for an async check (same-day turnaround)\n" +
      "If the review asked for nothing, mark the stage's tasks not needed",
    stage: "Initial Revisions",
    owner: null,
    days: 2,
    after: fs(9),
  },
  { n: 11, name: "Async re-check", description: "", stage: "Initial Revisions", owner: "Josh", days: 1, after: [[10, "FF"]] },
  { n: 12, name: "Send build request and run files", description: "", stage: "Initiate Cognigy Build", owner: null, days: 1, after: fs(11) },
  {
    n: 13,
    name: "Walkthrough done, request confirmed enough to start",
    description:
      "Send the build request and the run files the builder needs\n" +
      "Walk Jake through it and answer questions\n" +
      "After this, the flow can still change but not the builder or the target intents",
    stage: "Initiate Cognigy Build",
    owner: null,
    days: 1,
    after: fs(12),
  },
  { n: 14, name: "Build scope lock (builder and intents)", description: "", stage: "Initiate Cognigy Build", owner: "Jake", days: 1, after: fs(12) },
  {
    n: 15,
    name: "Storyline, deck, deck check, email",
    description:
      "Write the storyline before any slides: situation, problem, finding, impact, recommendation\n" +
      "One headline per slide that states the takeaway, not the topic\n" +
      "Build the deck with the existing deck skill and email it to reviewer",
    stage: "Deck Review",
    owner: null,
    days: 1,
    after: fs(13),
  },
  { n: 16, name: "Deck feedback", description: "Make any changes from reviewer feedback", stage: "Deck Review", owner: "Josh", days: 1, after: fs(15) },
  { n: 17, name: "Analysis and Insights Review (reviewing team)", description: "", stage: "Manager Review", owner: null, days: 1, after: [[16, "FS"], [18, "FF"]] }, // PLACEHOLDER duration
  { n: 18, name: "Review deck, meet if needed", description: "", stage: "Manager Review", owner: "Trish", days: 1, after: fs(16) },
  { n: 19, name: "Ship decision", description: "Ship it in AutoInsights, yes or no", stage: "Signoff", owner: "Brett", days: 2, after: fs(18) },
  {
    n: 20,
    name: "Handoff package passes contract checks",
    description:
      "Refactor the script to the integration contract\n" +
      "Write HANDOFF.md: entry point, inputs, outputs, modes supported, runtime and cost on real data, known limits\n" +
      "Attach the validation report\n" +
      "Add a tiny synthetic fixture so the feature can run in the offline smoke test",
    stage: "Handoff",
    owner: null,
    days: 1,
    after: fs(19),
  },
  { n: 21, name: "Package Accepted", description: "", stage: "Handoff", owner: "Josh", days: 1, after: fs(20) },
  {
    n: 22,
    name: "Integrated, output matches expected CSV",
    description:
      "Only when the flow needs an AutoInsights output that isn't in the run yet; otherwise mark this stage's tasks complete\n" +
      "Vendor the AIRE's module unchanged and write a bridge that feeds it the run's own data\n" +
      "Wire it into the right modes, add a skip option, add it to the build lists\n" +
      "Version bump and changelog entry\n" +
      "Run a real customer through it and check the output against the expected-output CSV: same columns, order and types",
    stage: "Integration",
    owner: "Josh",
    days: 4,
    after: fs(21),
  },
  {
    n: 23,
    name: "Version, changelog, build, deploy",
    description: "Smoke test, build, deploy. The output is now in every customer run",
    stage: "Integration",
    owner: "Josh",
    days: 1,
    after: fs(22),
  },
  { n: 24, name: "Flow design from the build request", description: "", stage: "Cognigy Build", owner: "Jake", days: 2, after: fs(14) },
  { n: 25, name: "Flow built from the request", description: "", stage: "Cognigy Build", owner: "Jake", days: 2, after: fs(24) },
  { n: 26, name: "Flow review (with department head)", description: "", stage: "Cognigy Build", owner: "Jake", days: 1, after: fs(25) },
  { n: 27, name: "Refine flow based on feedback", description: "", stage: "Cognigy Build", owner: "Jake", days: 1, after: fs(26) },
  { n: 28, name: "Second flow review (with GTM and others)", description: "", stage: "Cognigy Build", owner: "Jake", days: 1, after: fs(27) },
  { n: 29, name: "Refine flow based on GTM feedback (if any)", description: "", stage: "Cognigy Build", owner: "Jake", days: 1, after: fs(28) },
  {
    n: 30,
    name: "Final run in, flow rebuilt from it",
    description:
      "Flow rebuilt with the final version of the run files\n" +
      "If the flow needs an AutoInsights output (Integration stage), also depend on \"Version, changelog, build, deploy\"",
    stage: "Final Build",
    owner: "Jake",
    days: 2,
    after: fs(21, 29),
  },
  {
    n: 31,
    name: "Caveats walkthrough",
    description:
      "The AIRE walks the builder through anything the numbers shouldn't be used for (for example rates that are floors, not estimates)",
    stage: "Final Build",
    owner: null,
    days: 1,
    after: [[30, "FF"]],
  },
  { n: 32, name: "Final flow review and confirmation", description: "Final review with Brett", stage: "Final Build", owner: "Jake", days: 1, after: fs(30) },
  { n: 33, name: "Published to the customer's Cognigy project", description: "", stage: "Publish", owner: "Jake", days: 1, after: fs(32) }, // PLACEHOLDER duration
  { n: 34, name: "Flow tested in the customer's project", description: "", stage: "Publish", owner: "Jake", days: 1, after: fs(33) }, // PLACEHOLDER duration
  {
    n: 35,
    name: "Spot-check and builder version recorded",
    description: "Spot-check the flow against that customer's run folder\nRelease noted in Praxis with the builder version it was built with",
    stage: "Publish",
    owner: "Josh",
    days: 1,
    after: [[34, "FF"]],
  },
  {
    n: 36,
    name: "Product write-up and walkthrough",
    description:
      "Product-facing write-up: what the flow does, how to read it, known limits and caveats\n" +
      "Walkthrough with the product owner\n" +
      "Record lessons from the project for the next AIRE",
    stage: "Productization",
    owner: null,
    days: 5,
    after: fs(35),
  },
  { n: 37, name: "Product ownership accepted", description: "", stage: "Productization", owner: "Trish", days: 5, after: fs(36) },
];

async function main() {
  const payload = {
    template_name: TEMPLATE_NAME,
    tracks: [TRACK_B],
    tasks: TASKS.map((t) => ({
      local_id: `t${t.n}`,
      name: t.name,
      description: t.description,
      stage: t.stage,
      default_responsible: t.owner,
      default_priority: "Medium" as const,
      estimate_hours: days(t.days),
      ...(t.complexity ? { complexity_estimate_hours: t.complexity } : {}),
      dependencies: t.after.map(([n, type]) => ({ predecessor_local_id: `t${n}`, type })),
    })),
  };

  const existing = (await TemplateRepository.getByTrack(TRACK_B)).find((t) => t.template_name === TEMPLATE_NAME);
  if (existing) {
    const template = await updateTemplate(existing.template_id, payload);
    console.log(`Updated template "${template.template_name}" (${template.template_id}) — now ${template.tasks.length} tasks.`);
    return;
  }

  const users = await UserRepository.getAll();
  const admin = users.find((u) => u.role === "Admin") ?? users[0];
  if (!admin) throw new Error("No users found — create at least one user before seeding.");
  const template = await createTemplate(payload, { createdBy: admin.user_id as UserId });
  console.log(`Created template "${template.template_name}" (${template.template_id}) with ${template.tasks.length} tasks.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
