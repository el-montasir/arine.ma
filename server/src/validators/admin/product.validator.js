import { z } from 'zod'

export const AVAILABILITY = ['in-stock', 'out-of-stock', 'pre-order']
export const SHIPPING_MODES = ['DEFAULT', 'FREE', 'CUSTOM', 'default', 'free', 'custom']

const productFields = {
  title: z.string().trim().min(1, 'العنوان مطلوب').max(200, 'العنوان طويل جداً'),
  author: z
    .string()
    .trim()
    .max(200, 'اسم المؤلف طويل جداً')
    .nullable()
    .optional()
    .transform((val) => val || ''),
  categoryId: z.number().int().positive('التصنيف غير صحيح'),
  price: z.number().int().min(0, 'السعر غير صحيح').max(1_000_000, 'السعر كبير جداً'),
  costPrice: z
    .number()
    .int()
    .min(0, 'سعر الشراء غير صحيح')
    .max(1_000_000, 'سعر الشراء كبير جداً')
    .nullable()
    .optional(),
  oldPrice: z.number().int().min(0).max(1_000_000).nullable().optional(),
  discount: z.number().int().min(0).max(100).optional(),
  image: z.string().trim().max(500, 'رابط الصورة طويل جداً').nullable().optional(),
  images: z
    .array(
      z.union([
        z.string().trim().min(1),
        z.object({
          url: z.string().trim().min(1),
          // Widths of the WebP variants the server actually generated. Stored so
          // the storefront advertises exactly those and never a 404. Any
          // positive integers are accepted rather than being checked against the
          // known ladder: the generator is authoritative, and a stricter check
          // would silently drop metadata if the ladder ever changes.
          variantWidths: z.array(z.number().int().positive()).optional(),
          sortOrder: z.number().int().optional(),
          isPrimary: z.boolean().optional(),
        }),
      ])
    )
    .optional(),
  availability: z.enum(AVAILABILITY).default('in-stock'),
  description: z
    .string()
    .max(5000, 'الوصف طويل جداً')
    .nullable()
    .optional()
    .transform((val) => (val && val.trim() ? val.trim() : null)),
  rating: z.number().int().min(1).max(5).optional(),
  isNew: z.boolean().optional(),
  isPopular: z.boolean().optional(),
  pages: z.number().int().positive().nullable().optional(),
  publisher: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .optional()
    .transform((val) => (val && val.trim() ? val.trim() : null)),
  year: z.string().trim().max(50).nullable().optional(),
  shippingMode: z
    .string()
    .nullable()
    .optional()
    .transform((val) => {
      if (!val || val === '' || val === 'default' || val === 'DEFAULT') return null
      return val
    })
    .refine(
      (val) => val === null || ['free', 'FREE', 'custom', 'CUSTOM'].includes(val),
      { message: 'وضع التوصيل غير صحيح' }
    ),
  customShipping: z.number().int().min(0).max(10000).nullable().optional(),
}

export const createProductSchema = z.object(productFields)

// No default on availability here: Zod 4 applies defaults inside .partial(),
// which would reset availability on every partial update.
export const updateProductSchema = z
  .object({ ...productFields, availability: z.enum(AVAILABILITY) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'لا توجد بيانات للتعديل' })
