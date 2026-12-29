const postsList = document.getElementById("posts-list");
const criticPagination = document.getElementById("critic-pagination");
const previousPosts = document.getElementById("previous-posts");
const nextPosts = document.getElementById("next-posts");
const postsPageLabel = document.getElementById("posts-page-label");
const watchedList = document.getElementById("watched-list");
const modal = document.getElementById("critic-modal");
const modalContent = document.getElementById("modal-content");
const filmModal = document.getElementById("film-modal");
const filmModalContent = document.getElementById("film-modal-content");
const featuredReview = document.getElementById("featured-review");
const titleLanguageButtons = document.querySelectorAll("[data-title-language]");

let watchedItems = [];
let watchedOffset = 0;
let watchedLoading = false;
let hasMoreWatched = true;
let watchedObserver = null;
let criticPage = 1;
let criticHasNextPage = false;
let criticLoading = false;
let titleLanguage = localStorage.getItem("my-cinematek-title-language") || "fr";
let currentFeaturedPost = null;
let currentDiaryPosts = [];
let activeModalPost = null;
let filmModalRequestId = 0;
const CRITICS_PER_PAGE = 6;
const criticPageCache = new Map();
const MAX_CACHED_CRITIC_PAGES = 3;
const REVEAL_SELECTOR = ".une-story, .ledger-month, .brief";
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
  lines.slice(0, maxLines).forEach((lineText, index) => context.fillText(lineText, x, y + index * lineHeight));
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

function drawStoryStars(context, rating, x, y) {
  const boundedRating = Math.max(0, Math.min(10, Number(rating) || 0));
  const halfStarSteps = Math.round(boundedRating);
  const outerRadius = 25;
  const innerRadius = 11;

  for (let index = 0; index < 5; index += 1) {
    const centerX = x + index * 62;
    const centerY = y;
    const points = [];
    for (let point = 0; point < 10; point += 1) {
      const angle = -Math.PI / 2 + point * Math.PI / 5;
      const radius = point % 2 === 0 ? outerRadius : innerRadius;
      points.push([centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius]);
    }

    context.beginPath();
    points.forEach(([pointX, pointY], pointIndex) => {
      if (pointIndex === 0) context.moveTo(pointX, pointY);
      else context.lineTo(pointX, pointY);
    });
    context.closePath();
    context.fillStyle = "rgba(212, 154, 87, 0.12)";
    context.fill();

    if (halfStarSteps > index * 2) {
      context.save();
      if (halfStarSteps === index * 2 + 1) {
        context.beginPath();
        context.rect(centerX - outerRadius, centerY - outerRadius, outerRadius, outerRadius * 2);
        context.clip();
      }
      context.beginPath();
      points.forEach(([pointX, pointY], pointIndex) => {
        if (pointIndex === 0) context.moveTo(pointX, pointY);
        else context.lineTo(pointX, pointY);
      });
      context.closePath();
      context.fillStyle = "#d49a57";
      context.fill();
      context.restore();
    }

    context.beginPath();
    points.forEach(([pointX, pointY], pointIndex) => {
      if (pointIndex === 0) context.moveTo(pointX, pointY);
      else context.lineTo(pointX, pointY);
    });
    context.closePath();
    context.strokeStyle = "rgba(212, 154, 87, 0.8)";
    context.lineWidth = 2;
    context.stroke();
  }
}

function loadStoryPoster(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = `/api/poster?url=${encodeURIComponent(url)}`;
  });
}

