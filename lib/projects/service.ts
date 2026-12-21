/**
 * Project service layer.
 *
 * Section 8 of the design document calls out that all project create/update
 * flows must go through a service layer rather than touching the repository
 * directly from API routes, so the future GitHub Projects / Jira sync can
 * be inserted in one place. We're establishing that boundary now even though
 * the AI and integration calls themselves come in later steps.
 *
 * Two responsibilities live here today:
 *
 *   1. Validate the inbound payload against the schema in Section 4.1 —
 *      the API route only checks "is the body JSON"; we enforce the
 *      enum values, required fields, and custom-field shape.
 *   2. Optionally fire the AI complexity estimation hook (Section 5.16)
 *      once Step 6 wires it up. Today this is a no-op pass-through with
 *      a clearly marked extension point.
 *
 * The repository functions stay the source of truth for storage; this
 * file does NOT reach into JSON files or duplicate any of the persistence
 * logic. It just orchestrates.
 */

import { keyCapabilityCapacity } from "@/lib/key-capabilities";
import {
  ProjectRepository,
  SettingsRepository,
  TaskRepository,
  UserRepository,
  type ComplexityScore,
  type CreateProjectInput,
  type CustomFieldDefinition,
  type DocumentLink,
  type ExternalDependency,
  type Priority,
  type Project,
  type ProjectDependency,
  type ProjectOutcome,
  type AppSettings,
  type ProjectId,
  type ProjectStatus,
  type ProjectType,
  type StatusHistoryEntry,
  type Task,
  type TaskStatus,
  type UpdateProjectInput,
  type UserId,
} from "@/lib/db";
import { UseCaseRepository } from "@/lib/db";
import {
  DependencyValidationError,
  findCycle,
  reconcileDependsOn,
  validateDependencies,
} from "@/lib/projects/dependencies";
import {
  OBJECTIVES,
  SECONDARY_OBJECTIVE_OPTIONS,
  PROJECT_TYPES,
  VISUALIZATION_TYPES,
  closedOutStage,
  stagesForTrack,
  stageTransitionSetsStartDate,
} from "@/lib/projects/display";
import { randomUUID } from "node:crypto";
import {
  collectDeliveryTargetIds,
  normalizeDelivery,
} from "@/lib/projects/outcome-delivery";
import { validateProjectOutcomeIds } from "@/lib/use-cases/outcomes";
import { validateProjectProductIds } from "@/lib/products/logic";
import {
  LinkValidationError,
  validateDocumentLinks,
} from "@/lib/projects/links";
import {
  ExternalDependencyValidationError,
  validateExternalDependencies,
} from "@/lib/projects/external-dependencies";
import { invalidateVelocityCache } from "@/lib/velocity/cache";
import { audit, summarizeChanges } from "@/lib/audit/service";
import { todayIso } from "@/lib/db/store";
import { isAiEnabled } from "@/lib/ai/feature-flag";
import { estimateComplexity as runAiEstimate } from "@/lib/ai/estimate";
import { isFriday, subtractBusinessDays } from "@/lib/projects/milestones";
import { rescheduleProjectTasks, unlinkDrivenProjectDate } from "@/lib/tasks/service";

/**
 * Minimum business-day gap required between the two deployment dates —
 * "the executable release for a visualization must be complete one week
 * before the Application deployment date." 5 business days = a full
 * work week.
 */
const MIN_EXECUTABLE_LEAD_BUSINESS_DAYS = 5;

// ---------------------------------------------------------------------------
// Constants — Status / Priority remain local because the service still
// gates payloads against the system-defined values (extensions are
// validated separately via the enum_extensions check). Project type now
// reads from the canonical list in lib/projects/display.ts so additions
// like the "Admin" type don't need to be repeated here. Stage is validated
// via `stagesForTrack(track)` since its valid set depends on the project's
// track rather than being a single fixed list.
// ---------------------------------------------------------------------------

const PRIORITIES: Priority[] = ["Critical", "High", "Medium", "Low"];

const COMPLEXITY_SCORES: ComplexityScore[] = [
  "Low",
  "Medium",
  "High",
  "Very High",
];

const PROJECT_STATUSES: ProjectStatus[] = [
  "Not Started",
  "Pending Assignment",
  "In Planning",
  "In Progress",
  "Blocked",
  "On Hold",
  "Delayed",
  "Deployed",
  "Services Validation",
  "Completed",
  "Canceled",
];

/** Status values that count as "open" in the default Projects-page view. */
export const OPEN_PROJECT_STATUSES: ProjectStatus[] = [
  "Not Started",
  "Pending Assignment",
  "In Planning",
  "In Progress",
  "Blocked",
  "On Hold",
  "Delayed",
  "Deployed",
  "Services Validation",
];

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

/**
 * Inbound shape for project creation. All fields are optional/loose at the
 * type level; `validateCreate` narrows to a `CreateProjectInput` and throws
 * if the payload doesn't conform.
 */
export interface ProjectCreatePayload {
  name?: unknown;
  description?: unknown;
  definition_of_done?: unknown;
  supports?: unknown;
  benefits?: unknown;
  application_product?: unknown;
  program?: unknown;
  track?: unknown;
  project_type?: unknown;
  visualization_type?: unknown;
  primary_objective?: unknown;
  secondary_objectives?: unknown;
  priority?: unknown;
  status?: unknown;
  stage?: unknown;
  primary_stakeholders?: unknown;
  project_lead?: unknown;
  visualization_lead?: unknown;
  additional_resources?: unknown;
  /**
   * Optional per-resource allocation percentages. Keys are the same
   * names / user_ids used in `additional_resources` (or the project
   * lead). Values are 0-100. Missing keys fall back to the org-wide
   * default at read time.
   */
  resource_allocations?: unknown;
  target_date?: unknown;
  target_executable_deployment_date?: unknown;
  roadmap_bucket?: unknown;
  roadmap_timeline_start?: unknown;
  custom_fields?: unknown;
  /**
   * Optional: a `TaskTemplate.template_id` to auto-apply on creation.
   * Stripped from the persisted record — the template's tasks are
   * instantiated as separate Task records (Section 5.19).
   */
  template_id?: unknown;
  /**
   * Step 6 (Section 5.10): two equivalent shapes are accepted.
   * - `dependencies`: full ProjectDependency[] (type + required_stage per row)
   * - `depends_on`:   string[] of upstream IDs; types default to "Blocks Start"
   * If both are present, `dependencies` wins.
   */
  dependencies?: unknown;
  depends_on?: unknown;
  /** Step 6 (Section 5.14): array of {label, url, link_type}. */
  document_links?: unknown;
  /**
   * External dependencies — things outside Praxis we're waiting on
   * (Jira tickets on other teams, vendor work, etc.). Array of
   * `ExternalDependency`-shaped objects; new entries omit the id and
   * created-at fields and the validator stamps them in.
   */
  external_dependencies?: unknown;
  /**
   * Free-form project outcomes. Array of `{ text, product?, type? }`;
   * `text` is required, `product`/`type` are optional and validated
   * against the admin-managed vocabularies. New entries omit `id` and
   * the validator stamps one in.
   */
  outcomes?: unknown;
  /**
   * Ids of the outcomes of the project's use case that it supports. Must be
   * outcomes of the use case the project belongs to (empty if it belongs to
   * none, which includes a project being created — use case membership is
   * set from the use case side). Omit to leave unchanged.
   */
  use_case_outcome_ids?: unknown;
  /**
   * Ids of the NiCE products the project aligns to. Must be products of the
   * use case the project belongs to (empty if it belongs to none). Omit to
   * leave unchanged. Not accepted on create — the use case is set after.
   */
  nice_product_ids?: unknown;
  /**
   * Create-only: the use case the new project joins. The project is added to
   * the use case's members and takes its objectives (so the objectives sent
   * with the payload are overwritten for a use case that has a primary
   * objective). Must be an existing use case.
   */
  use_case_id?: unknown;
}

export interface ProjectUpdatePayload extends ProjectCreatePayload {
  ai_complexity_score?: unknown;
  ai_time_estimate?: unknown;
  /**
   * Optional free-text note attached to a status change. Only
   * persisted when the patch actually flips `status`; if the caller
   * passes `status_summary` without changing `status`, it's silently
   * dropped (no orphan entries in the history). Trimmed; empty /
   * whitespace-only values become `null`.
   */
  status_summary?: unknown;
}

/**
 * Validate and normalize the outcomes array. Each entry needs non-empty
 * `text`; `product` / `type` are optional and, when present, must be a
 * current value in the admin-managed vocabulary (blank/absent → null).
 * Preserves an existing `id` or stamps a fresh one.
 */
