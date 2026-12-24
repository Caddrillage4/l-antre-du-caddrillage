#!/usr/bin/env python3
"""
Synchronisation & Export des écrits pour l'application autonome hors-ligne
Télécharge tous les écrits depuis Supabase et génère 'seed_writings.json'
afin qu'ils soient directement embarqués dans le .dmg et le .app lors de la compilation.
"""

import urllib.request
import urllib.parse
import hashlib
import json
import os
import sys

SUPABASE_URL = "https://thyiltzizyzlehxhhbjk.supabase.co"
SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRoeWlsdHppenl6bGVoeGhoYmprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4NzMyNDAsImV4cCI6MjEwNzQ0OTI0MH0._0HV4R35WKS9KnFnJJ5Khh5AeOLbARPOSIld_NdgUQ0"

def guess_extension(url_str, file_name=""):
    for cand in (file_name, url_str):
        if not cand:
            continue
        clean = str(cand).lower().split("?")[0]
        for ext in (".pdf", ".odt", ".html", ".htm", ".zip", ".twee", ".txt"):
            if clean.endswith(ext):
                return ext.lstrip(".")
    return "pdf"

def download_offline_doc(url_str, item_id, suffix, file_name, offline_dir, stats):
    if not url_str or not str(url_str).startswith(("http://", "https://")):
        return None
    ext = guess_extension(url_str, file_name)
    url_hash = hashlib.md5(str(url_str).encode("utf-8")).hexdigest()[:8]
    safe_id = "".join(c for c in str(item_id) if c.isalnum() or c in ("-", "_")) or "doc"
    safe_suffix = "".join(c for c in str(suffix) if c.isalnum() or c in ("-", "_")) or "main"
    local_name = f"{safe_id}_{safe_suffix}_{url_hash}.{ext}"
    local_rel = f"offline_docs/{local_name}"
    local_abs = os.path.join(offline_dir, local_name)

    if os.path.exists(local_abs) and os.path.getsize(local_abs) > 0:
        stats["cached"] += 1
        return local_rel

    try:
        # Encoder proprement les espaces/accents éventuels dans l'URL
        parsed = urllib.parse.urlsplit(str(url_str))
        safe_url = urllib.parse.urlunsplit((
            parsed.scheme,
            parsed.netloc,
            urllib.parse.quote(urllib.parse.unquote(parsed.path), safe="/:@!$&'()*+,;=-._~"),
            parsed.query,
            parsed.fragment
        ))
        req = urllib.request.Request(safe_url, headers={"User-Agent": "AntreDuCaddrillage-OfflineSync/1.0"})
        with urllib.request.urlopen(req, timeout=45) as resp:
            raw_bytes = resp.read()
        if raw_bytes and len(raw_bytes) > 0:
            with open(local_abs, "wb") as f_out:
                f_out.write(raw_bytes)
            stats["downloaded"] += 1
            stats["bytes"] += len(raw_bytes)
            return local_rel
    except Exception as e:
        stats["failed"] += 1
        print(f"  ⚠️  Échec téléchargement hors-ligne ({file_name or item_id}): {e}")
    return None

