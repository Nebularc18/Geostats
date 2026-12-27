import { HeadBucketCommand } from "@aws-sdk/client-s3";
import IORedis from "ioredis";
import { PrismaClient } from "@geostats/db";
import { requiredEnv, validateRuntimeEnv } from "./config/env";
import { createS3Client } from "./storage/object-storage";

async function main() {
  validateRuntimeEnv();

  const redis = new IORedis(requiredEnv("REDIS_URL"), {
    maxRetriesPerRequest: 0,
    lazyConnect: true
  });
  const prisma = new PrismaClient();
  const s3 = createS3Client();

  try {
    await redis.connect();
    const results = await Promise.allSettled([
      prisma.user.count({ take: 1 }),
      redis.ping().then((pong) => {
        if (pong !== "PONG") {
          throw new Error(`Redis ping returned ${pong}`);
        }
      }),
      s3.send(new HeadBucketCommand({ Bucket: requiredEnv("S3_BUCKET") }))
    ]);
    const failed = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed.length > 0) {
      throw new AggregateError(
        failed.map((result) => result.reason),
        "Health checks failed"
      );
    }
  } finally {
    await Promise.allSettled([redis.quit(), prisma.$disconnect()]);
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
