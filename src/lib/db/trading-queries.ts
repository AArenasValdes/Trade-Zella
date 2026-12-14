// Only these server-selected identifiers may enter SQL. All values use parameters.
export const resources = {
  trades: { table: 'trades', key: 'id', order: 'entry_date desc', columns: 'id account_id playbook_id symbol direction entry_date entry_price exit_price stop_loss take_profit size risk_percent_used htf_aligned gross_pnl commission net_pnl planned_rr r_multiple status killzone pd_arrays checklist_completed setup_grade daily_bias dol_target timeframe followed_plan psychology_tag trading_view_url screenshot_path screenshot_data_url notes time_precision operational_window calculation_mode pnl_provenance commission_unmeasured prices_unrecorded r_unrecorded plan_unrecorded has_data_conflict conflict_reasons realized_net_return_pct duration_minutes source_type' },
  accounts: { table: 'trading_accounts', key: 'id', order: 'created_at', columns: 'id name firm initial_balance profit_target max_drawdown daily_loss_limit is_technical has_verified_balance' },
  playbooks: { table: 'playbooks', key: 'id', order: 'created_at', columns: 'id name description default_killzone required_pd_arrays rules' },
  notes: { table: 'daily_journal_notes', key: 'note_date', order: 'note_date desc', columns: 'note_date pre_market_bias dol_target high_impact_news pre_market_notes post_market_review followed_daily_rules timeframe_context session_window no_trade no_trade_reason completed_rule_ids' },
  rules: { table: 'personal_trading_rules', key: 'id', order: 'sort_order, id', columns: 'id rule_text sort_order' },
} as const;
export type Resource = keyof typeof resources;
export interface Statement { text: string; values: unknown[] }

export function readStatement(resource: Resource, owner: string): Statement {
  const { table, order } = resources[resource];
  // jsonb keeps date/timestamp fields as wall-clock strings, bypassing JS Date conversion.
  return { text: `select to_jsonb(t) - 'user_id' as row from public.${table} t where user_id = $1 order by ${order}`, values: [owner] };
}

export function changeStatements(resource: Resource, owner: string, input: unknown): Statement[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid_changes');
  const { changedRows, deletedIds } = input as Record<string, unknown>;
  if (!Array.isArray(changedRows) || !Array.isArray(deletedIds) || changedRows.length > 1000 || deletedIds.length > 1000) throw new Error('invalid_changes');
  if (!deletedIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 200)) throw new Error('invalid_ids');
  const { table, key, columns } = resources[resource];
  const allowed = new Set<string>(columns.split(' '));
  const statements: Statement[] = changedRows.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_row');
    const row = value as Record<string, unknown>;
    const keys = Object.keys(row);
    if (keys.some((column) => !allowed.has(column)) || typeof row[key] !== 'string' || !row[key] || String(row[key]).length > 200) throw new Error('invalid_columns');
    if (row.screenshot_data_url != null && (typeof row.screenshot_data_url !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(row.screenshot_data_url) || row.screenshot_data_url.length > 2_000_000)) throw new Error('invalid_screenshot');
    const updates = keys.filter((column) => column !== key).map((column) => `${column} = excluded.${column}`);
    return {
      text: `insert into public.${table} (user_id, ${keys.join(', ')}) select $1::uuid, ${keys.map((column) => `r.${column}`).join(', ')} from jsonb_populate_record(null::public.${table}, $2::jsonb) r on conflict (user_id, ${key}) ${updates.length ? `do update set ${updates.join(', ')}` : 'do nothing'}`,
      values: [owner, JSON.stringify(row)],
    };
  });
  if (deletedIds.length) statements.push({
    text: `delete from public.${table} where user_id = $1 and ${key}::text = any($2::text[])`, values: [owner, deletedIds],
  });
  return statements;
}
