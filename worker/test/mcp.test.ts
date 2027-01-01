// MCP for agents, end to end against the real Worker and a fresh local database: signing
// in through the OAuth provider (register, PKCE authorize with consent, token), then the
// four tools through a real MCP client. Covers who may do what, that writes go through
// the bill's own rules, and that retries never apply a change twice.

import { createHash, randomBytes } from 'node:crypto';
import { createServer, request } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LocalWorker } from './local-worker';
import { startLocalWorker } from './local-worker';

let api: LocalWorker;
let n = 0;
const person = (name: string) => `${name}${++n}@example.com`;
const hex = () => randomBytes(8).toString('hex');
const READ = 'splits:read';
const WRITE = 'splits:write';
const REDIRECT = 'http://127.0.0.1:9/callback';
/** Every tool the server offers, in name order */
const TOOLS = [
  'add_expense',
  'add_expenses',
  'add_person',
  'add_photo',
  'create_split',
  'get_photo',
  'get_split',
  'list_splits',
  'move_photo',
  'record_payment',
  'remove_expense',
  'remove_payment',
  'remove_person',
  'remove_photo',
  'rename_person',
  'route_payments',
  'update_expense',
];
/** What a connection allowed only to read is offered */
const READ_TOOLS = ['get_photo', 'get_split', 'list_splits'];

beforeAll(async () => {
  api = await startLocalWorker();
}, 180_000);

afterAll(() => api?.stop(), 30_000);

const b64url = (bytes: Buffer) => bytes.toString('base64url');

/** What the provider answers at the token endpoint */
async function tokenRequest(fields: Record<string, string>) {
  const res = await fetch(`${api.base}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });
  return { status: res.status, data: (await res.json()) as Record<string, string> };
}

/**
 * Connects an agent as `email`, the way a person would: with the client registered, the
 * person (signed in as `email`) allows `scope` on the consent page, and the code is
 * exchanged with its PKCE verifier
 */
/** The agent's app, registered once for the file as a client would: each grant is its own */
let registering: Promise<string> | null = null;
function registeredClient() {
  registering ??= (async () => {
    const registered = await fetch(`${api.base}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Test agent',
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    });
    expect(registered.status).toBe(201);
    return ((await registered.json()) as { client_id: string }).client_id;
  })();
  return registering;
}

async function grant(email: string, scope: string[], requested = scope) {
  const clientId = await registeredClient();

  const verifier = b64url(randomBytes(32));
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: requested.join(' '),
    state: 'state-1',
    code_challenge: b64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    resource: `${api.base}/mcp`,
  });
  const authorize = `${api.base}/oauth/authorize?${query}`;
  const page = await fetch(authorize, { headers: { 'X-Dev-User': email } });
  const html = await page.text();
  expect(page.status).toBe(200);
  // The page says who is granting what, to which app
  expect(html).toContain('Signed in as');
  expect(html).toContain(`<span>${email}</span>`);
  expect(html).toContain('Test agent');
  // Both scopes are offered and ticked, whatever the client asked for
  for (const s of [READ, WRITE]) {
    expect(html).toContain(`name="scope" value="${s}" checked`);
  }
  // Each says all it allows, removing, photos, payments and people included
  expect(html).toContain('See your splits');
  expect(html).toContain('Their people, expenses, balances and photos');
  expect(html).toContain('add, change and remove expenses and photos');
  expect(html).toContain('Record and remove payments');
  expect(html).toContain('Add, rename or remove people');
  // Where its access goes, and that a registered app's name is its own claim
  expect(html).toContain('name not verified');
  expect(html).toContain(new URL(REDIRECT).hostname);
  const handle = /name="handle" value="([^"]+)"/.exec(html)![1];
  const cookie = page.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

  const form = new URLSearchParams({ handle, decision: 'approve' });
  for (const s of scope) form.append('scope', s);
  const allowed = await fetch(authorize, {
    method: 'POST',
    headers: {
      'X-Dev-User': email,
      'Cookie': cookie,
      'Content-Type': 'application/x-www-form-urlencoded',
      // Allowed from a browser, as a person would
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
    },
    body: form,
    redirect: 'manual',
  });
  expect(allowed.status).toBe(302);
  const back = new URL(allowed.headers.get('Location')!);
  expect(back.searchParams.get('state')).toBe('state-1');

  const { status, data } = await tokenRequest({
    grant_type: 'authorization_code',
    code: back.searchParams.get('code')!,
    redirect_uri: REDIRECT,
    client_id: clientId,
    code_verifier: verifier,
  });
  expect(status).toBe(200);
  return { access: data.access_token, refresh: data.refresh_token, clientId };
}

/** A real MCP client, connected with `token` */
async function connect(token: string) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${api.base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  // The newest protocol this SDK speaks, agreed with the server
  expect(transport.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
  return client;
}

type Answer = { error?: { code: string; message: string }; [key: string]: any };

/** A tool's answer: its structured result, or its error */
async function tool(client: Client, name: string, args: Record<string, unknown>): Promise<Answer> {
  const res = await client.callTool({ name, arguments: args });
  if (res.isError) {
    const text = (res.content as { text: string }[])[0].text;
    // The SDK refuses input that doesn't fit the tool's schema before the tool runs
    if (!text.startsWith('{')) return { error: { code: 'schema', message: text } };
    return JSON.parse(text) as Answer;
  }
  return res.structuredContent as Answer;
}

/** A raw JSON-RPC call to /mcp, for what happens before the MCP server is reached */
const rawCall = (token: string | null, body: unknown) =>
  fetch(`${api.base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

/** How long an unfinished upload waits for its answer: less than the Worker waits for the rest */
const UNFINISHED_WAIT_MS = 10_000;

/**
 * Sends /mcp `size` bytes in pieces, without saying how much or that it's done, and answers
 * with what comes back meanwhile. A Worker that waits for the rest never answers, which
 * fails. Nothing is sent after the last byte it has to read, as fetch would go on doing:
 * bytes arriving once it has answered reset the connection, and the answer is lost.
 */
const unfinishedUpload = (token: string, size: number) =>
  new Promise<{ status?: number; data: unknown }>((done, fail) => {
    const req = request(`${api.base}/mcp`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'Transfer-Encoding': 'chunked',
      },
      agent: false,
    });
    const late = setTimeout(
      () => req.destroy(new Error(`No answer to ${size} bytes of an unfinished upload`)),
      UNFINISHED_WAIT_MS,
    );
    req.on('close', () => clearTimeout(late));
    req.on('error', fail);
    req.on('response', (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (part: string) => (text += part));
      res.on('error', fail);
      res.on('end', () => {
        req.destroy();
        try {
          done({ status: res.statusCode, data: JSON.parse(text) });
        } catch {
          done({ status: res.statusCode, data: text });
        }
      });
    });
    const piece = Buffer.alloc(64 * 1024, ' ');
    for (let left = size; left > 0; left -= piece.length) req.write(piece.subarray(0, left));
  });

/** A split owned by `owner` with Bob and Cat in its bill, and `members` sharing it */
async function trip(owner: string, ...members: string[]) {
  const id = hex();
  await api.call(owner, 'POST', '/api/splits', { id, name: 'Trip', currency: 'MYR' });
  const token: string = (await api.call(owner, 'GET', `/api/splits/${id}`)).data.shareToken;
  for (const m of members) {
    const opened = await api.call(m, 'POST', `/api/join/${token}`);
    await api.call(m, 'POST', `/api/invites/${opened.data.inviteId}/accept`);
  }
  const [me, bob, cat] = [hex(), hex(), hex()];
  await api.call(owner, 'POST', `/api/splits/${id}/changes`, {
    changes: [
      { op: 'addPerson', id: me, name: 'Owner', memberEmail: owner },
      { op: 'addPerson', id: bob, name: 'Bob' },
      { op: 'addPerson', id: cat, name: 'Cat' },
    ],
  });
  return { id, shareToken: token, me, bob, cat };
}

const itemsOf = async (who: string, id: string) =>
  (await api.call(who, 'GET', `/api/splits/${id}`)).data.items as Record<string, any>[];

describe('signing in', () => {
  it('points an unauthenticated client at the OAuth metadata, and never serves the app there', async () => {
    const res = await rawCall(null, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain(
      `resource_metadata="${api.base}/.well-known/oauth-protected-resource/mcp"`,
    );
    const resource = await (
      await fetch(`${api.base}/.well-known/oauth-protected-resource/mcp`)
    ).json();
    expect(resource).toMatchObject({
      resource: `${api.base}/mcp`,
      authorization_servers: [api.base],
      scopes_supported: [READ, WRITE],
    });
    expect(res.headers.get('WWW-Authenticate')).toContain(`scope="${READ} ${WRITE}"`);
    const server = (await (
      await fetch(`${api.base}/.well-known/oauth-authorization-server`)
    ).json()) as Record<string, unknown>;
    expect(server).toMatchObject({
      authorization_endpoint: `${api.base}/oauth/authorize`,
      token_endpoint: `${api.base}/oauth/token`,
      code_challenge_methods_supported: ['S256'],
    });
    // Anything else there is a plain 404, not the app's page
    for (const path of ['/.well-known/openid-configuration', '/oauth/elsewhere', '/mcp/other']) {
      const other = await fetch(`${api.base}${path}`);
      expect([401, 404]).toContain(other.status);
      expect(other.headers.get('Content-Type') ?? '').not.toContain('text/html');
    }
  });

  it('keeps registering to apps of a sensible size, and only so many a minute', async () => {
    const register = (metadata: Record<string, unknown>, address = '203.0.113.7') =>
      fetch(`${api.base}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': address },
        body: JSON.stringify({
          redirect_uris: [REDIRECT],
          token_endpoint_auth_method: 'none',
          ...metadata,
        }),
      });
    // A name of half a megabyte is turned away before anything is kept
    const huge = await register({ client_name: 'x'.repeat(512 * 1024) }, '203.0.113.1');
    expect(huge.status).toBe(413);
    const long = await register({ client_name: 'x'.repeat(101) }, '203.0.113.2');
    expect(long.status).toBe(400);
    expect(await long.json()).toMatchObject({ error: 'invalid_client_metadata' });
    const redirects = Array.from({ length: 6 }, (_, i) => `${REDIRECT}${i}`);
    expect((await register({ redirect_uris: redirects }, '203.0.113.3')).status).toBe(400);

    // Ten a minute from one address, then the next waits; another address isn't held back.
    // The limit counts per minute of the clock, and a run can straddle two, so register
    // until refused, up to 21 times: at least one minute then sees more than ten.
    let accepted = 0;
    let refused: Response | null = null;
    for (let i = 0; i < 21 && refused == null; i++) {
      const res = await register({ client_name: `Agent ${i}` });
      if (res.status === 201) accepted++;
      else refused = res;
    }
    expect(refused?.status).toBe(429);
    expect(await refused?.json()).toMatchObject({ error: 'temporarily_unavailable' });
    expect(accepted).toBeGreaterThanOrEqual(10);
    expect((await register({ client_name: 'Elsewhere' }, '203.0.113.9')).status).toBe(201);
  });

  it('reads a request only so far, and answers one that is not JSON as ever', async () => {
    const { access } = await grant(person('alice'), [READ]);
    const notJson = await fetch(`${api.base}/mcp`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${access}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
      },
      body: '{"jsonrpc":',
    });
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toMatchObject({ error: { code: -32700 } });
    // A batch past the transport's own limit is still refused by it
    const batch = Array.from({ length: 101 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i,
      method: 'ping',
    }));
    expect((await rawCall(access, batch)).status).toBe(400);

    // Sent in pieces, without saying how much: refused one byte past the limit (4 MB),
    // without waiting for the rest. Last, as an upload refused before it's finished can
    // take its connection with it
    const tooLarge = await unfinishedUpload(access, 4 * 1024 * 1024 + 1);
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.data).toMatchObject({ error: { message: 'Request body too large' } });
  }, 20_000);

  it('refuses a missing, made-up or revoked token, and a refreshed one works', async () => {
    const { access, refresh, clientId } = await grant(person('alice'), [READ]);
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    expect((await rawCall('not-a-token', list)).status).toBe(401);
    // A page on another site can't use someone's token from the browser
    const fromElsewhere = await fetch(`${api.base}/mcp`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${access}`,
        'Origin': 'https://elsewhere.example',
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
      },
      body: JSON.stringify(list),
    });
    expect(fromElsewhere.status).toBe(403);

    const refreshed = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(200);
    const client = await connect(refreshed.data.access_token);
    // Allowed to read only: offered the reading tools alone, and refused the rest
    const offered = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(offered).toEqual(READ_TOOLS);

    const revocation = await fetch(`${api.base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: access, client_id: clientId }),
    });
    expect(revocation.status).toBe(200);
    expect((await rawCall(access, list)).status).toBe(401);
  });

  it('lists the agents an account let in, for it alone, and disconnecting one ends its tokens', async () => {
    const alice = person('alice');
    const bob = person('bob');
    const before = Date.now();
    const { access, refresh, clientId } = await grant(alice, [READ]);
    const bobs = await grant(bob, [READ, WRITE]);
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

    const listed = await api.call(alice, 'GET', '/api/me/agents');
    expect(listed.status).toBe(200);
    expect(listed.data).toEqual([
      {
        id: expect.any(String),
        name: 'Test agent',
        scopes: [READ],
        connectedAt: expect.any(Number),
        // Its address to return to is on the computer itself, as Claude Code's is
        returnsTo: { computer: true },
        approvedOn: 'Chrome on Windows',
        // Not used yet
        lastUsedAt: null,
      },
    ]);
    // Whole seconds, so up to one before the grant was asked for
    expect(listed.data[0].connectedAt).toBeGreaterThanOrEqual(before - 1000);
    const [{ id }] = listed.data as { id: string }[];
    // Once it calls, Settings can say when (noted just after answering)
    const called = Date.now();
    expect((await rawCall(access, list)).status).toBe(200);
    await vi.waitFor(async () => {
      const [agent] = (await api.call(alice, 'GET', '/api/me/agents')).data as {
        lastUsedAt: number | null;
      }[];
      expect(agent.lastUsedAt).toBeGreaterThanOrEqual(called);
    });
    // Bob's own list is his alone
    expect((await api.call(bob, 'GET', '/api/me/agents')).data).toEqual([
      expect.objectContaining({ scopes: [READ, WRITE] }),
    ]);

    // Bob can't disconnect Alice's agent, even knowing its id
    expect((await api.call(bob, 'DELETE', `/api/me/agents/${id}`)).status).toBe(200);
    expect((await rawCall(access, list)).status).toBe(200);

    expect((await api.call(alice, 'DELETE', `/api/me/agents/${id}`)).status).toBe(200);
    expect((await api.call(alice, 'GET', '/api/me/agents')).data).toEqual([]);
    // Neither its access token nor its refresh token works any more
    expect((await rawCall(access, list)).status).toBe(401);
    const refreshed = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(400);
    // Bob's agent carries on
    expect((await rawCall(bobs.access, list)).status).toBe(200);
    // An id that can't be a grant is turned away quietly, as one already gone is
    expect((await api.call(alice, 'DELETE', '/api/me/agents/not:an:id')).status).toBe(200);
  });
});

