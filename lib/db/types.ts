/**
 * Shared TypeScript interfaces for every entity persisted by the IIM
 * application. These types are the single source of truth used by:
 *
 *   - the data access layer in `lib/db/*` (repository function signatures);
 *   - API routes that accept or return entity payloads;
 *   - React components that render entity data.
 *
 * Field definitions follow the data model in Section 4 of the design
 * document. ID formats and enum values are reproduced verbatim from the
 * doc so the JSON store can be inspected and hand-edited without a schema
 * mismatch.
 *
 * When the storage backend is swapped from JSON files to a database
 * (Phase 2, Section 10), these interfaces become the input to the schema
 * generator (Prisma, Drizzle, etc.) and remain the contract that every
 * caller of `lib/db/*` depends on.
 */

// ---------------------------------------------------------------------------
// Branded ID aliases
// ---------------------------------------------------------------------------
//
// IDs are plain strings at runtime, but the format depends on the entity:
//
//   ProjectId     `YYYY-NNN`     e.g. `2026-001`
//   TaskId        `YY-NNNN`      e.g. `26-0001`
//   UserId        UUID
//   IdeaId        UUID
//   TemplateId    UUID
//   NotificationId, DecisionEntryId  UUID
//
// We alias them as plain `string` here rather than branded types so JSON
// round-trips work without runtime tagging. The format is enforced by the
// repository's `create` function, not by the type system.

export type ProjectId = string;
export type TaskId = string;
export type UserId = string;
export type IdeaId = string;
export type TemplateId = string;
export type NotificationId = string;
export type DecisionEntryId = string;
export type AuditEntryId = string;
export type ProjectGroupId = string;
export type UseCaseId = string;
export type NiceProductId = string;
export type ReleaseCaveatId = string;

/** ISO 8601 timestamp string (e.g. `2026-04-23T14:30:00Z`). */
export type IsoTimestamp = string;

/** ISO 8601 date string (calendar date, no time component). */
export type IsoDate = string;

// ---------------------------------------------------------------------------
// Enums (Section 4 + Appendix C)
// ---------------------------------------------------------------------------

/**
 * Project Type (Section 4.1).
 *
 * The values listed below are the fixed set every IIM deployment ships
 * with — unlike `application_product`/`program`/`track`, this enum is
 * not currently wired into the admin enum-extension mechanism
 * (`settings.enum_extensions`); the runtime list is just
 * `PROJECT_TYPES` in `lib/projects/display.ts`.
 *
 * "New Application" and "New Prototype" were retired and consolidated
 * into "New Capability"; existing projects were backfilled by
 * `supabase/migrations/0026_project_type_new_capability.sql`.
 *
 * Type-level note: we declare this as `"<literal>" | (string & {})` so
 * TypeScript still surfaces the built-in values in autocomplete and
 * narrowing, but the type also accepts arbitrary strings (e.g. legacy
 * data, or values entered before a future code change). The
 * `(string & {})` indirection is the standard trick to avoid the
 * compiler collapsing the union back into bare `string`.
 *
 * Code that branches on a specific built-in literal (e.g. health.ts
 * comparing status to "Blocked") continues to work unchanged because
 * those literals are still members of the union.
 */
export type ProjectType =
  | "New Capability"
  | "New Feature"
  | "Enhancement"
  | "Validation"
  | "Admin"
  | (string & {});

/**
 * What kind of visualization deliverable this project involves. Fixed
 * list, not admin-extensible (unlike status/priority/application_product/
 * program/track) — same `"<literal>" | (string & {})` trick as
 * `ProjectType` for forward-compatible narrowing. Required on every
 * project; see `VISUALIZATION_TYPES` in `lib/projects/display.ts`.
 */
export type VisualizationType =
  | "Data Only"
  | "Function Update"
  | "New Visualization"
  | "New Page"
  | "New Cognigy Build"
  | "None"
  | (string & {});

export type Priority =
  | "Critical"
  | "High"
  | "Medium"
  | "Low"
  | (string & {});

export type ProjectStatus =
  | "Not Started"
  | "Pending Assignment"
  | "In Planning"
  | "In Progress"
  | "Blocked"
  | "On Hold"
  | "Delayed"
  | "Deployed"
  | "Services Validation"
  | "Completed"
  | "Canceled"
  | (string & {});

/**
 * Project Stage — formerly "Phase". Track-scoped: every track's stage list
 * starts with "Qualification", then "Prioritization", and ends with
 * "Productization" (see `stagesForTrack` in `lib/projects/display.ts`),
 * with track-specific stages in between. Because the valid set depends on
 * another field (`Project.track`), this isn't modeled as a fixed literal
 * union — just `string`, like `track`/`program`/`application_product`.
 *
 * The seven old fixed-lifecycle values (Planning, Data Modeling,
 * Application Development, Customer Validation, Deployment Readiness,
 * Handover, Closeout) were retired in favor of per-track stages. Existing
 * projects on a retired value were left as-is (not backfilled) — they
 * just aren't offered as a choice going forward.
 */
export type ProjectStage = string;

export type TaskStatus =
  | "Not Started"
  /**
   * Task has a Finish-to-Start predecessor that isn't yet complete.
   * Set automatically when an FS dependency is added to a Not
   * Started task; cleared automatically when every FS predecessor
   * reaches Complete (mirrors the existing unblock cascade for the
   * runtime `blocker_*` fields). Manually editable like any other
   * status. Distinct from "Blocked" — which means "currently stuck
   * for some reason that needs to be addressed."
   */
  | "Awaiting Dependency"
  | "In Progress"
  | "Blocked"
  | "Delayed"
  | "On Hold"
  /**
   * Work is done being actively worked and is now awaiting review or
   * sign-off. Parked like "On Hold" / "Delayed" — not terminal (the
   * task isn't Complete yet) and not in the default open-work flow, but
   * still on the table. Set and cleared manually.
   */
  | "Under Review"
  | "Complete"
  | "Canceled";

export type ComplexityScore = "Low" | "Medium" | "High" | "Very High";

export type HealthScore = "Red" | "Yellow" | "Green";

export type DocumentLinkType =
  | "GitHub Repo"
  | "GitHub PR"
  | "Confluence"
  | "Network Drive"
  | "SharePoint"
  | "Figma"
  | "Miro"
  | "Jira Issue"
  | "External"
  | "Other";

export type DependencyType = "Blocks Start" | "Blocks Stage";

export type DecisionType =
  | "Scope Change"
  | "Priority Change"
  | "Timeline Change"
  | "Resource Change"
  | "Technical Decision"
  | "Other";

export type NotificationType =
  | "TaskAssigned"
  | "TaskDueSoon"
  | "TaskOverdue"
  | "ProjectBlocked"
  | "DependencyBlocked"
  | "HealthScoreChanged"
  | "IdeaStatusChanged"
  | "Mentioned";

export type NotificationEntityType = "Project" | "Task" | "Idea";

export type NotificationDelivery = "InAppOnly" | "EmailAndInApp" | "Off";

export type IdeaUrgency = "Low" | "Medium" | "High" | "Critical";

export type IdeaStatus =
  | "New"
  | "Under Review"
  | "Approved"
  | "Rejected"
  | "Converted";

export type UserRole = "Admin" | "Project Lead" | "Team Member" | "Viewer";

// ---------------------------------------------------------------------------
// Shared embedded shapes
// ---------------------------------------------------------------------------

/**
 * A labeled link to an external resource (repository, doc, design file, etc).
 * Stored as an array on Project and Task records (Section 5.14).
 */
export interface DocumentLink {
  label: string;
  url: string;
  link_type: DocumentLinkType;
  added_by: UserId;
  added_at: IsoTimestamp;
}

/**
 * Detailed dependency record stored on the dependent project. Section 4.1
 * places this on the Project itself rather than in a separate join table,
 * which keeps the JSON store at the seven files defined in Section 3.3.
 */
