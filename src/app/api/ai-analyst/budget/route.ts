import { NextRequest, NextResponse } from 'next/server';
import { requestSession } from '@/lib/auth/request';
import { createBudgetClient } from '@/lib/db/budget';
import { getBudgetStatus } from '@/services/ai-budget-service';

export async function GET(req: NextRequest) {
  const user = await requestSession(req);
  if (!user) {
    return NextResponse.json(
      { error: 'unauthorized', message: 'Inicia sesión en Martin OS para consultar el presupuesto de IA.' },
      { status: 401 }
    );
  }

  const adminClient = createBudgetClient();
  const budget = await getBudgetStatus(user.id, adminClient);
  return NextResponse.json({ budget });
}
