import { NextRequest, NextResponse } from 'next/server';
import { findAgyBinary, listAgyModels } from '@/lib/ai/agy-cli';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const installed = Boolean(findAgyBinary());
  if (!installed) {
    return NextResponse.json({
      installed: false,
      models: [],
      error: 'ไม่พบคำสั่ง agy CLI บนเครื่องนี้',
    });
  }

  try {
    const refresh = req.nextUrl.searchParams.get('refresh') === '1';
    const models = await listAgyModels(refresh);
    return NextResponse.json({
      installed: true,
      models,
      error: null,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        installed: true,
        models: [],
        error: String(err?.message ?? err),
      },
      { status: 500 }
    );
  }
}
