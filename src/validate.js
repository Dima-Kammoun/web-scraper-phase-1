// The "quality check" for cleaned documents, using Zod.
// A document that fails the check is NOT saved; the reason is logged and stored on the page.
const { z } = require('zod');

const Block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), level: z.number().int().min(1).max(6), text: z.string().min(1) }),
  z.object({ type: z.literal('paragraph'), text: z.string().min(1) }),
  z.object({ type: z.literal('quote'), text: z.string().min(1) }),
  z.object({ type: z.literal('code'), text: z.string().min(1) }),
  z.object({ type: z.literal('list'), ordered: z.boolean(), items: z.array(z.string()).min(1) }),
  z.object({ type: z.literal('table'), headers: z.array(z.string()), rows: z.array(z.array(z.string())).min(1) }),
]);

// Extra rules for the site-specific fields.
const SITE_FIELDS = {
  books: z.object({
    price: z.number().nonnegative(),
    currency: z.literal('GBP'),
    rating: z.number().int().min(1).max(5).optional(),
    inStock: z.number().int().nonnegative().optional(),
    upc: z.string().min(1),
    category: z.string().optional(),
    cover: z.url().optional(),
  }),
  standardebooks: z.object({
    author: z.string().min(1),
    wordCount: z.number().int().positive().optional(),
    cover: z.url().optional(),
  }).loose(),
  onlinebooks: z.object({
    author: z.string().optional(),
  }).loose(),
};

// The minimum every document must have (the database adds the ID and version number).
const DocumentSchema = z.object({
  url: z.url(),
  site: z.string().min(1),
  title: z.string().min(1, 'title is empty').max(1000),
  blocks: z.array(Block).min(1, 'page has no content blocks'),
  fields: z.record(z.string(), z.unknown()),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  crawledAt: z.date(),
});

// Returns { ok: true, doc } or { ok: false, reason: 'title: title is empty' }.
function validateDocument(doc) {
  const result = DocumentSchema.safeParse(doc);
  if (!result.success) return { ok: false, reason: describe(result.error) };
  const fieldsSchema = SITE_FIELDS[doc.site];
  if (fieldsSchema) {
    const fieldsResult = fieldsSchema.safeParse(doc.fields);
    if (!fieldsResult.success) return { ok: false, reason: describe(fieldsResult.error, 'fields.') };
  }
  return { ok: true, doc: result.data };
}

function describe(error, prefix = '') {
  return error.issues.map((i) => `${prefix}${i.path.join('.') || '(document)'}: ${i.message}`).join('; ');
}

module.exports = { validateDocument };
