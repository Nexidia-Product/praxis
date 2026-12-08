/**
 * GET /api/tasks/export
 *   Downloads a Markdown file of ALL tasks assigned to the signed-in user
 *   (not just what the My Tasks page is currently filtered to). Any user
 *   who can view tasks. See `lib/tasks/markdown.ts` for the format.
 */

import { NextResponse } from "next/server";

import { requirePermission, withAuth } from "@/lib/auth/permissions";
import { exportMyTasksMarkdown } from "@/lib/tasks/markdown-service";

export const dynamic = "force-dynamic";

export const GET = withAuth(async () => {
  const session = await requirePermission("tasks.view");
  const { filename, markdown } = await exportMyTasksMarkdown(session);
  return new NextResponse(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
});
