import { createClient, type VercelKV } from '@vercel/kv';
import { NextRequest, NextResponse } from 'next/server';
import { HouseholdState } from '@/lib/types';
import { HouseholdStore, isHouseholdState, isValidHouseholdCode, saveMerged } from '@/lib/sync-server';

const KV_PREFIX = 'household:';
const stateKey = (code: string) => `${KV_PREFIX}${code}`;
const revKey = (code: string) => `${KV_PREFIX}${code}:rev`;

// Writes the state only if the revision is unchanged since it was read.
const COMPARE_AND_SET = `
local current = redis.call('GET', KEYS[2])
if (current or '0') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
return 1
`;

class StorageNotConfigured extends Error {}

let client: VercelKV | null = null;

// Accept both the legacy Vercel KV names and Upstash's own names, whichever
// the Vercel Marketplace integration created.
function getKv(): VercelKV {
  if (client) return client;
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new StorageNotConfigured('Household sync storage is not configured');
  client = createClient({ url, token });
  return client;
}

function kvStore(kv: VercelKV): HouseholdStore {
  return {
    async read(code) {
      const [state, rev] = await kv.mget<[HouseholdState | null, number | string | null]>(stateKey(code), revKey(code));
      return { state: state ?? null, rev: Number(rev ?? 0) || 0 };
    },
    async compareAndSet(code, expectedRev, state) {
      const result = await kv.eval(
        COMPARE_AND_SET,
        [stateKey(code), revKey(code)],
        [String(expectedRev), JSON.stringify(state), String(state.rev)]
      );
      return Number(result) === 1;
    },
  };
}

function errorResponse(error: unknown, fallback: string) {
  if (error instanceof StorageNotConfigured) {
    return NextResponse.json({ error: error.message }, { status: 503 });
  }
  console.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

// GET - Fetch state by household code.
// ?timestamp=true returns only lastUpdated and rev, for cheap polling.
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get('code');
  const timestampOnly = searchParams.get('timestamp') === 'true';

  if (!isValidHouseholdCode(code)) {
    return NextResponse.json({ error: 'Household code is required' }, { status: 400 });
  }

  try {
    const { state, rev } = await kvStore(getKv()).read(code);
    if (!state) {
      return NextResponse.json({ error: 'Household not found', exists: false }, { status: 404 });
    }
    if (timestampOnly) {
      return NextResponse.json({ lastUpdated: state.lastUpdated, rev, exists: true });
    }
    return NextResponse.json({ state: { ...state, rev }, exists: true });
  } catch (error) {
    return errorResponse(error, 'Failed to fetch household data');
  }
}

// POST - Merge this phone's state into the household and return the result.
// Never overwrites changes made on another phone.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { code, state } = body as { code: unknown; state: unknown };

    if (!isValidHouseholdCode(code)) {
      return NextResponse.json({ error: 'Household code is required' }, { status: 400 });
    }
    if (!isHouseholdState(state)) {
      return NextResponse.json({ error: 'State is required' }, { status: 400 });
    }

    const merged = await saveMerged(kvStore(getKv()), code, state);
    return NextResponse.json({ success: true, state: merged, rev: merged.rev, lastUpdated: merged.lastUpdated });
  } catch (error) {
    return errorResponse(error, 'Failed to save household data');
  }
}

// DELETE - Remove household (for cleanup/reset)
export async function DELETE(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');

  if (!isValidHouseholdCode(code)) {
    return NextResponse.json({ error: 'Household code is required' }, { status: 400 });
  }

  try {
    await getKv().del(stateKey(code), revKey(code));
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error, 'Failed to delete household data');
  }
}
