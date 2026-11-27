import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { enforceRateLimit, internalError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = enforceRateLimit(request);
  if (limited) return limited;

  try {
    const { rows } = await getPool().query(
      `SELECT id, title, source_url AS "sourceUrl", page_count AS "pageCount"
         FROM documents
        ORDER BY title`,
    );
    return NextResponse.json({ documents: rows });
  } catch (error) {
    return internalError(error);
  }
}
