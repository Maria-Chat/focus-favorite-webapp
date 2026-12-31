import { NextRequest, NextResponse } from 'next/server';
import {
  checkAgyLogin,
  evaluateQuotaHealth,
  findAgyBinary,
  getAgyUsage,
  QuotaHealth,
} from '@/lib/ai/agy-cli';
import { clearAiCircuit, getAiCircuitState } from '@/lib/ai/extract';
import { getLlmSettings, LlmProvider, saveLlmSettings } from '@/lib/ai/settings';

export const dynamic = 'force-dynamic';

async function buildSettingsPayload(forceRefresh = false) {
  const settings = getLlmSettings();
  const installed = Boolean(findAgyBinary());
  const login = await checkAgyLogin(forceRefresh);

  let quota: QuotaHealth = evaluateQuotaHealth(null, settings.agyModel, settings.quotaWarningPercent);
  let usageError: string | null = null;
  if (installed && login.signedIn) {
    try {
      const usage = await getAgyUsage(forceRefresh);
      quota = evaluateQuotaHealth(usage, settings.agyModel, settings.quotaWarningPercent);
    } catch (err: any) {
      usageError = String(err?.message ?? err).slice(0, 200);
    }
  }

  return {
    settings,
    agy: {
      installed,
      login,
      quota,
      usageError,
      circuit: getAiCircuitState(),
    },
    embedding: {
      provider: 'gemini-api',
      model: 'gemini-embedding-2',
      dimensions: 768,
      configured: Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY),
    },
    policy: {
      autoFallbackToGeminiApi: false,
    },
  };
}

export async function GET(req: NextRequest) {
  try {
    const refresh = req.nextUrl.searchParams.get('refresh') === '1';
    const payload = await buildSettingsPayload(refresh);
    return NextResponse.json(payload);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load LLM settings' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    if (body?.clearCircuit === true) {
      clearAiCircuit();
    }

    const patch: {
      provider?: LlmProvider;
      agyModel?: string;
      geminiModel?: string;
      quotaWarningPercent?: number;
      autoCleanConversation?: boolean;
    } = {};

    if (body?.provider !== undefined) {
      if (body.provider !== 'agy-cli' && body.provider !== 'gemini-api') {
        return NextResponse.json({ error: 'Invalid provider value' }, { status: 400 });
      }
      patch.provider = body.provider;
    }

    if (body?.agyModel !== undefined) {
      if (typeof body.agyModel !== 'string' || !body.agyModel.trim()) {
        return NextResponse.json({ error: 'Invalid agyModel value' }, { status: 400 });
      }
      patch.agyModel = body.agyModel.trim();
    }

    if (body?.geminiModel !== undefined) {
      if (typeof body.geminiModel !== 'string' || !body.geminiModel.trim()) {
        return NextResponse.json({ error: 'Invalid geminiModel value' }, { status: 400 });
      }
      patch.geminiModel = body.geminiModel.trim();
    }

    if (body?.quotaWarningPercent !== undefined) {
      const n = Number(body.quotaWarningPercent);
      if (!Number.isFinite(n) || n < 5 || n > 80) {
        return NextResponse.json({ error: 'quotaWarningPercent must be between 5 and 80' }, { status: 400 });
      }
      patch.quotaWarningPercent = Math.round(n);
    }

    if (body?.autoCleanConversation !== undefined) {
      patch.autoCleanConversation = Boolean(body.autoCleanConversation);
    }

    if (Object.keys(patch).length > 0) {
      saveLlmSettings(patch);
    }

    const payload = await buildSettingsPayload(false);
    return NextResponse.json(payload);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save LLM settings' }, { status: 500 });
  }
}
