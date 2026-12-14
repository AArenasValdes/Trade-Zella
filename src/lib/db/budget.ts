import 'server-only';
import type { BudgetClient } from '@/services/ai-budget-service';
import { getOwnerId } from '@/lib/auth/session';
import { getDatabase } from './neon';

const functions = {
  reserve_ai_query: ['p_user_id', 'p_billing_month', 'p_reserve_amount'],
  settle_ai_query: ['p_ledger_id', 'p_user_id', 'p_prompt_tokens', 'p_completion_tokens', 'p_actual_cost_usd', 'p_query_preview', 'p_status'],
  get_ai_budget_summary: ['p_user_id', 'p_billing_month'],
} as const;

export function createBudgetClient(): BudgetClient {
  return {
    async rpc(name, args) {
      try {
        if (args.p_user_id !== getOwnerId()) throw new Error('invalid_owner');
        const keys = functions[name];
        const sql = getDatabase();
        const state = await sql`select ledger_source_complete from private.migration_state where id = 1`;
        if (state[0]?.ledger_source_complete !== true) throw new Error('ledger_not_reconciled');
        const rows = await sql.query(`select public.${name}(${keys.map((_, index) => `$${index + 1}`).join(', ')}) as result`, keys.map((key) => args[key]));
        return { data: rows[0].result, error: null };
      } catch { return { data: null, error: { message: 'Presupuesto no disponible.' } }; }
    },
  };
}
