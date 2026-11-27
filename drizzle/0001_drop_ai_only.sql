-- D-161, D-181: `aiOnly` is gone from employments, cases, skill rows and summary
-- paragraphs. Drops it from every stored document, the current ones and the
-- snapshots, and recomputes `sha256` the way the code does (canonical JSON:
-- keys sorted at every level, no spaces; documentHash in canonical-json.ts).
-- Rows without the field are not touched. The code that runs before and after
-- reads either shape: the old one defaults the field, the new one drops it.
CREATE FUNCTION pg_temp.canonical_json(value jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
	CASE jsonb_typeof(value)
	WHEN 'object' THEN
		RETURN '{' || coalesce((
			SELECT string_agg(to_json(entry.key)::text || ':' || pg_temp.canonical_json(entry.value), ',' ORDER BY entry.key COLLATE "C")
			FROM jsonb_each(value) AS entry
		), '') || '}';
	WHEN 'array' THEN
		RETURN '[' || coalesce((
			SELECT string_agg(pg_temp.canonical_json(item.value), ',' ORDER BY item.position)
			FROM jsonb_array_elements(value) WITH ORDINALITY AS item(value, position)
		), '') || ']';
	WHEN 'string' THEN
		RETURN to_json(value #>> '{}')::text;
	ELSE
		RETURN value::text;
	END CASE;
END
$$;
--> statement-breakpoint
CREATE FUNCTION pg_temp.drop_ai_only(document jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
	section text;
BEGIN
	FOREACH section IN ARRAY ARRAY['employments', 'cases', 'skills', 'summary'] LOOP
		IF jsonb_typeof(document -> section) = 'array' THEN
			document := jsonb_set(document, ARRAY[section], coalesce((
				SELECT jsonb_agg(CASE WHEN jsonb_typeof(item.value) = 'object' THEN item.value - 'aiOnly' ELSE item.value END ORDER BY item.position)
				FROM jsonb_array_elements(document -> section) WITH ORDINALITY AS item(value, position)
			), '[]'::jsonb));
		END IF;
	END LOOP;
	RETURN document;
END
$$;
--> statement-breakpoint
UPDATE "profiles"
SET "document" = pg_temp.drop_ai_only("document"),
	"sha256" = encode(sha256(convert_to(pg_temp.canonical_json(pg_temp.drop_ai_only("document")), 'UTF8')), 'hex')
WHERE "document" <> pg_temp.drop_ai_only("document");
--> statement-breakpoint
UPDATE "profile_snapshots"
SET "document" = pg_temp.drop_ai_only("document"),
	"sha256" = encode(sha256(convert_to(pg_temp.canonical_json(pg_temp.drop_ai_only("document")), 'UTF8')), 'hex')
WHERE "document" <> pg_temp.drop_ai_only("document");
--> statement-breakpoint
DROP FUNCTION pg_temp.drop_ai_only(jsonb);
--> statement-breakpoint
DROP FUNCTION pg_temp.canonical_json(jsonb);
