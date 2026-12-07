import { dbConnectionString, dbSsl } from "@/lib/dbTls";
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

// Singleton — reuse across warm serverless invocations (dev AND prod)
const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

function createPrismaClient() {
  const connectionString = dbConnectionString(process.env.SUPABASE_POSTGRES_PRISMA_URL ?? '');

  // Serverless-optimised pool: small size, short timeouts
  // pgbouncer handles real pooling; pg Pool is a thin layer here
  const pool = new Pool({
    connectionString,
    // ในเครื่อง/CI ไม่มี SSL; Supabase = TLS + ตรวจ cert กับ Supabase Root CA (src/lib/dbTls.ts)
    ssl: dbSsl(connectionString),
    max: 3,                       // ไม่เกิน 3 connections ต่อ lambda instance
    idleTimeoutMillis: 10_000,    // ปิด idle connection เร็ว (10s)
    connectionTimeoutMillis: 5_000, // timeout ถ้า connect ไม่ได้ใน 5s
  });

  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({ adapter });

  return client;
}

// Reuse singleton in both dev and prod to avoid re-creating pool on every warm invocation
export const prisma = globalForPrisma.prisma ?? createPrismaClient();
globalForPrisma.prisma = prisma;
