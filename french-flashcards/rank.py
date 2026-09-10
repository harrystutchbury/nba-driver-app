#!/usr/bin/env python3
"""Rank the deck by OpenSubtitles frequency and write data/frequency.json.

The deck is written in lemmas ("être", "chien") while the OpenSubtitles counts
are word forms ("est", "suis", "chiens"), so a direct lookup would rank "être"
below "chien". Forms are folded onto their lemmas and the counts summed.

That folding is only safe for open-class words. The lemma dictionary collapses
je/elle/lui onto "il" and derives "dans" from a non-existent lemma "dan" --
harmless for a search engine, wrong for a deck where each pronoun is its own
card. So closed-class headwords are scored on their raw surface count instead,
which is what they actually are.

Sources (fetched at run time, cached in .corpus-cache/, not vendored):
  counts  hermitdave/FrequencyWords -- OpenSubtitles 2018 French unigrams
  lemmas  michmech/lemmatization-lists -- French form->lemma pairs

Run:  python3 rank.py && python3 build.py
"""
import collections, json, os, re, sys, urllib.request

from build import load_entries

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".corpus-cache")

COUNTS_URL = ("https://raw.githubusercontent.com/hermitdave/FrequencyWords/"
              "master/content/2018/fr/fr_full.txt")
LEMMA_URL = ("https://raw.githubusercontent.com/michmech/lemmatization-lists/"
             "master/lemmatization-fr.txt")

OPEN_CLASS = {"n", "v", "adj", "adv"}

PHRASE_DISCOUNT = 0.25

# In a multi-word entry these carry no weight; the phrase is scored on the rest.
FUNCTION_WORDS = {
    "de", "du", "des", "le", "la", "les", "l", "un", "une", "à", "a", "au",
    "aux", "en", "y", "se", "s", "ne", "pas", "d", "que", "qu", "et", "ou",
    "il", "elle", "on", "ce", "c", "n", "me", "te", "je", "vous", "tu", "nous",
    "son", "sa", "ses",
}


def fetch(url, name):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        sys.stderr.write("downloading %s ...\n" % name)
        with urllib.request.urlopen(url, timeout=120) as r, open(path, "wb") as f:
            f.write(r.read())
    return path


def load_lemmas(path):
    """form -> {lemma}, plus the set of headwords that are lemmas themselves."""
    form_to_lemmas = collections.defaultdict(set)
    lemmas = set()
    with open(path, encoding="utf-8-sig") as f:
        for line in f:
            parts = line.rstrip("\r\n").split("\t")
            if len(parts) != 2:
                continue
            lemma, form = parts[0].strip().lower(), parts[1].strip().lower()
            if lemma and form:
                form_to_lemmas[form].add(lemma)
                lemmas.add(lemma)
    return form_to_lemmas, lemmas


def load_counts(path):
    counts = {}
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            parts = line.split()
            if len(parts) == 2 and parts[1].isdigit():
                counts[parts[0].lower()] = int(parts[1])
    return counts


def fold(counts, form_to_lemmas, lemmas, protected):
    """Sum every inflected form's count onto its lemma.

    `protected` holds forms that are themselves closed-class headwords in the
    deck. The dictionary is technically right that "tu" is the past participle
    of "taire" and that "mais" could be a plural of "mai", but folding 4.4m
    pronouns onto a verb and 1.6m conjunctions onto a month is nonsense. Such a
    word is taken to be itself.
    """
    freq = collections.Counter()
    for form, n in counts.items():
        if form in protected:
            freq[form] += n
            continue
        targets = set(form_to_lemmas.get(form, ()))
        if form in lemmas or not targets:
            targets.add(form)      # a base form, or a word the dictionary misses
        for t in targets:
            freq[t] += n
    return freq


def tokens(phrase):
    return [t for t in re.split(r"[\s'’-]+", phrase.lower()) if t]


def score_word(word, pos, folded, raw):
    """(count, exact) for a single token."""
    if pos in OPEN_CLASS:
        # Folded is right for inflected words; raw catches plural-only
        # headwords ("yeux", "vacances") the dictionary maps elsewhere.
        n = max(folded.get(word, 0), raw.get(word, 0))
        return n, word in folded or word in raw
    n = raw.get(word, 0)
    if n:
        return n, True
    return folded.get(word, 0), False


def score(entry, folded, raw):
    parts = tokens(entry["fr"])
    if len(parts) == 1:
        return score_word(parts[0], entry["pos"], folded, raw)

    content = [p for p in parts if p not in FUNCTION_WORDS] or parts
    scores = [score_word(p, entry["pos"], folded, raw)[0] for p in content]
    if not all(scores):
        return 0, False
    # A unigram corpus cannot count phrases. The rarest content word is a
    # ceiling, not an estimate: "besoin" is far commoner than "avoir besoin
    # de". PHRASE_DISCOUNT drops them into a plausible band instead of leaving
    # each phrase tied to the word that caps it. It is a heuristic, which is
    # why these entries are flagged inexact and their ranks marked in the UI.
    return int(min(scores) * PHRASE_DISCOUNT), False


def main():
    entries = load_entries()
    protected = {e["fr"].lower() for e in entries
                 if e["pos"] not in OPEN_CLASS and " " not in e["fr"]}

    form_to_lemmas, lemmas = load_lemmas(fetch(LEMMA_URL, "lemmatization-fr.txt"))
    raw = load_counts(fetch(COUNTS_URL, "fr_full.txt"))
    folded = fold(raw, form_to_lemmas, lemmas, protected)
    sys.stderr.write("%d forms -> %d lemmas\n" % (len(raw), len(folded)))

    table = {}
    for e in entries:
        n, exact = score(e, folded, raw)
        table[e["fr"]] = {"count": n, "exact": exact}

    with open(os.path.join(HERE, "data", "frequency.json"), "w", encoding="utf-8") as f:
        json.dump(table, f, ensure_ascii=False, indent=0, sort_keys=True)

    hit = sum(1 for v in table.values() if v["count"])
    exact = sum(1 for v in table.values() if v["exact"])
    print("%d headwords: %d scored (%d exact), %d unmatched"
          % (len(table), hit, exact, len(table) - hit))
    top = sorted(table.items(), key=lambda kv: -kv[1]["count"])
    print("top 30:", ", ".join(k for k, _ in top[:30]))
    print("unmatched:", ", ".join(k for k, v in table.items() if not v["count"]))


if __name__ == "__main__":
    main()
