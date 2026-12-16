import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import staticFiles from '@fastify/static';
import { randomBytes, createHash } from 'node:crypto';
import { z, ZodError } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createExamSchema, updateExamSchema, versionSchema } from '../domain/exam.js';
import {
  InvalidOmcReference,
  normalizeOmcNote,
  normalizeOmcQuestionReference,
  parseOmcBaseUrl,
} from '../domain/omc-reference.js';
import { PrivateMedia, InvalidImage, MAX_IMAGE_BYTES } from './media.js';
import { prepareExport, ExportError } from './export.js';
import { registerCreationAuth, type CreationOidcOptions } from './creation-auth.js';
import { attachCollaboration } from './collaboration.js';
import { WorkbookStore, MissingExam, InvalidPosition, LinkConflict } from '../storage/workbook.js';
export const hashCapability = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const position = z.object({ version: versionSchema, number: z.number().int().positive() }).strict();
const params = z.object({ id: z.string().uuid() });
const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
function renderExamHtml(template: string, examName: string | null): string {
  if (!examName) return template;
  const title = escapeHtml(`${examName} · ExamSync`);
  const description = escapeHtml('Klausur gemeinsam auf ExamSync rekonstruieren.');
  let html = template.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${title}</title>`);
  const setMeta = (attr: 'name' | 'property', key: string, content: string) => {
    const tag = `<meta ${attr}="${key}" content="${content}">`;
    const pattern = new RegExp(`<meta\\s+[^>]*${attr}=["']${key}["'][^>]*>`, 'i');
    html = pattern.test(html)
      ? html.replace(pattern, () => tag)
      : html.replace(/<\/head>/i, () => `${tag}</head>`);
  };
  setMeta('name', 'description', description);
  setMeta('property', 'og:type', 'website');
  setMeta('property', 'og:site_name', 'ExamSync');
  setMeta('property', 'og:title', title);
  setMeta('property', 'og:description', description);
  return html;
}
export async function createApp(
  store: WorkbookStore,
  options: {
    staticRoot?: string;
    origin?: string;
    mediaRoot?: string;
    creationOidc?: CreationOidcOptions;
    omcBaseUrl?: string;
    trustProxy?: boolean | string | string[];
    logger?: boolean;
  } = {},
) {
  const omcBaseUrl = parseOmcBaseUrl(options.omcBaseUrl);
  const app = Fastify({
    bodyLimit: 16 * 1024,
    logger: options.logger ?? false,
    trustProxy: options.trustProxy ?? false,
  });
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { files: 1, fields: 0, parts: 1, fileSize: MAX_IMAGE_BYTES } });
  const media = new PrivateMedia(
    options.mediaRoot ?? resolve(process.env.PRIVATE_MEDIA_PATH ?? 'data/media'),
  );
  const collaboration = attachCollaboration(app, store, options.origin);
  app.addHook('onRequest', async (request, reply) => {
    const [pathname = ''] = request.url.split('?', 1);
    const cacheControl = pathname.startsWith('/assets/')
      ? 'public, max-age=31536000, immutable'
      : pathname.startsWith('/ocr/')
        ? 'public, max-age=86400'
        : 'no-store';
    reply
      .header('Cache-Control', cacheControl)
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
    if (request.headers.origin && options.origin && request.headers.origin !== options.origin) {
      return reply.code(403).send({ message: 'Diese Herkunft ist nicht erlaubt.' });
    }
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError)
      return reply
        .code(400)
        .send({
          message: 'Bitte die Eingaben prüfen.',
          issues: error.issues.map((i) => ({ path: i.path, message: i.message })),
        });
    if (error instanceof LinkConflict) return reply.code(409).send({ message: error.message });
    if (error instanceof MissingExam)
      return reply.code(404).send({ message: 'Der Link ist ungültig oder nicht mehr gültig.' });
    if (error instanceof InvalidImage) return reply.code(400).send({ message: error.message });
    if (error instanceof InvalidOmcReference) return reply.code(400).send({ message: error.message });
    if (error instanceof InvalidPosition)
      return reply
        .code(400)
        .send({ message: error.message || 'Diese Fragenposition gehört nicht zur Klausur.' });
    const status =
      error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    if (status >= 500) request.log.error({ err: error }, 'Unhandled request error');
    return reply
      .code(status)
      .send({
        message:
          status === 413
            ? code === 'FST_REQ_FILE_TOO_LARGE'
              ? 'Ein Bild darf höchstens 20 MB groß sein.'
              : 'Die Anfrage ist zu groß.'
            : status === 429
              ? 'Zu viele Anfragen. Bitte später erneut versuchen.'
              : status === 500
                ? 'Speichern ist momentan nicht möglich. Bitte erneut versuchen.'
                : 'Die Anfrage konnte nicht verarbeitet werden.',
      });
  });
  function access(header: string | undefined): string {
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new MissingExam();
    return hashCapability(header.slice(7));
  }
  const creationAuth = registerCreationAuth(app, options.creationOidc, options.origin);
  app.get('/api/health', async () => ({ status: 'ok' }));
  app.post(
    '/api/exams',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!creationAuth.canCreate(request))
        return reply.code(401).send({ message: 'Bitte melde dich an, um eine Klausur anzulegen.' });
      const input = createExamSchema.parse(request.body);
      const edit = secret();
      const exam = await store.create(input, hashCapability(edit), creationAuth.owner(request, reply));
      return reply.code(201).send({ exam, editPath: `/exam/${exam.id}#${edit}` });
    },
  );
  app.get('/api/exams/:id', async (request) => ({
    ...(await store.get(
      params.parse(request.params).id,
      access(request.headers.authorization),
      creationAuth.owner(request),
    )),
    omcBaseUrl: omcBaseUrl ?? null,
  }));
  app.get('/api/exams/:id/snapshots', async (request) =>
    store.manage(
      params.parse(request.params).id,
      access(request.headers.authorization),
      creationAuth.owner(request),
      'list',
    ),
  );
  app.post(
    '/api/exams/:id/manage',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request) => {
      const { id } = params.parse(request.params),
        hash = access(request.headers.authorization),
        owner = creationAuth.owner(request);
      const { action, revision, key } = z
        .object({
          action: z.enum(['snapshot', 'restore', 'rotate', 'freeze', 'resume', 'delete']),
          revision: z.number().int(),
          key: z.string().uuid().optional(),
        })
        .strict()
        .parse(request.body);
      const permissions = await store.permissions(id, hash, owner);
      if (!permissions.organizer) throw new MissingExam();
      if (permissions.revision !== revision) throw new LinkConflict('Klausur geändert. Bitte erneut öffnen.');
      const next = secret();
      const run = () => store.manage(id, hash, owner, action, revision, key, hashCapability(next));
      if (action === 'snapshot') {
        await collaboration.persistExam(id);
        await run();
      } else await collaboration.changeAccess(id, run);
      return action === 'rotate' ? { editPath: `/exam/${id}#${next}` } : { ok: true };
    },
  );
  app.post('/api/exams/:id/undo-removal', async (request) => {
    const { id } = params.parse(request.params);
    const { key } = z.object({ key: z.string().uuid() }).parse(request.body);
    await store.undoRemoval(id, access(request.headers.authorization), key);
    collaboration.notify(id);
    return { ok: true };
  });
  app.patch('/api/exams/:id', async (request, reply) => {
    if (!creationAuth.canCreate(request))
      return reply.code(401).send({ message: 'Bitte melde dich an, um die Klausurdaten zu bearbeiten.' });
    const { id } = params.parse(request.params);
    const hash = access(request.headers.authorization);
    if (!(await store.permissions(id, hash, creationAuth.owner(request))).organizer) throw new MissingExam();
    const input = updateExamSchema.parse(request.body);
    const result = await store.updateExam(id, hash, input);
    if (result.status === 'conflict')
      return reply
        .code(409)
        .send({
          message: 'Die Klausurdaten wurden inzwischen geändert. Bitte erneut prüfen.',
          current: result.current,
        });
    collaboration.notify(id);
    return result.value;
  });
  app.post('/api/exams/:id/positions', async (request, reply) => {
    const { id } = params.parse(request.params);
    const hash = access(request.headers.authorization);
    const { version, number, existingOmc } = z
      .object({
        version: versionSchema,
        number: z.number().int().positive(),
        existingOmc: z
          .object({
            url: z.string(),
            note: z.string().max(200).nullable().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .parse(request.body);
    const reference = existingOmc
      ? {
          ...normalizeOmcQuestionReference(existingOmc.url, omcBaseUrl),
          note: normalizeOmcNote(existingOmc.note),
        }
      : undefined;
    const result = await store.openPosition(id, hash, version, number, reference);
    if (result.created) {
      const { question } = await store.question(id, hash, result.questionId);
      collaboration.initializeQuestion(id, question);
      collaboration.notify(id);
    }
    return reply.code(result.created ? 201 : 200).send(result);
  });
  app.post('/api/exams/:id/links/preview', async (request) => {
    const { id } = params.parse(request.params),
      hash = access(request.headers.authorization);
    const input = z.object({ position, source: position }).strict().parse(request.body);
    await store.permissions(id, hash, null);
    await collaboration.persistExam(id);
    return store.previewLink(id, hash, input.position, input.source);
  });
  app.post('/api/exams/:id/links/original', async (request) => {
    const { id } = params.parse(request.params),
      hash = access(request.headers.authorization);
    return store.originalLinkedQuestion(id, hash, position.parse(request.body));
  });
  app.post('/api/exams/:id/links', async (request) => {
    const { id } = params.parse(request.params),
      hash = access(request.headers.authorization);
    const input = z
      .discriminatedUnion('kind', [
        z
          .object({
            kind: z.literal('link'),
            position,
            source: position,
            merge: z.boolean().optional(),
            answerOrder: z.array(z.string().uuid()).max(20).optional(),
            fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .strict(),
        z.object({ kind: z.literal('undo'), position, questionId: z.string().uuid() }).strict(),
      ])
      .parse(request.body);
    await store.permissions(id, hash, null);
    await collaboration.persistExam(id);
    if (input.kind === 'undo') {
      await store.undoLink(id, hash, input.position, input.questionId);
      collaboration.notify(id);
      return { status: 'updated' };
    }
    const result = await collaboration.serializeLink(id, () =>
      store.linkPosition(
        id,
        hash,
        input.position,
        input.source,
        input.answerOrder,
        input.fingerprint,
        () => collaboration.currentDocument(id),
        input.merge ? media : undefined,
      ),
    );
    collaboration.notify(id);
    return result;
  });
  app.post('/api/exams/:id/questions/:questionId/answers', async (request, reply) => {
    const { id, questionId } = z
      .object({ id: z.string().uuid(), questionId: z.string().uuid() })
      .parse(request.params);
    const { revision, operation } = z
      .object({
        revision: z.number().int().nonnegative(),
        operation: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('correct'), answerId: z.string().uuid().nullable() }).strict(),
          z.object({ kind: z.literal('add') }).strict(),
          z.object({ kind: z.literal('remove'), answerId: z.string().uuid() }).strict(),
        ]),
      })
      .strict()
      .parse(request.body);
    const hash = access(request.headers.authorization);
    if (operation.kind === 'remove') {
      await store.permissions(id, hash, null);
      await collaboration.persistExam(id);
    }
    const result = await store.changeAnswers(id, hash, questionId, revision, operation);
    if (result.status === 'conflict')
      return reply
        .code(409)
        .send({
          message:
            'Die Antworten wurden inzwischen geändert. Bitte die aktuelle Auswahl prüfen und erneut wählen.',
          current: result.current,
        });
    await collaboration.changedQuestion(id, hash, questionId, operation.kind === 'add');
    return { ...result.value, undoKey: result.undoKey };
  });
  app.post(
    '/api/exams/:id/questions/:questionId/images',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { id, questionId } = z
          .object({ id: z.string().uuid(), questionId: z.string().uuid() })
          .parse(request.params),
        hash = access(request.headers.authorization);
      const metadata = await store.get(id, hash);
      if (!metadata.questions.some((q) => q.id === questionId)) throw new MissingExam();
      const file = await request.file();
      if (!file) throw new InvalidImage('Bitte ein Bild auswählen.');
      const stored = await media.write(await file.toBuffer());
      try {
        const image = await store.addImage(id, hash, questionId, stored);
        collaboration.notify(id);
        return reply.code(201).send(image);
      } catch (error) {
        await media.discard(stored.storageKey);
        throw error;
      }
    },
  );
  app.get('/api/exams/:id/images/:imageId', async (request, reply) => {
    const { id, imageId } = z
      .object({ id: z.string().uuid(), imageId: z.string().uuid() })
      .parse(request.params);
    const image = await store.image(id, access(request.headers.authorization), imageId);
    return reply.type(image.mimeType).send(await media.read(image.storageKey));
  });
  app.delete('/api/exams/:id/images/:imageId', async (request, reply) => {
    const { id, imageId } = z
      .object({ id: z.string().uuid(), imageId: z.string().uuid() })
      .parse(request.params);
    await store.permissions(id, access(request.headers.authorization), null);
    await collaboration.persistExam(id);
    const key = await store.removeImage(id, access(request.headers.authorization), imageId);
    if (key) reply.header('X-Undo-Key', key);
    collaboration.notify(id);
    return reply.code(204).send();
  });
  app.post('/api/exams/:id/questions/:questionId/expects-image', async (request) => {
    const { id, questionId } = z
        .object({ id: z.string().uuid(), questionId: z.string().uuid() })
        .parse(request.params),
      hash = access(request.headers.authorization);
    const { expectsImage } = z.object({ expectsImage: z.boolean() }).strict().parse(request.body);
    const result = await store.setExpectsImage(id, hash, questionId, expectsImage);
    collaboration.notify(id);
    return result;
  });
  app.post('/api/exams/:id/questions/:questionId/omc-reference', async (request, reply) => {
    const { id, questionId } = z
      .object({ id: z.string().uuid(), questionId: z.string().uuid() })
      .parse(request.params);
    const hash = access(request.headers.authorization);
    const body = z
      .object({
        revision: z.number().int().nonnegative(),
        url: z.string().nullable(),
        note: z.string().max(200).nullable().optional(),
      })
      .strict()
      .parse(request.body);
    const reference =
      body.url === null
        ? null
        : {
            ...normalizeOmcQuestionReference(body.url, omcBaseUrl),
            note: normalizeOmcNote(body.note),
          };
    await store.permissions(id, hash, null);
    await collaboration.persistExam(id);
    const result = await store.setExistingOmc(id, hash, questionId, body.revision, reference);
    if (result.status === 'conflict') {
      return reply
        .code(409)
        .send({
          message: 'Die Frage wurde inzwischen geändert. Bitte erneut prüfen.',
          current: result.current,
        });
    }
    collaboration.notify(id);
    return result.value;
  });
  app.post('/api/exams/:id/questions/:questionId/case', async (request, reply) => {
    const { id, questionId } = z
        .object({ id: z.string().uuid(), questionId: z.string().uuid() })
        .parse(request.params),
      hash = access(request.headers.authorization);
    const { revision, operation } = z
      .object({
        revision: z.number().int().nonnegative(),
        operation: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('new'), name: z.string().trim().min(1).max(120) }).strict(),
          z.object({ kind: z.literal('attach'), caseId: z.string().uuid() }).strict(),
          z.object({ kind: z.literal('detach') }).strict(),
        ]),
      })
      .strict()
      .parse(request.body);
    const result = await store.assignCase(id, hash, questionId, revision, operation);
    if (result.status === 'conflict')
      return reply
        .code(409)
        .send({ message: 'Die Frage wurde inzwischen geändert. Bitte erneut auswählen.' });
    await collaboration.initialize(id, hash);
    collaboration.notify(id);
    return result;
  });
  app.post(
    '/api/exams/:id/export',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { id } = params.parse(request.params),
        hash = access(request.headers.authorization);
      const { preview, expected, version, includeIncomplete } = z
        .object({
          preview: z.boolean().optional(),
          expected: z.string().optional(),
          version: versionSchema.optional(),
          includeIncomplete: z.boolean().optional(),
        })
        .strict()
        .parse(request.body);
      await store.permissions(id, hash, null);
      await collaboration.persistExam(id);
      try {
        return await prepareExport(store, id, hash, version, media, {
          preview,
          expected,
          includeIncomplete,
          isCreator: (await store.permissions(id, hash, creationAuth.owner(request))).organizer,
        });
      } catch (error) {
        if (error instanceof MissingExam) throw error;
        return reply
          .code(422)
          .send({
            message:
              error instanceof ExportError || error instanceof InvalidImage
                ? error.message
                : error instanceof ZodError
                  ? 'Export nicht möglich: Ein Text überschreitet die OMC-Feldgrenze oder eine Referenz ist ungültig.'
                  : 'Export nicht möglich. Bitte Inhalt und ausgewählte Version prüfen.',
          });
      }
    },
  );
  if (options.staticRoot && existsSync(resolve(options.staticRoot, 'index.html'))) {
    const indexHtml = readFileSync(resolve(options.staticRoot, 'index.html'), 'utf8');
    await app.register(staticFiles, { root: resolve(options.staticRoot), wildcard: false });
    app.get('/exam/:id', async (request, reply) => {
      const parsed = params.safeParse(request.params);
      if (!parsed.success) return reply.code(404).send({ message: 'Diese Seite wurde nicht gefunden.' });
      const name = await store.previewName(parsed.data.id.toLowerCase());
      return reply.type('text/html; charset=utf-8').send(renderExamHtml(indexHtml, name));
    });
    app.setNotFoundHandler(async (_request, reply) => {
      return reply.code(404).send({ message: 'Diese Seite wurde nicht gefunden.' });
    });
  }
  return app;
}