function shapeOutcomes(
  raw: unknown,
  settings: Pick<AppSettings, "outcome_products" | "outcome_types">,
  delivery: { ownId?: ProjectId; knownProjectIds: ReadonlySet<string> },
): ProjectOutcome[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new ValidationError("outcomes must be an array.");
  }
  const products = new Set(settings.outcome_products);
  const types = new Set(settings.outcome_types);

  return raw.map((item, i) => {
    if (!item || typeof item !== "object") {
      throw new ValidationError(`outcomes[${i}] must be an object.`);
    }
    const o = item as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text.trim() : "";
    if (!text) {
      throw new ValidationError(`outcomes[${i}].text is required.`);
    }

    const tag = (value: unknown, field: string, allowed: Set<string>) => {
      if (value === undefined || value === null || value === "") return null;
      if (typeof value !== "string") {
        throw new ValidationError(`outcomes[${i}].${field} must be a string.`);
      }
      const v = value.trim();
      if (v === "") return null;
      if (!allowed.has(v)) {
        throw new ValidationError(
          `outcomes[${i}].${field} "${v}" is not a valid ${field}. Add it under Admin → Configuration → Outcomes first.`,
        );
      }
      return v;
    };

    const link = normalizeDelivery(o.delivery, delivery.ownId, delivery.knownProjectIds);
    if (!link.ok) {
      throw new ValidationError(`outcomes[${i}].${link.error}`);
    }

    return {
      id: typeof o.id === "string" && o.id.trim() ? o.id : randomUUID(),
      text,
      product: tag(o.product, "product", products),
      type: tag(o.type, "type", types),
      delivery: link.value,
    };
  });
}

/** Validate the use case outcome picks against `allowed` (null = project is in no use case). */
function shapeUseCaseOutcomeIds(
  raw: unknown,
  allowed: ReadonlySet<string> | null,
): string[] {
  const result = validateProjectOutcomeIds(raw, allowed);
  if (!result.ok) throw new ValidationError(result.error);
  return result.value;
}

/**
 * IDs of the projects an outcomes payload links to that actually exist —
 * resolved up front so `shapeOutcomes` can stay synchronous.
 */
async function existingDeliveryTargets(raw: unknown): Promise<Set<string>> {
  const found = new Set<string>();
  await Promise.all(
    collectDeliveryTargetIds(raw).map(async (id) => {
      if (await ProjectRepository.getById(id)) found.add(id);
    }),
  );
  return found;
}

function asString(value: unknown, field: string, opts: { trim?: boolean } = {}): string {
  if (typeof value !== "string") {
    throw new ValidationError(`${field} must be a string.`);
  }
  return opts.trim === false ? value : value.trim();
}

function asOptionalString(value: unknown, field: string): string {
  if (value === undefined || value === null) return "";
  return asString(value, field);
}

function asNullableDate(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") {
    throw new ValidationError(`${field} must be an ISO date string or null.`);
  }
  // Accept either YYYY-MM-DD or full ISO; we normalize to date-only here so
  // the JSON file stays consistent with how the seed data is shaped.
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    throw new ValidationError(`${field} must be in YYYY-MM-DD format.`);
  }
  return trimmed.slice(0, 10);
}

/**
 * The two deployment dates must each land on a Friday (the release
 * calendar's cadence), and the executable must be at least
 * `MIN_EXECUTABLE_LEAD_BUSINESS_DAYS` business days ahead of the
 * application date ("the executable release ... complete one week
 * before the Application deployment date"). Each check only runs
 * against a date that's actually set — a null field isn't an error,
 * it's just not scheduled yet.
 */
function validateDeploymentDates(
  targetDate: string | null,
  targetExecutableDate: string | null,
): void {
  if (targetDate && !isFriday(targetDate)) {
    throw new ValidationError(
      `target_date (${targetDate}) must fall on a Friday.`,
    );
  }
  if (targetExecutableDate && !isFriday(targetExecutableDate)) {
    throw new ValidationError(
      `target_executable_deployment_date (${targetExecutableDate}) must fall on a Friday.`,
    );
  }
  if (targetDate && targetExecutableDate) {
    const latestAllowed = subtractBusinessDays(
      targetDate,
      MIN_EXECUTABLE_LEAD_BUSINESS_DAYS,
    );
    if (targetExecutableDate > latestAllowed) {
      throw new ValidationError(
        `target_executable_deployment_date (${targetExecutableDate}) must be at least ${MIN_EXECUTABLE_LEAD_BUSINESS_DAYS} business days before target_date (${targetDate}).`,
      );
    }
  }
}

function asEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new ValidationError(
      `${field} must be one of: ${allowed.join(", ")}.`,
    );
  }
  return value as T;
}

function asStringArray(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new ValidationError(`${field} must be an array of strings.`);
  }
  return value.map((v, i) => {
    if (typeof v !== "string") {
      throw new ValidationError(`${field}[${i}] must be a string.`);
    }
    return v.trim();
  });
}

/**
 * Like `asStringArray`, but every entry must be one of `allowed` — used
 * for `secondary_objectives` (a selectable-only list, not free text).
 * Duplicates collapse to one entry.
 */
function asEnumArray<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new ValidationError(`${field} must be an array.`);
  }
  const seen = new Set<string>();
  const out: T[] = [];
  for (let i = 0; i < value.length; i++) {
    const v = value[i];
    if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) {
      throw new ValidationError(
        `${field}[${i}] must be one of: ${allowed.join(", ")}.`,
      );
    }
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v as T);
  }
  return out;
}

/**
 * Validate the values supplied for admin-defined custom fields against the
 * registered definitions. Unknown keys are dropped silently — a definition
 * could have been removed since the project was last edited, and we don't
 * want stale form data to make a save fail.
 */
function validateCustomFields(
  raw: unknown,
  definitions: CustomFieldDefinition[],
): Record<string, string | number | boolean | null> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ValidationError("custom_fields must be an object.");
  }
  const out: Record<string, string | number | boolean | null> = {};
  const defByKey = new Map(definitions.map((d) => [d.key, d]));
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const def = defByKey.get(key);
    if (!def) continue; // drop unknown keys
    if (value === null || value === "") {
      if (def.required) {
        throw new ValidationError(
          `Custom field "${def.label}" is required.`,
        );
      }
      out[key] = null;
      continue;
    }
    switch (def.type) {
      case "text":
        if (typeof value !== "string") {
          throw new ValidationError(`Custom field "${def.label}" must be text.`);
        }
        out[key] = value;
        break;
      case "number": {
        const n = typeof value === "number" ? value : Number(value);
        if (!Number.isFinite(n)) {
          throw new ValidationError(
            `Custom field "${def.label}" must be a number.`,
          );
        }
        out[key] = n;
        break;
      }
      case "boolean":
        out[key] = Boolean(value);
        break;
      case "date":
        out[key] = asNullableDate(value, `custom_fields.${key}`);
        break;
      case "select":
        if (
          typeof value !== "string" ||
          !(def.options ?? []).includes(value)
        ) {
          throw new ValidationError(
            `Custom field "${def.label}" must be one of: ${(def.options ?? []).join(", ")}.`,
          );
        }
        out[key] = value;
        break;
    }
  }
  // Required fields that weren't supplied at all.
  for (const def of definitions) {
    if (def.required && !(def.key in out)) {
      throw new ValidationError(`Custom field "${def.label}" is required.`);
    }
  }
  return out;
}

/**
 * Validate `resource_allocations` — a `Record<string, number>` map
 * keyed by resource identifier (UserId or free-text name) with
 * 0-100 percentages as values.
 *
 * Empty / missing input becomes `{}`. Bad shapes (array, non-object)
 * throw. Bad values (non-numeric, out of range) throw with the
 * offending key in the message so the client form can highlight it.
 *
 * We don't enforce that keys must appear in `additional_resources`
 * — the lead is also a valid key, and the form may stage edits in
 * different order. The roster reads through `lookupAllocationPercent`
 * which only consults entries that match a known resource anyway,
 * so stale keys are harmless.
 */
function validateResourceAllocations(
  raw: unknown,
): Record<string, number> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ValidationError("resource_allocations must be an object.");
  }
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key !== "string" || key.length === 0) continue;
    const trimmed = key.trim();
    if (!trimmed) continue;
    if (value === null || value === undefined || value === "") {
      // Treat clear-to-empty as "delete this key" — let the default
      // apply at read time. Skipping the assignment achieves that.
      continue;
    }
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      throw new ValidationError(
        `resource_allocations["${trimmed}"] must be a number between 0 and 100.`,
      );
    }
    out[trimmed] = n;
  }
  return out;
}