export interface ProjectDependency {
  upstream_id: ProjectId;
  type: DependencyType;
  /** Required only when `type` is `"Blocks Stage"`; null otherwise. */
  required_stage: ProjectStage | null;
}

/**
 * External dependency on something we don't own — a Jira ticket in
 * another team's project, a vendor commitment, a SaaS feature
 * request. Distinct from `ProjectDependency` (which is
 * project→project inside Praxis) because there's no internal record
 * to point at and the resolution criterion isn't "reaches a phase"
 * — it's "the external team marks it done."
 *
 * Stored as an array on the Project record. Each entry carries the
 * minimum the team needs to remember the dependency exists and
 * follow up on it. The whole shape is loosely structured (free-text
 * fields) because external systems vary wildly.
 */
export type ExternalDependencyStatus = "Open" | "In Progress" | "Resolved";

export interface ExternalDependency {
  external_dependency_id: string;
  /** Short title — e.g. "Search API v2 wildcards". */
  label: string;
  /** Optional long-form context. */
  description: string;
  /** Who's responsible upstream — team name, vendor, person, etc. */
  owner: string;
  /** Optional link to a tracking item (Jira, GitHub issue, vendor portal). */
  url: string | null;
  status: ExternalDependencyStatus;
  /** Expected resolution date if upstream gave one; null otherwise. */
  target_date: IsoDate | null;
  created_at: IsoTimestamp;
  /** UserId who added the dependency. `null` for legacy / system seeds. */
  created_by: UserId | null;
  /** Set when status transitions to Resolved; null while still Open / In Progress. */
  resolved_at: IsoTimestamp | null;
}

/**
 * One snapshot of a project's health score. Stored as a rolling array on
 * the Project record (Section 5.13). Capped to roughly 30 entries by the
 * repository write path.
 */
export interface HealthScoreSnapshot {
  date: IsoDate;
  score: HealthScore;
}

/**
 * A single entry in a project's status history (panel "Status" tab,
 * shown newest-first). Recorded each time the project's `status`
 * changes — service layer in `lib/projects/service.ts` appends an
 * entry inside `updateProject` when the incoming patch flips the
 * field.
 *
 * `changed_by` is the canonical UserId; `changed_by_name` carries the
 * display name at the time of the change so the panel can render
 * "by Jane Doe" without joining against `users.json`. If the user
 * record is later renamed or removed, the historical entry still
 * shows the name they had when they made the change. `null` for
 * system-driven updates (cron, migrations).
 *
 * `previous_status` is denormalized for clarity in the UI ("Open →
 * In Progress") and to make the history readable even if intermediate
 * entries are ever pruned.
 *
 * `summary` is an optional free-text note the user can attach when
 * making the change (e.g. "Stalled waiting on legal review"). It's
 * archived alongside the status so the history shows *why* alongside
 * *what*. Always trimmed; empty/whitespace-only values are stored as
 * `null`.
 */
export interface StatusHistoryEntry {
  changed_at: IsoTimestamp;
  status: ProjectStatus;
  previous_status: ProjectStatus | null;
  changed_by: UserId | null;
  changed_by_name: string | null;
  summary: string | null;
}

/**
 * A user-defined custom field added through the Admin Console (Section 5.19).
 * Custom field *definitions* live in `AppSettings.custom_field_definitions`;
 * the *values* are stored on each project keyed by the definition's `key`.
 */
export type CustomFieldType = "text" | "number" | "date" | "boolean" | "select";

export interface CustomFieldDefinition {
  key: string;
  label: string;
  type: CustomFieldType;
  /** Populated only when `type === "select"`. */
  options?: string[];
  required?: boolean;
}

/** Per-user notification preferences (Section 5.12). */
export type NotificationPreferences = Record<
  NotificationType,
  NotificationDelivery
>;

// ---------------------------------------------------------------------------
// Project (Section 4.1)
// ---------------------------------------------------------------------------

/**
 * One outcome a project is meant to deliver. `text` is required
 * free-form; `product` and `type` are optional tags, each either null
 * or a current value from the admin-managed vocabularies
 * (`AppSettings.outcome_products` / `outcome_types`).
 */
export interface ProjectOutcome {
  id: string;
  text: string;
  product: string | null;
  type: string | null;
  /**
   * Which project delivers this outcome. `{ kind: "self" }` = the project
   * the outcome sits on; `{ kind: "project", project_id }` = another
   * project (e.g. a Cognigy build); `null`/absent = not yet planned. Status
   * of the outcome is read from the delivery project's stage. "self" is a
   * kind rather than the project's own ID because a new project has no ID
   * until it's inserted. See `lib/projects/outcome-delivery.ts`.
   */
  delivery?: OutcomeDelivery | null;
}

export type OutcomeDelivery =
  | { kind: "self" }
  | { kind: "project"; project_id: ProjectId };

export interface Project {
  /** `YYYY-NNN` — auto-incremented within the year of creation. */
  project_id: ProjectId;
  name: string;
  /** Full description; consumed by the AI complexity scorer (Section 5.16). */
  description: string;
  /**
   * Free-form text describing what "done" looks like for this
   * project — acceptance criteria, deliverable list, success metric.
   * The description says "what we're doing"; this says "how we'll
   * know we're done". Empty string when the lead hasn't set one yet.
   */
  definition_of_done: string;
  /**
   * Free-text block: what this project supports (the initiative, goal or
   * capability it contributes to). Ideally documented before analysis;
   * never required. Empty string when unset.
   */
  supports: string;
  /**
   * Free-text block: the qualitative benefits of this project. May hold
   * several points in one block. Not a KPI structure — ROI is computed
   * per customer in each analysis. Rolls up to the use case in the UI.
   */
  benefits: string;
  /** e.g. `"Automated Insights"`, `"Complaints"`. Free-form. */
  application_product: string;
  /**
   * Top-level workstream grouping — which program this project belongs
   * to (e.g. "Innovation", "Complaints", "UI Maintenance"). Orthogonal to
   * `application_product` (which part of the product) — drives program-
   * scoped Roadmap/Velocity/Work in Progress views. Admin-curatable via
   * the same enum-extension mechanism as `application_product`; ships
   * with "Innovation" as the default for existing/new projects.
   */
  program: string;
  /**
   * Which delivery track this project belongs to (e.g. "Track A -
   * Dashboard/visualization"). Orthogonal to `program`/`application_product`
   * — a separate categorization axis. Admin-curatable via the same
   * enum-extension mechanism (see `SYSTEM_TRACKS` in
   * `lib/projects/display.ts`); ships with three built-ins and defaults
   * new projects to the first one when omitted.
   */
  track: string;
  project_type: ProjectType;
  /** What kind of visualization deliverable this project involves. Required. */
  visualization_type: VisualizationType;
  /**
   * Which of the five organizational objectives (`OBJECTIVES` in
   * `lib/projects/display.ts`) this project primarily serves. Required
   * going forward (`lib/projects/service.ts` rejects a create, or an
   * update that would leave it unset) but the type stays nullable: no
   * migration backfilled existing rows, so a legacy project can still be
   * `null` at rest until the next time someone edits it — same
   * convention as `Task.estimate_hours`.
   *
   * Unlike Track/Program, this is a fixed, non-admin-extensible list —
   * the five objectives are a stable taxonomy, not a per-deployment
   * customization point.
   */
  primary_objective: string | null;
  /**
   * Additional objectives this project also serves, beyond the primary
   * one. Optional; the service layer drops the primary value from this
   * list if it's ever duplicated here, so a project's impact isn't
   * double-counted against the same objective in a rollup view.
   */
  secondary_objectives: string[];
  date_added: IsoDate;
  priority: Priority;
  status: ProjectStatus;
  stage: ProjectStage;
  /**
   * When the project entered its current stage — stamped by a database
   * trigger whenever `stage` changes (migration 0042). Drives "days in
   * stage". Absent until that migration is applied.
   */
  stage_entered_at?: IsoTimestamp;
  /**
   * When the project first reached Productization (or a later stage) —
   * stamped by a database trigger (migration 0043). The Velocity dashboard
   * measures delivery from this date. Null until the project ships.
   */
  productization_reached_at?: IsoTimestamp | null;
  primary_stakeholders: string[];
  project_lead: UserId;
  /** Who leads the visualization deliverable; same shape as `project_lead`. "" = unassigned. */
  visualization_lead?: string;
  /** Mix of UserIds and free-form names is permitted (Section 4.1). */
  additional_resources: string[];
  /**
   * Per-resource allocation as a percent of their time committed to
   * this project (0-100). Keyed by the same strings used in
   * `additional_resources`, plus the project_lead. Missing entries
   * fall back to `AppSettings.resource_settings.default_allocation_percent`
   * — so a project that's never had allocations set still produces
   * sensible workload numbers.
   *
   * Stored as a flat map (not paired with the names array) so adding
   * or removing a resource doesn't have to keep two arrays in sync.
   * The Resources page reads it through a helper that defaults
   * silently; the project form exposes it via a small inline editor.
   */
  resource_allocations: Record<string, number>;
  /** Surfaced in the UI as "Target Application Deployment Date". */
  target_date: IsoDate | null;
  /**
   * Deadline for the separate executable's deployment, distinct from
   * `target_date` ("Target Application Deployment Date"). Feeds the
   * `final_logic_process_handoff` milestone (2 business days prior) in
   * `lib/projects/milestones.ts`.
   */
  target_executable_deployment_date: IsoDate | null;