describe('the tools', () => {
  // The live channel can't send a sign-in header, so it listens as the local default user
  const devUser = 'nobody@example.com';

  it('find a split, read it, and add an expense that is saved and announced', async () => {
    const alice = person('alice');
    const split = await trip(devUser, alice);
    const { access } = await grant(alice, [READ, WRITE]);
    const client = await connect(access);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
    const add = tools.find((t) => t.name === 'add_expense')!;
    // The split and its currency can be left out, so a write needs no read before it
    expect(add.inputSchema.required).toEqual(
      expect.arrayContaining(['requestId', 'name', 'payerId', 'participantIds']),
    );
    expect(add.inputSchema.required).not.toEqual(expect.arrayContaining(['splitId']));
    expect(add.inputSchema.required).not.toEqual(expect.arrayContaining(['currency']));
    // One of cost or paidIn, checked when it's called
    expect(Object.keys(add.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['cost', 'paidIn', 'date', 'withBalances']),
    );
    // The whole list is what every turn of an agent carries: kept short, with no output
    // schemas (answers are described in a sentence instead). Seventeen tools fit in 24 KB;
    // a new one earns its place, and the bound moves with it, not with longer wording
    expect(tools.every((t) => t.outputSchema == null)).toBe(true);
    expect(JSON.stringify(tools).length).toBeLessThan(25_000);

    const listed = await tool(client, 'list_splits', {});
    expect(listed.splits).toEqual([
      expect.objectContaining({ id: split.id, currency: 'MYR', role: 'editor', totalCents: 0 }),
    ]);

    const live = new WebSocket(`${api.base.replace(/^http/, 'ws')}/api/splits/${split.id}/ws`);
    const heard: { type: string; by: string | null }[] = [];
    live.onmessage = (e) => heard.push(JSON.parse(String(e.data)));
    await new Promise((done) => (live.onopen = done));

    // Bob paid; Alice's agent enters it, so Alice is the actor and Bob the payer
    const saved = await tool(client, 'add_expense', {
      splitId: split.id,
      requestId: 'dinner-000001',
      currency: 'MYR',
      name: 'Dinner',
      cost: 10,
      payerId: split.bob,
      participantIds: [split.me, split.bob, split.cat],
    });
    expect(saved).toMatchObject({
      status: 'saved',
      splitId: split.id,
      requestId: 'dinner-000001',
      actor: alice,
      replayed: false,
    });
    const [item] = await itemsOf(devUser, split.id);
    expect(item).toMatchObject({
      id: saved.expenseId,
      name: 'Dinner',
      cost: 10,
      payerId: split.bob,
      splitMode: 'equal',
    });
    expect(item.participantIds).toHaveLength(3);
    for (let i = 0; i < 50 && heard.length === 0; i++) await new Promise((r) => setTimeout(r, 100));
    live.close();
    // No tab made it, so every open app is told
    expect(heard).toEqual([{ type: 'changed', by: null }]);

    const read = await tool(client, 'get_split', { splitId: split.id });
    expect(Object.keys(read).sort()).toEqual([
      'balances',
      'expenseCount',
      'expenses',
      'nextOffset',
      'payments',
      'people',
      'photos',
      'split',
      'transfers',
    ]);
    // Share links, invitations and payment details are not part of it
    const text = JSON.stringify(read);
    expect(text).not.toContain(split.shareToken);
    expect(text).not.toMatch(/shareToken|invites|paymentMethods|@example\.com/);
    expect(read.split).toMatchObject({ currency: 'MYR', totalCents: 1000, converting: false });
    // 10.00 three ways is 3.34 + 3.33 + 3.33, as the app works it out; Alice, who joined
    // the split, isn't on it
    // People are named by name in answers, as they may be in requests
    const balanceOf = (name: string) =>
      read.balances.find((b: { person: string }) => b.person === name);
    const shares = ['Owner', 'Bob', 'Cat'].map((name) => balanceOf(name).shareCents);
    expect(shares.sort()).toEqual([333, 333, 334]);
    expect(read.balances).toHaveLength(4);
    const bob = balanceOf('Bob');
    expect(bob.paidCents).toBe(1000);
    expect(bob.balanceCents).toBe(1000 - bob.shareCents);
    // Only what the expense has: no empty fields to read past
    expect(read.expenses).toEqual([
      {
        id: saved.expenseId,
        name: 'Dinner',
        cost: 10,
        payer: 'Bob',
        participants: ['Owner', 'Bob', 'Cat'],
        splitMode: 'equal',
        addedAt: expect.any(String),
      },
    ]);
  });

  it('take people by name, "me" and "everyone", so an expense needs no read first', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const { access } = await grant(alice, [READ, WRITE]);
    const client = await connect(access);
    const add = (requestId: string, fields: Record<string, unknown>) =>
      tool(client, 'add_expense', { splitId: split.id, currency: 'MYR', requestId, ...fields });

    // Alice is the owner, in the bill as "Owner"; names match whatever the case
    const dinner = await add('by-name-0001', {
      name: 'Dinner',
      cost: 30,
      payerId: 'me',
      participantIds: ['everyone'],
    });
    expect(dinner.status).toBe('saved');
    const taxi = await add('by-name-0002', {
      name: 'Taxi',
      cost: 20,
      payerId: 'bob',
      participantIds: ['Bob', 'cat', split.me],
      splitMode: 'shares',
      shares: { bob: 2, Cat: 1, me: 1 },
    });
    expect(taxi.status).toBe('saved');
    const items = await itemsOf(alice, split.id);
    expect(items.find((i) => i.id === dinner.expenseId)).toMatchObject({
      payerId: split.me,
      participantIds: expect.arrayContaining([split.me, split.bob, split.cat]),
    });
    // Participants come back in the bill's order, whatever order they were named in
    expect(items.find((i) => i.id === taxi.expenseId)).toMatchObject({
      payerId: split.bob,
      participantIds: [split.me, split.bob, split.cat],
      shares: { [split.bob]: 2, [split.cat]: 1, [split.me]: 1 },
    });

    // Nobody by that name, and nothing saved
    expect(
      (
        await add('by-name-0003', {
          name: 'Ghost',
          cost: 1,
          payerId: 'Dan',
          participantIds: ['me'],
        })
      ).error,
    ).toEqual({
      code: 'not_found',
      message:
        'There is no one called or with the id "Dan" in this split. People here: Owner, Bob, Cat.',
      retryable: false,
    });
    expect(await itemsOf(alice, split.id)).toHaveLength(2);

    // Part of a name picks the one person it is part of; a slip of a letter is only suggested
    const partial = await add('by-name-0006', {
      name: 'Coffee',
      cost: 6,
      payerId: 'own',
      participantIds: ['ca', 'me'],
    });
    expect(partial.status).toBe('saved');
    expect((await itemsOf(alice, split.id)).find((i) => i.id === partial.expenseId)).toMatchObject({
      payerId: split.me,
      participantIds: [split.me, split.cat],
    });
    expect(
      (
        await add('by-name-0007', {
          name: 'Slip',
          cost: 1,
          payerId: 'Cta',
          participantIds: ['me'],
        })
      ).error?.message,
    ).toBe(
      'There is no one called or with the id "Cta" in this split. Did you mean "Cat"? People here: Owner, Bob, Cat.',
    );
    expect(await itemsOf(alice, split.id)).toHaveLength(3);

    // Two names alike but for case: the exact one is taken, any other spelling needs an id
    await api.call(alice, 'POST', `/api/splits/${split.id}/changes`, {
      changes: [{ op: 'addPerson', id: hex(), name: 'bob' }],
    });
    expect(
      (
        await add('by-name-0004', {
          name: 'Exact',
          cost: 1,
          payerId: 'Bob',
          participantIds: ['me'],
        })
      ).status,
    ).toBe('saved');
    expect(
      (
        await add('by-name-0005', {
          name: 'Vague',
          cost: 1,
          payerId: 'BOB',
          participantIds: ['me'],
        })
      ).error,
    ).toMatchObject({
      code: 'invalid_input',
      message: 'More than one person is called "BOB" (Bob, bob): use an id or the whole name.',
    });
    expect(
      (
        await add('by-name-0008', {
          name: 'Vaguer',
          cost: 1,
          payerId: 'bo',
          participantIds: ['me'],
        })
      ).error?.message,
    ).toBe('More than one person has a name with "bo" (Bob, bob): use an id or the whole name.');

    // The person tools take names too
    expect(
      await tool(client, 'rename_person', {
        splitId: split.id,
        personId: 'Cat',
        requestId: 'rename-cat-01',
        name: 'Catherine',
      }),
    ).toMatchObject({ status: 'saved', personId: split.cat });
    expect(
      await tool(client, 'route_payments', {
        splitId: split.id,
        personId: 'me',
        requestId: 'route-me-0001',
      }),
    ).toMatchObject({ status: 'saved', personId: split.me });
    // A split whose owner never put themselves in its bill: "me" is no one there
    const bare = hex();
    await api.call(alice, 'POST', '/api/splits', { id: bare, name: 'Bare', currency: 'MYR' });
    await api.call(alice, 'POST', `/api/splits/${bare}/changes`, {
      changes: [{ op: 'addPerson', id: hex(), name: 'Dan' }],
    });
    expect(
      (
        await tool(client, 'add_expense', {
          splitId: bare,
          currency: 'MYR',
          requestId: 'me-outside-01',
          name: 'Lunch',
          cost: 5,
          payerId: 'me',
          participantIds: ['everyone'],
        })
      ).error,
    ).toMatchObject({ code: 'not_found', message: "This account isn't in the bill itself." });
  });

  it('read newest first, a page at a time, with totals over the whole split', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const { access } = await grant(alice, [READ]);
    const client = await connect(access);
    // 30 expenses, each paid a day later than the one before
    const changes = Array.from({ length: 30 }, (_, i) => ({
      op: 'addItem',
      item: {
        id: hex(),
        name: `Day ${i + 1}`,
        cost: 1,
        payerId: split.bob,
        participantIds: [split.bob],
        createdAt: Date.UTC(2026, 0, 1 + i),
      },
    }));
    await api.call(alice, 'POST', `/api/splits/${split.id}/changes`, { changes });

    const first = await tool(client, 'get_split', { splitId: split.id });
    expect(first.expenses).toHaveLength(25);
    expect(first.expenses[0].name).toBe('Day 30');
    expect(first.expenses[24].name).toBe('Day 6');
    expect(first).toMatchObject({ expenseCount: 30, nextOffset: 25 });
    expect(first.split.totalCents).toBe(3000);
    const rest = await tool(client, 'get_split', { splitId: split.id, offset: 25 });
    expect(rest.expenses.map((e: { name: string }) => e.name)).toEqual([
      'Day 5',
      'Day 4',
      'Day 3',
      'Day 2',
      'Day 1',
    ]);
    expect(rest.nextOffset).toBeNull();
  });

  it('answer a re-read with only "unchanged" until anything in the answer changes', async () => {
    const [alice, bob] = [person('alice'), person('bob')];
    const split = await trip(alice, bob);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const bobs = await connect((await grant(bob, [READ])).access);
    const read = (version?: string, c = client) =>
      tool(c, 'get_split', { splitId: split.id, ifReadVersion: version });
    /** Reads it again from the version last seen: a full answer, with a new version */
    const changes = async (from: Answer) => {
      const next = await read(from.split.readVersion);
      expect(next, 'should have changed').not.toHaveProperty('unchanged');
      expect(next.split.readVersion).not.toBe(from.split.readVersion);
      return next;
    };

    const first = await read();
    expect(first.error, JSON.stringify(first)).toBeUndefined();
    expect(first.split.readVersion).toMatch(/^[\w-]{16}$/);
    // The same updatedAt list_splits shows
    const listed = (await tool(client, 'list_splits', {})).splits.find(
      (s: { id: string }) => s.id === split.id,
    );
    expect(listed.updatedAt).toBe(first.split.updatedAt);

    // Nothing has changed: a few bytes, not the split
    expect(await read(first.split.readVersion)).toEqual({
      unchanged: true,
      updatedAt: first.split.updatedAt,
      readVersion: first.split.readVersion,
    });
    // An unknown version, or the older time-based form, reads the whole split
    expect(await read('not-a-version')).toMatchObject({ split: { id: split.id } });
    expect(
      await tool(client, 'get_split', { splitId: split.id, ifUnchangedSince: listed.updatedAt }),
    ).toMatchObject({ split: { readVersion: first.split.readVersion } });

    // Two changes straight after one another are two versions, with time moving forward
    const add = (requestId: string) =>
      tool(client, 'add_expense', {
        splitId: split.id,
        currency: 'MYR',
        requestId,
        name: 'Tea',
        cost: 3,
        payerId: 'me',
        participantIds: ['everyone'],
      });
    await add('reread-0001');
    const one = await changes(first);
    await add('reread-0002');
    const two = await changes(one);
    expect(two.expenses).toHaveLength(2);
    expect(two.split.updatedAt > one.split.updatedAt).toBe(true);

    // A payment, and a photo added and removed
    await tool(client, 'record_payment', {
      splitId: split.id,
      currency: 'MYR',
      requestId: 'reread-0003',
      from: 'Bob',
      to: 'me',
      amount: 1,
    });
    const paid = await changes(two);
    expect(paid.payments).toHaveLength(1);
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(64).fill(7)]);
    const added = await api.call(alice, 'POST', `/api/splits/${split.id}/attachments`, jpeg, {
      'Content-Type': 'image/jpeg',
    });
    expect(added.status).toBe(201);
    const pictured = await changes(paid);
    expect(pictured.photos).toHaveLength(1);
    await api.call(alice, 'POST', `/api/splits/${split.id}/attachments/remove`, {
      ids: [added.data.id],
    });
    const unpictured = await changes(pictured);

    // Archiving it, and back, though the split itself didn't change
    await api.call(alice, 'PUT', '/api/archived', { id: split.id, archived: true });
    const archived = await changes(unpictured);
    expect(archived.split).toMatchObject({ archived: true, updatedAt: unpictured.split.updatedAt });
    await api.call(alice, 'PUT', '/api/archived', { id: split.id, archived: false });
    const restored = await changes(archived);
    expect(restored.split.archived).toBe(false);

    // Bob, linked to his account, takes a display name: the bill shows it at once
    const named = await api.call(bob, 'PATCH', '/api/me', { displayName: 'Robert' });
    expect(named.status).toBe(200);
    const renamed = await changes(restored);
    expect(renamed.people.map((p: { name: string }) => p.name)).toContain('Robert');

    // Removed from the split, Bob's re-read is refused, however recent his version
    const bobsView = await read(undefined, bobs);
    expect(bobsView.split.readVersion).toEqual(expect.any(String));
    await api.call(alice, 'DELETE', `/api/splits/${split.id}/members/${encodeURIComponent(bob)}`);
    expect((await read(bobsView.split.readVersion, bobs)).error?.code).toBe('not_found');
    // And for Alice, Bob is a guest now
    const unlinked = await changes(renamed);
    expect(
      unlinked.people.every((p: { hasAccount: boolean; name: string }) => p.name !== 'Robert'),
    ).toBe(true);
  });

  it('keep to the bill’s rules and the split’s currency', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const dinner = {
      splitId: split.id,
      currency: 'MYR',
      name: 'Dinner',
      cost: 10,
      payerId: split.bob,
      participantIds: [split.bob, split.cat],
    };
    expect(
      (await tool(client, 'add_expense', { ...dinner, requestId: 'r-stranger', payerId: hex() }))
        .error,
    ).toEqual({
      code: 'not_found',
      message: expect.stringMatching(
        /^There is no one called or with the id "[0-9a-f]{16}" in this split\. People here: Owner, Bob, Cat\.$/,
      ),
      retryable: false,
    });
    expect(
      (await tool(client, 'add_expense', { ...dinner, requestId: 'r-dollars', currency: 'USD' }))
        .error?.code,
    ).toBe('currency_mismatch');

    // Paid in another currency: an edit that sends no amounts keeps them, and the rate
    const foreign = hex();
    await api.call(alice, 'POST', `/api/splits/${split.id}/changes`, {
      changes: [
        {
          op: 'addItem',
          item: {
            id: foreign,
            name: 'Taxi',
            payerId: split.bob,
            participantIds: [split.bob],
            original: { currency: 'USD', amount: 5, rateSource: 'manual', rate: 4 },
          },
        },
      ],
    });
    expect(
      (
        await tool(client, 'update_expense', {
          splitId: split.id,
          expenseId: foreign,
          requestId: 'r-foreign',
          currency: 'MYR',
          name: 'Cab',
        })
      ).status,
    ).toBe('saved');
    expect(await itemsOf(alice, split.id)).toEqual([
      expect.objectContaining({
        name: 'Cab',
        cost: 20,
        original: expect.objectContaining({ currency: 'USD', amount: 5, rate: 4 }),
      }),
    ]);
  });

  it('add several expenses in one call, all or none, with the same ids on a retry', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const receipt = {
      splitId: split.id,
      requestId: 'receipt-00001',
      expenses: [
        { name: 'Ramen', cost: 30, payerId: 'me', participantIds: ['everyone'] },
        {
          name: 'Beer',
          cost: 12,
          payerId: 'me',
          participantIds: ['me', 'bob'],
          date: '2026-10-20',
        },
        {
          name: 'Taxi',
          payerId: 'Bob',
          participantIds: ['everyone'],
          splitMode: 'shares',
          shares: { me: 2, bob: 1, cat: 1 },
          paidIn: { currency: 'USD', amount: 5, rate: 4 },
        },
      ],
    };
    // One wrong line saves nothing, and is named
    expect(
      (
        await tool(client, 'add_expenses', {
          ...receipt,
          expenses: [
            ...receipt.expenses,
            { name: 'Ghost', cost: 1, payerId: 'Dan', participantIds: ['me'] },
          ],
        })
      ).error,
    ).toMatchObject({
      code: 'not_found',
      message: expect.stringMatching(/^Expense 4 \("Ghost"\): There is no one called/),
    });
    expect(
      (
        await tool(client, 'add_expenses', {
          ...receipt,
          requestId: 'receipt-00002',
          expenses: [{ name: 'Nothing', payerId: 'me', participantIds: ['me'] }],
        })
      ).error?.message,
    ).toBe('Expense 1 ("Nothing"): Send cost, or paidIn for one paid in another currency.');
    expect(await itemsOf(alice, split.id)).toHaveLength(0);

    const saved = await tool(client, 'add_expenses', { ...receipt, withBalances: true });
    expect(saved).toMatchObject({ status: 'saved', splitId: split.id, replayed: false });
    expect(saved.expenseIds).toHaveLength(3);
    expect(saved.expenseId).toBeUndefined();
    // With the balances after it, as get_split would give them: 30 + 12 + 20
    expect(saved.totalCents).toBe(6200);
    expect(saved.balances).toEqual(
      expect.arrayContaining([
        {
          person: 'Bob',
          paidCents: 2000,
          shareCents: 2100,
          sentCents: 0,
          receivedCents: 0,
          balanceCents: -100,
        },
      ]),
    );
    expect(saved.transfers).toHaveLength(2);
    const items = await itemsOf(alice, split.id);
    expect(items.map((i) => [i.id, i.name])).toEqual(
      expect.arrayContaining([
        [saved.expenseIds[0], 'Ramen'],
        [saved.expenseIds[1], 'Beer'],
        [saved.expenseIds[2], 'Taxi'],
      ]),
    );
    expect(items.find((i) => i.name === 'Taxi')).toMatchObject({
      cost: 20,
      shares: { [split.me]: 2, [split.bob]: 1, [split.cat]: 1 },
    });
    // Sent again: the same answer, the same ids, nothing added
    const again = await tool(client, 'add_expenses', receipt);
    expect(again).toMatchObject({ replayed: true, expenseIds: saved.expenseIds });
    expect(again.balances).toBeUndefined();
    expect(await itemsOf(alice, split.id)).toHaveLength(3);
    expect(
      (await tool(client, 'add_expenses', { ...receipt, expenses: receipt.expenses.slice(1) }))
        .error?.code,
    ).toBe('idempotency_conflict');
  });

  it('take the split by name, or the only one, so the first write needs no read', async () => {
    const alice = person('alice');
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const lunch = {
      requestId: 'lunch-000001',
      name: 'Lunch',
      cost: 10,
      payerId: 'me',
      participantIds: ['everyone'],
    };
    // No split yet
    expect((await tool(client, 'add_expense', lunch)).error).toEqual({
      code: 'not_found',
      message: 'This account is in no split yet; create_split makes one.',
      retryable: false,
    });
    // The only split: no splitId and no currency needed
    const japan = await trip(alice);
    await api.call(alice, 'PATCH', `/api/splits/${japan.id}`, { name: 'Japan trip' });
    const first = await tool(client, 'add_expense', { ...lunch, withBalances: true });
    expect(first).toMatchObject({ status: 'saved', splitId: japan.id, totalCents: 1000 });
    expect(first.balances).toHaveLength(3);
    expect((await tool(client, 'get_split', {})).split.name).toBe('Japan trip');
    // A second split: say which, by name, enough of it, or id; the currency is checked
    // when it is sent
    const bali = await trip(alice);
    await api.call(alice, 'PATCH', `/api/splits/${bali.id}`, { name: 'Bali 2025' });
    expect(
      (await tool(client, 'add_expense', { ...lunch, requestId: 'lunch-000002' })).error,
    ).toEqual({
      code: 'invalid_input',
      message: 'Say which split, by id or name: Bali 2025, Japan trip.',
      retryable: false,
    });
    expect((await tool(client, 'get_split', { splitId: 'bali' })).split.id).toBe(bali.id);
    expect((await tool(client, 'get_split', { splitId: 'JAPAN TRIP' })).split.id).toBe(japan.id);
    expect((await tool(client, 'get_split', { splitId: japan.id })).split.id).toBe(japan.id);
    expect(
      await tool(client, 'add_expense', { ...lunch, requestId: 'lunch-000003', splitId: 'Bali' }),
    ).toMatchObject({ status: 'saved', splitId: bali.id });
    expect(
      (
        await tool(client, 'add_expense', {
          ...lunch,
          requestId: 'lunch-000004',
          splitId: 'Bali',
          currency: 'USD',
        })
      ).error?.code,
    ).toBe('currency_mismatch');
    // Ambiguity names the splits; a slip of a letter is suggested; an archived one gives way
    expect((await tool(client, 'get_split', { splitId: 'i' })).error?.code).toBe('not_found');
    expect((await tool(client, 'get_split', { splitId: 'Bali 2024' })).error).toEqual({
      code: 'not_found',
      message:
        'There is no split called or with the id "Bali 2024" that this account is in. Did you mean "Bali 2025"? Splits here: Bali 2025, Japan trip.',
      retryable: false,
    });
    const kyoto = await trip(alice);
    await api.call(alice, 'PATCH', `/api/splits/${kyoto.id}`, { name: 'Japan again' });
    expect((await tool(client, 'get_split', { splitId: 'japan' })).error?.message).toBe(
      'More than one split is called or has a name with "japan" (Japan again, Japan trip): use an id or the whole name.',
    );
    await api.call(alice, 'PUT', '/api/archived', { id: kyoto.id, archived: true });
    expect((await tool(client, 'get_split', { splitId: 'japan' })).split.id).toBe(japan.id);
    // A stranger's split is no split at all, by id or by name
    const stranger = person('stranger');
    const strangers = await connect((await grant(stranger, [READ, WRITE])).access);
    expect((await tool(strangers, 'get_split', { splitId: japan.id })).error?.code).toBe(
      'not_found',
    );
    expect((await tool(strangers, 'get_split', { splitId: 'Japan trip' })).error?.code).toBe(
      'not_found',
    );
  });

  it('name who is missing a share or an exact amount, rather than fault the numbers', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const add = (requestId: string, fields: Record<string, unknown>) =>
      tool(client, 'add_expense', { splitId: split.id, currency: 'MYR', requestId, ...fields });
    const dinner = { name: 'Dinner', cost: 30, payerId: 'me', participantIds: ['everyone'] };
    expect((await add('parts-0001', { ...dinner, splitMode: 'shares' })).error).toEqual({
      code: 'invalid_input',
      message: 'Send shares, a share for each participant: Owner, Bob, Cat.',
      retryable: false,
    });
    expect(
      (await add('parts-0002', { ...dinner, splitMode: 'shares', shares: { me: 2, bob: 1 } })).error
        ?.message,
    ).toBe('Every participant needs a share: none given for Cat.');
    expect(
      (
        await add('parts-0003', {
          ...dinner,
          participantIds: ['me', 'bob'],
          splitMode: 'shares',
          shares: { me: 2, bob: 1, cat: 1 },
        })
      ).error?.message,
    ).toBe(
      "Cat has a share but isn't among the participants: add them to participantIds, or leave them out.",
    );
    expect(
      (await add('parts-0004', { ...dinner, splitMode: 'exact', exact: { me: 10, bob: 20 } })).error
        ?.message,
    ).toBe('Every participant needs an exact amount: none given for Cat.');
    expect(
      (
        await add('parts-0005', {
          name: 'Dinner',
          payerId: 'me',
          participantIds: ['everyone'],
          splitMode: 'exact',
          paidIn: { currency: 'USD', amount: 10, exact: { me: 10 } },
        })
      ).error?.message,
    ).toBe('Every participant needs an exact amount: none given for Bob, Cat.');
    expect(await itemsOf(alice, split.id)).toHaveLength(0);

    // Adding someone to an expense split by shares needs a share for them too
    const saved = await add('parts-0006', {
      ...dinner,
      participantIds: ['me', 'bob'],
      splitMode: 'shares',
      shares: { me: 2, bob: 1 },
    });
    expect(saved.status).toBe('saved');
    const edit = (requestId: string, fields: Record<string, unknown>) =>
      tool(client, 'update_expense', {
        splitId: split.id,
        expenseId: saved.expenseId,
        currency: 'MYR',
        requestId,
        ...fields,
      });
    expect((await edit('parts-0007', { participantIds: ['everyone'] })).error?.message).toBe(
      'Every participant needs a share: none given for Cat.',
    );
    expect(
      (
        await edit('parts-0008', {
          participantIds: ['everyone'],
          shares: { me: 2, bob: 1, cat: 1 },
        })
      ).status,
    ).toBe('saved');
    expect(await itemsOf(alice, split.id)).toEqual([
      expect.objectContaining({ shares: { [split.me]: 2, [split.bob]: 1, [split.cat]: 1 } }),
    ]);
  });

  it('record a payment between two people, which balances count and the total ignores', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const dinner = await tool(client, 'add_expense', {
      splitId: split.id,
      currency: 'MYR',
      requestId: 'pay-dinner-01',
      name: 'Dinner',
      cost: 30,
      payerId: 'Bob',
      participantIds: ['everyone'],
    });
    const pay = (requestId: string, fields: Record<string, unknown>) =>
      tool(client, 'record_payment', { splitId: split.id, currency: 'MYR', requestId, ...fields });

    // Cat pays Bob her share of the dinner back, dated the day she did
    const paid = await pay('pay-cat-0001', {
      from: 'cat',
      to: 'bob',
      amount: 10,
      expenseId: dinner.expenseId,
      date: '2026-10-20',
    });
    expect(paid).toMatchObject({ status: 'saved', replayed: false });
    expect(paid.expenseId).toBeUndefined();
    const read = await tool(client, 'get_split', { splitId: split.id });
    expect(read.balances).toEqual(
      expect.arrayContaining([
        {
          person: 'Cat',
          paidCents: 0,
          shareCents: 1000,
          sentCents: 1000,
          receivedCents: 0,
          balanceCents: 0,
        },
        {
          person: 'Bob',
          paidCents: 3000,
          shareCents: 1000,
          sentCents: 0,
          receivedCents: 1000,
          balanceCents: 1000,
        },
      ]),
    );
    expect(read.transfers).toEqual([{ from: 'Owner', to: 'Bob', amountCents: 1000 }]);
    // A payment of its own: not an expense, and not in the total
    expect(read.split.totalCents).toBe(3000);
    expect(read.expenses).toHaveLength(1);
    expect(read.payments).toEqual([
      {
        id: paid.paymentId,
        from: 'Cat',
        to: 'Bob',
        amount: 10,
        expenseId: dinner.expenseId,
        paidAt: '2026-10-20T12:00:00.000Z',
      },
    ]);

    // Sent again: the first answer, not a second payment
    expect(
      await pay('pay-cat-0001', {
        from: 'cat',
        to: 'bob',
        amount: 10,
        expenseId: dinner.expenseId,
        date: '2026-10-20',
      }),
    ).toMatchObject({ paymentId: paid.paymentId, replayed: true });

    // In another currency, at the rate given, with the balances after it
    const dollars = await pay('pay-me-00001', {
      from: 'me',
      to: 'Bob',
      paidIn: { currency: 'USD', amount: 2.5, rate: 4 },
      withBalances: true,
    });
    expect(dollars.status).toBe('saved');
    expect(dollars.transfers).toEqual([]);
    const again = await tool(client, 'get_split', { splitId: split.id });
    expect(again.payments).toHaveLength(2);
    expect(again.payments[0]).toMatchObject({
      id: dollars.paymentId,
      from: 'Owner',
      amount: 10,
      original: { currency: 'USD', amount: 2.5, rate: 4 },
    });
    expect(
      (await tool(client, 'list_splits', {})).splits.find((s: { id: string }) => s.id === split.id)
        .settled,
    ).toBe(true);

    // Not a payment: to oneself, with no amount, amounts given twice, nobody, no such expense
    expect((await pay('pay-self-0001', { from: 'me', to: 'Owner', amount: 1 })).error).toEqual({
      code: 'invalid_input',
      message: 'A payment is between two different people.',
      retryable: false,
    });
    expect((await pay('pay-none-0001', { from: 'me', to: 'Bob' })).error?.code).toBe(
      'invalid_input',
    );
    expect(
      (
        await pay('pay-both-0001', {
          from: 'me',
          to: 'Bob',
          amount: 1,
          paidIn: { currency: 'USD', amount: 1 },
        })
      ).error?.code,
    ).toBe('invalid_input');
    expect((await pay('pay-ghost-001', { from: 'Dan', to: 'Bob', amount: 1 })).error?.code).toBe(
      'not_found',
    );
    expect(
      (await pay('pay-noexp-001', { from: 'me', to: 'Bob', amount: 1, expenseId: hex() })).error
        ?.code,
    ).toBe('not_found');

    // Removed, once; Bob can't leave while a payment names him
    const remove = (requestId: string, paymentId: string) =>
      tool(client, 'remove_payment', { splitId: split.id, requestId, paymentId });
    expect(await remove('pay-rm-00001', paid.paymentId)).toMatchObject({
      status: 'saved',
      paymentId: paid.paymentId,
    });
    expect((await remove('pay-rm-00002', paid.paymentId)).error?.code).toBe('not_found');
    expect((await tool(client, 'get_split', { splitId: split.id })).payments).toHaveLength(1);
    expect(
      (
        await tool(client, 'remove_person', {
          splitId: split.id,
          requestId: 'pay-rm-bob-1',
          personId: 'Bob',
        })
      ).error?.message,
    ).toBe('Bob paid for 1 item. Edit or remove those items first.');
  });

  it('take expenses paid in another currency, converted as the app converts them', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const code = api.rates.newCurrency();
    api.rates.set(code, 'MYR', 0.5);
    const base = {
      splitId: split.id,
      currency: 'MYR',
      payerId: split.bob,
      participantIds: [split.bob, split.cat],
    };
    const expenseOf = async (expenseId: string) =>
      (await tool(client, 'get_split', { splitId: split.id })).expenses.find(
        (e: { id: string }) => e.id === expenseId,
      );

    // Today's rate, fetched by the server
    const live = await tool(client, 'add_expense', {
      ...base,
      requestId: 'fx-live-0001',
      name: 'Market',
      paidIn: { currency: code, amount: 30 },
    });
    expect(await expenseOf(live.expenseId)).toMatchObject({
      cost: 15,
      original: { currency: code, amount: 30, rate: 0.5 },
    });
    // A rate given, and exact amounts in the currency paid in
    const typed = await tool(client, 'add_expense', {
      ...base,
      requestId: 'fx-typed-001',
      name: 'Ferry',
      splitMode: 'exact',
      paidIn: { currency: 'USD', amount: 10, rate: 4.5, exact: { [split.bob]: 6, [split.cat]: 4 } },
    });
    expect(await expenseOf(typed.expenseId)).toMatchObject({
      cost: 45,
      exact: { Bob: 27, Cat: 18 },
      original: { currency: 'USD', amount: 10, rate: 4.5 },
    });

    const edit = (requestId: string, fields: Record<string, unknown>) =>
      tool(client, 'update_expense', {
        splitId: split.id,
        expenseId: typed.expenseId,
        requestId,
        currency: 'MYR',
        ...fields,
      });
    expect(
      (
        await edit('fx-edit-0001', {
          paidIn: {
            currency: 'USD',
            amount: 20,
            rate: 4.5,
            exact: { [split.bob]: 12, [split.cat]: 8 },
          },
        })
      ).status,
    ).toBe('saved');
    expect(await expenseOf(typed.expenseId)).toMatchObject({ cost: 90 });
    // Exact amounts in the split's currency can't go on one paid in another
    expect(
      (await edit('fx-edit-0002', { exact: { [split.bob]: 50, [split.cat]: 40 } })).error,
    ).toEqual({
      code: 'invalid_input',
      message: 'This expense is in USD: send its exact amounts in paidIn.',
      retryable: false,
    });
    // A cost puts it in the split's currency
    await edit('fx-edit-0003', { cost: 50, splitMode: 'equal' });
    expect(await expenseOf(typed.expenseId)).toMatchObject({ cost: 50 });
    expect(await expenseOf(typed.expenseId)).not.toHaveProperty('original');

    // Amounts in both currencies, or the split's own as paidIn, are refused
    expect(
      (
        await tool(client, 'add_expense', {
          ...base,
          requestId: 'fx-both-0001',
          name: 'Both',
          cost: 5,
          paidIn: { currency: 'USD', amount: 1 },
        })
      ).error?.code,
    ).toBe('invalid_input');
    expect(
      (
        await tool(client, 'add_expense', {
          ...base,
          requestId: 'fx-same-0001',
          name: 'Same',
          paidIn: { currency: 'MYR', amount: 1 },
        })
      ).error?.code,
    ).toBe('invalid_input');
    expect(await itemsOf(alice, split.id)).toHaveLength(2);
  });

  it('date an expense when it was paid, and remove one, once', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const fuel = {
      splitId: split.id,
      currency: 'MYR',
      name: 'Fuel',
      cost: 40,
      payerId: split.bob,
      participantIds: [split.bob, split.cat],
    };

    // A date alone is noon UTC, so it reads as that day wherever the split is opened
    const { expenseId } = await tool(client, 'add_expense', {
      ...fuel,
      requestId: 'fuel-dated-1',
      date: '2026-01-15',
    });
    expect((await itemsOf(alice, split.id))[0].createdAt).toBe(Date.UTC(2026, 0, 15, 12));
    // A date that hasn't come is refused, not quietly made today
    expect(
      (
        await tool(client, 'add_expense', {
          ...fuel,
          requestId: 'fuel-later-1',
          date: '2999-01-01',
        })
      ).error?.code,
    ).toBe('invalid_input');
    expect(await itemsOf(alice, split.id)).toHaveLength(1);

    // Dated again through update_expense, alone or with other changes
    const redate = (requestId: string, date: string, more: Record<string, unknown> = {}) =>
      tool(client, 'update_expense', {
        splitId: split.id,
        currency: 'MYR',
        expenseId,
        requestId,
        date,
        ...more,
      });
    expect(await redate('fuel-redate-1', '2025-12-31T20:00:00+08:00')).toMatchObject({
      status: 'saved',
      expenseId,
      replayed: false,
    });
    expect((await itemsOf(alice, split.id))[0].createdAt).toBe(Date.UTC(2025, 11, 31, 12));
    expect(await redate('fuel-redate-3', '2025-12-30', { name: 'Petrol' })).toMatchObject({
      status: 'saved',
    });
    expect((await itemsOf(alice, split.id))[0]).toMatchObject({
      name: 'Petrol',
      createdAt: Date.UTC(2025, 11, 30, 12),
    });
    expect((await redate('fuel-redate-2', '2999-01-01')).error).toEqual({
      code: 'invalid_input',
      message: 'Pick a date that has already come, from 2000 on.',
      retryable: false,
    });
    // In shape a date, but not a real one
    expect((await redate('fuel-redate-4', '2025-13-45')).error?.code).toBe('invalid_input');

    const remove = (requestId: string) =>
      tool(client, 'remove_expense', { splitId: split.id, expenseId, requestId });
    expect(await remove('fuel-remove-1')).toMatchObject({ status: 'saved', replayed: false });
    expect(await itemsOf(alice, split.id)).toEqual([]);
    // The answer was lost: the retry says it was done; a new request finds nothing to remove
    expect(await remove('fuel-remove-1')).toMatchObject({ expenseId, replayed: true });
    expect((await remove('fuel-remove-2')).error?.code).toBe('not_found');
  });

  it('add, rename and remove people as the owner, and route payments through one of them', async () => {
    const alice = person('alice');
    const dave = person('dave');
    const split = await trip(alice, dave);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const names = async () =>
      (await tool(client, 'get_split', { splitId: split.id })).people.map(
        (p: { name: string }) => p.name,
      );

    // Owner, Bob, Cat, and Dave, who joined through the share link
    const before = await names();
    const added = await tool(client, 'add_person', {
      splitId: split.id,
      requestId: 'eve-add-0001',
      name: 'Eve',
    });
    expect(added).toMatchObject({ status: 'saved', replayed: false });
    // A name that is another's but for case would read as a second one of them
    expect(
      (
        await tool(client, 'add_person', {
          splitId: split.id,
          requestId: 'eve-add-0002',
          name: 'eve',
        })
      ).error,
    ).toEqual({
      code: 'refused',
      message:
        '"eve" would be a second Eve: names in a split differ by more than case. Use "Eve", or another name.',
      retryable: false,
    });
    expect(
      (
        await tool(client, 'rename_person', {
          splitId: split.id,
          personId: split.bob,
          requestId: 'bob-rename-1',
          name: 'CAT',
        })
      ).error?.message,
    ).toBe(
      '"CAT" would be a second Cat: names in a split differ by more than case. Use "Cat", or another name.',
    );
    expect(
      await tool(client, 'rename_person', {
        splitId: split.id,
        personId: added.personId,
        requestId: 'eve-rename-1',
        name: 'Evie',
      }),
    ).toMatchObject({ status: 'saved', personId: added.personId });
    expect(await names()).toEqual([...before, 'Evie']);

    // The bill's own rules: names are unique, and an account's name is its own
    expect(
      (
        await tool(client, 'add_person', {
          splitId: split.id,
          requestId: 'bob-add-0001',
          name: 'Bob',
        })
      ).error,
    ).toEqual({ code: 'refused', message: 'Bob is already in this split', retryable: false });
    expect(
      (
        await tool(client, 'rename_person', {
          splitId: split.id,
          personId: split.me,
          requestId: 'me-rename-01',
          name: 'Boss',
        })
      ).error?.code,
    ).toBe('refused');
    expect(
      (
        await tool(client, 'rename_person', {
          splitId: split.id,
          personId: hex(),
          requestId: 'nobody-ren-1',
          name: 'Ghost',
        })
      ).error?.code,
    ).toBe('not_found');
    // Only the owner changes who is in the bill
    const daves = await connect((await grant(dave, [READ, WRITE])).access);
    expect(
      (
        await tool(daves, 'add_person', {
          splitId: split.id,
          requestId: 'fay-add-0001',
          name: 'Fay',
        })
      ).error?.code,
    ).toBe('forbidden');
    expect(await names()).toEqual([...before, 'Evie']);

    // Cat paid for four; routed through Bob, everyone settles with him
    await tool(client, 'add_expense', {
      splitId: split.id,
      requestId: 'hotel-add-01',
      currency: 'MYR',
      name: 'Hotel',
      cost: 40,
      payerId: split.cat,
      participantIds: [split.me, split.bob, split.cat, added.personId],
    });
    const route = (requestId: string, personId: string | null) =>
      tool(client, 'route_payments', { splitId: split.id, requestId, personId });
    expect(await route('route-bob-01', split.bob)).toMatchObject({ personId: split.bob });
    const routed = await tool(client, 'get_split', { splitId: split.id });
    expect(routed.split.routePaymentsThrough).toBe('Bob');
    expect(routed.transfers).toEqual(
      expect.arrayContaining([
        { from: 'Owner', to: 'Bob', amountCents: 1000 },
        { from: 'Evie', to: 'Bob', amountCents: 1000 },
        { from: 'Bob', to: 'Cat', amountCents: 3000 },
      ]),
    );
    expect(routed.transfers).toHaveLength(3);
    expect(await route('route-none-1', null)).toMatchObject({ personId: null });
    expect(
      (await tool(client, 'get_split', { splitId: split.id })).split.routePaymentsThrough,
    ).toBeNull();
    expect((await route('route-ghost1', hex())).error?.code).toBe('not_found');

    // Removing: not someone who paid, nor someone on an expense unless taken off it
    const remove = (requestId: string, personId: string, fromExpenses?: boolean) =>
      tool(client, 'remove_person', { splitId: split.id, requestId, personId, fromExpenses });
    expect((await remove('rm-cat-00001', 'Cat')).error).toEqual({
      code: 'refused',
      message: 'Cat paid for 1 item. Edit or remove those items first.',
      retryable: false,
    });
    expect((await remove('rm-evie-0001', 'Evie')).error?.message).toBe(
      'Evie is on 1 item. Send fromExpenses: true to take them off those, or change the expenses first.',
    );
    expect(
      (
        await tool(daves, 'remove_person', {
          splitId: split.id,
          requestId: 'rm-evie-0002',
          personId: 'Evie',
        })
      ).error?.code,
    ).toBe('forbidden');
    expect((await remove('rm-ghost-001', hex())).error?.code).toBe('not_found');
    expect(await names()).toEqual([...before, 'Evie']);
    expect(await remove('rm-evie-0003', 'Evie', true)).toMatchObject({
      status: 'saved',
      personId: added.personId,
    });
    expect(await names()).toEqual(before);
    expect((await itemsOf(alice, split.id)).map((i) => i.participantIds)).toEqual([
      [split.me, split.bob, split.cat],
    ]);
    // Someone with an account loses the split with their place in the bill
    const davesPerson = (await tool(daves, 'get_split', { splitId: split.id })).people.find(
      (p: { isYou: boolean }) => p.isYou,
    );
    expect(await remove('rm-dave-0001', davesPerson.name)).toMatchObject({
      personId: davesPerson.id,
    });
    expect((await tool(daves, 'get_split', { splitId: split.id })).error?.code).toBe('not_found');
    expect(await names()).toEqual(before.filter((n: string) => n !== davesPerson.name));
  });
});