async function validateAndShape(
  payload: ProjectCreatePayload,
  ctx: { createdBy: UserId },
): Promise<CreateProjectInput> {
  const settings = await SettingsRepository.get();
  const name = asString(payload.name, "name");
  if (!name) throw new ValidationError("name is required.");
  const description = asOptionalString(payload.description, "description");
  const definition_of_done = asOptionalString(
    payload.definition_of_done,
    "definition_of_done",
  );
  const supports = asOptionalString(payload.supports, "supports");
  const benefits = asOptionalString(payload.benefits, "benefits");
  const application_product = asString(
    payload.application_product,
    "application_product",
  );
  if (!application_product) {
    throw new ValidationError("application_product is required.");
  }
  // Not enum-gated against settings.enum_extensions.program (same as
  // application_product) — defaults to "Innovation" when omitted/blank
  // rather than requiring every caller to specify it.
  const program = asOptionalString(payload.program, "program") || "Innovation";
  // Not enum-gated against settings.enum_extensions.track (same as
  // program/application_product) — defaults to the first built-in track
  // when omitted/blank rather than requiring every caller to specify one.
  const track =
    asOptionalString(payload.track, "track") ||
    "Track A - Dashboard/visualization";
  const project_type = asEnum(payload.project_type, PROJECT_TYPES, "project_type");
  const visualization_type = asEnum(
    payload.visualization_type,
    VISUALIZATION_TYPES,
    "visualization_type",
  );
  // Required — every project ties back to one organizational objective.
  const primary_objective = asEnum(
    payload.primary_objective,
    OBJECTIVES,
    "primary_objective",
  );
  // The primary value is dropped from secondary if duplicated there,
  // rather than rejected — a UI slip shouldn't block the whole save, and
  // double-counting the same objective in a rollup view is the thing
  // we're actually guarding against.
  const secondary_objectives = asEnumArray(
    payload.secondary_objectives,
    SECONDARY_OBJECTIVE_OPTIONS,
    "secondary_objectives",
  ).filter((o) => o !== primary_objective);
  const priority = asEnum(payload.priority, PRIORITIES, "priority");
  const status = asEnum(payload.status, PROJECT_STATUSES, "status");
  const stage = asEnum(payload.stage, stagesForTrack(track), "stage");
  // Mirror updateProject's terminal-status rule: a project created
  // directly as Completed or Canceled is already closed out (at
  // Productization, or where it already is if that's past it).
  const effectiveStage =
    status === "Completed" || status === "Canceled"
      ? closedOutStage(track, stage)
      : stage;
  const primary_stakeholders = asStringArray(
    payload.primary_stakeholders,
    "primary_stakeholders",
  );
  const project_lead = asOptionalString(payload.project_lead, "project_lead");
  const visualization_lead = asOptionalString(
    payload.visualization_lead,
    "visualization_lead",
  );
  const additional_resources = asStringArray(
    payload.additional_resources,
    "additional_resources",
  );
  const target_date = asNullableDate(payload.target_date, "target_date");
  const target_executable_deployment_date = asNullableDate(
    payload.target_executable_deployment_date,
    "target_executable_deployment_date",
  );
  validateDeploymentDates(target_date, target_executable_deployment_date);
  // New projects park in the "Unplaced" lane of the Now/Next/Later
  // roadmap by default, so every new project is an explicit triage item
  // an admin drags onto a horizon — rather than being auto-suggested
  // into Now/Next/Later from its status/dates (see lib/roadmap/placement.ts).
  // A bucket explicitly supplied by the caller still wins.
  const roadmap_bucket =
    payload.roadmap_bucket === undefined || payload.roadmap_bucket === null
      ? "Unplaced"
      : asString(payload.roadmap_bucket, "roadmap_bucket") || "Unplaced";
  const roadmap_timeline_start = asNullableDate(
    payload.roadmap_timeline_start,
    "roadmap_timeline_start",
  );
  // Same start ≤ target check as updateProject. Validating in both
  // places keeps the invariant honest at every entry point — a user
  // who creates a project via API call (skipping the form's HTML5
  // min/max guard) still gets a clear error rather than a corrupt
  // record.
  if (
    roadmap_timeline_start &&
    target_date &&
    roadmap_timeline_start > target_date
  ) {
    throw new ValidationError(
      `Start date (${roadmap_timeline_start}) cannot be after target date (${target_date}).`,
    );
  }
  const custom_fields = validateCustomFields(
    payload.custom_fields,
    settings.custom_field_definitions,
  );
  const resource_allocations = validateResourceAllocations(
    payload.resource_allocations,
  );

  // --- Dependencies (Section 5.10). At create time `selfId` is null —
  // the project doesn't exist yet, so a self-loop check would have nothing
  // to compare against. We still validate that every upstream ID exists
  // and detect cycles introduced by the new node before write.
  const allProjects = await ProjectRepository.getAll();
  const { dependencies, depends_on } = resolveDependencyShape(
    payload,
    [],
    null,
    allProjects,
  );
  if (depends_on.length > 0) {
    // For a brand-new project, the only cycle that could matter is one
    // formed via the proposed upstreams. `findCycle` synthesizes the new
    // node into the graph so this check is meaningful even pre-creation.
    const cycle = findCycle("__new__", depends_on, allProjects);
    if (cycle) {
      throw new ValidationError(
        `Circular dependency detected: ${cycle.join(" → ")}.`,
      );
    }
  }

  // --- Document links (Section 5.14).
  const document_links = safeValidateLinks(
    payload.document_links,
    [],
    { userId: ctx.createdBy, now: nowIsoTimestamp() },
  );

  // --- External dependencies (Section 5.10 follow-up).
  const external_dependencies = safeValidateExternal(
    payload.external_dependencies,
    [],
    { userId: ctx.createdBy, now: nowIsoTimestamp() },
  );

  return {
    name,
    description,
    definition_of_done,
    supports,
    benefits,
    application_product,
    program,
    track,
    project_type,
    visualization_type,
    primary_objective,
    secondary_objectives,
    priority,
    status,
    stage: effectiveStage,
    primary_stakeholders,
    project_lead,
    visualization_lead,
    additional_resources,
    resource_allocations,
    target_date,
    target_executable_deployment_date,
    ai_complexity_score: null,
    ai_time_estimate: null,
    roadmap_bucket,
    roadmap_timeline_start,
    github_issue_id: null,
    jira_issue_id: null,
    depends_on,
    dependencies,
    external_dependencies,
    document_links,
    custom_fields,
    outcomes: shapeOutcomes(payload.outcomes, settings, {
      knownProjectIds: await existingDeliveryTargets(payload.outcomes),
    }),
    use_case_outcome_ids: shapeUseCaseOutcomeIds(payload.use_case_outcome_ids, null),
    created_by: ctx.createdBy,
  };
}

// ---------------------------------------------------------------------------
// Helpers shared by create + update for dependencies and document links.
// ---------------------------------------------------------------------------

/** Current time as an ISO timestamp string — matches `lib/db/store.ts`. */
function nowIsoTimestamp(): string {
  return new Date().toISOString();
}

/**
 * Look up a user's display name for status-history attribution. Cached
 * is fine, but for now we just hit the repo — `users.json` is small
 * and updates are rare. Returns `null` for system actors and for any
 * lookup miss so the history entry remains valid even if the user
 * record was deleted.
 */
