(() => {
  "use strict";

  const payload = window.CARD_DATA || { meta: {}, cards: [] };
  const cards = Array.isArray(payload.cards) ? payload.cards : [];
  const PAGE_SIZE = 40;
  const MAIN_DECK_LIMIT = 50;
  const DIGITAMA_DECK_LIMIT = 5;
  const DECK_STORAGE_KEY = "digimon-card-finder.deck.v1";
  const DECK_LIBRARY_KEY = "digimon-card-finder.deck-library.v1";
  const PROXY_LAYOUT_STORAGE_KEY = "digimon-card-finder.proxy-layout.v1";
  const PROXY_CARD_RATIO = 1028 / 732;

  const COLORS = {
    red: { label: "레드", hex: "#ef5360" },
    blue: { label: "블루", hex: "#4a8ff1" },
    yellow: { label: "옐로", hex: "#f0cb45" },
    green: { label: "그린", hex: "#48bc78" },
    black: { label: "블랙", hex: "#525b6a" },
    purple: { label: "퍼플", hex: "#a56bdd" },
    white: { label: "화이트", hex: "#e7edf6" },
  };

  const state = {
    q: "",
    exactMatch: false,
    detailExactMatch: false,
    nameQuery: "",
    topTextQuery: "",
    bottomTextQuery: "",
    colors: new Set(),
    colorMode: "any",
    cardTypes: new Set(),
    levels: new Set(),
    pack: "",
    features: "",
    playMin: "",
    playMax: "",
    evoMin: "",
    evoMax: "",
    includeParallel: false,
    sort: "packRecent",
    visible: PAGE_SIZE,
    page: "cards",
    proxy: {
      cardSize: 63,
      gapX: 1,
      gapY: 1,
      normalize: true,
      paperTone: "white",
    },
  };
  const deck = new Map();
  const proxyCards = [];
  let proxyPage = 0;
  let proxyContentDirty = true;
  let openedCard = null;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const el = {
    keyword: $("#keywordInput"),
    exactMatch: $("#exactMatch"),
    detailExactMatch: $("#detailExactMatch"),
    nameKeyword: $("#nameKeywordInput"),
    topTextKeyword: $("#topTextKeywordInput"),
    bottomTextKeyword: $("#bottomTextKeywordInput"),
    colorFilters: $("#colorFilters"),
    cardTypeFilters: $("#cardTypeFilters"),
    levelFilters: $("#levelFilters"),
    pack: $("#packFilter"),
    features: $("#featureFilter"),
    playMin: $("#playCostMin"),
    playMax: $("#playCostMax"),
    evoMin: $("#evoCostMin"),
    evoMax: $("#evoCostMax"),
    parallel: $("#parallelFilter"),
    sort: $("#sortSelect"),
    grid: $("#cardGrid"),
    resultCount: $("#resultCount"),
    mobileResultCount: $("#mobileResultCount"),
    applyResultCount: $("#applyResultCount"),
    activeFilters: $("#activeFilters"),
    loading: $("#loadingState"),
    error: $("#errorState"),
    errorMessage: $("#errorMessage"),
    empty: $("#emptyState"),
    loadMore: $("#loadMore"),
    remaining: $("#remainingCount"),
    dataStatus: $("#dataStatus"),
    panel: $("#filterPanel"),
    backdrop: $("#filterBackdrop"),
    mobileFilterCount: $("#mobileFilterCount"),
    dialog: $("#cardDialog"),
    dialogContent: $("#dialogContent"),
    pageButtons: $$("[data-page]"),
    deckWorkbench: $("#deckWorkbench"),
    deckGrid: $("#deckGrid"),
    deckTotalCount: $("#deckTotalCount"),
    deckMainCount: $("#deckMainCount"),
    deckDigitamaCount: $("#deckDigitamaCount"),
    deckComposition: $$("[data-deck-ratio]"),
    clearDeck: $("#clearDeck"),
    toggleDeckLayout: $("#toggleDeckLayout"),
    deckLibrary: $("#deckLibraryDialog"),
    deckLibraryStatus: $("#deckLibraryStatus"),
    savedDeckList: $("#savedDeckList"),
    savedDeckName: $("#savedDeckName"),
    deckSaveDialog: $("#deckSaveDialog"),
    deckSaveStatus: $("#deckSaveStatus"),
    deckOverwriteTarget: $("#deckOverwriteTarget"),
    deckAlert: $("#deckAlertDialog"),
    deckAlertMessage: $("#deckAlertMessage"),
    deckFilterButton: $("#deckFilterButton"),
    proxyWorkbench: $("#proxyWorkbench"),
    proxyFrame: $("#proxyFrame"),
    proxyCarousel: $("#proxyCarousel"),
    proxyTrack: $("#proxyTrack"),
    proxyCount: $("#proxyCount"),
    proxyCardSize: $("#proxyCardSize"),
    proxyGapX: $("#proxyGapX"),
    proxyGapY: $("#proxyGapY"),
    proxyNormalize: $("#proxyNormalize"),
    proxyToneButtons: $$("[data-paper-tone]"),
    proxyClear: $("#proxyClear"),
    printProxy: $("#printProxy"),
  };

  const normalize = (value) =>
    String(value ?? "")
      .normalize("NFKC")
      .toLocaleLowerCase("ko-KR")
      .replace(/\s+/g, " ")
      .trim();

  const compactText = (value) => normalize(value).replace(/\s/g, "");

  function matchesTextQuery(text, query, exact = false) {
    const normalizedQuery = normalize(query);
    if (!normalizedQuery) return true;

    const searchableText = compactText(text);
    const compactQuery = compactText(normalizedQuery);
    if (exact) return searchableText.includes(compactQuery);

    let cursor = 0;
    for (const token of normalizedQuery.split(" ").filter(Boolean)) {
      const position = searchableText.indexOf(compactText(token), cursor);
      if (position < 0) return false;
      cursor = position + compactText(token).length;
    }
    return true;
  }

  const escapeHtml = (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");

  const safeUrl = (value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname === "digimoncard.co.kr" ? url.href : "";
    } catch {
      return "";
    }
  };

  const numberOrNull = (value) => {
    if (value === "" || value === null || value === undefined) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };

  const uniqueSorted = (values, numeric = false) => {
    const unique = [...new Set(values.filter((value) => value !== null && value !== undefined && value !== ""))];
    return unique.sort(numeric ? (a, b) => Number(a) - Number(b) : (a, b) => String(a).localeCompare(String(b), "ko"));
  };

  // 동기화 데이터는 공식 목록의 최신 상품부터 읽어온다. 수록 상품에는 이 순서를
  // 그대로 유지해 최근 발매 상품이 선택지 위에 오게 한다.
  const uniqueInSourceOrder = (values) => [...new Set(
    values.filter((value) => value !== null && value !== undefined && value !== "")
  )];

  // 동기화된 공식 카드 목록은 최신 수록 팩부터 묶여 있다.
  // 팩이 없는 예외 카드는 최신순의 마지막에 둔다.
  const packRecency = new Map(uniqueInSourceOrder(cards.map((card) => card.pack)).map((pack, index) => [pack, index]));

  function addOptions(select, values, format = (value) => value) {
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = format(value);
      select.append(option);
    }
  }

  function buildFilters() {
    const presentColors = new Set(cards.flatMap((card) => card.colors || []));
    for (const [key, color] of Object.entries(COLORS)) {
      if (!presentColors.has(key)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "color-chip";
      button.dataset.color = key;
      button.style.setProperty("--chip-color", color.hex);
      button.setAttribute("aria-pressed", "false");
      button.textContent = color.label;
      el.colorFilters.append(button);
    }

    for (const type of uniqueSorted(cards.map((card) => card.cardType))) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "flag-button";
      button.dataset.cardType = type;
      button.setAttribute("aria-pressed", "false");
      button.textContent = type;
      el.cardTypeFilters.append(button);
    }

    for (const level of uniqueSorted(cards.map((card) => card.level), true)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "flag-button level-flag";
      button.dataset.level = level;
      button.setAttribute("aria-pressed", "false");
      button.textContent = `Lv.${level}`;
      el.levelFilters.append(button);
    }
    addOptions(el.pack, uniqueInSourceOrder(cards.map((card) => card.pack)));
  }

  function readUrlState() {
    const params = new URLSearchParams(location.search);
    state.q = params.get("q") || "";
    if (state.q === "undefined") state.q = "";
    state.exactMatch = params.get("exact") === "1";
    state.detailExactMatch = params.get("detailExact") === "1";
    state.nameQuery = params.get("name") || "";
    state.topTextQuery = params.get("topText") || "";
    state.bottomTextQuery = params.get("bottomText") || "";
    state.colors = new Set((params.get("colors") || "").split(",").filter((color) => COLORS[color]));
    state.colorMode = params.get("colorMode") === "all" ? "all" : "any";
    state.cardTypes = new Set((params.get("types") || params.get("type") || "").split(",").filter(Boolean));
    state.levels = new Set((params.get("levels") || params.get("level") || "").split(",").filter(Boolean));
    state.pack = params.get("pack") || "";
    state.features = params.get("features") || "";
    state.playMin = params.get("playMin") || "";
    state.playMax = params.get("playMax") || "";
    state.evoMin = params.get("evoMin") || "";
    state.evoMax = params.get("evoMax") || "";
    state.includeParallel = params.get("parallel") === "1";
    state.sort = params.get("sort") || "packRecent";
  }

  function writeControls() {
    el.keyword.value = state.q;
    el.exactMatch.checked = state.exactMatch;
    el.detailExactMatch.checked = state.detailExactMatch;
    el.nameKeyword.value = state.nameQuery;
    el.topTextKeyword.value = state.topTextQuery;
    el.bottomTextKeyword.value = state.bottomTextQuery;
    el.pack.value = state.pack;
    el.features.value = state.features;
    el.playMin.value = state.playMin;
    el.playMax.value = state.playMax;
    el.evoMin.value = state.evoMin;
    el.evoMax.value = state.evoMax;
    el.parallel.checked = state.includeParallel;
    el.sort.value = state.sort;
    $$("[data-color]", el.colorFilters).forEach((button) => {
      button.setAttribute("aria-pressed", String(state.colors.has(button.dataset.color)));
    });
    $$("[data-card-type]", el.cardTypeFilters).forEach((button) => {
      button.setAttribute("aria-pressed", String(state.cardTypes.has(button.dataset.cardType)));
    });
    $$("[data-level]", el.levelFilters).forEach((button) => {
      button.setAttribute("aria-pressed", String(state.levels.has(button.dataset.level)));
    });
    $$("[data-color-mode]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.colorMode === state.colorMode));
    });
  }

  function updateUrl() {
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (state.exactMatch) params.set("exact", "1");
    if (state.detailExactMatch) params.set("detailExact", "1");
    if (state.nameQuery) params.set("name", state.nameQuery);
    if (state.topTextQuery) params.set("topText", state.topTextQuery);
    if (state.bottomTextQuery) params.set("bottomText", state.bottomTextQuery);
    if (state.colors.size) params.set("colors", [...state.colors].join(","));
    if (state.colorMode !== "any") params.set("colorMode", state.colorMode);
    if (state.cardTypes.size) params.set("types", [...state.cardTypes].join(","));
    if (state.levels.size) params.set("levels", [...state.levels].join(","));
    if (state.pack) params.set("pack", state.pack);
    if (state.features) params.set("features", state.features);
    if (state.playMin !== "") params.set("playMin", state.playMin);
    if (state.playMax !== "") params.set("playMax", state.playMax);
    if (state.evoMin !== "") params.set("evoMin", state.evoMin);
    if (state.evoMax !== "") params.set("evoMax", state.evoMax);
    if (state.includeParallel) params.set("parallel", "1");
    if (state.sort !== "packRecent") params.set("sort", state.sort);
    try {
      history.replaceState(null, "", `${location.pathname}${params.size ? `?${params}` : ""}`);
    } catch {
      // file:// 환경에서는 URL 상태 저장을 지원하지 않을 수 있습니다.
    }
  }

  function cardSearchText(card) {
    // OCR 보충 후보뿐 아니라 원문 전체도 색인에 넣는다. 화면에는 숨겨도,
    // 링크/디지크로스처럼 공식 데이터에 없는 문구까지 검색할 수 있어야 한다.
    const ocrText = [...new Set([
      ...(card.ocrSupplement?.missingLines || []),
      ...(card.ocrSupplement?.rawLines || []),
    ].map((line) => line.text).filter(Boolean))].join(" ");
    return normalize([
      card.cardNo,
      card.name,
      card.rarity,
      card.cardType,
      card.form,
      card.attribute,
      ...(card.traits || []),
      card.topText,
      card.bottomText,
      ocrText,
    ].join(" "));
  }

  function matchesRange(value, minValue, maxValue) {
    const min = numberOrNull(minValue);
    const max = numberOrNull(maxValue);
    if (min === null && max === null) return true;
    if (value === null || value === undefined) return false;
    return (min === null || value >= min) && (max === null || value <= max);
  }

  function getFilteredCards() {
    const featureTokens = state.features
      .split(",")
      .map(normalize)
      .filter(Boolean);
    const selectedColors = [...state.colors];
    const seenEventNumbers = new Set();

    const filtered = cards.filter((card) => {
      const searchText = cardSearchText(card);
      if (!matchesTextQuery(searchText, state.q, state.exactMatch)) return false;
      if (!matchesTextQuery(card.name, state.nameQuery, state.detailExactMatch)) return false;
      if (!matchesTextQuery(card.topText, state.topTextQuery, state.detailExactMatch)) return false;
      if (!matchesTextQuery(card.bottomText, state.bottomTextQuery, state.detailExactMatch)) return false;
      if (state.cardTypes.size && !state.cardTypes.has(card.cardType)) return false;
      if (state.levels.size && !state.levels.has(String(card.level))) return false;
      if (state.pack && card.pack !== state.pack) return false;
      const isSelectedEvent = Boolean(state.pack && card.isEventCard);
      if (!state.includeParallel && card.isParallel && !isSelectedEvent) return false;

      const cardColors = card.colors || [];
      if (selectedColors.length) {
        const colorMatch = state.colorMode === "all"
          ? selectedColors.every((color) => cardColors.includes(color))
          : selectedColors.some((color) => cardColors.includes(color));
        if (!colorMatch) return false;
      }

      const featureText = normalize([card.form, card.attribute, ...(card.traits || [])].join(" "));
      if (featureTokens.some((token) => !featureText.includes(token))) return false;
      if (!matchesRange(card.playCost, state.playMin, state.playMax)) return false;

      if (state.evoMin !== "" || state.evoMax !== "") {
        const evolutionCosts = (card.evolutionRequirements || []).map((requirement) => requirement.cost);
        if (!evolutionCosts.some((cost) => matchesRange(cost, state.evoMin, state.evoMax))) return false;
      }
      // An explicitly selected event pack should still show one entry per
      // card number when all of its prints are alternate artwork.
      if (!state.includeParallel && isSelectedEvent) {
        if (seenEventNumbers.has(card.cardNo)) return false;
        seenEventNumbers.add(card.cardNo);
      }
      return true;
    });

    return filtered.sort((a, b) => {
      if (state.sort === "packRecent") {
        return (packRecency.get(a.pack) ?? Number.MAX_SAFE_INTEGER) - (packRecency.get(b.pack) ?? Number.MAX_SAFE_INTEGER)
          || String(a.cardNo).localeCompare(String(b.cardNo), undefined, { numeric: true })
          || Number(a.isParallel) - Number(b.isParallel);
      }
      if (state.sort === "name") return String(a.name).localeCompare(String(b.name), "ko") || String(a.cardNo).localeCompare(String(b.cardNo));
      if (state.sort === "levelAsc") return (a.level ?? 999) - (b.level ?? 999) || String(a.cardNo).localeCompare(String(b.cardNo));
      if (state.sort === "levelDesc") return (b.level ?? -1) - (a.level ?? -1) || String(a.cardNo).localeCompare(String(b.cardNo));
      if (state.sort === "costAsc") return (a.playCost ?? 999) - (b.playCost ?? 999) || String(a.cardNo).localeCompare(String(b.cardNo));
      return String(a.cardNo).localeCompare(String(b.cardNo), undefined, { numeric: true }) || Number(a.isParallel) - Number(b.isParallel);
    });
  }

  function colorDots(colors = []) {
    return colors.map((color) => `<i title="${escapeHtml(COLORS[color]?.label || color)}" style="--dot:${COLORS[color]?.hex || "#777"}"></i>`).join("");
  }

  function fallbackMarkup(card) {
    const a = COLORS[card.colors?.[0]]?.hex || "#68a9ff";
    const b = COLORS[card.colors?.[1]]?.hex || "#80ffce";
    const glyph = [...String(card.name || "CARD")].slice(0, 2).join("");
    return `
      <div class="fallback-card" style="--card-a:${a};--card-b:${b}">
        <div class="fallback-head"><span>${escapeHtml(card.cardNo)}</span><span>${escapeHtml(card.level ? `Lv.${card.level}` : card.cardType)}</span></div>
        <div class="fallback-glyph" aria-hidden="true">${escapeHtml(glyph)}</div>
        <div class="fallback-foot"><strong>${escapeHtml(card.name)}</strong><span>${escapeHtml(card.form || "카드 미리보기")}</span></div>
      </div>`;
  }

  function cardMarkup(card) {
    const imageUrl = safeUrl(card.imageUrl);
    const deckEntry = deck.get(deckCardKey(card));
    const hasFourCopies = state.page === "deck" && (deckEntry?.count || 0) >= 4;
    const image = imageUrl
      ? `<span class="image-loader" aria-hidden="true"></span><img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(`${card.name} ${card.cardNo} 카드 이미지`)}" loading="lazy" />`
      : fallbackMarkup(card);
    return `
      <button class="card-tile${hasFourCopies ? " is-four-used" : ""}" type="button" data-card-id="${escapeHtml(card.uid)}" aria-label="${escapeHtml(state.page === "deck" ? `${card.name} ${card.cardNo} 덱에 추가` : state.page === "proxy" ? `${card.name} ${card.cardNo} 프록시 배치에 추가` : `${card.name} ${card.cardNo} 상세 보기`)}">
        <span class="card-image-shell${imageUrl ? " is-loading" : ""}">
          ${image}
          ${card.isParallel ? '<span class="parallel-badge debug-only">PARALLEL</span>' : ""}
          ${card.isDemo ? '<span class="demo-badge debug-only">DEMO</span>' : ""}
          ${hasFourCopies ? '<span class="deck-usage-overlay">4장 사용 중</span>' : ""}
        </span>
        <span class="card-summary debug-only">
          <strong>${escapeHtml(card.name)}</strong>
          <span class="card-meta">
            <span>${escapeHtml(card.cardNo)} · ${escapeHtml(card.cardType || "-")}</span>
            <span class="card-color-dots">${colorDots(card.colors)}</span>
          </span>
        </span>
      </button>`;
  }

  function deckCardKey(card) {
    return card.cardNo || card.uid;
  }

  function saveDeck() {
    try {
      const savedDeck = [...deck.entries()].map(([cardNo, entry]) => ({
        cardNo,
        uid: entry.card.uid,
        count: entry.count,
      }));
      window.localStorage.setItem(DECK_STORAGE_KEY, JSON.stringify(savedDeck));
    } catch {
      // 저장 공간을 사용할 수 없는 환경에서도 덱 편집은 그대로 동작한다.
    }
  }

  function restoreDeck() {
    try {
      const savedDeck = JSON.parse(window.localStorage.getItem(DECK_STORAGE_KEY) || "[]");
      if (!Array.isArray(savedDeck)) return;

      const restoredCounts = { main: 0, digitama: 0 };
      for (const savedEntry of savedDeck) {
        const card = cards.find((item) => item.uid === savedEntry?.uid)
          || cards.find((item) => deckCardKey(item) === savedEntry?.cardNo);
        const requested = Math.max(0, Math.floor(Number(savedEntry?.count) || 0));
        if (!card || !requested) continue;

        const group = card.cardType === "디지타마" ? "digitama" : "main";
        const deckLimit = group === "digitama" ? DIGITAMA_DECK_LIMIT : MAIN_DECK_LIMIT;
        const count = Math.min(requested, deckCardLimit(card), Math.max(0, deckLimit - restoredCounts[group]));
        if (!count) continue;

        deck.set(deckCardKey(card), { card, count, limit: deckCardLimit(card) });
        restoredCounts[group] += count;
      }
    } catch {
      // 이전 저장값이 손상됐으면 빈 덱으로 시작한다.
    }
  }

  function deckCardSignature(card) {
    // Ignore collection/OCR timestamps; compare identity, artwork and rules.
    return JSON.stringify([
      card.cardNo, card.name, card.imageUrl, card.cardType, card.level,
      card.colors, card.form, card.attribute, card.traits, card.dp,
      card.playCost, card.evolutionRequirements, card.topText, card.bottomText,
    ]);
  }

  function readDeckLibrary() {
    const saved = JSON.parse(localStorage.getItem(DECK_LIBRARY_KEY) || "[]");
    if (!Array.isArray(saved)) throw new Error("Invalid deck library");
    return saved.filter((item) => item && typeof item.id === "string" && typeof item.name === "string" && Array.isArray(item.cards));
  }

  function renderDeckLibrary() {
    const saved = readDeckLibrary().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    el.savedDeckList.innerHTML = saved.length ? saved.map((item) => {
      const count = item.cards.reduce((sum, entry) => sum + (Number(entry.count) || 0), 0);
      return `<article class="saved-deck-row">
        <div><strong>${escapeHtml(item.name)}</strong><small>${count}장 · ${escapeHtml(new Date(item.updatedAt).toLocaleString("ko-KR"))}</small>
          <form class="deck-rename-form" data-rename-form="${escapeHtml(item.id)}" hidden>
            <input aria-label="변경할 덱 이름" value="${escapeHtml(item.name)}" maxlength="60" required />
            <button type="submit" class="secondary-button">적용</button><button type="button" data-cancel-rename>취소</button>
          </form>
        </div>
        <button type="button" class="secondary-button" data-load-deck="${escapeHtml(item.id)}">불러오기</button>
        <button type="button" class="secondary-button" data-rename-deck="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)} 이름 편집">이름 편집</button>
        <button type="button" class="saved-deck-delete" data-delete-deck="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)} 삭제">삭제</button>
      </article>`;
    }).join("") : '<p class="deck-library-empty">저장한 덱이 없습니다. 덱 편집의 ‘저장’ 버튼으로 첫 덱을 저장해 보세요.</p>';
  }

  function bindDeckModalBackdrop(dialog) {
    // Native dialogs report padding clicks and backdrop clicks with the same
    // target. Only close for a gesture that starts and ends outside the box.
    let startedOutside = false;
    const outside = (event) => {
      const bounds = dialog.getBoundingClientRect();
      return event.clientX < bounds.left || event.clientX > bounds.right
        || event.clientY < bounds.top || event.clientY > bounds.bottom;
    };
    dialog.addEventListener("pointerdown", (event) => {
      startedOutside = event.button === 0 && event.target === dialog && outside(event);
    });
    dialog.addEventListener("pointercancel", () => { startedOutside = false; });
    dialog.addEventListener("close", () => { startedOutside = false; });
    dialog.addEventListener("click", (event) => {
      const dismiss = startedOutside && event.target === dialog && outside(event);
      startedOutside = false;
      if (dismiss) dialog.close();
    });
  }

  function openDeckLibrary() {
    el.deckLibraryStatus.textContent = "";
    try { renderDeckLibrary(); }
    catch { el.deckLibraryStatus.textContent = "저장된 덱을 읽지 못했습니다. 브라우저의 로컬 저장소 설정을 확인해 주세요."; }
    if (!el.deckLibrary.open) el.deckLibrary.showModal();
  }

  let activeSavedDeckId = null;

  function renderOverwriteTargets() {
    const saved = readDeckLibrary();
    const selected = activeSavedDeckId || el.deckOverwriteTarget.value;
    el.deckOverwriteTarget.innerHTML = saved.length
      ? saved.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("")
      : '<option value="">저장한 덱이 없습니다</option>';
    if (saved.some((item) => item.id === selected)) el.deckOverwriteTarget.value = selected;
    el.deckOverwriteTarget.disabled = !saved.length;
    $("#overwriteDeck").disabled = !saved.length;
  }

  function openDeckSave() {
    el.deckSaveStatus.textContent = "";
    $("#deckOverwriteDetails").open = false;
    try { renderOverwriteTargets(); }
    catch { el.deckSaveStatus.textContent = "저장된 덱을 읽지 못했습니다. 로컬 저장소 설정을 확인해 주세요."; }
    el.deckSaveDialog.showModal();
    el.savedDeckName.focus();
  }

  function saveNamedDeck(event, overwrite = false) {
    event.preventDefault();
    const name = el.savedDeckName.value.trim();
    if (!overwrite && !name) { el.deckSaveStatus.textContent = "덱 이름을 입력해 주세요."; el.savedDeckName.focus(); return; }
    if (!deck.size) { el.deckSaveStatus.textContent = "저장할 카드를 먼저 덱에 추가해 주세요."; return; }
    try {
      const saved = readDeckLibrary();
      const existing = overwrite ? saved.find((item) => item.id === el.deckOverwriteTarget.value) : null;
      if (overwrite && !existing) { el.deckSaveStatus.textContent = "덮어쓸 덱을 선택해 주세요."; return; }
      const record = {
        id: existing?.id || crypto.randomUUID(), name: existing?.name || name, updatedAt: new Date().toISOString(),
        cards: [...deck.values()].map(({ card, count }) => ({ uid: card.uid, cardNo: card.cardNo, count, signature: deckCardSignature(card) })),
      };
      localStorage.setItem(DECK_LIBRARY_KEY, JSON.stringify([record, ...saved.filter((item) => item.id !== record.id)]));
      activeSavedDeckId = record.id;
      renderOverwriteTargets();
      el.deckOverwriteTarget.value = record.id;
      el.deckSaveStatus.textContent = `‘${record.name}’ 덱을 ${existing ? "덮어썼습니다" : "새로 저장했습니다"}.`;
    } catch { el.deckSaveStatus.textContent = "덱을 저장하지 못했습니다. 브라우저의 저장 공간과 로컬 저장소 설정을 확인해 주세요."; }
  }

  function loadNamedDeck(id) {
    try {
      const saved = readDeckLibrary().find((item) => item.id === id);
      if (!saved) return;
      const restored = new Map();
      const counts = { main: 0, digitama: 0 };
      let excluded = 0;
      for (const entry of saved.cards) {
        const requested = Math.max(0, Math.floor(Number(entry.count) || 0));
        const card = cards.find((item) => item.uid === entry.uid && item.cardNo === entry.cardNo);
        if (!card || entry.signature !== deckCardSignature(card)) { excluded += requested; continue; }
        const key = deckCardKey(card);
        const group = card.cardType === "디지타마" ? "digitama" : "main";
        const capacity = group === "digitama" ? DIGITAMA_DECK_LIMIT : MAIN_DECK_LIMIT;
        const previous = restored.get(key)?.count || 0;
        const count = Math.min(requested, Math.max(0, deckCardLimit(card) - previous), Math.max(0, capacity - counts[group]));
        excluded += requested - count;
        if (count) restored.set(key, { card, count: previous + count, limit: deckCardLimit(card) });
        counts[group] += count;
      }
      deck.clear();
      for (const [key, entry] of restored) deck.set(key, entry);
      saveDeck();
      renderDeck();
      render();
      el.savedDeckName.value = saved.name;
      activeSavedDeckId = saved.id;
      el.deckLibraryStatus.textContent = `‘${saved.name}’ 덱 ${counts.main + counts.digitama}장을 불러왔습니다.${excluded ? ` 삭제·변경된 카드 또는 현재 매수 제한으로 ${excluded}장을 제외했습니다.` : ""}`;
    } catch { el.deckLibraryStatus.textContent = "덱을 불러오지 못했습니다. 저장된 데이터를 확인해 주세요."; }
  }

  const DECK_BACKUP_FORMAT = "digimon-card-finder.deck-backup";

  function readStoredJson(key, fallback) {
    try { const value = JSON.parse(localStorage.getItem(key) || "null"); return value ?? fallback; }
    catch { return fallback; }
  }

  function downloadDeckBackup() {
    try {
      const library = readDeckLibrary();
      const backup = {
        format: DECK_BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), source: location.origin,
        library, currentDeck: readStoredJson(DECK_STORAGE_KEY, []), proxyLayout: readStoredJson(PROXY_LAYOUT_STORAGE_KEY, null),
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" }));
      const link = document.createElement("a");
      const stamp = backup.exportedAt.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
      link.href = url; link.download = `digimon-decks-backup-${stamp}.json`;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      el.deckLibraryStatus.textContent = `덱 ${library.length}개와 현재 편집 중인 덱을 백업 파일로 저장했습니다.`;
    } catch { el.deckLibraryStatus.textContent = "백업 파일을 만들지 못했습니다. 브라우저의 로컬 저장소 설정을 확인해 주세요."; }
  }

  function aegisCode(cardNo) {
    return String(cardNo).toUpperCase().replace(/^(BT|EX|ST|RB|LM)K?-/, "$1");
  }

  // 기존 사이트의 ‘내보내기 → TXT 저장’ 파일(현재 덱 1개)을 저장 덱 1개로 변환한다.
  function deckRecordFromText(text, name) {
    const byCode = new Map();
    for (const card of cards) {
      const code = aegisCode(card.cardNo);
      if (!byCode.has(code)) byCode.set(code, card);
    }
    const entries = new Map();
    let missing = 0;
    for (const line of text.split(/\r?\n/)) {
      const match = line.trim().match(/^(\d+)\s+.*?(\S+)$/);
      if (!match || line.trim().startsWith("//")) continue;
      const card = byCode.get(match[2].toUpperCase());
      if (!card) { missing += Number(match[1]); continue; }
      const previous = entries.get(card.uid);
      entries.set(card.uid, { uid: card.uid, cardNo: card.cardNo, count: (previous?.count || 0) + Number(match[1]), signature: deckCardSignature(card) });
    }
    if (!entries.size) return { record: null, missing };
    return { record: { id: crypto.randomUUID(), name, updatedAt: new Date().toISOString(), cards: [...entries.values()] }, missing };
  }

  function sameDeckCards(a, b) {
    const key = (list) => JSON.stringify(list.map((entry) => [entry.uid, entry.cardNo, Number(entry.count) || 0]).sort());
    return key(a) === key(b);
  }

  async function restoreDeckBackup(file) {
    try {
      const text = await file.text();
      let incoming = [];
      let currentDeck = null;
      let proxyLayout = null;
      let missing = 0;
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      if (parsed && parsed.format === DECK_BACKUP_FORMAT) {
        incoming = Array.isArray(parsed.library) ? parsed.library : [];
        currentDeck = Array.isArray(parsed.currentDeck) ? parsed.currentDeck : null;
        proxyLayout = parsed.proxyLayout && typeof parsed.proxyLayout === "object" ? parsed.proxyLayout : null;
      } else if (Array.isArray(parsed)) {
        incoming = parsed; // localStorage 덱 리스트 값을 그대로 저장한 파일
      } else if (!parsed && /^\s*\d+\s+\S/m.test(text)) {
        const converted = deckRecordFromText(text, file.name.replace(/\.[^.]+$/, "") || "가져온 덱");
        missing = converted.missing;
        if (converted.record) incoming = [converted.record];
      } else {
        el.deckLibraryStatus.textContent = "덱 백업 파일 형식이 아닙니다.";
        return;
      }
      incoming = incoming.filter((item) => item && typeof item.name === "string" && Array.isArray(item.cards));
      const saved = readDeckLibrary();
      let added = 0;
      let skipped = 0;
      for (const item of incoming) {
        const sameId = saved.find((entry) => entry.id === item.id);
        if (saved.some((entry) => (entry.id === item.id || entry.name === item.name) && sameDeckCards(entry.cards, item.cards))) { skipped += 1; continue; }
        // 같은 id인데 내용이 다르면 기존 덱을 지우지 않고 복원본을 따로 추가한다.
        const record = { ...item, id: typeof item.id === "string" && !sameId ? item.id : crypto.randomUUID(), name: sameId ? `${item.name} (복원)` : item.name, updatedAt: item.updatedAt || new Date().toISOString() };
        saved.push(record);
        added += 1;
      }
      localStorage.setItem(DECK_LIBRARY_KEY, JSON.stringify(saved));
      let restoredCurrent = false;
      if (currentDeck?.length && !deck.size) {
        localStorage.setItem(DECK_STORAGE_KEY, JSON.stringify(currentDeck));
        restoreDeck();
        renderDeck();
        render();
        restoredCurrent = deck.size > 0;
      }
      if (proxyLayout && !localStorage.getItem(PROXY_LAYOUT_STORAGE_KEY)) {
        localStorage.setItem(PROXY_LAYOUT_STORAGE_KEY, JSON.stringify(proxyLayout));
        restoreProxyLayout();
      }
      renderDeckLibrary();
      el.deckLibraryStatus.textContent = `덱 ${added}개를 복원했습니다.${skipped ? ` 이미 있는 같은 덱 ${skipped}개는 건너뛰었습니다.` : ""}${restoredCurrent ? " 편집 중이던 덱도 복원했습니다." : ""}${missing ? ` 현재 카드 목록에 없는 카드 ${missing}장은 제외했습니다.` : ""}`;
    } catch { el.deckLibraryStatus.textContent = "백업 파일을 복원하지 못했습니다. 파일과 브라우저의 로컬 저장소 설정을 확인해 주세요."; }
  }

  function writeProxyControls() {
    el.proxyCardSize.value = String(Math.round(state.proxy.cardSize * 10) / 10);
    el.proxyGapX.value = String(state.proxy.gapX);
    el.proxyGapY.value = String(state.proxy.gapY);
    el.proxyNormalize.checked = state.proxy.normalize;
  }

  function saveProxyLayout() {
    try {
      window.localStorage.setItem(PROXY_LAYOUT_STORAGE_KEY, JSON.stringify(state.proxy));
    } catch {
      // 저장 공간을 사용할 수 없는 환경에서도 프록시 인쇄는 그대로 동작한다.
    }
  }

  function restoreProxyLayout() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(PROXY_LAYOUT_STORAGE_KEY) || "null");
      if (!saved || typeof saved !== "object") return;
      if (Number.isFinite(Number(saved.cardSize))) state.proxy.cardSize = Number(saved.cardSize);
      if (Number.isFinite(Number(saved.gapX))) state.proxy.gapX = Number(saved.gapX);
      if (Number.isFinite(Number(saved.gapY))) state.proxy.gapY = Number(saved.gapY);
      if (typeof saved.normalize === "boolean") state.proxy.normalize = saved.normalize;
      if (["white", "black"].includes(saved.paperTone)) state.proxy.paperTone = saved.paperTone;
    } catch {
      // 이전 저장값이 손상됐으면 기본 프록시 설정으로 시작한다.
    } finally {
      writeProxyControls();
    }
  }

  function deckCardLimit(card) {
    const text = normalize([
      card.topText,
      card.bottomText,
      ...(card.ocrSupplement?.missingLines || []).map((line) => line.text),
      ...(card.ocrSupplement?.rawLines || []).map((line) => line.text),
    ].filter(Boolean).join(" "));
    const limits = [];
    const patterns = [
      /(?:덱|동일한 카드번호).{0,64}?(\d{1,2})장(?:까지)?\s*(?:넣을 수|포함할 수)/g,
      /(\d{1,2})장(?:까지)?.{0,40}?(?:덱|동일한 카드번호).{0,20}?(?:넣을 수|포함할 수)/g,
    ];
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) limits.push(Number(match[1]));
    }
    return Math.max(4, ...limits.filter((limit) => Number.isFinite(limit)));
  }

  function deckCardImage(card) {
    const imageUrl = safeUrl(card.imageUrl);
    return imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(`${card.name} ${card.cardNo} 카드 이미지`)}" loading="lazy" />`
      : fallbackMarkup(card);
  }

  function deckCompositionCounts() {
    const composition = { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, tamer: 0, option: 0 };
    for (const { card, count } of deck.values()) {
      if (card.cardType === "테이머") composition.tamer += count;
      else if (card.cardType === "옵션") composition.option += count;
      else if (Number(card.level) >= 2 && Number(card.level) <= 7) composition[Number(card.level)] += count;
    }
    return composition;
  }

  function renderDeckComposition(totalCount) {
    const composition = deckCompositionCounts();
    el.deckComposition.forEach((column) => {
      const key = column.dataset.deckRatio;
      const count = composition[key] || 0;
      const ratio = totalCount ? (count / totalCount) * 100 : 0;
      column.style.setProperty("--ratio", ratio.toFixed(2));
      column.title = `${column.querySelector("small")?.textContent || key} ${count}장`;
      column.querySelector(".deck-ratio-value").textContent = count;
    });
  }

  function deckCounts() {
    return [...deck.values()].reduce((counts, entry) => {
      if (entry.card.cardType === "디지타마") counts.digitama += entry.count;
      else counts.main += entry.count;
      return counts;
    }, { main: 0, digitama: 0 });
  }

  function showDeckAlert(message) {
    el.deckAlertMessage.textContent = message;
    if (!el.deckAlert.open) el.deckAlert.showModal();
  }

  function renderDeck() {
    const entries = [...deck.entries()]
      .sort(([, a], [, b]) => {
        const orderOf = (card) => {
          if (card.cardType === "테이머") return 100;
          if (card.cardType === "옵션") return 200;

          const level = Number(card.level);
          return Number.isFinite(level) ? level : 90;
        };

        const order = orderOf(a.card) - orderOf(b.card);
        return order || String(a.card.cardNo).localeCompare(String(b.card.cardNo), undefined, { numeric: true });
      });
    const counts = deckCounts();
    const totalCount = counts.main + counts.digitama;
    el.deckTotalCount.textContent = totalCount.toLocaleString("ko-KR");
    el.deckMainCount.textContent = counts.main.toLocaleString("ko-KR");
    el.deckDigitamaCount.textContent = counts.digitama.toLocaleString("ko-KR");
    renderDeckComposition(totalCount);
    el.deckGrid.innerHTML = entries.length ? entries.map(([key, entry]) => `
      <button class="deck-card-tile" type="button" data-deck-card-key="${escapeHtml(key)}" aria-label="${escapeHtml(`${entry.card.name} ${entry.card.cardNo} 1장 제거`)}">
        <span class="deck-card-image">${deckCardImage(entry.card)}</span>
        <span class="deck-card-code">${escapeHtml(entry.card.cardNo)}</span>
        <span class="deck-card-count" aria-label="${entry.count}장">${entry.count}</span>
      </button>`).join("") : `<p class="deck-empty">카드를 추가해 덱을 구성해 보세요.</p>`;

  }

  function addCardToDeck(card) {
    const key = deckCardKey(card);
    const current = deck.get(key);
    const limit = current?.limit || deckCardLimit(card);
    const counts = deckCounts();
    if (card.cardType === "디지타마" && counts.digitama >= DIGITAMA_DECK_LIMIT) {
      showDeckAlert("이미 디지타마 덱이 5장이므로 카드를 추가할 수 없습니다.");
      return;
    }
    if (card.cardType !== "디지타마" && counts.main >= MAIN_DECK_LIMIT) {
      showDeckAlert("이미 메인 덱이 50장이므로 카드를 추가할 수 없습니다.");
      return;
    }
    if (current?.count >= limit) {
      showDeckAlert(`이미 ${limit}장을 넣었기에 추가할 수 없습니다.`);
      return;
    }
    deck.set(key, { card: current?.card || card, count: (current?.count || 0) + 1, limit });
    saveDeck();
    renderDeck();
    render();
  }

  function removeCardFromDeck(key) {
    const current = deck.get(key);
    if (!current) return;
    if (current.count <= 1) deck.delete(key);
    else deck.set(key, { ...current, count: current.count - 1 });
    saveDeck();
    renderDeck();
    render();
  }

  function clearDeck() {
    if (!deck.size) return;
    deck.clear();
    saveDeck();
    renderDeck();
    render();
  }

  const deckExportCode = (cardNo) => String(cardNo).toUpperCase().replace(/^(BT|EX|ST|RB|LM)K?-/, "$1");

  function deckExportText() {
    const entries = [...deck.values()].sort((a, b) => Number(b.card.cardType === "디지타마") - Number(a.card.cardType === "디지타마") || String(a.card.cardNo).localeCompare(String(b.card.cardNo), undefined, { numeric: true }));
    return ["// DigimonCard.io Deck List", ...entries.map(({ card, count }) => {
      const code = deckExportCode(card.cardNo);
      return `${count} ${String(card.name || "Card").replace(/[\r\n]/g, " ")} ${code}`;
    })].join("\n");
  }

  function openDeckExport() {
    if (!deck.size) { showDeckAlert("내보낼 카드를 먼저 덱에 추가해 주세요."); return; }
    $("#deckExportText").value = deckExportText();
    $("#deckExportStatus").textContent = "";
    $("#deckExportDialog").showModal();
  }

  function parseDeckImport(text, catalog) {
    const byCode = new Map();
    let maxCodeWords = 1;
    const priority = (card) => Number(Boolean(card.isParallel)) * 2 + Number(Boolean(card.isEventCard));
    for (const card of catalog) {
      if (!card.cardNo) continue;
      const key = normalize(deckExportCode(card.cardNo));
      maxCodeWords = Math.max(maxCodeWords, key.split(" ").length);
      const previous = byCode.get(key);
      if (!previous || priority(card) < priority(previous)) byCode.set(key, card);
    }

    const entries = new Map();
    const totals = { main: 0, digitama: 0 };
    const errors = [];
    for (const [i, line] of text.split(/\r\n?|\n/).entries()) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#")) continue;
      const match = /^(\d+)\s+(.+)$/.exec(trimmed);
      const count = Number(match?.[1]);
      if (!match || !Number.isSafeInteger(count) || count < 1) {
        errors.push((i + 1) + "줄: 매수와 카드 번호를 확인해 주세요.");
        continue;
      }

      // The last field is the number; a few legacy numbers have spaces.
      const fields = normalize(match[2]).split(" ");
      let card;
      for (let start = Math.max(0, fields.length - maxCodeWords); start < fields.length && !card; start++) {
        card = byCode.get(normalize(deckExportCode(fields.slice(start).join(" "))));
      }
      if (!card) {
        errors.push((i + 1) + "줄: 카드 번호를 찾을 수 없습니다 (" + fields.at(-1).toUpperCase().slice(0, 32) + ").");
        continue;
      }

      const key = deckCardKey(card);
      const added = entries.get(key)?.count || 0;
      const limit = deckCardLimit(card);
      const group = card.cardType === "디지타마" ? "digitama" : "main";
      const capacity = group === "digitama" ? DIGITAMA_DECK_LIMIT : MAIN_DECK_LIMIT;
      if (count > limit - added) {
        errors.push((i + 1) + "줄: " + card.cardNo + " 카드는 최대 " + limit + "장까지 넣을 수 있습니다.");
      } else if (count > capacity - totals[group]) {
        errors.push((i + 1) + "줄: " + (group === "digitama" ? "디지타마 덱" : "메인 덱") + "은 최대 " + capacity + "장입니다.");
      } else {
        entries.set(key, { card, count: added + count, limit });
        totals[group] += count;
      }
    }
    return { entries, errors, total: totals.main + totals.digitama };
  }

  function setDeckImportStatus(message, isError = false) {
    const status = $("#deckImportStatus");
    status.classList.toggle("is-error", isError);
    status.textContent = message;
    $("#deckImportText").setAttribute("aria-invalid", String(isError));
  }

  function openDeckImport() {
    $("#deckImportForm").reset();
    setDeckImportStatus("");
    $("#deckImportDialog").showModal();
  }

  function importDeck(event) {
    event.preventDefault();
    const { entries, errors, total } = parseDeckImport($("#deckImportText").value, cards);
    if (errors.length || !total) {
      const details = errors.slice(0, 3);
      if (errors.length > 3) details.push("외 " + (errors.length - 3) + "줄을 확인해 주세요.");
      setDeckImportStatus(details.join("\n") || "내보낸 덱 텍스트를 붙여넣어 주세요.", true);
      return;
    }
    deck.clear();
    for (const [key, entry] of entries) deck.set(key, entry);
    activeSavedDeckId = null;
    el.savedDeckName.value = "";
    saveDeck();
    renderDeck();
    render();
    setDeckImportStatus(total + "장을 현재 덱으로 가져왔습니다.");
  }

  function proxyCardMarkup(card, index) {
    const imageUrl = safeUrl(card.imageUrl);
    const image = imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(`${card.name} ${card.cardNo} 프록시 카드 이미지`)}" loading="lazy" />`
      : fallbackMarkup(card);
    return `<button class="proxy-card-tile" type="button" data-proxy-index="${index}" aria-label="${escapeHtml(`${card.name} ${card.cardNo} 프록시 배치에서 제거`)}">${image}</button>`;
  }

  const proxyGuideStyles = `
    .proxy-guides { position: absolute; inset: 0; z-index: 1; pointer-events: none; color: #79caff; }
    .proxy-guide { position: absolute; box-sizing: border-box; }
    .proxy-guide-vertical {
      top: max(0%, calc(50% - 1.5 * var(--proxy-card-height) - var(--proxy-gap-y) - 1%));
      bottom: max(0%, calc(50% - 1.5 * var(--proxy-card-height) - var(--proxy-gap-y) - 1%));
      border-left: 1px solid currentColor; transform: translateX(-50%);
    }
    .proxy-guide-horizontal {
      left: max(0%, calc(50% - 1.5 * var(--proxy-card-width) - var(--proxy-gap-x) - 1.4%));
      right: max(0%, calc(50% - 1.5 * var(--proxy-card-width) - var(--proxy-gap-x) - 1.4%));
      border-top: 1px solid currentColor; transform: translateY(-50%);
    }`;

  function proxyGuideMarkup() {
    return `<div class="proxy-guides" aria-hidden="true">
      <span class="proxy-guide proxy-guide-vertical" style="left:calc(50% - (var(--proxy-card-width) + var(--proxy-gap-x)) / 2)"></span>
      <span class="proxy-guide proxy-guide-vertical" style="left:calc(50% + (var(--proxy-card-width) + var(--proxy-gap-x)) / 2)"></span>
      <span class="proxy-guide proxy-guide-horizontal" style="top:calc(50% - (var(--proxy-card-height) + var(--proxy-gap-y)) / 2)"></span>
      <span class="proxy-guide proxy-guide-horizontal" style="top:calc(50% + (var(--proxy-card-height) + var(--proxy-gap-y)) / 2)"></span>
    </div>`;
  }

  function renderProxy() {
    const { proxyFrame, proxyCarousel, proxyTrack } = el;
    const cardHeight = state.proxy.cardSize * PROXY_CARD_RATIO;
    const frameWidth = Math.max(1, proxyFrame.clientWidth - 14);
    const gap = frameWidth < 420 ? 8 : 12;
    const sliver = Math.max(18, Math.min(46, Math.round(frameWidth * .07)));
    const paperWidth = Math.floor(Math.max(1, Math.min(793.7,
      Math.max(240, window.innerHeight - 400) * 210 / 297,
      frameWidth - (gap + sliver) * 2,
    )));
    proxyCarousel.style.setProperty("--proxy-page-gap", `${gap}px`);
    proxyCarousel.style.setProperty("--proxy-sliver", `${sliver}px`);
    proxyCarousel.style.setProperty("--proxy-page-width", `${paperWidth}px`);
    proxyCarousel.style.setProperty("--proxy-card-width", `${(state.proxy.cardSize / 210) * 100}%`);
    proxyCarousel.style.setProperty("--proxy-card-height", `${(cardHeight / 297) * 100}%`);
    proxyCarousel.style.setProperty("--proxy-gap-x", `${(state.proxy.gapX / 210) * 100}%`);
    proxyCarousel.style.setProperty("--proxy-gap-y", `${(state.proxy.gapY / 297) * 100}%`);
    proxyCarousel.style.setProperty("--proxy-card-width-mm", `${state.proxy.cardSize}mm`);
    proxyCarousel.style.setProperty("--proxy-card-height-mm", `${cardHeight}mm`);
    proxyCarousel.style.setProperty("--proxy-gap-x-mm", `${state.proxy.gapX}mm`);
    proxyCarousel.style.setProperty("--proxy-gap-y-mm", `${state.proxy.gapY}mm`);
    proxyCarousel.dataset.paperTone = state.proxy.paperTone;
    proxyCarousel.classList.toggle("is-normalized", state.proxy.normalize);
    const pages = Math.max(1, Math.ceil(proxyCards.length / 9));
    proxyPage = Math.max(0, Math.min(proxyPage, pages - 1));
    if (proxyContentDirty) {
      proxyTrack.innerHTML = Array.from({ length: pages }, (_, page) => {
        const tiles = proxyCards.slice(page * 9, page * 9 + 9)
          .map((card, index) => proxyCardMarkup(card, page * 9 + index)).join("");
        return `<section class="proxy-paper" aria-label="A4 ${page + 1}페이지">
          <div class="proxy-card-grid">${tiles}</div>${tiles ? proxyGuideMarkup() : ""}
          <button type="button" class="proxy-page-jump" data-proxy-page="${page}" aria-label="A4 ${page + 1}페이지로 이동" hidden></button>
        </section>`;
      }).join("");
      proxyContentDirty = false;
    }
    [...proxyTrack.children].forEach((paper, page) => {
      const current = page === proxyPage;
      paper.classList.toggle("is-current", current);
      paper.dataset.side = page < proxyPage ? "left" : "right";
      paper.firstElementChild.inert = !current;
      paper.lastElementChild.hidden = current || Math.abs(page - proxyPage) !== 1;
    });
    proxyTrack.style.setProperty("--proxy-active-page", proxyPage);
    el.proxyCount.textContent = proxyCards.length;
    $("#proxyPageStatus").textContent = `${proxyPage + 1} / ${pages} 페이지 · 이 페이지 ${Math.min(9, Math.max(0, proxyCards.length - proxyPage * 9))}장`;
    $("#proxyPrevious").disabled = proxyPage === 0;
    $("#proxyNext").disabled = proxyPage >= pages - 1;
    el.proxyToneButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.paperTone === state.proxy.paperTone)));
  }

  function syncProxyLayout() {
    const readNumber = (input, fallback) => Number.isFinite(Number(input.value)) ? Number(input.value) : fallback;
    state.proxy.gapX = Math.max(0, Math.min(20, readNumber(el.proxyGapX, 0)));
    state.proxy.gapY = Math.max(0, Math.min(20, readNumber(el.proxyGapY, 0)));
    const maxCardSize = Math.min(
      (210 - (state.proxy.gapX * 2)) / 3,
      (297 - (state.proxy.gapY * 2)) / (3 * PROXY_CARD_RATIO),
    );
    state.proxy.cardSize = Math.max(20, Math.min(maxCardSize, readNumber(el.proxyCardSize, 63)));
    state.proxy.normalize = el.proxyNormalize.checked;
    writeProxyControls();
    saveProxyLayout();
    renderProxy();
  }

  function addCardToProxy(card) {
    proxyCards.push(card);
    proxyContentDirty = true;
    proxyPage = Math.floor((proxyCards.length - 1) / 9);
    renderProxy();
  }

  function removeCardFromProxy(index) {
    if (!Number.isInteger(index) || !proxyCards[index]) return;
    proxyCards.splice(index, 1);
    proxyContentDirty = true;
    renderProxy();
  }

  function clearProxy() {
    if (!proxyCards.length) return;
    proxyCards.length = 0;
    proxyContentDirty = true;
    proxyPage = 0;
    renderProxy();
  }

  async function printProxy() {
    if (!proxyCards.length) {
      showDeckAlert("인쇄할 카드를 먼저 배치해 주세요.");
      return;
    }

    // 앱의 배경·오버레이와 완전히 분리된 문서를 인쇄한다. 현재 화면의 스타일을
    // 재사용하면 브라우저 인쇄 미리보기에서 A4까지 어둡게 합성되는 문제가 있었다.
    const printWindow = window.open("", "_blank", "popup,width=900,height=1200");
    if (!printWindow) {
      showDeckAlert("인쇄 창을 열지 못했습니다. 브라우저의 팝업 차단을 해제한 뒤 다시 시도해 주세요.");
      return;
    }

    const cardHeight = state.proxy.cardSize * PROXY_CARD_RATIO;
    const paperColor = state.proxy.paperTone === "black" ? "#05070b" : "#ffffff";
    const imageFit = state.proxy.normalize ? "fill" : "contain";
    const cardMarkup = proxyCards.map((card) => {
      const imageUrl = safeUrl(card.imageUrl);
      return `<div class="proxy-card">${imageUrl
        ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(`${card.name} ${card.cardNo}`)}" />`
        : `<div class="missing-card"><strong>${escapeHtml(card.cardNo)}</strong><span>${escapeHtml(card.name)}</span></div>`
      }</div>`;
    });
    const pageMarkup = [];
    for (let start = 0; start < cardMarkup.length; start += 9) {
      pageMarkup.push(`<main class="proxy-page">${cardMarkup.slice(start, start + 9).join("")}${proxyGuideMarkup()}</main>`);
    }

    printWindow.document.open();
    printWindow.document.write(`<!doctype html>
      <html lang="ko">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>디지몬 카드 프록시</title>
          <style>
            @page { size: A4 portrait; margin: 0; }
            * { box-sizing: border-box; }
            html, body { width: 210mm; margin: 0; padding: 0; background: ${paperColor}; }
            body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .proxy-page {
              position: relative;
              --proxy-card-width: ${state.proxy.cardSize}mm;
              --proxy-card-height: ${cardHeight}mm;
              --proxy-gap-x: ${state.proxy.gapX}mm;
              --proxy-gap-y: ${state.proxy.gapY}mm;
              display: grid;
              width: 210mm;
              height: 297mm;
              overflow: hidden;
              grid-template-columns: repeat(3, ${state.proxy.cardSize}mm);
              grid-template-rows: repeat(3, ${cardHeight}mm);
              place-content: center;
              column-gap: ${state.proxy.gapX}mm;
              row-gap: ${state.proxy.gapY}mm;
              background: ${paperColor};
              break-after: page;
              page-break-after: always;
              break-inside: avoid;
            }
            .proxy-page:last-child { break-after: auto; page-break-after: auto; }
            ${proxyGuideStyles}
            .proxy-card { width: ${state.proxy.cardSize}mm; height: ${cardHeight}mm; overflow: hidden; }
            .proxy-card img { display: block; width: 100%; height: 100%; object-fit: ${imageFit}; }
            .missing-card { display: grid; width: 100%; height: 100%; place-content: center; gap: 6px; padding: 8px; border: 1px solid #9aa7b8; background: #f7f9fc; color: #182236; font: 700 12px/1.3 system-ui, sans-serif; text-align: center; }
            .missing-card span { font-weight: 500; }
            @media print { html, body, .proxy-page { background: ${paperColor} !important; } }
          </style>
        </head>
        <body>${pageMarkup.join("")}</body>
      </html>`);
    printWindow.document.close();

    const images = [...printWindow.document.images];
    await Promise.all(images.map((image) => {
      if (image.complete) return image.decode?.().catch(() => undefined);
      return new Promise((resolve) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", resolve, { once: true });
      });
    }));
    printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
    printWindow.focus();
    printWindow.print();
  }

  let deckWide = false;
  let deckEditScroll = { page: 0, panel: 0 };
  let deckLayoutAnimations = [];

  function setDeckWide(wide, animate = true) {
    if (wide === deckWide) return;
    deckLayoutAnimations.forEach((animation) => animation.cancel());
    deckLayoutAnimations = [];
    const tiles = [...el.deckGrid.querySelectorAll(".deck-card-tile")];
    const before = new Map(tiles.map((tile) => [tile, tile.getBoundingClientRect()]));
    if (wide) {
      deckEditScroll = { page: window.scrollY, panel: el.deckWorkbench.scrollTop };
      const gridStyle = getComputedStyle(el.deckGrid);
      // Capture editing dimensions so sharing changes only the column count.
      const width = tiles[0]?.getBoundingClientRect().width || parseFloat(gridStyle.gridTemplateColumns) || 180;
      el.deckGrid.style.setProperty("--deck-share-card-width", `${width}px`);
      el.deckGrid.style.setProperty("--deck-share-gap", gridStyle.gap);
    }
    deckWide = wide;
    document.body.classList.toggle("deck-wide", wide);
    el.toggleDeckLayout.setAttribute("aria-pressed", String(wide));
    el.toggleDeckLayout.textContent = wide ? "편집용 레이아웃으로 돌아가기" : "가로용 레이아웃으로 전환하기";
    if (wide) {
      el.deckWorkbench.scrollTop = 0;
      window.scrollTo({ top: 0, behavior: "instant" });
    } else {
      el.deckGrid.style.removeProperty("--deck-share-card-width");
      el.deckGrid.style.removeProperty("--deck-share-gap");
      window.scrollTo({ top: deckEditScroll.page, behavior: "instant" });
      el.deckWorkbench.scrollTop = deckEditScroll.panel;
    }
    if (!animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timing = { duration: 420, easing: "cubic-bezier(.22,1,.36,1)" };
    for (const tile of tiles) {
      const from = before.get(tile);
      const to = tile.getBoundingClientRect();
      deckLayoutAnimations.push(tile.animate([
        { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` },
        { transform: "translate(0, 0)" },
      ], timing));
    }
    deckLayoutAnimations.push(el.deckWorkbench.animate([{ opacity: .65 }, { opacity: 1 }], timing));
  }

  function setPage(page) {
    if (el.panel.classList.contains("is-open")) closeFilters(false);
    if (deckWide) setDeckWide(false, false);
    state.page = ["deck", "proxy"].includes(page) ? page : "cards";
    const isDeckPage = state.page === "deck";
    const isProxyPage = state.page === "proxy";
    document.body.classList.toggle("deck-mode", isDeckPage);
    document.body.classList.toggle("proxy-mode", isProxyPage);
    el.deckWorkbench.hidden = !isDeckPage;
    el.proxyWorkbench.hidden = !isProxyPage;
    el.pageButtons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.page === state.page)));
    if (isDeckPage) renderDeck();
    if (isProxyPage) renderProxy();
    render();
  }

  function activeFilterEntries() {
    const entries = [];
    if (state.q) entries.push({ key: "q", label: `${state.exactMatch ? "정확 검색" : "검색"}: ${state.q}` });
    if (state.nameQuery) entries.push({ key: "name", label: `이름: ${state.nameQuery}` });
    if (state.topTextQuery) entries.push({ key: "topText", label: `효과: ${state.topTextQuery}` });
    if (state.bottomTextQuery) entries.push({ key: "bottomText", label: `진화원: ${state.bottomTextQuery}` });
    if (state.detailExactMatch && (state.nameQuery || state.topTextQuery || state.bottomTextQuery)) entries.push({ key: "detailExact", label: "세부 검색 정확 일치" });
    for (const color of state.colors) entries.push({ key: `color:${color}`, label: COLORS[color]?.label || color });
    for (const type of state.cardTypes) entries.push({ key: `cardType:${type}`, label: type });
    for (const level of state.levels) entries.push({ key: `level:${level}`, label: `Lv.${level}` });
    if (state.pack) entries.push({ key: "pack", label: state.pack });
    if (state.features) entries.push({ key: "features", label: `특징: ${state.features}` });
    if (state.playMin !== "" || state.playMax !== "") entries.push({ key: "play", label: `등장 ${state.playMin || "0"}–${state.playMax || "∞"}` });
    if (state.evoMin !== "" || state.evoMax !== "") entries.push({ key: "evo", label: `진화 ${state.evoMin || "0"}–${state.evoMax || "∞"}` });
    if (state.includeParallel) entries.push({ key: "parallel", label: "패러렐 포함" });
    return entries;
  }

  function removeFilter(key) {
    if (key === "q") state.q = "";
    else if (key === "name") state.nameQuery = "";
    else if (key === "topText") state.topTextQuery = "";
    else if (key === "bottomText") state.bottomTextQuery = "";
    else if (key === "detailExact") state.detailExactMatch = false;
    else if (key.startsWith("color:")) state.colors.delete(key.split(":")[1]);
    else if (key.startsWith("cardType:")) state.cardTypes.delete(key.slice("cardType:".length));
    else if (key.startsWith("level:")) state.levels.delete(key.slice("level:".length));
    else if (key === "pack") state.pack = "";
    else if (key === "features") state.features = "";
    else if (key === "play") state.playMin = state.playMax = "";
    else if (key === "evo") state.evoMin = state.evoMax = "";
    else if (key === "parallel") state.includeParallel = false;
    state.visible = PAGE_SIZE;
    writeControls();
    render();
  }

  function renderActiveFilters() {
    const entries = activeFilterEntries();
    el.activeFilters.innerHTML = entries.map((entry) => `
      <span class="active-chip">${escapeHtml(entry.label)}
        <button type="button" data-remove-filter="${escapeHtml(entry.key)}" aria-label="${escapeHtml(`${entry.label} 필터 제거`)}">×</button>
      </span>`).join("");
    el.mobileFilterCount.hidden = entries.length === 0;
    el.mobileFilterCount.textContent = entries.length;
  }

  function render() {
    const filtered = getFilteredCards();
    const visible = filtered.slice(0, state.visible);
    el.loading.hidden = true;
    el.error.hidden = true;
    el.empty.hidden = filtered.length > 0;
    el.grid.hidden = filtered.length === 0;
    el.grid.classList.toggle("deck-search-grid", state.page === "deck" || state.page === "proxy");
    el.grid.innerHTML = visible.map(cardMarkup).join("");
    el.resultCount.textContent = filtered.length.toLocaleString("ko-KR");
    el.mobileResultCount.textContent = `${filtered.length.toLocaleString("ko-KR")}장`;
    el.applyResultCount.textContent = `${filtered.length.toLocaleString("ko-KR")}장`;
    const remaining = filtered.length - visible.length;
    el.loadMore.hidden = remaining <= 0;
    el.remaining.textContent = remaining > 0 ? `(${remaining.toLocaleString("ko-KR")}장 남음)` : "";
    renderActiveFilters();
    bindRenderedCards();
    updateUrl();
  }

  function bindRenderedCards() {
    $$(".card-image-shell img", el.grid).forEach((image) => {
      const shell = image.closest(".card-image-shell");
      const done = () => shell?.classList.remove("is-loading");
      if (image.complete) done();
      image.addEventListener("load", done, { once: true });
      image.addEventListener("error", () => {
        const card = cards.find((item) => item.uid === image.closest("[data-card-id]")?.dataset.cardId);
        if (shell && card) shell.innerHTML = `${fallbackMarkup(card)}${card.isParallel ? '<span class="parallel-badge debug-only">PARALLEL</span>' : ""}`;
        done();
      }, { once: true });
    });
  }

  function displayValue(value) {
    return value === null || value === undefined || value === "" ? "-" : value;
  }

  function openCard(card) {
    openedCard = card;
    const imageUrl = safeUrl(card.imageUrl);
    const imageMarkup = imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(`${card.name} ${card.cardNo} 카드 이미지`)}" />`
      : fallbackMarkup(card);
    const isDebugMode = document.documentElement.classList.contains("debug-mode");

    // 기본 모드는 카드 그림만 보는 뷰어다. 상세 정보는 F2 디버그 모드에서만 연다.
    el.dialog.classList.toggle("image-preview", !isDebugMode);
    if (!isDebugMode) {
      el.dialogContent.innerHTML = `<div class="image-preview-layout"><div class="dialog-image">${imageMarkup}</div></div>`;
      if (!el.dialog.open) el.dialog.showModal();
      return;
    }

    const evo = (card.evolutionRequirements || []).map((requirement) => requirement.raw || requirement.cost).filter(Boolean).join(" / ") || "-";
    const officialUrl = safeUrl(card.sourceUrl);
    const ocr = card.ocrSupplement;
    const ocrLines = ocr?.missingLines || [];
    const rawOcrLines = ocr?.rawLines || [];
    const ocrSourceLabel = ocr?.sourceVariant === "parallel-fallback" ? "패러렐에서 대체 추출" : "일반판에서 추출";
    el.dialogContent.innerHTML = `
      <div class="dialog-layout">
        <div class="dialog-image">
          ${imageMarkup}
        </div>
        <div class="dialog-info debug-only">
          <p class="eyebrow">${escapeHtml(card.cardNo)} ${card.isParallel ? "· PARALLEL" : ""}</p>
          <h2>${escapeHtml(card.name)}</h2>
          <div class="dialog-subtitle">
            <span>${escapeHtml(card.rarity || "-")}</span>
            <span>${escapeHtml(card.cardType || "-")}</span>
            ${card.level ? `<span>Lv.${escapeHtml(card.level)}</span>` : ""}
            ${(card.colors || []).map((color) => `<span>${escapeHtml(COLORS[color]?.label || color)}</span>`).join("")}
          </div>
          <dl class="detail-grid">
            <div><dt>형태</dt><dd>${escapeHtml(displayValue(card.form))}</dd></div>
            <div><dt>속성</dt><dd>${escapeHtml(displayValue(card.attribute))}</dd></div>
            <div><dt>유형</dt><dd>${escapeHtml((card.traits || []).join(" / ") || "-")}</dd></div>
            <div><dt>DP</dt><dd>${escapeHtml(displayValue(card.dp))}</dd></div>
            <div><dt>등장 코스트</dt><dd>${escapeHtml(displayValue(card.playCost))}</dd></div>
            <div><dt>진화 코스트</dt><dd>${escapeHtml(evo)}</dd></div>
            <div><dt>희귀도</dt><dd>${escapeHtml(displayValue(card.rarity))}</dd></div>
            <div><dt>수록 상품</dt><dd>${escapeHtml(displayValue(card.pack))}</dd></div>
        </dl>
        ${card.topText && card.topText !== "-" ? `<div class="effect-box"><h3>상단 텍스트</h3><p>${escapeHtml(card.topText)}</p></div>` : ""}
          ${card.bottomText && card.bottomText !== "-" ? `<div class="effect-box"><h3>하단 텍스트</h3><p>${escapeHtml(card.bottomText)}</p></div>` : ""}
          <div class="effect-box ocr-box">
            <div class="ocr-box-heading">
              <h3>OCR 원문</h3>
              <span>${ocr ? `${escapeHtml(ocrSourceLabel)} · ${rawOcrLines.length}줄` : "아직 OCR하지 않음"}</span>
            </div>
            ${!ocr ? `<p>이 카드에는 아직 OCR 결과가 없습니다. 카드 갱신 후 OCR을 실행하면 이곳에 원문이 표시됩니다.</p>` : ocr.error ? `<p>OCR 처리 오류: ${escapeHtml(ocr.error)}</p>` : rawOcrLines.length ? `<ul class="ocr-lines">${rawOcrLines.map((line) => `<li><span>${escapeHtml(line.text)}</span><small>인식 ${Math.round(Number(line.confidence || 0) * 100)}%</small></li>`).join("")}</ul>` : `<p>읽어 낸 OCR 원문이 없습니다.</p>`}
            ${ocr && ocrLines.length ? `<details class="ocr-raw"><summary>검색에 보충한 후보 ${ocrLines.length}줄 보기</summary><ul>${ocrLines.map((line) => `<li>${escapeHtml(line.text)}</li>`).join("")}</ul></details>` : ""}
          </div>
          ${officialUrl ? `<a class="official-link" href="${escapeHtml(officialUrl)}" target="_blank" rel="noreferrer">공식 페이지에서 보기 ↗</a>` : ""}
        </div>
      </div>`;
    if (!el.dialog.open) el.dialog.showModal();
  }

  function syncStateFromControls() {
    state.q = el.keyword.value.trim();
    state.exactMatch = el.exactMatch.checked;
    state.detailExactMatch = el.detailExactMatch.checked;
    state.nameQuery = el.nameKeyword.value.trim();
    state.topTextQuery = el.topTextKeyword.value.trim();
    state.bottomTextQuery = el.bottomTextKeyword.value.trim();
    state.pack = el.pack.value;
    state.features = el.features.value.trim();
    state.playMin = el.playMin.value;
    state.playMax = el.playMax.value;
    state.evoMin = el.evoMin.value;
    state.evoMax = el.evoMax.value;
    state.includeParallel = el.parallel.checked;
    state.sort = el.sort.value;
    state.visible = PAGE_SIZE;
    render();
  }

  function resetFilters() {
    Object.assign(state, {
      q: "", exactMatch: false, detailExactMatch: false, nameQuery: "", topTextQuery: "", bottomTextQuery: "", colorMode: "any", pack: "", features: "",
      playMin: "", playMax: "", evoMin: "", evoMax: "", includeParallel: false,
      visible: PAGE_SIZE,
    });
    state.colors.clear();
    state.cardTypes.clear();
    state.levels.clear();
    writeControls();
    render();
  }

  function openFilters() {
    el.panel.classList.add("is-open");
    el.backdrop.hidden = false;
    document.body.classList.add("filter-open");
    $("#closeFilters").focus();
  }

  function closeFilters(restoreFocus = true) {
    el.panel.classList.remove("is-open");
    el.backdrop.hidden = true;
    document.body.classList.remove("filter-open");
    if (restoreFocus) $("#openFilters").focus();
  }

  function bindEvents() {
    let debounce;
    let consumeBackButtonRelease = false;
    let backButtonResetTimer;
    const closeCardDialog = () => {
      if (el.dialog.open) el.dialog.close();
      openedCard = null;
    };
    const closeDeckAlert = () => {
      if (el.deckAlert.open) el.deckAlert.close();
    };
    [el.keyword, el.nameKeyword, el.topTextKeyword, el.bottomTextKeyword, el.features, el.playMin, el.playMax, el.evoMin, el.evoMax].forEach((input) => {
      input.addEventListener("input", () => {
        clearTimeout(debounce);
        debounce = setTimeout(syncStateFromControls, 170);
      });
    });
    [el.exactMatch, el.detailExactMatch, el.pack, el.parallel, el.sort].forEach((control) => control.addEventListener("change", syncStateFromControls));
    el.colorFilters.addEventListener("click", (event) => {
      const button = event.target.closest("[data-color]");
      if (!button) return;
      const color = button.dataset.color;
      state.colors.has(color) ? state.colors.delete(color) : state.colors.add(color);
      state.visible = PAGE_SIZE;
      writeControls();
      render();
    });
    el.cardTypeFilters.addEventListener("click", (event) => {
      const button = event.target.closest("[data-card-type]");
      if (!button) return;
      const type = button.dataset.cardType;
      state.cardTypes.has(type) ? state.cardTypes.delete(type) : state.cardTypes.add(type);
      state.visible = PAGE_SIZE;
      writeControls();
      render();
    });
    el.levelFilters.addEventListener("click", (event) => {
      const button = event.target.closest("[data-level]");
      if (!button) return;
      const level = button.dataset.level;
      state.levels.has(level) ? state.levels.delete(level) : state.levels.add(level);
      state.visible = PAGE_SIZE;
      writeControls();
      render();
    });
    $$("[data-color-mode]").forEach((button) => button.addEventListener("click", () => {
      state.colorMode = button.dataset.colorMode;
      writeControls();
      render();
    }));
    el.activeFilters.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-filter]");
      if (button) removeFilter(button.dataset.removeFilter);
    });
    el.grid.addEventListener("click", (event) => {
      const tile = event.target.closest("[data-card-id]");
      const card = cards.find((item) => item.uid === tile?.dataset.cardId);
      if (!card) return;
      if (state.page === "deck") addCardToDeck(card);
      else if (state.page === "proxy") addCardToProxy(card);
      else openCard(card);
    });
    el.grid.addEventListener("contextmenu", (event) => {
      if (!["deck", "proxy"].includes(state.page)) return;
      const tile = event.target.closest("[data-card-id]");
      const card = cards.find((item) => item.uid === tile?.dataset.cardId);
      if (!card) return;
      event.preventDefault();
      openCard(card);
    });
    el.deckGrid.addEventListener("click", (event) => {
      const tile = event.target.closest("[data-deck-card-key]");
      if (tile) removeCardFromDeck(tile.dataset.deckCardKey);
    });
    el.deckGrid.addEventListener("contextmenu", (event) => {
      const tile = event.target.closest("[data-deck-card-key]");
      const entry = deck.get(tile?.dataset.deckCardKey);
      if (!entry) return;
      event.preventDefault();
      openCard(entry.card);
    });
    el.proxyTrack.addEventListener("click", (event) => {
      const page = event.target.closest("[data-proxy-page]");
      if (page) {
        proxyPage = Number(page.dataset.proxyPage);
        el.proxyCarousel.focus({ preventScroll: true });
        renderProxy();
        return;
      }
      const tile = event.target.closest("[data-proxy-index]");
      if (tile) removeCardFromProxy(Number(tile.dataset.proxyIndex));
    });
    el.proxyTrack.addEventListener("contextmenu", (event) => {
      const tile = event.target.closest("[data-proxy-index]");
      const card = proxyCards[Number(tile?.dataset.proxyIndex)];
      if (!card) return;
      event.preventDefault();
      openCard(card);
    });
    el.pageButtons.forEach((button) => button.addEventListener("click", () => {
      setPage(button.dataset.page);
    }));
    $("#resetFilters").addEventListener("click", resetFilters);
    $("#sidebarResetFilters").addEventListener("click", resetFilters);
    $("#emptyReset").addEventListener("click", resetFilters);
    el.clearDeck.addEventListener("click", clearDeck);
    el.toggleDeckLayout.addEventListener("click", () => setDeckWide(!deckWide));
    $("#openDeckSave").addEventListener("click", openDeckSave);
    $("#openDeckLibrary").addEventListener("click", () => openDeckLibrary());
    $("#deckSaveForm").addEventListener("submit", saveNamedDeck);
    $("#deckOverwriteForm").addEventListener("submit", (event) => saveNamedDeck(event, true));
    $("#closeDeckSave").addEventListener("click", () => el.deckSaveDialog.close());
    bindDeckModalBackdrop(el.deckSaveDialog);
    $("#closeDeckLibrary").addEventListener("click", () => el.deckLibrary.close());
    $("#downloadDeckBackup").addEventListener("click", downloadDeckBackup);
    $("#openDeckRestore").addEventListener("click", () => $("#deckRestoreFile").click());
    $("#deckRestoreFile").addEventListener("change", async (event) => {
      const [file] = event.target.files;
      if (file) await restoreDeckBackup(file);
      event.target.value = "";
    });
    bindDeckModalBackdrop(el.deckLibrary);
    el.savedDeckList.addEventListener("click", (event) => {
      const rename = event.target.closest("[data-rename-deck]");
      if (rename) {
        const form = rename.closest(".saved-deck-row").querySelector(".deck-rename-form");
        form.hidden = false;
        form.querySelector("input").focus();
        return;
      }
      const cancel = event.target.closest("[data-cancel-rename]");
      if (cancel) { cancel.closest("form").hidden = true; return; }
      const load = event.target.closest("[data-load-deck]");
      if (load) { loadNamedDeck(load.dataset.loadDeck); return; }
      const remove = event.target.closest("[data-delete-deck]");
      if (!remove) return;
      try {
        const saved = readDeckLibrary();
        const item = saved.find((entry) => entry.id === remove.dataset.deleteDeck);
        if (!item || !window.confirm(`‘${item.name}’ 덱을 저장 목록에서 삭제할까요?`)) return;
        localStorage.setItem(DECK_LIBRARY_KEY, JSON.stringify(saved.filter((entry) => entry.id !== item.id)));
        renderDeckLibrary();
        el.deckLibraryStatus.textContent = `‘${item.name}’ 덱을 삭제했습니다.`;
      } catch { el.deckLibraryStatus.textContent = "저장된 덱을 삭제하지 못했습니다."; }
    });
    el.proxyClear.addEventListener("click", clearProxy);
    $("#proxyPrevious").addEventListener("click", () => { proxyPage -= 1; renderProxy(); });
    $("#proxyNext").addEventListener("click", () => { proxyPage += 1; renderProxy(); });
    $("#openDeckExport").addEventListener("click", openDeckExport);
    $("#closeDeckExport").addEventListener("click", () => $("#deckExportDialog").close());
    bindDeckModalBackdrop($("#deckExportDialog"));
    const deckImportDialog = $("#deckImportDialog");
    $("#openDeckImport").addEventListener("click", openDeckImport);
    $("#closeDeckImport").addEventListener("click", () => deckImportDialog.close());
    $("#deckImportForm").addEventListener("submit", importDeck);
    $("#deckImportText").addEventListener("input", () => setDeckImportStatus(""));
    bindDeckModalBackdrop(deckImportDialog);
    $("#copyDeckExport").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText($("#deckExportText").value); $("#deckExportStatus").textContent = "복사했습니다. Aegis의 덱 가져오기에 붙여넣으세요."; }
      catch { $("#deckExportText").focus(); $("#deckExportText").select(); $("#deckExportStatus").textContent = "자동 복사가 차단됐습니다. 선택된 텍스트를 Ctrl+C로 복사해 주세요."; }
    });
    $("#downloadDeckExport").addEventListener("click", () => {
      const url = URL.createObjectURL(new Blob([$("#deckExportText").value], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url; link.download = "digimon-deck.txt"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $("#deckExportStatus").textContent = "TXT 파일을 저장했습니다.";
    });
    [el.proxyCardSize, el.proxyGapX, el.proxyGapY, el.proxyNormalize].forEach((control) => {
      control.addEventListener("change", syncProxyLayout);
    });
    el.proxyToneButtons.forEach((button) => button.addEventListener("click", () => {
      state.proxy.paperTone = button.dataset.paperTone;
      saveProxyLayout();
      renderProxy();
    }));
    el.printProxy.addEventListener("click", printProxy);
    window.addEventListener("resize", () => {
      if (window.innerWidth > 880 && el.panel.classList.contains("is-open")) closeFilters(false);
      if (state.page === "proxy") renderProxy();
    });
    el.loadMore.addEventListener("click", () => { state.visible += PAGE_SIZE; render(); });
    el.deckFilterButton.addEventListener("click", openFilters);
    $("#openFilters").addEventListener("click", openFilters);
    $("#closeFilters").addEventListener("click", closeFilters);
    $("#applyFilters").addEventListener("click", closeFilters);
    el.backdrop.addEventListener("click", closeFilters);
    $("#closeDialog").addEventListener("click", closeCardDialog);
    el.dialog.addEventListener("click", (event) => { if (event.target === el.dialog) closeCardDialog(); });
    $("#closeDeckAlert").addEventListener("click", closeDeckAlert);
    el.deckAlert.addEventListener("click", (event) => { if (event.target === el.deckAlert) closeDeckAlert(); });
    document.addEventListener("pointerdown", (event) => {
      if (!el.deckAlert.open || event.button !== 0) return;
      if (!event.target.closest(".deck-alert-card")) closeDeckAlert();
    }, true);
    document.addEventListener("pointerdown", (event) => {
      if (!el.dialog.open || !el.dialog.classList.contains("image-preview") || event.button !== 0) return;
      // 투명한 팝업의 전체 영역이 아니라 실제 카드 이미지 바깥을 눌렀을 때 닫는다.
      if (!event.target.closest(".dialog-image, #closeDialog")) closeCardDialog();
    }, true);
    document.addEventListener("mousedown", (event) => {
      // 일반적인 마우스 4번(뒤로가기)은 DOM에서 button 3이다.
      if (!el.dialog.open || event.button !== 3) return;
      event.preventDefault();
      event.stopPropagation();
      consumeBackButtonRelease = true;
      clearTimeout(backButtonResetTimer);
      backButtonResetTimer = setTimeout(() => { consumeBackButtonRelease = false; }, 500);
      closeCardDialog();
    }, true);
    document.addEventListener("mouseup", (event) => {
      if (event.button !== 3 || !consumeBackButtonRelease) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    document.addEventListener("auxclick", (event) => {
      if (event.button !== 3 || !consumeBackButtonRelease) return;
      event.preventDefault();
      event.stopPropagation();
      consumeBackButtonRelease = false;
      clearTimeout(backButtonResetTimer);
    }, true);
    el.savedDeckList.addEventListener("submit", (event) => {
      const form = event.target.closest("[data-rename-form]");
      if (!form) return;
      event.preventDefault();
      const name = form.querySelector("input").value.trim();
      if (!name) { el.deckLibraryStatus.textContent = "덱 이름을 입력해 주세요."; return; }
      try {
        const saved = readDeckLibrary();
        const item = saved.find((entry) => entry.id === form.dataset.renameForm);
        if (!item) return;
        item.name = name;
        item.updatedAt = new Date().toISOString();
        localStorage.setItem(DECK_LIBRARY_KEY, JSON.stringify(saved));
        renderDeckLibrary();
        el.deckLibraryStatus.textContent = `덱 이름을 ‘${name}’(으)로 변경했습니다.`;
      } catch { el.deckLibraryStatus.textContent = "덱 이름을 변경하지 못했습니다."; }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "F2") {
        event.preventDefault();
        const enabled = document.documentElement.classList.toggle("debug-mode");
        document.documentElement.dataset.debugMode = String(enabled);
        document.title = enabled ? "디지몬 카드 검색기 · DEBUG" : "디지몬 카드 검색기";
        if (el.dialog.open && openedCard) openCard(openedCard);
        return;
      }
      if (event.key === "/" && !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        event.preventDefault();
        el.keyword.focus();
      }
    });
  }

  function init() {
    el.loading.hidden = false;
    if (!cards.length) {
      el.loading.hidden = true;
      el.error.hidden = false;
      el.errorMessage.textContent = "data/cards.js가 비어 있습니다. sync_cards.py를 먼저 실행해 주세요.";
      el.dataStatus.textContent = "데이터 없음";
      return;
    }
    buildFilters();
    readUrlState();
    writeControls();
    restoreProxyLayout();
    bindEvents();
    restoreDeck();
    renderDeck();
    const generated = payload.meta?.generatedAt ? new Date(payload.meta.generatedAt).toLocaleString("ko-KR") : "날짜 미상";
    el.dataStatus.textContent = `${cards.length.toLocaleString("ko-KR")}장 · ${generated}`;
    render();
  }

  init();
})();
