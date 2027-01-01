import base64
import hmac
import html
import json
import os
import re
import sqlite3
import threading
import time
import unicodedata
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import format_datetime, parsedate_to_datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote_plus, urlparse
from urllib.request import Request, urlopen

TMDB_API_URL = "https://api.themoviedb.org/3/search/movie"
DEFAULT_DB = os.path.join(os.environ.get("LOCALAPPDATA", os.path.dirname(__file__)), "my-cinematek.db")
# Only the browsers' own push services may receive notifications, so a
# subscription can never make the server send requests elsewhere.
PUSH_HOSTS = ("fcm.googleapis.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com")

def normalized_title(value):
    plain = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()
    plain = re.sub(r"(?:\s*[,(-]\s*|\s+)\d{4}\)?\s*$", "", plain)
    return "".join(character for character in plain if character.isalnum())

class Database:
    def __init__(self):
        self.postgres = bool(os.environ.get("DATABASE_URL"))
        self.lock = threading.Lock()
        if self.postgres:
            import psycopg
            self.psycopg = psycopg
            self._connect_postgres()
        else:
            self.connection = sqlite3.connect(os.environ.get("SQLITE_PATH", DEFAULT_DB), check_same_thread=False)
        self.init_schema()

    def _connect_postgres(self):
        print("Connecting to PostgreSQL...", flush=True)
        self.connection = self.psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=10)
        print("PostgreSQL connected.", flush=True)

    def query(self, statement, params=(), fetch=False):
        if self.postgres:
            statement = statement.replace("?", "%s")
        with self.lock:
            for attempt in range(2):
                cursor = None
                try:
                    cursor = self.connection.cursor()
                    cursor.execute(statement, params)
                    rows = cursor.fetchall() if fetch else []
                    self.connection.commit()
                    return rows
                except self.psycopg.OperationalError if self.postgres else sqlite3.OperationalError:
                    if cursor is not None:
                        cursor.close()
                        cursor = None
                    if not self.postgres or attempt == 1:
                        raise
                    try:
                        self.connection.close()
                    except Exception:
                        pass
                    print("PostgreSQL connection was closed; reconnecting and retrying query.", flush=True)
                    self._connect_postgres()
                except Exception:
                    try:
                        self.connection.rollback()
                    except Exception:
                        pass
                    raise
                finally:
                    if cursor is not None:
                        cursor.close()

    def init_schema(self):
        print("Checking database schema...", flush=True)
        identity = "SERIAL PRIMARY KEY" if self.postgres else "INTEGER PRIMARY KEY AUTOINCREMENT"
        self.query(f"CREATE TABLE IF NOT EXISTS posts (id {identity}, title TEXT NOT NULL, movie_title TEXT NOT NULL, watched_date TEXT NOT NULL, rating REAL NOT NULL, context TEXT, venue TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL, body TEXT NOT NULL, conclusion TEXT NOT NULL DEFAULT '', film TEXT NOT NULL, photos TEXT NOT NULL DEFAULT '[]')")
        for column, definition in (("venue", "TEXT NOT NULL DEFAULT ''"), ("conclusion", "TEXT NOT NULL DEFAULT ''"), ("photos", "TEXT NOT NULL DEFAULT '[]'")):
            try:
                self.query(f"ALTER TABLE posts ADD COLUMN {column} {definition}")
            except Exception:
                pass
        self.query(f"CREATE TABLE IF NOT EXISTS watched_films (id {identity}, watched_date TEXT NOT NULL, venue TEXT NOT NULL DEFAULT '', rating REAL, note TEXT NOT NULL DEFAULT '', rewatch INTEGER NOT NULL DEFAULT 0, film TEXT NOT NULL)")
        for column, definition in (("rating", "REAL"), ("note", "TEXT NOT NULL DEFAULT ''"), ("rewatch", "INTEGER NOT NULL DEFAULT 0"), ("source_url", "TEXT NOT NULL DEFAULT ''")):
            try:
                self.query(f"ALTER TABLE watched_films ADD COLUMN {column} {definition}")
            except Exception:
                pass
        self.query(f"CREATE TABLE IF NOT EXISTS push_subscriptions (id {identity}, endpoint TEXT NOT NULL UNIQUE, keys TEXT NOT NULL, created_at TEXT NOT NULL)")
        self.query("CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)")

    def get_setting(self, name):
        rows = self.query("SELECT value FROM settings WHERE name = ?", (name,), fetch=True)
        return rows[0][0] if rows else ""

    def set_setting(self, name, value):
        self.query("DELETE FROM settings WHERE name = ?", (name,))
        self.query("INSERT INTO settings (name, value) VALUES (?, ?)", (name, value))

    def export_all(self):
        rows = self.query("SELECT id, watched_date, venue, rating, note, rewatch, film, source_url FROM watched_films ORDER BY watched_date DESC", fetch=True)
        watched = [{"id": row[0], "date": row[1], "venue": json.loads(row[2] or "{}"), "rating": row[3], "note": row[4], "rewatch": bool(row[5]), "film": json.loads(row[6] or "{}"), "sourceUrl": row[7] or ""} for row in rows]
        return {"exportedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "posts": self.all_posts(), "watched": watched}

    def save_subscription(self, endpoint, keys):
        self.query("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))
        self.query("INSERT INTO push_subscriptions (endpoint, keys, created_at) VALUES (?, ?, ?)", (endpoint, json.dumps(keys), datetime.now(timezone.utc).date().isoformat()))

    def delete_subscription(self, endpoint):
        self.query("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))

    def all_subscriptions(self):
        return [{"endpoint": row[0], "keys": json.loads(row[1])} for row in self.query("SELECT endpoint, keys FROM push_subscriptions", fetch=True)]

    def insert_watched(self, item):
        values = (item["date"], json.dumps(item.get("venue", {})), item.get("rating"), item.get("note", ""), int(bool(item.get("rewatch"))), json.dumps(item.get("film", {})), item.get("sourceUrl", ""))
        statement = "INSERT INTO watched_films (watched_date, venue, rating, note, rewatch, film, source_url) VALUES (?, ?, ?, ?, ?, ?, ?)"
        if self.postgres:
            return self.query(statement + " RETURNING id", values, True)[0][0]
        cursor = self.connection.cursor()
        cursor.execute(statement, values)
        item_id = cursor.lastrowid
        self.connection.commit()
        cursor.close()
        return item_id

    def all_watched(self, limit=8, offset=0):
        rows = self.query("SELECT id, watched_date, venue, rating, note, rewatch, film, source_url FROM watched_films ORDER BY watched_date DESC LIMIT ? OFFSET ?", (limit, offset), fetch=True)
        return [{"id": row[0], "date": row[1], "venue": json.loads(row[2] or "{}"), "rating": row[3], "note": row[4], "rewatch": bool(row[5]), "film": json.loads(row[6]), "sourceUrl": row[7] or ""} for row in rows]

    def watched_without_poster(self):
        rows = self.query("SELECT id, watched_date, venue, rating, note, rewatch, film, source_url FROM watched_films", fetch=True)
        items = [{"id": row[0], "date": row[1], "venue": json.loads(row[2] or "{}"), "rating": row[3], "note": row[4], "rewatch": bool(row[5]), "film": json.loads(row[6] or "{}"), "sourceUrl": row[7] or ""} for row in rows]
        return [item for item in items if not (item["film"].get("poster") or item["film"].get("posterFr") or item["film"].get("posterOriginal"))]

    def watched_source_urls(self):
        return {row[0] for row in self.query("SELECT source_url FROM watched_films WHERE source_url <> ''", fetch=True)}

    def watched_film_keys(self):
        watched_rows = self.query("SELECT film FROM watched_films", fetch=True)
        post_rows = self.query("SELECT movie_title, film FROM posts", fetch=True)
        film_ids = set()
        film_titles = set()
        for (film_json,) in watched_rows:
            film = json.loads(film_json or "{}")
            if film.get("id") is not None:
                film_ids.add(str(film["id"]))
            if film.get("title"):
                film_titles.add(normalized_title(film["title"]))
        for movie_title, film_json in post_rows:
            film = json.loads(film_json or "{}")
            if film.get("id") is not None:
                film_ids.add(str(film["id"]))
            film_titles.add(normalized_title(film.get("title") or movie_title))
        return film_ids, film_titles

    def update_watched(self, item_id, item):
        values = (item["date"], json.dumps(item.get("venue", {})), item.get("rating"), item.get("note", ""), int(bool(item.get("rewatch"))), json.dumps(item.get("film", {})), item.get("sourceUrl", ""), item_id)
        self.query("UPDATE watched_films SET watched_date = ?, venue = ?, rating = ?, note = ?, rewatch = ?, film = ?, source_url = ? WHERE id = ?", values)
        print("Database schema ready.", flush=True)

    def delete_watched(self, item_id):
        self.query("DELETE FROM watched_films WHERE id = ?", (item_id,))

    def insert_post(self, post):
        values = (post["title"], post["movieTitle"], post["date"], post["rating"], post.get("context", ""), json.dumps(post.get("venue", {})), json.dumps(post.get("tags", [])), post["body"], post.get("conclusion", ""), json.dumps(post.get("film", {})), json.dumps(post.get("photos", [])))
        statement = "INSERT INTO posts (title, movie_title, watched_date, rating, context, venue, tags, body, conclusion, film, photos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        if self.postgres:
            return self.query(statement + " RETURNING id", values, True)[0][0]
        cursor = self.connection.cursor()
        cursor.execute(statement, values)
        post_id = cursor.lastrowid
        self.connection.commit()
        cursor.close()
        return post_id

    def serialize(self, row):
        return {"id": row[0], "title": row[1], "movieTitle": row[2], "date": row[3], "rating": row[4], "context": row[5], "venue": json.loads(row[6] or "{}"), "tags": json.loads(row[7]), "body": row[8], "conclusion": row[9], "film": json.loads(row[10]), "photos": json.loads(row[11] or "[]")}

    def all_posts(self, limit=None, offset=0):
        statement = "SELECT id, title, movie_title, watched_date, rating, context, venue, tags, body, conclusion, film, photos FROM posts ORDER BY watched_date DESC"
        params = ()
        if limit is not None:
            statement += " LIMIT ? OFFSET ?"
            params = (limit, offset)
        rows = self.query(statement, params, fetch=True)
        return [self.serialize(row) for row in rows]

    def get_post(self, post_id):
        rows = self.query("SELECT id, title, movie_title, watched_date, rating, context, venue, tags, body, conclusion, film, photos FROM posts WHERE id = ?", (post_id,), True)
        return self.serialize(rows[0]) if rows else None

    def update_post(self, post_id, post):
        values = (post["title"], post["movieTitle"], post["date"], post["rating"], post.get("context", ""), json.dumps(post.get("venue", {})), json.dumps(post.get("tags", [])), post["body"], post.get("conclusion", ""), json.dumps(post.get("film", {})), json.dumps(post.get("photos", [])), post_id)
        self.query("UPDATE posts SET title = ?, movie_title = ?, watched_date = ?, rating = ?, context = ?, venue = ?, tags = ?, body = ?, conclusion = ?, film = ?, photos = ? WHERE id = ?", values)

    def delete_post(self, post_id):
        self.query("DELETE FROM posts WHERE id = ?", (post_id,))

db = Database()

# Failed author logins per client: after MAX_LOGIN_FAILURES wrong passwords the
# client is locked out for LOGIN_LOCK_SECONDS, even with the right password.
MAX_LOGIN_FAILURES = 5
LOGIN_LOCK_SECONDS = 15 * 60
login_failures = {}
login_failures_lock = threading.Lock()

class CinematekHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query).get("query", [""])[0].strip()
        if parsed.path == "/api/posts":
            limit = min(max(int(parse_qs(parsed.query).get("limit", [8])[0]), 1), 50)
            offset = max(int(parse_qs(parsed.query).get("offset", [0])[0]), 0)
            return self.send_json(db.all_posts(limit, offset))
        if parsed.path.startswith("/api/posts/"):
            post_id = parsed.path.rsplit("/", 1)[-1]
            post = db.get_post(int(post_id)) if post_id.isdigit() else None
            return self.send_json(post if post else {"error": "Critique introuvable."}, 200 if post else 404)
        if parsed.path == "/api/poster":
            poster_url = parse_qs(parsed.query).get("url", [""])[0]
            poster = urlparse(poster_url)
            if poster.scheme != "https" or poster.hostname != "image.tmdb.org" or not poster.path.startswith("/t/p/"):
                return self.send_json({"error": "Poster unavailable."}, 400)
            try:
                request = Request(poster_url, headers={"Accept": "image/*"})
                with urlopen(request, timeout=10) as response:
                    return self.send_bytes(response.read(), response.headers.get_content_type())
            except (HTTPError, URLError, TimeoutError):
                return self.send_json({"error": "Poster unavailable."}, 502)
        if parsed.path == "/api/watched":
            params = parse_qs(parsed.query)
            limit = min(max(int(params.get("limit", [8])[0]), 1), 50)
            offset = max(int(params.get("offset", [0])[0]), 0)
            return self.send_json(db.all_watched(limit, offset))
        if parsed.path == "/api/push/key":
            keys = push_keys()
            return self.send_json({"publicKey": keys[0]} if keys else {"error": "Notifications are not available."}, 200 if keys else 503)
        if parsed.path == "/api/export":
            if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
            return self.send_json(db.export_all())
        if parsed.path in ("/rss.xml", "/feed.xml"):
            return self.send_rss()
        match = re.fullmatch(r"/critique/(\d+)/?", parsed.path)
        if match:
            return self.send_critique_page(int(match.group(1)))
        if parsed.path == "/api/search": return self.search_tmdb(query)
        if parsed.path == "/api/movie": return self.movie_details(parse_qs(parsed.query).get("id", [""])[0].strip())
        if parsed.path == "/api/places": return self.search_places(query)
        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/auth":
            if self.login_locked():
                return self.send_json({"error": "Too many attempts.", "retryAfter": LOGIN_LOCK_SECONDS}, 429)
            authenticated = self.authorized()
            if authenticated:
                remember_site_origin(self.headers.get("Origin", ""))
            return self.send_json({"authenticated": authenticated}, 200 if authenticated else 401)
        if path == "/api/letterboxd/sync":
            if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
            payload = self.read_json()
            return self.sync_letterboxd(str(payload.get("username", "")).strip())
        if path == "/api/push/subscribe":
            payload = self.read_json()
            endpoint = str(payload.get("endpoint", ""))
            keys = payload.get("keys") or {}
            if not valid_push_endpoint(endpoint) or not isinstance(keys, dict) or not all(isinstance(keys.get(name), str) and 0 < len(keys[name]) <= 200 for name in ("p256dh", "auth")):
                return self.send_json({"error": "Invalid subscription."}, 400)
            db.save_subscription(endpoint, {"p256dh": keys["p256dh"], "auth": keys["auth"]})
            return self.send_json({"subscribed": True}, 201)
        if path == "/api/push/unsubscribe":
            db.delete_subscription(str(self.read_json().get("endpoint", "")))
            return self.send_json({"subscribed": False})
        if path == "/api/watched/fill-posters":
            if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
            return self.send_json(self.fill_missing_posters())
        if path == "/api/watched":
            if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
            return self.send_json({"id": db.insert_watched(self.read_json())}, 201)
        if path != "/api/posts": return self.send_json({"error": "Not found."}, 404)
        if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
        post_id = db.insert_post(self.read_json())
        post = db.get_post(post_id)
        threading.Thread(target=notify_subscribers, args=(post, self.site_origin()), daemon=True).start()
        return self.send_json(post, 201)

    def do_PUT(self):
        path = urlparse(self.path).path
        if path.startswith("/api/watched/"):
            if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
            item_id = int(path.rsplit("/", 1)[-1])
            db.update_watched(item_id, self.read_json())
            return self.send_json({"id": item_id})
        if not path.startswith("/api/posts/"):
            return self.send_json({"error": "Not found."}, 404)
        if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
        post_id = int(path.rsplit("/", 1)[-1])
        db.update_post(post_id, self.read_json())
        return self.send_json(db.get_post(post_id))

    def do_DELETE(self):
        path = urlparse(self.path).path
        if not self.authorized(): return self.send_json({"error": "Author access required."}, 401)
        try:
            item_id = int(path.rsplit("/", 1)[-1])
        except ValueError:
            return self.send_json({"error": "Invalid entry ID."}, 400)
        if path.startswith("/api/watched/"):
            db.delete_watched(item_id)
            return self.send_json({"id": item_id})
        if path.startswith("/api/posts/"):
            db.delete_post(item_id)
            return self.send_json({"id": item_id})
        return self.send_json({"error": "Not found."}, 404)

    def client_key(self):
        # Behind a reverse proxy every request comes from 127.0.0.1; the proxy
        # appends the real address to X-Forwarded-For.
        forwarded = self.headers.get("X-Forwarded-For", "").split(",")[-1].strip()
        return forwarded or self.client_address[0]

    def login_locked(self):
        with login_failures_lock:
            entry = login_failures.get(self.client_key())
            return bool(entry and entry["until"] > time.time())

    def authorized(self):
        password = os.environ.get("AUTHOR_PASSWORD", "")
        given = self.headers.get("X-Author-Password")
        if not password or given is None or self.login_locked():
            return False
        if hmac.compare_digest(given.encode(), password.encode()):
            with login_failures_lock:
                login_failures.pop(self.client_key(), None)
            return True
        with login_failures_lock:
            entry = login_failures.setdefault(self.client_key(), {"count": 0, "until": 0})
            entry["count"] += 1
            if entry["count"] >= MAX_LOGIN_FAILURES:
                entry["count"] = 0
                entry["until"] = time.time() + LOGIN_LOCK_SECONDS
                print(f"Author login locked for {self.client_key()} after repeated wrong passwords.", flush=True)
        return False

    def site_origin(self):
        stored = db.get_setting("site_origin")
        if stored:
            return stored
        host = self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "localhost"
        scheme = self.headers.get("X-Forwarded-Proto") or ("http" if host.startswith(("localhost", "127.0.0.1")) else "https")
        return f"{scheme}://{host}"

    def send_critique_page(self, post_id):
        try:
            with open(os.path.join(self.directory, "index.html"), encoding="utf-8") as page:
                document = page.read()
        except OSError:
            return self.send_json({"error": "Not found."}, 404)
        post = db.get_post(post_id)
        if post:
            origin = self.site_origin()
            film = post.get("film") or {}
            film_title = film.get("title") or post.get("movieTitle") or "Film"
            title = f"{post.get('title') or film_title} — {film_title}"
            description = leading_sentences(spoiler_free(post.get("conclusion") or post.get("body") or ""), 200)
            poster = film.get("posterFr") or film.get("poster") or film.get("posterOriginal") or ""
            if poster.startswith("/"):
                poster = origin + poster
            url = f"{origin}/critique/{post_id}"
            tags = [
                f"<title>{html.escape(title)} | my-cinematek</title>",
                f'<meta name="description" content="{html.escape(description)}" />',
                f'<link rel="canonical" href="{html.escape(url)}" />',
                '<meta property="og:type" content="article" />',
                '<meta property="og:site_name" content="my-cinematek" />',
                '<meta property="og:locale" content="fr_FR" />',
                f'<meta property="og:title" content="{html.escape(title)}" />',
                f'<meta property="og:description" content="{html.escape(description)}" />',
                f'<meta property="og:url" content="{html.escape(url)}" />',
                f'<meta name="twitter:card" content="{"summary_large_image" if poster else "summary"}" />',
            ]
            if poster:
                tags.append(f'<meta property="og:image" content="{html.escape(poster)}" />')
                tags.append(f'<meta property="og:image:alt" content="{html.escape("Affiche de " + film_title)}" />')
            meta = "\n    ".join(tags)
        else:
            meta = '<title>Critique introuvable | my-cinematek</title>\n    <meta name="robots" content="noindex" />'
        document = re.sub(r"<!-- meta -->.*?<!-- /meta -->", lambda _: f"<!-- meta -->\n    {meta}\n    <!-- /meta -->", document, count=1, flags=re.S)
        return self.send_text(document, "text/html; charset=utf-8", 200 if post else 404)

    def send_rss(self):
        origin = self.site_origin()
        items = []
        for post in db.all_posts(20, 0):
            film = post.get("film") or {}
            film_title = film.get("title") or post.get("movieTitle") or "Film"
            url = f"{origin}/critique/{post['id']}"
            try:
                published = format_datetime(datetime.fromisoformat(post["date"]).replace(tzinfo=timezone.utc))
            except (TypeError, ValueError):
                published = ""
            items.append(
                "<item>"
                f"<title>{html.escape(post.get('title') or film_title)} — {html.escape(film_title)}</title>"
                f"<link>{html.escape(url)}</link><guid>{html.escape(url)}</guid>"
                + (f"<pubDate>{published}</pubDate>" if published else "")
                + f"<description>{html.escape(leading_sentences(spoiler_free(post.get('conclusion') or ''), 300))}</description>"
                "</item>"
            )
        feed = (
            '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>'
            "<title>my-cinematek</title>"
            f"<link>{html.escape(origin)}/</link>"
            "<description>Revue personnelle de cinéma : critiques et séances.</description>"
            "<language>fr</language>" + "".join(items) + "</channel></rss>\n"
        )
        return self.send_text(feed, "application/rss+xml; charset=utf-8")

    def send_text(self, text, content_type, status=200):
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self): return json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))).decode("utf-8"))

    def search_tmdb(self, query):
        key = os.environ.get("TMDB_API_KEY")
        if not key: return self.send_json({"error": "Film search is not configured yet."}, 503)
        request = Request(f"{TMDB_API_URL}?api_key={key}&language=fr-FR&include_adult=false&query={quote_plus(query)}", headers={"Accept": "application/json"})
        try:
            with urlopen(request, timeout=10) as response: return self.send_json({"results": json.loads(response.read().decode()).get("results", [])})
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError): return self.send_json({"error": "Film catalogue is temporarily unavailable."}, 502)

    def movie_details(self, movie_id):
        key = os.environ.get("TMDB_API_KEY")
        if not key or not movie_id.isdigit(): return self.send_json({"error": "Film details are unavailable."}, 400)
        film = self.fetch_tmdb_movie(movie_id, key, "fr-FR")
        if not film:
            return self.send_json({"error": "Film details are temporarily unavailable."}, 502)
        if not film.get("overview") or not film.get("tagline"):
            english_film = self.fetch_tmdb_movie(movie_id, key, "en-US")
            if english_film:
                if not film.get("overview"): film["overview"] = english_film.get("overview", "")
                if not film.get("tagline"): film["tagline"] = english_film.get("tagline", "")
        poster_fr, poster_original = self.fetch_tmdb_posters(movie_id, key, film.get("original_language", ""))
        default_poster = poster_fr or poster_original or (f"https://image.tmdb.org/t/p/w500{film['poster_path']}" if film.get("poster_path") else "")
        director = next((person["name"] for person in film.get("credits", {}).get("crew", []) if person.get("job") == "Director"), "")
        return self.send_json({"id": film.get("id"), "title": film.get("title", ""), "originalTitle": film.get("original_title", ""), "originalLanguage": film.get("original_language", ""), "year": (film.get("release_date") or "")[:4], "releaseDate": film.get("release_date", ""), "poster": default_poster, "posterFr": poster_fr, "posterOriginal": poster_original, "runtime": film.get("runtime"), "genres": [item["name"] for item in film.get("genres", [])], "director": director, "cast": [item["name"] for item in film.get("credits", {}).get("cast", [])[:5]], "budget": film.get("budget") or 0, "countries": [item["name"] for item in film.get("production_countries", [])], "overview": film.get("overview", ""), "tagline": film.get("tagline", ""), "homepage": film.get("homepage", "")})

    def fetch_tmdb_movie(self, movie_id, key, language):
        request = Request(f"https://api.themoviedb.org/3/movie/{movie_id}?api_key={key}&language={language}&append_to_response=credits", headers={"Accept": "application/json"})
        try:
            with urlopen(request, timeout=10) as response:
                return json.loads(response.read().decode())
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError):
            return None

    def fetch_tmdb_posters(self, movie_id, key, original_language):
        languages = ",".join(dict.fromkeys(["fr", original_language, "en", "null"]))
        request = Request(f"https://api.themoviedb.org/3/movie/{movie_id}/images?api_key={key}&include_image_language={languages}", headers={"Accept": "application/json"})
        try:
            with urlopen(request, timeout=10) as response:
                posters = json.loads(response.read().decode()).get("posters", [])
            localized = [poster for poster in posters if poster.get("iso_639_1") == "fr"]
            neutral = [poster for poster in posters if poster.get("iso_639_1") is None]
            original = [poster for poster in posters if poster.get("iso_639_1") == original_language]
            english = [poster for poster in posters if poster.get("iso_639_1") == "en"]
            french_poster = (localized or neutral or [None])[0]
            original_poster = (original or neutral or english or [None])[0]
            french_url = f"https://image.tmdb.org/t/p/w500{french_poster['file_path']}" if french_poster else ""
            original_url = f"https://image.tmdb.org/t/p/w500{original_poster['file_path']}" if original_poster else ""
            return french_url, original_url
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError):
            return "", ""

    def search_places(self, query):
        if not query: return self.send_json({"results": []})
        request = Request(f"https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=fr,de,be,lu,ch,gb&q={quote_plus(query + ' cinema')}", headers={"User-Agent": "my-cinematek/1.0", "Accept": "application/json"})
        try:
            with urlopen(request, timeout=10) as response: places = json.loads(response.read().decode())
            return self.send_json({"results": [{"name": item.get("display_name", "").split(",")[0], "displayName": item.get("display_name", ""), "location": f"https://www.openstreetmap.org/?mlat={item.get('lat')}&mlon={item.get('lon')}#map=18/{item.get('lat')}/{item.get('lon')}"} for item in places]})
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError): return self.send_json({"error": "Cinema search is temporarily unavailable."}, 502)

    def sync_letterboxd(self, username):
        if not re.fullmatch(r"[A-Za-z0-9_-]+", username):
            return self.send_json({"error": "Letterboxd username is invalid."}, 400)
        rss_url = f"https://letterboxd.com/{username}/rss/"
        request = Request(rss_url, headers={"User-Agent": "my-cinematek/1.0", "Accept": "application/rss+xml, application/xml"})
        try:
            with urlopen(request, timeout=15) as response:
                root = ET.fromstring(response.read())
        except (HTTPError, URLError, TimeoutError, ET.ParseError):
            return self.send_json({"error": "Letterboxd feed unavailable or private."}, 502)

        namespace = "{http://letterboxd.com/ns/}"
        known_sources = db.watched_source_urls()
        known_film_ids, known_film_titles = db.watched_film_keys()
        imported = 0
        skipped = 0
        for item in root.findall("./channel/item"):
            source_url = (item.findtext("link") or item.findtext("guid") or "").strip()
            if not source_url or source_url in known_sources:
                skipped += 1
                continue
            title = (item.findtext(f"{namespace}filmTitle") or "").strip()
            if not title:
                title = (item.findtext("title") or "Film sans titre").split(" - ", 1)[0].strip()
            title = re.sub(r"(?:\s*[,(-]\s*|\s+)\d{4}\)?\s*$", "", title).strip()
            year = (item.findtext(f"{namespace}filmYear") or "").strip()
            watched_date = (item.findtext(f"{namespace}watchedDate") or "").strip()
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", watched_date):
                try:
                    watched_date = parsedate_to_datetime(item.findtext("pubDate", "")).date().isoformat()
                except (TypeError, ValueError, OverflowError):
                    skipped += 1
                    continue
            member_rating = (item.findtext(f"{namespace}memberRating") or "").strip()
            try:
                rating = float(member_rating) if member_rating else None
            except ValueError:
                rating = None
            tmdb_id = (item.findtext(f"{namespace}tmdbMovieId") or item.findtext("tmdbMovieId") or "").strip()
            film = {"title": title, "year": year, "poster": ""}
            if tmdb_id.isdigit():
                # Letterboxd gives the TMDB id: fetch that film's posters directly
                # instead of trusting the first result of a title search.
                film["id"] = int(tmdb_id)
                film.update(self.tmdb_posters_for(tmdb_id))
            else:
                film.update(self.find_tmdb_film(title, year))
            tmdb_id = str(film.get("id") or "")
            if (tmdb_id and tmdb_id in known_film_ids) or normalized_title(title) in known_film_titles:
                skipped += 1
                continue
            db.insert_watched({"date": watched_date, "venue": {}, "rating": rating, "note": "", "rewatch": False, "film": film, "sourceUrl": source_url})
            known_sources.add(source_url)
            if tmdb_id:
                known_film_ids.add(tmdb_id)
            known_film_titles.add(normalized_title(title))
            imported += 1
        posters = self.fill_missing_posters()
        return self.send_json({"username": username, "imported": imported, "skipped": skipped, "postersFilled": posters["filled"]})

    def tmdb_posters_for(self, movie_id):
        key = os.environ.get("TMDB_API_KEY")
        if not key or not str(movie_id).isdigit():
            return {}
        film = self.fetch_tmdb_movie(str(movie_id), key, "fr-FR") or {}
        poster_fr, poster_original = self.fetch_tmdb_posters(str(movie_id), key, film.get("original_language") or "en")
        if not poster_fr and not poster_original and film.get("poster_path"):
            poster_fr = f"https://image.tmdb.org/t/p/w500{film['poster_path']}"
        default_poster = poster_fr or poster_original
        if not default_poster:
            return {}
        return {"poster": default_poster, "posterFr": poster_fr or default_poster, "posterOriginal": poster_original or default_poster}

    def fill_missing_posters(self, limit=40):
        filled = 0
        missing = db.watched_without_poster()
        for item in missing[:limit]:
            film = item["film"]
            if str(film.get("id") or "").isdigit():
                found = self.tmdb_posters_for(film["id"])
            elif film.get("title"):
                match = self.find_tmdb_film(film["title"], str(film.get("year") or ""))
                found = {key: value for key, value in match.items() if value} if match.get("poster") else {}
            else:
                found = {}
            if found.get("poster"):
                item["film"] = {**film, **found}
                db.update_watched(item["id"], item)
                filled += 1
        return {"filled": filled, "missing": len(missing) - filled}

    def find_tmdb_film(self, title, year):
        key = os.environ.get("TMDB_API_KEY")
        if not key:
            return {}
        year_query = f"&year={quote_plus(year)}" if year.isdigit() else ""
        request = Request(f"{TMDB_API_URL}?api_key={key}&language=fr-FR&include_adult=false&query={quote_plus(title)}{year_query}", headers={"Accept": "application/json"})
        try:
            with urlopen(request, timeout=10) as response:
                results = json.loads(response.read().decode()).get("results", [])
            if not results:
                return {}
            match = results[0]
            return {"id": match.get("id"), "title": match.get("title") or title, "originalTitle": match.get("original_title") or title, "year": (match.get("release_date") or year)[:4], "poster": f"https://image.tmdb.org/t/p/w500{match['poster_path']}" if match.get("poster_path") else ""}
        except (HTTPError, URLError, TimeoutError, json.JSONDecodeError):
            return {}

    def send_json(self, payload, status=200):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.end_headers()
        self.wfile.write(body)

    def send_bytes(self, body, content_type):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        self.wfile.write(body)

