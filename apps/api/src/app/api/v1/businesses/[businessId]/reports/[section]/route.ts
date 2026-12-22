import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import {
  SECTIONS,
  cashReport,
  dashboardReport,
  exportReport,
  financeReport,
  inventoryReport,
  operatorReport,
  productReport,
  productionReport,
  salesRecords,
  salesReport,
  type Filters,
} from "@/lib/reports/reports";

interface RouteContext {
  params: Promise<{ businessId: string; section: string }>;
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * Read-only reports. Section: dashboard, sales, products, operators, production, inventory, finance, cash.
 * Query: from, to (required), operatorId, productId, paymentMethod, category, batchId.
 * `?format=csv` downloads the same report as a file. Permissions are checked in the service per section.
 */
export async function GET(request: Request, context: RouteContext) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const p = await context.params;
    const businessId = z.string().uuid().parse(p.businessId);
    const section = z.enum(SECTIONS).parse(p.section);
    const q = new URL(request.url).searchParams;
    const f: Filters = {
      businessId,
      from: date.parse(q.get("from")),
      to: date.parse(q.get("to")),
      operatorId: q.get("operatorId") ?? undefined,
      productId: q.get("productId") ?? undefined,
      paymentMethod: q.get("paymentMethod") ?? undefined,
      category: q.get("category") ?? undefined,
      batchId: q.get("batchId") ?? undefined,
    };
    const page = { limit: Number(q.get("limit") ?? "50") || 50, offset: Number(q.get("offset") ?? "0") || 0 };

    if (q.get("format") === "csv-json") {
      // For the phone: the same file as JSON, so the app can share it as text.
      return Response.json(await exportReport(actor, section, f));
    }
    if (q.get("format") === "csv") {
      const file = await exportReport(actor, section, f);
      return new Response(file.body, {
        headers: {
          "Content-Type": file.contentType,
          "Content-Disposition": `attachment; filename="${file.fileName}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    switch (section) {
      case "dashboard":
        return Response.json(await dashboardReport(actor, f));
      case "sales":
        return Response.json(q.get("view") === "records" ? await salesRecords(actor, { ...f, ...page }) : await salesReport(actor, f));
      case "products":
        return Response.json(await productReport(actor, f));
      case "operators":
        return Response.json(await operatorReport(actor, f));
      case "production":
        return Response.json(await productionReport(actor, f));
      case "inventory":
        return Response.json(await inventoryReport(actor, { ...f, ...page, movementType: q.get("movementType") ?? undefined }));
      case "finance":
        return Response.json(await financeReport(actor, f));
      case "cash":
        return Response.json(await cashReport(actor, f));
    }
  });
}
