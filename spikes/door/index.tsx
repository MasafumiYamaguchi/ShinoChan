import '@lynx-js/react/debug';
import { root, useEffect, useState } from '@lynx-js/react';

// Network trial (not part of the app): run the connection's contract from a real phone
// against scripts/fake-door.mjs and show what came back. Opened in Lynx Explorer as
//   <door>/door.lynx.bundle?fullscreen=true&door=<door, encoded>&code=<pairing code>

type Row = { name: string; ok: boolean; ms: number; note: string };
type Reply = { status: number; body: Record<string, unknown> };

const props = (lynx.__globalProps ?? {}) as { door?: string; code?: string };
const decode = (s: string | undefined) => {
  try {
    return decodeURIComponent(s ?? '');
  } catch {
    return s ?? '';
  }
};
const DOOR = decode(props.door).replace(/\/$/, '');
const CODE = decode(props.code);

let token = '';

async function call(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await lynx.fetch(`${DOOR}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const expectStatus = (r: Reply, want: number) => {
  if (r.status !== want) throw new Error(`status ${r.status}, want ${want}`);
};

type Event = { n: number; type: string; text?: string };

// Follows a turn to its end; the times are from the moment it was sent.
async function follow(id: string, from: number) {
  let after = 0;
  let polls = 0;
  let firstText = -1;
  const order: number[] = [];
  for (;;) {
    const r = await call('GET', `/v1/turns/${id}/events?after=${after}`);
    polls++;
    // 499: Lynx's own mark for a request that failed or ran out of time (10 s).
    if (r.status === 499 && polls < 20) continue;
    expectStatus(r, 200);
    for (const e of r.body.events as Event[]) {
      order.push(e.n);
      if (e.type === 'text' && firstText < 0) firstText = Date.now() - from;
    }
    after = r.body.next as number;
    if (r.body.done) break;
  }
  if (order.some((n, i) => n !== i + 1))
    throw new Error(`events out of order: ${order.join(',')}`);
  return { polls, firstText };
}

const steps: { name: string; run: () => Promise<string> }[] = [
  {
    name: 'トークンなしは 401',
    run: async () => {
      expectStatus(await call('GET', '/v1/state'), 401);
      return '';
    },
  },
  {
    name: '組にする',
    run: async () => {
      const r = await call('POST', '/v1/pair', {
        code: CODE,
        deviceName: 'trial',
      });
      expectStatus(r, 200);
      token = String(r.body.token);
      return '';
    },
  },
  {
    name: 'ヘッダーが届く',
    run: async () => {
      const r = await call('GET', '/v1/state');
      expectStatus(r, 200);
      return String(r.body.state);
    },
  },
  {
    name: '1 ターン',
    run: async () => {
      const at = Date.now();
      const r = await call('POST', '/v1/turns', {
        clientTurnId: newId(),
        text: 'ただいま',
      });
      expectStatus(r, 202);
      const f = await follow(String(r.body.turnId), at);
      return `最初の文 ${f.firstText} ms（うち仮の間 600 ms）、${f.polls} 回`;
    },
  },
  {
    name: '同じ送信は 1 ターン',
    run: async () => {
      const body = { clientTurnId: newId(), text: 'もう一度' };
      const a = await call('POST', '/v1/turns', body);
      const b = await call('POST', '/v1/turns', body);
      expectStatus(a, 202);
      expectStatus(b, 200);
      if (a.body.turnId !== b.body.turnId) throw new Error('別のターン');
      await follow(String(a.body.turnId), Date.now());
      return '';
    },
  },
  {
    name: '切れた後に続きから',
    run: async () => {
      const at = Date.now();
      const r = await call('POST', '/v1/turns', {
        clientTurnId: newId(),
        text: 'wait 3',
      });
      let dropped = false;
      try {
        const d = await call('GET', '/__spike/drop');
        dropped = d.status !== 200;
      } catch {
        dropped = true;
      }
      if (!dropped) throw new Error('切れたことが分からない');
      const f = await follow(String(r.body.turnId), at);
      return `${f.polls} 回`;
    },
  },
  {
    name: '長く考えるターン（25 秒）',
    run: async () => {
      const at = Date.now();
      const r = await call('POST', '/v1/turns', {
        clientTurnId: newId(),
        text: 'wait 25',
      });
      expectStatus(r, 202);
      const f = await follow(String(r.body.turnId), at);
      return `${f.polls} 回`;
    },
  },
  ...[1, 2, 3].map((n) => ({
    name: `8 秒の待ち ${n}`,
    run: async () => {
      expectStatus(await call('GET', '/__spike/hold?ms=8000'), 200);
      return '';
    },
  })),
];

function Trial() {
  const [rows, setRows] = useState<Row[]>([]);
  const [now, setNow] = useState('');

  useEffect(() => {
    void (async () => {
      const all: Row[] = [];
      for (const step of steps) {
        setNow(step.name);
        const at = Date.now();
        let row: Row;
        try {
          const note = await step.run();
          row = { name: step.name, ok: true, ms: Date.now() - at, note };
        } catch (e) {
          row = {
            name: step.name,
            ok: false,
            ms: Date.now() - at,
            note: String((e as Error)?.message ?? e),
          };
        }
        all.push(row);
        setRows([...all]);
      }
      let sent = '結果を送った';
      try {
        await call('POST', '/__spike/result', { rows: all });
      } catch {
        sent = '結果は送れなかった';
      }
      setNow(`おわり（${sent}）`);
    })();
  }, []);

  const line = { fontSize: '15px', color: '#222222' } as const;
  return (
    <view
      style={{
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        padding: '64px 20px 20px',
        backgroundColor: '#ffffff',
      }}
    >
      <text style={{ fontSize: '20px', color: '#222222' }}>接続の試し</text>
      <text style={{ ...line, marginBottom: '12px' }}>{now}</text>
      {rows.map((r) => (
        <text key={r.name} style={{ ...line, marginBottom: '8px' }}>
          {`${r.ok ? '○' : '×'} ${r.name}  ${r.ms} ms  ${r.note}`}
        </text>
      ))}
    </view>
  );
}

root.render(<Trial />);