  /**
   * Free-form outcomes this project is meant to deliver. Each is a
   * short text statement, optionally tagged with a product and a type
   * drawn from the admin-managed `outcome_products` / `outcome_types`
   * vocabularies on the settings singleton. Empty array when none set.
   */
  outcomes: ProjectOutcome[];

  /**
   * Ids of the outcomes of this project's USE CASE that it supports (see
   * `UseCaseOutcome`). Only ever references the use case the project
   * belongs to; empty when it belongs to none. Maintained by
   * `lib/use-cases/service.ts` (reconcile) and validated on write.
   */
  use_case_outcome_ids: string[];

  /**
   * Ids of the NiCE products this project aligns to (`NiceProduct`). Only
   * ever references products of the use case the project belongs to; empty
   * when it belongs to none. Maintained by `lib/use-cases/service.ts`
   * (reconcile) and validated on write.
   */
  nice_product_ids: string[];

  // ---- AI fields (Section 5.16) ----
  ai_complexity_score: ComplexityScore | null;
  /** Free-form, e.g. `"4-6 weeks"`. */
  ai_time_estimate: string | null;

  // ---- Roadmap fields (Section 5.4 / 5.5 / 5.7) ----
  /** Free-form bucket for Kanban grouping, e.g. `"Now"`, `"Sprint 12"`. */
  roadmap_bucket: string | null;
  /**
   * Planned (or actual) start date for the project. Surfaced in the UI
   * as "Start date" — `roadmap_timeline_start` is the original storage
   * name from when this field only fed the Timeline view. It is now
   * a first-class planning input:
   *
   *   - The Now/Next/Later view uses it as the primary signal for
   *     bucket placement (start ≤ ~14d → Now; ≤ ~90d → Next; else
   *     Later). Without it, the view falls back to status + target
   *     date heuristics.
   *   - The Timeline (Gantt) view uses it for the bar's left edge.
   *   - The Capacity view uses it to tile resource assignments.
   *   - The Velocity dashboard uses it (when present) to compute
   *     cycle time, distinct from the lead-time metric (which uses
   *     `date_added`).
   *
   * Optional. The system auto-sets this to today when a project
   * transitions out of "Not Started" into an active status (In
   * Progress / Blocked / Delayed) AND the field is currently null —
   * intentionally not overwriting any value the user already set.
   */
  roadmap_timeline_start: IsoDate | null;

  // ---- Future integration (Section 8) ----
  github_issue_id: string | null;
  jira_issue_id: string | null;

  // ---- Health score (Section 5.13) ----
  health_score: HealthScore | null;
  /** Rolling 30-day history for the sparkline. */
  health_score_history: HealthScoreSnapshot[];

  /**
   * Append-only log of every `status` change, newest-first by service
   * convention. Surfaced on the project panel's "Status" tab. Each
   * entry records who made the change, when, and what the prior value
   * was — gives the team a paper trail for "why did this go from In
   * Progress back to Blocked?" without needing to scrape decisions.
   */
  status_history: StatusHistoryEntry[];

  // ---- Key capability ----
  /**
   * Flags this project as a strategic "key capability" surfaced on the
   * Key Capabilities dashboard. Any project can be flagged; the
   * dashboard shows all flagged projects. Defaults false.
   */
  is_key_capability: boolean;
  /**
   * Calendar quarter this key capability is committed to, as
   * `"YYYY-Q1".."YYYY-Q4"`, or null when it's a key capability that
   * hasn't been slotted into a quarter yet. At most two key-capability
   * projects may share a quarter through 2026, three from 2027 (enforced in the service layer).
   * Only meaningful when `is_key_capability` is true.
   */
  key_capability_quarter: string | null;

  // ---- Dependencies (Section 5.10) ----
  /** Denormalized convenience: upstream IDs only. Mirror of `dependencies`. */
  depends_on: ProjectId[];
  /** Source of truth for dependency type and required phase. */
  dependencies: ProjectDependency[];
  /**
   * Things we're waiting on that live outside Praxis — Jira tickets
   * on other teams, vendor deliveries, SaaS feature requests, etc.
   * Distinct from `dependencies` (which references other Praxis
   * projects) because there's no internal record to link to.
   */
  external_dependencies: ExternalDependency[];

