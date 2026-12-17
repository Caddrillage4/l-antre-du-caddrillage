#!/usr/bin/env python3
"""
Synchronisation & Export des écrits pour l'application autonome hors-ligne
Télécharge tous les écrits depuis Supabase et génère 'seed_writings.json'
afin qu'ils soient directement embarqués dans le .dmg et le .app lors de la compilation.
"""

import urllib.request
import json
import os
import sys

SUPABASE_URL = "https://thyiltzizyzlehxhhbjk.supabase.co"
SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRoeWlsdHppenl6bGVoeGhoYmprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4NzMyNDAsImV4cCI6MjEwNzQ0OTI0MH0._0HV4R35WKS9KnFnJJ5Khh5AeOLbARPOSIld_NdgUQ0"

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
            
        # Récupération de la configuration pour les releases, les jets, l'atelier et les projets abandonnés
        interactive_releases = {}
        writing_drafts = {}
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
                        workshop_ids = set(str(x) for x in (local_settings.get("workshopWritingIds") or []))
                        abandoned_ids = set(str(x) for x in (local_settings.get("abandonedWritingIds") or []))
                        abandoned_notes = local_settings.get("abandonedNotes") or {}
                except Exception:
                    pass

        formatted = []
        for item in data:
            item_id = str(item.get("id"))
            tags = item.get("tags") or []
            if isinstance(tags, str):
                try:
                    tags = json.loads(tags)
                except Exception:
                    tags = [t.strip() for t in tags.split(",") if t.strip()]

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
            if item_id in writing_drafts:
                writing_dict["drafts"] = writing_drafts[item_id]
            if item_id in workshop_ids:
                writing_dict["isWorkshop"] = True
            if item_id in abandoned_ids:
                writing_dict["isAbandoned"] = True
                if item_id in abandoned_notes:
                    writing_dict["abandonedNote"] = abandoned_notes[item_id]

            # Pour les pages HTML autonomes (catégorie Autre), embarquer le HTML dans seed_writings.json
            # afin qu'elles fonctionnent aussi 100 % hors-ligne dans l'application locale macOS
            pdf_url_str = str(item.get("pdf_url") or "")
            pdf_name_str = str(item.get("pdf_name") or "")
            is_standalone_html = (
                item.get("category") != "fiction-interactive"
                and (
                    pdf_name_str.lower().endswith((".html", ".htm"))
                    or pdf_url_str.lower().split("?")[0].endswith((".html", ".htm"))
                )
            )
            if is_standalone_html and pdf_url_str:
                try:
                    req_html = urllib.request.Request(pdf_url_str)
                    with urllib.request.urlopen(req_html, timeout=8) as resp_h:
                        html_bytes = resp_h.read()
                        if len(html_bytes) <= 4 * 1024 * 1024:
                            writing_dict["htmlContent"] = html_bytes.decode("utf-8", errors="replace")
                            writing_dict["htmlFileName"] = pdf_name_str or f"{item_id}.html"
                except Exception as e_h:
                    print(f"  ℹ️  HTML hors-ligne non récupéré pour '{writing_dict['title']}' ({e_h}).")

            # Pour les sites HTML complets en archive .zip (catégorie Autre), les télécharger dans offline_sites/
            # afin qu'ils soient embarqués dans l'application locale macOS
            is_standalone_zip_site = (
                item.get("category") != "fiction-interactive"
                and (
                    pdf_name_str.lower().endswith(".zip")
                    or pdf_url_str.lower().split("?")[0].endswith(".zip")
                )
            )
            if is_standalone_zip_site and pdf_url_str:
                try:
                    offline_sites_dir = os.path.join(script_dir, "offline_sites")
                    os.makedirs(offline_sites_dir, exist_ok=True)
                    req_zip = urllib.request.Request(pdf_url_str)
                    with urllib.request.urlopen(req_zip, timeout=20) as resp_z:
                        zip_bytes = resp_z.read()
                        if len(zip_bytes) <= 50 * 1024 * 1024:
                            local_zip_rel = f"offline_sites/{item_id}.zip"
                            with open(os.path.join(script_dir, local_zip_rel), "wb") as f_z:
                                f_z.write(zip_bytes)
                            writing_dict["localZipPath"] = local_zip_rel
                            writing_dict["zipFileName"] = pdf_name_str or f"{item_id}.zip"
                except Exception as e_z:
                    print(f"  ℹ️  Site ZIP hors-ligne non récupéré pour '{writing_dict['title']}' ({e_z}).")

            formatted.append(writing_dict)
            
        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(formatted, f, ensure_ascii=False, indent=2)
            
        print(f"✓ Succès : {len(formatted)} écrits enregistrés dans seed_writings.json.")
        print(f"  Fichier prêt à être embarqué dans le prochain .dmg macOS !")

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