async function createStoryImage(post) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const context = canvas.getContext("2d");

  const background = context.createLinearGradient(0, 0, 1080, 1920);
  background.addColorStop(0, "#0b090a");
  background.addColorStop(0.52, "#160d10");
  background.addColorStop(1, "#09080a");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);

  const accent = context.createRadialGradient(760, 530, 40, 760, 530, 900);
  accent.addColorStop(0, "rgba(213, 141, 85, 0.16)");
  accent.addColorStop(0.5, "rgba(122, 42, 46, 0.08)");
  accent.addColorStop(1, "rgba(122, 42, 46, 0)");
  context.fillStyle = accent;
  context.fillRect(0, 0, canvas.width, canvas.height);

  context.fillStyle = "#f4e9db";
  context.font = "700 25px 'Segoe UI', Arial, sans-serif";
  drawLetterSpacingText(context, "MY-CINEMATEK", 150, 180, 6);

  context.fillStyle = "#d58d55";
  context.fillRect(150, 214, 150, 5);

  const posterX = 150;
  const posterY = 270;
  const posterWidth = 780;
  const posterHeight = 1170;
  const poster = await loadStoryPoster(posterFor(post));

  if (poster) {
    const scale = Math.min(posterWidth / poster.width, posterHeight / poster.height);
    const width = poster.width * scale;
    const height = poster.height * scale;
    context.drawImage(poster, posterX + (posterWidth - width) / 2, posterY + (posterHeight - height) / 2, width, height);
  } else {
    const fakePoster = context.createLinearGradient(posterX, posterY, posterX + posterWidth, posterY + posterHeight);
    fakePoster.addColorStop(0, "#1d1114");
    fakePoster.addColorStop(0.45, "#3d1f20");
    fakePoster.addColorStop(1, "#09080a");
    context.fillStyle = fakePoster;
    context.fillRect(posterX, posterY, posterWidth, posterHeight);

    context.fillStyle = "rgba(255,255,255,0.06)";
    context.fillRect(posterX + 40, posterY + 40, posterWidth - 80, 180);
    context.fillStyle = "rgba(244, 233, 219, 0.9)";
    context.font = "700 42px 'Segoe UI', Arial, sans-serif";
    context.fillText("MY-CINEMATEK", posterX + 66, posterY + 150);

    context.fillStyle = "#f4e9db";
    context.font = "600 80px Georgia, 'Times New Roman', serif";
    drawStoryText(context, movieTitleFor(post), posterX + 60, posterY + 500, 640, 80, 2);

    context.fillStyle = "rgba(212, 154, 87, 0.96)";
    context.font = "600 28px 'Segoe UI', Arial, sans-serif";
    context.fillText("film journal", posterX + 66, posterY + 620);
  }

  context.fillStyle = "#d58d55";
  context.fillRect(150, 1470, 120, 4);

  context.fillStyle = "#f4e9db";
  context.font = "600 42px Georgia, 'Times New Roman', serif";
  drawStoryText(context, movieTitleFor(post), 150, 1540, 780, 42, 1);

  context.fillStyle = "#c3b4a4";
  context.font = "italic 25px Georgia, 'Times New Roman', serif";
  drawStoryText(context, post.title || "Critique", 150, 1590, 780, 25, 1);

  drawStoryStars(context, post.rating, 416, 1668);

  context.fillStyle = "#9d8179";
  context.font = "600 18px 'Segoe UI', Arial, sans-serif";
  context.fillText("my-cinematek", 150, 1750);
  context.fillText(new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric" }).format(new Date()), 730, 1750);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Story image unavailable.")), "image/png"));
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

