import test from 'node:test';
import assert from 'node:assert/strict';
import { reserveBudgetForQuery, settleCompletedQuery, getBudgetStatus, RESERVATION_AMOUNT_USD } from '../src/services/ai-budget-service.ts';
import { buildAnalystGroundingContext, callDeepSeekFlash, MAX_INPUT_TOKENS_LIMIT } from '../src/services/ai-analyst-service.ts';

test('2. Prueba de aislamiento entre dos usuarios: User A no accede ni contamina datos de User B', async () => {
  const userA = '11111111-1111-1111-1111-111111111111';
  const userB = '22222222-2222-2222-2222-222222222222';

  const userATrades = [
    {
      id: 'trade-a-1',
      userId: userA,
      symbol: 'NQ',
      direction: 'Long',
      entryDate: '2026-10-30T09:35:00',
      status: 'Win',
      rMultiple: 2.0,
      pdArrays: ['Breaker Block'],
      sourceType: 'real',
      notes: 'Trade exclusivo de Usuario A',
      hasDataConflict: false,
      rUnrecorded: false,
    },
  ];

  const contextA = buildAnalystGroundingContext(userATrades, 'real');
  assert.equal(contextA.sampleSummary.totalTrades, 1);
  assert.ok(contextA.systemPrompt.includes('trade-a-1'));

  const contextB = buildAnalystGroundingContext([], 'real');
  assert.equal(contextB.sampleSummary.totalTrades, 0);
  assert.equal(contextB.systemPrompt.includes('trade-a-1'), false, 'El contexto de User B no debe contener trades de User A');

  const clientMock = {
    rpc: async (name, args) => {
      if (name === 'reserve_ai_query') {
        return {
          data: {
            success: true,
            ledger_id: `res-${args.p_user_id}`,
          },
          error: null,
        };
      }
      if (name === 'get_ai_budget_summary') {
        const isUserA = args.p_user_id === userA;
        return {
          data: {
            billing_month: '2026-11',
            today_queries: isUserA ? 20 : 0,
            max_daily_queries: 20,
            current_month_spent_usd: 1.50,
            max_monthly_budget_usd: 5.0,
            remaining_budget_usd: 3.50,
            is_daily_limit_reached: isUserA,
            is_monthly_budget_reached: false,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  const statusA = await getBudgetStatus(userA, clientMock);
  const statusB = await getBudgetStatus(userB, clientMock);

  assert.equal(statusA.isDailyLimitReached, true, 'User A debe tener límite alcanzado');
  assert.equal(statusB.isDailyLimitReached, false, 'User B debe tener consultas disponibles');
  assert.equal(statusB.todayQueries, 0);
});

// -----------------------------------------------------------------------------
// Test 3: Fail-Closed Protection (PostgreSQL failure blocks DeepSeek)
// -----------------------------------------------------------------------------
test('3. Prueba de falla de PostgreSQL: debe bloquear DeepSeek inmediatamente (fail-closed)', async () => {
  const userId = 'fail-closed-test-user';

  const brokenClient = {
    rpc: async () => {
      throw new Error('Database connection refused (503 Service Unavailable)');
    },
  };

  const result = await reserveBudgetForQuery({
    userId,
    budgetClient: brokenClient,
    allowTestMemoryFallback: false,
  });

  assert.equal(result.ok, false, 'La reserva debe fallar si la base de datos no está disponible');
  assert.equal(result.error, 'budget_unavailable');
  assert.equal(result.reservationId, '');
  assert.ok(result.message.includes('bloqueada preventivamente'));
});

// -----------------------------------------------------------------------------
// Test 4: Direct RPC manipulation is denied to public / anon clients
// -----------------------------------------------------------------------------
test('5. Prueba de liquidación fallida: RPC con error o success=false NO reporta liquidación exitosa', async () => {
  const userId = 'user-settle-fail';
  const reservationId = '00000000-0000-0000-0000-000000000099';

  // Client simulating an RPC failure or rejection by PostgreSQL
  const rejectingClient = {
    rpc: async (name) => {
      if (name === 'settle_ai_query') {
        return {
          data: { success: false, error: 'invalid_reservation', message: 'Reserva no encontrada o ya liquidada' },
          error: null,
        };
      }
      if (name === 'get_ai_budget_summary') {
        return {
          data: {
            billing_month: '2026-11',
            today_queries: 1,
            max_daily_queries: 20,
            current_month_spent_usd: RESERVATION_AMOUNT_USD, // reservation remains committed
            max_monthly_budget_usd: 5.0,
            remaining_budget_usd: 5.0 - RESERVATION_AMOUNT_USD,
            is_daily_limit_reached: false,
            is_monthly_budget_reached: false,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  const settlement = await settleCompletedQuery({
    reservationId,
    userId,
    promptTokens: 1000,
    completionTokens: 200,
    budgetClient: rejectingClient,
    allowTestMemoryFallback: false,
  });

  // Must report ok: false and NOT report successful settlement
  assert.equal(settlement.ok, false, 'No debe reportar liquidación exitosa si PostgreSQL rechazó');
  assert.ok(settlement.error.includes('Reserva no encontrada'));
  // And the budget still considers the reservation committed ($0.010 USD retained)
  assert.equal(settlement.budgetStatus.currentMonthSpentUsd, RESERVATION_AMOUNT_USD);
});

// -----------------------------------------------------------------------------
// Test 6: Pending reservations are retained in budget and not automatically released
// -----------------------------------------------------------------------------
test('6. Prueba de reservas pendientes: se conservan en cómputo mensual para no exceder $5.00', async () => {
  const userId = 'user-pending-res-test';

  const clientWithPendingRes = {
    rpc: async (name) => {
      if (name === 'get_ai_budget_summary') {
        return {
          data: {
            billing_month: '2026-11',
            today_queries: 5,
            max_daily_queries: 20,
            current_month_spent_usd: 4.995000, // completed + pending reservations sum up to $4.995
            max_monthly_budget_usd: 5.0,
            remaining_budget_usd: 0.005000,
            is_daily_limit_reached: false,
            is_monthly_budget_reached: false,
          },
          error: null,
        };
      }
      if (name === 'reserve_ai_query') {
        // Next reservation of $0.010 would exceed $5.00 ($4.995 + $0.010 = $5.005 > $5.00)
        return {
          data: {
            success: false,
            error: 'budget_exceeded',
            message: 'Presupuesto mensual de IA alcanzado ($5.00 USD).',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  const reservation = await reserveBudgetForQuery({
    userId,
    budgetClient: clientWithPendingRes,
    allowTestMemoryFallback: false,
  });

  assert.equal(reservation.ok, false, 'Debe bloquear sobregasto cuando las reservas pendientes cubren el saldo');
  assert.equal(reservation.error, 'budget_exceeded');
  assert.ok(reservation.message.includes('$5.00 USD'));
});

// -----------------------------------------------------------------------------
// Test 7: Context token ceiling enforcement in callDeepSeekFlash
// -----------------------------------------------------------------------------
test('7. Cota efectiva de tokens de entrada: callDeepSeekFlash rechaza antes de llamar a la red si excede 8.000 tokens', async () => {
  // Generate massive prompt exceeding 8,000 tokens (> 28,000 chars)
  const oversizedSystemPrompt = 'A'.repeat(30000);

  await assert.rejects(
    async () => {
      await callDeepSeekFlash({
        apiKey: 'sk-test-key-valid',
        systemPrompt: oversizedSystemPrompt,
        userMessage: 'pregunta normal',
      });
    },
    {
      message: new RegExp(`excede el límite máximo de ${MAX_INPUT_TOKENS_LIMIT} tokens`),
    }
  );
});
