/**
 * Server-side data loading shared by the Executive view page and the deck
 * export route, so both always see exactly the same portfolio.
 */

import type { Session } from "@/lib/auth/permissions";
import {
  ProjectRepository,
  TaskRepository,
  UseCaseRepository,
  UserRepository,
} from "@/lib/db";
import { todayIso } from "@/lib/db/store";
import {
  getAllowedPrograms,
  filterProjectsByProgram,
} from "@/lib/projects/visibility";
import { matchesProductFilter } from "@/lib/products/logic";
import { buildProjectEntries, type ReleaseProjectEntry } from "@/lib/releases/report";
import { countNoPillar, isExecEligible } from "./portfolio";

export interface ExecutiveData {
  today: string;
  /** Entries for pillar-assigned Innovation projects the viewer can see. */
  entries: ReleaseProjectEntry[];
  /** Innovation projects with no pillar yet (not shown, but counted). */
  noPillarCount: number;
  /** Use case name -> lever, for the roll-up by lever. */
  leverByUseCase: Record<string, string | null>;
}

/**
 * `productFilter` is the on-screen "Product alignment" filter (OR; empty =
 * all). It narrows the portfolio by each project's own `nice_product_ids`,
 * so the view and the deck export stay in step.
 */
export async function loadExecutiveData(
  session: Session,
  productFilter: string[] = [],
): Promise<ExecutiveData> {
  const [allProjects, allTasks, useCases, users] = await Promise.all([
    ProjectRepository.getAll(),
    TaskRepository.getAll(),
    UseCaseRepository.getAll(),
    UserRepository.getAll(),
  ]);

  const allowedPrograms = await getAllowedPrograms(session);
  const visible = filterProjectsByProgram(allProjects, allowedPrograms).filter(
    (p) => matchesProductFilter(p.nice_product_ids, productFilter),
  );

  const userNamesById: Record<string, string> = {};
  for (const u of users) userNamesById[u.user_id] = u.name;

  const today = todayIso();
  const entries = buildProjectEntries({
    today,
    projects: visible.filter(isExecEligible),
    allProjects,
    allTasks,
    useCases,
    userNamesById,
  });

  return {
    today,
    entries,
    noPillarCount: countNoPillar(visible.filter((p) => p.status !== "Canceled")),
    leverByUseCase: Object.fromEntries(
      useCases.map((u) => [u.name, u.lever ?? null]),
    ),
  };
}
