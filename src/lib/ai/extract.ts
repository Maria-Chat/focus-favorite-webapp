import { generateObject } from 'ai';
import { google } from '@ai-sdk/google';
import { z } from 'zod';
import {
  AgyAuthError,
  AgyQuotaError,
  AgyRateLimitError,
  AgyUnavailableError,
  evaluateQuotaHealth,
  getAgyUsage,
  runAgyStructured,
  QuotaHealth,
} from './agy-cli';
import { getLlmSettings, LlmProvider, LlmSettings } from './settings';

// ---------------------------------------------------------------------------
// Schema & Topics (single source of truth)
// ---------------------------------------------------------------------------

export const TOPICS_LIST = [
  'Tech & AI',
  'Psychology',
  'Marketing & Business',
  'Medical & Health',
  'Finance & Tax',
  'General Knowledge',
  'Movie & Series Review',
  'Entertainment & Comedy',
  'Shopping & Products',
  'Cooking & Recipes',
  'Food & Cafe',
  'Travel & Event',
] as const;

export type TopicName = (typeof TOPICS_LIST)[number];

export const ExtractionResultSchema = z.object({
  topics: z.array(z.enum(TOPICS_LIST)),
  tags: z.array(z.string()),
  places: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
    })
  ),
});

export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;

export const EXTRACTION_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    topics: {
      type: 'array',
      items: {
        type: 'string',
        enum: [...TOPICS_LIST],
      },
      minItems: 1,
      maxItems: 3,
    },
    tags: {
      type: 'array',
      items: { type: 'string' },
    },
    places: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          type: { type: 'string' },
        },
        required: ['name', 'type'],
      },
    },
  },
  required: ['topics', 'tags', 'places'],
};

export function buildExtractionPrompt(title: string, cleanTranscript: string): string {
  return `
Analyze the following content (Title + Caption/Transcript):
"${title} - ${cleanTranscript}"

Extract the following information:
- Topics: You MUST select 1 to 3 relevant topics from this exact list:
  1. "Tech & AI": Technology, AI, coding, software, apps, tech subscriptions, internet packages, AI courses.
  2. "Psychology": Mindset, psychology, relationships.
  3. "Marketing & Business": Online marketing, business, TikTok affiliate/shop.
  4. "Medical & Health": Medical knowledge, doctor advice, health science.
  5. "Finance & Tax": Money, investment, taxes.
  6. "General Knowledge": Other educational content not fitting above.
  7. "Movie & Series Review": Reviews or discussions about films, series, anime.
  8. "Entertainment & Comedy": Funny clips, dancing, general entertainment, video games, mobile games.
  9. "Shopping & Products": Product recommendations, hauls, gadgets, home decor, clothing, cosmetics, supermarket groceries, or DIY items (focus on physical goods, excludes software/food).
  10. "Cooking & Recipes": How to cook, recipes, food preparation.
  11. "Food & Cafe": Restaurant reviews, cafe hopping, street food eating.
  12. "Travel & Event": Tourism, traveling, festivals, exhibitions.
- Tags: 5-7 tags. You MUST include BOTH broad umbrella terms (e.g., 'กาแฟ') AND specific details (e.g., 'กาแฟดริป').
- Places: A strict list of specific places mentioned.

CRITICAL RULES FOR PLACES:
1. ONLY extract the main venues, shops, restaurants, or destinations that are being visited, reviewed, or are the primary subject of the content.
2. DO NOT extract public transit stations (e.g., MRT, BTS) or nearby landmarks that are only mentioned as reference points for directions.
3. DO NOT extract author names, account names, or 'created by' credits as places (e.g., if a video is by "เครปคุณปาล" but reviewing Kanom Jeen, ignore "เครปคุณปาล").
4. DO NOT extract a location just because it is a tagged location in the metadata, IF the actual content has nothing to do with it (e.g., talking about a movie but tagged at a coffee shop).
5. If the content does not clearly focus on a physical place to visit, return an empty array for places.
6. IF the chosen Topics include 'Food & Cafe' or 'Travel & Event', you MUST output at least one place in the 'places' array. If no specific name is mentioned, you MUST output a place with the name "ไม่พบชื่อสถานที่" (Type: "Unknown").
`.trim();
}

