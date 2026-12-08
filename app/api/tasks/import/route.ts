/**
 * POST /api/tasks/import
 *   Body: { markdown: string, apply?: boolean }
 *   Returns the per-task plan/result.
 *
 *   apply omitted/false -> preview only (nothing is written).
 *   apply true          -> applies each valid task; invalid tasks are
 *                          rejected individually and reported.
 *
 * Permission: tasks.edit (same as PATCH /api/tasks/[id]); additionally only
 * tasks assigned to the caller can change. Task ID, Project ID and
 * Responsible can never change through here.
 */

import { NextResponse } from "next/server";

import { requirePermission, withAuth } from "@/lib/auth/permissions";
import {
  MAX_IMPORT_BYTES,
  importMyTasksMarkdown,
} from "@/lib/tasks/markdown-service";

export const dynamic = "force-dynamic";

export const POST = withAuth(async (request: Request) => {
  const session = await requirePermission("tasks.edit");

  let body: { markdown?: unknown; apply?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  if (typeof body.markdown !== "string" || !body.markdown.trim()) {
    return NextResponse.json({ error: "The file is empty." }, { status: 400 });
  }
  if (body.markdown.length > MAX_IMPORT_BYTES) {
    return NextResponse.json(
      { error: "That file is too large (limit 2 MB)." },
      { status: 413 },
    );
  }

  const result = await importMyTasksMarkdown(session, body.markdown, {
    apply: body.apply === true,
  });
  return NextResponse.json({ result });
});