  // ---- Other ----
  document_links: DocumentLink[];
  /** Admin-defined custom field values, keyed by `CustomFieldDefinition.key`. */
  custom_fields: Record<string, string | number | boolean | null>;
  created_by: UserId;
  updated_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Task (Section 4.2)
// ---------------------------------------------------------------------------

/**
 * Standard project-management dependency types between tasks. These
 * are planning relationships (how the work is structurally tied
 * together) — distinct from `Task.blocker_*`, which expresses
 * "currently prevented from moving forward."
 *
 *   FS — Finish-to-Start:  predecessor must finish before this starts.
 *   SS — Start-to-Start:   predecessor must start before this starts.
 *   FF — Finish-to-Finish: predecessor must finish before this finishes.
 *   SF — Start-to-Finish:  predecessor must start before this finishes.
 */
export type TaskDependencyType = "FS" | "SS" | "FF" | "SF";

/**
 * One predecessor relationship stored on the dependent task. Each
 * task carries an array; the successor side is computed (look up
 * tasks whose dependencies include me) if/when we surface it. We
 * deliberately don't dual-write both sides — that doubles the
 * write surface and creates consistency questions on every add /
 * remove. Cross-project predecessors are allowed by construction.
 */
export interface TaskDependency {
  predecessor_task_id: TaskId;
  type: TaskDependencyType;
}

/**
 * The two project deployment-date fields a task can drive — see
 * `Task.drives_project_date`. A closed set today, but kept as its own
 * named type (rather than inlined) so a future addition is a one-line
 * change here, not a hunt through every call site.
 */
export type DrivenProjectDateField = "target_date" | "target_executable_deployment_date";

export interface Task {
  /** `YY-NNNN` — auto-incremented. */
  task_id: TaskId;
  project_id: ProjectId;
  task_name: string;
  detailed_description: string;
  status: TaskStatus;
  priority: Priority;
  /**
   * Which stage of the parent project's delivery track this task belongs
   * to — one of `stagesForTrack(project.track)` in
   * `lib/projects/display.ts`. Required on every task; the create form
   * starts it blank (no default) so it's a deliberate choice rather than
   * an easy-to-miss pre-fill. Existing tasks were backfilled to their
   * project's stage at the time the field was introduced.
   */
  stage: string;
  responsible: UserId;
  /** Mix of UserIds and free-form names is permitted (Section 4.2). */
  additional_assignees: string[];
  target_date: IsoDate | null;
  blocked: boolean;
  blocker_issue_task: string;
  /**
   * What kind of thing is blocking this task. `null` when the task
   * isn't blocked or when the user hasn't classified the blocker
   * (older records, free-text-only entries). Drives the form-modal
   * picker: "task" → show a Task picker, "project" → show a Project
   * picker, "other" → free-text only.
   */
  blocker_type: "task" | "project" | "other" | null;
  /** Set when `blocker_type === "task"`. */
  blocker_task_id: TaskId | null;
  /** Set when `blocker_type === "project"`. */
  blocker_project_id: ProjectId | null;
  comments: string;
  /**
   * Append-only log of comment edits — recorded each time the
   * `comments` field changes, for the same audit-trail reason as
   * project status history. Newest is appended last; the UI reverses
   * for display. Each entry stores the full comment text at that
   * point so consumers can see what was said when, even if comments
   * are later cleared.
   */
  comment_history: TaskCommentEntry[];
  /**
   * Append-only log of key findings recorded on the task. Unlike
   * `comments` (a single evolving field), each finding is a discrete
   * entry with its own timestamp and author, and `html` holds
   * sanitized rich content (may include tables) so pasted formatting
   * is preserved. Newest is appended last; the UI reverses for display.
   */
  key_findings: KeyFindingEntry[];
  document_links: DocumentLink[];
  /**
   * Planning-style predecessor relationships. Separate from
   * `blocker_*` (runtime "stuck") — see TaskDependencyType for the
   * four standard types. Empty array when the task has no
   * predecessors. The successor side is computed on demand by
   * scanning every task's `dependencies` for the current task ID.
   */
  dependencies: TaskDependency[];
  /**
   * Time estimate in hours. Decimal allowed (0.5 = 30 minutes, 1.25 = 75
   * minutes). Surfaced in the Tasks table, task form, and quick view;
   * deliberately NOT factored into the Velocity dashboard at this point —
   * task-level estimates aren't yet a system of record we'd want roll-up
   * reporting against. Drives the auto-calculated due date
   * (`lib/tasks/schedule.ts`).
   *
   * Required going forward (`lib/tasks/service.ts` rejects a create, or
   * an update that would leave it unset) but the type stays nullable: no
   * migration backfilled existing rows, so a legacy task can still be
   * `null` at rest until the next time someone edits it, at which point
   * the service forces a value to be supplied.
   *
   * The field is named `estimate_hours` rather than just `hours` so a
   * future `actual_hours` (recorded after the task completes, for
   * estimation-accuracy tracking) has an obvious place to live.
   */
  estimate_hours: number | null;
  /**
   * When true, the auto-calculated due date (`lib/tasks/schedule.ts`)
   * snaps forward to the next Friday if the normal estimate/dependency
   * calculation doesn't already land on one. For release-calendar
   * milestone tasks (e.g. executable/application deployment) landing on
   * the wrong weekday isn't cosmetic — it breaks the release cadence.
   * Defaults false; today only ever set by template instantiation, not
   * directly user-editable.
   */
  friday_anchor: boolean;
  /**
   * When set, this task's due date is computed as exactly
   * `business_days` business days after the referenced task's own
   * (possibly Friday-snapped) due date — overriding the normal
   * dependency-chain calculation for DATE purposes only. The ordinary
   * `dependencies` array, if any, still drives FS-cascade auto-status
   * behavior as usual; this field only affects date math. Used to keep
   * two release-calendar milestones an exact number of business days
   * apart regardless of how many intermediate tasks sit between them.
   * Null for ordinary tasks.
   */
  fixed_lag_business_days_after: {
    task_id: TaskId;
    business_days: number;
  } | null;
  /**
   * When set, this task's due date drives the named field on its parent
   * project — kept in sync automatically (`lib/tasks/service.ts`'s
   * `syncProjectDateFromTask`) whenever the task's due date is set or
   * changes, whether from a manual edit or a schedule recompute. Only
   * syncs while the task has a due date; never clears the project field.
   *
   * This is deliberately a plain, per-task tag rather than anything
   * track-specific in code: each track's template tags whichever task
   * represents that milestone (e.g. Track A's "Application deployed"),
   * so a future track's equivalent task just needs the same tag set via
   * the Templates Admin editor — no code change required.
   */
  drives_project_date: DrivenProjectDateField | null;
  /** Set when the task was instantiated from a TaskTemplate. */
  template_id: TemplateId | null;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

/**
 * One snapshot in a task's comment history. `text` is the full
 * comment value at the time of the change (not a delta), so any
 * single entry can be read in isolation. `previous_text` is
 * denormalized for the UI to show "before / after"; `null` for the
 * first entry on a task.
 */
export interface TaskCommentEntry {
  changed_at: IsoTimestamp;
  text: string;
  previous_text: string | null;
  changed_by: UserId | null;
  changed_by_name: string | null;
}

/**
 * One key finding recorded on a task. `html` is sanitized rich content
 * (see lib/tasks/key-findings.ts) and may include tables, headings, and
 * lists pasted from another source. Each finding is an independent,
 * timestamped, attributed entry. Findings are appended in order; an
 * existing finding's content can be edited in place, in which case the
 * `edited_*` fields record who last revised it and when.
 */
export interface KeyFindingEntry {
  id: string;
  html: string;
  created_at: IsoTimestamp;
  created_by: UserId | null;
  created_by_name: string | null;
  /** Set when the finding has been revised after it was first recorded. */
  edited_at?: IsoTimestamp | null;
  edited_by?: UserId | null;
  edited_by_name?: string | null;
}

// ---------------------------------------------------------------------------
// Project groups — symmetric, named clusters of related projects.
// ---------------------------------------------------------------------------
//
// Distinct from `ProjectDependency` (finish-to-start ordering). A group
// is a metadata-only container expressing "these projects share an
// analysis / dataset / domain context and should be considered
// together when planning." Membership is stored on the group, not on
// each project — the per-project "what groups am I in?" lookup goes
// through a GIN index on `member_project_ids`.
//
// A project can belong to N groups; a group can have N members.

export interface ProjectGroup {
  group_id: ProjectGroupId;
  /** Display name, e.g. "Repeat Call Analysis cluster". */
  name: string;
  /** Free-form context: why these projects are clustered. */
  description: string;
  /** Projects in this group, by `YYYY-NNN` ID. Order is preserved. */
  member_project_ids: ProjectId[];
  /** UserId who created the group. `null` for legacy / system seeds. */
  created_by: UserId | null;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Use cases
// ---------------------------------------------------------------------------
//
// A top-level, admin-defined use case: name + description, associated with
// one or more organizational objectives (the `OBJECTIVES` taxonomy projects
// use for primary/secondary objective), with individually selected member
// projects. Many-to-many with projects. Entirely separate from ProjectGroup.

/**
 * An outcome a use case is meant to achieve. Projects in the use case
 * pick the ones they support (`Project.use_case_outcome_ids`); the id is
 * stable across renames so those picks survive. Distinct from
 * `ProjectOutcome` (what a single project delivers).
 */
export interface UseCaseOutcome {
  id: string;
  text: string;
}

export interface UseCase {
  use_case_id: UseCaseId;
  name: string;
  description: string;
  /**
   * Primary objective, from `OBJECTIVES` (lib/projects/display.ts).
   * Required going forward; nullable for rows migrated without one.
   */
  primary_objective: string | null;
  /**
   * Additional objectives, from `SECONDARY_OBJECTIVE_OPTIONS`. Never
   * duplicates the primary.
   */
  secondary_objectives: string[];
  /**
   * Lever the use case sits under, from `USE_CASE_LEVERS`
   * (lib/projects/display.ts). Null until one is chosen.
   */
  lever: string | null;
  /**
   * Whether the use case is part of the blended assessment (the priority
   * use cases of the Agentic Analytics register).
   */
  in_blended_assessment: boolean;
  /** Projects in this use case, by `YYYY-NNN` ID. Order is preserved. */
  member_project_ids: ProjectId[];
  /** Outcomes this use case is meant to achieve; projects pick which they support. */
  outcomes: UseCaseOutcome[];
  /** NiCE products this use case aligns to (`NiceProduct.product_id`). */
  nice_product_ids: NiceProductId[];
  created_by: UserId | null;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// NiCE products
// ---------------------------------------------------------------------------

/**
 * An admin-managed NiCE product. Never deleted: a retired product is
 * flagged `deprecated`, which hides it from new selections while keeping
 * existing alignments intact.
 */
export interface NiceProduct {
  product_id: NiceProductId;
  name: string;
  description: string;
  deprecated: boolean;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Release caveats
// ---------------------------------------------------------------------------

/**
 * A note on one project, recorded against a specific Application Release
 * (`release_date`, the project's Target Application Deployment Date when
 * written). Documents limitations, assumptions or exceptions so there is a
 * record to refer back to. Several per project+release; each carries its
 * author and timestamps.
 */
export interface ReleaseCaveat {
  caveat_id: ReleaseCaveatId;
  release_date: IsoDate;
  project_id: ProjectId;
  caveat: string;
  created_by: UserId | null;
  created_by_name: string;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Task templates (Section 4.3)
// ---------------------------------------------------------------------------

/**
 * One task definition inside a template.
 *
 * `local_id` is a per-template stable slug (UUID-style). It does NOT survive
 * instantiation — when the template is applied to a project, each task gets a
 * fresh `task_id` from the database. The `local_id` exists only so that
 * `dependencies` inside the template can reference other template tasks in a
 * way that survives reordering, renaming, and round-trip save/reload.
 * Instantiation builds a `local_id → task_id` map and rewrites dependencies.
 *
 * Older template rows (saved before this field existed) may not have a
 * `local_id` on disk. The service backfills one at validate-time so any row
 * that round-trips through the editor comes back with stable IDs.
 */
export interface TaskTemplateItem {
  local_id: string;
  name: string;
  description: string;
  default_priority: Priority;
  /**
   * Which stage this task starts in once instantiated — one of
   * `stagesForTrack(t)` for some `t` in the parent `TaskTemplate.tracks`.
   * Required; there is no fallback at the template-authoring level
   * (mirrors `Task.stage` being required on the runtime record).
   */
  stage: string;
  /**
   * Optional pre-assigned owner (UserId or free-form name, same
   * convention as `Task.responsible`). When null/empty at instantiation
   * time, the created task falls back to the project's `project_lead`
   * rather than being left unassigned.
   */
  default_responsible: string | null;
  /**
   * Time estimate in hours, mirrors `Task.estimate_hours`. Required here
   * (unlike the runtime `Task` field, which stays optional for legacy
   * rows) — templates are a small, admin-curated set with no backfill
   * burden, and this value drives the instantiated task's due-date
   * calculation (`lib/tasks/schedule.ts`), so it can't be left blank.
   * Represents the Medium-complexity duration; see
   * `complexity_estimate_hours` for tasks that vary by tier.
   */
  estimate_hours: number;
  /**
   * Per-complexity-tier overrides for a task whose duration genuinely
   * scales with project complexity (reference: the EDA task in the
   * Visualization template — Low 4 / Medium 9 / High 19 working days).
   * `estimate_hours` above is always the Medium-complexity value; a
   * project scored at a tier present here uses that value instead.
   * "Very High" and unscored projects fall back to `estimate_hours`.
   * Absent/empty for the common case where duration doesn't vary by
   * complexity.
   */
  complexity_estimate_hours?: Partial<Record<"Low" | "High", number>> | null;
  /**
   * Mirrors `Task.friday_anchor` — carried onto the instantiated task
   * as-is. Absent/false for the common case.
   */
  friday_anchor?: boolean;
  /**
   * Mirrors `Task.fixed_lag_business_days_after`, but points at another
   * task in the SAME template by `predecessor_local_id` (resolved to a
   * real `task_id` at instantiation, same convention as `dependencies`).
   */
  fixed_lag_business_days_after?: {
    predecessor_local_id: string;
    business_days: number;
  } | null;
  /** Mirrors `Task.drives_project_date` — carried onto the instantiated task as-is. */
  drives_project_date?: DrivenProjectDateField | null;
  /** Predecessor relationships against other tasks in the SAME template. */
  dependencies: TemplateDependency[];
}

/**
 * One predecessor relationship inside a template. Uses `predecessor_local_id`
 * (not `predecessor_task_id` as the runtime `Task` does) because template
 * tasks don't have task IDs yet — they're allocated when the template is
 * instantiated against a project.
 */
export interface TemplateDependency {
  predecessor_local_id: string;
  type: TaskDependencyType;
}

export interface TaskTemplate {
  template_id: TemplateId;
  template_name: string;
  /**
   * Delivery tracks this template is offered for during project
   * creation and via "+ From template" on the Tasks pages. Replaces
   * the original `project_types` field — a template applies to N
   * tracks; many real-world templates (closeout checklists, PM
   * handover, etc.) get reused across tracks with no per-track
   * variation. Must contain at least one entry. Values are track ids
   * (`Track.id` — system or admin-added, see `lib/projects/display.ts`
   * and `settings.enum_extensions.track`).
   */
  tracks: string[];
  /** Ordered list of task definitions. Order is preserved on instantiation. */
  tasks: TaskTemplateItem[];
  created_by: UserId;
}

// ---------------------------------------------------------------------------
// Decision log (Section 4.4)
// ---------------------------------------------------------------------------

/**
 * One immutable entry in a project's Decision & Change Log (Section 5.11).
 * Stored in `decisions.json`, scoped to its parent project by `project_id`.
 * Append-only: never updated after creation.
 */
export interface DecisionLogEntry {
  entry_id: DecisionEntryId;
  project_id: ProjectId;
  entry_date: IsoDate;
  decision_summary: string;
  rationale: string;
  made_by: UserId;
  decision_type: DecisionType;
  created_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Audit log (Step 13 — Section 5.19 "Audit Log")
// ---------------------------------------------------------------------------

/**
 * Categories of entities the audit log tracks. Kept narrower than the
 * notification entity types because the audit log also covers admin-only
 * resources (users, settings) that never surface in notifications.
 */
export type AuditEntityType =
  | "Project"
  | "Task"
  | "Idea"
  | "User"
  | "Decision"
  | "Template"
  | "Settings";

/**
 * What happened to the entity. Verbs are kept generic — the granular
 * "what changed" detail goes in `summary`. The action codes feed the
 * filter chips on the audit-log page, so adding a new one means a new
 * chip appears automatically.
 */
export type AuditAction =
  | "create"
  | "update"
  | "delete"
  | "status_change"
  | "convert"
  | "merge"
  | "invite"
  | "deactivate"
  | "activate"
  | "role_change"
  | "password_reset";

/**
 * One row in the audit log. Append-only — entries are never updated or
 * deleted by application code. (A retention policy could prune the file
 * later, mirroring the notifications 90-day purge in Appendix A, but the
 * Step 13 brief doesn't require one.)
 *
 * `actor_id` may be `null` for system-driven changes (cron sweep, seed
 * scripts, migrations). `actor_name` is denormalized for the same reason
 * `StatusHistoryEntry.changed_by_name` is — the page shows "Jane Doe"
 * without joining against `users.json`, and stays readable even if the
 * user is later renamed or deactivated.
 *
 * `summary` is a short, human-readable description of what changed
 * (e.g. `"Status: In Progress → Blocked"`, `"Created project Foo"`).
 * It's the cell shown in the table; longer detail (full diff) isn't
 * captured at this layer — we don't want the audit file to balloon.
 */
export interface AuditLogEntry {
  entry_id: AuditEntryId;
  occurred_at: IsoTimestamp;
  actor_id: UserId | null;
  actor_name: string | null;
  entity_type: AuditEntityType;
  entity_id: string;
  /** Human-readable label for the entity (project name, task name, etc.). */
  entity_label: string;
  action: AuditAction;
  summary: string;
}

// ---------------------------------------------------------------------------
// Notifications (Section 4.5)
// ---------------------------------------------------------------------------

export interface Notification {
  notification_id: NotificationId;
  user_id: UserId;
  type: NotificationType;
  message: string;
  entity_type: NotificationEntityType;
  /** ProjectId, TaskId, or IdeaId depending on `entity_type`. */
  entity_id: string;
  read: boolean;
  created_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Project ideas (Section 4.6)
// ---------------------------------------------------------------------------

export interface ProjectIdea {
  idea_id: IdeaId;
  submitter_name: string;
  submitter_email: string | null;
  idea_name: string;
  description: string;
  urgency: IdeaUrgency;
  requested_target_date: IsoDate | null;
  key_stakeholders: string;
  submitted_at: IsoTimestamp;
  status: IdeaStatus;
  admin_comments: string;
  /** Set when the idea was promoted to a project; null otherwise. */
  converted_to_project_id: ProjectId | null;
  /** Cached Claude analysis from the most recent overlap check. */
  ai_overlap_analysis: string | null;
  /**
   * True when the submitter edited the idea (via their public edit link)
   * after it had already moved past "New" — i.e. a reviewer had engaged
   * with it. Cleared the next time a reviewer updates the idea. Drives the
   * "Edited since review" badge on the admin review surfaces. The raw edit
   * token is never stored on the row (only a hash, server-side); it's not
   * part of this public-facing shape.
   */
  edited_since_review: boolean;
  /**
   * Files attached to the submission. Empty array when none were
   * uploaded. Stored in the `idea-attachments` Supabase Storage
   * bucket (private — admin reviewers download via signed URLs).
   */
  attachments: IdeaAttachment[];
  /**
   * Flags the idea as a minor usability tweak (e.g. one that would help
   * with customer demos) rather than a substantive feature request. Any
   * idea can be flagged; defaults false. Settable by the submitter at
   * submission time or by a reviewer afterward — same rationale as
   * `Project.is_key_capability`.
   */
  is_quality_of_life: boolean;
  /**
   * Flags the idea as a bug or defect report rather than a feature request.
   * Same lifecycle as `is_quality_of_life`: settable by the submitter at
   * submission time or by a reviewer afterward; defaults false.
   */
  is_bug_defect: boolean;
}

/**
 * One file attached to a submitted idea. Original `filename` is
 * preserved for display; `storage_path` is the canonical key inside
 * the `idea-attachments` bucket and is what's used to fetch the file
 * back. The `id` is a UUID generated at upload time so the same
 * filename can be uploaded twice without collision and so deletion
 * of one attachment doesn't touch the others.
 */
export interface IdeaAttachment {
  id: string;
  /** As supplied by the submitter, sanitized but human-readable. */
  filename: string;
  /** Path within the `idea-attachments` bucket. */
  storage_path: string;
  /** MIME type — server-validated against the allowlist on upload. */
  content_type: string;
  size_bytes: number;
  uploaded_at: IsoTimestamp;
}

// ---------------------------------------------------------------------------
// Users (Section 4.7 + Section 6)
// ---------------------------------------------------------------------------

/**
 * Application profile for a signed-in user.
 *
 * Identity (email/password/invite tokens) is owned by Supabase Auth
 * (`auth.users`); this table holds the app-specific fields the rest
 * of the system reads through the session resolver. `user_id` matches
 * `auth.users.id`.
 *
 * The previous regime stored a bcrypt `password_hash`, `invite_token`,
 * and `password_reset_token` here. Those columns were dropped in
 * migration 0002 when identity moved to Supabase Auth — the
 * recovery / invite flows now go through
 * `supabase.auth.admin.generateLink` and Supabase's own email layer.
 */
/**
 * Per-user UI state — not business data, just how this user has arranged
 * their own views. Persisted in the `users.ui_preferences` jsonb column.
 * Everything is optional so an empty `{}` (the column default) is valid.
 */
export interface UserUIPreferences {
  /**
   * Manual ordering of the user's open tasks on the My Tasks "Checklist"
   * view, as an array of task IDs in display order. Tasks not listed here
   * (e.g. created since the last save) fall to the end. IDs that are no
   * longer open are ignored on render and pruned on the next save.
   */
  my_tasks_order?: TaskId[];
}

export interface User {
  user_id: UserId;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  notification_preferences: NotificationPreferences;
  /** Opt-in for the daily digest email instead of per-event delivery. */
  digest_mode: boolean;
  /**
   * Per-user UI state (My Tasks checklist order, …). Optional at the type
   * level because rows read before migration 0011 won't carry it; callers
   * default to `{}`.
   */
  ui_preferences?: UserUIPreferences;
  /**
   * Restricts which programs (Section: project `program` field) this
   * user's projects/tasks views include. Null means unrestricted — sees
   * every program. Per-user rather than per-role: two users sharing a
   * role may need different program access.
   */
  allowed_programs: string[] | null;
  /**
   * Default program view when `allowed_programs` grants more than one
   * program. Null means no explicit preference has been set. Moot when
   * `allowed_programs` has exactly one entry — that one is always the
   * default regardless of this field.
   */
  primary_program: string | null;
  created_at: IsoTimestamp;
  updated_at: IsoTimestamp;
}

/**
 * Public-facing user shape. Historically this stripped secret fields
 * (`password_hash`, invite/reset tokens). Those fields no longer
 * exist on `User`, so the public shape is now identical — kept as a
 * type alias so call sites that use it stay clear about intent.
 */
export type PublicUser = User;

// ---------------------------------------------------------------------------
// App settings (single object in settings.json)
// ---------------------------------------------------------------------------

/** Health score thresholds, configurable in the Admin Console (Section 5.13). */
export interface HealthScoreThresholds {
  /** Percent of tasks blocked-or-overdue at or above which score is Yellow. */
  yellow_blocked_or_overdue_pct: number;
  /** Percent at or above which score is Red. */
  red_blocked_or_overdue_pct: number;
  /** Days of inactivity that trigger Yellow. */
  yellow_inactivity_days: number;
  /** Days remaining to target_date at or below which Yellow is considered. */
  yellow_target_date_proximity_days: number;
  /** Open-task percentage paired with target proximity to qualify for Yellow. */
  yellow_open_tasks_pct: number;
  /**
   * Percent of *open* tasks whose own target_date falls within
   * `yellow_target_date_proximity_days` at or above which the project
   * scores Yellow (HLTH-02). Distinct from `yellow_open_tasks_pct`,
   * which is paired with the *project's* target_date — this trigger
   * fires when individual tasks have nearby deadlines, even when the
   * project itself has none. Default 30% mirrors §5.13's narrative.
   */
  yellow_due_soon_tasks_pct: number;
}

/** Branding applied to PPTX exports (Section 5.9). */
export interface BrandingConfig {
  logo_url: string | null;
  primary_color: string;
  secondary_color: string;
  font: string;
}

/** Org-wide notification defaults, applied to new users (Section 5.12). */
export interface NotificationDefaults {
  per_type: NotificationPreferences;
  digest_mode: boolean;
}

/**
 * One saved Kanban board configuration (Section 5.5).
 *
 * Users can save the current set of column-defining and swimlane fields under
 * a name and recall it later. The set of supported `column_field` /
 * `swimlane_field` values is enumerated in `lib/roadmap/kanban-fields.ts`;
 * we keep the storage shape loose (string keys) so the settings file stays
 * forward-compatible if the field list grows.
 *
 * `column_order` is optional and only meaningful for `column_field`
 * "roadmap_bucket": it locks the left-to-right order of user-defined buckets,
 * since those don't have a natural enum ordering. For all other column
 * fields the order is derived from the enum definition.
 */
export interface SavedKanbanConfig {
  config_id: string;
  name: string;
  /** The Project field that defines columns. */
  column_field: string;
  /** Optional second-axis grouping; null means single-axis Kanban. */
  swimlane_field: string | null;
  /** Per-column WIP cap, keyed by column value. Empty when unused. */
  wip_limits: Record<string, number>;
  /**
   * Manual order for `roadmap_bucket` columns. Empty when not in use or
   * when `column_field` is a fixed-enum field.
   */
  column_order: string[];
  created_by: UserId;
  created_at: IsoTimestamp;
}

/**
 * Stored mapping of role -> permission keys (Section 4.7).
 *
 * Defined here as a string-keyed map rather than importing the typed
 * `PermissionKey` from `lib/auth/role-permissions` to avoid a circular
 * dependency between `lib/db` and `lib/auth`. The auth layer normalizes
 * this object on read against its catalog and replaces any unknown keys
 * with the documented defaults — so a hand-edited settings.json can't
 * crash the app.
 *
 * Admin's entry is informational; the runtime always treats Admin as
 * having every permission, regardless of what's stored.
 */
export type RolePermissionsMap = Record<UserRole, string[]>;

/**
 * The extensible project-record enums an Admin can grow at runtime. Each
 * has a code-defined set of "system" values (locked, semantically
 * load-bearing) plus an admin-curated list of additional values.
 *
 * Stored under `settings.enum_extensions[<key>]`. The dropdowns merge
 * the system list with the active (non-archived) extensions so admins
 * can grow each dimension without a code change.
 *
 *   - status:               extra workflow states beyond the eight built-ins
 *   - priority:             extra priority bands beyond Critical/High/Medium/Low
 *   - application_product:  Application/Product values (no built-ins; the
 *                           system ships with an empty list and admins
 *                           own every entry)
 *   - program:              top-level workstreams beyond the three built-ins
 *   - track:                delivery tracks beyond the three built-ins
 *
 * Stage is *not* one of these — its valid set depends on `track`, so it's
 * governed by `stagesForTrack` in `lib/projects/display.ts` (a per-track
 * code list) rather than a single flat admin-curated list.
 */
export type ExtensibleEnumKey =
  | "status"
  | "priority"
  | "application_product"
  | "program"
  | "track";

/**
 * One admin-added value for an extensible enum.
 *
 * `id` is immutable; it's the string actually stored on Project records
 * and tested by code paths that branch on a specific value. `label` is
 * editable and is what users see in dropdowns and badges. We keep them
 * separate so an Admin can rename ("Triage" → "Initial Review") without
 * orphaning every project that's already on that value.
 *
 * `archived` hides a value from new dropdowns while preserving display
 * for projects that still reference it. Use archive instead of delete
 * for any value that has been used in production data; deletion is only
 * safe for never-used values.
 */
export interface EnumExtension {
  id: string;
  label: string;
  archived: boolean;
  /**
   * Optional metadata. Different enums use different fields; the renderer
   * picks what's relevant. Unused fields are simply absent.
   */
  description?: string;
  /** For status: whether this status counts as "open" in the default Projects filter. */
  is_open?: boolean;
  /** For status: whether reaching this status closes the project (Completed/Canceled-like). */
  is_terminal?: boolean;
  /**
   * For priority: rank (lower = more urgent). Used to sort by priority and
   * to place admin-added priorities into the existing Critical(0)/High(1)/
   * Medium(2)/Low(3) ordering.
   */
  rank?: number;
  created_by: UserId | null;
  created_at: IsoTimestamp;
}

/** Per-enum container. Built-in values are NOT stored here. */
export type EnumExtensionsMap = Record<ExtensibleEnumKey, EnumExtension[]>;

export interface AppSettings {
  health_score_thresholds: HealthScoreThresholds;
  branding: BrandingConfig;
  notification_defaults: NotificationDefaults;
  /** Admin-defined custom field schema applied to all projects. */
  custom_field_definitions: CustomFieldDefinition[];
  /** Named, reusable Kanban board configurations (Section 5.5). */
  kanban_configs: SavedKanbanConfig[];
  /**
   * Per-role permission grants. Edited from Admin Console → Roles &
   * permissions. Seeded from `DEFAULT_ROLE_PERMISSIONS` on first run.
   */
  role_permissions: RolePermissionsMap;
  /**
   * Admin-added values for the extensible project enums (status,
   * priority, application_product, program, track). Edited from Admin
   * Console → Project values. Empty arrays for every key on first run.
   */
  enum_extensions: EnumExtensionsMap;
  /**
   * Workload-bucket and performance-score thresholds for the
   * Insights → Resources page. Edited from Admin Console →
   * Resource thresholds. Mirrors `health_score_thresholds` shape so
   * the matrix editor can reuse the same form pattern.
   */
  resource_settings: ResourceSettings;
  /**
   * User-facing labels for the four strategic-position buckets used by
   * the Projects table column, the Kanban card badge, and the bubble
   * chart's quadrants. Each project maps to one of these four buckets
   * by `priority × ai_complexity_score`. Keys are stable internal
   * identifiers; values are the strings shown to users. Editable from
   * Admin Console → Portfolio quadrants.
   */
  portfolio_quadrants: PortfolioQuadrantLabels;
  /**
   * Per-feature Bedrock model selection. Editable from Admin Console
   * → AI. Each key holds the model ID passed to InvokeModel / Converse
   * — either a bare foundation-model ID or a cross-region inference
   * profile ID (`global.…`, `us.…`, etc). The Admin AI page pulls the
   * live list from Bedrock so the picker reflects what the account
   * can actually invoke.
   */
  ai_config: AiConfig;
  /**
   * Admin-managed vocabulary for project outcome "product" tags (e.g.
   * "Cognigy"). Edited from Admin Console → Configuration → Outcomes.
   * Plain label list; empty on first run.
   */
  outcome_products: string[];
  /**
   * Admin-managed vocabulary for project outcome "type" tags (e.g.
   * "automation"). Edited from Admin Console → Configuration →
   * Outcomes. Plain label list; empty on first run.
   */
  outcome_types: string[];
}

/**
 * Bedrock model assignment for each AI-driven feature.
 *
 * The three features map cleanly to the three "AI Advisor" use cases
 * in §5.18 of the design doc:
 *
 *   estimate    — complexity + time estimate for a single project.
 *                 Runs on every project save that touches the
 *                 description; bounded, low-cost; defaults to the
 *                 cheapest/fastest model available.
 *   prioritize  — ranks all open projects with reasoning. Run
 *                 on-demand from the Projects page; the model needs
 *                 to reason across the whole project list, so this
 *                 defaults to a mid-tier reasoning model.
 *   overlap     — compares one submitted idea against the existing
 *                 project + idea corpus. Similar reasoning shape to
 *                 prioritize; low volume; defaults to the same
 *                 mid-tier model.
 *
 * All three model IDs may be the same in practice — the only reason
 * for three independent fields is so an admin can promote estimate
 * to a stronger model (or demote prioritize to a cheaper one)
 * without affecting the others.
 */
export interface AiConfig {
  estimate_model_id: string;
  prioritize_model_id: string;
  overlap_model_id: string;
  /**
   * document — generates long-form docs (PRFAQs, Confluence articles)
   * from a project + an authored skill. On-demand, low volume; defaults
   * to the same mid-tier reasoning model as prioritize / overlap since
   * long-form output rewards it.
   */
  document_model_id: string;
}

// =============================================================================
// Document generation (PRFAQs, Confluence articles, …)
// =============================================================================

/** Deterministic transforms applied to a scalar input before injection. */
export type DocumentInputTransform = "to_quarter" | "list";

/**
 * What an input pulls from the generation context. "scalar" (the
 * default) reads a single project field via `source`; the others format
 * structured grounding data — the project's outcomes, its tasks, the
 * latest key finding per task, its decision log, the originating idea, or
 * the fetched content of its GitHub Markdown document links — into a text
 * block so the model can ground on real information instead of inventing.
 */
export type DocumentInputKind =
  | "scalar"
  | "outcomes"
  | "originating_idea"
  | "tasks"
  | "task_findings"
  | "decisions"
  | "document_links";

/**
 * One bound input on a document skill. For `kind: "scalar"` (the
 * default), `source` is a dot-path into the project (e.g.
 * "project.description") and `transform` runs in code before injection
 * so derived values (a quarter from a date) are never left to the model.
 * For the richer kinds, `source` is unused and the generator formats the
 * corresponding data.
 */
export interface DocumentInputSpec {
  source?: string;
  label: string;
  required: boolean;
  transform?: DocumentInputTransform;
  kind?: DocumentInputKind;
}

export type DocumentInputSpecMap = Record<string, DocumentInputSpec>;

/** One section of a document outline. */
export interface DocumentOutlineSection {
  heading: string;
  /** Word style hint used when rendering — "Heading1" | "Heading2". */
  style?: string;
  guidance?: string;
  /** For FAQ-style sections: one sub-heading per question, in order. */
  questions?: string[];
  format?: "bullets";
}

/**
 * An authored "skill" bundle read by the document generator. Tuned
 * externally and imported; `version` + `is_active` version prompts so a
 * new version supersedes the old without losing history (one active
 * version per `key`).
 */
export interface DocumentSkill {
  id: string;
  key: string;
  name: string;
  /** e.g. "PRFAQ — {feature_name}". Placeholders resolve from inputs. */
  title_pattern: string | null;
  /** Per-skill model override; null falls back to ai_config.document_model_id. */
  model_id: string | null;
  instructions: string;
  /** Shared product context, reusable across doc types. */
  product_profile: string | null;
  /** Gold-standard example — a structure anchor, not content to copy. */
  example: string | null;
  inputs: DocumentInputSpecMap;
  outline: DocumentOutlineSection[];
  version: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * A persisted, AI-generated summary of the key findings across a
 * project's tasks. One per project (keyed by project_id); regenerating
 * overwrites it. `summary_md` is GitHub-Flavored Markdown. The
 * `source_*` counts record how much fed the summary at generation time,
 * so the UI can hint when new findings have since been added.
 */
export interface ProjectFindingSummary {
  project_id: ProjectId;
  summary_md: string;
  model_id: string;
  source_task_count: number;
  source_finding_count: number;
  generated_by: UserId | null;
  generated_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export type GeneratedDocumentStatus =
  | "draft"
  | "reviewed"
  | "published"
  | "approved";

/** One rendered section of a generated document. */
export interface GeneratedSection {
  heading: string;
  style?: string;
  markdown: string;
}

/** Token usage accumulated across a document's section calls. */
export interface GenerationUsage {
  input_tokens: number;
  output_tokens: number;
}

/**
 * A document produced from a project + a skill. Saved on generation so
 * it can be edited, regenerated, and later published; `confluence_*`
 * fields populate once the publish path lands.
 */
export interface GeneratedDocument {
  id: string;
  project_id: ProjectId;
  skill_key: string;
  skill_version: number;
  title: string;
  markdown: string;
  sections: GeneratedSection[];
  status: GeneratedDocumentStatus;
  model_id: string;
  usage: GenerationUsage;
  confluence_page_id: string | null;
  confluence_url: string | null;
  created_by: UserId | null;
  created_at: string;
  updated_at: string;
}

/**
 * The four strategic-position bucket labels. Keys are fixed; values
 * are admin-customizable. The bucket assignment is determined by
 * priority and complexity, NOT by the label string — admins can
 * rename "Quick Win" to "Easy Wins" without changing which projects
 * land in that bucket.
 *
 * Bucket definitions (priority × ai_complexity_score):
 *   quick_win    — High/Critical priority, Low/Medium complexity
 *   major_bet    — High/Critical priority, High/Very High complexity
 *   fill_in      — Low/Medium priority, Low/Medium complexity
 *   deprioritize — Low/Medium priority, High/Very High complexity
 *
 * Projects without a complexity score (AI hasn't run) are bucketed
 * as "unknown" and rendered with a "—" label in the UI; they're
 * not assigned to one of the four labeled buckets.
 */
export interface PortfolioQuadrantLabels {
  quick_win: string;
  major_bet: string;
  fill_in: string;
  deprioritize: string;
}

// ---------------------------------------------------------------------------
// Resource insights settings
// ---------------------------------------------------------------------------

/**
 * Tunable inputs for the workload + performance scores used on the
 * Insights → Resources page. Editable from Admin Console →
 * Resource thresholds.
 *
 * The workload score is a weighted sum of contributing factors; the
 * thresholds slice it into four buckets (light / balanced / heavy /
 * overloaded). The performance score is a simpler 0-1 composite of
 * on-time rate and blocked-day rate, sliced into Red / Yellow /
 * Green.
 *
 * No factor is hardcoded — every weight and every threshold sits
 * here so admins can tune for the team's reality (no resource is
 * 100% dedicated; weights and thresholds need flexibility).
 */
export interface ResourceSettings {
  /**
   * Default `allocation_percent` to apply to a project assignment
   * when one isn't explicitly set. 50% reflects the user's stated
   * reality that no resource is fully dedicated. Set to 100 for
   * teams where projects monopolize a person's time.
   */
  default_allocation_percent: number;
  /**
   * Workload score weights — multiplied against each contributing
   * count and summed to produce the per-resource workload score.
   * Tweak to change which factor matters most.
   */
  workload_weights: {
    /** Per active-project assignment, scaled by allocation_percent / 100. */
    project_assignment: number;
    /** Per open task. Multiplied by the task's priority weight below. */
    open_task: number;
    /** Per past-due task. Adds on top of the open_task contribution. */
    past_due_task: number;
    /** Per task where this resource is the bottleneck for someone else. */
    bottleneck_task: number;
    /** Project complexity multipliers (per active project). */
    complexity_low: number;
    complexity_medium: number;
    complexity_high: number;
    complexity_very_high: number;
    /** Task priority multipliers. */
    priority_critical: number;
    priority_high: number;
    priority_medium: number;
    priority_low: number;
  };
  /**
   * Bucket thresholds. A resource's workload score is sliced as:
   *   < light_max          → Light
   *   < balanced_max       → Balanced
   *   < heavy_max          → Heavy
   *   ≥ heavy_max          → Overloaded
   */
  workload_buckets: {
    light_max: number;
    balanced_max: number;
    heavy_max: number;
  };
  /**
   * Performance score thresholds. Score is a 0-1 composite:
   *   on_time_rate × performance_weights.on_time
   * + (1 - blocked_rate) × performance_weights.blocked_inverse
   *
   * Score ≥ green_min → Green, ≥ yellow_min → Yellow, else Red.
   */
  performance_weights: {
    on_time: number;
    blocked_inverse: number;
  };
  performance_thresholds: {
    green_min: number;
    yellow_min: number;
  };
  /**
   * Performance window in days. Tasks completed in this many days
   * back are the population for the on-time / blocked-rate math.
   * Default 90 — long enough for statistical signal, short enough
   * to reflect *current* performance.
   */
  performance_window_days: number;
}

/** Default ResourceSettings — used to seed settings.json and as a
 * fallback when the stored object is missing fields (e.g. older
 * settings from before this feature shipped). */
export const DEFAULT_RESOURCE_SETTINGS: ResourceSettings = {
  default_allocation_percent: 50,
  workload_weights: {
    project_assignment: 25,
    open_task: 1,
    past_due_task: 5,
    bottleneck_task: 8,
    complexity_low: 0.75,
    complexity_medium: 1,
    complexity_high: 1.5,
    complexity_very_high: 2,
    priority_critical: 4,
    priority_high: 2,
    priority_medium: 1,
    priority_low: 0.5,
  },
  workload_buckets: {
    light_max: 25,
    balanced_max: 60,
    heavy_max: 90,
  },
  performance_weights: {
    on_time: 0.6,
    blocked_inverse: 0.4,
  },
  performance_thresholds: {
    green_min: 0.75,
    yellow_min: 0.5,
  },
  performance_window_days: 90,
};
