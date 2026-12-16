import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { parseCookie, stringifySetCookie } from 'cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as oidc from 'openid-client';
import { z } from 'zod';

const CALLBACK = '/api/creation-auth/callback';
const LOGIN_SECONDS = 600;
const SESSION_SECONDS = 3600;

export interface CreationOidcOptions {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

export function creationOidcFromEnv(env: NodeJS.ProcessEnv): CreationOidcOptions | undefined {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret } = env;
  if (issuer === undefined && clientId === undefined && clientSecret === undefined) return undefined;
  if (!issuer || !clientId || !clientSecret) {
    throw new Error('Set OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET together.');
  }
  return { issuer, clientId, clientSecret };
}

const loginState = z.object({
  expires: z.number(),
  state: z.string(),
  nonce: z.string(),
  verifier: z.string(),
});
const sessionState = z.object({ owner: z.string(), expires: z.number() });

export function registerCreationAuth(app: FastifyInstance, options?: CreationOidcOptions, origin?: string) {
  if (!options) {
    app.get('/api/creation-auth', async () => ({ required: false, signedIn: false }));
    const secure = origin?.startsWith('https:') ?? false;
    const name = secure ? '__Host-examsync-device' : 'examsync-device';
    return {
      canCreate: () => true,
      owner(request: FastifyRequest, reply?: FastifyReply) {
        let device = parseCookie(request.headers.cookie ?? '')[name];
        if (!device || !/^[a-zA-Z0-9_-]{43}$/.test(device)) {
          if (!reply) return null;
          device = randomBytes(32).toString('base64url');
          reply.header(
            'Set-Cookie',
            stringifySetCookie({
              name,
              value: device,
              path: '/',
              httpOnly: true,
              secure,
              sameSite: 'strict',
              maxAge: 31536000,
            }),
          );
        }
        return createHash('sha256')
          .update('device/' + device)
          .digest('hex');
      },
    };
  }

  const { clientId, clientSecret } = options;
  const issuer = new URL(options.issuer);
  if (issuer.protocol !== 'https:' || issuer.username || issuer.password || issuer.search || issuer.hash) {
    throw new Error('OIDC_ISSUER must be an HTTPS issuer URL.');
  }
  const publicUrl = origin ? new URL(origin) : undefined;
  if (
    !publicUrl ||
    publicUrl.origin !== origin ||
    (publicUrl.protocol !== 'https:' &&
      !(publicUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname)))
  ) {
    throw new Error('OIDC requires APP_ORIGIN to be an HTTPS origin (HTTP is allowed on loopback).');
  }
  const callback = new URL(CALLBACK, publicUrl);
  const secure = publicUrl.protocol === 'https:';
  const sessionName = secure ? '__Host-examsync-creator' : 'examsync-creator';
  const loginName = secure ? '__Secure-examsync-login' : 'examsync-login';
  const signingKey = randomBytes(32);
  let configuration: Promise<oidc.Configuration> | undefined;

  function discover() {
    configuration ??= oidc
      .discovery(issuer, clientId, clientSecret, undefined, { execute: [oidc.enableNonRepudiationChecks] })
      .catch((error) => {
        configuration = undefined;
        throw error;
      });
    return configuration;
  }

  function signature(name: string, payload: string) {
    return createHmac('sha256', signingKey).update(name).update('.').update(payload).digest();
  }

  function sign(name: string, data: object) {
    const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
    return `${payload}.${signature(name, payload).toString('base64url')}`;
  }

  function read<T extends { expires: number }>(
    request: FastifyRequest,
    name: string,
    schema: z.ZodType<T>,
  ): T | undefined {
    const value = parseCookie(request.headers.cookie ?? '')[name];
    const parts = value?.split('.');
    if (!parts || parts.length !== 2 || !parts[0] || !parts[1]) return;
    const [payload, encodedSignature] = parts as [string, string];
    const provided = Buffer.from(encodedSignature, 'base64url');
    const expected = signature(name, payload);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return;
    const data = schema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString()));
    if (data.success && data.data.expires > Date.now()) return data.data;
  }

  function canCreate(request: FastifyRequest) {
    return Boolean(read(request, sessionName, sessionState));
  }

  const loginCookie = (value: string, maxAge: number) =>
    stringifySetCookie({
      name: loginName,
      value,
      secure,
      httpOnly: true,
      sameSite: 'lax',
      path: CALLBACK,
      maxAge,
    });

  app.get('/api/creation-auth', async (request) => ({ required: true, signedIn: canCreate(request) }));
  app.get(
    '/api/creation-auth/login',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      try {
        const config = await discover();
        const verifier = oidc.randomPKCECodeVerifier();
        const nonce = oidc.randomNonce();
        const state = oidc.randomState();
        const url = oidc.buildAuthorizationUrl(config, {
          redirect_uri: callback.href,
          scope: 'openid',
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: 'S256',
          nonce,
          state,
        });
        const value = sign(loginName, { verifier, nonce, state, expires: Date.now() + LOGIN_SECONDS * 1000 });
        return reply.header('Set-Cookie', loginCookie(value, LOGIN_SECONDS)).redirect(url.href);
      } catch (error) {
        request.log.warn({ err: error }, 'OIDC login redirect failed');
        return reply.redirect('/?login=failed');
      }
    },
  );

  app.get(CALLBACK, async (request, reply) => {
    reply.header('Set-Cookie', loginCookie('', 0));
    try {
      const login = read(request, loginName, loginState);
      if (!login) return reply.redirect('/?login=failed');
      const result = new URL(callback);
      result.search = new URL(request.url, callback).search;
      const tokens = await oidc.authorizationCodeGrant(await discover(), result, {
        pkceCodeVerifier: login.verifier,
        expectedNonce: login.nonce,
        expectedState: login.state,
      });
      const claims = tokens.claims();
      if (!claims?.sub) throw new Error('Missing OIDC identity');
      const owner = createHash('sha256')
        .update(JSON.stringify([claims.iss, claims.sub]))
        .digest('hex');
      const value = sign(sessionName, { owner, expires: Date.now() + SESSION_SECONDS * 1000 });
      return reply
        .header(
          'Set-Cookie',
          stringifySetCookie({
            name: sessionName,
            value,
            path: '/',
            secure,
            httpOnly: true,
            sameSite: 'strict',
            maxAge: SESSION_SECONDS,
          }),
        )
        .redirect('/');
    } catch (error) {
      request.log.warn({ err: error }, 'OIDC callback failed');
      return reply.redirect('/?login=failed');
    }
  });
  return {
    canCreate,
    owner: (request: FastifyRequest) => read(request, sessionName, sessionState)?.owner ?? null,
  };
}
