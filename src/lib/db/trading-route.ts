import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { requestSession, isSameOrigin } from '@/lib/auth/request';
import { getDatabase } from './neon';
import { changeStatements, readStatement, type Resource } from './trading-queries';

export function tradingRoute(resource: Resource) {
  return {
    async GET(request: NextRequest) {
      const user = await requestSession(request);
      if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
      try {
        const statement = readStatement(resource, user.id);
        const result = await getDatabase().query(statement.text, statement.values);
        return NextResponse.json({ data: result.map((item) => item.row) }, { headers: { 'Cache-Control': 'no-store' } });
      } catch { return NextResponse.json({ error: 'database_unavailable' }, { status: 503 }); }
    },
    async PATCH(request: NextRequest) {
      const user = await requestSession(request);
      if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
      if (!isSameOrigin(request)) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
      let statements;
      try {
        const text = await request.text();
        if (text.length > 3_500_000) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
        statements = changeStatements(resource, user.id, JSON.parse(text));
      } catch { return NextResponse.json({ error: 'invalid_changes' }, { status: 400 }); }
      try {
        if (statements.length) {
          const sql = getDatabase();
          await sql.transaction(statements.map((statement) => sql.query(statement.text, statement.values)));
        }
        return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
      } catch { return NextResponse.json({ error: 'write_failed' }, { status: 503 }); }
    },
  };
}