async function resolveUserDisplayName(
  userId: UserId,
): Promise<string | null> {
  if (!userId || userId === "system") return null;
  try {
    const user = await UserRepository.getById(userId);
    return user?.name ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve whichever of `dependencies` / `depends_on` the caller sent into
 * the canonical {dependencies, depends_on} pair. Both shapes are wrapped in
 * one helper so the logic for picking-the-richer-shape lives in one place.
 *
 * - If `dependencies` is present: it's the source of truth. We validate it
 *   in full and project `depends_on` from the resulting list.
 * - Else if `depends_on` is present: we reconcile against the existing
 *   dependency entries to preserve their types where the upstream ID is
 *   unchanged, and default new entries to "Blocks Start".
 * - Else: nothing changed, return the existing values unchanged.
 *
 * Throws `ValidationError` (translated from the typed errors in the
 * dependency module) so the caller can surface a single error class.
 */
function resolveDependencyShape(
  payload: ProjectCreatePayload | ProjectUpdatePayload,
  existing: ProjectDependency[],
  selfId: ProjectId | null,
  allProjects: Pick<Project, "project_id" | "track">[],
): { dependencies: ProjectDependency[]; depends_on: ProjectId[] } {
  try {
    if (payload.dependencies !== undefined) {
      return validateDependencies(payload.dependencies, selfId, allProjects);
    }
    if (payload.depends_on !== undefined) {
      return reconcileDependsOn(
        payload.depends_on,
        existing,
        selfId,
        allProjects,
      );
    }
    return {
      dependencies: existing,
      depends_on: existing.map((d) => d.upstream_id),
    };
  } catch (err) {
    if (err instanceof DependencyValidationError) {
      throw new ValidationError(err.message);
    }
    throw err;
  }
}

/**
 * Wrap the link validator to translate its error type into `ValidationError`,
 * matching the rest of the service's error contract.
 */
function safeValidateLinks(
  raw: unknown,
  existing: DocumentLink[],
  ctx: { userId: UserId; now: string },
): DocumentLink[] {
  try {
    return validateDocumentLinks(raw, existing, ctx);
  } catch (err) {
    if (err instanceof LinkValidationError) {
      throw new ValidationError(err.message);
    }
    throw err;
  }
}

/**
 * Same wrap pattern for the external-dependencies validator. The
 * inner validator accepts a nullable user_id (for system / seed
 * paths); the project service always has a concrete user, so we
 * narrow on the way in.
 */
function safeValidateExternal(
  raw: unknown,
  existing: ExternalDependency[],
  ctx: { userId: UserId | null; now: string },
): ExternalDependency[] {
  try {
    return validateExternalDependencies(raw, existing, ctx);
  } catch (err) {
    if (err instanceof ExternalDependencyValidationError) {
      throw new ValidationError(err.message);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Task-status helpers (used by the Complete-with-open-tasks gate and
// the Canceled-cascade post-write hook)
// ---------------------------------------------------------------------------

/**
 * A task status counts as "terminal" if no more work is expected
 * against it — Complete or Canceled. Anything else (Not Started, In
 * Progress, Blocked, On Hold, Delayed) is open. Centralized here so
 * the gate and the cascade can't disagree on what "open" means.
 */
function isTerminalTaskStatus(status: TaskStatus | string): boolean {
  return status === "Complete" || status === "Canceled";
}

/**
 * Cancel every open task on a project. Used as the cancel-cascade
 * post-hook on `updateProject` — when a project flips to Canceled,
 * any task that isn't already Complete or Canceled follows it. Each
 * cascaded task gets an audit entry so the trail records why the
 * status changed without anyone touching the task directly.
 *
 * Returns the count of tasks updated for the caller's logging.
 */
async function cancelOpenTasksForProject(
  projectId: ProjectId,
  actorId: UserId | "system",
): Promise<number> {
  const tasks = await TaskRepository.getByProjectId(projectId);
  const open = tasks.filter((t) => !isTerminalTaskStatus(t.status));
  if (open.length === 0) return 0;

  let updated = 0;
  for (const t of open) {
    try {
      await TaskRepository.update(t.task_id, { status: "Canceled" });
      await audit({
        actorId: actorId === "system" ? null : actorId,
        actorName: await resolveUserDisplayName(actorId),
        entityType: "Task",
        entityId: t.task_id,
        entityLabel: t.task_name,
        action: "status_change",
        summary: `Status: ${t.status} → Canceled (cascaded from project ${projectId} cancellation).`,
      });
      updated += 1;
    } catch (err) {
      // Per-task best-effort: a single failure shouldn't stop the
      // rest of the cascade. The project itself is already Canceled
      // at this point and a stale open task is a recoverable state.
      console.warn(
        `[tasks] cancel-cascade failed for ${t.task_id}:`,
        err,
      );
    }
  }
  return updated;
}

// ---------------------------------------------------------------------------
// AI hook
// ---------------------------------------------------------------------------

/**
 * Hook for the AI Complexity Estimation feature (Section 5.16, Step 6).
 *
 * Today this is a no-op — Step 10 will replace the body with a call to the
 * Anthropic API. The hook is invoked from `createProject` and `updateProject`
 * so the wiring is in place; if it returns null, the project keeps whatever
 * AI fields were already on the record.
 *
 * Kept here (rather than inline in the API route) so the same hook fires
 * for any caller of the service — including the future webhook receivers
 * for GitHub / Jira (Section 11).
 */
export interface AiEstimateResult {
  ai_complexity_score: Project["ai_complexity_score"];
  ai_time_estimate: Project["ai_time_estimate"];
}

export async function estimateComplexity(
  project: Pick<Project, "name" | "description" | "project_type">,
): Promise<AiEstimateResult | null> {
  // Auto-score new projects via Bedrock when AI is enabled. Two hard
  // rules:
  //   1. No-op when AI is off (or the description is too thin to be
  //      worth a call) — returning null leaves existing AI fields
  //      untouched, preserving the prior behavior for AI-disabled envs.
  //   2. Never throw. This runs *after* the project is already created,
  //      so a Bedrock failure must not surface as a failed create — we
  //      log and skip, leaving the project Unscored (an admin can
  //      regenerate from the form later).
  if (!isAiEnabled()) return null;
  const description = project.description?.trim() ?? "";
  // Mirror the /api/ai/estimate minimum: under 20 chars the model is
  // guessing, so don't spend the call.
  if (description.length < 20) return null;
  try {
    const result = await runAiEstimate({
      description,
      projectType: project.project_type,
    });
    return {
      ai_complexity_score: result.complexity,
      ai_time_estimate: result.time_estimate,
    };
  } catch (err) {
    console.warn(
      `[ai/estimate] auto-estimate on create failed for "${project.name}":`,
      err,
    );
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public service surface
// ---------------------------------------------------------------------------

export async function createProject(
  payload: ProjectCreatePayload,
  ctx: { createdBy: UserId; userName?: string | null },
): Promise<Project> {
  // Step 9 (Section 5.15): velocity dashboard caches the metric set under
  // a 1-hour TTL. Any write to the project repo can change the numbers
  // (a new In-Progress project, a Completed update, etc.), so blow the
  // cache so the next dashboard request recomputes. Cheap when the cache
  // is empty; harmless when no one is looking at the dashboard.
  invalidateVelocityCache();
  const input = await validateAndShape(payload, ctx);

  // Optional use case: validated up front, so a bad id fails before anything
  // is created.
  let useCaseId = "";
  if (payload.use_case_id !== undefined && payload.use_case_id !== null) {
    if (typeof payload.use_case_id !== "string") {
      throw new ValidationError("use_case_id must be a string.");
    }
    useCaseId = payload.use_case_id.trim();
    if (useCaseId && !(await UseCaseRepository.getById(useCaseId))) {
      throw new ValidationError(`Use case ${useCaseId} not found.`);
    }
  }

  let created = await ProjectRepository.create(input);

  // Join the use case. Like template instantiation, a failure here does not
  // roll back the project (it exists and can be assigned from Admin → Use
  // cases); it's logged. On success the project's objectives have been
  // brought in line with the use case, so re-read it.
  if (useCaseId) {
    try {
      const { assignProjectToUseCase } = await import("@/lib/use-cases/service");
      await assignProjectToUseCase(useCaseId, created.project_id, {
        userId: ctx.createdBy,
        userName: ctx.userName ?? null,
      });
      created = (await ProjectRepository.getById(created.project_id)) ?? created;
    } catch (err) {
      console.error(
        `[use-cases] project ${created.project_id} was created but could not be added to use case ${useCaseId}; assign it from Admin → Use cases:`,
        err,
      );
    }
  }

  // If the caller supplied a template_id, instantiate it. Failure here
  // does NOT roll back the project — a project missing its starter tasks
  // is a recoverable annoyance; orphaning a project record because one
  // task write failed is worse. The error is logged for debugging.
  if (typeof payload.template_id === "string" && payload.template_id) {
    try {
      // Dynamic import avoids a circular dependency: tasks/service imports
      // ProjectRepository (to verify parent exists), and the project
      // service is what kicks template instantiation off.
      const { instantiateTemplate } = await import("@/lib/tasks/service");
      await instantiateTemplate(payload.template_id, created.project_id);
    } catch (err) {
      console.warn(
        `Template ${payload.template_id} instantiation failed for ${created.project_id}:`,
        err,
      );
    }
  }

  // Step 7 (Section 5.12): if the project starts life Blocked, notify the
  // stakeholders. Treating the prior status as anything-other-than-Blocked
  // gets the right behavior from the helper.
  await fireProjectNotifications(created, "Not Started").catch((err) => {
    console.warn(
      `[notifications] createProject post-hooks failed for ${created.project_id}:`,
      err,
    );
  });

  // Step 8 (Section 5.13): seed the health score immediately on creation.
  // Without this, a new project displays "—" until the first task is
  // added or the daily sweep runs. A fresh project with no tasks evaluates
  // to Green per the scorer (no blocked tasks, no overdue, no inactivity
  // since there's no activity to be late on), so the badge is honest.
  await fireProjectHealthRecalc(created.project_id).catch((err) => {
    console.warn(
      `[health] createProject post-hook failed for ${created.project_id}:`,
      err,
    );
  });

  const ai = await estimateComplexity({
    name: created.name,
    description: created.description,
    project_type: created.project_type,
  });
  let final = created;
  if (ai) {
    final = await ProjectRepository.update(created.project_id, {
      ai_complexity_score: ai.ai_complexity_score,
      ai_time_estimate: ai.ai_time_estimate,
    });
  }

  await audit({
    actorId: ctx.createdBy,
    actorName: ctx.userName,
    entityType: "Project",
    entityId: final.project_id,
    entityLabel: final.name,
    action: "create",
    summary: `Created project (${final.project_type}, ${final.priority} priority, status ${final.status}).`,
  });

  return final;
}

/**
 * Apply a partial patch to a project. The payload is treated as a sparse
 * update — fields that are absent stay as they are. Status-only updates
 * (the inline status edit on the Projects page) flow through here too,
 * which is why the validator is permissive about missing fields.
 */
export async function updateProject(
  id: ProjectId,
  payload: ProjectUpdatePayload,
  ctx: { userId: UserId; userName?: string | null } = { userId: "system" },
): Promise<Project> {
  invalidateVelocityCache(); // Step 9 (Section 5.15) — see createProject.
  const settings = await SettingsRepository.get();
  const patch: UpdateProjectInput = {};

  if (payload.name !== undefined) {
    const name = asString(payload.name, "name");
    if (!name) throw new ValidationError("name cannot be empty.");
    patch.name = name;
  }
  if (payload.description !== undefined) {
    patch.description = asOptionalString(payload.description, "description");
  }
  if (payload.definition_of_done !== undefined) {
    patch.definition_of_done = asOptionalString(
      payload.definition_of_done,
      "definition_of_done",
    );
  }
  if (payload.supports !== undefined) {
    patch.supports = asOptionalString(payload.supports, "supports");
  }
  if (payload.benefits !== undefined) {
    patch.benefits = asOptionalString(payload.benefits, "benefits");
  }
  if (payload.application_product !== undefined) {
    const ap = asString(payload.application_product, "application_product");
    if (!ap) throw new ValidationError("application_product cannot be empty.");
    patch.application_product = ap;
  }
  if (payload.program !== undefined) {
    const prog = asString(payload.program, "program");
    if (!prog) throw new ValidationError("program cannot be empty.");
    patch.program = prog;
  }
  if (payload.track !== undefined) {
    const trk = asString(payload.track, "track");
    if (!trk) throw new ValidationError("track cannot be empty.");
    patch.track = trk;
  }
  if (payload.project_type !== undefined) {
    patch.project_type = asEnum(payload.project_type, PROJECT_TYPES, "project_type");
  }
  if (payload.visualization_type !== undefined) {
    patch.visualization_type = asEnum(
      payload.visualization_type,
      VISUALIZATION_TYPES,
      "visualization_type",
    );
  }
  if (payload.primary_objective !== undefined) {
    patch.primary_objective = asEnum(
      payload.primary_objective,
      OBJECTIVES,
      "primary_objective",
    );
  }
  if (payload.secondary_objectives !== undefined) {
    patch.secondary_objectives = asEnumArray(
      payload.secondary_objectives,
      SECONDARY_OBJECTIVE_OPTIONS,
      "secondary_objectives",
    );
  }
  if (payload.priority !== undefined) {
    patch.priority = asEnum(payload.priority, PRIORITIES, "priority");
  }
  if (payload.status !== undefined) {
    patch.status = asEnum(payload.status, PROJECT_STATUSES, "status");
  }
  if (payload.stage !== undefined) {
    // Validated against the project's track further down, once `existing`
    // (needed to resolve the track when this payload doesn't also change
    // it) has been fetched.
    const stg = asString(payload.stage, "stage");
    if (!stg) throw new ValidationError("stage cannot be empty.");
    patch.stage = stg;
  }
  if (payload.primary_stakeholders !== undefined) {
    patch.primary_stakeholders = asStringArray(
      payload.primary_stakeholders,
      "primary_stakeholders",
    );
  }
  if (payload.project_lead !== undefined) {
    patch.project_lead = asOptionalString(payload.project_lead, "project_lead");
  }
  if (payload.visualization_lead !== undefined) {
    patch.visualization_lead = asOptionalString(
      payload.visualization_lead,
      "visualization_lead",
    );
  }
  if (payload.additional_resources !== undefined) {
    patch.additional_resources = asStringArray(
      payload.additional_resources,
      "additional_resources",
    );
  }
  if (payload.resource_allocations !== undefined) {
    patch.resource_allocations = validateResourceAllocations(
      payload.resource_allocations,
    );
  }
  if (payload.target_date !== undefined) {
    patch.target_date = asNullableDate(payload.target_date, "target_date");
  }
  if (payload.target_executable_deployment_date !== undefined) {
    patch.target_executable_deployment_date = asNullableDate(
      payload.target_executable_deployment_date,
      "target_executable_deployment_date",
    );
  }
  if (payload.roadmap_bucket !== undefined) {
    patch.roadmap_bucket =
      payload.roadmap_bucket === null
        ? null
        : asString(payload.roadmap_bucket, "roadmap_bucket") || null;
  }
  if (payload.roadmap_timeline_start !== undefined) {
    patch.roadmap_timeline_start = asNullableDate(
      payload.roadmap_timeline_start,
      "roadmap_timeline_start",
    );
  }
  if (payload.use_case_outcome_ids !== undefined) {
    // Membership is set from the use case side; the picks must be outcomes
    // of whichever use case the project is in right now.
    const [useCase] = await UseCaseRepository.getForProject(id);
    patch.use_case_outcome_ids = shapeUseCaseOutcomeIds(
      payload.use_case_outcome_ids,
      useCase ? new Set((useCase.outcomes ?? []).map((o) => o.id)) : null,
    );
  }
  if (payload.nice_product_ids !== undefined) {
    const [useCase] = await UseCaseRepository.getForProject(id);
    const result = validateProjectProductIds(
      payload.nice_product_ids,
      useCase ? new Set(useCase.nice_product_ids ?? []) : null,
    );
    if (!result.ok) throw new ValidationError(result.error);
    patch.nice_product_ids = result.value;
  }
  if (payload.outcomes !== undefined) {
    patch.outcomes = shapeOutcomes(payload.outcomes, settings, {
      ownId: id,
      knownProjectIds: await existingDeliveryTargets(payload.outcomes),
    });
  }

  if (payload.custom_fields !== undefined) {
    patch.custom_fields = validateCustomFields(
      payload.custom_fields,
      settings.custom_field_definitions,
    );
  }
  // AI fields. Persist whatever the caller sends: a valid tier sets the
  // score, null/empty clears it, and an omitted field (undefined) leaves
  // the persisted value alone. (Previously only the null/clear case was
  // handled, so saving a set complexity — manual or AI-generated — was
  // silently dropped on edit and the project stayed "Unscored".)
  if (payload.ai_complexity_score !== undefined) {
    patch.ai_complexity_score =
      payload.ai_complexity_score === null || payload.ai_complexity_score === ""
        ? null
        : asEnum(
            payload.ai_complexity_score,
            COMPLEXITY_SCORES,
            "ai_complexity_score",
          );
  }
  if (payload.ai_time_estimate !== undefined) {
    patch.ai_time_estimate =
      payload.ai_time_estimate === null || payload.ai_time_estimate === ""
        ? null
        : asString(payload.ai_time_estimate, "ai_time_estimate");
  }

  // --- Step 6: dependencies and document links. -----------------------
  // We only need to read the current record / project graph if any of
  // these inputs was supplied; otherwise skip the work to keep the
  // hot path (inline status edit) cheap.
  const dependencyTouched =
    payload.dependencies !== undefined || payload.depends_on !== undefined;
  const linksTouched = payload.document_links !== undefined;
  const externalTouched = payload.external_dependencies !== undefined;

  // Always load the prior record so the post-write notification hook can
  // see the true pre-state. The repositories re-read the JSON file each
  // call, so reading after `ProjectRepository.update` would return the
  // *new* status — making the prior-vs-current comparison vacuously
  // equal and squelching the notification. The cost is one extra file
  // read per update; the file is small and JSON parsing is fast.
  const existing = await ProjectRepository.getById(id);
  if (!existing) throw new ValidationError(`Project ${id} not found.`);

  // Stage is validated here rather than up above, alongside the other
  // simple field coercions — resolving "the track this stage must belong
  // to" requires `existing.track` when this payload doesn't also change
  // track, and `existing` isn't available until this point.
  if (patch.stage !== undefined) {
    const finalTrack =
      patch.track !== undefined ? patch.track : existing.track;
    const validStages = stagesForTrack(finalTrack);
    if (!validStages.includes(patch.stage)) {
      throw new ValidationError(
        `stage must be one of: ${validStages.join(", ")} (for track "${finalTrack}").`,
      );
    }

    // Prioritization → Kickoff marks the moment real work begins — same
    // "start date" signal as the status-based auto-start rule below, just
    // keyed off stage instead of status. Applies here (a human manually
    // moving stage) as well as the task-completion auto-advance path
    // (`advanceStageIfComplete` in lib/tasks/service.ts) sharing the same
    // decision via `stageTransitionSetsStartDate` — one rule, not two
    // that could drift apart. Same guards as the status-based rule: only
    // when the field isn't already set, and the caller isn't setting it
    // explicitly in this same patch.
    if (
      patch.stage !== existing.stage &&
      stageTransitionSetsStartDate(existing.stage, patch.stage) &&
      existing.roadmap_timeline_start === null &&
      payload.roadmap_timeline_start === undefined
    ) {
      patch.roadmap_timeline_start = todayIso();
    }
  }

  // Objectives are inherited from the project's use case. A save may
  // resend the current (or the use case's) values untouched, but changing
  // them away from the use case is rejected; any drift is healed to the
  // use case's values.
  const [owningUseCase] = await UseCaseRepository.getForProject(id);
  if (owningUseCase?.primary_objective) {
    const ucPrimary = owningUseCase.primary_objective;
    const ucSecondary = owningUseCase.secondary_objectives;
    const sameSet = (a: string[], b: string[]) =>
      a.length === b.length && a.every((x) => b.includes(x));
    const primaryDiverges =
      patch.primary_objective !== undefined &&
      patch.primary_objective !== ucPrimary &&
      patch.primary_objective !== existing.primary_objective;
    const secondaryDiverges =
      patch.secondary_objectives !== undefined &&
      !sameSet(patch.secondary_objectives, ucSecondary) &&
      !sameSet(patch.secondary_objectives, existing.secondary_objectives);
    if (primaryDiverges || secondaryDiverges) {
      throw new ValidationError(
        `Objectives are inherited from the use case "${owningUseCase.name}" and can't be changed on the project. Change them on the use case instead.`,
      );
    }
    patch.primary_objective = ucPrimary;
    patch.secondary_objectives = [...ucSecondary];
  }

  // Required going forward, enforced on write rather than backfilled —
  // same convention as Task.estimate_hours: a legacy project can stay
  // null at rest, but the moment someone saves ANY change to it, a
  // primary objective must be supplied.
  const finalPrimaryObjective =
    patch.primary_objective !== undefined
      ? patch.primary_objective
      : existing.primary_objective;
  if (finalPrimaryObjective == null) {
    throw new ValidationError(
      "primary_objective is required before this project can be updated.",
    );
  }
  // Drop the primary value out of secondary if duplicated there, same as
  // on create — avoids double-counting the same objective in a rollup.
  if (patch.secondary_objectives !== undefined) {
    patch.secondary_objectives = patch.secondary_objectives.filter(
      (o) => o !== finalPrimaryObjective,
    );
  }

  // Project-status gate: "Completed" is only valid when every task
  // on the project has reached a terminal state (task "Complete" or
  // "Canceled" — note the spelling mismatch with the project enum,
  // which is "Completed"). We check before any write so a failed
  // transition leaves the record untouched. The caller sees a 400
  // with a count so the UI can phrase the rejection ("3 open tasks
  // remain") without a second round-trip to enumerate them.
  if (
    patch.status === "Completed" &&
    existing.status !== "Completed"
  ) {
    const tasks = await TaskRepository.getByProjectId(id);
    const open = tasks.filter((t) => !isTerminalTaskStatus(t.status));
    if (open.length > 0) {
      throw new ValidationError(
        `Cannot mark this project Completed — ${open.length} ${
          open.length === 1 ? "task is" : "tasks are"
        } still open. Complete or cancel ${
          open.length === 1 ? "it" : "them"
        } first, then retry.`,
      );
    }
  }

  if (dependencyTouched || linksTouched || externalTouched) {
    if (dependencyTouched) {
      const allProjects = await ProjectRepository.getAll();
      const { dependencies, depends_on } = resolveDependencyShape(
        payload,
        existing.dependencies,
        id,
        allProjects,
      );
      // Cycle check uses the current graph plus the proposed upstream set
      // for `id`. `findCycle` substitutes our proposed list for the project's
      // existing one when computing adjacency, so the check captures cycles
      // introduced by *this* edit specifically.
      const cycle = findCycle(id, depends_on, allProjects);
      if (cycle) {
        throw new ValidationError(
          `Circular dependency detected: ${cycle.join(" → ")}.`,
        );
      }
      patch.dependencies = dependencies;
      patch.depends_on = depends_on;
    }

    if (linksTouched) {
      patch.document_links = safeValidateLinks(
        payload.document_links,
        existing.document_links,
        { userId: ctx.userId, now: nowIsoTimestamp() },
      );
    }

    if (externalTouched) {
      patch.external_dependencies = safeValidateExternal(
        payload.external_dependencies,
        existing.external_dependencies,
        { userId: ctx.userId, now: nowIsoTimestamp() },
      );
    }
  }

  // Status history: any status change appends an entry so the panel's
  // Status tab can show "who flipped this from In Progress to Blocked,
  // and when". The append happens here (service layer, where we know
  // the prior value and the actor) rather than the repository, which
  // is intentionally policy-free. We append to whatever history is
  // already on the record so the entries accumulate; the repository
  // backfills `status_history: []` for older records on read so this
  // spread is safe regardless of source vintage.
  //
  // We also accept *summary-only* updates: the user can leave the
  // status unchanged but attach a free-text note (e.g. "still on
  // track, just slipped a few days for testing"). In that case the
  // entry records `previous_status === status` so the UI can render
  // it as a note-without-status-change cleanly.
  const rawSummary =
    typeof payload.status_summary === "string"
      ? payload.status_summary.trim()
      : "";
  const hasStatusChange =
    patch.status !== undefined && patch.status !== existing.status;
  const hasSummaryOnly = rawSummary.length > 0 && !hasStatusChange;

  if (hasStatusChange || hasSummaryOnly) {
    // The status field on the entry is whichever the project will
    // have after this write — for a status flip that's `patch.status`,
    // for a summary-only update it's `existing.status` (unchanged).
    const newStatus = hasStatusChange
      ? (patch.status as ProjectStatus)
      : existing.status;
    const entry: StatusHistoryEntry = {
      changed_at: nowIsoTimestamp(),
      status: newStatus,
      // For summary-only updates, previous_status === status. The UI
      // detects that and labels the entry "Note added" rather than
      // "X → Y", so the audit trail stays readable.
      previous_status: existing.status,
      changed_by: ctx.userId === "system" ? null : ctx.userId,
      changed_by_name: await resolveUserDisplayName(ctx.userId),
      summary: rawSummary.length > 0 ? rawSummary : null,
    };
    patch.status_history = [...existing.status_history, entry];
  }

  // Business rule: a project reaching a terminal status is closed out.
  // When this update transitions the project *into* "Completed" or
  // "Canceled", force the stage to "Productization" — unless the project
  // is already past it (a validation/adoption stage), in which case it
  // stays put so closing out never moves it backwards. The terminal
  // transition governs, so it overrides any stage value the same patch
  // happened to carry (the edit form always sends the stage field, so
  // keying off "stage absent from patch" would skip that path), judging
  // "already past Productization" from the stage the project would end up
  // on. We fire only on the transition — not on every save of an
  // already-terminal project — so an admin can still hand-adjust the stage
  // afterwards if they need to.
  const isTerminalStatusTransition =
    hasStatusChange &&
    (patch.status === "Completed" || patch.status === "Canceled");
  const closedStage = closedOutStage(
    patch.track !== undefined ? patch.track : existing.track,
    patch.stage !== undefined ? patch.stage : existing.stage,
  );
  const stageAutoClosedOut =
    isTerminalStatusTransition && existing.stage !== closedStage;
  if (isTerminalStatusTransition) {
    patch.stage = closedStage;
  }

  // Auto-set the planned start date when a project transitions from
  // "Not Started" into an active status. The start signal is implicit
  // when work begins ("the project started today") so tracking it
  // manually is friction; we only fire when:
  //
  //   - status is changing this update (not a summary-only edit), AND
  //   - prior status was "Not Started" or "Pending Assignment" (only these; later
  //     re-entries to active states don't reset history), AND
  //   - new status is one of In Progress / Blocked / Delayed (work
  //     genuinely begun — In Planning is pre-work, Completed/Canceled/
  //     On Hold/Delayed back to Not Started don't fit), AND
  //   - the field isn't already set (user override wins), AND
  //   - the user isn't setting it explicitly in this same patch.
  //
  // In Planning is intentionally excluded: planning is pre-work; the
  // start date should mark the moment work actually begins.
  const ACTIVE_STATUSES_FOR_AUTO_START: ProjectStatus[] = [
    "In Progress",
    "Blocked",
    "Delayed",
  ];
  if (
    hasStatusChange &&
    (existing.status === "Not Started" ||
      existing.status === "Pending Assignment") &&
    ACTIVE_STATUSES_FOR_AUTO_START.includes(patch.status as ProjectStatus) &&
    existing.roadmap_timeline_start === null &&
    payload.roadmap_timeline_start === undefined
  ) {
    patch.roadmap_timeline_start = todayIso();
  }

  // Validate that start ≤ target when both are set. Use the merged
  // post-write values rather than only the patch — if the user is
  // setting only one of the two, we must compare against the existing
  // value of the other.
  const finalStart =
    patch.roadmap_timeline_start !== undefined
      ? patch.roadmap_timeline_start
      : existing.roadmap_timeline_start;
  const finalTarget =
    patch.target_date !== undefined ? patch.target_date : existing.target_date;
  if (finalStart && finalTarget && finalStart > finalTarget) {
    throw new ValidationError(
      `Start date (${finalStart}) cannot be after target date (${finalTarget}).`,
    );
  }

  // Friday + minimum-lead-time checks (see `validateDeploymentDates` on
  // create). Scoped to fields this payload actually touches — an edit to
  // an unrelated field on an old project whose stored dates predate this
  // rule must not get blocked. The lead-time check still runs against the
  // merged final values whenever EITHER date is part of this payload,
  // since changing one can newly violate the relationship against the
  // other's existing, untouched value.
  if (payload.target_date !== undefined && patch.target_date) {
    if (!isFriday(patch.target_date)) {
      throw new ValidationError(
        `target_date (${patch.target_date}) must fall on a Friday.`,
      );
    }
  }
  if (
    payload.target_executable_deployment_date !== undefined &&
    patch.target_executable_deployment_date
  ) {
    if (!isFriday(patch.target_executable_deployment_date)) {
      throw new ValidationError(
        `target_executable_deployment_date (${patch.target_executable_deployment_date}) must fall on a Friday.`,
      );
    }
  }
  if (
    payload.target_date !== undefined ||
    payload.target_executable_deployment_date !== undefined
  ) {
    const finalTargetDate =
      patch.target_date !== undefined ? patch.target_date : existing.target_date;
    const finalExecutable =
      patch.target_executable_deployment_date !== undefined
        ? patch.target_executable_deployment_date
        : existing.target_executable_deployment_date;
    if (finalTargetDate && finalExecutable) {
      const latestAllowed = subtractBusinessDays(
        finalTargetDate,
        MIN_EXECUTABLE_LEAD_BUSINESS_DAYS,
      );
      if (finalExecutable > latestAllowed) {
        throw new ValidationError(
          `target_executable_deployment_date (${finalExecutable}) must be at least ${MIN_EXECUTABLE_LEAD_BUSINESS_DAYS} business days before target_date (${finalTargetDate}).`,
        );
      }
    }
  }

  const updated = await ProjectRepository.update(id, patch);

  // Clearing a deployment date must stick: a task that drives the field
  // would write its due date straight back on the next reschedule, so
  // unlink it. (Clearing Target Application Deployment Date also takes the
  // project out of its Application Release, which is just that date.)
  for (const field of [
    "target_date",
    "target_executable_deployment_date",
  ] as const) {
    if (patch[field] === null && existing[field] !== null) {
      await unlinkDrivenProjectDate(id, field).catch((err) => {
        console.warn(`[projects] unlink of ${field} driver tasks failed for ${id}:`, err);
      });
    }
  }

  // The schedule is anchored at the project's start date — recompute
  // every task's due date (lib/tasks/schedule.ts) whenever it moves,
  // whether from an explicit edit or the auto-set-on-first-active-status
  // path above. `respectCurrentRootDates: false` because moving the
  // project's start date is meant to shift every root task fresh, unlike
  // a task-level edit (the default), which should leave untouched root
  // tasks alone and only cascade from whatever actually changed.
  // Best-effort: a scheduling hiccup must not fail the project save that
  // triggered it.
  if (
    patch.roadmap_timeline_start !== undefined &&
    patch.roadmap_timeline_start !== existing.roadmap_timeline_start
  ) {
    await rescheduleProjectTasks(id, { respectCurrentRootDates: false }).catch((err) => {
      console.warn(
        `[projects] reschedule after start-date change failed for ${id}:`,
        err,
      );
    });
  }

  // Cancel cascade: if this update flipped the project to Canceled,
  // every open task on the project should follow it. Completed tasks
  // are left alone (they're history); already-Canceled tasks are
  // skipped (no-op). Failures here are logged and swallowed — the
  // project itself is already canceled and that's the user-visible
  // state; a follow-up sweep or a re-save can re-attempt the cascade.
  let cascadedTasks = 0;
  if (
    updated.status === "Canceled" &&
    existing.status !== "Canceled"
  ) {
    try {
      cascadedTasks = await cancelOpenTasksForProject(id, ctx.userId);
    } catch (err) {
      console.warn(
        `[tasks] cancel-cascade failed for project ${id}:`,
        err,
      );
    }
  }

  // Step 7 (Section 5.12): fire status-change and dependency notifications
  // based on the transition this update produced. The hook is responsible
  // for filtering out no-op transitions (status stayed the same).
  await fireProjectNotifications(
    updated,
    existing.status,
    (hasStatusChange || hasSummaryOnly) && rawSummary.length > 0
      ? { text: rawSummary, userId: ctx.userId }
      : null,
  ).catch((err) => {
    console.warn(
      `[notifications] updateProject post-hooks failed for ${id}:`,
      err,
    );
  });

  // Step 8 (Section 5.13): recalc this project's health and, if its
  // status flipped, the health of every downstream project that depends
  // on it. The downstream cascade is what keeps the dependency-rollup
  // input to the scorer in sync — without it, moving an upstream to
  // Blocked would notify dependents (Step 7) but their health badges
  // would lag behind until the next daily sweep.
  await fireProjectHealthRecalc(id).catch((err) => {
    console.warn(
      `[health] updateProject post-hook failed for ${id}:`,
      err,
    );
  });
  if (existing.status !== updated.status) {
    await fireDownstreamHealthRecalc(id).catch((err) => {
      console.warn(
        `[health] updateProject downstream cascade failed for ${id}:`,
        err,
      );
    });
  }

  // If the AI-relevant fields changed, re-estimate. (Description is the main
  // driver per Section 5.16; project_type and name also matter.)
  const aiRelevantChanged =
    "name" in patch || "description" in patch || "project_type" in patch;
  if (aiRelevantChanged) {
    const ai = await estimateComplexity({
      name: updated.name,
      description: updated.description,
      project_type: updated.project_type,
    });
    if (ai) {
      await ProjectRepository.update(id, {
        ai_complexity_score: ai.ai_complexity_score,
        ai_time_estimate: ai.ai_time_estimate,
      });
    }
  }

  // PROJ-05: re-fetch from the repository so the response carries any
  // mutations applied by post-hooks above. The local `updated` was
  // captured BEFORE `fireProjectHealthRecalc` wrote a new health score,
  // so returning it directly leaves the caller (and its optimistic UI)
  // showing a stale health badge until the next page load.
  const fresh = await ProjectRepository.getById(id);

  // Audit log: emit one of two flavors. A status-only change gets a
  // dedicated `status_change` action so the audit page can chip-filter
  // on transitions without scanning summary text. Anything else
  // (including mixed status + other fields) lands as a generic
  // `update` with a one-line diff.
  // An auto-Productization stage change rides along with a terminal-status
  // transition, so don't let it demote the audit entry from the
  // dedicated `status_change` action to a generic `update`.
  const isStatusOnly =
    hasStatusChange &&
    Object.keys(patch).every(
      (k) =>
        k === "status" ||
        k === "status_history" ||
        (isTerminalStatusTransition && k === "stage"),
    );
  if (isStatusOnly) {
    await audit({
      actorId: ctx.userId,
      actorName: ctx.userName,
      entityType: "Project",
      entityId: id,
      entityLabel: updated.name,
      action: "status_change",
      summary: `Status: ${existing.status} → ${updated.status}${
        rawSummary.length > 0 ? ` — ${rawSummary}` : ""
      }${stageAutoClosedOut ? ` (stage → ${closedStage})` : ""}${
        cascadedTasks > 0
          ? ` (${cascadedTasks} open task${cascadedTasks === 1 ? "" : "s"} auto-canceled)`
          : ""
      }`,
    });
  } else if (Object.keys(patch).length > 0) {
    await audit({
      actorId: ctx.userId,
      actorName: ctx.userName,
      entityType: "Project",
      entityId: id,
      entityLabel: updated.name,
      action: "update",
      summary: summarizeChanges(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>,
        {
          fields: [
            "name",
            "status",
            "stage",
            "priority",
            "project_type",
            "visualization_type",
            "application_product",
            "project_lead",
            "visualization_lead",
            "target_date",
            "target_executable_deployment_date",
            "roadmap_timeline_start",
            "roadmap_bucket",
            "ai_complexity_score",
            "external_dependencies",
          ],
        },
      ),
    });
  }

  return fresh ?? updated;
}

export async function deleteProject(
  id: ProjectId,
  ctx: { userId: UserId; userName?: string | null } = { userId: "system" },
): Promise<void> {
  invalidateVelocityCache(); // Step 9 (Section 5.15) — see createProject.
  // Step 8: capture the set of downstreams *before* the delete, since
  // `ProjectRepository.delete` prunes them out of the project graph as
  // part of its cleanup. After the delete we recalc each former
  // downstream so the dependency-rollup input refreshes — a project
  // whose only blocking upstream just disappeared should likely move
  // back toward Green.
  const all = await ProjectRepository.getAll();
  const target = all.find((p) => p.project_id === id);
  const formerDownstreams = all
    .filter((p) => p.depends_on.includes(id))
    .map((p) => p.project_id);

  await ProjectRepository.delete(id);

  // Project groups (§5.x) store their membership as a text[] on each
  // group row, so the FK cascade from public.tasks → public.projects
  // can't reach them. Prune the deleted project's ID from every group
  // it belonged to before this point, mirroring the
  // `depends_on` cleanup that ProjectRepository.delete already does
  // for the dependency graph. Imported lazily because lib/projects
  // is also imported by the group service path; doing it inside the
  // function keeps the module graph acyclic.
  try {
    const { pruneProjectFromGroups } = await import(
      "@/lib/project-groups/service"
    );
    await pruneProjectFromGroups(id);
  } catch (err) {
    // Best-effort: a failure here leaves a dangling ID in a group's
    // member list, which the UI tolerates (it filters unresolved IDs
    // out at render time). Log and continue rather than failing the
    // whole delete, which is harder to recover from.
    console.warn(
      `[project-groups] pruneProjectFromGroups failed for ${id}:`,
      err,
    );
  }

  // Use cases store membership the same way (text[] on the use case
  // row), so prune the deleted project from them too. Best-effort.
  try {
    const { pruneProjectFromUseCases } = await import(
      "@/lib/use-cases/service"
    );
    await pruneProjectFromUseCases(id);
  } catch (err) {
    console.warn(
      `[use-cases] pruneProjectFromUseCases failed for ${id}:`,
      err,
    );
  }

  for (const downId of formerDownstreams) {
    try {
      await fireProjectHealthRecalc(downId);
    } catch (err) {
      console.warn(
        `[health] deleteProject downstream recalc failed for ${downId}:`,
        err,
      );
    }
  }

  await audit({
    actorId: ctx.userId,
    actorName: ctx.userName,
    entityType: "Project",
    entityId: id,
    entityLabel: target?.name ?? id,
    action: "delete",
    summary: target
      ? `Deleted project "${target.name}" (was ${target.status}).`
      : `Deleted project ${id}.`,
  });
}

// ---------------------------------------------------------------------------
// Key capability — designation + quarter assignment
// ---------------------------------------------------------------------------

/** Quarter string the dashboard speaks in, e.g. "2026-Q3". */
const QUARTER_RE = /^\d{4}-Q[1-4]$/;

export interface KeyCapabilityPatch {
  /** Flip the key-capability flag. Omit to leave as-is. */
  is_key_capability?: boolean;
  /**
   * Assign / reassign the committed quarter ("YYYY-Q1".."YYYY-Q4"), or
   * null to unassign. Omit to leave as-is.
   */
  key_capability_quarter?: string | null;
}

/**
 * Designate (or undesignate) a project as a key capability and/or slot it
 * into a quarter. Gated upstream by `key_capabilities.manage` (Admin).
 *
 * Rules enforced here:
 *   - A quarter must look like "YYYY-Q1".."YYYY-Q4".
 *   - A project that isn't a key capability can't hold a quarter slot —
 *     clearing the flag clears the quarter.
 *   - At most two key capabilities per quarter through 2026 and three per
 *     quarter beginning in 2027 (see `keyCapabilityCapacity`); exceeding
 *     the cap is rejected with a friendly error (not a DB constraint violation).
 */
export async function setKeyCapability(
  id: ProjectId,
  patch: KeyCapabilityPatch,
  ctx: { userId: UserId; userName?: string | null } = { userId: "system" },
): Promise<Project> {
  const existing = await ProjectRepository.getById(id);
  if (!existing) throw new ValidationError(`Project ${id} not found.`);

  const nextFlag = patch.is_key_capability ?? existing.is_key_capability;

  let nextQuarter: string | null =
    patch.key_capability_quarter !== undefined
      ? patch.key_capability_quarter
      : existing.key_capability_quarter;

  if (nextQuarter !== null) {
    nextQuarter = String(nextQuarter).trim();
    if (!QUARTER_RE.test(nextQuarter)) {
      throw new ValidationError(
        'Quarter must be in the form "YYYY-Q1" through "YYYY-Q4".',
      );
    }
  }

  // A non-key-capability can't occupy a quarter slot.
  if (!nextFlag) nextQuarter = null;

  // Enforce the per-quarter cap. Only matters when we're landing on a
  // concrete quarter; unassigning or clearing the flag is always allowed.
  if (nextFlag && nextQuarter) {
    const all = await ProjectRepository.getAll();
    const peers = all.filter(
      (p) =>
        p.project_id !== id &&
        p.is_key_capability &&
        p.key_capability_quarter === nextQuarter,
    );
    const cap = keyCapabilityCapacity(nextQuarter);
    if (peers.length >= cap) {
      throw new ValidationError(
        `${nextQuarter} already has ${cap} key capabilities. Unassign one before adding another.`,
      );
    }
  }

  const updated = await ProjectRepository.update(id, {
    is_key_capability: nextFlag,
    key_capability_quarter: nextQuarter,
  });

  await audit({
    actorId: ctx.userId,
    actorName: ctx.userName,
    entityType: "Project",
    entityId: id,
    entityLabel: updated.name,
    action: "update",
    summary: summarizeKeyCapabilityChange(existing, updated),
  });

  return updated;
}

function summarizeKeyCapabilityChange(before: Project, after: Project): string {
  const parts: string[] = [];
  if (before.is_key_capability !== after.is_key_capability) {
    parts.push(
      after.is_key_capability
        ? "Marked as a key capability"
        : "Removed key-capability designation",
    );
  }
  if (before.key_capability_quarter !== after.key_capability_quarter) {
    if (after.key_capability_quarter) {
      parts.push(`Assigned to ${after.key_capability_quarter}`);
    } else {
      parts.push("Unassigned from its quarter");
    }
  }
  return parts.length > 0
    ? parts.join("; ") + "."
    : "Key-capability settings saved (no changes).";
}

// ---------------------------------------------------------------------------
// Step 7 — notification hooks (Section 5.12)
// ---------------------------------------------------------------------------

/**
 * Compute and dispatch every notification implied by a project transition.
 * Runs after the write so the persisted state matches what gets messaged.
 *
 * Notifications fired:
 *
 *   - `ProjectBlocked` when the status changed *into* `Blocked` from
 *     anything else (including from `Blocked → Blocked` no-ops, which we
 *     filter inside `notifyProjectStatusChange`).
 *   - `DependencyBlocked` to the stakeholders of every project whose
 *     `depends_on` array contains this project, when the status moved into
 *     a problematic state (`Blocked` / `On Hold` / `Delayed`). We *do not*
 *     fire on `Completed` even though that's also a "transition out of
 *     active" — completion is always a clear, never a problem.
 *
 * Failures are caught at the call site (`createProject`/`updateProject`)
 * so a missing user or an offline mailer can't roll back the project save.
 */
async function fireProjectNotifications(
  project: Project,
  priorStatus: ProjectStatus,
  /**
   * Raw status-summary text from this update, when one was archived to
   * `status_history` (see `updateProject`'s `hasStatusChange` /
   * `hasSummaryOnly` locals). `null` when no summary was recorded this
   * save (including every call from `createProject`, whose payload has
   * no `status_summary` field).
   */
  mention: { text: string; userId: UserId } | null = null,
): Promise<void> {
  // Use dynamic import to avoid pulling notification machinery into the
  // build graph for environments that don't run the server (lint runs,
  // pure type-checking) and to break a potential import cycle since
  // `lib/notifications/service.ts` already imports `lib/db`.
  const {
    notifyProjectStatusChange,
    notifyDependencyBlocked,
    notifyMentioned,
  } = await import("@/lib/notifications/service");

  await notifyProjectStatusChange({ project, priorStatus });

  // Only notify downstream dependents on a fresh transition into an
  // unhealthy state. Without this guard, every save of an already-
  // Blocked project would re-fire the dependency notification.
  const newlyUnhealthy =
    (project.status === "Blocked" ||
      project.status === "On Hold" ||
      project.status === "Delayed") &&
    priorStatus !== project.status;
  if (newlyUnhealthy) {
    await notifyDependencyBlocked({ upstream: project });
  }

  // @Mentions in the status-update summary (Section 5.12 follow-up).
  if (mention) {
    await notifyMentioned({
      text: mention.text,
      mentionedBy: mention.userId === "system" ? null : mention.userId,
      mentionedByName: await resolveUserDisplayName(mention.userId),
      entityType: "Project",
      entityId: project.project_id,
      entityLabel: project.name,
    });
  }
}

// ---------------------------------------------------------------------------
// Step 8 — health-score recalc hooks (Section 5.13)
// ---------------------------------------------------------------------------

/**
 * Recompute one project's health score and persist it. Mirrors the
 * dynamic-import shape the notification hooks use, for the same reasons:
 * keep the health module out of the type-only build paths and avoid a
 * potential import cycle through `lib/db`.
 */
async function fireProjectHealthRecalc(projectId: ProjectId): Promise<void> {
  const { recalculateAndPersist } = await import("@/lib/health");
  await recalculateAndPersist(projectId);
}

/**
 * Recompute every downstream's health score after this project's status
 * changed. The downstream's health depends on the upstream-health rollup
 * (Section 5.10), which depends on the upstream's status. A status flip
 * therefore needs to fan out to dependent projects so their badges
 * refresh in the same write — without this, downstreams would lag until
 * the next daily sweep recalculated them.
 */
async function fireDownstreamHealthRecalc(
  upstreamId: ProjectId,
): Promise<void> {
  const { recalculateDownstreams } = await import("@/lib/health");
  await recalculateDownstreams(upstreamId);
}