describe('places', () => {
  it('an expense takes the place a receipt names, found by search; null takes it off', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const bait = await tool(client, 'add_expense', {
      splitId: split.id,
      requestId: 'bait-0000001',
      name: 'Bait',
      cost: 42,
      payerId: 'me',
      participantIds: ['me', split.bob],
      location: 'Truz Tackles, Jalan Kuala Selangor-Teluk Intan',
    });
    expect(bait.locationFound).toBeUndefined();
    const truz = { lat: 3.34017, lng: 101.2505, name: 'Truz Tackles, Kuala Selangor' };
    expect((await itemsOf(alice, split.id))[0].place).toEqual(truz);

    // A place search can't find: saved without one, and the answer says so, in a batch too
    const lost = await tool(client, 'add_expenses', {
      splitId: split.id,
      requestId: 'lost-0000001',
      expenses: [
        { name: 'Ice', cost: 5, payerId: 'me', participantIds: ['me'] },
        { name: 'Fuel', cost: 50, payerId: 'me', participantIds: ['me'], location: 'Nowhere 9' },
      ],
    });
    expect(lost.locationsNotFound).toEqual([2]);
    const fuel = (await itemsOf(alice, split.id)).find((i) => i.name === 'Fuel')!;
    expect(fuel.place ?? null).toBeNull();

    // On an edit, the location alone moves it; null takes it off
    const moved = await tool(client, 'update_expense', {
      splitId: split.id,
      requestId: 'fuel-0000001',
      expenseId: fuel.id,
      location: 'truz tackles',
    });
    expect(moved.status).toBe('saved');
    expect((await itemsOf(alice, split.id)).find((i) => i.id === fuel.id)!.place).toEqual(truz);
    await tool(client, 'update_expense', {
      splitId: split.id,
      requestId: 'bait-0000002',
      expenseId: bait.expenseId,
      location: null,
    });
    const read = await tool(client, 'get_split', { splitId: split.id });
    const named = (name: string) => read.expenses.find((e: { name: string }) => e.name === name);
    expect(named('Bait').place).toBeUndefined();
    expect(named('Fuel').place).toEqual(truz);
  });
});

