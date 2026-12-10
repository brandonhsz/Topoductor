// POST /v1/feedback: the desktop's feedback dialog (JSON, or multipart with a diagnostic bundle and
// images) and the phone's connection diagnostics (JSON). Anonymous, as Orca's endpoint was; kept for the owner.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { getDatabase } from '../database/topo-cloud-database'
import { HttpError } from '../http/json-endpoint'

// Vercel refuses bodies over 4.5 MB before this runs; the desktop caps images at 4 MB in all.
const MAX_REQUEST_BYTES = 5 * 1024 * 1024
const MAX_IMAGES = 4
const MAX_FEEDBACK_CHARS = 64 * 1024
const MAX_BUNDLE_BYTES = 2 * 1024 * 1024

const Field = (max: number) => z.string().max(max).nullish()

const FeedbackSchema = z.object({
  feedback: z.string().min(1).max(MAX_FEEDBACK_CHARS),
  submissionType: z.string().min(1).max(64),
  githubLogin: Field(100),
  githubEmail: Field(320),
  appVersion: Field(64),
  platform: Field(64),
  osRelease: Field(128),
  arch: Field(32)
})

type Submission = z.infer<typeof FeedbackSchema> & {
  diagnosticBundle: string | null
  images: { contentType: string; base64: string }[]
}

async function readSubmission(request: Request): Promise<Submission> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_REQUEST_BYTES) {
    throw new HttpError(413, 'request_too_large')
  }
  const type = request.headers.get('content-type') ?? ''
  if (type.startsWith('multipart/form-data')) {
    const form = await request.formData().catch(() => {
      throw new HttpError(400, 'invalid_request')
    })
    const text = (key: string) => {
      const value = form.get(key)
      return typeof value === 'string' ? value : undefined
    }
    const parsed = FeedbackSchema.safeParse({
      feedback: text('feedback'),
      submissionType: text('submissionType'),
      githubLogin: text('githubLogin'),
      githubEmail: text('githubEmail'),
      appVersion: text('appVersion'),
      platform: text('platform'),
      osRelease: text('osRelease'),
      arch: text('arch')
    })
    if (!parsed.success) {
      throw new HttpError(400, 'invalid_request')
    }
    const bundle = form.get('diagnosticBundleFile')
    const bundleText = bundle instanceof Blob ? await bundle.text() : null
    return {
      ...parsed.data,
      diagnosticBundle:
        bundleText === null ? null : Buffer.from(bundleText).subarray(0, MAX_BUNDLE_BYTES).toString(),
      images: await Promise.all(
        form
          .getAll('feedbackImage')
          .filter((entry): entry is File => entry instanceof Blob)
          .slice(0, MAX_IMAGES)
          .map(async (image) => ({
            contentType: image.type,
            base64: Buffer.from(await image.arrayBuffer()).toString('base64')
          }))
      )
    }
  }
  const raw = await request.text()
  if (Buffer.byteLength(raw) > MAX_REQUEST_BYTES) {
    throw new HttpError(413, 'request_too_large')
  }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new HttpError(400, 'invalid_request')
  }
  const parsed = FeedbackSchema.safeParse(value)
  if (!parsed.success) {
    throw new HttpError(400, 'invalid_request')
  }
  return { ...parsed.data, diagnosticBundle: null, images: [] }
}

/** `imagesDelivered` tells the desktop its screenshots landed with the text (readFeedbackImagesDelivered). */
export async function submitFeedback(request: Request, now = Date.now()) {
  const submission = await readSubmission(request)
  const db = await getDatabase()
  await db.execute({
    sql: `INSERT INTO feedback_submissions (id, submission_type, feedback, github_login, github_email,
            app_version, platform, os_release, arch, diagnostic_bundle, images_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      randomUUID(),
      submission.submissionType,
      submission.feedback,
      submission.githubLogin ?? null,
      submission.githubEmail ?? null,
      submission.appVersion ?? null,
      submission.platform ?? null,
      submission.osRelease ?? null,
      submission.arch ?? null,
      submission.diagnosticBundle,
      submission.images.length ? JSON.stringify(submission.images) : null,
      now
    ]
  })
  return { ok: true, imagesDelivered: submission.images.length > 0 }
}
