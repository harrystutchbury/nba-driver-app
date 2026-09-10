/* Cartes — French vocabulary flashcards. Vanilla JS, no build step. */
(function () {
  "use strict";

  var WORDS = window.FRENCH_WORDS || [];
  var STORE_KEY = "cartes.progress.v1";
  var PREFS_KEY = "cartes.prefs.v1";
  var DAY = 86400000;

  var POS_LABEL = {
    n: "noun", v: "verb", adj: "adjective", adv: "adverb", prep: "preposition",
    conj: "conjunction", pron: "pronoun", det: "determiner", num: "number",
    interj: "interjection", phr: "phrase"
  };

  var $ = function (id) { return document.getElementById(id); };

  /* ------------------------------------------------------------ storage */

  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* private browsing, quota — progress just won't persist */
    }
  }

  var progress = load(STORE_KEY, {});
  var prefs = load(PREFS_KEY, {});

  function persist() { save(STORE_KEY, progress); }

  /* --------------------------------------------------------- scheduling */

  // Deliberately simple SM-2 variant: enough to space reviews sensibly
  // without pretending to be Anki.
  function grade(word, g) {
    var rec = progress[word.fr] || { ease: 2.5, interval: 0, reps: 0, lapses: 0, due: 0 };
    if (g === 0) {
      rec.ease = Math.max(1.3, rec.ease - 0.2);
      rec.interval = 0;
      rec.lapses += 1;
      rec.due = Date.now();
    } else if (g === 1) {
      rec.ease = Math.max(1.3, rec.ease - 0.15);
      rec.interval = rec.interval ? Math.max(1, rec.interval * 1.2) : 1;
      rec.due = Date.now() + rec.interval * DAY;
    } else if (g === 2) {
      rec.interval = rec.interval ? rec.interval * rec.ease : 1;
      rec.due = Date.now() + rec.interval * DAY;
    } else {
      rec.ease = Math.min(3.0, rec.ease + 0.15);
      rec.interval = rec.interval ? rec.interval * rec.ease * 1.3 : 3;
      rec.due = Date.now() + rec.interval * DAY;
    }
    rec.reps += 1;
    progress[word.fr] = rec;
    persist();
    return rec;
  }

  function status(word) {
    var rec = progress[word.fr];
    if (!rec || !rec.reps) return "new";
    if (rec.interval >= 21) return "known";
    if (rec.due <= Date.now()) return "due";
    return "learning";
  }

  /* ------------------------------------------------------------ helpers */

  function shuffle(list) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    }
    return list;
  }

  function parseRange(value) {
    var parts = value.split("-");
    return { from: parseInt(parts[0], 10), to: parseInt(parts[1], 10) };
  }

  function filtered(rangeValue, pos, dueOnly) {
    var r = parseRange(rangeValue);
    var now = Date.now();
    return WORDS.filter(function (w) {
      if (w.rank <= r.from || w.rank > r.to) return false;
      if (pos && w.pos !== pos) return false;
      if (dueOnly) {
        var rec = progress[w.fr];
        if (rec && rec.reps && rec.due > now) return false;
      }
      return true;
    });
  }

  function article(word) {
    if (word.pos !== "n" || !word.gender) return "";
    // Elision before a vowel; the handful of aspirate-h words are rare enough
    // in a 2000-word deck to leave as an accepted rough edge.
    if (/^[aeiouâàéèêëîïôöùûü]/i.test(word.fr)) return "l'";
    return word.gender === "f" ? "la" : "le";
  }

  function speak(text) {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    var utter = new SpeechSynthesisUtterance(text);
    utter.lang = "fr-FR";
    utter.rate = 0.9;
    window.speechSynthesis.speak(utter);
  }

  /* -------------------------------------------------------------- study */

  var queue = [];
  var current = null;
  var revealed = false;
  var reviewed = 0;

  function buildQueue() {
    var pool = filtered($("range").value, $("pos").value, $("dueOnly").checked);
    // New words in frequency order first, then anything already due.
    var fresh = [], due = [];
    pool.forEach(function (w) {
      (status(w) === "new" ? fresh : due).push(w);
    });
    queue = shuffle(due).concat(fresh);
    reviewed = 0;
    nextCard();
  }

  function nextCard() {
    current = queue.shift() || null;
    revealed = false;
    renderCard();
  }

  function renderCard() {
    var prompt = $("cardPrompt"), answer = $("cardAnswer");

    if (!current) {
      $("cardRank").textContent = "";
      $("cardPos").textContent = "";
      prompt.textContent = "Deck finished";
      answer.hidden = true;
      $("revealRow").hidden = true;
      $("gradeRow").hidden = true;
      $("queueInfo").textContent = reviewed + " cards reviewed. Change the filters to keep going.";
      return;
    }

    var toFrench = $("direction").value === "en-fr";
    var art = article(current);
    var french = art ? art + (art === "l'" ? "" : " ") + current.fr : current.fr;

    $("cardRank").textContent = "#" + current.rank + (current.approx ? " ≈" : "");
    $("cardPos").textContent = POS_LABEL[current.pos] || "";
    prompt.textContent = toFrench ? current.en : french;
    answer.textContent = toFrench ? french : current.en;
    answer.hidden = !revealed;
    $("revealRow").hidden = revealed;
    $("gradeRow").hidden = !revealed;
    $("queueInfo").textContent = queue.length + " left in this session · " + reviewed + " reviewed";
  }

  function reveal() {
    if (!current || revealed) return;
    revealed = true;
    renderCard();
  }

  function applyGrade(g) {
    if (!current || !revealed) return;
    grade(current, g);
    reviewed += 1;
    if (g === 0) queue.splice(Math.min(5, queue.length), 0, current);
    nextCard();
  }

  /* --------------------------------------------------------------- quiz */

  var quizPool = [], quizWord = null, quizAsked = 0, quizRight = 0, quizLocked = false;

  function buildQuiz() {
    quizPool = shuffle(filtered($("quizRange").value, "", false).slice());
    quizAsked = 0;
    quizRight = 0;
    nextQuestion();
  }

  function nextQuestion() {
    quizLocked = false;
    $("quizFeedback").textContent = "";
    quizWord = quizPool.pop();

    if (!quizWord) {
      $("quizPrompt").textContent = "Round finished";
      $("quizOptions").innerHTML = "";
      return;
    }

    var toFrench = $("quizDirection").value === "en-fr";
    $("quizPrompt").textContent = toFrench ? quizWord.en : quizWord.fr;
    $("quizScore").textContent = quizRight + " / " + quizAsked + " correct";

    // Distractors from the same part of speech where possible: a quiz that
    // offers three verbs against one noun answers itself.
    var samePos = WORDS.filter(function (w) {
      return w.pos === quizWord.pos && w.fr !== quizWord.fr;
    });
    var source = samePos.length >= 3 ? samePos : WORDS;
    var picks = [];
    var guard = 0;
    while (picks.length < 3 && guard++ < 200) {
      var candidate = source[Math.floor(Math.random() * source.length)];
      if (candidate.fr === quizWord.fr) continue;
      if (picks.some(function (p) { return p.fr === candidate.fr; })) continue;
      picks.push(candidate);
    }

    var options = shuffle(picks.concat([quizWord]));
    var box = $("quizOptions");
    box.innerHTML = "";
    options.forEach(function (opt) {
      var btn = document.createElement("button");
      btn.className = "btn";
      btn.textContent = toFrench ? opt.fr : opt.en;
      btn.addEventListener("click", function () { answerQuiz(btn, opt); });
      box.appendChild(btn);
    });
  }

  function answerQuiz(button, option) {
    if (quizLocked) return;
    quizLocked = true;
    quizAsked += 1;

    var correct = option.fr === quizWord.fr;
    if (correct) {
      quizRight += 1;
      button.classList.add("correct");
      $("quizFeedback").textContent = "Correct.";
    } else {
      button.classList.add("wrong");
      Array.prototype.forEach.call($("quizOptions").children, function (child) {
        var label = $("quizDirection").value === "en-fr" ? quizWord.fr : quizWord.en;
        if (child.textContent === label) child.classList.add("correct");
      });
      $("quizFeedback").textContent = quizWord.fr + " — " + quizWord.en;
    }

    grade(quizWord, correct ? 2 : 0);
    $("quizScore").textContent = quizRight + " / " + quizAsked + " correct";
    setTimeout(nextQuestion, correct ? 550 : 1600);
  }

  /* ------------------------------------------------------------- browse */

  var browseLimit = 100;

  function renderBrowse() {
    var term = $("search").value.trim().toLowerCase();
    var pos = $("browsePos").value;

    var rows = WORDS.filter(function (w) {
      if (pos && w.pos !== pos) return false;
      if (!term) return true;
      return w.fr.toLowerCase().indexOf(term) !== -1 ||
             w.en.toLowerCase().indexOf(term) !== -1;
    });

    $("browseCount").textContent = rows.length + " of " + WORDS.length + " words";

    var body = $("browseBody");
    body.innerHTML = "";
    rows.slice(0, browseLimit).forEach(function (w) {
      var tr = document.createElement("tr");
      var art = article(w);
      tr.innerHTML =
        "<td>" + w.rank + (w.approx ? " ≈" : "") + "</td>" +
        '<td class="fr"></td>' +
        "<td></td>" +
        "<td>" + (POS_LABEL[w.pos] || "") + "</td>" +
        "<td>" + status(w) + "</td>";
      tr.children[1].textContent = w.fr;
      if (art) {
        var g = document.createElement("span");
        g.className = "gender";
        g.textContent = " (" + (art === "l'" ? (w.gender === "f" ? "f" : "m") : art) + ")";
        tr.children[1].appendChild(g);
      }
      tr.children[2].textContent = w.en;
      tr.children[1].addEventListener("click", function () { speak(w.fr); });
      body.appendChild(tr);
    });

    $("browseMore").hidden = rows.length <= browseLimit;
  }

  /* -------------------------------------------------------------- stats */

  function renderStats() {
    var counts = { new: 0, learning: 0, due: 0, known: 0 };
    WORDS.forEach(function (w) { counts[status(w)] += 1; });

    var cards = [
      ["Words in deck", WORDS.length],
      ["Seen", WORDS.length - counts.new],
      ["Due now", counts.due],
      ["Known (21d+)", counts.known]
    ];

    $("statGrid").innerHTML = cards.map(function (c) {
      return '<div class="stat"><b>' + c[1] + "</b><span>" + c[0] + "</span></div>";
    }).join("");

    var bands = [[0, 250], [250, 500], [500, 1000], [1000, 1500], [1500, WORDS.length]];
    $("bands").innerHTML = bands.map(function (b) {
      var slice = WORDS.filter(function (w) { return w.rank > b[0] && w.rank <= b[1]; });
      var seen = slice.filter(function (w) { return status(w) !== "new"; }).length;
      var pct = slice.length ? Math.round((seen / slice.length) * 100) : 0;
      return '<div class="band">' +
        '<span class="band-label">' + (b[0] + 1) + "–" + b[1] + "</span>" +
        '<span class="band-bar"><span class="band-fill" style="width:' + pct + '%"></span></span>' +
        '<span class="band-num">' + seen + "/" + slice.length + "</span>" +
        "</div>";
    }).join("");
  }

  /* --------------------------------------------------------------- wire */

  function showView(name) {
    ["study", "quiz", "browse", "stats"].forEach(function (v) {
      $("view-" + v).hidden = v !== name;
    });
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (tab) {
      tab.setAttribute("aria-selected", String(tab.dataset.view === name));
    });
    prefs.view = name;
    save(PREFS_KEY, prefs);
    if (name === "stats") renderStats();
    if (name === "browse") renderBrowse();
    if (name === "quiz" && !quizWord) buildQuiz();
  }

  Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (tab) {
    tab.addEventListener("click", function () { showView(tab.dataset.view); });
  });

  ["range", "pos", "dueOnly"].forEach(function (id) {
    $(id).addEventListener("change", function () {
      prefs[id] = id === "dueOnly" ? $(id).checked : $(id).value;
      save(PREFS_KEY, prefs);
      buildQueue();
    });
  });

  $("direction").addEventListener("change", function () {
    prefs.direction = $("direction").value;
    save(PREFS_KEY, prefs);
    renderCard();
  });

  $("reveal").addEventListener("click", reveal);
  $("card").addEventListener("click", function (e) {
    if (e.target.id !== "speak") reveal();
  });

  Array.prototype.forEach.call(document.querySelectorAll("[data-grade]"), function (btn) {
    btn.addEventListener("click", function () { applyGrade(Number(btn.dataset.grade)); });
  });

  $("speak").addEventListener("click", function (e) {
    e.stopPropagation();
    if (current) speak(current.fr);
  });

  $("quizRange").addEventListener("change", buildQuiz);
  $("quizDirection").addEventListener("change", buildQuiz);
  $("quizRestart").addEventListener("click", buildQuiz);

  $("search").addEventListener("input", function () { browseLimit = 100; renderBrowse(); });
  $("browsePos").addEventListener("change", function () { browseLimit = 100; renderBrowse(); });
  $("browseMore").addEventListener("click", function () { browseLimit += 200; renderBrowse(); });

  $("exportBtn").addEventListener("click", function () {
    var box = $("exportBox");
    box.hidden = false;
    box.value = JSON.stringify(progress);
    box.select();
  });

  $("resetBtn").addEventListener("click", function () {
    if (!window.confirm("Erase all progress in this browser?")) return;
    progress = {};
    persist();
    renderStats();
    buildQueue();
  });

  document.addEventListener("keydown", function (e) {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if ($("view-study").hidden) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (revealed) applyGrade(2); else reveal();
    } else if (e.key >= "1" && e.key <= "4") {
      applyGrade(Number(e.key) - 1);
    } else if (e.key === "s" || e.key === "S") {
      if (current) speak(current.fr);
    }
  });

  /* --------------------------------------------------------------- init */

  if (prefs.range) $("range").value = prefs.range;
  if (prefs.pos) $("pos").value = prefs.pos;
  if (prefs.direction) $("direction").value = prefs.direction;
  if (prefs.dueOnly) $("dueOnly").checked = true;

  buildQueue();
  showView(prefs.view || "study");
})();