describe('new splits', () => {
  it('create a split with its people, once, however often it is sent', async () => {
    const alice = person('alice');
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const bali = {
      requestId: 'bali-create1',
      name: 'Bali',
      currency: 'IDR',
      people: ['Bob', 'Cat'],
    };

    const made = await tool(client, 'create_split', bali);
    expect(made).toMatchObject({ status: 'saved', actor: alice, replayed: false });
    expect(await tool(client, 'create_split', bali)).toEqual({ ...made, replayed: true });
    const together = await Promise.all(
      [1, 2, 3].map(() => tool(client, 'create_split', { ...bali, requestId: 'bali-create2' })),
    );
    expect(new Set(together.map((t) => t.splitId)).size).toBe(1);
    expect(together.filter((t) => t.replayed === false)).toHaveLength(1);
    const all = (await tool(client, 'list_splits', {})).splits;
    expect(all).toHaveLength(2);
    // A page at a time, in the same order, with the count over all of them
    const firstPage = await tool(client, 'list_splits', { limit: 1 });
    expect(firstPage).toMatchObject({ splits: [all[0]], total: 2, nextOffset: 1 });
    const lastPage = await tool(client, 'list_splits', { limit: 1, offset: 1 });
    expect(lastPage).toMatchObject({ splits: [all[1]], total: 2, nextOffset: null });

    // Changed in the same millisecond and neither placed by hand, the two still come in
    // one order (by id), the same on every page, each page with only its own split's money
    const spent = await tool(client, 'add_expense', {
      splitId: made.splitId,
      currency: 'IDR',
      requestId: 'bali-spend01',
      name: 'Boat',
      cost: 50000,
      payerId: 'me',
      participantIds: ['everyone'],
    });
    expect(spent.error, JSON.stringify(spent)).toBeUndefined();
    const ids = all.map((s: { id: string }) => s.id).sort();
    await api.sql('UPDATE splits SET updated_at = 1800000000000 WHERE id IN (?, ?)', ...ids);
    const tied = (await tool(client, 'list_splits', {})).splits;
    expect(tied.map((s: { id: string }) => s.id)).toEqual(ids);
    const pages = [0, 1].map((offset) => tool(client, 'list_splits', { limit: 1, offset }));
    for (const [i, page] of (await Promise.all(pages)).entries()) {
      expect(page).toMatchObject({ splits: [tied[i]], total: 2 });
      expect(page.splits[0].totalCents).toBe(page.splits[0].id === made.splitId ? 5000000 : 0);
    }
    expect(await tool(client, 'list_splits', { limit: 1, offset: 2 })).toMatchObject({
      splits: [],
      total: 2,
      nextOffset: null,
    });

    const read = await tool(client, 'get_split', { splitId: made.splitId });
    expect(read.split).toMatchObject({ name: 'Bali', currency: 'IDR', role: 'owner' });
    // You come first, linked to your account; the others are guests
    expect(read.people.map((p: { name: string; isYou: boolean }) => [p.name, p.isYou])).toEqual([
      [alice.split('@')[0], true],
      ['Bob', false],
      ['Cat', false],
    ]);
    // The app opens it as its owner, with the same people
    const inApp = (await api.call(alice, 'GET', `/api/splits/${made.splitId}`)).data;
    expect(inApp).toMatchObject({ role: 'owner', name: 'Bali' });
    expect(inApp.people).toHaveLength(3);

    expect((await tool(client, 'create_split', { ...bali, name: 'Lombok' })).error?.code).toBe(
      'idempotency_conflict',
    );
  });

  it('refuse names that repeat before making anything, and make one with no one in it', async () => {
    const alice = person('alice');
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    expect(
      (
        await tool(client, 'create_split', {
          requestId: 'twice-bob-01',
          name: 'Trip',
          currency: 'MYR',
          people: ['Bob', 'bob'],
        })
      ).error,
    ).toEqual({
      code: 'invalid_input',
      message: 'bob is named twice; names in a split are unique, whatever the case.',
      retryable: false,
    });
    expect((await tool(client, 'list_splits', {})).splits).toEqual([]);

    const empty = await tool(client, 'create_split', {
      requestId: 'empty-trip-1',
      name: 'Later',
      currency: 'MYR',
      includeMe: false,
    });
    expect((await tool(client, 'get_split', { splitId: empty.splitId })).people).toEqual([]);
  });
});

