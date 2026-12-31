import { NextRequest, NextResponse } from 'next/server';
import { testLlmConnection } from '@/lib/ai/extract';
import { LlmProvider } from '@/lib/ai/settings';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const override: {
      provider?: LlmProvider;
      agyModel?: string;
      geminiModel?: string;
      quotaWarningPercent?: number;
      autoCleanConversation?: boolean;
    } = {};

    if (body?.provider === 'agy-cli' || body?.provider === 'gemini-api') {
      override.provider = body.provider;
    }
    if (typeof body?.agyModel === 'string' && body.agyModel.trim()) {
      override.agyModel = body.agyModel.trim();
    }
    if (typeof body?.geminiModel === 'string' && body.geminiModel.trim()) {
      override.geminiModel = body.geminiModel.trim();
    }
    if (typeof body?.quotaWarningPercent === 'number' && Number.isFinite(body.quotaWarningPercent)) {
      override.quotaWarningPercent = body.quotaWarningPercent;
    }
    if (typeof body?.autoCleanConversation === 'boolean') {
      override.autoCleanConversation = body.autoCleanConversation;
    }

    const result = await testLlmConnection(override);
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        error: String(err?.message ?? err),
      },
      { status: 500 }
    );
  }
}