// ---------------------------------------------------------------------------
// Shared Circuit Breaker (globalThis so API routes + Inngest share state)
// ---------------------------------------------------------------------------

export const AI_PAUSE_MS = 10 * 60_000;

interface AiCircuitInternalState {
  pausedUntil: number;
  reason: string | null;
}

export interface AiCircuitState {
  paused: boolean;
  pausedUntil: string | null;
  remainingSeconds: number;
  reason: string | null;
}

const globalForCircuit = globalThis as typeof globalThis & {
  __focusAiCircuit?: AiCircuitInternalState;
};

function getCircuitInternal(): AiCircuitInternalState {
  if (!globalForCircuit.__focusAiCircuit) {
    globalForCircuit.__focusAiCircuit = { pausedUntil: 0, reason: null };
  }
  return globalForCircuit.__focusAiCircuit;
}

export function getAiCircuitState(): AiCircuitState {
  const state = getCircuitInternal();
  const remainingMs = state.pausedUntil - Date.now();
  if (remainingMs <= 0) {
    return {
      paused: false,
      pausedUntil: null,
      remainingSeconds: 0,
      reason: null,
    };
  }
  return {
    paused: true,
    pausedUntil: new Date(state.pausedUntil).toISOString(),
    remainingSeconds: Math.ceil(remainingMs / 1000),
    reason: state.reason,
  };
}

export function tripAiCircuit(reason: string, durationMs = AI_PAUSE_MS): void {
  const state = getCircuitInternal();
  state.pausedUntil = Date.now() + durationMs;
  state.reason = reason.replace(/\s+/g, ' ').trim().slice(0, 300);
}

export function clearAiCircuit(): void {
  const state = getCircuitInternal();
  state.pausedUntil = 0;
  state.reason = null;
}

export class AiCircuitPausedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiCircuitPausedError';
  }
}

export function assertAiCircuitReady(): void {
  const state = getAiCircuitState();
  if (state.paused) {
    throw new AiCircuitPausedError(
      `AI paused by circuit breaker (${state.remainingSeconds}s left): ${state.reason || 'quota/auth issue'}`
    );
  }
}

// ---------------------------------------------------------------------------
// Extraction Runner (NO automatic fallback from agy-cli to Gemini API!)
// ---------------------------------------------------------------------------

function normalizeExtractionData(raw: unknown): ExtractionResult {
  const validTopics = new Set<string>(TOPICS_LIST);
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};

  const topics = Array.isArray(obj.topics)
    ? obj.topics
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter((t) => validTopics.has(t))
        .slice(0, 3)
    : [];

  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  const places = Array.isArray(obj.places)
    ? obj.places
        .filter((p) => p && typeof p === 'object')
        .map((p: any) => ({
          name: typeof p.name === 'string' ? p.name.trim() : '',
          type: typeof p.type === 'string' && p.type.trim() ? p.type.trim() : 'Unknown',
        }))
        .filter((p) => p.name.length > 0)
    : [];

  return ExtractionResultSchema.parse({ topics, tags, places });
}

export interface ExtractMetadataInput {
  title: string;
  transcript: string;
  itemId?: string;
  overrideSettings?: Partial<LlmSettings>;
  bypassCircuitBreaker?: boolean;
}

export interface ExtractMetadataOutput {
  object: ExtractionResult;
  provider: LlmProvider;
  model: string;
  durationMs: number;
  conversationId: string | null;
  quota: QuotaHealth | null;
}

