/** No dotenv: only an explicitly supplied catalog database may be used. Default is an offline report. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { Prisma, PrismaClient } from "@prisma/client";
import { SaveCommercialProductDto } from "../../apps/api/src/modules/commercial-catalog/dto/save-commercial-product.dto";
import { validateCommercialContent } from "../../apps/api/src/modules/commercial-catalog/commercial-catalog.policy";

type SeedRow = SaveCommercialProductDto & { sourceRows: number[] };
export type Seed = {
  schemaVersion: number;
  source: string;
  sourceCommit: string;
  products: SeedRow[];
};
type Existing = {
  id?: string;
  productId?: string | null;
  updatedAt?: Date;
  publicId: string;
  sku: string | null;
  name: string;
  presentation: string;
  sourceKey: string | null;
  sourceHash: string | null;
  version: number;
};
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

export function validateSeed(seed: Seed) {
  if (
    seed.schemaVersion !== 1 ||
    seed.source !== "capillaris-storefront-v1" ||
    seed.products.length !== 32
  )
    throw Error("Fuente de catálogo inesperada");
  const ids = seed.products.map((p) => p.publicId);
  if (new Set(ids).size !== ids.length)
    throw Error("Identificadores repetidos en la fuente");
  for (const row of seed.products) {
    const { sourceRows, ...input } = row;
    const dto = plainToInstance(SaveCommercialProductDto, input);
    if (
      validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).length
    )
      throw Error(`Ficha inválida: ${row.publicId}`);
    validateCommercialContent(dto, ["https://www.capillaris.com.mx"]);
    if (
      !sourceRows.length ||
      sourceRows.some((n) => !Number.isInteger(n) || n < 0)
    )
      throw Error("Falta procedencia de la ficha");
    if (row.publication !== "draft")
      throw Error("La importación inicial debe crear borradores");
    for (const c of row.components) {
      if (
        !ids.includes(c.publicId) ||
        seed.products.find((p) => p.publicId === c.publicId)?.kind !== "product"
      )
        throw Error("Composición de kit no respaldada por la fuente");
    }
  }
  const vitamin = seed.products.find((p) => p.publicId === "ref-1330");
  const minerals = seed.products.find((p) => p.publicId === "ref-1325");
  if (
    !vitamin?.reviewNote ||
    vitamin.presentation !== "Presentación por confirmar" ||
    !minerals?.reviewNote
  )
    throw Error("No se pueden eliminar los pendientes de validación");
}

export function planImport(seed: Seed, existing: Existing[], target: string) {
  validateSeed(seed);
  const actions = seed.products.map((row) => {
    const sourceKey = `${seed.source}:${row.publicId}`;
    const sourceHash = hash(row);
    const imported = existing.find((e) => e.sourceKey === sourceKey);
    if (imported)
      return {
        publicId: row.publicId,
        action:
          imported.publicId === row.publicId &&
          imported.sourceHash === sourceHash
            ? "skip"
            : "conflict",
        reason:
          "La ficha ya tiene identidad de importación; nunca sobrescribir ediciones",
        sourceHash,
      };
    const collisions = existing.filter(
      (e) =>
        e.publicId === row.publicId ||
        (!!row.sku && normalize(e.sku || "") === normalize(row.sku)) ||
        normalize(`${e.name}|${e.presentation}`) ===
          normalize(`${row.name}|${row.presentation}`),
    );
    return {
      publicId: row.publicId,
      action: collisions.length ? "conflict" : "create",
      reason: collisions.length
        ? "Coincidencia comercial ambigua; revisar manualmente"
        : "Nueva ficha comercial independiente del inventario anterior",
      sourceHash,
    };
  });
  const summary = {
    create: actions.filter((a) => a.action === "create").length,
    skip: actions.filter((a) => a.action === "skip").length,
    conflict: actions.filter((a) => a.action === "conflict").length,
  };
  const basis = {
    sourceDigest: hash(seed),
    target,
    existing: [...existing].sort((a, b) =>
      a.publicId.localeCompare(b.publicId),
    ),
    actions,
  };
  return {
    schemaVersion: 1,
    target,
    planDigest: hash(basis),
    sourceDigest: basis.sourceDigest,
    summary,
    actions,
    publication: "draft",
    inventory: "uninitialized",
    prices: "pending",
    legacyInventory: "ignored; no reads or writes",
    pendingValidation: ["ref-1325", "ref-1330"],
  };
}

const existingSelect = {
  id: true,
  productId: true,
  updatedAt: true,
  publicId: true,
  sku: true,
  name: true,
  presentation: true,
  sourceKey: true,
  sourceHash: true,
  version: true,
} as const;

export async function applyImport(
  tx: Prisma.TransactionClient,
  seed: Seed,
  expectedDigest: string,
  target: string,
) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(20261020, 1)::text`;
  const existing = await tx.commercialProduct.findMany({
    select: existingSelect,
  });
  const plan = planImport(seed, existing, target);
  if (plan.planDigest !== expectedDigest)
    throw Error(
      "El catálogo o la fuente cambiaron: genera y revisa un nuevo reporte",
    );
  if (plan.summary.conflict)
    throw Error("Hay coincidencias ambiguas: no se importó ninguna ficha");
  if (plan.summary.create)
    throw Error(
      "La importación inicial está cerrada; crea productos desde Productos y su sección Tienda",
    );
  return plan;
}

export function importTarget(connection: string, productionApproved: boolean) {
  const url = new URL(connection);
  const local =
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
    /^\/capillaris_catalog_test_[a-z0-9_]+$/.test(url.pathname);
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw Error("El destino debe ser PostgreSQL");
  const fingerprint = hash({
    host: url.hostname,
    port: url.port || "5432",
    database: url.pathname,
    user: url.username,
  });
  if (!local && !productionApproved)
    throw Error(
      "Destino no aislado bloqueado. Requiere aprobación explícita de producción y huella revisada",
    );
  return { fingerprint, local };
}

export async function runCatalogImport() {
  const args = process.argv.slice(2);
  const seed = JSON.parse(
    readFileSync(resolve(__dirname, "storefront-v1.json"), "utf8"),
  ) as Seed;
  const connection = process.env.CATALOG_DATABASE_URL;
  if (args.includes("--fingerprint")) {
    if (!connection) throw Error("Falta CATALOG_DATABASE_URL explícita");
    const target = importTarget(connection, true);
    console.log(
      JSON.stringify(
        { target: target.fingerprint, local: target.local, connected: false },
        null,
        2,
      ),
    );
    return;
  }
  if (!args.includes("--database")) {
    if (args.includes("--apply"))
      throw Error("--apply requiere --database y un reporte revisado");
    console.log(
      JSON.stringify(
        {
          ...planImport(seed, [], "offline"),
          warning:
            "Reporte sin consultar datos existentes. No autoriza aplicar.",
        },
        null,
        2,
      ),
    );
    return;
  }
  if (!connection)
    throw Error("Falta CATALOG_DATABASE_URL explícita; no se carga .env");
  const productionApproved =
    args.includes("--approve-production") &&
    process.env.CATALOG_IMPORT_APPROVAL === "approved-after-review";
  const target = importTarget(connection, productionApproved);
  if (
    !target.local &&
    args[args.indexOf("--expect-target") + 1] !== target.fingerprint
  )
    throw Error("Falta confirmar la huella exacta del destino");
  const prisma = new PrismaClient({ datasources: { db: { url: connection } } });
  try {
    if (args.includes("--apply")) {
      const index = args.indexOf("--plan");
      if (index < 0 || !args[index + 1])
        throw Error("Falta --plan con el reporte previo revisado");
      const report = JSON.parse(readFileSync(resolve(args[index + 1]), "utf8"));
      if (
        report.target !== target.fingerprint ||
        report.summary?.conflict ||
        !report.planDigest
      )
        throw Error("Reporte de otro destino o con conflictos");
      const result = await prisma.$transaction(
        (tx) => applyImport(tx, seed, report.planDigest, target.fingerprint),
        { isolationLevel: "Serializable", timeout: 30000 },
      );
      console.log(JSON.stringify({ applied: true, ...result }, null, 2));
    } else {
      const existing = await prisma.commercialProduct.findMany({
        select: existingSelect,
      });
      console.log(
        JSON.stringify(planImport(seed, existing, target.fingerprint), null, 2),
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module)
  runCatalogImport().catch(() => {
    // Database errors may contain connection strings: do not echo them.
    console.error(
      "Importación detenida. Revisa destino explícito, migración comercial, conflictos y reporte vigente. No se muestran credenciales.",
    );
    process.exitCode = 1;
  });
