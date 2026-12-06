#!/usr/bin/env python3
"""
What this file does: End-to-end Milestone 5E (v1.12.0) Multi-Language (i18n) Content, Automated SEO / Sitemap Engine & 1-Click Safe Updater verification suite (Windows + Ubuntu 24.04 WSL compatible) testing 012 migrations + .down.sql reversibility, dedicated power_db pool isolation (main at 127/128), clean root en + prefixed /es/* & /ar/* (RTL) routing, self-canonical & reciprocal hreflang tags, Needs Update drift detection, dynamic /sitemap.xml (with xhtml:link alternates & noindex/draft exclusion), /robots.txt, XSS-safe JSON-LD, and GRAB-E402 + SHA256SUMS.txt 1-click updater + snapshot rollback.
What happens if deleted: Cross-OS HTTP and database verification for Milestone 5E (v1.12.0) is lost.
"""

import hashlib
import http.client
import http.server
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def resolve_grab_bin():
    env_bin = os.environ.get("GRAB_BIN", "").strip()
    if env_bin and os.path.exists(env_bin):
        return env_bin
    if os.name == "nt":
        for cand in (
            r"C:\Program Files\GRAB\grab.exe",
            r"C:\Development\grab.progress\dist\grab-windows-amd64.exe",
        ):
            if os.path.exists(cand):
                return cand
    for name in ("grab", "grab-linux-amd64"):
        found = shutil.which(name)
        if found:
            return found
    for cand in ("/usr/local/bin/grab", "/usr/bin/grab"):
        if os.path.exists(cand):
            return cand
    raise FileNotFoundError("Could not locate grab CLI binary")


GRAB_BIN = resolve_grab_bin()


def run_grab(args, env=None):
    merged = os.environ.copy()
    if env:
        merged.update(env)
    res = subprocess.run(
        [GRAB_BIN] + args,
        cwd=ROOT,
        env=merged,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if res.returncode != 0:
        raise AssertionError(
            f"grab {' '.join(args)} failed ({res.returncode}):\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
        )
    return res


def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def http_req(port, method, path, body=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    hdrs = dict(headers or {})
    payload = None
    if body is not None:
        if isinstance(body, (dict, list)):
            payload = json.dumps(body).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
        else:
            payload = body.encode("utf-8") if isinstance(body, str) else body
    conn.request(method, path, body=payload, headers=hdrs)
    resp = conn.getresponse()
    raw = resp.read().decode("utf-8", errors="replace")
    r_hdrs = {k.lower(): v for k, v in resp.getheaders()}
    cookies = resp.headers.get_all("Set-Cookie") or []
    conn.close()
    parsed = None
    if "application/json" in r_hdrs.get("content-type", ""):
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = None
    return resp.status, r_hdrs, cookies, raw, parsed


def extract_cookie(set_cookies, name="grablab_session"):
    for sc in set_cookies:
        first = sc.split(";", 1)[0].strip()
        if first.startswith(name + "="):
            return first
    return ""


class Client:
    def __init__(self, port):
        self.port = port
        self.cookie = ""
        self.csrf = ""

    def login(self, email, password, setup=False, name="Admin"):
        path = "/api/auth/setup" if setup else "/api/auth/login"
        body = {"email": email, "password": password}
        if setup:
            body["display_name"] = name
        st, _, cookies, raw, js = http_req(self.port, "POST", path, body)
        assert st in (200, 201), f"Auth failed {path}: {st} {raw}"
        self.cookie = extract_cookie(cookies)
        self.csrf = js["csrf_token"]
        return js

    def req(self, method, path, body=None, headers=None, omit_csrf=False, omit_cookie=False):
        hdrs = dict(headers or {})
        if not omit_cookie and self.cookie:
            hdrs.setdefault("Cookie", self.cookie)
        if not omit_csrf and self.csrf and method in ("POST", "PUT", "PATCH", "DELETE"):
            hdrs.setdefault("X-CSRF-Token", self.csrf)
        return http_req(self.port, method, path, body=body, headers=hdrs)


def start_mock_release_server():
    good_bundle = b"GrabLab-CMS-v1.12.1-Verified-Bundle-Payload"
    good_sha = hashlib.sha256(good_bundle).hexdigest()
    tampered_bundle = b"Tampered-Malicious-Bundle-Payload"

    class MockReleaseHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

        def do_GET(self):
            base = f"http://127.0.0.1:{self.server.server_port}"
            if self.path == "/releases/latest":
                body = json.dumps({
                    "tag_name": "v1.12.1",
                    "html_url": f"{base}/releases/tag/v1.12.1",
                    "assets": [
                        {"name": "grablab-cms-v1.12.1-bundle.zip", "browser_download_url": f"{base}/download/bundle.zip"},
                        {"name": "SHA256SUMS.txt", "browser_download_url": f"{base}/download/SHA256SUMS.txt"},
                    ],
                }).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/releases/tampered":
                body = json.dumps({
                    "tag_name": "v1.12.1-bad",
                    "html_url": f"{base}/releases/tag/v1.12.1-bad",
                    "assets": [
                        {"name": "grablab-cms-v1.12.1-bundle.zip", "browser_download_url": f"{base}/download/tampered.zip"},
                        {"name": "SHA256SUMS.txt", "browser_download_url": f"{base}/download/SHA256SUMS.txt"},
                    ],
                }).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/download/SHA256SUMS.txt":
                body = f"{good_sha}  grablab-cms-v1.12.1-bundle.zip\n".encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/download/bundle.zip":
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(good_bundle)))
                self.end_headers()
                self.wfile.write(good_bundle)
            elif self.path == "/download/tampered.zip":
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(tampered_bundle)))
                self.end_headers()
                self.wfile.write(tampered_bundle)
            else:
                self.send_response(404)
                self.end_headers()

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockReleaseHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, good_sha


