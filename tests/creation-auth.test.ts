import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app.js';
import { migrate, openSqlite } from '../src/storage/database.js';
import { WorkbookStore } from '../src/storage/workbook.js';

it('requires OIDC for creating exams and accepts a shared link without a login session', async () => {
  const origin = 'https://examsync.example.test';
  const issuer = 'https://sso.example.test/realms/examsync';
  const clientId = 'examsync';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const db = openSqlite(':memory:');
  await migrate(db);
  const app = await createApp(new WorkbookStore(db), { origin, creationOidc: { issuer, clientId, clientSecret: 'test-client-secret' } });
  let authorization: URL,subject='creator';
  vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) return Response.json({
      issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`,
      code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256'],
    });
    if (url === `${issuer}/keys`) return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test' }] });
    if (url !== `${issuer}/token`) throw new Error(`Unexpected request to ${url}`);
    const params = new URLSearchParams(String(init?.body));
    expect(params.get('code')).toBe('test-code');
    expect(params.get('redirect_uri')).toBe(`${origin}/api/creation-auth/callback`);
    expect(createHash('sha256').update(params.get('code_verifier')!).digest('base64url')).toBe(authorization.searchParams.get('code_challenge'));
    const now = Math.floor(Date.now() / 1000);
    const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');
    const unsigned = `${encode({ alg: 'RS256', kid: 'test' })}.${encode({
      iss: issuer, sub: subject, aud: clientId, exp: now + 300, iat: now, nonce: authorization.searchParams.get('nonce'),
    })}`;
    const idToken = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
    return Response.json({ access_token: 'test-token', token_type: 'Bearer', id_token: idToken });
  });

  try {
    const payload = { name: 'Geschützte Klausur', questionCount: 4, versions: ['A'] };
    const create = (cookie?: string) => app.inject({ method: 'POST', url: '/api/exams', payload, headers: cookie ? { origin, cookie } : { origin } });
    expect((await create()).statusCode).toBe(401);
    expect((await app.inject('/api/creation-auth')).json()).toEqual({ required: true, signedIn: false });
    const login = await app.inject('/api/creation-auth/login');
    expect(login.statusCode).toBe(302);
    authorization = new URL(login.headers.location!);
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    const transaction = login.cookies[0]!;
    expect(transaction).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax' });
    const headers = { cookie: `${transaction.name}=${transaction.value}` };
    const callback = '/api/creation-auth/callback?code=test-code&state=';
    const denied = await app.inject({ url: callback + 'wrong-state', headers });
    expect(denied.headers.location).toBe('/?login=failed');
    expect(denied.cookies).toHaveLength(1);
    const loggedIn = await app.inject({ url: callback + authorization.searchParams.get('state'), headers });
    expect(loggedIn.headers.location).toBe('/');
    const session = loggedIn.cookies.find(cookie => cookie.name === '__Host-examsync-creator')!;
    expect(session).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Strict', path: '/' });
    const cookie = `${session.name}=${session.value}`;
    expect((await app.inject({ url: '/api/creation-auth', headers: { cookie } })).json()).toEqual({ required: true, signedIn: true });
    expect((await create(cookie + 'forged')).statusCode).toBe(401);
    const created = await create(cookie);
    expect(created.statusCode).toBe(201);
    const { exam, editPath } = created.json();
    const editHeaders = { authorization: `Bearer ${editPath.split('#')[1]}` };
    const examUrl = `/api/exams/${exam.id}`;
    expect((await app.inject({url:examUrl,headers:editHeaders})).json().organizer).toBe(false);
    expect((await app.inject({url:examUrl,headers:{...editHeaders,cookie}})).json().organizer).toBe(true);
    subject='another-creator';
    const other=await app.inject({url:callback+authorization.searchParams.get('state'),headers});
    const second=other.cookies.find(c=>c.name===session.name)!;
    const visitor={...editHeaders,cookie:second.name+'='+second.value};
    expect((await app.inject({url:examUrl,headers:visitor})).json().organizer).toBe(false);
    expect((await app.inject({method:'POST',url:examUrl+'/manage',headers:visitor,payload:{action:'rotate',revision:0}})).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `${examUrl}/positions`, headers: editHeaders, payload: { version: 'A', number: 1 } })).statusCode).toBe(201);
  } finally {
    vi.unstubAllGlobals();
    await app.close();
    await db.close();
  }
});