def sync_seed():
    print("============================================================")
    print("  Export des écrits & configuration vers seed_writings.json")
    print("============================================================")
    
    script_dir = os.path.dirname(os.path.abspath(__file__))
    output_path = os.path.join(script_dir, "seed_writings.json")
    settings_output_path = os.path.join(script_dir, "site_settings.json")
    
    url = f"{SUPABASE_URL}/rest/v1/writings?select=*&order=created_at.desc"
    req = urllib.request.Request(url, headers={
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}"
    })
    
    try:
        print("1. Connexion à la base de données Supabase...")
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode())
            
        # Récupération de la configuration pour les releases, les jets, les notes d'intention, l'atelier et les projets abandonnés
        interactive_releases = {}
        writing_drafts = {}
        writing_intent_notes = {}
        workshop_ids = set()
        abandoned_ids = set()
        abandoned_notes = {}
        try:
            settings_url = f"{SUPABASE_URL}/storage/v1/object/public/pdfs/site_settings.json"
            req_settings = urllib.request.Request(settings_url, headers={
                "apikey": SUPABASE_KEY,
                "Authorization": f"Bearer {SUPABASE_KEY}"
            })
            with urllib.request.urlopen(req_settings, timeout=6) as resp_s:
                settings_data = json.loads(resp_s.read().decode())
                interactive_releases = settings_data.get("interactiveReleases", {})
                writing_drafts = settings_data.get("writingDrafts", {})
                writing_intent_notes = settings_data.get("writingIntentNotes") or {}
                workshop_ids = set(str(x) for x in (settings_data.get("workshopWritingIds") or []))
                abandoned_ids = set(str(x) for x in (settings_data.get("abandonedWritingIds") or []))
                abandoned_notes = settings_data.get("abandonedNotes") or {}
        except Exception:
            if os.path.exists(settings_output_path):
                try:
                    with open(settings_output_path, "r", encoding="utf-8") as f_s:
                        local_settings = json.load(f_s)
                        interactive_releases = local_settings.get("interactiveReleases", {})
                        writing_drafts = local_settings.get("writingDrafts", {})
                        writing_intent_notes = local_settings.get("writingIntentNotes") or {}
                        workshop_ids = set(str(x) for x in (local_settings.get("workshopWritingIds") or []))
                        abandoned_ids = set(str(x) for x in (local_settings.get("abandonedWritingIds") or []))
                        abandoned_notes = local_settings.get("abandonedNotes") or {}
                except Exception:
                    pass

        offline_docs_dir = os.path.join(script_dir, "offline_docs")
        os.makedirs(offline_docs_dir, exist_ok=True)
        dl_stats = {"downloaded": 0, "cached": 0, "failed": 0, "bytes": 0}
        print("1b. Téléchargement des documents hors-ligne (.pdf, .odt, .html, .zip & jets)...")

        formatted = []
        for item in data:
            item_id = str(item.get("id"))
            tags = item.get("tags") or []
            if isinstance(tags, str):
                try:
                    tags = json.loads(tags)
                except Exception:
                    tags = [t.strip() for t in tags.split(",") if t.strip()]

            pdf_url_str = str(item.get("pdf_url") or "")
            pdf_name_str = str(item.get("pdf_name") or "")

            writing_dict = {
                "id": item_id,
                "title": item.get("title", ""),
                "category": item.get("category", ""),
                "summary": item.get("summary", ""),
                "poetryText": item.get("poetry_text") or (item.get("summary") if item.get("category") == "poesie" else "") or "",
                "tags": tags if isinstance(tags, list) else [],
                "displayDate": item.get("display_date", ""),
                "pageCount": item.get("page_count"),
                "wordCount": item.get("word_count"),
                "readingTime": item.get("reading_time", ""),
                "pdfUrl": item.get("pdf_url"),
                "pdfFileName": item.get("pdf_name"),
                "pdfFileSize": item.get("pdf_size"),
                "createdAt": item.get("created_at"),
                "updatedAt": item.get("updated_at")
            }

            if item_id in interactive_releases:
                writing_dict["appReleases"] = interactive_releases[item_id]
            if item_id in workshop_ids:
                writing_dict["isWorkshop"] = True
            if item_id in abandoned_ids:
                writing_dict["isAbandoned"] = True
                if item_id in abandoned_notes:
                    writing_dict["abandonedNote"] = abandoned_notes[item_id]

            # Téléchargement systématique du fichier principal dans offline_docs/
            if pdf_url_str:
                local_rel = download_offline_doc(pdf_url_str, item_id, "main", pdf_name_str, offline_docs_dir, dl_stats)
                if local_rel:
                    writing_dict["localFilePath"] = local_rel
                    if local_rel.endswith(".zip") and item.get("category") != "fiction-interactive":
                        writing_dict["localZipPath"] = local_rel
                        writing_dict["zipFileName"] = pdf_name_str or f"{item_id}.zip"
                    elif local_rel.endswith((".html", ".htm")) and item.get("category") != "fiction-interactive":
                        abs_html = os.path.join(script_dir, local_rel)
                        try:
                            if os.path.getsize(abs_html) <= 4 * 1024 * 1024:
                                with open(abs_html, "r", encoding="utf-8", errors="replace") as f_h:
                                    writing_dict["htmlContent"] = f_h.read()
                                writing_dict["htmlFileName"] = pdf_name_str or f"{item_id}.html"
                        except Exception:
                            pass

            # Téléchargement de chaque Jet (versions antérieures & actuelles)
            if item_id in writing_drafts and isinstance(writing_drafts[item_id], list):
                drafts_enriched = []
                for idx_d, d in enumerate(writing_drafts[item_id]):
                    d_copy = dict(d) if isinstance(d, dict) else {}
                    d_url = str(d_copy.get("pdfUrl") or "")
                    d_name = str(d_copy.get("pdfFileName") or "")
                    d_id = str(d_copy.get("id") or f"jet_{idx_d + 1}")
                    if d_url:
                        d_local = download_offline_doc(d_url, item_id, d_id, d_name, offline_docs_dir, dl_stats)
                        if d_local:
                            d_copy["localFilePath"] = d_local
                    drafts_enriched.append(d_copy)
                writing_dict["drafts"] = drafts_enriched

            # Téléchargement de la Note d'intention (.pdf ou .odt) si présente
            if item_id in writing_intent_notes and isinstance(writing_intent_notes[item_id], dict):
                note_copy = dict(writing_intent_notes[item_id])
                note_url = str(note_copy.get("url") or "")
                note_name = str(note_copy.get("fileName") or "note_intention.pdf")
                if note_url:
                    note_local = download_offline_doc(note_url, item_id, "intent", note_name, offline_docs_dir, dl_stats)
                    if note_local:
                        note_copy["localFilePath"] = note_local
                writing_dict["intentNote"] = note_copy

            formatted.append(writing_dict)
            
        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(formatted, f, ensure_ascii=False, indent=2)
            
        dl_mb = dl_stats["bytes"] / (1024 * 1024)
        print(f"✓ Succès : {len(formatted)} écrits enregistrés dans seed_writings.json.")
        print(f"✓ Documents hors-ligne prêts : {dl_stats['downloaded']} téléchargé(s) ({dl_mb:.1f} Mo), {dl_stats['cached']} déjà en cache, {dl_stats['failed']} échec(s).")
        print(f"  Fichiers prêts à être embarqués dans le prochain .dmg macOS !")

        # 2. Synchronisation de la configuration générale du site (site_settings.json)
        print("2. Synchronisation de la configuration générale (site_settings.json)...")
        settings_url = f"{SUPABASE_URL}/storage/v1/object/public/pdfs/site_settings.json"
        try:
            req_settings = urllib.request.Request(settings_url, headers={
                "apikey": SUPABASE_KEY,
                "Authorization": f"Bearer {SUPABASE_KEY}"
            })
            with urllib.request.urlopen(req_settings, timeout=6) as resp_s:
                settings_data = json.loads(resp_s.read().decode())
            with open(settings_output_path, "w", encoding="utf-8") as f_s:
                json.dump(settings_data, f_s, ensure_ascii=False, indent=2)
            print("✓ Succès : site_settings.json synchronisé et mis à jour !")
        except Exception as e_s:
            print(f"ℹ️  Configuration distante non mise à jour ({e_s}). Le fichier existant est conservé.")

        # 3. Synchronisation des données de fréquentation (site_analytics.json)
        print("3. Synchronisation des données d'analytics (site_analytics.json)...")
        analytics_output_path = os.path.join(script_dir, "site_analytics.json")
        analytics_url = f"{SUPABASE_URL}/storage/v1/object/public/pdfs/site_analytics.json"
        try:
            req_analytics = urllib.request.Request(analytics_url, headers={
                "apikey": SUPABASE_KEY,
                "Authorization": f"Bearer {SUPABASE_KEY}"
            })
            with urllib.request.urlopen(req_analytics, timeout=6) as resp_a:
                analytics_data = json.loads(resp_a.read().decode())
            with open(analytics_output_path, "w", encoding="utf-8") as f_a:
                json.dump(analytics_data, f_a, ensure_ascii=False, indent=2)
            print("✓ Succès : site_analytics.json synchronisé et mis à jour !")
        except Exception as e_a:
            print(f"ℹ️  Analytics distants ({e_a}). Le fichier existant est conservé.")

        return 0
        
    except Exception as e:
        print(f"⚠️  Impossible de contacter Supabase ({e}).")
        if os.path.exists(output_path):
            print(f"ℹ️  Le fichier seed_writings.json existant sera conservé.")
        else:
            print("ℹ️  Aucun fichier seed_writings.json précédent trouvé.")
        return 1

if __name__ == "__main__":
    sys.exit(sync_seed())
