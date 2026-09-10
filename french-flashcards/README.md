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

`data/words-01.json` … `words-08.json` hold the source entries; `build.py` merges
them, drops duplicates, folds distinct senses of the same headword onto one card,
and writes `data/words.js`.

```
python3 build.py
```

Each entry is `[french, english, part-of-speech, gender]`. Nouns carry `m` or `f`;
the app renders the article, with elision before a vowel.

Two honest caveats. First, this is a hand-curated core-vocabulary list, not a
corpus frequency ranking: the ordering is roughly frequency-descending for the
first few hundred words and thematic after that, so the `#rank` on a card is a
rough guide rather than a measured position. Second, glosses are the common
sense of a word, not its full range — `temps` is "time / weather" and stops there.

To add or correct words, edit the JSON batches and re-run `build.py`.