describe('photos', () => {
  // A 1x1 PNG
  const PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const OTHER_PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  it('fetch a photo from a web address, once the split has room and the expense is there', async () => {
    // A site with a receipt on it, a page that is not a photo, and nothing at /missing
    const asked: string[] = [];
    const site = createServer((req, res) => {
      asked.push(req.url ?? '');
      if (req.url === '/receipt.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(Buffer.from(PNG, 'base64'));
      }
      if (req.url === '/page.html') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end('<html><body>Not a photo</body></html>');
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
    try {
      const alice = person('alice');
      const split = await trip(alice);
      const client = await connect((await grant(alice, [READ, WRITE])).access);
      const { expenseId } = await tool(client, 'add_expense', {
        splitId: split.id,
        requestId: 'mart-add-001',
        currency: 'MYR',
        name: 'Mart',
        cost: 22.7,
        payerId: split.bob,
        participantIds: ['everyone'],
      });

      const receipt = {
        splitId: split.id,
        expenseId,
        requestId: 'mart-photo-1',
        imageUrl: `${base}/receipt.png`,
      };
      const first = await tool(client, 'add_photo', receipt);
      expect(first).toMatchObject({ status: 'saved', expenseId, actor: alice, replayed: false });
      expect(asked).toEqual(['/receipt.png']);
      // A retry names the same address and is answered without fetching it again; the
      // same request id for another address is refused
      expect(await tool(client, 'add_photo', receipt)).toEqual({ ...first, replayed: true });
      expect(asked).toEqual(['/receipt.png']);
      const other = await tool(client, 'add_photo', { ...receipt, imageUrl: `${base}/other.png` });
      expect(other.error?.code).toBe('idempotency_conflict');
      const read = await tool(client, 'get_split', { splitId: split.id });
      expect(read.expenses[0].photos).toMatchObject([
        { id: first.photoId, contentType: 'image/png' },
      ]);

      // What is at the address must be a photo, and the address must answer
      const page = await tool(client, 'add_photo', {
        ...receipt,
        requestId: 'mart-photo-2',
        imageUrl: `${base}/page.html`,
      });
      expect(page.error).toMatchObject({ code: 'invalid_input' });
      expect(page.error?.message).toContain('Only JPEG, PNG and WebP');
      const missing = await tool(client, 'add_photo', {
        ...receipt,
        requestId: 'mart-photo-3',
        imageUrl: `${base}/missing`,
      });
      expect(missing.error).toMatchObject({ code: 'invalid_input' });
      // Not fetched at all for an expense that is not there, or an address that is not
      // on the web, or a call that sends the photo both ways or neither
      asked.length = 0;
      const gone = await tool(client, 'add_photo', {
        ...receipt,
        requestId: 'mart-photo-4',
        expenseId: 'ffffffffffffffff',
      });
      expect(gone.error?.code).toBe('not_found');
      for (const bad of [
        { imageUrl: 'ftp://127.0.0.1/receipt.png' },
        { imageUrl: `${base}/receipt.png`, image: PNG },
        { imageUrl: undefined },
      ]) {
        const refused = await tool(client, 'add_photo', {
          ...receipt,
          requestId: 'mart-photo-5',
          ...bad,
        });
        expect(refused.error?.code).toBe('invalid_input');
      }
      expect(asked).toEqual([]);
    } finally {
      site.close();
    }
  });

  it('add a receipt to an expense and a photo of the split, once, and look at them', async () => {
    const alice = person('alice');
    const stranger = person('stranger');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const { expenseId } = await tool(client, 'add_expense', {
      splitId: split.id,
      requestId: 'cafe-add-001',
      currency: 'MYR',
      name: 'Cafe',
      cost: 18,
      payerId: split.bob,
      participantIds: [split.bob, split.cat],
    });

    const receipt = {
      splitId: split.id,
      expenseId,
      requestId: 'cafe-photo-1',
      image: `data:image/png;base64,${PNG}`,
    };
    const first = await tool(client, 'add_photo', receipt);
    expect(first).toMatchObject({ status: 'saved', expenseId, actor: alice, replayed: false });
    // The answer was lost: sent again, and three times at once, it is still one photo
    expect(await tool(client, 'add_photo', receipt)).toEqual({ ...first, replayed: true });
    const together = await Promise.all(
      [1, 2, 3].map(() => tool(client, 'add_photo', { ...receipt, requestId: 'cafe-photo-2' })),
    );
    expect(new Set(together.map((t) => t.photoId)).size).toBe(1);
    expect(together.filter((t) => t.replayed === false)).toHaveLength(1);
    // The same request id with another image is refused
    expect((await tool(client, 'add_photo', { ...receipt, image: OTHER_PNG })).error?.code).toBe(
      'idempotency_conflict',
    );

    // A photo goes on an expense: the app shows photos on expenses only
    const ofSplit = await tool(client, 'add_photo', {
      splitId: split.id,
      requestId: 'trip-photo-1',
      image: OTHER_PNG,
    });
    expect(ofSplit.error?.code).toBe('schema');

    const read = await tool(client, 'get_split', { splitId: split.id });
    expect(read.expenses[0].photos.map((p: { id: string }) => p.id).sort()).toEqual(
      [first.photoId, together[0].photoId].sort(),
    );
    expect(read.expenses[0].photos[0]).toMatchObject({
      contentType: 'image/png',
      addedByYou: true,
    });
    expect(read.photos).toEqual([]);
    // The app shows the same photos
    const inApp = (await api.call(alice, 'GET', `/api/splits/${split.id}`)).data.attachments;
    expect(inApp).toHaveLength(2);

    const look = await client.callTool({
      name: 'get_photo',
      arguments: { splitId: split.id, photoId: first.photoId },
    });
    expect(look.content).toEqual([{ type: 'image', data: PNG, mimeType: 'image/png' }]);
    const strangers = await connect((await grant(stranger, [READ, WRITE])).access);
    expect(
      (await tool(strangers, 'get_photo', { splitId: split.id, photoId: first.photoId })).error
        ?.code,
    ).toBe('not_found');

    // Removing the expense takes its receipts with it
    await tool(client, 'remove_expense', {
      splitId: split.id,
      expenseId,
      requestId: 'cafe-remove1',
    });
    expect((await api.call(alice, 'GET', `/api/splits/${split.id}`)).data.attachments).toEqual([]);
  });

  it('move a photo between expenses, and remove one, by whoever added it or the owner', async () => {
    const alice = person('alice');
    const dave = person('dave');
    const split = await trip(alice, dave);
    const owner = await connect((await grant(alice, [READ, WRITE])).access);
    const editor = await connect((await grant(dave, [READ, WRITE])).access);
    const expense = (requestId: string, name: string) =>
      tool(owner, 'add_expense', {
        splitId: split.id,
        requestId,
        currency: 'MYR',
        name,
        cost: 10,
        payerId: split.bob,
        participantIds: ['everyone'],
      });
    const { expenseId: cafe } = await expense('move-add-001', 'Cafe');
    const { expenseId: taxi } = await expense('move-add-002', 'Taxi');
    // Dave's receipt on the cafe
    const { photoId } = await tool(editor, 'add_photo', {
      splitId: split.id,
      expenseId: cafe,
      requestId: 'dave-photo-1',
      image: PNG,
    });
    const photosOf = async (who: Client) => {
      const read = await tool(who, 'get_split', { splitId: split.id });
      const on = (expenseId: string) =>
        read.expenses
          .find((e: { id: string }) => e.id === expenseId)
          .photos?.map((p: { id: string }) => p.id) ?? [];
      return {
        cafe: on(cafe),
        taxi: on(taxi),
        split: read.photos.map((p: { id: string }) => p.id),
      };
    };

    // It was the taxi's receipt: moved by Dave, who added it; the same request again is
    // answered as saved, and the same id for another move is refused
    const move = { splitId: split.id, photoId, expenseId: taxi, requestId: 'dave-move-1' };
    const moved = await tool(editor, 'move_photo', move);
    expect(moved).toMatchObject({ status: 'saved', photoId, expenseId: taxi, replayed: false });
    expect(await photosOf(owner)).toEqual({ cafe: [], taxi: [photoId], split: [] });
    expect(await tool(editor, 'move_photo', move)).toEqual({ ...moved, replayed: true });
    expect((await tool(editor, 'move_photo', { ...move, expenseId: cafe })).error?.code).toBe(
      'idempotency_conflict',
    );
    // Back onto the cafe, by the owner, who may move anyone's; never off every expense
    const back = await tool(owner, 'move_photo', {
      ...move,
      expenseId: cafe,
      requestId: 'alice-move-1',
    });
    expect(back).toMatchObject({ status: 'saved', expenseId: cafe });
    expect(await photosOf(editor)).toEqual({ cafe: [photoId], taxi: [], split: [] });
    expect(
      (await tool(owner, 'move_photo', { ...move, expenseId: null, requestId: 'alice-move-4' }))
        .error?.code,
    ).toBe('schema');
    // Not onto an expense that is not there, and not a photo that is not there
    expect(
      (
        await tool(owner, 'move_photo', {
          ...move,
          expenseId: hex(),
          requestId: 'alice-move-2',
        })
      ).error?.code,
    ).toBe('not_found');
    expect(
      (await tool(owner, 'move_photo', { ...move, photoId: hex(), requestId: 'alice-move-3' }))
        .error?.code,
    ).toBe('not_found');

    // Alice's own photo on the cafe: Dave may not remove it, Alice may; removing it again
    // finds nothing, and the retry of the removal is answered as saved
    const { photoId: alices } = await tool(owner, 'add_photo', {
      splitId: split.id,
      expenseId: cafe,
      requestId: 'alice-photo-1',
      image: OTHER_PNG,
    });
    const byDave = await tool(editor, 'remove_photo', {
      splitId: split.id,
      photoId: alices,
      requestId: 'dave-remove-1',
    });
    expect(byDave.error?.code).toBe('forbidden');
    const removal = { splitId: split.id, photoId: alices, requestId: 'alice-remove-1' };
    const removed = await tool(owner, 'remove_photo', removal);
    expect(removed).toMatchObject({ status: 'saved', photoId: alices, replayed: false });
    expect(await photosOf(owner)).toEqual({ cafe: [photoId], taxi: [], split: [] });
    expect(await tool(owner, 'remove_photo', removal)).toEqual({ ...removed, replayed: true });
    expect(
      (await tool(owner, 'remove_photo', { ...removal, requestId: 'alice-remove-2' })).error?.code,
    ).toBe('not_found');
    // The app sees the same
    const inApp = (await api.call(alice, 'GET', `/api/splits/${split.id}`)).data.attachments;
    expect(inApp).toMatchObject([{ id: photoId, itemId: cafe }]);
  });

  it('refuse what is not a photo, and an expense that is not there', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const { expenseId } = await tool(client, 'add_expense', {
      splitId: split.id,
      requestId: 'text-cafe-01',
      currency: 'MYR',
      name: 'Cafe',
      cost: 18,
      payerId: split.bob,
      participantIds: [split.bob, split.cat],
    });
    expect(
      (
        await tool(client, 'add_photo', {
          splitId: split.id,
          expenseId,
          requestId: 'text-photo-1',
          image: btoa('hello, not a photo'),
        })
      ).error,
    ).toEqual({
      code: 'invalid_input',
      message: 'Only JPEG, PNG and WebP photos are supported',
      retryable: false,
    });
    expect(
      (
        await tool(client, 'add_photo', {
          splitId: split.id,
          expenseId: hex(),
          requestId: 'ghost-photo1',
          image: PNG,
        })
      ).error?.code,
    ).toBe('not_found');
    expect((await api.call(alice, 'GET', `/api/splits/${split.id}`)).data.attachments).toEqual([]);
  });
});

describe('retries', () => {
  it('never apply an expense twice, and a changed request under the same id is refused', async () => {
    const alice = person('alice');
    const dave = person('dave');
    const split = await trip(alice, dave);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const lunch = {
      splitId: split.id,
      requestId: 'lunch-000001',
      currency: 'MYR',
      name: 'Lunch',
      cost: 12,
      payerId: split.bob,
      participantIds: [split.bob, split.cat],
    };

    const first = await tool(client, 'add_expense', lunch);
    // The answer was lost; the agent sends it again
    const again = await tool(client, 'add_expense', lunch);
    expect(again).toEqual({ ...first, replayed: true });

    // The same new request three times at once ends as one expense
    const together = await Promise.all(
      [1, 2, 3].map(() => tool(client, 'add_expense', { ...lunch, requestId: 'lunch-000002' })),
    );
    expect(new Set(together.map((t) => t.expenseId)).size).toBe(1);
    expect(together.filter((t) => t.replayed === false)).toHaveLength(1);
    expect(await itemsOf(alice, split.id)).toHaveLength(2);

    expect((await tool(client, 'add_expense', { ...lunch, cost: 99 })).error?.code).toBe(
      'idempotency_conflict',
    );
    // Request ids belong to the account: Dave's agent using the same one adds its own
    const daves = await connect((await grant(dave, [READ, WRITE])).access);
    expect(await tool(daves, 'add_expense', lunch)).toMatchObject({ actor: dave, replayed: false });
    expect((await itemsOf(alice, split.id)).map((i) => i.cost)).toEqual([12, 12, 12]);
  });

  it('of an older edit never undo a newer one', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const client = await connect((await grant(alice, [READ, WRITE])).access);
    const { expenseId } = await tool(client, 'add_expense', {
      splitId: split.id,
      requestId: 'snack-000001',
      currency: 'MYR',
      name: 'Snacks',
      cost: 6,
      payerId: split.bob,
      participantIds: [split.bob, split.cat],
      notes: 'From the station',
    });
    const edit = (requestId: string, name: string) =>
      tool(client, 'update_expense', {
        splitId: split.id,
        expenseId,
        requestId,
        currency: 'MYR',
        name,
      });
    expect(await edit('edit-000001', 'Crisps')).toMatchObject({ replayed: false });
    await edit('edit-000002', 'Crackers');
    expect(await edit('edit-000001', 'Crisps')).toMatchObject({ replayed: true });
    const [item] = await itemsOf(alice, split.id);
    // Only the name changed; what wasn't sent stayed
    expect(item).toMatchObject({
      name: 'Crackers',
      cost: 6,
      notes: 'From the station',
      payerId: split.bob,
    });
  });
});

