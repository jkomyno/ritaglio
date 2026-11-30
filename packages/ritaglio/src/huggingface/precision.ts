export const safetensorsDtypeSchema = {
  type: 'string',
  enum: [
    'F64',
    'F32',
    'C64',
    'F16',
    'F8_E4M3',
    'F8_E4M3FNUZ',
    'F8_E5M2',
    'F8_E5M2FNUZ',
    'F8_E8M0',
    'E8M0',
    'F6_E3M2',
    'F6_E2M3',
    'F4',
    'FP4',
    'BF16',
    'I64',
    'U64',
    'I32',
    'U32',
    'I16',
    'I8',
    'U16',
    'U8',
    'UE8',
    'BOOL',
  ],
} as const

export type SafetensorsDtype = (typeof safetensorsDtypeSchema.enum)[number]

const safetensorsDtypes = new Set<string>(safetensorsDtypeSchema.enum)

/** Matches labels exactly, so `bf16` is not a dtype. */
export function isSafetensorsDtype(value: unknown): value is SafetensorsDtype {
  return typeof value === 'string' && safetensorsDtypes.has(value)
}

export const ggufFileEncodingSchema = {
  type: 'string',
  enum: [
    'F32',
    'F16',
    'Q4_0',
    'Q4_1',
    'Q4_1_SOME_F16',
    'Q4_2',
    'Q4_3',
    'Q8_0',
    'Q5_0',
    'Q5_1',
    'Q2_K',
    'Q3_K_S',
    'Q3_K_M',
    'Q3_K_L',
    'Q4_K_S',
    'Q4_K_M',
    'Q5_K_S',
    'Q5_K_M',
    'Q6_K',
    'IQ2_XXS',
    'IQ2_XS',
    'Q2_K_S',
    'IQ3_XS',
    'IQ3_XXS',
    'IQ1_S',
    'IQ4_NL',
    'IQ3_S',
    'IQ3_M',
    'IQ2_S',
    'IQ2_M',
    'IQ4_XS',
    'IQ1_M',
    'BF16',
    'Q4_0_4_4',
    'Q4_0_4_8',
    'Q4_0_8_8',
    'TQ1_0',
    'TQ2_0',
    'MXFP4_MOE',
    'NVFP4',
    'Q1_0',
    'Q2_0',
    'F8_E4M3',
    'Q2_K_XL',
    'Q3_K_XL',
    'Q4_K_XL',
    'Q5_K_XL',
    'Q6_K_XL',
    'Q8_K_XL',
  ],
} as const

export type GgufFileEncoding = (typeof ggufFileEncodingSchema.enum)[number]

const ggufFileEncodings = new Set<string>(ggufFileEncodingSchema.enum)

/** Matches labels exactly, so `q4_k_m` is not an encoding. */
export function isGgufFileEncoding(value: unknown): value is GgufFileEncoding {
  return typeof value === 'string' && ggufFileEncodings.has(value)
}

export function ggufFilenamePrecision(filename: string): { quantization?: string; encoding?: GgufFileEncoding } {
  // Publishers can include source precision before the final encoding, or append shard and RAM sizes.
  const labels = filename.matchAll(
    /(?:^|[-._\s])((?:UD-)?(?:[IT]?Q\d+|B?FP?\d+|(?:MX|NV)FP\d+)(?:_[A-Z0-9]+)*)(?=[-.\s]|$)/gi,
  )

  let quantization: string | undefined

  for (const match of labels) {
    quantization = match[1]
  }

  if (!quantization) {
    return {}
  }

  const canonical = quantization
    .toUpperCase()
    .replace(/^UD-/, '')
    .replace(/^FP(16|32)$/, 'F$1')

  return { quantization, encoding: isGgufFileEncoding(canonical) ? canonical : undefined }
}