def valid_push_endpoint(endpoint):
    parsed = urlparse(endpoint)
    host = parsed.hostname or ""
    return parsed.scheme == "https" and len(endpoint) <= 1000 and any(host == name or (name.startswith(".") and host.endswith(name)) for name in PUSH_HOSTS)

def spoiler_free(text):
    return re.sub(r"\[spoiler\].*?(\[/spoiler\]|$)", "", str(text or ""), flags=re.S | re.I)

def leading_sentences(text, max_length):
    """Whole sentences that fit in max_length; the first one is always kept."""
    text = re.sub(r"\s+", " ", str(text or "")).strip()
    result = ""
    for sentence in re.findall(r"[^.!?…]+(?:[.!?…]+[»\"”)]*|$)", text):
        sentence = sentence.strip()
        if not sentence:
            continue
        candidate = f"{result} {sentence}" if result else sentence
        if result and len(candidate) > max_length:
            break
        result = candidate
    return result

def remember_site_origin(origin):
    # Only called after a successful author login, so the stored address is
    # the one the author really uses to reach the site.
    parsed = urlparse(origin)
    if parsed.scheme == "https" and parsed.hostname and not parsed.path.strip("/") and db.get_setting("site_origin") != origin:
        db.set_setting("site_origin", origin)

push_keys_cache = []
push_keys_lock = threading.Lock()

