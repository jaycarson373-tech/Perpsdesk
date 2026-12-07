import "server-only";
import { z } from "zod";

const flag = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const Env = z.object({
  DESK_API_URL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.replace(/\/+$/, "") : undefined))
    .pipe(z.string().url().optional()),
  DESK_ADMIN_TOKEN: z.string().optional().transform((v) => v || undefined),
  DASHBOARD_PASSWORD: z.string().optional().transform((v) => v || undefined),
  DASHBOARD_USER: z.string().optional().transform((v) => v || "desk"),
  ALLOW_PUBLIC_DASHBOARD: flag,
});

export type ServerEnv = z.infer<typeof Env>;

let cached: ServerEnv | undefined;

/** Parsed server env. Read at request time so Vercel env changes apply without code changes. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid dashboard env: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  cached = parsed.data;
  return cached;
}

export const isDemo = () => !serverEnv().DESK_API_URL;
