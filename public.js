const postsList = document.getElementById("posts-list");
const criticPagination = document.getElementById("critic-pagination");
const previousPosts = document.getElementById("previous-posts");
const nextPosts = document.getElementById("next-posts");
const postsPageLabel = document.getElementById("posts-page-label");
const watchedList = document.getElementById("watched-list");
const watchedCount = document.getElementById("watched-count");
const watchedPrevious = document.getElementById("watched-previous");
const watchedNext = document.getElementById("watched-next");
const modal = document.getElementById("critic-modal");
const modalContent = document.getElementById("modal-content");
const filmModal = document.getElementById("film-modal");
const filmModalContent = document.getElementById("film-modal-content");
const featuredReview = document.getElementById("featured-review");
const titleLanguageButtons = document.querySelectorAll("[data-title-language]");

const siteHeader = document.querySelector(".site-header");
const mastheadPanel = document.getElementById("masthead-panel");
const mastheadToggle = document.querySelector(".masthead-toggle");
const mastheadFallback = document.querySelector(".running-brand-fallback");
const hoverAvailable = window.matchMedia("(hover: hover) and (pointer: fine)");
let mastheadPinned = false;

function setMastheadOpen(open) {
  mastheadPanel.classList.toggle("is-open", open);
  mastheadPanel.inert = !open;
  mastheadToggle.setAttribute("aria-expanded", String(open));
  mastheadToggle.setAttribute("aria-label", `my-cinematek — ${open ? "fermer" : "ouvrir"} la couverture et le sommaire`);
}

siteHeader.classList.add("is-disclosure");
setMastheadOpen(false);
mastheadFallback.hidden = true;
mastheadToggle.hidden = false;

mastheadToggle.addEventListener("pointerenter", (event) => {
  if (hoverAvailable.matches && event.pointerType !== "touch") setMastheadOpen(true);
});
mastheadToggle.addEventListener("click", () => {
  mastheadPinned = !mastheadPinned;
  setMastheadOpen(mastheadPinned);
});
siteHeader.addEventListener("pointerleave", () => {
  if (!mastheadPinned && !mastheadPanel.contains(document.activeElement)) setMastheadOpen(false);
});
siteHeader.querySelector(".running-head").addEventListener("pointerover", (event) => {
  if (event.target.closest(".running-nav, .title-language-toggle, .theme-toggle") && !mastheadPinned && !mastheadPanel.contains(document.activeElement)) {
    setMastheadOpen(false);
  }
});
siteHeader.querySelector(".running-head").addEventListener("pointerdown", (event) => {
  if (!mastheadToggle.contains(event.target)) {
    mastheadPinned = false;
    setMastheadOpen(false);
  }
});
siteHeader.addEventListener("focusout", (event) => {
  if (!siteHeader.contains(event.relatedTarget)) {
    mastheadPinned = false;
    setMastheadOpen(false);
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!siteHeader.contains(event.target)) {
    mastheadPinned = false;
    setMastheadOpen(false);
  }
});
mastheadPanel.addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    mastheadPinned = false;
    setMastheadOpen(false);
    mastheadToggle.focus();
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && mastheadPanel.classList.contains("is-open")) {
    const focusWasInPanel = mastheadPanel.contains(document.activeElement);
    mastheadPinned = false;
    setMastheadOpen(false);
    if (focusWasInPanel) mastheadToggle.focus();
  }
});

let watchedItems = [];
let watchedOffset = 0;
let watchedLoading = false;
let hasMoreWatched = true;
let criticPage = 1;
let criticHasNextPage = false;
let criticLoading = false;
let titleLanguage = localStorage.getItem("my-cinematek-title-language") || "fr";
let currentFeaturedPost = null;
let currentDiaryPosts = [];
let activeModalPost = null;
let filmModalRequestId = 0;
const CRITICS_PER_PAGE = 6;
const WATCHED_PER_BATCH = 12;
const criticPageCache = new Map();
const MAX_CACHED_CRITIC_PAGES = 3;
const REVEAL_SELECTOR = ".une-story, .review-card";
const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let revealObserver = null;
let modalReturnFocus = null;
let filmModalReturnFocus = null;

/* Stagger elements into view as they are scrolled to. Falls back to showing
   everything at once when IntersectionObserver or motion is unavailable. */
