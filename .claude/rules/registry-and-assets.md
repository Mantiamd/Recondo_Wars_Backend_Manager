---
paths:
  - "src/shared/rw2/contract.ts"
  - "src/shared/rw2/registry.ts"
  - "src/shared/rw2/registrySource.ts"
  - "src/shared/rw2/registry.json"
  - "src/shared/assets/**"
  - "src/renderer/AssetEditor.tsx"
  - "src/renderer/screens/Registry.tsx"
  - "src/renderer/screens/EnemyAssets.tsx"
  - "tests/registry.test.ts"
  - "tests/assets.test.ts"
---

# The registry and the enemy’s assets

- `src/shared/rw2/registry.json` — the registry: every RW_2 instruction type and settings section with each setting's type, default, allowed values and the mod's own label and help text. It is generated, never edited by hand: `registrySource.ts` reads the mod's source (read-only), `npm run registry` rebuilds the file, and `npm test` fails while the mod and the file differ. `contract.ts` takes its lists from it; `Registry.tsx` is the Module Registry screen.
- `src/shared/assets/` — faction assets: `roles.json` groups the mod's ~100 classname settings into roles (riflemen, trucks, mortars, ...) and lists the ones that do not depend on the faction; one JSON file per faction (`vc.json`, `nva.json`; "draft" until the user confirms it) holds the classnames per role, the faction's force tiers and the systems it never uses. Keep this as data. A test fails when the mod gains a classname setting that has no role. `roles.json` `excluded` lists RW_2 systems the backend never uses (the Radio and Smarter AA modules): they are left out of the wizard and Enemy Assets, never drafted, and refused by the mission check; their classname settings need no role. `campaign.ts` there is a campaign's own copy of its enemy's assets (variant chosen, systems switched off, classnames), stored in the campaign file's `faction_assets` table; `AssetEditor.tsx` edits it, as the Enemy assets step of the Campaign Creation Wizard and as the Enemy Assets screen.
