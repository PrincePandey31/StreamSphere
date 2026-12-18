#!/bin/sh
set -eu
# Run inside the temporary tools container, never against the application database.
TEST_DATABASE_URL="$(node -e 'const u=new URL(process.env.DATABASE_URL);u.pathname="/streamsphere_test";console.log(u.href)')"
export TEST_DATABASE_URL
export DATABASE_URL="$TEST_DATABASE_URL"
export NODE_ENV=test
npm run lint
npm run typecheck
npm test
npm run db:migrate
npm run test:db
(cd services/media-engine && /opt/media-venv/bin/python -m pytest -q)
node scripts/check-api-docs.mjs
