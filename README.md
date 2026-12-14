# aka-lozi-business-hub

Monorepo for the Aka-Lozi Business Hub platform.

## Structure

```text
aka-lozi-business-hub/
├── apps/
│   ├── api/                 # Next.js backend
│   └── mobile/              # Expo mobile app (later)
├── supabase/
│   └── migrations/          # Database migrations
├── packages/
│   └── database/            # Shared database client & types
└── README.md
```

## Getting Started

1. Install dependencies from the repository root:
   ```bash
   npm install
   ```
2. Run the Next.js API backend:
   ```bash
   npm run dev --workspace=@aka-lozi/api
   ```
