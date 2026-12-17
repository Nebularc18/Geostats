-- GC6X6BK requires a find in three countries, excluding the challenge itself.
-- Only repair the old builder's untouched single-rule default.
UPDATE "challenge_checkers"
SET "rules" = '[{
  "type": "COUNTRIES",
  "minimum": 3,
  "findsPerCountry": 1,
  "findsTotal": 3,
  "filters": [{"excludedCacheTypeIds": ["12"]}],
  "filterLabel": "excluding Locationless Cache",
  "excludedGcCodes": [],
  "excludeSelf": true,
  "bookmarkExclusionsUnavailable": true
}]'::jsonb,
    "updated_at" = CURRENT_TIMESTAMP
WHERE upper("gc_code") = 'GC6X6BK'
  AND "rules" = '[{"type":"TOTAL_FINDS","minimum":1000}]'::jsonb;