def b64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

def b64url_decode(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))

def push_keys():
    """(public, private) VAPID keys, created on first use and kept in the
    database, so no setup is needed. Returns None if cryptography is missing."""
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
    except ImportError:
        return None
    with push_keys_lock:
        if push_keys_cache:
            return push_keys_cache[0]
        public_key, private_key = db.get_setting("vapid_public_key"), db.get_setting("vapid_private_key")
        if not public_key or not private_key:
            key = ec.generate_private_key(ec.SECP256R1())
            private_key = b64url(key.private_numbers().private_value.to_bytes(32, "big"))
            public_key = b64url(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
            db.set_setting("vapid_private_key", private_key)
            db.set_setting("vapid_public_key", public_key)
            print("Notification keys created.", flush=True)
        push_keys_cache.append((public_key, private_key))
        return push_keys_cache[0]

def send_push(subscription, payload, keys, subject, ttl):
    """Send one Web Push message (RFC 8291 encryption, RFC 8292 VAPID) using
    only the cryptography package. Returns the push service's HTTP status."""
    import hashlib
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    def hkdf(salt, ikm, info, length):
        prk = hmac.new(salt, ikm, hashlib.sha256).digest()
        return hmac.new(prk, info + b"\x01", hashlib.sha256).digest()[:length]

    # Encrypt the payload for the reader's browser.
    reader_public = b64url_decode(subscription["keys"]["p256dh"])
    auth_secret = b64url_decode(subscription["keys"]["auth"])
    reader_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), reader_public)
    local_key = ec.generate_private_key(ec.SECP256R1())
    local_public = local_key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    shared = local_key.exchange(ec.ECDH(), reader_key)
    ikm = hkdf(auth_secret, shared, b"WebPush: info\x00" + reader_public + local_public, 32)
    salt = os.urandom(16)
    content_key = hkdf(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = hkdf(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    ciphertext = AESGCM(content_key).encrypt(nonce, payload.encode() + b"\x02", None)
    body = salt + (4096).to_bytes(4, "big") + bytes([len(local_public)]) + local_public + ciphertext

    # Sign a short-lived token so the push service knows the site sent it.
    endpoint = urlparse(subscription["endpoint"])
    claims = {"aud": f"{endpoint.scheme}://{endpoint.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": subject}
    signing_input = b64url(json.dumps({"typ": "JWT", "alg": "ES256"}).encode()) + "." + b64url(json.dumps(claims).encode())
    signing_key = ec.derive_private_key(int.from_bytes(b64url_decode(keys[1]), "big"), ec.SECP256R1())
    r, s = decode_dss_signature(signing_key.sign(signing_input.encode(), ec.ECDSA(hashes.SHA256())))
    token = signing_input + "." + b64url(r.to_bytes(32, "big") + s.to_bytes(32, "big"))

    request = Request(subscription["endpoint"], data=body, method="POST", headers={
        "Authorization": f"vapid t={token}, k={keys[0]}",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(ttl),
        "Urgency": "normal",
    })
    try:
        with urlopen(request, timeout=10) as response:
            return response.status
    except HTTPError as error:
        return error.code

def notify_subscribers(post, origin):
    keys = push_keys()
    if not post or not keys:
        return
    film = post.get("film") or {}
    title = film.get("title") or post.get("movieTitle") or "Nouvelle critique"
    payload = json.dumps({
        "title": f"Nouvelle critique · {title}",
        "body": post.get("title") or title,
        "url": f"/critique/{post['id']}",
        "tag": f"review-{post['id']}",
    })
    sent = 0
    for subscription in db.all_subscriptions():
        if not valid_push_endpoint(subscription["endpoint"]):
            db.delete_subscription(subscription["endpoint"])
            continue
        try:
            status = send_push(subscription, payload, keys, origin, 7 * 24 * 3600)
        except Exception as error:
            print(f"Push notification failed: {error}", flush=True)
            continue
        if 200 <= status < 300:
            sent += 1
        elif status in (404, 410):
            # The reader unsubscribed or the browser dropped the subscription.
            db.delete_subscription(subscription["endpoint"])
        else:
            print(f"Push notification failed: HTTP {status}", flush=True)
    print(f"Push notifications sent: {sent}.", flush=True)

if __name__ == "__main__":
    push_keys()
    # Empty HOST listens on all interfaces
    host = os.environ.get("HOST", "")
    port = int(os.environ.get("PORT", "8000"))
    print(f"Starting my-cinematek on {host or '*'}:{port}...", flush=True)
    ThreadingHTTPServer((host, port), CinematekHandler).serve_forever()
