# Cartes — French vocabulary flashcards

A static flashcard app for the ~2,000 words that carry most of everyday French.
No build step, no dependencies, no server. Open `index.html` and it runs.

```
python3 -m http.server 8000     # or just open index.html directly
```

## What it does

- **Study** — spaced repetition over the deck. Reveal, then grade Again / Hard /
  Good / Easy. Filter by frequency band, part of speech, or due cards only.
  Works in both directions. Keyboard: `space` to reveal and to mark Good,
  `1`–`4` to grade, `s` to hear the word.
- **Quiz** — four-option multiple choice. Distractors are drawn from the same
  part of speech, so the answer isn't given away by shape.
- **Browse** — the full deck, searchable in either language. Click a French word
  to hear it.
- **Stats** — coverage by frequency band, plus export and reset.

Pronunciation uses the browser's built-in `speechSynthesis`. Quality depends on
which French voices the operating system has installed; some have none.

## Progress and privacy

Scheduling state lives in `localStorage` under `cartes.progress.v1`. It never
leaves the browser, which also means it does not follow you between devices and
disappears if you clear site data. Export from the Stats tab if you care about it.

The scheduler is a deliberately small SM-2 variant — ease factor, growing
intervals, lapses reset to zero. It is not Anki and does not try to be.

## The word list

`data/words-01.json` … `words-08.json` hold the source entries. `rank.py` scores
them against a frequency corpus and writes `data/frequency.json`; `build.py`
merges the batches, drops duplicates, folds distinct senses of a headword onto
one card, and writes the ordered `data/words.js`.

```
python3 rank.py     # fetches the corpora, writes data/frequency.json
python3 build.py    # writes data/words.js
```

`build.py` alone is enough to rebuild the deck — `frequency.json` is committed,
so the ranking is reproducible without network access. Without it the deck falls
back to authoring order.

Each source entry is `[french, english, part-of-speech, gender]`. Nouns carry
`m` or `f`; the app renders the article, with elision before a vowel.

### How the ranking works

Frequencies come from **OpenSubtitles 2018 French** (via hermitdave/FrequencyWords,
~835k word forms), lemmatised with michmech/lemmatization-lists. Subtitles are the
right corpus here: the deck is aimed at everyday spoken French, not newspaper prose.

The deck is written in lemmas (`être`, `chien`) while the corpus counts word forms
(`est`, `suis`, `chiens`), so forms are folded onto their lemmas and summed —
otherwise `être` would rank below `chien`.

That folding is only applied to open-class words. Two failures forced the split:
the dictionary lists `tu` as the past participle of *taire*, which folded 4.4m
pronouns onto a rare verb, and treats `mais` as a plural of `mai`, which put the
month of May in the top 25. Both are defensible lexicography and useless here.
Closed-class headwords — pronouns, determiners, prepositions, conjunctions — are
therefore scored on their raw surface count, which is what they actually are.

### What the ranks are worth

1,892 of the 2,064 entries get an exact lemma hit. The other 172 are multi-word
entries, and a unigram corpus cannot count phrases. They are scored on their
rarest content word — a ceiling, not a measurement — then discounted by a flat
factor to keep them from sitting tied to the word that caps them. Those ranks are
estimates and the app marks them `≈`.

Glosses are the common sense of a word, not its full range: `temps` is
"time / weather" and stops there.

To add or correct words, edit the JSON batches, then re-run `rank.py` and `build.py`.