describe('who may do what', () => {
  it('a read-only grant reads but is asked to step up before writing', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const { access } = await grant(alice, [READ]);
    expect((await tool(await connect(access), 'get_split', { splitId: split.id })).split.id).toBe(
      split.id,
    );
    const res = await rawCall(access, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'add_expense', arguments: {} },
    });
    expect(res.status).toBe(403);
    const challenge = res.headers.get('WWW-Authenticate');
    expect(challenge).toContain('insufficient_scope');
    expect(challenge).toContain(WRITE);
    expect(await itemsOf(alice, split.id)).toEqual([]);
  });

  it('a client that asks only to read can still be allowed to add expenses', async () => {
    const alice = person('alice');
    const split = await trip(alice);
    const { access } = await grant(alice, [READ, WRITE], [READ]);
    const saved = await tool(await connect(access), 'add_expense', {
      splitId: split.id,
      requestId: 'asked-read-01',
      currency: 'MYR',
      name: 'Dinner',
      cost: 10,
      payerId: split.bob,
      participantIds: [split.me, split.bob],
    });
    expect(saved).toMatchObject({ status: 'saved', replayed: false });
    expect(await itemsOf(alice, split.id)).toEqual([
      expect.objectContaining({ name: 'Dinner', cost: 10, payerId: split.bob }),
    ]);
  });

  it('a split is out of reach to anyone not in it, including someone removed after granting', async () => {
    const owner = person('owner');
    const dave = person('dave');
    const stranger = person('stranger');
    const split = await trip(owner, dave);
    const write = (client: Client, requestId: string) =>
      tool(client, 'add_expense', {
        splitId: split.id,
        requestId,
        currency: 'MYR',
        name: 'Fuel',
        cost: 30,
        payerId: split.bob,
        participantIds: [split.bob],
      });

    const strangers = await connect((await grant(stranger, [READ, WRITE])).access);
    expect((await tool(strangers, 'get_split', { splitId: split.id })).error?.code).toBe(
      'not_found',
    );
    expect((await write(strangers, 'fuel-000001')).error?.code).toBe('not_found');
    expect((await tool(strangers, 'list_splits', {})).splits).toEqual([]);

    const daves = await connect((await grant(dave, [READ, WRITE])).access);
    expect(await write(daves, 'fuel-000002')).toMatchObject({ status: 'saved', actor: dave });
    await api.call(owner, 'DELETE', `/api/splits/${split.id}/members/${encodeURIComponent(dave)}`);
    expect((await tool(daves, 'get_split', { splitId: split.id })).error?.code).toBe('not_found');
    // Even a retry of what was saved before
    expect((await write(daves, 'fuel-000002')).error?.code).toBe('not_found');
    expect(await itemsOf(owner, split.id)).toHaveLength(1);
  });
});
