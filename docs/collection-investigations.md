# Collection and project history

## Find the original decision

Suppose the map worked offline after a field test, but you’ve forgotten where that decision came from.

1. In **Collection**, pick the week of the test. Follow the project or model breakdown to the sessions behind it. The date and coverage on the snapshot tell you how much history is available.
2. In **Search**, try a phrase like `offline map`. Use literal matching for a distinctive error or filename. Broaden the search to related passages if you remember the idea better than the wording.
3. Open the matching turn. Check the request, the response and the actual tool result. A statement that a test passed is a different kind of evidence from recorded test output.
4. Open **Projects** to follow the same work across agents. Use the biography to pick a chapter, then compare candidate source files and commits. A shared filename or nearby timestamp can suggest a match. Verify it against the diff.
5. Save the reference to your shelf or add a note. Reopen it from the **Reading library**. Inactivity only tells you when the indexed conversation stopped.

## How much history is available?

Collection reports files found, sessions with readable summaries and fields with usable measurements. A retained summary can outlive the source. A saved view shows its own timestamp while a refresh checks for changes. Use **Rescan** in Collection to check for changed files. If a snapshot expires during investigation, reopen the selection before comparing the totals.

The reader seeks to a particular record when an index is available. It can follow a compatible append. A rewritten source can invalidate an old position. Reopen the session to continue. Notes and reasoning are visible only when recorded in readable form. Missing or encrypted content cannot be reconstructed.

### When the original file is gone

On the main branch, enter a few words in Collection. Search reads saved excerpts. **Update index** adds eligible changes. A paused or partial index can miss matches, so check the status before assuming a chat is gone.

- When the source is available, the reader looks for your exact phrase in indexed event previews. Collection can match words across messages. If a short query has no exact match, the reader shows events containing any of its terms and labels them separately. Select a term to narrow the list or choose **Exact phrase only**.
- When the raw file has disappeared or the saved hit can’t be matched to its current version, **Saved excerpts** opens the text kept by the search index. Each speaker group has its own match count. Use the arrows to move between exact matches or individual terms. Expand earlier or later text for more context. The index keeps up to 32,000 characters per side and can omit the middle of long chats.
- If the saved document itself has changed, repeat the search. OpenEval checks the source and index revision before displaying a saved excerpt. Use **Search archived transcripts** to check a separately indexed archive.

Use **Search full text** for a phrase outside the previews. **Search notes** looks for the same phrase in recorded notes, plans and readable reasoning. Both use the existing reader and accept up to 256 characters. If the search pauses partway through a long session, continue from the last section. Encrypted or missing text stays unavailable.

**Back to search results** and browser Back return to your query. OpenEval focuses the last opened match if its indexed revision is still in the list. A replacement file does not inherit the marker. Search terms can appear in your local browser history. Review links before sharing them.

### Optional deeper indexing

Start with the ordinary Collection scan. If you want to search older material, run the indexing commands from your checkout with the same data root as the dashboard.

```sh
npm run mine:atlas
npm run mine:depth
```

The first command indexes history and compatible ledgers. The second builds a deeper index over eligible sessions. Initial indexing can consume substantial time and disk space. A partial index means a search can miss relevant material. Native English similarity ranking uses optional macOS tools and language models. Word matching works without them.

Derived indexes and saved references can contain private information. Protect the full data directory, including any local keys. Keep a backup of original transcripts. For byte-preserving captures, see the [transcript archive guide](transcript-archive.md).

## Local history for agents

Run OpenEval locally, then use a second terminal in the checkout. Set `--port` if you started OpenEval on another port. Each invocation writes a JSON object with the schema `openeval.history.v1`.

```sh
npm run --silent history -- help
npm run --silent history -- saved
npm run --silent history -- summary
npm run --silent history -- projects --query OpenEval
npm run --silent history -- sessions --query OpenEval --limit 5
npm run --silent history -- search --query "offline map" --corpus combined
```

Use the returned project ID or the complete turn reference, including its fragment, in the next commands. Only add `--text` when you need private content.

```sh
npm run --silent history -- project --id "$id" --limit 3
npm run --silent history -- inspect --ref "$ref" --text
```

- **saved** reads the last saved Collection and Museum counts without a scan. A null result means no eligible saved copy exists.
- **sessions** accepts the same query, generation and next offset to continue a result set. Refresh the summary if the generation expires.
- **search** can limit the corpus to archive, live or tail. Check the partial flag before drawing conclusions from missing results. Treat related hits as suggestions.
- **inspect** opens the referenced session or turn. Use the next page for long messages. Even the identifiers and references can be sensitive.

## Reading the film

[What did I actually build?](https://rasputinkaiser.github.io/OpenEval/#film) is the 52-second OpenEval showcase with the Glass mix. The opening figures are a personal snapshot. The footage then switches to a fictional archive. The evaluations illustrate how to check a failure and compare the same attempt after a revision.

| Time | What to look for |
| --- | --- |
| 00:00 | Activity across coding agents and how repeated cache reads affect the total |
| 00:10 | A week with 28 sessions in Collection, followed by Nightjar’s token use in Telemetry |
| 00:16 | Three agents working on the same project in Project Museum |
| 00:19 | A search for `map tiles` and [the field-test note](https://rasputinkaiser.github.io/OpenEval/?week=dec-14&read=notes#explore) |
| 00:25 | Replay and the response explaining why the map stays visible offline |
| 00:31 | A route that advances past the finish and a reference that stops at the fifth point |
| 00:40 | The marble lab and firefly garden from the [playable examples](https://rasputinkaiser.github.io/OpenEval/#playground) |

| Recorded in the personal snapshot | Count |
| --- | ---: |
| Sessions | 6,668 |
| Tool calls | 475,325 |
| Input tokens | 1,945,812,067 |
| Output tokens | 362,551,959 |
| Cache reads | 127,970,127,472 |
| Input + output + repeated cache reads | **130,278,491,498** |

The last row counts repeated access to cached context. Telemetry’s ordinary input-plus-output view for the same figures would show **2,308,364,026** tokens. Neither total establishes billed cost, unique content or a subscription balance.

The Glass soundtrack uses a synthesized performance of measures 1–22 and 35–38 of J. S. Bach’s Prelude in C minor, BWV 847. It draws on the 1866 Breitkopf & Härtel edition edited by Franz Kroll, via [Davide Castellone’s public-domain transcription](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=550).

The [earlier 42-second film](https://github.com/RasputinKaiser/OpenEval/releases/download/v0.3.0/OpenEval-One.mp4), *One damn chat*, uses the same personal snapshot and measures 1–18 and 35–38. Its [release notes](releases/v0.3.0.md) preserve the original credits and checksum.