function observeReveals(container) {
  const root = container || document;
  const candidates = [...root.querySelectorAll(REVEAL_SELECTOR)];
  if (root.matches?.(REVEAL_SELECTOR)) candidates.unshift(root);
  const targets = candidates.filter((element) => !element.classList.contains("is-visible"));
  if (!targets.length) return;
  targets.forEach((element) => element.classList.add("reveal"));
  if (prefersReducedMotion?.matches || typeof IntersectionObserver === "undefined") {
    targets.forEach((element) => element.classList.add("is-visible"));
    return;
  }
  if (!revealObserver) {
    revealObserver = new IntersectionObserver((entries, observer) => {
      entries.filter((entry) => entry.isIntersecting).forEach((entry, index) => {
        entry.target.style.setProperty("--reveal-index", String(index));
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.1 });
  }
  targets.forEach((element) => revealObserver.observe(element));
}

function escapeHtml(value = "") {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#039;");
}
function money(value) { return value ? `${Number(value).toLocaleString("fr-FR")} $` : "Non renseigné"; }
function formatDate(value) {
  const parts = String(value || "").split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value || "";
}
function ratingTone(value) {
  const score = Number(value);
  if (!Number.isFinite(score)) return "164, 166, 161";
  const stops = [[0, [225, 92, 92]], [5, [239, 188, 94]], [10, [119, 185, 135]]];
  const boundedScore = Math.max(0, Math.min(10, score));
  const start = boundedScore < 5 ? stops[0] : stops[1];
  const end = boundedScore < 5 ? stops[1] : stops[2];
  const progress = (boundedScore - start[0]) / (end[0] - start[0]);
  return start[1].map((channel, index) => Math.round(channel + (end[1][index] - channel) * progress)).join(", ");
}
function venueLabel(venue) {
  if (!venue || !venue.name) return "";
  const label = escapeHtml(venue.name);
  return venue.location && /^https?:\/\//i.test(venue.location) ? `<a href="${escapeHtml(venue.location)}" target="_blank" rel="noreferrer">${label}</a>` : label;
}

function venueButton(venue) {
  if (!venue || !venue.name) return "";
  const label = escapeHtml(venue.name);
  return venue.location && /^https?:\/\//i.test(venue.location)
    ? `<a class="venue-map-button" href="${escapeHtml(venue.location)}" target="_blank" rel="noreferrer"><span aria-hidden="true">⌖</span>${label}</a>`
    : label;
}
function movieTitleFor(item) {
  const film = item?.film || item || {};
  if (titleLanguage === "original") return film.originalTitle || film.original_title || item?.movieTitle || film.title || "Film";
  return film.title || item?.movieTitle || film.originalTitle || "Film";
}
function posterFor(item) {
  const film = item?.film || item || {};
  return titleLanguage === "original" ? film.posterOriginal || film.poster || film.posterFr : film.posterFr || film.poster || film.posterOriginal;
}
function refreshTitleLanguage() {
  titleLanguageButtons.forEach((button) => {
    const active = button.dataset.titleLanguage === titleLanguage;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  if (currentFeaturedPost) renderFeaturedReview(currentFeaturedPost);
  renderDiary(currentDiaryPosts);
  renderWatched(watchedItems);
  if (!modal.hidden && activeModalPost) openModal(activeModalPost, false);
}
function sortPosts(posts) { return [...posts].sort((a, b) => new Date(b.date) - new Date(a.date)); }
async function loadPosts(offset = 0, limit = CRITICS_PER_PAGE) {
  const cacheKey = `${offset}:${limit}`;
  if (criticPageCache.has(cacheKey)) return criticPageCache.get(cacheKey);
  const request = (async () => {
    const response = await fetch(`/api/posts?limit=${limit}&offset=${offset}&fresh=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Les critiques n’ont pas pu être chargées.");
    const text = await response.text();
    if (!text.trim()) throw new Error("L’archive des critiques a renvoyé une réponse vide.");
    return JSON.parse(text);
  })();
  criticPageCache.set(cacheKey, request);
  if (criticPageCache.size > MAX_CACHED_CRITIC_PAGES) {
    criticPageCache.delete(criticPageCache.keys().next().value);
  }
  try {
    return await request;
  } catch (error) {
    if (criticPageCache.get(cacheKey) === request) criticPageCache.delete(cacheKey);
    throw error;
  }
}
async function loadPost(postId) {
  const response = await fetch(`/api/posts/${postId}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Cette critique n’est plus disponible.");
  return response.json();
}
async function loadWatched(offset = 0, limit = 8) {
  const response = await fetch(`/api/watched?limit=${limit}&offset=${offset}&fresh=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Les visionnages récents n’ont pas pu être chargés.");
  return response.json();
}
function technicalFacts(film) {
  return `<div class="technical-grid"><span>Réalisation<strong>${escapeHtml(film.director || "Non renseignée")}</strong></span><span>Distribution<strong>${escapeHtml((film.cast || []).join(", ") || "Non renseignée")}</strong></span><span>Durée<strong>${film.runtime ? `${film.runtime} min` : "Non renseignée"}</strong></span><span>Budget<strong>${money(film.budget)}</strong></span><span>Genres<strong>${escapeHtml((film.genres || []).join(", ") || "Non renseignés")}</strong></span><span>Pays<strong>${escapeHtml((film.countries || []).join(", ") || "Non renseigné")}</strong></span></div>`;
}
function filmDetailsMarkup(film) {
  const poster = posterFor(film);
  const year = film.year || (film.releaseDate || "").slice(0, 4);
  return `<div class="film-details"><div class="film-details-heading">${poster ? `<img class="film-details-poster" src="${escapeHtml(poster)}" alt="Affiche de ${escapeHtml(movieTitleFor(film))}" />` : ""}<div><p class="eyebrow">détails du film</p><h2 id="film-modal-title">${escapeHtml(movieTitleFor(film))}</h2>${year ? `<p class="critic-film-title">${escapeHtml(year)}</p>` : ""}${film.tagline ? `<p class="film-tagline">${escapeHtml(film.tagline)}</p>` : ""}</div></div>${technicalFacts(film)}${film.overview ? `<section class="film-overview-block"><p class="eyebrow">synopsis</p><p>${escapeHtml(film.overview)}</p></section>` : ""}${film.homepage ? `<a class="venue-map-button film-homepage" href="${escapeHtml(film.homepage)}" target="_blank" rel="noreferrer">Voir la fiche officielle</a>` : ""}</div>`;
}
async function openFilmModal(film, trigger = null) {
  const requestId = ++filmModalRequestId;
  if (trigger) filmModalReturnFocus = trigger;
  filmModalContent.innerHTML = filmDetailsMarkup(film || {});
  filmModal.hidden = false;
  document.body.classList.add("modal-open");
  filmModal.querySelector(".modal-close").focus();
  const details = await loadFilmDetails(film);
  if (!filmModal.hidden && requestId === filmModalRequestId) {
    filmModalContent.innerHTML = filmDetailsMarkup(details || {});
  }
}
function closeFilmModal() {
  filmModalRequestId += 1;
  filmModal.hidden = true;
  if (modal.hidden) document.body.classList.remove("modal-open");
  const target = filmModalReturnFocus;
  filmModalReturnFocus = null;
  if (target?.isConnected) target.focus();
  else if (!modal.hidden) modal.querySelector(".modal-close")?.focus();
}

async function loadFilmDetails(film) {
  if (!film?.id) return film;
  try {
    const response = await fetch(`/api/movie?id=${film.id}`);
    if (response.ok) return { ...film, ...(await response.json()) };
  } catch { /* Keep the stored film data as a fallback. */ }
  return film;
}

function viewingContextMarkup(post) {
  const place = venueButton(post.venue) || escapeHtml(post.context || "Chez soi");
  const context = post.context ? `<span class="viewing-context-note"><strong>contexte</strong> ${escapeHtml(post.context)}</span>` : "";
  return `<aside class="viewing-context"><p class="eyebrow">séance</p><div class="viewing-context-line"><span>${escapeHtml(formatDate(post.date))}</span><span>${place}</span>${context}</div></aside>`;
}

function criticShareUrl(post) {
  const url = new URL(window.location.href);
  url.search = `?review=${encodeURIComponent(post.id)}`;
  url.hash = "";
  return url.toString();
}

function drawStoryText(context, text, x, y, maxWidth, lineHeight, maxLines = 4) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  words.forEach((word) => {
    const candidate = line ? `${line} ${word}` : word;
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  });
  if (line) lines.push(line);
  const visible = lines.slice(0, maxLines);
  visible.forEach((lineText, index) => context.fillText(lineText, x, y + index * lineHeight));
  return visible;
}

function storyPlainText(value, maxChars = Infinity) {
  const clean = String(value || "")
    .replace(/\[spoiler\][\s\S]*?\[\/spoiler\]/gi, " ")
    .replace(/\[\/?spoiler\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars).replace(/\s+\S*$/, "")}…`;
}

function roundedRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function drawLetterSpacingText(context, text, x, y, spacing) {
  let cursor = x;
  Array.from(text).forEach((character) => {
    context.fillText(character, cursor, y);
    cursor += context.measureText(character).width + spacing;
  });
}

function storyPalette() {
  const dark = document.documentElement.dataset.theme === "dark";
  return dark
    ? { paper: "#15110e", deep: "#1e1915", ink: "#f1ece2", muted: "#a29b90", brick: "#d47156", rule: "rgba(241, 236, 226, 0.24)" }
    : { paper: "#f1ece2", deep: "#e6dfd0", ink: "#16130f", muted: "#6d665c", brick: "#9a3b26", rule: "rgba(22, 19, 15, 0.22)" };
}

function drawStoryStars(context, rating, x, y, palette, scaleFactor = 1) {
  const boundedRating = Math.max(0, Math.min(10, Number(rating) || 0));
  const halfStarSteps = Math.round(boundedRating);
  const outerRadius = 23 * scaleFactor;
  const innerRadius = 10 * scaleFactor;
  const step = 58 * scaleFactor;

  for (let index = 0; index < 5; index += 1) {
    const centerX = x + index * step;
    const centerY = y;
    const points = [];
    for (let point = 0; point < 10; point += 1) {
      const angle = -Math.PI / 2 + point * Math.PI / 5;
      const radius = point % 2 === 0 ? outerRadius : innerRadius;
      points.push([centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius]);
    }

    const tracePath = () => {
      context.beginPath();
      points.forEach(([pointX, pointY], pointIndex) => {
        if (pointIndex === 0) context.moveTo(pointX, pointY);
        else context.lineTo(pointX, pointY);
      });
      context.closePath();
    };

    tracePath();
    context.fillStyle = palette.rule;
    context.fill();

    if (halfStarSteps > index * 2) {
      context.save();
      if (halfStarSteps === index * 2 + 1) {
        context.beginPath();
        context.rect(centerX - outerRadius, centerY - outerRadius, outerRadius, outerRadius * 2);
        context.clip();
      }
      tracePath();
      context.fillStyle = palette.brick;
      context.fill();
      context.restore();
    }

    tracePath();
    context.strokeStyle = palette.brick;
    context.lineWidth = 2 * scaleFactor;
    context.stroke();
  }
}

function loadStoryPoster(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url.startsWith("/") ? url : `/api/poster?url=${encodeURIComponent(url)}`;
  });
}

/* Renders the 9:16 story vignette like a printed review page: masthead,
   headline, poster column, rating/fiche/extract column and pull quote.
   Used for both the live preview in the critic modal and the shared PNG. */
async function renderStoryCanvas(post, customText = "") {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const context = canvas.getContext("2d");
  const palette = storyPalette();
  const sans = "'Instrument Sans', 'Segoe UI', Arial, sans-serif";
  const serif = "'Source Serif 4', Georgia, serif";
  const film = post.film || {};
  const margin = 80;
  const width = 920;
  const date = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric" }).format(new Date());
  const ratingValue = Number(post.rating);
  const ratingLabel = Number.isFinite(ratingValue) ? ratingValue.toFixed(1).replace(".", ",") : "--";

  const hairline = (y, x = margin, w = width) => {
    context.fillStyle = palette.rule;
    context.fillRect(x, y, w, 2);
  };
  const kicker = (text, x, y) => {
    context.fillStyle = palette.brick;
    context.font = `600 18px ${sans}`;
    drawLetterSpacingText(context, text, x, y, 3);
  };

  context.fillStyle = palette.paper;
  context.fillRect(0, 0, canvas.width, canvas.height);

  /* Folio and nameplate. */
  context.fillStyle = palette.muted;
  context.font = `600 18px ${sans}`;
  drawLetterSpacingText(context, "LA REVUE · CINÉMA", margin, 88, 3);
  context.textAlign = "right";
  context.fillText(date.toUpperCase(), margin + width, 88);
  context.textAlign = "left";
  hairline(108);

  context.textAlign = "center";
  context.fillStyle = palette.ink;
  context.font = `200 88px ${serif}`;
  context.fillText("my-cinematek", 540, 198);
  context.textAlign = "left";
  context.fillStyle = palette.ink;
  context.fillRect(margin, 222, width, 3);
  context.fillStyle = palette.brick;
  context.fillRect(margin, 222, 140, 3);
  hairline(232);

  kicker("À LA UNE · CRITIQUE", margin, 276);
  context.textAlign = "right";
  context.fillStyle = palette.muted;
  context.font = `italic 22px ${serif}`;
  context.fillText(String(film.year || "2026"), margin + width, 276);
  context.textAlign = "left";

  /* Cover headline and deck. */
  let y = 355;
  context.fillStyle = palette.ink;
  context.font = `300 78px ${serif}`;
  const titleLines = drawStoryText(context, movieTitleFor(post), margin, y, width, 82, 2);
  y += titleLines.length * 82 + 14;

  context.fillStyle = palette.muted;
  context.font = `italic 300 28px ${serif}`;
  const deckLines = drawStoryText(context, post.title || "Critique", margin, y, width, 36, 2);
  y += deckLines.length * 36 + 32;
  hairline(y);
  const bodyTop = y + 32;

  /* Two-column composite: poster on the left, review data on the right. */
  const posterX = margin;
  const posterY = bodyTop;
  const posterW = 440;
  const posterH = 660;
  const dividerX = 560;
  const rightX = 600;
  const rightW = 400;

  context.fillStyle = palette.rule;
  context.fillRect(dividerX, bodyTop, 2, 740);

  const poster = await loadStoryPoster(posterFor(post));
  context.fillStyle = palette.deep;
  context.fillRect(posterX, posterY, posterW, posterH);
  if (poster) {
    const scale = Math.min((posterW - 28) / poster.width, (posterH - 28) / poster.height);
    const imageW = poster.width * scale;
    const imageH = poster.height * scale;
    context.drawImage(poster, posterX + (posterW - imageW) / 2, posterY + (posterH - imageH) / 2, imageW, imageH);
  } else {
    context.fillStyle = palette.ink;
    context.font = `200 48px ${serif}`;
    drawStoryText(context, movieTitleFor(post), posterX + 42, posterY + 320, posterW - 84, 56, 3);
    context.fillStyle = palette.brick;
    context.font = `600 18px ${sans}`;
    drawLetterSpacingText(context, "FILM JOURNAL", posterX + 42, posterY + 480, 4);
  }
  context.strokeStyle = palette.rule;
  context.lineWidth = 2;
  context.strokeRect(posterX, posterY, posterW, posterH);

  context.fillStyle = palette.muted;
  context.font = `600 16px ${sans}`;
  drawLetterSpacingText(context, `AFFICHE · ${film.year || "FILM"}`, posterX, posterY + posterH + 40, 2);

  const noteTop = bodyTop + 36;
  kicker("LA NOTE", rightX, noteTop);
  context.fillStyle = palette.ink;
  context.font = `200 104px ${serif}`;
  context.fillText(ratingLabel, rightX, noteTop + 96);
  const ratingWidth = context.measureText(ratingLabel).width;
  context.fillStyle = palette.muted;
  context.font = `400 28px ${serif}`;
  context.fillText("/10", rightX + ratingWidth + 12, noteTop + 96);
  drawStoryStars(context, post.rating, rightX, noteTop + 142, palette, 0.7);
  hairline(noteTop + 178, rightX, rightW);

  const ficheTop = noteTop + 218;
  kicker("FICHE DU FILM", rightX, ficheTop);
  const meta = [
    ["Réalisation", film.director || "—"],
    ["Année · durée", [film.year, film.runtime ? `${film.runtime} min` : ""].filter(Boolean).join(" · ") || "—"],
    ["Genres", (Array.isArray(film.genres) ? film.genres.join(", ") : film.genres) || "—"],
  ];
  meta.forEach(([label, value], index) => {
    const rowY = ficheTop + 40 + index * 108;
    context.fillStyle = palette.muted;
    context.font = `600 15px ${sans}`;
    drawLetterSpacingText(context, label.toUpperCase(), rightX, rowY, 2);
    context.fillStyle = palette.ink;
    context.font = `400 22px ${serif}`;
    drawStoryText(context, String(value), rightX, rowY + 30, rightW, 26, 1);
  });

  /* Pull quote: the author's personal line, or the review conclusion. */
  const quoteTop = bodyTop + 780;
  hairline(quoteTop);
  const note = String(customText || "").trim().replace(/\s+/g, " ").slice(0, 180);
  kicker(note ? "MOT DE LA SÉANCE" : "EN CONCLUSION", margin, quoteTop + 42);
  context.fillStyle = palette.brick;
  context.fillRect(margin, quoteTop + 66, 3, 170);
  context.fillStyle = palette.ink;
  context.font = `italic 300 36px ${serif}`;
  const quote = note ? `« ${note} »` : `« ${storyPlainText(post.conclusion || post.body, 160)} »`;
  drawStoryText(context, quote, margin + 34, quoteTop + 112, width - 40, 48, 3);

  /* Footer — leaves the lower band free for Instagram's link sticker. */
  const footerY = quoteTop + 290;
  hairline(footerY);
  kicker("MY-CINEMATEK · LIEN DE LA CRITIQUE", margin, footerY + 42);
  context.textAlign = "right";
  context.fillStyle = palette.muted;
  context.font = `600 18px ${sans}`;
  context.fillText("↗", margin + width, footerY + 42);
  context.textAlign = "left";

  return canvas;
}

function createStoryImage(post, customText = "") {
  return renderStoryCanvas(post, customText).then((canvas) => new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Story image unavailable.")), "image/png");
  }));
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  document.execCommand("copy");
  field.remove();
}

async function shareCritic(post, button, status, customText = "") {
  button.disabled = true;
  status.textContent = "Préparation de la story…";
  const url = criticShareUrl(post);
  try {
    const blob = await createStoryImage(post, customText);
    await copyText(url);
    const file = new File([blob], "my-cinematek-story.png", { type: "image/png" });
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ title: post.movieTitle, text: `Une critique sur my-cinematek : ${url}`, files: [file] });
      status.textContent = "Story prête. Le lien de la critique est copié.";
    } else {
      const download = document.createElement("a");
      download.href = URL.createObjectURL(blob);
      download.download = "my-cinematek-story.png";
      download.click();
      URL.revokeObjectURL(download.href);
      status.textContent = "Image téléchargée. Le lien de la critique est copié.";
    }
  } catch (error) {
    if (error.name !== "AbortError") status.textContent = "Le partage n’a pas pu être préparé.";
  } finally {
    button.disabled = false;
  }
}

function setupShare(post, modalContent) {
  const linkButton = modalContent.querySelector(".share-link-button");
  const storyButton = modalContent.querySelector(".share-story-button");
  const status = modalContent.querySelector(".share-status");
  linkButton.addEventListener("click", async () => {
    try {
      await copyText(criticShareUrl(post));
      status.textContent = "Lien de la critique copié.";
    } catch (_) {
      status.textContent = "Le lien n’a pas pu être copié.";
    }
  });
  storyButton.addEventListener("click", () => shareCritic(post, storyButton, status));
}

function readingBodyMarkup(value, photos = []) {
  const paragraphs = String(value || "").replace(/\r\n?/g, "\n").split(/\n{2,}/).filter(Boolean);
  const spoilerState = { depth: 0 };
  return paragraphs.map((paragraph, paragraphIndex) => {
    const placedPhotos = photos.filter((photo) => {
      const position = Number(photo.afterParagraph) || paragraphs.length;
      return Math.min(Math.max(position, 1), paragraphs.length) === paragraphIndex + 1;
    });
    const figures = placedPhotos.map((photo) => `<figure class="critic-photo"><img src="${escapeHtml(photo.src)}" alt="${escapeHtml(photo.caption || "Photo de la séance")}" loading="lazy" />${photo.caption ? `<figcaption>${escapeHtml(photo.caption)}</figcaption>` : ""}</figure>`).join("");
    return `<p>${inlineReviewMarkup(paragraph, spoilerState)}</p>${figures}`;
  }).join("");
}

function inlineReviewMarkup(value, spoilerState) {
  const text = String(value || "");
  const spoilerPattern = /\[spoiler\]|\[\/spoiler\]/gi;
  let markup = "";
  let cursor = 0;
  for (const match of text.matchAll(spoilerPattern)) {
    const segment = text.slice(cursor, match.index);
    if (spoilerState.depth > 0) {
      markup += `<span class="spoiler"><span class="spoiler-text" aria-hidden="true">${escapeHtml(segment).replace(/\n/g, "<br>")}</span><button class="spoiler-toggle" type="button" aria-expanded="false">Spoiler · afficher</button></span>`;
    } else {
      markup += escapeHtml(segment).replace(/\n/g, "<br>");
    }
    if (match[0].toLowerCase() === "[spoiler]") spoilerState.depth += 1;
    else if (spoilerState.depth > 0) spoilerState.depth -= 1;
    else markup += escapeHtml(match[0]);
    cursor = match.index + match[0].length;
  }
  const remainder = text.slice(cursor);
  if (spoilerState.depth > 0) {
    markup += `<span class="spoiler"><span class="spoiler-text" aria-hidden="true">${escapeHtml(remainder).replace(/\n/g, "<br>")}</span><button class="spoiler-toggle" type="button" aria-expanded="false">Spoiler · afficher</button></span>`;
  } else {
    markup += escapeHtml(remainder).replace(/\n/g, "<br>");
  }
  return markup;
}

function spoilerPreviewText(value) {
  const text = String(value || "");
  const spoilerPattern = /\[spoiler\]|\[\/spoiler\]/gi;
  let preview = "";
  let cursor = 0;
  let depth = 0;
  for (const match of text.matchAll(spoilerPattern)) {
    if (depth === 0) preview += text.slice(cursor, match.index);
    if (match[0].toLowerCase() === "[spoiler]") {
      if (depth === 0) preview += "Spoiler masqué";
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
    } else {
      preview += match[0];
    }
    cursor = match.index + match[0].length;
  }
  if (depth === 0) preview += text.slice(cursor);
  return preview;
}

function criticMarkup(post) {
  const film = post.film || {};
  const poster = posterFor(film);
  const ratingValue = Number(post.rating);
  const ratingLabel = Number.isFinite(ratingValue) ? ratingValue.toFixed(1) : "--";
  const photos = (post.photos || []).filter((photo) => photo.src);
  const hasSpoilers = /\[spoiler\]/i.test(`${post.body || ""}\n${post.conclusion || ""}`);
  const spoilerControls = hasSpoilers ? `<div class="spoiler-controls"><button class="spoiler-all-toggle" type="button" aria-expanded="false">Afficher tous les spoilers</button></div>` : "";
  return `<header class="critic-reading-heading"><div class="modal-film-heading">${poster ? `<button class="poster-button" type="button" aria-label="Voir les détails du film"><img class="critic-poster" src="${escapeHtml(poster)}" alt="Affiche de ${escapeHtml(movieTitleFor(post))}" /></button>` : ""}<div class="critic-heading-copy"><p class="eyebrow">la critique</p><h2 id="modal-title">${escapeHtml(post.title || movieTitleFor(post))}</h2><p class="critic-film-title">${escapeHtml(movieTitleFor(post))}${film.year ? ` <span aria-hidden="true">·</span> ${escapeHtml(film.year)}` : ""}</p></div></div></header>${viewingContextMarkup(post)}${spoilerControls}<section class="critic-text"><div class="post-body">${readingBodyMarkup(post.body, photos)}</div></section><section class="critic-conclusion"><div class="critic-conclusion-copy"><p class="eyebrow">conclusion</p><div class="post-body">${readingBodyMarkup(post.conclusion)}</div></div><strong class="rating" aria-label="Note ${ratingLabel} sur 10"><span>${ratingLabel}</span><small>/10</small></strong></section><div class="critic-share"><div class="share-composer"><div class="share-composer-actions"><button class="share-button share-link-button" type="button"><span aria-hidden="true">↗</span>Copier le lien</button><button class="share-button share-story-button" type="button"><span aria-hidden="true">↓</span>Partager en story</button></div><span class="share-status" role="status" aria-live="polite"></span></div></div>`;
}
function bindCriticModal(post) {
  modalContent.querySelector(".poster-button")?.addEventListener("click", (event) => openFilmModal(post.film || { title: post.movieTitle }, event.currentTarget));
  modalContent.querySelector(".rating")?.style.setProperty("--rating-rgb", ratingTone(post.rating));
  const spoilerToggles = [...modalContent.querySelectorAll(".spoiler-toggle")];
  const spoilerAllToggle = modalContent.querySelector(".spoiler-all-toggle");
  const updateSpoilerControls = () => {
    const allOpen = spoilerToggles.length > 0 && spoilerToggles.every((toggle) => toggle.getAttribute("aria-expanded") === "true");
    if (spoilerAllToggle) {
      spoilerAllToggle.textContent = allOpen ? "Masquer tous les spoilers" : "Afficher tous les spoilers";
      spoilerAllToggle.setAttribute("aria-expanded", String(allOpen));
    }
  };
  spoilerToggles.forEach((toggle) => toggle.addEventListener("click", () => {
    const isOpen = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!isOpen));
    toggle.textContent = isOpen ? "Spoiler · afficher" : "Masquer le spoiler";
    toggle.previousElementSibling.setAttribute("aria-hidden", String(isOpen));
    toggle.closest(".spoiler").classList.toggle("is-revealed", !isOpen);
    updateSpoilerControls();
  }));
  spoilerAllToggle?.addEventListener("click", () => {
    const shouldOpen = spoilerToggles.some((toggle) => toggle.getAttribute("aria-expanded") !== "true");
    spoilerToggles.forEach((toggle) => {
      toggle.setAttribute("aria-expanded", String(shouldOpen));
      toggle.textContent = shouldOpen ? "Masquer le spoiler" : "Spoiler · afficher";
      toggle.previousElementSibling.setAttribute("aria-hidden", String(!shouldOpen));
      toggle.closest(".spoiler").classList.toggle("is-revealed", shouldOpen);
    });
    updateSpoilerControls();
  });
  setupShare(post, modalContent);
}
function openModal(post, focus = true, trigger = null) {
  activeModalPost = post;
  if (trigger) modalReturnFocus = trigger;
  modal.dataset.postId = String(post.id);
  modalContent.innerHTML = criticMarkup(post);
  modal.hidden = false;
  document.body.classList.add("modal-open");
  if (focus) modal.querySelector(".modal-close").focus();
  bindCriticModal(post);
}
function closeModal() {
  modal.hidden = true;
  if (filmModal.hidden) document.body.classList.remove("modal-open");
  const target = modalReturnFocus;
  modalReturnFocus = null;
  if (target?.isConnected) target.focus();
}
function truncateText(value = "", maxLength = 180) {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trim()}…` : text;
}
/* Whole sentences that fit in maxLength, never cut mid-sentence. The first
   sentence is always kept in full, even when it is longer. */
function leadingSentences(value = "", maxLength = 220) {
  const text = String(value).replace(/\s+/g, " ").trim();
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+[»"”)]*|$)/g) || [text];
  let result = "";
  for (const sentence of sentences.map((part) => part.trim()).filter(Boolean)) {
    const candidate = result ? `${result} ${sentence}` : sentence;
    if (result && candidate.length > maxLength) break;
    result = candidate;
  }
  return result;
}
function diaryDateMarkup(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return `<span class="diary-date-full">${escapeHtml(formatDate(value))}</span>`;
  const date = new Date(`${value}T00:00:00Z`);
  const weekday = new Intl.DateTimeFormat("fr-FR", { weekday: "long", timeZone: "UTC" }).format(date);
  return `<span class="diary-date-weekday">${escapeHtml(weekday)}</span><span class="diary-date-day">${match[3]}</span>`;
}
function diaryMonth(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!match) return { key: "", label: "" };
  const key = `${match[1]}-${match[2]}`;
  const date = new Date(`${key}-01T00:00:00Z`);
  return { key, label: new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(date) };
}
function isoDate(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? new Date(`${value}T00:00:00Z`) : null;
}
function longDate(value) {
  const date = isoDate(value);
  return date ? new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date) : formatDate(value);
}
function shortDate(value) {
  const date = isoDate(value);
  return date ? new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).format(date) : formatDate(value);
}
function longWeekdayDate(value) {
  const date = isoDate(value);
  return date ? new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(date) : formatDate(value);
}
function ratingText(value) {
  const score = Number(value);
  return Number.isFinite(score) ? score.toFixed(1) : "--";
}
function placeText(post) {
  return post.venue?.name || post.context || "";
}

function renderFeaturedReview(post) {
  if (!featuredReview || !post) return;
  const film = post.film || {};
  const ratingLabel = ratingText(post.rating);
  const title = movieTitleFor(post);
  const excerpt = truncateText(spoilerPreviewText(post.body), 560);
  const pull = post.conclusion ? leadingSentences(spoilerPreviewText(post.conclusion), 150) : "";
  const poster = posterFor(post);
  featuredReview.innerHTML = `
    <p class="une-kicker"><span>À la une</span><span>Critique du ${escapeHtml(longDate(post.date))}</span></p>
    <h2 class="une-title">${escapeHtml(post.title)}</h2>
    <p class="une-film">${escapeHtml(title)}${film.year ? ` <span>${escapeHtml(film.year)}</span>` : ""}</p>
    ${poster ? `<figure class="une-art"><img src="${escapeHtml(poster)}" alt="Affiche de ${escapeHtml(title)}" /><figcaption>Affiche — ${escapeHtml(title)}${film.year ? `, ${escapeHtml(film.year)}` : ""}</figcaption></figure>` : ""}
    <div class="une-excerpt"><p>${escapeHtml(excerpt)}</p></div>
    ${pull ? `<blockquote class="une-pull"><p>${escapeHtml(pull)}</p></blockquote>` : ""}
    <p class="une-foot"><span class="une-place">${escapeHtml(placeText(post))}</span><span class="une-rating" aria-label="Note ${ratingLabel} sur 10"><strong>${ratingLabel}</strong><small>/10</small></span><span class="une-read">Lire la critique <span aria-hidden="true">→</span></span></p>
  `;
  featuredReview.setAttribute("role", "button");
  featuredReview.setAttribute("tabindex", "0");
  featuredReview.onclick = () => openModal(post, true, featuredReview);
  featuredReview.onkeydown = (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openModal(post, true, featuredReview);
    }
  };
  observeReveals(featuredReview);
}
function posterArtMarkup(item, className) {
  const poster = posterFor(item);
  return poster
    ? `<img src="${escapeHtml(poster)}" alt="" loading="lazy" data-fallback="${escapeHtml(movieTitleFor(item))}" data-fallback-class="${className}" />`
    : `<span class="${className}">${escapeHtml(movieTitleFor(item))}</span>`;
}
function bindPosterFallbacks(container) {
  container.querySelectorAll("img[data-fallback]").forEach((image) => image.addEventListener("error", () => {
    const fallback = document.createElement("span");
    fallback.className = image.dataset.fallbackClass;
    fallback.textContent = image.dataset.fallback;
    image.replaceWith(fallback);
  }, { once: true }));
}
function renderDiary(posts) {
  currentDiaryPosts = posts;
  if (!posts.length) {
    postsList.innerHTML = '<p class="empty-state">Le journal est vide.</p>';
    return;
  }
  const months = [];
  posts.forEach((post) => {
    const month = diaryMonth(post.date);
    const last = months[months.length - 1];
    if (last && last.key === month.key) last.posts.push(post);
    else months.push({ ...month, posts: [post] });
  });
  let cardIndex = 0;
  postsList.innerHTML = months.map((month) => {
    const [monthName = month.label, year = ""] = month.label.split(" ");
    const label = `<h3 class="journal-month">${escapeHtml(monthName)}<small>${escapeHtml(year)}</small></h3>`;
    return label + month.posts.map((post) => {
      const index = cardIndex++;
      const film = post.film || {};
      const title = movieTitleFor(post);
      const ratingLabel = ratingText(post.rating);
      return `<article class="review-card review-card--v${index % 3}" data-id="${post.id}" role="button" tabindex="0" aria-label="${escapeHtml(`${post.title} — critique de ${title}`)}">
        <figure class="review-card-art"><span class="review-card-frame">${posterArtMarkup(post, "review-card-noart")}</span><span class="review-card-rating" aria-label="Note ${ratingLabel} sur 10">${ratingLabel}<small>/10</small></span></figure>
        <header class="review-card-head"><span class="review-card-kicker">Critique <span>· ${escapeHtml(longWeekdayDate(post.date))}</span></span><h3 class="review-card-title">${escapeHtml(post.title)}</h3><p class="review-card-film">${escapeHtml(title)}${film.year ? `<span>${escapeHtml(film.year)}</span>` : ""}</p></header>
        <div class="review-card-copy">${post.conclusion ? `<blockquote class="review-card-quote">${escapeHtml(leadingSentences(spoilerPreviewText(post.conclusion), 150))}</blockquote>` : ""}<p class="review-card-excerpt">${escapeHtml(truncateText(spoilerPreviewText(post.body), 320))}</p><p class="review-card-foot"><span>${escapeHtml(placeText(post))}</span><span class="review-card-read">Lire la critique <span aria-hidden="true">→</span></span></p></div>
      </article>`;
    }).join("");
  }).join("");
  postsList.querySelectorAll(".review-card").forEach((card) => {
    const post = posts.find((item) => item.id === Number(card.dataset.id));
    if (!post) return;
    card.addEventListener("click", () => openModal(post, true, card));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openModal(post, true, card);
      }
    });
  });
  bindPosterFallbacks(postsList);
  observeReveals(postsList);
}
function renderWatched(items, append = false) {
  const mergedItems = append ? [...watchedItems, ...items] : items;
  watchedItems = mergedItems;
  const scrollLeft = watchedList.scrollLeft;
  watchedList.innerHTML = mergedItems.length ? mergedItems.map((item, index) => {
    const scoreLabel = ratingText(item.rating);
    const title = movieTitleFor(item);
    const film = item.film || {};
    const rating = item.rating !== null && item.rating !== undefined
      ? `<span class="ticket-rating" aria-label="Note ${scoreLabel} sur 10">${scoreLabel}</span>`
      : "";
    const fiche = [film.director, film.year].filter(Boolean).join(", ");
    const note = item.note
      ? `<p class="ticket-note">${escapeHtml(item.note)}</p>`
      : fiche ? `<p class="ticket-note is-fiche">${escapeHtml(fiche)}</p>` : "";
    return `<article class="ticket"><button class="poster-button ticket-art" type="button" data-watched-index="${index}" aria-label="Voir les détails de ${escapeHtml(title)}">${posterArtMarkup(item, "ticket-noart")}</button>${rating}<div class="ticket-box"><h3 class="ticket-title">${escapeHtml(title)}${item.rewatch ? "<em>revu</em>" : ""}</h3><p class="ticket-meta">${escapeHtml(shortDate(item.date))} · ${venueButton(item.venue) || "visionnage"}</p>${note}</div></article>`;
  }).join("") : '<p class="empty-state">Aucun visionnage sans critique.</p>';
  watchedList.scrollLeft = scrollLeft;
  bindPosterFallbacks(watchedList);
  watchedList.querySelectorAll(".ticket-art").forEach((button) => button.addEventListener("click", (event) => openFilmModal(mergedItems[Number(button.dataset.watchedIndex)].film, event.currentTarget)));
  watchedCount.textContent = mergedItems.length
    ? `${mergedItems.length}${hasMoreWatched ? "+" : ""} film${mergedItems.length > 1 ? "s" : ""} vu${mergedItems.length > 1 ? "s" : ""} sans critique · glisser ou utiliser les flèches`
    : "";
  updateWatchedArrows();
}

function updateWatchedArrows() {
  const maxScroll = watchedList.scrollWidth - watchedList.clientWidth;
  const atStart = watchedList.scrollLeft <= 2;
  const atEnd = watchedList.scrollLeft >= maxScroll - 2;
  watchedPrevious.disabled = atStart;
  watchedNext.disabled = atEnd && !hasMoreWatched;
  watchedList.classList.toggle("has-more", !atEnd || hasMoreWatched);
  if (maxScroll - watchedList.scrollLeft < watchedList.clientWidth && hasMoreWatched) loadMoreWatched();
}

function scrollWatched(direction) {
  const smooth = !prefersReducedMotion?.matches;
  watchedList.scrollBy({ left: direction * watchedList.clientWidth * 0.85, behavior: smooth ? "smooth" : "auto" });
}

async function loadMoreWatched() {
  if (watchedLoading || !hasMoreWatched) return;
  watchedLoading = true;
  try {
    const items = await loadWatched(watchedOffset, WATCHED_PER_BATCH);
    watchedOffset += items.length;
    hasMoreWatched = items.length === WATCHED_PER_BATCH;
    renderWatched(items, true);
  } catch {
    hasMoreWatched = false;
    updateWatchedArrows();
  } finally {
    watchedLoading = false;
  }
}
watchedPrevious.addEventListener("click", () => scrollWatched(-1));
watchedNext.addEventListener("click", () => scrollWatched(1));
watchedList.addEventListener("scroll", () => requestAnimationFrame(updateWatchedArrows), { passive: true });
watchedList.addEventListener("keydown", (event) => {
  if (event.target !== watchedList) return;
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    event.preventDefault();
    scrollWatched(event.key === "ArrowRight" ? 1 : -1);
  }
});
window.addEventListener("resize", updateWatchedArrows);
titleLanguageButtons.forEach((button) => button.addEventListener("click", () => {
  titleLanguage = button.dataset.titleLanguage;
  localStorage.setItem("my-cinematek-title-language", titleLanguage);
  refreshTitleLanguage();
}));
refreshTitleLanguage();
document.querySelectorAll("[data-close-modal]").forEach((element) => element.addEventListener("click", closeModal));
document.querySelectorAll("[data-close-film-modal]").forEach((element) => element.addEventListener("click", closeFilmModal));
const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

/* The film modal stacks on top of the critic modal, so it wins when both are open. */
function activeDialog() {
  if (!filmModal.hidden) return filmModal;
  if (!modal.hidden) return modal;
  return null;
}

document.addEventListener("keydown", (event) => {
  const dialog = activeDialog();
  if (!dialog) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (dialog === filmModal) closeFilmModal();
    else closeModal();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [...dialog.querySelectorAll(FOCUSABLE)].filter((element) => element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  } else if (!dialog.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  }
});
async function loadCriticPage(page) {
  if (criticLoading || page < 1) return;
  criticLoading = true;
  postsList.setAttribute("aria-busy", "true");
  previousPosts.disabled = true;
  nextPosts.disabled = true;
  const firstPage = page === 1;
  const offset = firstPage ? 0 : 1 + ((page - 1) * CRITICS_PER_PAGE);
  const responseLimit = firstPage ? CRITICS_PER_PAGE + 2 : CRITICS_PER_PAGE + 1;
  try {
    const posts = await loadPosts(offset, responseLimit);
    if (firstPage) {
      const featuredPost = posts[0];
      currentFeaturedPost = featuredPost || null;
      if (featuredPost) renderFeaturedReview(featuredPost);
      renderDiary(posts.slice(1, CRITICS_PER_PAGE + 1));
    } else {
      renderDiary(posts.slice(0, CRITICS_PER_PAGE));
    }
    criticPage = page;
    criticHasNextPage = posts.length > CRITICS_PER_PAGE;
    postsPageLabel.textContent = `Page ${criticPage}`;
    previousPosts.disabled = criticPage === 1;
    nextPosts.disabled = !criticHasNextPage;
    criticPagination.hidden = criticPage === 1 && !criticHasNextPage;
    return posts;
  } finally {
    criticLoading = false;
    postsList.removeAttribute("aria-busy");
    previousPosts.disabled = criticPage === 1;
    nextPosts.disabled = !criticHasNextPage;
  }
}

loadCriticPage(1).then((posts) => {
  if (!posts) return loadWatched(0, WATCHED_PER_BATCH);
  const sharedReviewId = Number(new URLSearchParams(window.location.search).get("review"));
  const sharedReview = posts.find((post) => post.id === sharedReviewId);
  if (sharedReview) openModal(sharedReview);
  else if (sharedReviewId > 0) loadPost(sharedReviewId).then(openModal).catch(() => {});
  return loadWatched(0, WATCHED_PER_BATCH);
}).then((items) => {
  watchedOffset = items.length;
  hasMoreWatched = items.length === WATCHED_PER_BATCH;
  renderWatched(items);
}).catch((error) => { postsList.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`; });
previousPosts.addEventListener("click", () => loadCriticPage(criticPage - 1));
nextPosts.addEventListener("click", () => loadCriticPage(criticPage + 1));
