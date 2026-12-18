import { parseConfig } from "./config.js";
import { createDependencies, deadline } from "./infrastructure.js";
import { hashPassword, passwordSchema, planSeeds } from "./domain.js";
import type { Role, AccountStatus } from "@prisma/client";
const config = parseConfig(process.env);
const password = passwordSchema.parse(process.env.DEMO_PASSWORD);
if (password.includes("REPLACE_ME")) throw new Error("Generate DEMO_PASSWORD with setup first.");
const deps = createDependencies(config);
const { db, storage } = deps;
const demo: Array<{
  name: string;
  role: Role;
  plan: string;
  status?: AccountStatus;
  expired?: boolean;
}> = [
  { name: "admin", role: "ADMIN", plan: "ULTIMATE" },
  { name: "editor", role: "CONTENT_EDITOR", plan: "PREMIUM" },
  { name: "media", role: "MEDIA_OPS", plan: "PREMIUM" },
  { name: "support", role: "SUBSCRIPTION_SUPPORT", plan: "PREMIUM" },
  { name: "free", role: "VIEWER", plan: "FREE" },
  { name: "basic", role: "VIEWER", plan: "BASIC" },
  { name: "premium", role: "VIEWER", plan: "PREMIUM" },
  { name: "ultimate", role: "VIEWER", plan: "ULTIMATE" },
  { name: "expired", role: "VIEWER", plan: "PREMIUM", expired: true },
  { name: "suspended", role: "VIEWER", plan: "FREE", status: "SUSPENDED" },
];
try {
  if (!(await deadline(storage.bucketExists(config.STORAGE_BUCKET), 10000)))
    await deadline(storage.makeBucket(config.STORAGE_BUCKET), 10000);
  // Remove anonymous bucket policies from this dedicated sandbox bucket.
  await deadline(storage.makePrivate(config.STORAGE_BUCKET), 10000);
  const passwordHash = await hashPassword(password);
  await db.$transaction(
    async (tx) => {
      for (const plan of planSeeds)
        await tx.plan.upsert({ where: { code: plan.code }, create: { ...plan }, update: {} });
      const now = new Date();
      for (const account of demo) {
        const email = account.name + "@streamsphere.example";
        const startsAt = new Date(now.getTime() - 86400000 * 30);
        const expiresAt =
          account.plan === "FREE"
            ? null
            : new Date(now.getTime() + (account.expired ? -1 : 30) * 86400000);
        await tx.user.upsert({
          where: { email },
          update: {},
          create: {
            email,
            displayName: account.name[0]!.toUpperCase() + account.name.slice(1) + " Demo",
            passwordHash,
            role: account.role,
            status: account.status ?? "ACTIVE",
            subscription: { create: { planCode: account.plan, startsAt, expiresAt } },
          },
        });
      }
      const catalog = [
        {
          slug: "science",
          name: "Science",
          items: [
            [
              "orbit-drift",
              "Orbit Drift",
              "A research crew studies an unusual signal beyond Earth's orbit.",
              "PREMIUM",
            ],
            [
              "blue-horizon",
              "Blue Horizon",
              "A short educational journey across Earth's oceans.",
              "FREE",
            ],
          ],
        },
        {
          slug: "documentary",
          name: "Documentary",
          items: [
            ["forest-notes", "Forest Notes", "A study of a fictional woodland ecosystem.", "FREE"],
            [
              "city-after-dark",
              "City After Dark",
              "A synthetic documentary about urban life after sunset.",
              "PREMIUM",
            ],
          ],
        },
        {
          slug: "adventure",
          name: "Adventure",
          items: [
            [
              "summit-route",
              "Summit Route",
              "An expedition team follows a remote mountain path.",
              "FREE",
            ],
            [
              "desert-signal",
              "Desert Signal",
              "A crew explores a mysterious desert observatory.",
              "PREMIUM",
            ],
          ],
        },
      ] as const;
      for (const category of catalog) {
        const c = await tx.category.upsert({
          where: { slug: category.slug },
          create: { slug: category.slug, name: category.name },
          update: {},
        });
        for (const [slug, title, description, accessTier] of category.items)
          await tx.content.upsert({
            where: { slug },
            update: {},
            create: {
              slug,
              title,
              description,
              accessTier,
              categoryId: c.id,
              type: "MOVIE",
              status: "PUBLISHED",
              publishedAt: now,
            },
          });
        if (category.slug === "science")
          await tx.content.upsert({
            where: { slug: "unpublished-sample" },
            update: {},
            create: {
              slug: "unpublished-sample",
              title: "Unpublished Sample",
              description: "Draft used for visibility tests.",
              type: "MOVIE",
              categoryId: c.id,
            },
          });
      }
    },
    { timeout: 15000 },
  );
  console.log(
    "Seed complete: four plans, ten synthetic accounts, six catalog titles, one draft, private bucket. Existing accounts and passwords preserved.",
  );
} catch (error) {
  console.error(
    "Seed failed. Check database, migration and RustFS credentials.",
    error instanceof Error ? error.name : "Error",
  );
  process.exitCode = 1;
} finally {
  deps.redis.disconnect();
  storage.destroy();
  await db.$disconnect();
}
