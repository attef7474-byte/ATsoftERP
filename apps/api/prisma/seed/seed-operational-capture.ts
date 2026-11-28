import { config } from 'dotenv';
import { PrismaMssql } from '@prisma/adapter-mssql';
import { PrismaClient } from '@prisma/client';
import { seedOperationalCapture } from './operational-capture-seed';

config({ path: '.env', quiet: true });
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const prisma = new PrismaClient({ adapter: new PrismaMssql(url) });
seedOperationalCapture(prisma, { branchId: process.env.OPCAP_STARTER_BRANCH_ID, actorId: process.env.OPCAP_STARTER_ACTOR_ID })
  .then(result => console.log('Operational capture configured. Starter drafts created: ' + result.starters))
  .catch(error => { console.error('Operational capture seed failed: ' + (error.code ?? error.name)); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