export async function extractSavedItemMetadata(
  input: ExtractMetadataInput
): Promise<ExtractMetadataOutput> {
  if (!input.bypassCircuitBreaker) {
    assertAiCircuitReady();
  }

  const base = getLlmSettings();
  const settings: LlmSettings = {
    ...base,
    ...(input.overrideSettings || {}),
  };

  const startedAt = Date.now();
  const prompt = buildExtractionPrompt(input.title || '', input.transcript || '');

  if (settings.provider === 'agy-cli') {
    // Check cached usage BEFORE running a batch item so we never burn quota at 0%
    // or silently fall back to Gemini API.
    let quota: QuotaHealth | null = null;
    try {
      const usage = await getAgyUsage(false);
      quota = evaluateQuotaHealth(usage, settings.agyModel, settings.quotaWarningPercent);
    } catch (err: any) {
      if (err instanceof AgyAuthError || err instanceof AgyUnavailableError || err instanceof AgyQuotaError) {
        tripAiCircuit(err.message);
        throw err;
      }
      // Transient usage read error should not block extraction
      console.warn(`[llm-extract] usage check skipped: ${String(err?.message ?? err).slice(0, 150)}`);
    }

    if (quota && quota.status === 'exhausted') {
      tripAiCircuit(quota.message);
      throw new AgyQuotaError(quota.message);
    }

    try {
      const res = await runAgyStructured<unknown>({
        prompt,
        jsonSchema: EXTRACTION_JSON_SCHEMA,
        model: settings.agyModel,
        timeoutMs: 60_000,
        autoClean: settings.autoCleanConversation,
      });

      const object = normalizeExtractionData(res.data);
      return {
        object,
        provider: 'agy-cli',
        model: settings.agyModel,
        durationMs: Date.now() - startedAt,
        conversationId: res.conversationId,
        quota,
      };
    } catch (err: any) {
      if (
        err instanceof AgyAuthError ||
        err instanceof AgyQuotaError ||
        err instanceof AgyUnavailableError
      ) {
        tripAiCircuit(err.message);
      }
      // IMPORTANT: NEVER fall back to Gemini API automatically!
      throw err;
    }
  }

  // Provider: gemini-api (explicitly selected by user)
  try {
    const { object } = await generateObject({
      maxRetries: 0,
      model: google(settings.geminiModel),
      prompt,
      schema: ExtractionResultSchema,
    });

    return {
      object,
      provider: 'gemini-api',
      model: settings.geminiModel,
      durationMs: Date.now() - startedAt,
      conversationId: null,
      quota: null,
    };
  } catch (err: any) {
    const msg = String(err?.message ?? '').toLowerCase();
    const status = Number(err?.statusCode ?? err?.status ?? 0);
    if (status === 402 || msg.includes('billing') || msg.includes('credit') || msg.includes('prepayment')) {
      tripAiCircuit(`Gemini API quota/billing exhausted (${status || '402'})`);
    }
    throw err;
  }
}

export async function testLlmConnection(override?: Partial<LlmSettings>) {
  const settings = { ...getLlmSettings(), ...(override || {}) };
  const model = settings.provider === 'agy-cli' ? settings.agyModel : settings.geminiModel;
  const startedAt = Date.now();

  try {
    const output = await extractSavedItemMetadata({
      title: 'รีวิวคาเฟ่เปิดใหม่ย่านอารีย์',
      transcript: 'พาไปชิมกาแฟดริปคั่วอ่อนที่ร้าน Nana Coffee Roasters อารีย์ บรรยากาศดีมาก เหมาะกับมานั่งทำงาน',
      itemId: 'llm-test',
      overrideSettings: settings,
      bypassCircuitBreaker: true,
    });
    return {
      ok: true,
      provider: output.provider,
      model: output.model,
      durationMs: output.durationMs,
      result: output.object,
      quota: output.quota,
      error: null as string | null,
    };
  } catch (err: any) {
    return {
      ok: false,
      provider: settings.provider,
      model,
      durationMs: Date.now() - startedAt,
      result: null,
      quota: null,
      error: String(err?.message ?? err),
    };
  }
}

export { AgyAuthError, AgyQuotaError, AgyRateLimitError, AgyUnavailableError };