async function shareCritic(post, button, status) {
  button.disabled = true;
  status.textContent = "Préparation de la story…";
  const url = criticShareUrl(post);
  try {
    const blob = await createStoryImage(post);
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
  return `<header class="critic-reading-heading"><div class="modal-film-heading">${poster ? `<button class="poster-button" type="button" aria-label="Voir les détails du film"><img class="critic-poster" src="${escapeHtml(poster)}" alt="Affiche de ${escapeHtml(movieTitleFor(post))}" /></button>` : ""}<div class="critic-heading-copy"><p class="eyebrow">la critique</p><h2 id="modal-title">${escapeHtml(post.title || movieTitleFor(post))}</h2><p class="critic-film-title">${escapeHtml(movieTitleFor(post))}${film.year ? ` <span aria-hidden="true">·</span> ${escapeHtml(film.year)}` : ""}</p></div></div></header>${viewingContextMarkup(post)}${spoilerControls}<section class="critic-text"><div class="post-body">${readingBodyMarkup(post.body, photos)}</div></section><section class="critic-conclusion"><div class="critic-conclusion-copy"><p class="eyebrow">conclusion</p><div class="post-body">${readingBodyMarkup(post.conclusion)}</div></div><strong class="rating" aria-label="Note ${ratingLabel} sur 10"><span>${ratingLabel}</span><small>/10</small></strong></section><div class="critic-share"><button class="share-button" type="button"><span aria-hidden="true">↗</span>Partager en story</button><span class="share-status" role="status" aria-live="polite"></span></div>`;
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
  const shareButton = modalContent.querySelector(".share-button");
  shareButton?.addEventListener("click", () => shareCritic(post, shareButton, modalContent.querySelector(".share-status")));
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
function shortWeekday(value) {
  const date = isoDate(value);
  return date ? new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "UTC" }).format(date) : "";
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
  const pull = post.conclusion ? truncateText(spoilerPreviewText(post.conclusion), 150) : "";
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
function renderDiary(posts, append = false) {
  currentDiaryPosts = posts;
  if (!posts.length) {
    if (!append) postsList.innerHTML = '<p class="empty-state">Le journal est vide.</p>';
    return;
  }
  const months = [];
  posts.forEach((post) => {
    const month = diaryMonth(post.date);
    const last = months[months.length - 1];
    if (last && last.key === month.key) last.posts.push(post);
    else months.push({ ...month, posts: [post] });
  });
  const markup = months.map((month) => {
    const [monthName = month.label, year = ""] = month.label.split(" ");
    const entries = month.posts.map((post) => {
      const ratingLabel = ratingText(post.rating);
      const day = String(post.date || "").slice(8, 10) || formatDate(post.date);
      const poster = posterFor(post);
      return `<li><button class="ledger-entry" type="button" data-id="${post.id}"><span class="ledger-day">${escapeHtml(day)}<small>${escapeHtml(shortWeekday(post.date))}</small></span><span class="ledger-body"><span class="ledger-film">${escapeHtml(movieTitleFor(post))}</span><span class="ledger-title">${escapeHtml(post.title)}</span><span class="ledger-place">${escapeHtml(placeText(post))}</span></span><span class="ledger-rating" aria-label="Note ${ratingLabel} sur 10">${ratingLabel}</span>${poster ? `<img class="ledger-thumb" src="${escapeHtml(poster)}" alt="" />` : ""}</button></li>`;
    }).join("");
    return `<section class="ledger-month"><h3 class="ledger-month-label"><span>${escapeHtml(monthName)}</span><small>${escapeHtml(year)}</small></h3><ol class="ledger-entries">${entries}</ol></section>`;
  }).join("");
  postsList.innerHTML = markup;
  const entries = [...postsList.querySelectorAll(".ledger-entry")];
  const postFor = (entry) => posts.find((item) => item.id === Number(entry.dataset.id));
  entries.forEach((entry) => {
    entry.addEventListener("click", (event) => { const post = postFor(entry); if (post) openModal(post, true, event.currentTarget); });
    const preview = () => { const post = postFor(entry); if (post) showLedgerPreview(post, entry); };
    entry.addEventListener("mouseenter", preview);
    entry.addEventListener("focus", preview);
  });
  if (entries[0]) showLedgerPreview(postFor(entries[0]), entries[0]);
}

const ledgerPreviewImage = document.getElementById("ledger-preview-image");
const ledgerPreviewCaption = document.getElementById("ledger-preview-caption");
function showLedgerPreview(post, entry) {
  if (!post || !ledgerPreviewImage || !ledgerPreviewCaption) return;
  postsList.querySelectorAll(".ledger-entry.is-active").forEach((item) => item.classList.remove("is-active"));
  entry?.classList.add("is-active");
  const poster = posterFor(post);
  ledgerPreviewImage.hidden = !poster;
  if (poster) ledgerPreviewImage.src = poster;
  ledgerPreviewCaption.innerHTML = `<span class="ledger-preview-film">${escapeHtml(movieTitleFor(post))}</span><span class="ledger-preview-title">${escapeHtml(post.title)}</span><span class="ledger-preview-meta">Vu le ${escapeHtml(longDate(post.date))}${placeText(post) ? ` · ${escapeHtml(placeText(post))}` : ""}</span><span class="ledger-preview-rating">${ratingText(post.rating)}<small>/10</small></span>`;
}
function renderWatched(items, append = false) {
  const mergedItems = append ? [...watchedItems, ...items] : items;
  watchedItems = mergedItems;
  const sentinel = hasMoreWatched ? '<div class="watched-sentinel" aria-hidden="true"></div>' : "";
  watchedList.innerHTML = (mergedItems.length ? mergedItems.map((item, index) => {
    const scoreLabel = ratingText(item.rating);
    const rating = item.rating !== null && item.rating !== undefined
      ? `<span class="brief-rating" aria-label="Note ${scoreLabel} sur 10">${scoreLabel}</span>`
      : "";
    const title = movieTitleFor(item);
    return `<article class="brief">${posterFor(item) ? `<button class="poster-button brief-art" type="button" data-watched-index="${index}" aria-label="Voir les détails de ${escapeHtml(title)}"><img src="${escapeHtml(posterFor(item))}" alt="" /></button>` : ""}<h3 class="brief-title">${escapeHtml(title)}${item.rewatch ? ' <em>revu</em>' : ""}</h3><p class="brief-meta"><span>${escapeHtml(shortDate(item.date))}</span><span>${venueButton(item.venue) || "visionnage"}</span>${rating}</p>${item.note ? `<p class="brief-note">${escapeHtml(item.note)}</p>` : ""}</article>`;
  }).join("") : '<p class="empty-state">Aucun visionnage sans critique.</p>') + sentinel;
  watchedList.querySelectorAll(".brief-art").forEach((button) => button.addEventListener("click", (event) => openFilmModal(mergedItems[Number(button.dataset.watchedIndex)].film, event.currentTarget)));
  observeReveals(watchedList);
  if (watchedObserver) watchedObserver.disconnect();
  const watchedSentinel = watchedList.querySelector(".watched-sentinel");
  if (watchedSentinel && typeof IntersectionObserver !== "undefined") {
    watchedObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreWatched();
    }, { rootMargin: "0px 0px 20% 0px", threshold: 0 });
    watchedObserver.observe(watchedSentinel);
  }
}

async function loadMoreWatched() {
  if (watchedLoading || !hasMoreWatched) return;
  watchedLoading = true;
  try {
    const items = await loadWatched(watchedOffset, 8);
    if (!items.length) {
      hasMoreWatched = false;
      renderWatched([], true);
      return;
    }
    watchedOffset += items.length;
    renderWatched(items, true);
    hasMoreWatched = items.length === 8;
  } finally {
    watchedLoading = false;
  }
}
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
  if (!posts) return loadWatched(0, 8);
  const sharedReviewId = Number(new URLSearchParams(window.location.search).get("review"));
  const sharedReview = posts.find((post) => post.id === sharedReviewId);
  if (sharedReview) openModal(sharedReview);
  else if (sharedReviewId > 0) loadPost(sharedReviewId).then(openModal).catch(() => {});
  return loadWatched(0, 8);
}).then((items) => {
  watchedOffset = items.length;
  hasMoreWatched = items.length === 8;
  renderWatched(items);
}).catch((error) => { postsList.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`; });
previousPosts.addEventListener("click", () => loadCriticPage(criticPage - 1));
nextPosts.addEventListener("click", () => loadCriticPage(criticPage + 1));
