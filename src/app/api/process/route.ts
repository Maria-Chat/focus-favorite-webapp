import { NextRequest, NextResponse } from 'next/server';
import {
  AgyAuthError,
  AgyQuotaError,
  AgyRateLimitError,
  AgyUnavailableError,
  AiCircuitPausedError,
  extractSavedItemMetadata,
} from '@/lib/ai/extract';

export const dynamic = 'force-dynamic';

async function geocodeLocation(name: string) {
  // Using OpenStreetMap Nominatim API for free Geocoding (no API key required)
  // Note: Nominatim requires a User-Agent header
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(name + ' Thailand')}&format=json&limit=1`,
      {
        headers: {
          'User-Agent': 'FocusFavoriteApp/1.0',
        },
      }
    );
    const data = await res.json();
    if (data && data.length > 0) {
      return {
        lat: parseFloat(data[0].lat),
        lng: parseFloat(data[0].lon),
        formatted_address: data[0].display_name,
      };
    }
  } catch (err) {
    console.error(`Geocoding failed for ${name}:`, err);
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const { title, caption, platform } = await req.json();

    if (!title && !caption) {
      return NextResponse.json({ error: 'Missing title or caption' }, { status: 400 });
    }

    const transcript = `Platform: ${platform || 'unknown'}\n${caption || ''}`.trim();

    const extracted = await extractSavedItemMetadata({
      title: title || '',
      transcript,
      itemId: 'api-process',
    });

    // Geocode extracted locations (never geocode placeholder names!)
    const enrichedLocations = await Promise.all(
      (extracted.object.places || []).map(async (loc) => {
        const nameTrimmed = (loc.name || '').trim();
        if (
          !nameTrimmed ||
          nameTrimmed === 'ไม่พบชื่อสถานที่' ||
          loc.type === 'Unknown' ||
          nameTrimmed.toLowerCase() === 'unknown'
        ) {
          return {
            name: 'ไม่พบชื่อสถานที่',
            type: 'Unknown',
            lat: null,
            lng: null,
            place_id: 'failed_geocoding',
          };
        }

        const coords = await geocodeLocation(nameTrimmed);
        if (!coords) {
          return {
            ...loc,
            lat: null,
            lng: null,
            place_id: 'failed_geocoding',
          };
        }
        return {
          ...loc,
          ...coords,
        };
      })
    );

    return NextResponse.json({
      normalized_category: extracted.object.topics?.[0] || 'General Content',
      topics: extracted.object.topics,
      tags: extracted.object.tags,
      extracted_locations: enrichedLocations,
      provider: extracted.provider,
      model: extracted.model,
      durationMs: extracted.durationMs,
    });
  } catch (error: any) {
    console.error('AI Processing Error:', error);
    const message = error?.message || 'Processing failed';
    if (error instanceof AgyAuthError) {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    if (error instanceof AgyQuotaError || error instanceof AgyRateLimitError) {
      return NextResponse.json({ error: message }, { status: 429 });
    }
    if (error instanceof AiCircuitPausedError || error instanceof AgyUnavailableError) {
      return NextResponse.json({ error: message }, { status: 503 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
