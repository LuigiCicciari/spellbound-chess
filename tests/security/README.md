# Reproducible checks for the review's cheating claims (v1.5.8, 13 Dec 2026)

Both claims from the publish-readiness review were reproduced against the real Edge Function code (run under Node 22
with `--experimental-strip-types`; `Deno.serve`/`Deno.env` stubbed; database calls run as SQL on a LOCAL copy of the
schema, never the live project).

1. **Fake rated win** (`fake_win_game.cjs` builds it): a legal 23-ply game in which the "level 7" side shuffles and is
   mated (12. Qxf7#). `submit-game` accepted it; the player gained +60 rating and best level 7. Controls: an illegal
   move and a wrong result are both refused. Cause: the server checks legality and the ending, not that the engine
   played the stones' moves.
2. **Fake puzzle time**: start today's puzzle, wait 3.2 s, finish with the player moves decoded from the public
   `puzzles.json` (`atob(sol)`, even indices) and `mistakes: 0`. Accepted: solved, 0 mistakes, 3.4 s, rank 1. Cause:
   the answer ships with the game, and slips are reported by the browser.

Run (needs the local Postgres used by the test suites; DB = a copy with the current schema):

    node fake_win_game.cjs                      # prints the PGN
    DB=<local db> node --experimental-strip-types run_edge_function.mjs submit-game <body.json>
    DB=<local db> node --experimental-strip-types run_edge_function.mjs puzzle <start.json|finish.json>

Mitigations are planned for v1.5.9, chosen against these tests.
