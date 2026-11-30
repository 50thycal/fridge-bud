# FridgeBud

A household food app and shared reference for recipes, meal ideas, and flexible meal patterns.

## Shared food source

**[Read the food catalog](data/food/catalog.json)** · **[Format, recovery, and PR workflow](data/food/README.md)**

**Meals V2** is the active household list, with supper and breakfast categories and the preparer recorded for each meal. Ingredient lists distinguish confirmed details from draft suggestions and flag Calvin's pending audit. The original defaults remain available as a separate reference list.

The catalog on `main` is the source of truth for food conversations across ChatGPT sessions with GitHub access. It records recipe ingredients/instructions, food ideas, and meal patterns with provenance and notes. Read it fresh before discussing saved food. Requested food updates go through validated PRs; eligible catalog-only PRs from `50thycal` merge automatically. See [AGENTS.md](AGENTS.md) for session instructions.

The app's **Our food catalog** page (`/food`, linked from Home and Meals) displays this same data. Existing device-specific meals can be exported there and shared in chat for recovery. Custom local meals are drafts until committed; household cloud sync does not include them.

## Development

Next.js 16, React 19, TypeScript, Tailwind, and Upstash Redis (through `@vercel/kv`). Deployed to the Vercel project `fridgebud` and used on our phones. Both phones sync to one household; voice input runs on the phone with no API key.

```bash
npm ci
npm run dev
```

```bash
npm run validate:food
npm test            # food catalog, meal matching, two-phone sync, voice
npx tsc --noEmit
npm run build
npm run lint
```

Household sync needs the Redis credentials (`KV_REST_API_URL`/`KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`), which Vercel provides when the store is connected. Nothing else needs credentials.