def main():
    tmp_dir = tempfile.mkdtemp(prefix="gl_v1120_test_")
    proc = None
    log_fh = None
    mock_srv = None
    try:
        print("[1/7] Checking canonical format, grab check, and 012 migration + .down.sql reversibility...")
        for rel in [
            "src/app.grab",
            "migrations/012_power_i18n_seo.grab",
            "migrations/012_power_i18n_seo_postgres.grab",
            "migrations/012_power_i18n_seo_mariadb.grab",
        ]:
            run_grab(["check", "--platform-config", "grab.platform.json", rel])
            fmt = run_grab(["format", rel])
            with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
                assert fmt.stdout == f.read(), f"{rel} is not canonically formatted"

        upg_db = os.path.join(tmp_dir, "upgrade.db")
        upg_cfg = os.path.join(tmp_dir, "upg_db.json")
        with open(upg_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": upg_db}}}, f)
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/011_power_navigation.grab"])
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/012_power_i18n_seo.grab"])
        conn = sqlite3.connect(upg_db)
        tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        expected_v12 = {"cms_locales", "cms_entry_localizations", "cms_seo_templates", "cms_system_updates"}
        assert expected_v12.issubset(tbls), f"Missing v12 tables: {expected_v12 - tbls}"
        with open(os.path.join(ROOT, "migrations", "012_power_i18n_seo.down.sql"), "r", encoding="utf-8") as df:
            conn.executescript(df.read())
        tbls_after = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert not (expected_v12 & tbls_after), "v12 tables were not cleanly rolled back by 012 .down.sql"
        conn.close()

        mock_srv, good_sha = start_mock_release_server()
        mock_port = mock_srv.server_port

        db_path = os.path.join(tmp_dir, "v1120.db")
        db_cfg = os.path.join(tmp_dir, "db.json")
        with open(db_cfg, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "connections": {
                        "main": {"driver": "sqlite", "path": db_path},
                        "power": {"driver": "sqlite", "path": db_path},
                    }
                },
                f,
            )
        run_grab(["migrate", "--db-config", db_cfg, "--allow-db", "main:migrate", "migrations/012_power_i18n_seo.grab"])
        run_grab(["run", "--db-config", db_cfg, "--allow-db", "main:read-write", "--allow-read", ".", "migrations/seed.grab"])

        uploads_dir = os.path.join(tmp_dir, "uploads")
        os.makedirs(uploads_dir, exist_ok=True)
        env = os.environ.copy()
        env["GRABLAB_UPLOAD_DIR"] = uploads_dir
        env["GRABLAB_MASTER_KEY"] = "0123456789abcdef0123456789abcdef"
        env["GRABLAB_ALLOW_LOOPBACK_UPDATER"] = "1"
        env["GRABLAB_UPDATER_API_URL"] = f"http://127.0.0.1:{mock_port}/releases/latest"

        log_path = os.path.join(tmp_dir, "srv.log")
        log_fh = open(log_path, "w", encoding="utf-8")
        port = find_free_port()
        proc = subprocess.Popen(
            [
                GRAB_BIN,
                "serve",
                "--addr",
                f"127.0.0.1:{port}",
                "--allow-scripts",
                "--db-config",
                db_cfg,
                "--allow-db",
                "main:read-write",
                "--allow-db",
                "power:read-write",
                "--platform-config",
                "grab.platform.json",
                "--allow-cache",
                "cms:read-write",
                "--allow-cache",
                "cms:limit",
                "--allow-env",
                "GRABLAB_UPLOAD_DIR,GRABLAB_MASTER_KEY,GRABLAB_ALLOW_LOOPBACK_UPDATER,GRABLAB_UPDATER_API_URL",
                "--allow-net",
                f"127.0.0.1:{mock_port}",
                "--allow-read",
                ".",
                "--allow-read",
                uploads_dir,
                "--allow-write",
                uploads_dir,
                "--static",
                "public",
                "src/app.grab",
            ],
            cwd=ROOT,
            env=env,
            stdout=log_fh,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

        ready = False
        for _ in range(100):
            try:
                st, _, _, _, _ = http_req(port, "GET", "/_health")
                if st == 200:
                    ready = True
                    break
            except Exception:
                pass
            time.sleep(0.15)
        if not ready:
            log_fh.flush()
            with open(log_path, "r", encoding="utf-8", errors="replace") as lf:
                raise AssertionError(f"Server did not become ready. Log:\n{lf.read()}")

        print("[2/7] Testing power_db isolation, RBAC, CSRF, MCP Bearer rejection, and zero-<div> HTML...")
        admin = Client(port)
        admin.login("admin@example.com", "AdminPass12345!", setup=True, name="Admin Owner")
        for email, role, pw in [
            ("editor@example.com", "editor", "EditorPass12345!"),
            ("author@example.com", "author", "AuthorPass12345!"),
            ("viewer@example.com", "viewer", "ViewerPass12345!"),
        ]:
            st, _, _, raw, _ = admin.req(
                "POST", "/api/admin/users", {"email": email, "display_name": role.title(), "role": role, "password": pw}
            )
            assert st == 201, f"Create {role} failed: {st} {raw}"

        editor = Client(port)
        editor.login("editor@example.com", "EditorPass12345!")
        author = Client(port)
        author.login("author@example.com", "AuthorPass12345!")
        viewer = Client(port)
        viewer.login("viewer@example.com", "ViewerPass12345!")

        st, _, _, raw, l_init = editor.req("GET", "/api/admin/locales")
        assert st == 200 and l_init["power_db_dedicated"] is True and l_init["power_db_alias"] == "power", raw
        assert any(l["code"] == "en" and l["is_default"] is True for l in l_init["locales"]), l_init

        for adm_path in ("/admin/seo", "/admin/locales"):
            st, _, _, html_adm, _ = editor.req("GET", adm_path)
            assert st == 200 and "<div" not in html_adm.lower(), f"Forbidden <div> on {adm_path}"
            assert author.req("GET", adm_path)[0] == 403
            assert viewer.req("GET", adm_path)[0] == 403

        st, _, _, html_upd, _ = admin.req("GET", "/admin/updates")
        assert st == 200 and "<div" not in html_upd.lower()
        assert editor.req("GET", "/admin/updates")[0] == 403
        assert author.req("GET", "/admin/updates")[0] == 403
        assert viewer.req("GET", "/admin/updates")[0] == 403

        assert http_req(port, "GET", "/api/admin/locales")[0] == 401
        assert http_req(port, "GET", "/api/admin/updates", headers={"Authorization": "Bearer mcp_tok"})[0] == 401
        assert admin.req("POST", "/api/admin/locales", {"code": "fr", "label": "French"}, omit_csrf=True)[0] == 403
        assert editor.req("POST", "/api/admin/locales", {"code": "fr", "label": "French"})[0] == 403

        print("[3/7] Testing multi-language (i18n) routing, hreflang alternates, RTL, ON DELETE RESTRICT, and Needs Update drift...")
        assert admin.req("POST", "/api/admin/locales", {"code": "admin", "label": "Bad"})[0] == 422
        assert admin.req("POST", "/api/admin/locales", {"code": "es", "label": "Spanish", "native_label": "Espanol"})[0] == 201
        assert admin.req("POST", "/api/admin/locales", {"code": "ar", "label": "Arabic", "native_label": "Arabic", "is_rtl": True})[0] == 201

        st, _, _, raw, ent_list = editor.req("GET", "/api/entries")
        assert st == 200, raw
        about_entry = next(e for e in ent_list["entries"] if e["full_path"] == "/about")
        about_id = about_entry["id"]

        # Create published Spanish localization -> /es/about
        st, _, _, raw, es_res = editor.req(
            "PUT",
            f"/api/admin/entries/{about_id}/localizations/es",
            {
                "slug": "about",
                "title": "Acerca de GrabLab",
                "meta_title": "Acerca de GrabLab CMS",
                "meta_description": "Conoce GrabLab CMS en espanol.",
                "body_html": "<p>Hola mundo desde GrabLab.</p>",
                "translation_status": "published",
                "schema_type": "Article",
            },
        )
        assert st == 200 and es_res["localization"]["full_path"] == "/es/about", raw

        # Create published Arabic RTL localization with FAQPage JSON-LD XSS test
        st, _, _, raw, ar_res = editor.req(
            "PUT",
            f"/api/admin/entries/{about_id}/localizations/ar",
            {
                "slug": "about-ar",
                "title": "About Arabic </script><script>alert(1)</script>",
                "meta_title": "About Arabic",
                "meta_description": "Arabic guide",
                "body_html": "<p>Marhaba</p>",
                "translation_status": "published",
                "schema_type": "FAQPage",
                "schema_override": {"faq_items": [{"question": "Zero plugins?", "answer": "Yes, 100% core."}]},
            },
        )
        assert st == 200 and ar_res["localization"]["full_path"] == "/ar/about-ar", raw
        assert "</script><script>" not in ar_res["json_ld_preview"], ar_res

        # ON DELETE RESTRICT blocks deleting 'es' while localization exists
        assert admin.req("DELETE", "/api/admin/locales/es")[0] == 409

        # Root /about remains clean and emits reciprocal hreflang + x-default
        st, _, _, about_html, _ = http_req(port, "GET", "/about", headers={"Host": f"127.0.0.1:{port}"})
        assert st == 200 and "<div" not in about_html.lower()
        assert '<html lang="en" dir="ltr">' in about_html
        for tag_part in (
            'rel="canonical"',
            'hreflang="en"',
            'hreflang="es"',
            'hreflang="ar"',
            'hreflang="x-default"',
            f"http://127.0.0.1:{port}/es/about",
        ):
            assert tag_part in about_html, f"Missing {tag_part} on /about"

        # /es/about serves Spanish content with self-canonical and reciprocal hreflang
        st, _, _, es_html, _ = http_req(port, "GET", "/es/about", headers={"Host": f"127.0.0.1:{port}"})
        assert st == 200 and "<div" not in es_html.lower(), f"Unexpected /es/about: st={st} body={es_html[:500]}"
        assert '<html lang="es" dir="ltr">' in es_html
        assert "Acerca de GrabLab" in es_html
        assert 'rel="canonical" href="/es/about"' in es_html
        assert 'hreflang="x-default"' in es_html

        # /ar/about-ar serves RTL + XSS-safe FAQPage JSON-LD
        st, _, _, ar_html, _ = http_req(port, "GET", "/ar/about-ar", headers={"Host": f"127.0.0.1:{port}"})
        assert st == 200 and '<html lang="ar" dir="rtl">' in ar_html
        assert "</script><script>alert(1)" not in ar_html
        assert "FAQPage" in ar_html

        # Update default /about -> sibling published translations mark needs_update without unpublishing /es/about
        assert editor.req("PUT", f"/api/entries/{about_id}", {"title": "About GrabLab CMS v2", "body_html": "Updated core overview."})[0] == 200
        st, _, _, raw, loc_after = editor.req("GET", f"/api/admin/entries/{about_id}/localizations/es")
        assert st == 200 and loc_after["localization"]["translation_status"] == "needs_update", raw
        assert http_req(port, "GET", "/es/about")[0] == 200, "Live needs_update translation must stay publicly accessible"

        print("[4/7] Testing dynamic /sitemap.xml, noindex/draft exclusion, and /robots.txt...")
        # Create a draft entry (excluded) and a noindex localization (excluded)
        st, _, _, raw, d_ent = editor.req("POST", "/api/entries", {"content_type": "page", "slug": "secret-draft-5e", "title": "Secret Draft", "status": "draft", "body_html": "Hidden"})
        assert st == 201, raw
        st, _, _, raw, ni_ent = editor.req("POST", "/api/entries", {"content_type": "page", "slug": "hidden-noindex", "title": "Hidden Noindex", "status": "published", "body_html": "Noindex"})
        assert st == 201, raw
        ni_id = ni_ent["entry"]["id"]
        assert editor.req("PUT", f"/api/admin/entries/{ni_id}/localizations/en", {"slug": "hidden-noindex", "title": "Hidden Noindex", "robots_directive": "noindex,nofollow", "translation_status": "published"})[0] == 200

        st, sm_hdrs, _, sm_xml, _ = http_req(port, "GET", "/sitemap.xml", headers={"Host": f"127.0.0.1:{port}"})
        assert st == 200 and "application/xml" in sm_hdrs.get("content-type", ""), f"Unexpected /sitemap.xml: st={st} hdrs={sm_hdrs} body={sm_xml[:400]}"
        assert f"http://127.0.0.1:{port}/about" in sm_xml
        assert f"http://127.0.0.1:{port}/es/about" in sm_xml
        assert 'xhtml:link rel="alternate" hreflang="es"' in sm_xml
        assert "secret-draft-5e" not in sm_xml
        assert "hidden-noindex" not in sm_xml

        assert http_req(port, "GET", "/sitemap-index.xml")[0] == 200
        assert http_req(port, "GET", "/sitemap-1.xml")[0] == 200

        st, _, _, _, _ = editor.req("PUT", "/api/admin/seo/templates", {
            "content_type_slug": "page",
            "title_template": "{{title}} — {{site_name}}",
            "description_template": "{{excerpt}}",
            "default_schema_type": "Article",
            "robots_txt": "User-agent: *\nDisallow: /admin/\nDisallow: /private-vault/",
        })
        assert st == 200
        st, rb_hdrs, _, rb_txt, _ = http_req(port, "GET", "/robots.txt", headers={"Host": f"127.0.0.1:{port}"})
        assert st == 200 and "Disallow: /private-vault/" in rb_txt and f"Sitemap: http://127.0.0.1:{port}/sitemap.xml" in rb_txt

        print("[5/7] Testing live SEO preview ADR-025c metrics and schema validation...")
        st, _, _, raw, pv_res = editor.req("POST", "/api/admin/seo/preview", {
            "title": "GrabLab Multilingual Guide",
            "excerpt": "Complete overview of i18n routing.",
            "title_template": "{{title}} | {{site_name}}",
            "slug": "multilingual-guide",
            "locale_code": "es",
            "schema_type": "Article",
        })
        assert st == 200 and pv_res["preview"]["title_pixels"] > 0 and pv_res["preview"]["title_pixels_str"] == str(pv_res["preview"]["title_pixels"]), raw

        print("[6/7] Testing 1-Click Safe Updater (GRAB-E402, SHA256SUMS.txt mismatch reject, apply, and snapshot rollback)...")
        assert admin.req("POST", "/api/admin/updates/check", {"release_api_url": "http://169.254.169.254/latest/meta-data"})[0] == 422
        assert admin.req("POST", "/api/admin/updates/check", {"release_api_url": "https://evil.example.com/releases/latest"})[0] == 422

        # Tampered release bundle must fail SHA-256 verification
        st, _, _, raw, bad_chk = admin.req("POST", "/api/admin/updates/check", {"release_api_url": f"http://127.0.0.1:{mock_port}/releases/tampered"})
        assert st == 200, raw
        st_bad, _, _, raw_bad, _ = admin.req("POST", "/api/admin/updates/apply", {"update_id": bad_chk["update"]["id"]})
        assert st_bad == 422 and "sha256_mismatch" in raw_bad, raw_bad

        # Valid release check -> apply -> pre-update snapshot -> mutate setting -> rollback restores setting!
        st, _, _, raw, good_chk = admin.req("POST", "/api/admin/updates/check", {})
        assert st == 200 and good_chk["update"]["release_tag"] == "v1.12.1" and good_chk["update"]["expected_sha256"] == good_sha, raw
        upd_id = good_chk["update"]["id"]

        st, _, _, raw, app_res = admin.req("POST", "/api/admin/updates/apply", {"update_id": upd_id})
        assert st == 200 and app_res["update"]["status"] == "applied" and app_res["update"]["verified_sha256"] == good_sha, raw
        assert app_res["update"]["snapshot_id"].startswith("snap_") and len(app_res["update"]["snapshot_sha256"]) == 64

        assert admin.req("PUT", "/api/admin/settings/general", {"site_title": "Temporary Upgraded Title", "site_tagline": "Changed"})[0] == 200
        st, _, _, raw, rb_res = admin.req("POST", f"/api/admin/updates/{upd_id}/rollback", {})
        assert st == 200 and rb_res["update"]["status"] == "rolled_back" and rb_res["restored_snapshot_id"] == app_res["update"]["snapshot_id"], raw

        st, _, _, raw, set_after = admin.req("GET", "/api/admin/settings")
        assert st == 200 and set_after["general"]["site_title"] == "GrabLab CMS", f"Expected restored site_title, got {set_after}"

        print("[7/7] Verifying zero regression on existing root content routes...")
        assert http_req(port, "GET", "/blog/hello-world")[0] == 200
        assert http_req(port, "GET", "/_ready")[0] == 200

        print("ALL Milestone 5E (v1.12.0) checks PASSED!")
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
        if log_fh is not None:
            log_fh.close()
        if mock_srv is not None:
            mock_srv.shutdown()
            mock_srv.server_close()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
